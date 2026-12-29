"""Exercise the FastAPI raw importer with emulator transactions and stub providers."""
import ast
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
from threading import Event
import time
from types import SimpleNamespace
import unittest
from typing import Any, Dict
from unittest.mock import Mock, patch
import uuid
from backend.app import memory_sources

ROOT = Path(__file__).resolve().parents[1]


def matches_filter(metadata, flt):
    for field, condition in flt.items():
        if field == "$and":
            return all(matches_filter(metadata, child) for child in condition)
        if field == "$or":
            return any(matches_filter(metadata, child) for child in condition)
        if "$exists" in condition and (field in metadata) != condition["$exists"]:
            return False
        if "$eq" in condition and metadata.get(field) != condition["$eq"]:
            return False
        if "$lt" in condition and (field not in metadata or metadata[field] >= condition["$lt"]):
            return False
    return True


@unittest.skipUnless(os.environ.get("FIRESTORE_EMULATOR_HOST", "").startswith("127.0.0.1:"),
                     "requires a local Firestore emulator")
class RawMemoryImportTest(unittest.TestCase):
    def setUp(self):
        from fastapi import HTTPException
        from firebase_admin import firestore
        from google.auth.credentials import AnonymousCredentials
        from google.cloud.firestore_v1 import Client

        self.error = HTTPException
        self.db = Client(project="demo-hauau-memory-lease", credentials=AnonymousCredentials())
        self.addCleanup(self.db.close)
        self.avatar = self.db.collection("avatars").document()
        self.owner = "local-owner"
        self.avatar.set({"userId": self.owner})
        self.body = SimpleNamespace(user_id=self.owner, avatar_id=self.avatar.id, full_text="first",
                                    file_path="diary.txt", file_name="diary.txt", file_url=None, source=None,
                                    target_tokens=1000, min_chunk_tokens=700, overlap=100)
        self.embeddings = Mock(return_value=([[1.0]], 1))
        self.upsert, self.remove = Mock(), Mock()
        # The application startup reads deployment configuration. Extract the actual handler
        # and inject its normal dependencies without starting Firebase clients or provider SDKs.
        path = ROOT / "backend/app/main.py"
        tree = ast.parse(path.read_text())
        names = {"_process_memory_insert", "_delete_raw_file", "delete_by_file", "memory_query",
                 "_maybe_rolling_summary", "_write_reviewed_vector"}
        handlers = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name in names]
        for handler in handlers:
            handler.decorator_list = []
        self.vectors = {}
        def upsert(pc, index, namespace, rows):
            for row in rows:
                self.vectors[(index,namespace,row["id"])] = row
        def remove(pc, index, namespace, flt):
            for key, row in list(self.vectors.items()):
                if key[:2] == (index,namespace) and matches_filter(row["metadata"], flt):
                    del self.vectors[key]
        self.apply_removal = remove
        self.upsert.side_effect, self.remove.side_effect = upsert, remove
        def lookup(index, namespace, vector, top_k):
            return {"matches":[dict(row,score=0.9) for key,row in self.vectors.items()
                               if key[:2] == (index,namespace)][:top_k]}
        scope = {**vars(memory_sources), "db": self.db,
                 "firestore": firestore, "HTTPException": HTTPException, "InsertRequest": SimpleNamespace,
                 "InsertResponse": SimpleNamespace, "json": json, "uuid": uuid, "time": time, "logger": Mock(),
                 "EMBEDDING_MODEL": "local-model", "EMBEDDING_DIM": 1, "PINECONE_INDEX": "fallback",
                 "PINECONE_CLOUD": "local", "PINECONE_REGION": "local", "pc": Mock(), "ensure_index_exists": Mock(),
                 "_pinecone_index_for": lambda *_: "primary", "upsert_vectors": self.upsert,
                 "delete_by_filter": self.remove, "_create_embeddings_with_timeout": self.embeddings,
                 "os":os, "Dict":Dict, "Any":Any, "DeleteByFileRequest":SimpleNamespace, "Request":SimpleNamespace,
                 "QueryRequest":SimpleNamespace, "QueryResponse":SimpleNamespace, "ThreadPoolExecutor":ThreadPoolExecutor,
                 "_query_with_timeout":lookup,
                 "chunk_text": lambda text, **_: [{"text": text, "index": 0}]}
        exec(compile(ast.Module(body=handlers, type_ignores=[]), str(path), "exec"), scope)
        self.importer = scope["_process_memory_insert"]
        self.delete_file = lambda payload: scope["delete_by_file"](payload, SimpleNamespace(state=SimpleNamespace(avatar={})))
        self.lookup = lambda: scope["memory_query"](SimpleNamespace(user_id=self.owner, avatar_id=self.avatar.id,
                                                                    query="lookup",top_k=20)).results
        key = scope["source_id"](json.dumps(["raw", "text", self.body.file_path], ensure_ascii=False))
        self.source = self.avatar.collection("memorySources").document(key)
        self.markers = self.avatar.collection("imports")

    def test_import_marker_blocks_avatar_deletion_and_is_renewed_before_upsert(self):
        from google.cloud.firestore_v1.base_query import FieldFilter
        entered, resume = Event(), Event()
        def delayed(*_):
            entered.set()
            if not resume.wait(5):
                raise AssertionError("upsert did not resume")
        def embed(*_):
            writer = self.source.get().get("pending.writer")
            marker = self.markers.document(writer)
            self.claimed = marker.get().to_dict()
            if self.claimed:
                marker.update({"until": 0})
            return [[1.0]], 1
        self.embeddings.side_effect = embed
        self.upsert.side_effect = delayed
        with ThreadPoolExecutor() as pool:
            request = pool.submit(self.importer, self.body)
            try:
                self.assertTrue(entered.wait(5))
                now = int(time.time() * 1000)
                self.assertIsNotNone(self.claimed)
                self.assertGreater(self.claimed["until"], now)
                # The exact millisecond query used by eraseOwnedAvatar must
                # still see a live writer after the provider request starts.
                active = list(self.markers.where(filter=FieldFilter("until", ">", now)).limit(1).stream())
                self.assertEqual(len(active), 1)
                pending = self.source.get().get("pending")
                self.assertEqual(active[0].id, pending["writer"])
                self.assertEqual(active[0].get("until"), int(pending["leaseUntil"] * 1000))
            finally:
                resume.set()
            self.assertEqual(request.result().inserted, 1)
        self.assertFalse(list(self.markers.stream()))
        self.assertEqual(self.importer(self.body).inserted, 1)
        self.assertFalse(list(self.markers.stream()))

    def test_summary_refreshes_import_marker_and_lost_release_expires(self):
        from google.cloud.firestore_v1.base_query import FieldFilter
        self.body.source = "insight"
        self.body.file_path = self.body.file_name = None
        summary = Mock()
        summary.chat.complete.return_value.choices = [SimpleNamespace(message=SimpleNamespace(content="summary"))]
        observed = []
        def embed(*_, timeout_sec=None):
            if timeout_sec:
                # Emulate an expired deadline while generating the derived vector.
                marker, = self.markers.stream()
                marker.reference.update({"until": 0})
            return [[1.0]], 1
        def write_summary(*_):
            marker, = self.markers.stream()
            observed.append(marker.get("until"))
        self.embeddings.side_effect = embed
        self.importer.__globals__.update(mistral_client=summary, MISTRAL_MODEL="local",
                                         upsert_vector=write_summary, os=SimpleNamespace(getenv=lambda _, default: default))
        with patch.object(type(self.source), "delete", side_effect=RuntimeError("interrupted release")):
            self.importer(self.body)
        marker, = self.markers.stream()
        deadline = marker.get("until")
        self.assertEqual(observed, [deadline])
        self.assertGreater(deadline, int(time.time() * 1000))
        self.assertLessEqual(deadline, int(time.time() * 1000) + 180_000)
        expired = self.markers.where(filter=FieldFilter("until", ">", deadline)).limit(1)
        self.assertFalse(list(expired.stream()))

    def test_current_profile_in_base_index_is_managed_even_with_legacy_lookup_disabled(self):
        self.avatar.update({"chatAdTopics.sport": "Golf"})
        ns = self.owner + "_" + self.avatar.id
        meta = {"source": "avatar_profile", "user_id": self.owner, "avatar_id": self.avatar.id,
                "text": '{"favoriteSport":"Golf"}'}
        self.vectors["base", ns, "profile"] = {"id": "profile", "metadata": meta}
        self.vectors["base", ns, "legacy"] = {"id": "legacy", "metadata": {"text": "legacy"}}
        with patch.dict(os.environ, {"PINECONE_INDEX": "base", "PINECONE_QUERY_FALLBACK_BASE": "0"}):
            self.assertEqual([r["id"] for r in self.lookup()], ["profile"])
            self.avatar.update({"chatAdTopics.sport": "Tennis"})
            self.assertEqual(self.lookup(), [])

    def test_concurrent_identical_requests_only_pay_for_one_embedding(self):
        started, finish = Event(), Event()

        def gated(*_):
            started.set()
            if not finish.wait(5):
                raise AssertionError("first request did not resume")
            return [[1.0]], 1

        self.embeddings.side_effect = gated
        with ThreadPoolExecutor() as pool:
            first = pool.submit(self.importer, self.body)
            try:
                self.assertTrue(started.wait(5))
                with self.assertRaises(self.error) as rejected:
                    self.importer(self.body)
                self.assertEqual(rejected.exception.status_code, 409)
                self.assertEqual(self.embeddings.call_count, 1)
            finally:
                finish.set()
            self.assertEqual(first.result().inserted, 1)
        self.assertEqual(self.importer(self.body).inserted, 1)
        self.assertEqual(self.embeddings.call_count, 1)
        self.assertEqual(self.upsert.call_count, 1)

    def test_expired_work_can_be_reclaimed_and_old_writer_cannot_publish(self):
        started, finish = Event(), Event()

        def gated(*_):
            if not started.is_set():
                started.set()
                if not finish.wait(5):
                    raise AssertionError("expired request did not resume")
            return [[1.0]], 1

        self.embeddings.side_effect = gated
        with ThreadPoolExecutor() as pool:
            late = pool.submit(self.importer, self.body)
            try:
                self.assertTrue(started.wait(5))
                writer = self.source.get().get("pending.writer")
                self.source.update({"pending.leaseUntil": 0})
                self.assertEqual(self.importer(self.body).inserted, 1)
                self.assertEqual([row.id for row in self.markers.stream()], [writer])
            finally:
                finish.set()
            with self.assertRaises(self.error) as rejected:
                late.result()
            self.assertEqual(rejected.exception.status_code, 409)
        self.assertEqual(self.upsert.call_count, 1)
        self.assertNotIn("pending", self.source.get().to_dict())
        self.assertFalse(list(self.markers.stream()))

    def test_cleanup_resumes_only_the_unconfirmed_index_after_publish(self):
        self.importer(self.body)
        previous = self.source.get().get("revision")
        self.body.full_text = "replacement"
        self.remove.side_effect = [None, RuntimeError("provider unavailable")]
        with self.assertRaises(self.error) as rejected:
            self.importer(self.body)
        self.assertEqual(rejected.exception.status_code, 503)
        state = self.source.get().to_dict()
        self.assertNotEqual(state["revision"], previous)
        self.assertEqual(state["cleanup"], [{"index": "fallback", "revision": previous}])
        self.remove.side_effect = None
        self.assertEqual(self.importer(self.body).inserted, 1)
        self.assertEqual(self.embeddings.call_count, 2)
        self.assertEqual(self.upsert.call_count, 2)
        self.assertEqual([call.args[1] for call in self.remove.call_args_list], ["primary", "fallback", "fallback"])
        self.assertEqual(self.source.get().get("cleanup"), [])

    def test_provider_failure_releases_the_claim_for_immediate_retry(self):
        self.embeddings.side_effect = RuntimeError("provider unavailable")
        with self.assertRaises(self.error) as rejected:
            self.importer(self.body)
        self.assertEqual(rejected.exception.status_code, 503)
        self.assertEqual(self.source.get().get("pending.leaseUntil"), 0)
        self.assertFalse(list(self.markers.stream()))
        self.embeddings.side_effect = None
        self.assertEqual(self.importer(self.body).inserted, 1)
        self.assertEqual(self.upsert.call_count, 1)

    def test_legacy_import_delete_and_identical_reimport_is_retrievable(self):
        from firebase_admin import firestore
        self.importer(self.body)
        # The previous format has neither a generation on the source nor on the vectors.
        self.source.update({"rawGeneration":firestore.DELETE_FIELD})
        for row in self.vectors.values():
            row["metadata"].pop("raw_generation")
        old = self.lookup()[0]["id"]
        self.assertEqual(self.delete_file(self.body), {"deleted":True})
        self.assertEqual(self.lookup(), [])
        self.importer(self.body)
        rows = self.lookup()
        self.assertEqual(len(rows), 1)
        self.assertNotEqual(rows[0]["id"], old)
        self.assertEqual(rows[0]["metadata"]["text"], self.body.full_text)

    def test_delayed_physical_removal_cannot_erase_concurrent_identical_reimport(self):
        self.importer(self.body)
        old = self.lookup()[0]["id"]
        started, finish = Event(), Event()
        def delayed(pc, index, ns, flt):
            if "$and" in flt and not started.is_set():
                started.set()
                if not finish.wait(5):
                    raise AssertionError("delete did not resume")
            self.apply_removal(pc,index,ns,flt)
        self.remove.side_effect = delayed
        with ThreadPoolExecutor() as pool:
            deletion = pool.submit(self.delete_file, self.body)
            try:
                self.assertTrue(started.wait(5))
                self.assertTrue(self.vectors)       # physical cleanup has not even started
                self.assertEqual(self.lookup(), []) # revocation already applies to retrieval
                self.importer(self.body)
                current = self.lookup()[0]["id"]
                self.assertNotEqual(current, old)
            finally:
                finish.set()
            self.assertEqual(deletion.result(), {"deleted":True})
        self.assertEqual([row["id"] for row in self.lookup()],[current])

    def test_failed_cleanup_reuses_its_boundary_after_a_new_import(self):
        self.importer(self.body)
        def failure(pc, index, ns, flt):
            if index == "fallback" and "$and" in flt:
                raise RuntimeError("fixture cleanup unavailable")
            self.apply_removal(pc,index,ns,flt)
        self.remove.side_effect = failure
        with self.assertRaises(self.error) as rejected:
            self.delete_file(self.body)
        self.assertEqual(rejected.exception.status_code,503)
        self.importer(self.body)
        keep = self.lookup()[0]["id"]
        self.remove.side_effect = self.apply_removal
        self.assertEqual(self.delete_file(self.body), {"deleted":True})
        self.assertEqual([row["id"] for row in self.lookup()],[keep])

    def test_inflight_old_upsert_finishing_after_deletion_is_cleaned_up(self):
        started, finish = Event(), Event()
        save = self.upsert.side_effect
        def delayed(pc,index,ns,rows):
            started.set()
            if not finish.wait(5):
                raise AssertionError("upsert did not resume")
            save(pc,index,ns,rows)
        self.upsert.side_effect = delayed
        with ThreadPoolExecutor() as pool:
            old = pool.submit(self.importer, self.body)
            try:
                self.assertTrue(started.wait(5))
                self.delete_file(self.body)
            finally:
                finish.set()
            with self.assertRaises(self.error) as stale:
                old.result()
            self.assertEqual(stale.exception.status_code,409)
        self.assertFalse(self.vectors)
        self.assertFalse(list(self.markers.stream()))
        self.assertEqual(self.lookup(),[])

    def test_interrupted_fallback_and_completed_import_are_bound_to_the_index_configuration(self):
        save = self.upsert.side_effect
        attempted = []
        def lose_response(pc, index, ns, rows):
            state = self.source.get().to_dict()
            pending = state["pending"]
            attempted.append((index, pending["index"], pending["indexes"], state["removeIndexes"]))
            save(pc, index, ns, rows)
            raise TimeoutError("ack lost")
        self.upsert.side_effect = lose_response
        with self.assertRaises(self.error) as response:
            self.importer(self.body)
        self.assertEqual(response.exception.status_code, 503)
        self.assertEqual(attempted, [
            ("primary", "primary", ["primary"], ["primary"]),
            ("fallback", "fallback", ["primary", "fallback"], ["primary", "fallback"]),
        ])
        self.assertEqual(len(self.vectors), 2)
        self.assertEqual(self.lookup(), [])
        first = self.source.get().get("pending.revision")
        self.upsert.side_effect = save
        self.importer.__globals__.update(_pinecone_index_for=lambda *_: "new", PINECONE_INDEX="new")
        self.assertEqual(self.importer(self.body).index_name, "new")
        self.assertNotEqual(self.source.get().get("revision"), first)
        self.assertEqual([key[0] for key in self.vectors], ["new"])
        self.assertEqual(self.importer(self.body).index_name, "new")
        self.assertEqual(self.upsert.call_count, 3)
        self.importer.__globals__.update(_pinecone_index_for=lambda *_: "last", PINECONE_INDEX="last")
        self.assertEqual(self.importer(self.body).index_name, "last")
        self.assertEqual(self.upsert.call_count, 4)
        self.assertEqual([key[0] for key in self.vectors], ["last"])
        self.assertEqual(self.source.get().get("removeIndexes"), ["primary", "fallback", "new", "last"])
        self.assertEqual(len(self.lookup()), 1)

    def test_query_ignores_partial_primary_after_fallback_publishes_the_same_revision(self):
        save = self.upsert.side_effect
        def fallback(pc, index, ns, rows):
            save(pc, index, ns, rows)
            if index == "primary":
                rows[0]["metadata"]["text"] = "partial"
                raise TimeoutError("ack lost")
        self.upsert.side_effect = fallback
        self.remove.side_effect = RuntimeError("cleanup unavailable")
        with self.assertRaises(self.error):
            self.importer(self.body)
        self.assertEqual(self.source.get().get("index"), "fallback")
        self.assertEqual(len(self.vectors), 2)
        self.assertEqual([hit["metadata"]["text"] for hit in self.lookup()], ["first"])
        self.remove.side_effect = self.apply_removal
        self.assertEqual(self.importer(self.body).index_name, "fallback")
        self.assertEqual(self.upsert.call_count, 2)
        self.assertEqual([key[0] for key in self.vectors], ["fallback"])

    def test_late_upsert_after_a_target_change_cannot_restore_an_old_revision(self):
        started, finish = Event(), Event()
        save = self.upsert.side_effect
        def delayed(pc, index, ns, rows):
            if index == "primary":
                started.set()
                if not finish.wait(5):
                    raise AssertionError("upsert did not resume")
            save(pc, index, ns, rows)
        self.upsert.side_effect = delayed
        with ThreadPoolExecutor() as pool:
            old = pool.submit(self.importer, self.body)
            try:
                self.assertTrue(started.wait(5))
                self.source.update({"pending.leaseUntil": 0})
                self.importer.__globals__.update(_pinecone_index_for=lambda *_: "new", PINECONE_INDEX="new")
                self.assertEqual(self.importer(self.body).index_name, "new")
            finally:
                finish.set()
            with self.assertRaises(self.error) as rejected:
                old.result()
            self.assertEqual(rejected.exception.status_code, 409)
        self.assertEqual([key[0] for key in self.vectors], ["new"])
        self.assertEqual(self.source.get().get("cleanup"), [])
        self.assertFalse(list(self.markers.stream()))

    def test_delete_uses_prior_owner_targets_and_retries_only_the_unconfirmed_remainder(self):
        self.importer(self.body)
        self.importer.__globals__.update(_pinecone_index_for=lambda *_: "new", PINECONE_INDEX="new")
        sources = self.source.parent
        sources.document("paused").set({"uid":self.owner, "pending":{"index":"old-worker"},
                                        "cleanup":[{"index":"old-retry","revision":"r"}]})
        sources.document("aborted").set({"uid":self.owner, "removeIndexes":["old-direct"]})
        sources.document("foreign").set({"uid":"visitor", "index":"foreign"})
        def fail(pc,index,ns,flt):
            if index == "old-worker":
                raise RuntimeError("interruption")
            self.apply_removal(pc,index,ns,flt)
        self.remove.side_effect = fail
        with self.assertRaises(self.error):
            self.delete_file(self.body)
        self.importer.__globals__.update(_pinecone_index_for=lambda *_: "newer", PINECONE_INDEX="newer")
        self.remove.side_effect = self.apply_removal
        self.assertEqual(self.delete_file(self.body), {"deleted":True})
        indexes = [call.args[1] for call in self.remove.call_args_list]
        self.assertEqual(indexes.count("old-worker"), 2)
        for index in ("old-direct", "old-retry", "primary"):
            self.assertEqual(indexes.count(index), 1)
        self.assertTrue({"foreign","newer"}.isdisjoint(indexes))
        self.assertEqual(self.vectors, {})

    def test_exact_path_also_removes_filename_only_legacy_sources_but_not_other_paths(self):
        bodies = [SimpleNamespace(**{**vars(self.body),"file_path":path,"source":origin})
                  for path,origin in (("folder1/diary.txt","custom"),("folder2/diary.txt","custom"),(None,"another"))]
        for payload in bodies:
            self.importer(payload)
        self.assertEqual(len(self.lookup()),3)
        self.delete_file(bodies[0])
        self.assertEqual([r["metadata"]["file_path"] for r in self.lookup()],["folder2/diary.txt"])
        self.delete_file(bodies[2])  # a name-only removal also covers named paths
        self.assertEqual(self.lookup(),[])
