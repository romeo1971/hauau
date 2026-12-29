import ast
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from uuid import uuid4
from unittest.mock import Mock, patch
from backend.app import memory_sources as memory

ROOT = Path(__file__).resolve().parents[1]


def isolated_module(name, path, standins):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, standins):
        spec.loader.exec_module(module)
    return module


class LegacyWorkerAccessTest(unittest.TestCase):
    def test_owner_guard_precedes_provider_and_records_the_destination(self):
        body = {"user_id": "alice", "avatar_id": "a", "full_text": "Sample"}
        flask = SimpleNamespace(Flask=lambda _: SimpleNamespace(route=lambda *a, **k: lambda f:f),
                                jsonify=lambda *a, **k:a[0] if a else k,
                                request=SimpleNamespace(headers={},get_json=lambda **_:body))
        token = Mock(return_value={"uid": "alice"})
        db, tx, network = Mock(), Mock(), Mock()
        db.transaction.return_value = tx
        refs = {key:Mock() for key in ("avatars", "accountErasures", "creditPackageOrders")}
        db.collection.side_effect = lambda name:refs[name]
        avatar = refs["avatars"].document.return_value
        account = refs["accountErasures"].document.return_value
        account.get.return_value.exists = False
        refs["creditPackageOrders"].document.return_value.get.return_value.to_dict.return_value = {}
        lock = avatar.collection.return_value.document.return_value
        lock.get.return_value.to_dict.return_value = {}
        store = SimpleNamespace(transactional=lambda fn:fn,client=lambda:db,ArrayUnion=list)
        firebase = SimpleNamespace(get_app=lambda:None, auth=SimpleNamespace(verify_id_token=token), firestore=store)
        handler = isolated_module("old_worker", "worker_clean/app.py",
                                  {"requests":network,"firebase_admin":firebase,"flask":flask}).process
        self.assertEqual(handler()[1],401)
        flask.request.headers["Authorization"]="Bearer fixture"
        for profile in ({"userId":"bob"},{"userId":"alice","deleting":True}):
            avatar.get.return_value.to_dict.return_value=profile
            self.assertEqual(handler()[1],403)
        avatar.get.return_value.to_dict.return_value={"userId":"alice"}
        account.get.return_value.exists=True
        self.assertEqual(handler()[1],403)
        token.assert_called_with("fixture",check_revoked=True)
        tx.set.assert_not_called()
        network.get.assert_not_called()
        account.get.return_value.exists=False
        with patch.dict(os.environ, {"PINECONE_GLOBAL_INDEX":"demo-target","MISTRAL_API_KEY":"","PINECONE_API_KEY":""}):
            self.assertEqual(handler()[1],500)
        self.assertEqual(tx.set.call_args.args[1]["removeIndexes"],["demo-target"])
        tx.delete.assert_not_called()  # The fixture does not own the new claim.
        network.get.assert_not_called()


