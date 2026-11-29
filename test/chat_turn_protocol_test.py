"""Exercise the Python turn protocol without importing the dotenv-enabled API process."""
import ast
import hashlib
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
TURN = ROOT / "backend/app/chat_turn.py"


class HttpError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status_code = status


class Store:
    def __init__(self):
        self.rows = {}

    def transaction(self):
        return self

    def collection(self, name):
        return Ref(self, name)

    def set(self, ref, data, merge=False):
        self.rows[ref.path] = {**(self.rows.get(ref.path, {}) if merge else {}), **data}

    def update(self, ref, data):
        self.rows[ref.path].update(data)


class Ref:
    def __init__(self, db, path):
        self.db, self.path = db, path
        self.id = path.split("/")[-1]

    def collection(self, name):
        return Ref(self.db, self.path + "/" + name)

    document = collection

    def get(self, transaction):
        return SimpleNamespace(to_dict=lambda: self.db.rows.get(self.path))


class ChatTurnTest(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("backend.app.isolated_chat_turn", TURN)
        module = importlib.util.module_from_spec(spec)
        modules = {
            "fastapi": SimpleNamespace(HTTPException=HttpError),
            "firebase_admin": SimpleNamespace(firestore=SimpleNamespace(transactional=lambda fn: fn)),
        }
        with patch.dict(sys.modules, modules):
            spec.loader.exec_module(module)
        self.module = module
        self.db = Store()
        self.db.rows["avatars/test"] = {"userId": "tester"}

    def turn(self):
        return self.module.ChatTurn(self.db, "tester", "test", "synthetic-turn-0001", "Grüße")

    def test_python_claims_match_cloud_receipts_and_preserve_user_question(self):
        winner, standby = self.turn(), self.turn()
        self.assertIsNone(winner.begin())
        self.assertEqual(self.db.rows[winner.receipt.path]["digest"], hashlib.sha256("Grüße".encode()).hexdigest())
        with self.assertRaises(HttpError) as caught:
            standby.begin()
        self.assertEqual(caught.exception.status_code, 202)
        self.db.rows[winner.question.path]["highlightIcon"] = "heart"
        winner.release()
        self.assertIsNone(standby.begin())
        with self.assertRaises(HttpError) as caught:
            winner.finish("stale")
        self.assertEqual(caught.exception.status_code, 409)
        standby.finish("Antwort")
        self.db.rows[winner.receipt.path]["speechPendingUntil"] = 9999999999999
        with self.assertRaises(HttpError) as caught:
            self.turn().begin()
        self.assertEqual(caught.exception.status_code, 202)
        self.db.rows[winner.receipt.path].update(speechPendingUntil=1, speechStatus="unknown")
        crash_replay = self.turn()
        self.assertEqual(crash_replay.begin(), "Antwort")
        self.assertEqual(crash_replay.speech_status, "unknown")
        self.db.rows[winner.receipt.path].update(speechPendingUntil=0, speechStatus="accepted")
        replay = self.turn()
        self.assertEqual(replay.begin(), "Antwort")
        self.assertEqual(replay.speech_status, "accepted")
        self.db.rows[winner.receipt.path]["speechStatus"] = "rejected"
        rejected_replay = self.turn()
        self.assertEqual(rejected_replay.begin(), "Antwort")
        self.assertEqual(rejected_replay.speech_status, "rejected")
        self.assertEqual(self.db.rows[winner.question.path]["highlightIcon"], "heart")
        self.assertEqual(self.db.rows[winner.reply.path]["message_id"], "a-synthetic-turn-0001")

    def test_handler_passes_exact_question_id_to_generation_and_replays_without_running_it(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        endpoint = next(n for n in source.body if getattr(n, "name", None) == "chat_with_avatar")
        endpoint.decorator_list = []
        scope = {"__name__":"fixture.main","__package__":"fixture", "db":self.db,
                 "ChatRequest":object,"ChatResponse":lambda **v:v,"Request":object}
        calls = []
        def generate(payload, request, turn, source_message_id):
            calls.append(source_message_id)
            turn.finish("Antwort")
            return {"answer":"Antwort"}
        scope["_generate_chat_answer"] = generate
        exec(compile(ast.Module(body=[endpoint], type_ignores=[]), "chat-handler", "exec"),scope)
        payload = SimpleNamespace(user_id="tester",avatar_id="test",turn_id="synthetic-turn-0001",message="Grüße")
        with patch.dict(sys.modules, {"fixture.chat_turn":self.module}):
            for _ in range(2):
                self.assertEqual(scope["chat_with_avatar"](payload,None)["answer"],"Antwort")
        self.assertEqual(calls, ["u-synthetic-turn-0001"])


class SpeechConfirmationTest(unittest.IsolatedAsyncioTestCase):
    async def test_orchestrator_confirms_only_a_successful_downstream_response(self):
        import os
        import asyncio
        source = ast.parse((ROOT / "orchestrator/py_asgi_app.py").read_text())
        endpoint = next(n for n in source.body if getattr(n, "name", None) == "speak")
        endpoint.decorator_list = []
        guard = next(n for n in source.body if getattr(n, "name", None) == "require_live_voice")
        scope = {"os": os, "asyncio": asyncio, "Request": object, "room_to_agent": {"room": "agent"},
                 "HTTPException": lambda **details: RuntimeError(details["status_code"])}
        exec(compile(ast.Module(body=[guard], type_ignores=[]), "test-voice-gate", "exec"), scope)
        with patch.dict(os.environ, {"LIVE_VOICE_CHAT":"0"}), self.assertRaises(RuntimeError):
            scope["require_live_voice"]()
        exec(compile(ast.Module(body=[endpoint], type_ignores=[]), "test-speak", "exec"), scope)
        class Request:
            async def json(self):
                return {"room": "room", "text": "fixture", "turn_id": "synthetic-turn-0001"}
        class Client:
            def __init__(self, timeout):
                self.timeout = timeout
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return False
            async def post(self, url, json):
                if json.get("turn_id") != "synthetic-turn-0001": raise ValueError("missing correlation")
                return response

        with patch.dict(os.environ, {"LIVE_VOICE_CHAT":"1", "BITHUMAN_AGENT_SPEAK_URL": "unused"}), patch.dict(
                sys.modules, {"httpx": SimpleNamespace(AsyncClient=Client)}):
            for code, body, expected in [(200, {"status": "ok"}, "ok"), (204, None, "ok"),
                    (200, {"status": "ignored"}, "rejected"), (200, {"success": False}, "unknown"),
                    (403, None, "rejected"), (503, None, "unknown")]:
                def check_status():
                    if code >= 400:
                        raise RuntimeError("HTTP error")
                response = SimpleNamespace(status_code=code, raise_for_status=check_status, json=lambda: body,
                    content=b"fixture" if body else b"", headers={"content-type": "application/json"})
                self.assertEqual(await scope["speak"](Request()), {"status": expected})

if __name__ == "__main__":
    unittest.main()

