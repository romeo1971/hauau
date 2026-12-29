"""Retry-safe raw import. Both independently deployed GCF source bundles ship this module."""
import hashlib
import json
import math
import os
import re
import time
import uuid
from itertools import islice
from urllib.parse import unquote, urlparse

import requests


class InvalidImport(ValueError):
    pass


class ImportPending(Exception):
    """The same POST can resume this job."""


class ImportConflict(Exception):
    """A deletion or the managed file importer owns this source now."""


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class ImportLedger:
    def __init__(self, uid, aid, doc, index, attrs, source, alternate=None):
        from firebase_admin import firestore
        self.store = firestore
        self.db = firestore.client()
        self.avatar = self.db.collection("avatars").document(aid)
        self.sources = self.avatar.collection("memorySources")
        self.key = digest(json.dumps(["gcf", index, doc]))
        self.index = index
        self.peer = ((alternate, digest(json.dumps(["gcf", alternate, doc])))
                     if alternate and alternate != index else None)
        self.ref = self.sources.document(self.key)
        self.uid, self.source = uid, source
        self.path, self.name = attrs.get("file_path"), attrs.get("file_name")
        self.writer = uuid.uuid4().hex
        self.marker = self.avatar.collection("imports").document(self.writer)

    def _epoch(self, tx):
        profile = self.avatar.get(transaction=tx).to_dict() or {}
        if (profile.get("userId") != self.uid or profile.get("deleting") or
                self.db.collection("accountErasures").document(self.uid).get(transaction=tx).exists):
            raise ImportConflict("Avatar unavailable")
        def state(key):
            return self.sources.document(key).get(transaction=tx).to_dict() or {}
        if self.path:
            managed = state(digest(self.path))
            if managed.get("uid") == self.uid and (managed.get("revision") or managed.get("revoked")):
                raise ImportConflict("Use the managed file import")
        if self.source == "app" and state("legacy").get("suppressMixed"):
            raise ImportConflict("Use the managed file import for mixed sources")
        keys = []
        if self.path:
            keys.append("rawFile-path-" + digest(self.path))
        elif self.name:
            keys.append("rawFile-nameOnly-" + digest(self.name))
        if self.name:
            keys.append("rawFile-name-" + digest(self.name))
        guards = [state(key) for key in keys]
        return max((guard.get("epoch", 0) for guard in guards if guard.get("uid") == self.uid), default=0)

    def begin(self):
        @self.store.transactional
        def reserve(tx):
            epoch = self._epoch(tx)
            # Both default routes read the same two records before either can write.
            # Never change the ledger pointers inside a retryable transaction.
            targets = [(self.index, self.key)]
            if self.peer:
                targets.append(self.peer)
            resume = None
            for index, key in sorted(targets):
                row = self.sources.document(key).get(transaction=tx).to_dict() or {}
                revision = digest(key + ":" + str(epoch))
                if row.get("uid") != self.uid:
                    continue
                if row.get("revision") == revision and not row.get("revoked"):
                    # The target is part of the pre-existing key. Recover its
                    # readable name on a confirmed retry of an older import.
                    if not row.get("index"):
                        tx.update(self.sources.document(key), {"index": index})
                    return epoch, revision, row["count"], True, index, key
                if row.get("staging") == revision:
                    if row.get("leaseUntil", 0) > time.time():
                        raise ImportPending()
                    if not row.get("revoked") and (resume is None or row.get("offset", 0) > resume[2]):
                        resume = index, key, row.get("offset", 0)
            index, key, offset = resume or (self.index, self.key, 0)
            revision = digest(key + ":" + str(epoch))
            # Avatar deletion checks these deadlines in milliseconds in the same transaction.
            tx.create(self.marker, {"until": int(time.time() * 1000) + 300_000})
            tx.set(self.sources.document(key),
                   {"uid": self.uid, "index": index, "writer": self.writer, "leaseUntil": time.time() + 300,
                    "staging": revision, "offset": offset}, merge=True)
            return epoch, revision, offset, False, index, key
        epoch, revision, offset, done, self.index, self.key = reserve(self.db.transaction())
        self.ref = self.sources.document(self.key)
        return epoch, revision, offset, done

    def checkpoint(self, epoch, revision, count, complete=False):
        @self.store.transactional
        def update(tx):
            row = self.ref.get(transaction=tx).to_dict() or {}
            if (self._epoch(tx) != epoch or row.get("writer") != self.writer
                    or row.get("staging") != revision or row.get("index") != self.index):
                raise ImportConflict("Import superseded")
            fields = {"offset": count, "leaseUntil": time.time() + 300}
            if complete:
                fields.update(revision=revision, count=count, revoked=False)
            tx.update(self.ref, fields)
            tx.update(self.marker, {"until": int(time.time() * 1000) + 300_000})
        update(self.db.transaction())

    def release(self, pending_epoch=None):
        @self.store.transactional
        def release(tx):
            revoked = False
            if pending_epoch is not None:
                try:
                    revoked = self._epoch(tx) != pending_epoch
                except ImportConflict:
                    revoked = True
            row = self.ref.get(transaction=tx).to_dict() or {}
            if row.get("writer") == self.writer:
                tx.update(self.ref, {"leaseUntil": 0})
            return revoked
        return release(self.db.transaction())


