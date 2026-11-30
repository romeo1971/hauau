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
        names = {"_process_memory_insert", "_delete_raw_file", "delete_by_file", "memory_query"}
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
                self.source.update({"pending.leaseUntil": 0})
                self.assertEqual(self.importer(self.body).inserted, 1)
            finally:
                finish.set()
            with self.assertRaises(self.error) as rejected:
                late.result()
            self.assertEqual(rejected.exception.status_code, 409)
        self.assertEqual(self.upsert.call_count, 1)
        self.assertNotIn("pending", self.source.get().to_dict())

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
        self.assertEqual(self.lookup(),[])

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
