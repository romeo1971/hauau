"""Offline checks for the optional Modal worker. No SDK, dotenv or provider imports."""
import ast
import asyncio
import hashlib
import json
import math
from pathlib import Path
import re
from types import SimpleNamespace as Obj
import time
import unittest
from unittest.mock import AsyncMock, Mock


# Compact JSON SHA-256 from speechRoom/mediaKey, including a non-ASCII token.
UID, OWNER, AVATAR = "visitor_ä", "Own_er", "A✿🤖_avatar"
ROOMS = {
    "hauau-dev": "hauau-ab4dd1ce783cc04487892d01e0891d978f0d2b1fafdc399635e656c39e74723c",
    "hauau-prod": "hauau-7deccef355b9df2bac54c81b262ef65701dd79f7243eef3ba1338635b6073bc7",
}
ROOT = "avatars/" + AVATAR
CIRCLE = ROOT + "/circles/kreis"
MEMBER = CIRCLE + "/members/" + UID
PAYMENT = "liveAvatarPayments/" + OWNER + "/requests/one"
FACT = "avatarFactsQueue/f"


class Ref:
    def __init__(self, rows, path=""):
        self.rows, self.path = rows, path
        self.id = path.split("/")[-1]

    def collection(self, name):
        return Ref(self.rows, (self.path + "/" + name).strip("/"))

    document = collection

    def get(self, transaction):
        return Obj(reference=self, id=self.id, to_dict=lambda: self.rows.get(self.path))

    def where(self, field, op, value):
        assert op == "=="
        return Obj(get=lambda transaction: [v for k, v in self.rows.items()
                                            if k.startswith(self.path + "/") and v.get(field) == value])

    def get_all(self, refs, transaction):
        return [r.get(transaction) for r in reversed(refs)]

    def transaction(self, *, read_only):
        assert read_only
        return self


class Stream:
    def __init__(self, model, *, chat_ctx, tools, conn_options):
        self._llm, self._chat_ctx, self._conn_options = model, chat_ctx, conn_options
        self._event_ch = Mock()