def parse_input(body):
    uid, aid, text = (body.get(k) for k in ("user_id", "avatar_id", "full_text"))
    if not all(isinstance(value, str) and value.strip() for value in (uid, aid, text)) or len(text) > 5_000_000:
        raise InvalidImport("Invalid text or avatar")
    def integer(key, default):
        value = body.get(key, default)
        if type(value) is int or (isinstance(value, str) and re.fullmatch(r"[0-9]{1,4}", value)):
            return int(value)
        raise InvalidImport("Invalid chunk settings") from None
    size = integer("target_tokens", 900)
    limit = size * 40 // 100
    overlap = integer("overlap", min(100, limit))
    minimum = integer("min_chunk_tokens", min(630, size))
    if not 200 <= size <= 2000 or not 0 <= overlap <= limit or not 1 <= minimum <= size:
        raise InvalidImport("Invalid chunk settings")
    width = max(2000, size * 4)
    step = width - overlap * 4
    if 1 + max(0, len(text) - width + step - 1) // step > 5120:
        raise InvalidImport("Too many chunks")
    return uid, aid, text.strip(), size, overlap, minimum


def chunks(text, size, overlap, minimum):
    width = max(2000, 4 * size)
    step = width - overlap * 4
    start = 0
    while start < len(text):
        end = min(start + width, len(text))
        if end < len(text) and len(text) - (start + step) < 4 * minimum:
            end = len(text)
        yield text[start:end]
        if end == len(text):
            break
        start += step


