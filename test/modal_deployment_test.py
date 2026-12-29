"""Offline Modal deployment checks. No SDK, real CLI, endpoints or project configuration."""
import ast
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]


class ModalDeploymentTest(unittest.TestCase):
    def test_legacy_join_checks_an_active_room_worker_and_never_issues_visitor_tokens(self):
        import asyncio
        import hashlib
        import re
        from types import SimpleNamespace as Obj
        from unittest.mock import AsyncMock, Mock

        class Error(Exception):
            def __init__(self, status_code, detail):
                self.status_code = status_code

        source = ROOT / "modal_bithuman_complete_agent.py"
        tree = ast.parse(source.read_text())
        self.assertNotIn("/livekit/token", source.read_text())
        deploy = (ROOT / "deploy_all_modal.sh").read_text().splitlines()
        self.assertLess(deploy.index("modal deploy modal_bithuman_complete_agent.py"),
                        deploy.index("modal deploy orchestrator/modal_app.py"))
        tree.body = [node for node in tree.body if isinstance(node, ast.AsyncFunctionDef)]
        join = next(node for node in tree.body if node.name == "join")
        endpoint = next(call for call in join.decorator_list if ast.unparse(call.func) == "modal.fastapi_endpoint")
        self.assertIs(next(ast.literal_eval(k.value) for k in endpoint.keywords if k.arg == "requires_proxy_auth"), True)
        for node in tree.body:
            node.decorator_list = []
        env = {}
        scope = dict(os=Obj(getenv=env.get), re=re, asyncio=asyncio, hashlib=hashlib, print=Mock())
        exec(compile(tree, str(source), "exec"), scope)
        scope["run_agent"].local = scope["run_agent"]
        room = "hauau-" + "0"*64
        data = {"room": room, "agent_id": "fixture"}
        client = AsyncMock()
        client.__aenter__.return_value = client
        api = Obj(LiveKitAPI=lambda: client, ListParticipantsRequest=Obj,
                  ParticipantInfo=Obj(AGENT=4, STANDARD=0, ACTIVE=2))
        visitor = Obj(kind=0, state=2, sid="current")
        worker = Obj(kind=4, state=2, attributes={"hauau.visitor":"old",
                     "hauau.agent": hashlib.sha256(b"fixture").hexdigest()})
        client.room.list_participants.return_value = Obj(participants=[visitor, worker])
        call = lambda body: asyncio.run(scope["join"](body))
        with patch.dict(sys.modules, {"livekit": Obj(api=api), "fastapi": Obj(HTTPException=Error)}):
            self.assertEqual(call(data)["status"], "ignored")
            env["LIVE_VOICE_CHAT"] = "1"
            self.assertEqual(call({"health": True})["status"], "ok")
            with self.assertRaises(Error) as invalid:
                call({"room": "wrong", "agent_id": "fixture"})
            self.assertEqual(invalid.exception.status_code, 400)
            client.room.list_participants.assert_not_awaited()
            with self.assertRaises(Error) as stale:
                call(data)
            self.assertEqual(stale.exception.status_code, 503)
            worker.attributes["hauau.visitor"] = visitor.sid
            self.assertEqual(call(data), dict(status="already_running", **data))
            client.room.list_participants.assert_awaited_with(Obj(room=room))
            with self.assertRaises(Error):
                call(dict(data, agent_id="wrong"))
            worker.kind = 0
            worker.sid = "impostor"
            with self.assertRaises(Error):
                call(data)
            client.room.list_participants.side_effect = TimeoutError()
            with self.assertRaises(Error):
                call(data)
        scope["print"].assert_not_called()

    def test_public_dynamics_status_does_not_bind_or_read_secrets(self):
        self._check_public_status("modal_dynamics.py", "sunriza-dynamics")

    def test_public_orchestrator_status_does_not_bind_or_read_secrets(self):
        self._check_public_status("orchestrator/modal_app.py", "lipsync-orchestrator")

    def _check_public_status(self, path, app):
        source = ROOT / path
        tree = ast.parse(source.read_text())
        check = next(node for node in tree.body if isinstance(node, ast.FunctionDef)
                     and node.name == "check_secrets")
        decorators = {ast.unparse(call.func): call for call in check.decorator_list}
        function = decorators["app.function"]
        self.assertFalse(function.args)
        self.assertFalse(any(arg.arg in (None, "secrets") for arg in function.keywords))
        endpoint = decorators["modal.fastapi_endpoint"]
        method = next(arg.value for arg in endpoint.keywords if arg.arg == "method")
        self.assertEqual(ast.literal_eval(method), "GET")
        # Run just the handler without access to imports, environment or Modal.
        check.decorator_list = []
        scope = {"__builtins__": {}}
        exec(compile(ast.Module(body=[check], type_ignores=[]), str(source), "exec"), scope)
        self.assertEqual(scope["check_secrets"](), {"app": app, "status": "ok"})

    def test_retired_entry_points_fail_before_loading_modal(self):
        deploy = (ROOT / "deploy_all_modal.sh").read_text().splitlines()
        for old, active in (("modal_bithuman_serve.py", "modal_bithuman_worker_serve.py"),
                            ("modal_apps/liveportrait_ws/app.py", "modal_liveportrait_ws.py")):
            with self.subTest(old=old), patch.dict(sys.modules, {"modal": None}):
                with self.assertRaises(RuntimeError) as error:
                    runpy.run_path(str(ROOT / old))
                command = f"modal deploy {active}"
                self.assertIn(command, str(error.exception))
                self.assertIn(command, deploy)
                instructions = ast.get_docstring(ast.parse((ROOT / active).read_text()))
                self.assertIn(command, [line.removeprefix("Deploy: ").strip() for line in instructions.splitlines()])

    def check_cli(self, reply, status=0):
        # Restrict PATH to the Python interpreter. Only this shell function can answer as Modal.
        with tempfile.TemporaryDirectory(dir=ROOT) as folder:
            (Path(folder) / "python3").symlink_to(sys.executable)
            result = subprocess.run(
                ["/bin/bash", "-c", """
                    modal() {
                        [[ "$*" == "secret list --json" ]] || return 99
                        echo "private-fixture" >&2
                        printf '%s' "$REPLY_JSON"
                        return "$CLI_STATUS"
                    }
                    source ./check_all_modal_secrets.sh
                """],
                cwd=ROOT, timeout=5, capture_output=True, text=True,
                env={"PATH": folder, "REPLY_JSON": reply, "CLI_STATUS": str(status)},
            )
        self.assertNotIn("private-fixture", result.stdout + result.stderr)
        if result.returncode:
            self.assertEqual(result.stdout, "")
        return result

    def test_all_current_secret_declarations_are_required(self):
        # Read declarations as text to avoid importing any worker or initializing its SDK.
        names = set()
        for path in ("modal_bithuman_worker_serve.py", "modal_bithuman_complete_agent.py", "orchestrator/modal_app.py",
                     "modal_dynamics.py", "modal_liveportrait_ws.py"):
            for node in ast.walk(ast.parse((ROOT / path).read_text())):
                if isinstance(node, ast.Call) and ast.unparse(node.func) == "modal.Secret.from_name":
                    names.add(ast.literal_eval(node.args[0]))
        self.assertTrue(names)
        rows = [{"Name": name, "Created by": "private-fixture"} for name in sorted(names)]
        result = self.check_cli(json.dumps(rows + [{"Name": "private-fixture"}]))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("vorhanden", result.stdout)
        for index in range(len(rows)):
            with self.subTest(index=index):
                self.assertNotEqual(self.check_cli(json.dumps(rows[:index] + rows[index + 1:])).returncode, 0)
        self.assertNotEqual(self.check_cli(json.dumps(rows), status=2).returncode, 0)

    def test_unauthenticated_missing_or_malformed_output_never_succeeds(self):
        for reply in ("", "private-fixture", "{}", "[]", "[{}]", '[{"Name":null}]'):
            with self.subTest(reply=reply):
                self.assertNotEqual(self.check_cli(reply).returncode, 0)
