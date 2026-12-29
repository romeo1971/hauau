"""Local deployment, latency and dispatch tests without SDK initialization or credentials."""
import ast
import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
import uuid
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[1]


class CloudRun(unittest.TestCase):
    def run_script(self, script, *args):
        return subprocess.run(["/bin/bash", "-c", """
            gcloud() {
                echo "CALL $*" >&2
                if [[ $3 == list ]]; then printf 'fixture-api\teurope-west1\n'; fi
            }
            source "$@"
        """, "fixture", "scripts/" + script, *args], env={"PATH": ""}, cwd=ROOT, timeout=3,
            capture_output=True, text=True)

    def test_project_required_and_no_traffic_switch(self):
        for script, args in (("cloud_run_tune.sh", ["-s", "fixture-api", "-r", "europe-west1"]),
                             ("cloud_run_tune_all.sh", [])):
            for invalid in ([], ["-p", "other"], ["-p", "hauau-dev", "-p", "hauau-prod"]):
                result = self.run_script(script, *args, *invalid)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("CALL", result.stderr)
            for project in ("hauau-dev", "hauau-prod"):
                result = self.run_script(script, *args, "-p", project)
                self.assertEqual(result.returncode, 0, result.stderr)
                calls = result.stderr.splitlines()
                self.assertEqual(len(calls), 2)
                for call in calls:
                    self.assertIn("--project=" + project, call)
                    self.assertNotIn("update-traffic", call)
                    self.assertNotIn("--to-latest", call)
                update, = [line for line in calls if "services update " in line]
                self.assertIn("--no-traffic", update)
                self.assertIn("--region=europe-west1", update)


class LocalDynamics(unittest.TestCase):
    def test_only_a_current_avatar_receives_a_revocable_link(self):
        source = (ROOT / 'backend/generate_dynamics_endpoint.py').read_text()
        tree = ast.parse(source)
        methods = [m for m in tree.body if isinstance(m, ast.FunctionDef)
                   and m.name in ('_active_owner', '_publish_idle')]
        scope = dict(firestore=SimpleNamespace(transactional=lambda fn: fn),
                     time=time, uuid=uuid, quote=quote, datetime=datetime, timezone=timezone)
        exec(compile(ast.Module(body=methods, type_ignores=[]), 'local-dynamics', 'exec'), scope)
        for project in ('hauau-dev', 'hauau-prod'):
            for mode in ('current', 'replaced', 'erasing', 'reserved'):
                bucket, db, doc = Mock(), Mock(), Mock()
                bucket.name = project + '.firebasestorage.app'
                doc.reference.id = 'avatar'
                doc.update_time = 1
                current = doc.reference.get.return_value
                current.update_time = 2 if mode == 'replaced' else 1
                current.to_dict.return_value = {'userId': 'owner'}
                marker = db.collection.return_value.document.return_value.get.return_value
                marker.exists = mode == 'erasing'
                marker.to_dict.return_value = {'deletionUntil': time.time()*1000+60000} if mode == 'reserved' else {}
                blob = bucket.blob.return_value
                args = (bucket, db, doc, 'basic', {}, 'local.mp4')
                if mode == 'current':
                    link = scope['_publish_idle'](*args)
                    self.assertIn(bucket.name + '/o/avatars%2Favatar%2Fdynamics%2Fbasic%2Fruns%2F', link)
                    self.assertTrue(link.endswith('&token=' + blob.metadata['firebaseStorageDownloadTokens']))
                    self.assertEqual(db.transaction.return_value.update.call_args.args[1]['dynamics.basic']['idleVideoUrl'], link)
                    blob.delete.assert_not_called()
                else:
                    with self.assertRaises(RuntimeError):
                        scope['_publish_idle'](*args)
                    db.transaction.return_value.update.assert_not_called()
                    blob.delete.assert_called_once_with(if_generation_match=blob.generation)
                blob.make_public.assert_not_called()
                self.assertEqual(blob.upload_from_filename.call_args.kwargs['if_generation_match'], 0)
        self.assertNotIn('print(json.dumps(result', source)


