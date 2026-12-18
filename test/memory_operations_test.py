"""Exercise application handlers without importing application startup or provider clients."""
import ast
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import logging
import os
from pathlib import Path
from threading import Event
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from backend.app.avatar_publication import can_read_avatar
import uuid


SOURCE = Path(__file__).resolve().parents[1] / "backend/app/main.py"


def handlers(names, scope):
    tree = ast.parse(SOURCE.read_text())
    selected = [item for item in tree.body if isinstance(item, ast.FunctionDef) and item.name in names]
    for item in selected:
        item.decorator_list = []
    exec(compile(ast.Module(body=selected, type_ignores=[]), str(SOURCE), "exec"), scope)
    return scope


class MemoryOperationsTest(unittest.TestCase):
    def test_summary_provider_is_bounded_and_cannot_set_job_fields(self):
        provider = Mock()
        content = json.dumps({"summary":"fixture summary", "topics":["fixture"], "writer":"ignored"})
        provider.post.return_value.json.return_value = {"choices":[{"message":{"content":content}}]}
        scope = handlers({"_build_day_summary_with_llm"},
                         {"requests":provider, "MISTRAL_API_KEY":"fixture", "MISTRAL_MODEL":"fixture",
                          "json":json, "logger":logging.getLogger(__name__)})
        result = scope["_build_day_summary_with_llm"]([{"sender":"user","content":"fixture"}])
        self.assertEqual(result["summary"], "fixture summary")
        self.assertNotIn("writer", result)
        self.assertEqual(provider.post.call_args.kwargs["timeout"], (5,90))

    def test_embedding_diagnostic_requires_a_verified_admin(self):
        from fastapi import HTTPException
        auth = Mock(InvalidIdTokenError=ValueError, UserNotFoundError=LookupError, UserDisabledError=PermissionError)
        db = Mock()
        db.collection.return_value.document.return_value.get.return_value.exists = False
        auth.get_user.return_value = SimpleNamespace(custom_claims={"isAdmin": True}, disabled=False)
        scope = handlers({"verified_firebase_token", "authorize_diagnostics"},
                         {"FIREBASE_AVAILABLE":True, "auth":auth, "db":db, "Request":object, "HTTPException":HTTPException})
        check = scope["authorize_diagnostics"]
        for headers, token, error in [({}, {}, 401), ({"Authorization":"Bearer fixture"}, {}, 403)]:
            auth.verify_id_token.return_value = token
            with self.assertRaises(HTTPException) as result:
                check(SimpleNamespace(headers=headers))
            self.assertEqual(result.exception.status_code, error)
        auth.verify_id_token.return_value = {"uid":"operator", "isAdmin":True}
        request = SimpleNamespace(headers={"Authorization":"Bearer fixture"})
        check(request)
        auth.verify_id_token.assert_called_with("fixture", check_revoked=True)
        auth.get_user.return_value.custom_claims = {}
        with self.assertRaises(HTTPException):
            check(request)
        auth.get_user.return_value.custom_claims = {"isAdmin": True}
        db.collection.return_value.document.return_value.get.return_value.exists = True
        with self.assertRaises(HTTPException):
            check(request)
        endpoint = next(item for item in ast.parse(SOURCE.read_text()).body if getattr(item, "name", "") == "debug_embedding")
        self.assertIn("Depends(authorize_diagnostics)", ast.unparse(endpoint.decorator_list[0]))

    @unittest.skipUnless(os.environ.get("FIRESTORE_EMULATOR_HOST", "").startswith("127.0.0.1:"),
                         "requires local Firestore")
    def test_concurrent_summary_and_failed_index_retry_only_generate_one_summary(self):
        from firebase_admin import firestore
        from google.auth.credentials import AnonymousCredentials
        from google.cloud.firestore_v1 import Client
        db = Client(project="demo-hauau-media", credentials=AnonymousCredentials())
        self.addCleanup(db.close)
        uid, aid = "fixture-owner", "summary-audit-" + uuid.uuid4().hex
        yesterday = datetime.now(timezone.utc) - timedelta(days=1)
        db.collection("avatars").document(aid).set({"userId":uid})
        db.collection("avatarUserChats").document(uid+"_"+aid).collection("messages").document("fixture").set(
            {"content":"sample", "sender":"user", "timestamp":int(yesterday.timestamp()*1000)})
        started, resume = Event(), Event()
        def generate(messages, lang):
            started.set()
            if not resume.wait(8):
                raise AssertionError("summary test timed out")
            return {"summary":"fixture summary", "sentiments":[], "topics":[]}
        build, upsert = Mock(side_effect=generate), Mock(side_effect=[RuntimeError("fixture"), None])
        scope = handlers({"_write_reviewed_vector", "_chat_vector_access", "_maybe_generate_yesterday_summary", "_yyyymmdd", "_utc_midnight"}, {
            "db":db, "firestore":firestore, "FIREBASE_AVAILABLE":True, "datetime":datetime, "timezone":timezone,
            "timedelta":timedelta, "time":time, "uuid":uuid, "logger":logging.getLogger(__name__),
            "can_read_avatar":can_read_avatar, "_build_day_summary_with_llm":build, "_create_embeddings_with_timeout":lambda *a, **kw: ([[1.0]], 1),
            "EMBEDDING_MODEL":"fixture", "PINECONE_CLOUD":"fixture", "PINECONE_REGION":"fixture", "pc":None,
            "_pinecone_index_for":lambda *args: "fixture", "ensure_index_exists":lambda **kw:None,
            "upsert_vector":upsert, "delete_by_filter":Mock()})
        run = scope["_maybe_generate_yesterday_summary"]
        with ThreadPoolExecutor() as pool:
            first = pool.submit(run, uid, aid)
            try:
                self.assertTrue(started.wait(8))
                run(uid, aid)
                self.assertEqual(build.call_count, 1)
            finally:
                resume.set()
            first.result(timeout=8)
        run(uid, aid)
        run(uid, aid)
        ref = db.collection("users").document(uid).collection("avatars").document(aid).collection("dailySummaries")
        row = ref.document(yesterday.strftime("%Y%m%d")).get().to_dict()
        self.assertEqual((row["summary"], row["indexed"]), ("fixture summary", True))
        self.assertNotIn("writer", row)
        self.assertEqual((build.call_count, upsert.call_count), (1, 2))
