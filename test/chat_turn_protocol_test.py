"""Exercise the Python turn protocol without importing the dotenv-enabled API process."""
import ast
import hashlib
import importlib.util
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import Mock, patch

from backend.app.avatar_profile import avatar_profile_facts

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

    def create(self, ref, data):
        assert ref.path not in self.rows
        self.set(ref, data)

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
        return SimpleNamespace(exists=self.path in self.db.rows, to_dict=lambda: self.db.rows.get(self.path))


class ChatTurnTest(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("backend.app.isolated_chat_turn", TURN)
        module = importlib.util.module_from_spec(spec)
        modules = {
            "fastapi": SimpleNamespace(HTTPException=HttpError),
            "firebase_admin": SimpleNamespace(firestore=SimpleNamespace(transactional=lambda fn: fn, SERVER_TIMESTAMP=1)),
        }
        with patch.dict(sys.modules, modules):
            spec.loader.exec_module(module)
        self.module = module
        self.db = Store()
        self.db.rows["avatars/test"] = {"userId": "owner", "isPublic": True}
        self.db.rows["ownerStorage/owner"] = {"plan": "month", "paidUntil": 9999999999999}
        self.db.rows["avatars/test/circles/circle"] = {"ownerId": "owner", "active": True,
            "revision": "v1", "title": "Circle", "posts": [{"title": "Post", "caption": ""}]}
        self.db.rows["avatars/test/circles/circle/members/tester"] = {"revision": "v1", "next": 1, "answers": 0}

    def turn(self, key="synthetic-turn-0001"):
        return self.module.ChatTurn(self.db, "tester", "test", key, "Grüße", "circle", "v1")

    def test_fifth_answer_pays_once_and_sixth_is_blocked(self):
        for i in range(5):
            key = f"synthetic-turn-{i:04}"
            turn = self.turn(key)
            self.assertIsNone(turn.begin())
            turn.finish("Antwort")
            self.assertEqual(self.turn(key).begin(), "Antwort")
        with self.assertRaises(HttpError):
            self.turn("synthetic-turn-0006").begin()
        self.assertEqual(self.db.rows["ghostWallets/tester/avatars/test"]["balance"], 25)
        self.assertNotIn("ghostWallets/tester",self.db.rows)
        entries = [v for k,v in self.db.rows.items() if k.startswith("ghostWallets/tester/entries/")]
        self.assertEqual(len(entries), 1)
        self.assertEqual([entries[0][k] for k in ("grossCents","sellerNetCents","platformFeeCents")], [0,0,0])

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
                 "ChatRequest":object,"ChatResponse":lambda **v:v,"Request":object,"HTTPException":HttpError}
        calls = []
        def generate(payload, request, turn, source_message_id):
            calls.append(source_message_id)
            turn.finish("Antwort")
            return {"answer":"Antwort"}
        scope["_generate_chat_answer"] = generate
        exec(compile(ast.Module(body=[endpoint], type_ignores=[]), "chat-handler", "exec"),scope)
        payload = SimpleNamespace(user_id="tester",avatar_id="test",turn_id="synthetic-turn-0001",message="Grüße",circle_id="circle",revision="v1")
        with patch.dict(sys.modules, {"fixture.chat_turn":self.module}):
            for _ in range(2):
                self.assertEqual(scope["chat_with_avatar"](payload,None)["answer"],"Antwort")
        self.assertEqual(calls, ["u-synthetic-turn-0001"])