class RuntimeChecks(unittest.IsolatedAsyncioTestCase):
    async def test_unmatched_and_parameterized_paths_never_leak_into_logs_or_metrics(self):
        tree = ast.parse((ROOT / "backend/app/main.py").read_text())
        tree.body = [node for node in tree.body if getattr(node, "name", "") in {
            "timing_middleware", "_record_latency_sample", "latency_metrics", "_percentile"}]
        for method in tree.body:
            if method.name == "latency_metrics":
                self.assertIn("Depends(authorize_diagnostics)", ast.unparse(method.decorator_list[0]))
            method.decorator_list = []
        route = SimpleNamespace(path="/avatar/{id}")
        logger = Mock()
        scope = dict(time=time, logger=logger, Request=object, Dict=dict, Any=object,
                     app=SimpleNamespace(routes=[route]), _LAT_HIST={}, _LAT_MAX=500)
        exec(compile(tree, "timing", "exec"), scope)

        async def handler(request):
            return SimpleNamespace(status_code=200, headers={})

        for i in range(510):
            req = SimpleNamespace(scope={"route": route} if not i else {}, method="GET",
                                  url=SimpleNamespace(path=f"/avatar/private-id-{i}"))
            response = await scope["timing_middleware"](req, handler)
            self.assertIn("X-Response-Time-ms", response.headers)
        metrics = scope["latency_metrics"]()
        self.assertEqual({key: value["count"] for key, value in metrics.items()},
                         {"/avatar/{id}": 1, "<unmatched>": 500})
        self.assertNotIn("private-id", str(logger.info.call_args_list))

    async def test_dispatch_confirmation_retry_expired_claim_and_worker_ack(self):
        tree = ast.parse((ROOT / "modal_dynamics.py").read_text())
        generate = next(n for n in ast.walk(tree) if isinstance(n, ast.AsyncFunctionDef) and n.name == "generate")
        generate.decorator_list = []
        data = dict(project="hauau-dev", user_id="user", request_id="job", ticket="fixture", avatar_id="avatar")
        row = dict(state="trainingRunning", service="dynamics", avatarId="avatar", dynamicsId="basic",
                   ticketHash=hashlib.sha256(b'["fixture"]').hexdigest())
        receipt = Mock()
        receipt.get.return_value.to_dict.side_effect = row.copy
        tx = Mock()
        tx.update.side_effect = lambda ref, values: row.update(values)
        db = Mock()
        db.transaction.return_value = tx
        firestore = SimpleNamespace(transactional=lambda fn: fn, SERVER_TIMESTAMP=datetime.now(timezone.utc),
                                    DELETE_FIELD=None)

        class HttpError(Exception):
            def __init__(self, status_code, detail):
                super().__init__(detail)
                self.status_code = status_code

        provider = Mock()
        scope = dict(Request=object, datetime=datetime, timezone=timezone, _firebase=lambda project: (db, None),
                     _order=lambda *_: receipt, _account_erasing=lambda *_: False, generate_dynamics=provider,
                     asyncio=asyncio, json=json, uuid=uuid, HTTPException=HttpError)
        exec(compile(ast.Module(body=[generate], type_ignores=[]), "dynamics", "exec"), scope)
        request = SimpleNamespace(json=AsyncMock(return_value=data))
        with patch.dict(sys.modules, {"firebase_admin": SimpleNamespace(firestore=firestore)}):
            provider.spawn.side_effect = TimeoutError
            with self.assertRaises(HttpError) as lost:
                await scope["generate"](request)
            self.assertEqual(lost.exception.status_code, 503)
            self.assertFalse(row.get("dispatchAccepted"))
            self.assertFalse(row["dispatchClaim"])
            row.update(dispatchClaim="busy", dispatchAt=datetime.now(timezone.utc))
            with self.assertRaises(HttpError):
                await scope["generate"](request)
            self.assertEqual(provider.spawn.call_count, 1)
            row["dispatchAt"] -= timedelta(minutes=1)
            provider.spawn.side_effect = None
            for _ in range(2):
                self.assertEqual((await scope["generate"](request))["status"], "generating")
            self.assertEqual(provider.spawn.call_count, 2)
            self.assertTrue(row.pop("dispatchAccepted"))

            def lost_after_start(*args):
                row["workerStarted"] = True
                raise TimeoutError

            provider.spawn.side_effect = lost_after_start
            data["project"] = "hauau-prod"
            for _ in range(2):
                self.assertEqual((await scope["generate"](request))["status"], "generating")
            self.assertEqual(provider.spawn.call_count, 3)
            self.assertTrue(row["dispatchAccepted"])
            data["ticket"] = "wrong"
            with self.assertRaises(HttpError) as invalid:
                await scope["generate"](request)
            self.assertEqual(invalid.exception.status_code, 403)