class LiveWorker(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.env = {"LIVE_VOICE_CHAT": "1"}
        self.rows = {
            ROOT: {"isPublic": True, "userId": OWNER, "liveAvatar": {"agentId": "agent"}},
            CIRCLE: {"ownerId": OWNER, "active": True, "revision": "v1", "posts": [{}]},
            MEMBER: {"revision": "v1", "next": 1, "answers": 4},
            "ownerStorage/" + OWNER: {"plan": "month", "paidUntil": int(time.time()*1000)+60000},
            PAYMENT: {"avatarId": AVATAR, "agentId": "agent", "state": "ready"},
            FACT: {"user_id": OWNER, "avatar_id": AVATAR, "scope": "avatar",
                   "status": "approved", "fact_text": "Reviewed."},
        }
        self.db = Ref(self.rows)
        self.db.project = "hauau-dev"
        self.participant = Obj(identity=UID, sid="sid", metadata=json.dumps([AVATAR, "kreis", "v1"]))
        self.room = Obj(name=ROOMS[self.db.project], remote_participants={UID:self.participant}, metadata="",
                        local_participant=Obj(set_attributes=AsyncMock()))
        self.pc, self.mistral = Mock(), Mock()
        self.mistral.embeddings.create.return_value = Obj(data=[Obj(embedding=[1., 2.], index=0)])
        self.hit = Obj(id="fact-f", score=.9, metadata={
            "fact_id":"f", "source":"fact_review", "type":"approved_fact",
            "user_id":OWNER, "avatar_id":AVATAR, "text":"Reviewed."})
        self.index = self.pc.return_value.Index.return_value
        self.index.query.return_value = Obj(matches=[self.hit])
        self.scope = dict(asyncio=asyncio, hashlib=hashlib, json=json, math=math, time=time, re=re,
                          os=Obj(getenv=self.env.get), logger=Mock(), firestore=Obj(transactional=lambda fn:fn),
                          llm=Obj(LLM=object, LLMStream=Stream, ChatChunk=Obj, ChoiceDelta=Obj),
                          DEFAULT_API_CONNECT_OPTIONS=None, Pinecone=self.pc, openai=Mock(),
                          JobContext=object, FIREBASE_AVAILABLE=True, PINECONE_AVAILABLE=False,
                          AgentSession=Mock(return_value=Obj(start=AsyncMock())), Agent=Mock(),
                          bithuman=Mock(), silero=Mock(), RoomInputOptions=Obj, RoomOutputOptions=Obj)
        path = Path(__file__).resolve().parents[1] / "modal_bithuman_worker_serve.py"
        tree = ast.parse(path.read_text(encoding="utf-8"))
        tree.body = [node for node in tree.body if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
                     and node.name not in ("_database", "run_worker")]
        exec(compile(tree, str(path), "exec"), self.scope)
        self.scope["_database"] = lambda: self.db
        self.access = self.bind()
        await self.access.verify()
        self.kb = self.knowledge()

    def bind(self):
        return self.scope["LiveAccess"](self.db, self.room, self.participant)

    def knowledge(self):
        return self.scope["KnowledgeBase"](self.access, self.mistral, "synthetic")

    async def test_token_room_and_session_input(self):
        self.scope["bithuman"].AvatarSession.return_value.start = AsyncMock()
        ctx = Obj(room=self.room, connect=AsyncMock(), wait_for_participant=AsyncMock(return_value=self.participant))
        start = self.scope["AgentSession"].return_value.start
        self.env.clear()
        await self.scope["entrypoint"](ctx)
        ctx.connect.assert_not_awaited()
        self.env["LIVE_VOICE_CHAT"] = "1"
        self.db.project = "hauau-prod"
        await self.scope["entrypoint"](ctx)
        start.assert_not_awaited()
        self.room.name = ROOMS[self.db.project]
        self.room.metadata = "wrong-agent"
        await self.scope["entrypoint"](ctx)
        start.assert_not_awaited()
        self.room.local_participant.set_attributes.assert_not_awaited()
        self.room.metadata = ""
        await self.scope["entrypoint"](ctx)
        self.room.local_participant.set_attributes.assert_awaited_once_with({
            "hauau.agent": hashlib.sha256(b"agent").hexdigest(), "hauau.visitor": self.participant.sid})
        options = start.await_args.kwargs["room_input_options"]
        self.assertEqual(options.participant_identity, UID)
        self.assertIs(options.text_enabled, False)
        for data in ([AVATAR, "kreis", "v2"], [AVATAR, "other", "v1"], ["other", "kreis", "v1"],
                     [AVATAR, "kreis"], [AVATAR, "../", "v1"], {}, None):
            self.participant.metadata = json.dumps(data)
            with self.assertRaises(PermissionError):
                self.bind()

    async def test_live_session_uses_the_model_of_the_ready_receipt(self):
        avatar = self.scope["bithuman"].AvatarSession
        avatar.return_value.start = AsyncMock()
        ctx = Obj(room=self.room, connect=AsyncMock(), wait_for_participant=AsyncMock(return_value=self.participant))
        for model in ("essence", "expression"):
            self.rows[PAYMENT]["model"] = model
            self.rows[ROOT]["liveAvatar"]["model"] = model
            await self.scope["entrypoint"](ctx)
            self.assertEqual(avatar.call_args.kwargs["model"], model)
        self.rows[ROOT]["liveAvatar"]["model"] = "essence"
        with self.assertRaises(PermissionError):
            await self.bind().verify()
        del self.rows[ROOT]["liveAvatar"]["model"]
        session = self.bind()
        await session.verify()
        self.assertEqual(session.config["bithuman_model"], "expression")
        self.rows[PAYMENT]["model"] = "other"
        with self.assertRaises(PermissionError):
            await self.bind().verify()

    async def test_index_model_dimension_and_namespace(self):
        self.pc.return_value.Index.assert_called_once_with("avatars-index-own-er-a----avatar")
        self.assertEqual(await self.kb.query("Question"), {"f": "Reviewed."})
        self.mistral.embeddings.create.assert_called_once_with(model="mistral-embed", inputs=["Question"])
        args = self.index.query.call_args.kwargs
        self.assertEqual(args["namespace"], OWNER+"_"+AVATAR)
        self.assertEqual(args["vector"], [1., 2.] + [0.] * 1534)
        self.assertEqual(args["filter"]["user_id"], {"$eq": OWNER})
        self.assertEqual(args["filter"]["avatar_id"], {"$eq": AVATAR})
        self.env.update(PINECONE_INDEX="local", PINECONE_INDEX_MODE="shared", EMB_DIM="1",
                        MISTRAL_EMBED_MODEL="fixture-model")
        await self.knowledge().query("Next")
        self.pc.return_value.Index.assert_called_with("local")
        self.mistral.embeddings.create.assert_called_with(model="fixture-model", inputs=["Next"])
        self.assertEqual(self.index.query.call_args.kwargs["vector"], [1.])
        self.env["PINECONE_INDEX_MODE"] = "PER_AVATAR"
        self.assertEqual(self.scope["_fact_index"]("U"*60, "A"*60), "local-"+"u"*24+"-"+"a"*14)

    async def test_invalid_embeddings_never_reach_index(self):
        for vec in ([], [0.], [float("inf")], [True], [float("nan")], ["bad"]):
            self.mistral.embeddings.create.return_value = Obj(data=[Obj(embedding=vec)])
            self.assertEqual(await self.kb.query("Question"), {})
        self.index.query.assert_not_called()

    async def test_access_denied_before_embedding_or_search(self):
        for path, patch in [
            (ROOT, {"isPublic": False}), (ROOT, {"deleting": True}), (ROOT, {"userId":"changed"}),
            (ROOT, {"training":{"lipsyncEnabled":False}}), (ROOT, {"training":{"voiceCloneChatEnabled":False}}),
            (ROOT + "/avatarMembers/" + UID, {"blocked":True}),
            ("accountErasures/" + OWNER, {}), ("accountErasures/" + UID, {}),
            ("ownerStorage/" + OWNER, {"paidUntil":0}), ("ownerStorage/" + OWNER, {"plan":"other"}),
            (CIRCLE, {"active":False}), (CIRCLE, {"ownerId":"other"}), (CIRCLE, {"revision":"v2"}),
            (MEMBER, {"next":0}), (MEMBER, {"revision":"v2"}), (MEMBER, {"answers":5}),
            (PAYMENT, {"avatarId":"other"}), (PAYMENT, {"state":"pending"}), (PAYMENT, {"agentId":"other"}),
        ]:
            with self.subTest(path=path, patch=patch):
                original = self.rows.get(path)
                self.rows[path] = {**(original or {}), **patch}
                with self.assertRaises(PermissionError):
                    await self.kb.query("Question")
                if original is None:
                    del self.rows[path]
                else:
                    self.rows[path] = original
        self.room.remote_participants[UID] = Obj(**vars(self.participant))
        with self.assertRaises(PermissionError):
            await self.kb.query("Question")
        self.mistral.embeddings.create.assert_not_called()
        self.index.query.assert_not_called()

    async def test_require_exact_reviewed_avatar_fact(self):
        for key, value in [("scope", "user"), ("scope", None), ("status", "deleted"), ("status", "pending"),
                           ("user_id", "other"), ("avatar_id", "other"), ("fact_text", "changed")]:
            old = self.rows[FACT][key]
            self.rows[FACT][key] = value
            self.assertEqual(await self.kb.query("Question"), {})
            self.rows[FACT][key] = old
        for key in ("type", "source", "user_id", "avatar_id", "fact_id", "text"):
            old = self.hit.metadata[key]
            self.hit.metadata[key] = "wrong"
            self.assertEqual(await self.kb.query("Question"), {})
            self.hit.metadata[key] = old
        self.hit.id = "unreviewed"
        self.assertEqual(await self.kb.query("Question"), {})

    async def test_permission_lost_during_search_no_generation(self):
        def revoke(**kwargs):
            self.rows[MEMBER]["answers"] = 5
            return Obj(matches=[self.hit])
        self.index.query.side_effect = revoke
        stream = self.scope["LiveLLM"](self.access, self.kb).chat(chat_ctx=self.chat())
        with self.assertRaises(PermissionError):
            await stream._run()
        self.mistral.chat.complete.assert_not_called()
        stream._event_ch.send_nowait.assert_not_called()

    def chat(self):
        return Obj(items=[Obj(type="message", role="user", text_content="Question")])

    async def test_recheck_before_output_and_do_not_persist_context(self):
        for revoke in (False, True):
            def reply(**kwargs):
                if revoke:
                    self.rows[FACT]["status"] = "deleted"
                return Obj(id="answer", choices=[Obj(message=Obj(content="Answer"))])
            self.mistral.chat.complete.side_effect = reply
            ctx = self.chat()
            stream = self.scope["LiveLLM"](self.access, self.kb).chat(chat_ctx=ctx)
            await stream._run()
            self.assertIn("Reviewed.", self.mistral.chat.complete.call_args.kwargs["messages"][0]["content"])
            self.assertEqual(len(ctx.items), 1)
            self.assertEqual(stream._event_ch.send_nowait.call_count, int(not revoke))


if __name__ == "__main__":
    unittest.main()