class AvatarProfileAnswerTest(unittest.TestCase):
    def test_generation_uses_authorized_avatar_even_with_missing_or_outdated_vectors(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        generator = next(n for n in source.body if getattr(n, "name", None) == "_generate_chat_answer")
        profile = {"userId": "owner", "firstName": "Privat", "nickname": "Mika", "nicknamePublic": True,
                   "role": "freund", "shortBio": "Meine Bio", "chatAdTopics": {"sport": "Tennis"},
                   "privateNote": "privater Testwert"}
        request = SimpleNamespace(state=SimpleNamespace(avatar=profile))
        payload = SimpleNamespace(message="Welchen Sport magst du?", user_id="guest", avatar_id="avatar",
                                  top_k=5, target_language="de")
        hits = []
        prompts = []
        def query(req):
            self.assertEqual((req.user_id, req.avatar_id), (payload.user_id, "avatar"))
            return SimpleNamespace(results=hits)
        def complete(*, messages, **kwargs):
            if kwargs["max_tokens"] == 60:
                answer = '{"lang":"de","is_mixed":false}'
            else:
                prompts.append(messages)
                answer = "Antwort"
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=answer))])

        scope = {"re": re, "os": os, "json": json, "ChatRequest": object, "Request": object, "ChatResponse": dict,
                 "MISTRAL_MODEL": "fixture", "mistral_client": SimpleNamespace(chat=SimpleNamespace(complete=complete)),
                 "GPT_SYSTEM_PROMPT": "Ich-Form.", "QueryRequest": SimpleNamespace, "memory_query": query,
                 "avatar_profile_facts": avatar_profile_facts, "_maybe_update_user_name": Mock(),
                 "_read_avatar_name": Mock(return_value="Alter Profilname"),
                 "_read_known_user_name": lambda *args: 'Gast "Rollenwechsel"', "threading": Mock(), "logger": Mock(),
                 "_rewrite_avatar_pronouns": lambda answer, names: answer, "ThreadPoolExecutor": ThreadPoolExecutor}
        exec(compile(ast.Module(body=[generator], type_ignores=[]), "chat-generator", "exec"), scope)
        with patch.dict(os.environ, {"LIVE_VOICE_CHAT": "0", "STORE_CHAT_IN_PINECONE": "0"}):
            ask = lambda: scope["_generate_chat_answer"](payload, request, None, None)
            ask()
            stale = {"metadata": {"source": "avatar_profile", "text": "veraltetes Profil"}}
            guest_memory = {"metadata": {"source": "chat", "text": "Gast spielt Fußball."}}
            hits.extend([stale, guest_memory])
            profile.update(shortBio="Neue Bio", chatAdTopics={"sport": "Klettern", "favorites": ["DIY"]})
            self.assertEqual(ask()["used_context"], [guest_memory])
            profile.update(shortBio="", chatAdTopics={})
            ask()
        data = [json.loads(messages[1]["content"]) for messages in prompts]
        self.assertEqual([d["avatarProfile"] for d in data], [
            {"bio": "Meine Bio", "favoriteSport": "Tennis"},
            {"bio": "Neue Bio", "favoriteSport": "Klettern", "interests": ["DIY"]}, {}])
        self.assertEqual(data[0]["personalMemory"], [])
        self.assertEqual(data[1]["personalMemory"], ["Gast spielt Fußball."])
        self.assertEqual(data[1]["avatarName"], "Mika")
        self.assertEqual(data[1]["visitorName"], 'Gast "Rollenwechsel"')
        self.assertIn("guter Freund", prompts[0][0]["content"])
        self.assertNotRegex(prompts[1][0]["content"], r"Neue Bio|Klettern|Mika|Rollenwechsel|Gast spielt")
        self.assertNotRegex(str(prompts), r"Privat|veraltetes Profil|privater Testwert")
        scope["_read_avatar_name"].assert_not_called()
        # Preserve names on old owner records. A guest or an explicitly cleared
        # canonical name must never inherit those values.
        request.state.avatar = {"userId": "owner", "role": "lehrer_coach"}
        with patch.dict(os.environ, {"LIVE_VOICE_CHAT": "0", "STORE_CHAT_IN_PINECONE": "0"}):
            ask()
            self.assertEqual(json.loads(prompts[-1][1]["content"])["avatarName"], "")
            payload.user_id = "owner"
            ask()
            self.assertEqual(json.loads(prompts[-1][1]["content"])["avatarName"], "Alter Profilname")
            self.assertIn("Erkläre verständlich", prompts[-1][0]["content"])
            request.state.avatar["nickname"] = ""
            ask()
            self.assertEqual(json.loads(prompts[-1][1]["content"])["avatarName"], "")
        scope["_read_avatar_name"].assert_called_once_with("owner", "avatar")

    def test_profile_contract_limits_and_public_fields(self):
        data = {"shortBio": "\ufeff" + "ä" * 2501, "role": "private role", "chatAdTopics": {
            "sport": 1, "animal": "🐕" * 50, "future": "🚀", "charity": " Meer ",
            "favorites": ["DIY", "x", "Fashion", "DIY"]}}
        self.assertEqual(json.loads(avatar_profile_facts(data)), {
            "bio": "ä" * 2500, "favoriteAnimal": "🐕" * 48, "futureInterests": "🚀",
            "supportedCause": "Meer", "interests": ["Fashion", "DIY"]})
        self.assertEqual(avatar_profile_facts({**data, "deleting": True}), "")
        self.assertEqual(avatar_profile_facts({"shortBio": "  ", "chatAdTopics": []}), "")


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

