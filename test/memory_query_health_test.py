"""Use real handlers with fake providers, without application startup."""
import ast
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock


class Failure(Exception):
    pass


class MemoryQueryTest(unittest.TestCase):
    def setUp(self):
        source = Path(__file__).resolve().parents[1] / "backend/app/main.py"
        tree = ast.parse(source.read_text())
        tree.body = [f for f in tree.body if isinstance(f, ast.FunctionDef)
                     and f.name in ("health", "memory_query")]
        for f in tree.body:
            f.decorator_list = []
        self.query = Mock(return_value={"matches": []})
        self.scope = dict(
            os=SimpleNamespace(getenv=lambda key, default: default),
            db=Mock(), FIREBASE_AVAILABLE=True, ThreadPoolExecutor=ThreadPoolExecutor,
            _health_lock=threading.Lock(), _health_until=0, _firestore_ready=False,
            time=SimpleNamespace(monotonic=Mock(return_value=1)),
            QueryResponse=SimpleNamespace, QueryRequest=SimpleNamespace, Request=object,
            HTTPException=Failure, EMBEDDING_MODEL="fake", PINECONE_INDEX="test",
            _pinecone_index_for=lambda *_: "primary", _query_with_timeout=self.query,
            _create_embeddings_with_timeout=Mock(return_value=([[1]], 1)), logger=Mock(),
            visible_matches=lambda db, uid, aid, rows, **kw: [r for r in rows if r["id"] != "revoked"],
            Dict=dict, Any=object)
        exec(compile(tree, str(source), "exec"), self.scope)
        self.payload = SimpleNamespace(user_id="u", avatar_id="a", query="text", top_k=2)

    def test_not_ready_without_firebase(self):
        self.assertEqual(self.scope["health"]()["status"], "healthy")
        for flag, db in [(False, object()), (True, None)]:
            self.scope.update(FIREBASE_AVAILABLE=flag, db=db)
            with self.assertRaisesRegex(Failure, "503"):
                self.scope["health"]()

    def test_empty_vs_failed(self):
        self.assertEqual(self.scope["memory_query"](self.payload).results, [])
        self.query.side_effect = TimeoutError()
        with self.assertRaisesRegex(Failure, "503"):
            self.scope["memory_query"](self.payload)
        self.scope["_create_embeddings_with_timeout"].side_effect = ValueError()
        with self.assertRaisesRegex(Failure, "503"):
            self.scope["memory_query"](self.payload)

    def test_runtime_failure_and_recovery(self):
        probe = self.scope["db"].document.return_value.get
        probe.side_effect = [None, TimeoutError("private failure"), None]
        self.assertEqual(self.scope["health"]()["status"], "healthy")
        self.assertEqual(self.scope["health"]()["status"], "healthy")
        probe.assert_called_once_with(field_paths=[], retry=None, timeout=2)
        self.scope["time"].monotonic.return_value = 6
        with self.assertRaisesRegex(Failure, "503") as err:
            self.scope["health"]()
        self.assertNotIn("private", str(err.exception))
        self.scope["time"].monotonic.return_value = 8
        self.assertEqual(self.scope["health"]()["status"], "healthy")

    def test_unavailable_primary_preserves_visible_legacy_results(self):
        missing = Failure("hidden index name")
        missing.status = 404
        def lookup(name, *_):
            if name == "primary":
                raise missing
            return {"matches": [{"id":"legacy"}]}
        self.query.side_effect = lookup
        result = self.scope["memory_query"](self.payload)
        self.assertTrue(result.partial)
        self.assertEqual(result.results, [{"id":"legacy"}])
        self.scope["logger"].warning.assert_called_once_with("Memory search partial: index not found")
        self.query.side_effect = missing
        with self.assertRaisesRegex(Failure, "503"):
            self.scope["memory_query"](self.payload)

    def test_bounds_before_embedding(self):
        for k in (0, -1, 21):
            self.payload.top_k = k
            with self.assertRaisesRegex(Failure, "422"):
                self.scope["memory_query"](self.payload)
        self.scope["_create_embeddings_with_timeout"].assert_not_called()

    def test_visible_chunks_before_limit(self):
        def row(key, score, part):
            return dict(id=key, score=score, metadata=dict(doc_id="doc", chunk_index=part))
        self.query.side_effect = lambda name, *_: {"matches":
            [row("revoked", 1, 0), row("best", .9, 0)] if name == "primary"
            else [row("copy", .8, 0), row("next", .7, 1)]}
        self.assertEqual([r["id"] for r in self.scope["memory_query"](self.payload).results],
                         ["best", "next"])