class MemoryImportTest(unittest.TestCase):
    def setUp(self):
        self.requests = Mock()
        self.importer = isolated_module("memory_import", "gcf_memory_py/memory_import.py", {"requests": self.requests})
        # Transport tests isolate Firestore; the separate emulator test exercises the real ledger.
        self.ledger_type = self.importer.ImportLedger
        ledger = Mock(key="fixture-source", index="fixture-index")
        ledger.begin.return_value = (0, "fixture-revision", 0, False)
        self.importer.ImportLedger = Mock(return_value=ledger)
        self.body = dict(user_id="test-owner", avatar_id="test-avatar", full_text="X" * 6000,
                         target_tokens=500, overlap=0, min_chunk_tokens=1)
        self.known = {}
        self.sizes = []
        def get(url, **kwargs):
            result = Mock(status_code=200)
            if url.endswith("/vectors/fetch"):
                ids = kwargs["params"]["ids"]
                result.json.return_value = {"vectors": {key: self.known[key] for key in ids if key in self.known}}
            else:
                result.json.return_value = {"host": "local.invalid"}
            return result
        self.requests.get.side_effect = get
        self.environment = patch.dict(os.environ, {"MISTRAL_API_KEY": "fixture", "PINECONE_API_KEY": "fixture",
                                                  "EMB_DIM": "3", "FAKE_EMB": "0", "ONLY_EMB": "0"})
        self.environment.start()
        self.addCleanup(self.environment.stop)

    def replies(self, ids, reject_batch=None, invalid_embedding=False):
        def post(url, **kwargs):
            result = Mock()
            body = kwargs["json"]
            if url.endswith("/vectors/delete"):
                where = body["filter"]
                for key, row in list(self.known.items()):
                    if all(row["metadata"].get(field) == match["$eq"] for field, match in where.items()):
                        del self.known[key]
            elif "input" in body:
                self.sizes.append(len(body["input"]))
                result.json.return_value = {"data": [
                    {"index": i, "embedding": [] if invalid_embedding else [1.0]} for i in range(len(body["input"]))]}
            else:
                ids.extend(row["id"] for row in body["vectors"])
                if len(ids) == reject_batch:
                    # Only one vector reached the target in the interrupted second batch.
                    self.known[body["vectors"][0]["id"]] = body["vectors"][0]
                    result.json.return_value = {"upsertedCount": 1}
                else:
                    self.known.update((row["id"], row) for row in body["vectors"])
                    result.json.return_value = {"upsertedCount": len(body["vectors"])}
            return result
        self.requests.post.side_effect = post

    def test_direct_and_worker_retry_without_duplicate_ids_or_false_success(self):
        for worker in (False, True):
            with self.subTest(worker=worker):
                self.known.clear()
                self.sizes.clear()
                self.body["full_text"] = "X" * 40000   # twenty 2,000-character chunks
                ids = []
                self.replies(ids, reject_batch=16)
                with self.assertRaisesRegex(RuntimeError, "Incomplete upsert"):
                    self.importer.import_text(self.body, worker=worker)
                restored = []
                self.replies(restored)
                self.assertEqual(self.importer.import_text(self.body, worker=worker)["inserted"], 20)
                self.assertEqual(self.sizes,[8,8,8,3])
                self.assertTrue(set(ids[:9]).isdisjoint(restored))
                self.assertEqual(len(self.known),20)
                self.assertEqual(self.importer.import_text(self.body, worker=worker)["inserted"],20)
                self.assertEqual(self.sizes,[8,8,8,3])

    def test_revocation_during_first_write_removes_only_the_attempted_revision(self):
        ledger = self.importer.ImportLedger.return_value
        ledger.release.return_value = True
        self.known["other"] = {"metadata": {"source_id": "fixture-source", "revision": "newer"}}
        for worker in (False, True):
            ids = []
            self.replies(ids)
            ledger.checkpoint.side_effect = [None, RuntimeError("superseded")]
            with self.assertRaisesRegex(RuntimeError, "superseded"):
                self.importer.import_text(self.body, worker=worker)
            ledger.release.assert_called_with(0)
            self.assertTrue(ids)
            self.assertEqual(list(self.known), ["other"])

    def test_invalid_limits_stop_before_claiming_or_embedding(self):
        for bad in (dict(full_text="x" * 5_000_001), dict(overlap=201), dict(target_tokens=199),
                    dict(target_tokens=2001), dict(min_chunk_tokens=501), dict(overlap=2.5), dict(overlap=True)):
            with self.assertRaises(self.importer.InvalidImport):
                self.importer.import_text({**self.body, **bad})
        self.importer.ImportLedger.assert_not_called()
        self.requests.get.assert_not_called()
        self.requests.post.assert_not_called()
        self.assertEqual(self.importer.parse_input({**self.body, "overlap": 200})[-2], 200)

    def test_revocation_after_completed_window_removes_earlier_vectors(self):
        ledger = self.importer.ImportLedger.return_value
        ledger.release.return_value = True
        ledger.checkpoint.side_effect = [None, None, self.importer.ImportConflict()]
        self.replies([])
        with self.assertRaises(self.importer.ImportConflict):
            self.importer.import_text(self.body)
        ledger.release.assert_called_with(0)
        ledger.marker.delete.assert_called_once()
        self.assertEqual(self.known, {})

    def test_invalid_and_failed_embeddings_never_write(self):
        for worker in (False, True):
            ids = []
            self.replies(ids, invalid_embedding=True)
            with self.assertRaisesRegex(RuntimeError, "Invalid embedding"):
                self.importer.import_text(self.body, worker=worker)
            self.assertEqual(ids, [])

    def test_short_tail_merges_without_duplicate_overlapping_text(self):
        text = "a" * 1800 + "b" * 250
        self.assertEqual(list(self.importer.chunks(text, 500, 100, 200)), [text])

    def test_fastapi_overlap_joins_the_original_character_or_token_slice(self):
        chunking = isolated_module("chunking", "backend/app/chunking.py", {})
        encoding = Mock()
        encoding.encode.side_effect = list
        encoding.decode.side_effect = "".join
        tk = Mock()
        tk.get_encoding.return_value = encoding
        for tokenizer, text in ((None, "ü" * 4000), (tk, "🎵" * 1000)):
            with patch.object(chunking, "_try_import_tiktoken", return_value=tokenizer):
                self.assertEqual(chunking.chunk_text(text), [{"index": 0, "text": text}])

    def test_http_direct_and_worker_report_partial_failure_and_resume(self):
        from types import SimpleNamespace
        import json
        request = Mock(method="POST", headers={"Authorization":"Bearer fixture"})
        request.get_json.return_value = {**self.body,"full_text":"X"*40000}
        passthrough = lambda fn: fn
        flask = SimpleNamespace(request=request, Flask=lambda *_:SimpleNamespace(post=lambda *_:passthrough),
                                jsonify=lambda *args, **kwargs: args[0] if args else kwargs)
        modules = {"memory_import":self.importer, "owner_access":SimpleNamespace(access_status=lambda *_:200),
                   "functions_framework":SimpleNamespace(http=passthrough), "flask":flask}
        direct = isolated_module("direct_route", "gcf_memory_py/main.py", modules)
        worker = isolated_module("worker_route", "gcf_memory_worker/app.py", modules)
        for kind, handler in (("direct",lambda:direct.memory_insert(request)),("worker",worker.process_task)):
            with self.subTest(kind=kind):
                self.known.clear()
                self.sizes.clear()
                self.replies([],reject_batch=16)
                self.assertEqual(handler()[1],503)
                self.replies([])
                result=handler()
                confirmed=json.loads(result[0]) if kind == "direct" else result
                self.assertEqual(confirmed["inserted"],20)
                self.assertEqual(self.sizes,[8,8,8,3])

    def test_separate_cloud_build_roots_ship_the_same_contract(self):
        self.assertEqual((ROOT / "gcf_memory_py/memory_import.py").read_bytes(),
                         (ROOT / "gcf_memory_worker/memory_import.py").read_bytes())
        self.assertEqual((ROOT / "gcf_memory_py/owner_access.py").read_bytes(),
                         (ROOT / "gcf_memory_worker/owner_access.py").read_bytes())

    def test_default_routes_share_work_and_honour_explicit_targets(self):
        self.importer.ImportLedger = self.ledger_type
        store, db, tx = Mock(), Mock(), Mock()
        store.client.return_value = db
        store.transactional = lambda fn: fn
        db.transaction.return_value = tx
        rows = {}
        def doc(key):
            ref = Mock(id=key)
            ref.get.side_effect = lambda **_: SimpleNamespace(to_dict=lambda: rows.get(key, {}).copy())
            return ref
        avatar = db.collection.return_value.document.return_value
        avatar.collection.return_value.document.side_effect = doc
        tx.update.side_effect = tx.set.side_effect = lambda ref, fields, **_: rows.setdefault(ref.id, {}).update(fields)
        with patch.dict(sys.modules, {"firebase_admin": SimpleNamespace(firestore=store)}), \
                patch.object(self.ledger_type, "_epoch", return_value=0):
            os.environ.pop("PINECONE_INDEX_MODE", None)
            for worker in (False, True):
                rows.clear()
                self.known.clear()
                self.sizes.clear()
                self.replies([])
                post = self.requests.post.side_effect
                def during(url, **kwargs):
                    if "input" in kwargs["json"]:
                        with self.assertRaises(self.importer.ImportPending):
                            self.importer.import_text(self.body, worker=not worker)
                    if url.endswith("/vectors/upsert"):
                        source = kwargs["json"]["vectors"][0]["metadata"]["source_id"]
                        self.assertEqual(rows[source]["index"], self.requests.get.call_args_list[0].args[0].split("/")[-1])
                    return post(url, **kwargs)
                self.requests.get.reset_mock()
                self.requests.post.side_effect = during
                first = self.importer.import_text(self.body, worker=worker)
                published, = [row for row in rows.values() if row.get("revision")]
                published.pop("index")  # pre-upgrade record with a known target in its key
                second = self.importer.import_text(self.body, worker=not worker)
                self.assertEqual(second, {**first, "batches": 0})
                self.assertEqual(published["index"], first["index_name"])
                self.assertEqual(self.sizes, [3])
                self.requests.post.side_effect = post
                with patch.dict(os.environ, {"PINECONE_INDEX_MODE": "per_avatar" if worker else "global"}):
                    other = self.importer.import_text(self.body, worker=not worker)
                self.assertNotEqual(other["index_name"], first["index_name"])
                self.assertEqual(self.sizes, [3, 3])
                self.assertEqual({row["index"] for row in rows.values() if row.get("revision")},
                                 {first["index_name"], other["index_name"]})

    @unittest.skipUnless(os.environ.get("FIRESTORE_EMULATOR_HOST", "").startswith("127.0.0.1:"),
                         "requires local Firestore")
    def test_worker_publication_respects_deletion_reimport_and_interrupted_writer(self):
        from google.auth.credentials import AnonymousCredentials
        from google.cloud.firestore_v1 import Client
        db = Client(project="demo-hauau-media", credentials=AnonymousCredentials())
        self.addCleanup(db.close)
        avatar = db.collection("avatars").document("worker-audit-" + uuid4().hex)
        self.body.update(avatar_id=avatar.id, file_path="folder/notes.txt", file_name="notes.txt")
        uid = self.body["user_id"]
        avatar.set({"userId": uid})
        fence = avatar.collection("memorySources").document(memory.raw_guard("path", self.body["file_path"]))
        visible = lambda: memory.visible_matches(db, uid, avatar.id, list(self.known.values()))
        self.importer.ImportLedger = self.ledger_type
        self.replies([])
        with patch("firebase_admin.firestore.client", return_value=db):
            count = self.importer.import_text(self.body, worker=True)["inserted"]
            self.assertEqual(len(visible()), count)
            fence.set({"uid": uid, "epoch": 1})
            self.assertEqual(visible(), [])
            post = self.requests.post.side_effect
            def remove_during_upsert(url, **options):
                result = post(url, **options)
                if url.endswith("/vectors/upsert"):
                    import time
                    markers = list(avatar.collection("imports").stream())
                    self.assertEqual(len(markers), 1)
                    self.assertGreater(markers[0].get("until"), int(time.time() * 1000))
                    fence.set({"uid": uid, "epoch": 2})
                return result
            self.requests.post.side_effect = remove_during_upsert
            with self.assertRaises(self.importer.ImportConflict):
                self.importer.import_text(self.body, worker=True)
            self.assertFalse(any(row["metadata"]["raw_generation"] == 1 for row in self.known.values()))
            self.assertFalse(list(avatar.collection("imports").stream()))
            self.assertEqual(visible(), [])
            self.requests.post.side_effect = post
            self.assertEqual(self.importer.import_text(self.body, worker=True)["inserted"], count)
            self.assertEqual(len(visible()), count)
            self.assertTrue(all(hit["metadata"]["raw_generation"] == 2 for hit in visible()))
            paid = list(self.sizes)
            self.assertEqual(self.importer.import_text(self.body, worker=True)["inserted"], count)
            self.assertEqual(self.sizes, paid)

    def test_gateway_reports_unknown_or_continuing_worker_as_pending(self):
        import requests
        req = Mock(method="POST", headers={"Authorization":"Bearer fixture"})
        req.get_json.return_value = self.body
        passthrough = lambda handler: handler
        flask = SimpleNamespace(request=req, jsonify=lambda *a, **k: a[0] if a else k,
                                Flask=lambda *_: SimpleNamespace(route=lambda *a, **k: passthrough,
                                                                 after_request=passthrough))
        gateway = isolated_module("memory_gateway", "gcf_memory_py/app.py",
                                  {"flask":flask, "memory_import":self.importer})
        with patch.dict(os.environ, {"WORKER_URL":"https://worker.invalid"}), patch.object(gateway.requests, "post") as post:
            post.side_effect = requests.ReadTimeout()
            body, code, headers = gateway.memory_insert()
            self.assertEqual((code, body["ok"], headers["Retry-After"]), (202, False, "2"))
            post.side_effect = None
            post.return_value = Mock(status_code=202)
            self.assertEqual(gateway.memory_insert()[1], 202)
            post.return_value = Mock(status_code=200, json=lambda: {"ok":True, "inserted":2})
            self.assertEqual(gateway.memory_insert(), {"ok":True, "inserted":2})

    @unittest.skipUnless(os.environ.get("FIRESTORE_EMULATOR_HOST", "").startswith("127.0.0.1:"),
                         "requires local Firestore")
    def test_time_slice_resumes_only_unfinished_chunks_and_hides_partial_results(self):
        import time
        from google.auth.credentials import AnonymousCredentials
        from google.cloud.firestore_v1 import Client
        db = Client(project="demo-hauau-media", credentials=AnonymousCredentials())
        self.addCleanup(db.close)
        aid = "timed-audit-" + uuid4().hex
        uid = self.body["user_id"]
        db.collection("avatars").document(aid).set({"userId":uid})
        self.body.update(avatar_id=aid, full_text="S" * 72000)
        self.importer.ImportLedger = self.ledger_type
        self.replies([])
        clock = SimpleNamespace(time=time.time, monotonic=lambda: 100 if len(self.known) >= 32 else 0)
        with patch("firebase_admin.firestore.client", return_value=db):
            with patch.object(self.importer, "time", clock), self.assertRaises(self.importer.ImportPending):
                self.importer.import_text(self.body, worker=True)
            self.assertEqual(sum(self.sizes), 32)
            self.assertFalse(memory.visible_matches(db, uid, aid, list(self.known.values())))
            self.assertEqual(self.importer.import_text(self.body, worker=True)["inserted"], 36)
            self.assertEqual(sum(self.sizes), 36)
            self.assertEqual(len(memory.visible_matches(db, uid, aid, list(self.known.values()))), 36)

    @unittest.skipUnless(os.environ.get("FIRESTORE_EMULATOR_HOST", "").startswith("127.0.0.1:"),
                         "requires local Firestore")
    def test_explicit_target_change_cannot_inherit_an_interrupted_worker_offset(self):
        import time
        from google.auth.credentials import AnonymousCredentials
        from google.cloud.firestore_v1 import Client
        db = Client(project="demo-hauau-media", credentials=AnonymousCredentials())
        self.addCleanup(db.close)
        avatar = db.collection("avatars").document()
        avatar.set({"userId":self.body["user_id"]})
        self.body.update(avatar_id=avatar.id, full_text="X" * 72000)
        self.importer.ImportLedger = self.ledger_type
        self.replies([])
        clock = SimpleNamespace(time=time.time, monotonic=lambda: 100 if len(self.known) >= 32 else 0)
        with patch("firebase_admin.firestore.client", return_value=db), patch.dict(os.environ, {
                "PINECONE_INDEX_MODE":"global", "PINECONE_GLOBAL_INDEX":"before"}):
            with patch.object(self.importer, "time", clock), self.assertRaises(self.importer.ImportPending):
                self.importer.import_text(self.body, worker=True)
            partial, = avatar.collection("memorySources").stream()
            self.assertEqual((partial.get("index"), partial.get("offset")), ("before", 32))
            os.environ["PINECONE_GLOBAL_INDEX"] = "after"
            self.known.clear()
            self.assertEqual(self.importer.import_text(self.body)["inserted"], 36)
            self.assertEqual(sum(self.sizes), 32 + 36)
            self.assertEqual(len(self.known), 36)
            rows = {r.get("index"):r.to_dict() for r in avatar.collection("memorySources").stream()}
            self.assertEqual(set(rows), {"before", "after"})
            self.assertNotIn("revision", rows["before"])
            self.assertNotEqual(rows["after"]["revision"], rows["before"]["staging"])

    def test_python_query_rejects_partial_retired_and_mixed_sources(self):
        path = "avatars/test-avatar/texts/diary.txt"
        key = memory.source_id(path)
        db = Mock()
        raw = Mock(id=key)
        raw.to_dict.return_value = {"revision": "active", "uid": "owner"}
        legacy = Mock(id="legacy")
        legacy.to_dict.return_value = {"suppressMixed": True}
        db.get_all.return_value = [raw, legacy]
        def hit(id, **meta):
            return {"id": id, "metadata": meta}
        hits = [hit("active", source_id=key, revision="active"), hit("partial", source_id=key, revision="new"),
                hit("legacy", file_path=path), hit("mixed", source="app", doc_id="mixed"),
                hit("relabelled", source_id=key, revision="active", legacy_mixed=True, source="app", doc_id="raw"),
                hit("summary", type="meta_summary"), hit("fact", type="approved_fact")]
        self.assertEqual([r["id"] for r in memory.visible_matches(db, "owner", "a", hits)], ["active", "fact"])

    def test_fastapi_source_parses_without_loading_runtime_configuration(self):
        ast.parse((ROOT / "backend/app/main.py").read_text())

    def test_profile_hits_require_the_current_owner_and_current_profile(self):
        db = Mock()
        snapshot = db.collection.return_value.document.return_value.get.return_value
        snapshot.to_dict.return_value = {"userId": "owner", "chatAdTopics": {"sport": "Golf"}}
        meta = {"source": "avatar_profile", "user_id": "owner", "avatar_id": "avatar"}
        current = {"metadata": {**meta, "text": '{"favoriteSport":"Golf"}'}}
        old = {"metadata": {**meta, "text": '{"favoriteSport":"Tennis"}'}}
        for rows, owner, wanted in (([old, current], "owner", [current]), ([current], "guest", [])):
            self.assertEqual(memory.visible_matches(db, owner, "avatar", rows), wanted)
        snapshot.to_dict.return_value = {"userId": "owner"}
        self.assertEqual(memory.visible_matches(db, "owner", "avatar", [current]), [])