def import_text(body, *, worker=False):
    uid, aid, text, size, overlap, minimum = parse_input(body)
    model = os.getenv("MISTRAL_EMBED_MODEL", "mistral-embed")
    dim = int(os.getenv("EMB_DIM", "1536"))
    pc_key, embed_key = os.getenv("PINECONE_API_KEY"), os.getenv("MISTRAL_API_KEY")
    if not pc_key or not embed_key or os.getenv("FAKE_EMB") == "1":
        raise RuntimeError("Importer unavailable")
    base = os.getenv("PINECONE_INDEX", "avatars-index")
    mode = os.getenv("PINECONE_INDEX_MODE", "global" if worker else "per_avatar")
    clean = lambda s: re.sub("[^a-z0-9-]", "-", s.lower())[:24]
    personal = f"{base}-{clean(uid)}-{clean(aid)}"[:45]
    shared = os.getenv("PINECONE_GLOBAL_INDEX", "sunriza26-avatar-data")
    index, alternate = (personal, shared) if mode == "per_avatar" else (shared, personal)
    if "PINECONE_INDEX_MODE" in os.environ:
        alternate = None  # An explicitly selected index is also used for targeted reimports.
    ns = f"{uid}_{aid}"
    only_embed = os.getenv("ONLY_EMB") == "1"
    source = body.get("source") or "app"
    attrs = {key: body[key] for key in ("file_name", "file_path") if isinstance(body.get(key), str)}
    # Keep pre-ledger IDs for the first generation, so upgrading replaces the old row.
    doc = hashlib.sha256(json.dumps([uid, aid, source, attrs, text, size, overlap, minimum, model, dim],
                                    sort_keys=True).encode()).hexdigest()
    if not attrs.get("file_path") and isinstance(body.get("file_url"), str):
        path = urlparse(body["file_url"]).path
        attrs["file_path"] = unquote(path.split("/o/", 1)[-1].lstrip("/"))
        if attrs["file_path"]:
            doc = digest(doc + ":" + attrs["file_path"])
    if attrs.get("file_path") and not attrs.get("file_name"):
        attrs["file_name"] = attrs["file_path"].rsplit("/", 1)[-1]
    ledger = None if only_embed else ImportLedger(uid, aid, doc, index, attrs, source, alternate)
    epoch, revision, offset, done = ledger.begin() if ledger else (0, doc, 0, False)
    if ledger:
        index = ledger.index
    result = {"ok": True, "namespace": ns, "index_name": index, "model": model, "only_embeddings": only_embed}
    if done:
        return {**result, "inserted": offset, "batches": 0}
    pending_epoch = epoch if offset else None
    revoked = False
    host = None
    try:
        deadline = time.monotonic() + 65
        def timeout(normal):
            if not ledger:
                return normal
            remaining = deadline - time.monotonic()
            if remaining < 1:
                raise ImportPending()
            return min(normal, remaining)
        if ledger:
            lookup = requests.get(f"https://api.pinecone.io/indexes/{index}", headers={"Api-Key": pc_key}, timeout=timeout(15))
            lookup.raise_for_status()
            host = lookup.json()["host"]
        texts = islice(chunks(text, size, overlap, minimum), offset, None)
        inserted, batches = offset, 0
        while window := list(islice(texts, 32)):
            prefix = revision if epoch else doc
            records = [(f"{prefix}-{i}", i, chunk) for i, chunk in enumerate(window, offset)]
            known = {}
            if ledger:
                # Content-addressed IDs verify the real target, including a batch whose ACK was lost.
                fetch = requests.get(f"https://{host}/vectors/fetch", headers={"Api-Key": pc_key},
                                     params={"namespace": ns, "ids": [record[0] for record in records]}, timeout=timeout(30))
                if fetch.status_code != 404:
                    fetch.raise_for_status()
                    known = fetch.json()["vectors"]
                    if not isinstance(known, dict):
                        raise RuntimeError("Invalid vector lookup")
                    known = {key: row for key, row in known.items() if (row.get("metadata") or {}).get("revision") == revision}
                inserted += sum(key in known for key, _, _ in records)
            missing = iter(record for record in records if record[0] not in known)
            while part := list(islice(missing, 8)):
                if ledger and batches:
                    ledger.checkpoint(epoch, revision, offset)
                r = requests.post("https://api.mistral.ai/v1/embeddings",
                                  headers={"Authorization": f"Bearer {embed_key}"},
                                  json={"model": model, "input": [record[2] for record in part]}, timeout=timeout(60))
                r.raise_for_status()
                rows = sorted(r.json()["data"], key=lambda row: row["index"])
                if [row["index"] for row in rows] != list(range(len(part))):
                    raise RuntimeError("Incomplete embeddings")
                vectors = []
                for (key, i, chunk), row in zip(part, rows):
                    v = row["embedding"]
                    if not isinstance(v, list) or not v or not any(v) or not all(math.isfinite(n) for n in v):
                        raise RuntimeError("Invalid embedding")
                    meta = {**attrs, "user_id": uid, "avatar_id": aid, "source": source,
                            "doc_id": doc, "chunk_index": i, "created_at": int(time.time() * 1000), "text": chunk}
                    if ledger:
                        meta.update(source_id=ledger.key, revision=revision, raw_generation=epoch, legacy_mixed=source == "app")
                    vectors.append({"id": key, "values": v[:dim] + [0.0] * max(0, dim-len(v)), "metadata": meta})
                if ledger:
                    # Check again after embedding. A timed-out POST can still commit.
                    ledger.checkpoint(epoch, revision, offset)
                    pending_epoch = epoch
                    up = requests.post(f"https://{host}/vectors/upsert", headers={"Api-Key": pc_key},
                                       json={"namespace": ns, "vectors": vectors}, timeout=timeout(60))
                    up.raise_for_status()
                    if up.json().get("upsertedCount") != len(part):
                        raise RuntimeError("Incomplete upsert")
                    inserted += len(part)
                batches += 1
            offset += len(window)
            if ledger:
                ledger.checkpoint(epoch, revision, offset)
        if ledger:
            ledger.checkpoint(epoch, revision, inserted, complete=True)
    finally:
        if ledger:
            # A new writer for the same edition may reuse these vectors.
            # Delete only if the underlying source was actually revoked.
            revoked = ledger.release(pending_epoch) is True
            if revoked and pending_epoch is not None and host:
                cleanup = requests.post(f"https://{host}/vectors/delete", headers={"Api-Key": pc_key},
                                        json={"namespace": ns, "filter": {"source_id": {"$eq": ledger.key},
                                                                          "revision": {"$eq": revision}}}, timeout=30)
                cleanup.raise_for_status()
            ledger.marker.delete()
    if revoked:
        raise ImportConflict("Import superseded")
    return {**result, "inserted": inserted, "batches": batches}
