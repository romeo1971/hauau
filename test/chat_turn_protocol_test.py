"""Exercise the Python turn protocol without importing the dotenv-enabled API process."""
import ast
import hashlib
import importlib.util
import json
import os
import re
from concurrent.futures import Future, ThreadPoolExecutor
from threading import BoundedSemaphore
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
import time
import uuid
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

    def delete(self, ref):
        self.rows.pop(ref.path, None)

    def get_all(self, refs, **kwargs):
        return [ref.get() for ref in refs]


class Ref:
    def __init__(self, db, path):
        self.db, self.path = db, path
        self.id = path.split("/")[-1]

    def collection(self, name):
        return Ref(self.db, self.path + "/" + name)

    document = collection

    @property
    def parent(self):
        return Ref(self.db, self.path.rsplit("/", 1)[0])

    def get(self, transaction=None):
        data = self.db.rows.get(self.path)
        return SimpleNamespace(id=self.id, create_time=1, exists=data is not None,
                               to_dict=lambda: dict(data) if data is not None else None)

    def where(self, *_):
        query = Mock()
        query.where.return_value.order_by.return_value.limit.return_value.get.side_effect = lambda **kwargs: [
            Ref(self.db, path).get() for path in self.db.rows if path.startswith(self.path + "/")]
        return query


class AccessTest(unittest.TestCase):
    def test_firestore_errors_are_private_for_facts_history_and_avatar_info(self):
        import logging
        import typing
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        methods = [n for n in source.body if getattr(n, "name", "") in {
            "_get_chat_history", "get_avatar_info", "list_avatar_facts", "_is_index_missing_error",
            "get_voice_state", "set_voice_state"}]
        for fn in methods:
            fn.decorator_list = []
        logger = logging.getLogger("test.fact-review")
        db = Mock()
        db.collection.side_effect = RuntimeError("private-firestore-detail")
        scope = dict(db=db, FIREBASE_AVAILABLE=True, logger=logger, HTTPException=HttpError,
                     List=list, Dict=dict, Any=typing.Any, FailedPrecondition=LookupError, InvalidArgument=ValueError,
                     VoiceStateGetRequest=object, VoiceStateSetRequest=object,
                     _read_voice_state=Mock(side_effect=RuntimeError("private-firestore-detail")),
                     _write_voice_state=Mock(side_effect=RuntimeError("private-firestore-detail")),
                     AvatarInfoRequest=object, AvatarInfoResponse=SimpleNamespace,
                     FactListRequest=object, FactListResponse=SimpleNamespace)
        exec(compile(ast.Module(body=methods,type_ignores=[]),"fact-errors","exec"),scope)
        request = SimpleNamespace(user_id="owner",avatar_id="avatar",voice=Mock())
        with self.assertLogs(logger) as logs:
            self.assertEqual(scope["_get_chat_history"]("owner","avatar"), ([],False))
            self.assertIsNone(scope["get_avatar_info"](request).avatar_image_url)
            for name in ("list_avatar_facts","get_voice_state","set_voice_state"):
                with self.assertRaises(HttpError) as failure:
                    scope[name](request)
                self.assertEqual(failure.exception.status_code,500)
                self.assertTrue(failure.exception.__suppress_context__)
                self.assertNotIn("private-firestore-detail",str(failure.exception))
            db.collection.side_effect = ValueError("private-firestore-detail")
            self.assertEqual(scope["list_avatar_facts"](request).items,[])
        self.assertNotIn("private-firestore-detail"," ".join(logs.output))
        self.assertFalse(any(record.exc_info for record in logs.records))

    def test_dynamics_checks_erasure_before_work_upload_and_publication(self):
        source = ast.parse((ROOT / "modal_dynamics.py").read_text())
        methods = [n for n in ast.walk(source) if isinstance(n,ast.FunctionDef)
                   and n.name in {"_account_erasing","start","same_source","begin_upload","publish"}]
        for fn in methods:
            fn.decorator_list = []
        db = Store()
        receipt, avatar = Ref(db,"orders/job"), Ref(db,"avatars/avatar")
        db.set(receipt,{"state":"trainingRunning"})
        db.set(avatar,{"userId":"owner"})
        scope = dict(db=db, uid="owner", dynamics_id="demo", receipt=receipt, avatar_ref=avatar,
                     firestore=SimpleNamespace(SERVER_TIMESTAMP=1), hashlib=hashlib, json=json)
        exec(compile(ast.Module(body=methods,type_ignores=[]),"dynamics-checks","exec"),scope)
        self.assertTrue(scope["start"](db))
        self.assertTrue(scope["begin_upload"](db))
        db.set(Ref(db,"accountErasures/owner"),{"phase":"authentication"})
        with self.assertRaisesRegex(RuntimeError,"no longer active"):
            scope["publish"](db)
        self.assertEqual(db.rows[avatar.path],{"userId":"owner"})
        db.set(receipt,{"state":"trainingRunning"})
        with self.assertRaisesRegex(RuntimeError,"unavailable"):
            scope["begin_upload"](db)
        self.assertFalse(scope["start"](db))
        self.assertEqual(db.rows[receipt.path],{"state":"trainingRunning","providerStatus":"failed"})

    def test_inference_stops_only_its_own_cancelled_job(self):
        from subprocess import DEVNULL, TimeoutExpired
        tree = ast.parse((ROOT / "modal_dynamics.py").read_text())
        fn = next(n for n in tree.body if getattr(n, "name", "") == "_run_inference")
        for active in (True, False, "error"):
            process = Mock()
            process.wait.side_effect = [TimeoutExpired("fixture", 10),0]
            scope = dict(subprocess=SimpleNamespace(Popen=Mock(return_value=nullcontext(process)),
                                                    DEVNULL=DEVNULL, TimeoutExpired=TimeoutExpired))
            exec(compile(ast.Module(body=[fn],type_ignores=[]),"inference","exec"),scope)
            if active == "error":
                process.wait.side_effect = [TimeoutExpired("fixture", 10), TimeoutExpired("fixture", 5), -9]
                with self.assertRaises(ConnectionError):
                    scope["_run_inference"](["fixture"], {}, Mock(side_effect=ConnectionError()))
                process.terminate.assert_called_once()
                process.kill.assert_called_once()
                continue
            result = scope["_run_inference"](["fixture"],{},lambda:active)
            scope["subprocess"].Popen.assert_called_once_with(["fixture"],env={},stdout=DEVNULL,stderr=DEVNULL)
            self.assertEqual(result,0 if active else None)
            self.assertEqual(process.terminate.call_count,int(not active))
            process.kill.assert_not_called()

    def test_summaries_and_chat_do_not_restore_a_revoked_vector(self):
        from backend.app.avatar_publication import can_read_avatar
        from backend.app.memory_sources import source_id
        tree = ast.parse((ROOT / "backend/app/main.py").read_text())
        methods = [n for n in tree.body if getattr(n, "name", "") in {
            "_write_reviewed_vector", "_chat_vector_access", "_store_chat_in_pinecone", "_maybe_rolling_summary",
            "_maybe_generate_yesterday_summary", "_utc_midnight", "_yyyymmdd"}]
        for kind in ("chat", "rolling", "daily"):
            for revoke in (True, False, "lost_response", "commit_timeout", "before_commit",
                           "question", "reply", "during_summary"):
                if revoke == "during_summary" and kind != "daily":
                    continue
                if kind == "rolling" and revoke in ("question", "reply"):
                    continue
                if kind == "chat" and revoke in ("commit_timeout", "before_commit"):
                    continue
                db = Store()
                avatar = db.collection("avatars").document("a")
                db.set(avatar, {"userId":"u"})
                day = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y%m%d")
                daily = Ref(db, "users/u/avatars/a/dailySummaries/" + day)
                if kind == "daily":
                    db.set(daily, {"indexed":False, "summary":"ready"})
                def update(ref, data):
                    committing = data.get("indexed") or "summary_seq" in data
                    if committing and revoke == "before_commit":
                        raise TimeoutError("not committed")
                    Store.update(db, ref, data)
                    if committing and revoke == "commit_timeout":
                        raise TimeoutError("committed")
                db.update = update
                source = avatar.collection("memorySources").document(source_id("text"))
                db.set(source, {"uid":"u","revision":"r","index":"ix"})
                chat = Ref(db, "avatarUserChats/u_a/messages")
                turn = SimpleNamespace(question=chat.document("u-synthetic-turn-0001"),
                                       reply=chat.document("a-synthetic-turn-0001"))
                for ref, sender, value in ((turn.question,"user","q"),(turn.reply,"avatar","a")):
                    db.set(ref, {"user_id":"u","avatar_id":"a","content":value,"sender":sender})
                def summarize(rows, lang):
                    if revoke == "during_summary":
                        db.delete(turn.question)
                    return {"summary":"regenerated"}
                def upsert(*args):
                    if revoke in ("question", "reply"):
                        db.delete(getattr(turn, revoke))
                    if revoke in (True, "lost_response"):
                        db.update(avatar, {"deleting":True})
                    if revoke=="lost_response":
                        raise TimeoutError("fixture")
                provider, cleanup = Mock(side_effect=upsert), Mock()
                model = Mock()
                model.chat.complete.return_value.choices = [SimpleNamespace(message=SimpleNamespace(content="ok"))]
                scope = dict(db=db, can_read_avatar=can_read_avatar, source_id=source_id, uuid=uuid, time=time,
                    datetime=datetime, timedelta=timedelta, timezone=timezone, FIREBASE_AVAILABLE=True,
                    firestore=SimpleNamespace(transactional=lambda fn:fn, DELETE_FIELD=None), pc=Mock(),
                    mistral_client=model, MISTRAL_MODEL="local", EMBEDDING_MODEL="local", logger=Mock(),
                    os=SimpleNamespace(getenv=lambda k,default:default), PINECONE_CLOUD="",PINECONE_REGION="",
                    _pinecone_index_for=lambda *args:"ix", ensure_index_exists=Mock(),
                    _build_day_summary_with_llm=summarize,
                    _create_embeddings_with_timeout=Mock(return_value=([[1]],1)),
                    upsert_vector=provider,delete_by_filter=cleanup)
                exec(compile(ast.Module(body=methods,type_ignores=[]),"late-vector","exec"),scope)
                if kind == "chat":
                    scope["_store_chat_in_pinecone"]("u","a","q","a",turn)
                elif kind == "daily":
                    scope["_maybe_generate_yesterday_summary"]("u","a")
                    if revoke in ("question", "reply", "during_summary"):
                        self.assertNotIn(daily.path, db.rows)
                        if revoke == "during_summary":
                            provider.assert_not_called()
                            scope["_create_embeddings_with_timeout"].assert_not_called()
                            continue
                    else:
                        self.assertEqual(db.rows[daily.path]["indexed"], revoke in (False, "commit_timeout"))
                        self.assertEqual(db.rows[daily.path]["summary"], "regenerated")
                else:
                    scope["_maybe_rolling_summary"]("ix","u_a",[{"id":"r-0","metadata":{"text":"fixture"}}],
                        source,"u","r",lambda tx:not db.rows[avatar.path].get("deleting"))
                    self.assertNotIn("fixture",str(db.rows))
                provider.assert_called_once()
                self.assertEqual(scope["logger"].warning.call_count, int(revoke=="lost_response"))
                meta = provider.call_args.args[-1]["metadata"]
                if kind == "daily":
                    self.assertEqual(meta["source_message_ids"], [turn.question.id, turn.reply.id])
                    self.assertFalse({"summary", "sentiments", "topics"} & meta.keys())
                if kind == "chat":
                    self.assertEqual([meta["question_id"], meta["reply_id"]], [turn.question.id, turn.reply.id])
                    self.assertFalse({"user_message", "avatar_response", "conversation_text"} & meta.keys())
                if revoke in (True, "lost_response", "before_commit", "question", "reply"):
                    key = dict(chat="chat_writer",rolling="revision",daily="summary_writer")[kind]
                    cleanup.assert_called_once()
                    self.assertEqual(cleanup.call_args.args[-1][key],{"$eq":meta[key]})
                elif kind in ("chat", "daily"):
                    cleanup.assert_not_called()
                else:
                    self.assertNotIn({"$eq":provider.call_args.args[-1]["metadata"]["revision"]},
                                     [call.args[-1].get("revision") for call in cleanup.call_args_list])
                    self.assertEqual(db.rows[source.parent.document(source_id("rolling-summary-v1")).path]["revision"],
                                     provider.call_args.args[-1]["metadata"]["revision"])

    def test_owner_checks_for_both_memory_importers(self):
        for folder in ("gcf_memory_py", "gcf_memory_worker"):
            tree = ast.parse((ROOT / folder / "owner_access.py").read_text())
            check = next(n for n in tree.body if getattr(n, "name", "") == "access_status")
            auth = Mock(InvalidIdTokenError=ValueError, UserNotFoundError=LookupError, UserDisabledError=PermissionError)
            auth.verify_id_token.return_value = {"uid": "member"}
            deleted, avatar = Mock(exists=False), Mock()
            avatar.to_dict.return_value = {"userId":"member"}
            db = Mock()
            def collection(name):
                result = Mock()
                result.document.return_value.get.return_value = {"accountErasures":deleted, "avatars":avatar}[name]
                return result
            db.collection.side_effect = collection
            scope = {"auth":auth, "firestore":SimpleNamespace(client=lambda:db)}
            exec(compile(ast.Module(body=[check], type_ignores=[]), folder, "exec"), scope)
            invoke = lambda: scope["access_status"]("Bearer fixture", {"user_id":"member","avatar_id":"a"})
            self.assertEqual(invoke(), 200)
            auth.verify_id_token.assert_called_once_with("fixture", check_revoked=True)
            deleted.exists = True
            self.assertEqual(invoke(), 403)
            auth.verify_id_token.side_effect = PermissionError()
            self.assertEqual(invoke(), 401)

    def test_diagnostics_recheck_current_claims(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        methods = [n for n in source.body if getattr(n,"name","") in ("verified_firebase_token","authorize_diagnostics")]
        auth = Mock(InvalidIdTokenError=ValueError, UserNotFoundError=LookupError, UserDisabledError=PermissionError)
        auth.verify_id_token.return_value = {"uid":"u","isAdmin":True}
        auth.get_user.return_value = SimpleNamespace(disabled=False,custom_claims={"isAdmin":True})
        db = Mock()
        deletion = db.collection.return_value.document.return_value.get.return_value
        deletion.exists = False
        scope = dict(auth=auth,db=db,Request=object,FIREBASE_AVAILABLE=True,HTTPException=HttpError)
        exec(compile(ast.Module(body=methods,type_ignores=[]),"admin","exec"),scope)
        invoke = lambda: scope["authorize_diagnostics"](SimpleNamespace(headers={"Authorization":"Bearer fixture"}))
        invoke()
        auth.verify_id_token.assert_called_with("fixture", check_revoked=True)
        auth.get_user.return_value.custom_claims.clear()
        with self.assertRaises(HttpError):
            invoke()
        auth.get_user.return_value.custom_claims["isAdmin"]=True
        deletion.exists=True
        with self.assertRaises(HttpError):
            invoke()
        auth.verify_id_token.side_effect=PermissionError()
        with self.assertRaises(HttpError) as revoked:
            invoke()
        self.assertEqual(revoked.exception.status_code,401)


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

    def test_invalid_name_cannot_displace_live_source(self):
        for i, value in enumerate(("Ich heiße Änne", "Mein Name ist 123", "Ich heisse !", "Ich heiße A")):
            turn = self.module.ChatTurn(self.db, "tester", "test", f"synthetic-turn-{i:04}", value, "circle", "v1")
            turn.begin()
            self.assertEqual(self.db.rows[turn.chat.path]["nameSource"], "u-synthetic-turn-0000")
            turn.finish("Antwort")

    def test_interleaved_retries_reuse_each_turn(self):
        for key in ("synthetic-turn-0001", "synthetic-turn-0002"):
            turn = self.turn(key)
            self.assertIsNone(turn.begin())
            turn.finish(key)
        self.assertEqual(self.turn().begin(), "synthetic-turn-0001")
        self.assertEqual(self.db.rows[turn.member.path]["answers"], 2)

    def test_utf16_limits_are_checked_before_writes(self):
        def make(message):
            return self.module.ChatTurn(self.db, 'tester', 'test', 'synthetic-turn-0001', message, 'circle', 'v1')
        before = dict(self.db.rows)
        for value, code in [(' \ufeff\n', 400), ('\ud800', 400), ('a'*16001, 403), ('😀'*8000+'x', 403)]:
            with self.assertRaises(HttpError) as caught:
                make(value)
            self.assertEqual(caught.exception.status_code, code)
        self.assertEqual(before, self.db.rows)
        self.assertIsNone(make('😀'*8000).begin())

    def test_heartbeat_then_crash_recovery_is_fenced(self):
        first, retry = self.turn(), self.turn()
        with patch.object(time, 'time', return_value=1000) as clock:
            first.begin()
            clock.return_value += 15
            self.assertTrue(first.renew())
            clock.return_value += 31
            for other, code in [(retry, 202), (self.turn('synthetic-turn-0002'), 409)]:
                with self.assertRaises(HttpError) as caught:
                    other.begin()
                self.assertEqual(caught.exception.status_code, code)
            clock.return_value += 15
            self.assertFalse(first.renew())
            retry.begin()
            self.assertFalse(first.renew())
            first.release()
            with self.assertRaises(HttpError):
                first.finish("late")
            retry.finish("current")
            self.assertEqual(self.turn().begin(), "current")
            self.assertEqual(self.db.rows[first.member.path]["answers"], 1)

    def test_erasing_owner_blocks_claim_and_late_bonus(self):
        guard = "creditPackageOrders/owner"
        self.db.rows[guard] = {"deletionUntil": 9999999999999}
        with self.assertRaises(HttpError):
            self.turn().begin()
        self.db.rows[guard]["deletionUntil"] = 1
        turn = self.turn()
        self.db.rows[turn.member.path]["answers"] = 4
        turn.begin()
        self.db.rows["accountErasures/owner"] = {"phase": "avatars"}
        with self.assertRaises(HttpError):
            turn.finish("late")
        self.assertNotIn(turn.reply.path, self.db.rows)
        self.assertNotIn("ghostWallets/tester/avatars/test", self.db.rows)

    def test_fifth_answer_pays_once_and_sixth_is_blocked(self):
        for i in range(5):
            key = f"synthetic-turn-{i:04}"
            turn = self.turn(key)
            self.assertIsNone(turn.begin())
            turn.finish("Antwort")
            self.assertEqual(self.turn(key).begin(), "Antwort")
        with self.assertRaises(HttpError) as caught:
            self.turn("synthetic-turn-0006").begin()
        self.assertEqual(caught.exception.status_code, 403)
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
                 "os":SimpleNamespace(getenv=lambda key,default:default),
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
            request = SimpleNamespace(state=SimpleNamespace(avatar={"userId":"owner"}))
            for _ in range(2):
                self.assertEqual(scope["chat_with_avatar"](payload,request)["answer"],"Antwort")
        self.assertEqual(calls, ["u-synthetic-turn-0001"])

    def test_saturated_worker_queue_releases_unconfirmed_turn_and_preserves_accepted_work(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        methods = [n for n in source.body if getattr(n, "name", "") in ("chat_with_avatar","_submit_chat_work")]
        for fn in methods:
            fn.decorator_list = []
        slots, pool, pending, persist = BoundedSemaphore(1), Mock(), Future(), Mock()
        pool.submit.return_value = pending
        def finish(payload, request, turn, source):
            turn.finish("Antwort")
            return SimpleNamespace(answer="Antwort")
        generate = Mock(side_effect=finish)
        scope = {"__name__":"fixture.main","__package__":"fixture","db":self.db,
                 "ChatRequest":object,"ChatResponse":SimpleNamespace,"Request":object,"HTTPException":HttpError,
                 "os":SimpleNamespace(getenv=lambda key,default:"1"), "_CHAT_SLOTS":slots,"_CHAT_WORKERS":pool,
                 "_generate_chat_answer":generate, "_persist_chat_memory":persist}
        exec(compile(ast.Module(body=methods,type_ignores=[]),"queue-turn","exec"),scope)
        turn = self.turn()
        payload = SimpleNamespace(user_id=turn.uid,avatar_id=turn.aid,turn_id=turn.receipt.id,
                                  message=turn.message,circle_id="circle",revision="v1")
        request = SimpleNamespace(state=SimpleNamespace(avatar=self.db.rows[turn.avatar.path]))
        ask = lambda: scope["chat_with_avatar"](payload,request)
        with patch.dict(sys.modules, {"fixture.chat_turn":self.module}):
            slots.acquire()
            with self.assertRaises(HttpError) as busy:
                ask()
            self.assertEqual(busy.exception.status_code,503)
            self.assertEqual(self.db.rows[turn.receipt.path]["state"],"retry")
            self.assertNotIn(turn.reply.path,self.db.rows)
            generate.assert_not_called()
            slots.release()
            generate.side_effect = RuntimeError("generation failed")
            with self.assertRaises(RuntimeError):
                ask()
            generate.side_effect = finish
            self.assertEqual(ask().answer,"Antwort")
            self.assertFalse(slots.acquire(blocking=False))
            self.assertEqual(ask().answer,"Antwort")  # replay bypasses saturation
            pool.submit.assert_called_once()
            pool.submit.call_args.args[0]()
            pending.set_result(None)
            persist.assert_called_once()
            self.assertTrue(slots.acquire(blocking=False))
            self.assertEqual(self.db.rows[turn.member.path]["answers"],1)


class AvatarProfileAnswerTest(unittest.TestCase):
    @staticmethod
    def language_defs(source):
        return [node for node in source.body if getattr(node, "name", "") == "_chat_language"
                or isinstance(node, ast.Assign) and ast.unparse(node.targets[0]) == "_CHAT_LANGUAGES"]

    def test_chat_language_is_an_app_locale_before_the_first_prompt(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        request = next(n for n in source.body if getattr(n, "name", "") == "ChatRequest")
        validate = next(n for n in request.body if getattr(n, "name", "") == "check_chat_types")
        validate.decorator_list = []
        scope = {"HTTPException":HttpError}
        exec(compile(ast.Module(body=[*self.language_defs(source), validate], type_ignores=[]), "language", "exec"), scope)
        params = {"message":"hello", "circle_id":"circle", "revision":"one"}
        check = scope["check_chat_types"]
        self.assertEqual(check(None, params), params)
        tags = {path.stem for path in (ROOT / "assets/lang").glob("*.json") if path.name != "lang.template.json"}
        self.assertEqual(set(scope["_CHAT_LANGUAGES"].values()), tags)
        for tag in tags:
            data = check(None, dict(params, target_language=tag.lower()))
            self.assertEqual(data["target_language"], tag)
        for value in ("en\nextra", "en-US", "zz", "x" * 10000, "", "dе", [], 1):
            with self.assertRaises(HttpError) as error:
                check(None, dict(params, target_language=value))
            self.assertEqual(error.exception.status_code, 400)
            self.assertEqual(str(error.exception), "Unsupported chat language")

    def test_only_live_owner_search_can_return_chat_excerpts(self):
        from backend.app.memory_sources import visible_matches
        db = Store()
        db.set(Ref(db, "avatars/a"), {"userId":"u"})
        messages = Ref(db, "avatarUserChats/u_a/messages")
        question = messages.document("u-synthetic-turn-0001")
        reply = messages.document("a-synthetic-turn-0001")
        identity = {"user_id": "u", "avatar_id": "a"}
        db.set(question, {**identity, "sender":"user", "content":"current"})
        db.set(reply, {**identity, "sender":"avatar", "content":"reply"})
        ids = [question.id, reply.id]
        day = Ref(db, "users/u/avatars/a/dailySummaries/20261212")
        db.set(day, {"summary":"current", "summary_writer":"revision", "indexed":True,
                     "source_message_ids":ids, "source_created":[1,1]})
        chat = {**identity, "type":"chat_conversation", "question_id":question.id, "reply_id":reply.id}
        daily = {**identity, "type":"user_daily_summary", "summary_writer":"revision",
                 "source_message_ids":ids, "date":day.id}
        hits = [{"metadata":{**meta, "text":"stale"}} for meta in (chat, daily,
                {**chat, "reply_id":"another"}, {**daily, "summary_writer":"older"})]
        self.assertFalse(visible_matches(db, "u", "a", hits))
        lookup = lambda: visible_matches(db, "u", "a", hits, include_chat=True)
        current = lookup()
        self.assertEqual(len(current), 2)
        self.assertNotIn("stale", str(current))
        self.assertEqual(current[0]["metadata"]["user_message"], "current")
        self.assertEqual(current[1]["metadata"]["summary"], "current")
        db.set(Ref(db, "avatars/a"), {"userId":"other"})
        self.assertFalse(lookup())
        db.set(Ref(db, "avatars/a"), {"userId":"u"})
        db.delete(reply)
        self.assertFalse(lookup())

    def test_fact_status_and_private_profile_visibility(self):
        from backend.app.memory_sources import visible_matches
        db = Store()
        db.set(Ref(db, "avatars/a"), {"userId":"owner"})
        fact = Ref(db, "avatarFactsQueue/item")
        identity = {"user_id":"owner", "avatar_id":"a"}
        db.set(fact, {**identity, "fact_text":"fixture", "status":"approved", "scope":"user"})
        hit = {"metadata":{**identity, "fact_id":fact.id, "type":"approved_fact", "text":"fixture"}}
        profile = {"metadata":{"source":"profile", "text":"private"}}
        rows = [hit, profile]
        self.assertEqual(visible_matches(db, "owner", "a", rows), rows)
        self.assertFalse(visible_matches(db, "guest", "a", rows))
        db.update(fact, {"scope":"avatar"})
        self.assertEqual(visible_matches(db, "guest", "a", rows), [hit])
        db.update(fact, {"status":"deleted"})
        self.assertEqual(visible_matches(db, "owner", "a", rows), [profile])

    def test_chat_name_never_falls_back_to_account_profile(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        reader = next(n for n in source.body if getattr(n, "name", None) == "_read_known_user_name")
        store = Mock()
        scope = {"db": store, "FIREBASE_AVAILABLE": True, "Optional": __import__("typing").Optional}
        exec(compile(ast.Module(body=[reader], type_ignores=[]), "name_lookup", "exec"), scope)
        record = store.collection.return_value.document.return_value.get.return_value
        message = store.collection.return_value.document.return_value.collection.return_value.document.return_value.get.return_value
        pointer = {"nameSource": "u-synthetic-turn-0001"}
        message.to_dict.return_value = {"sender": "user", "user_id": "viewer", "avatar_id": "avatar", "content": "Ich heiße Gast"}
        for data, expected in [({}, None), ({"user_name": "Gast"}, None), (pointer, "Gast")]:
            store.reset_mock()
            record.to_dict.return_value = data
            self.assertEqual(scope["_read_known_user_name"]("viewer", "avatar"), expected)
            store.collection.assert_called_once_with("avatarUserChats")
        message.to_dict.return_value = None
        self.assertIsNone(scope["_read_known_user_name"]("viewer", "avatar"))

    def test_second_synthesis_requires_explicit_rejection(self):
        import base64
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        generator = next(n for n in source.body if getattr(n, "name", None) == "_generate_chat_answer")
        blocks = [n for n in ast.walk(generator) if isinstance(n, ast.If)
                  and ast.unparse(n.test).startswith("tts_enabled")]
        self.assertEqual(len(blocks), 2)
        code = compile(ast.Module(body=sorted(blocks, key=lambda n: n.lineno), type_ignores=[]), "tts", "exec")
        for status in (None, 200, 202, 302, 401, 408, 429, 500, 503):
            with self.subTest(status=status):
                provider, fallback = Mock(), Mock()
                if status is None:
                    provider.post.side_effect = TimeoutError()
                else:
                    provider.post.return_value = SimpleNamespace(status_code=status, content=b"audio")
                scope = dict(tts_enabled=True, tts_b64=None, base64=base64, answer="text",
                             requests=provider, texttospeech=fallback, logger=Mock(), payload=Mock(),
                             request=Mock(), speech_access=Mock(return_value={"voice_id": "test"}),
                             os=SimpleNamespace(getenv=lambda key, default=None: "mock" if key == "ELEVENLABS_API_KEY" else default))
                exec(code, scope)
                provider.post.assert_called_once()
                self.assertEqual(fallback.TextToSpeechClient.call_count, int(status in (401, 429)))
                if status == 200:
                    self.assertEqual(scope["tts_b64"], "YXVkaW8=")

    def test_generation_uses_authorized_avatar_even_with_missing_or_outdated_vectors(self):
        source = ast.parse((ROOT / "backend/app/main.py").read_text())
        generator = next(n for n in source.body if getattr(n, "name", None) == "_generate_chat_answer")
        require_question = next(n for n in source.body if getattr(n, "name", None) == "_require_chat_question")
        profile = {"userId": "owner", "firstName": "Privat", "nickname": "Mika", "nicknamePublic": True,
                   "role": "freund", "shortBio": "Meine Bio", "chatAdTopics": {"sport": "Tennis"},
                   "privateNote": "privater Testwert"}
        request = SimpleNamespace(state=SimpleNamespace(avatar=profile))
        payload = SimpleNamespace(message="Welchen Sport magst du?", user_id="guest", avatar_id="avatar",
                                  top_k=5, target_language="de", request_audio=False)
        hits = []
        prompts = []
        classification = {"lang":"de", "is_mixed":False}
        def query(req):
            self.assertEqual((req.user_id, req.avatar_id), (payload.user_id, "avatar"))
            return SimpleNamespace(results=hits, partial=not hits)
        def complete(*, messages, **kwargs):
            if kwargs["max_tokens"] == 60:
                answer = json.dumps(classification)
            else:
                prompts.append(messages)
                answer = "Antwort"
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=answer))])

        scope = {"re": re, "os": os, "json": json, "ChatRequest": object, "Request": object, "ChatResponse": dict,
                 "MISTRAL_MODEL": "fixture", "mistral_client": SimpleNamespace(chat=SimpleNamespace(complete=complete)),
                 "GPT_SYSTEM_PROMPT": "Ich-Form.", "QueryRequest": SimpleNamespace, "memory_query": query,
                 "avatar_profile_facts": avatar_profile_facts, "_maybe_update_user_name": Mock(),
                 "_read_avatar_name": Mock(return_value="Alter Profilname"),
                 "_read_known_user_name": lambda *args: 'Gast "Rollenwechsel"', "_submit_chat_work": Mock(), "logger": Mock(),
                 "_rewrite_avatar_pronouns": lambda answer, names: answer, "ThreadPoolExecutor": ThreadPoolExecutor}
        exec(compile(ast.Module(body=[*self.language_defs(source),require_question,generator], type_ignores=[]), "chat-generator", "exec"), scope)
        with patch.dict(os.environ, {"LIVE_VOICE_CHAT": "0", "STORE_CHAT_IN_PINECONE": "0"}):
            ask = lambda: scope["_generate_chat_answer"](payload, request, None, None)
            ask()
            stale = {"metadata": {"source": "avatar_profile", "text": "veraltetes Profil"}}
            guest_memory = {"metadata": {"source": "chat", "text": "Gast spielt Fußball."}}
            hits.extend([stale, guest_memory, {"metadata":{"source":"profile","text":"Privat"}},
                         {"metadata":{"type":"user_daily_summary", "text":"Privat"}},
                         {"metadata":{"type":"chat_conversation", "text":"Privat"}}])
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
        self.assertIn("Suche war unvollständig", prompts[0][0]["content"])
        self.assertNotIn("Suche war unvollständig", prompts[1][0]["content"])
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
        payload.target_language = "zh-Hant"
        for detected in ("zz", "en\nextra", "zh"):
            classification["lang"] = detected
            ask()
            self.assertIn("Sprache 'zh-Hant'", prompts[-1][0]["content"])
        self.assertNotIn("extra", str(scope["logger"].info.call_args_list))
        scope["HTTPException"] = HttpError
        before = len(prompts)
        removed = SimpleNamespace(question=Ref(Store(), "missing"), context={})
        with self.assertRaises(HttpError) as error:
            scope["_generate_chat_answer"](payload,request,removed,"missing")
        self.assertEqual(error.exception.status_code,410)
        self.assertEqual(len(prompts),before)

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
        async def verify(req, body, action):
            self.assertEqual(action, "speak")
            self.assertEqual(body["turn_id"], "synthetic-turn-0001")
            return {"room": "verified-room", "agent_id": "verified-agent"}

        scope = {"os": os, "asyncio": asyncio, "Request": object, "_verified": verify,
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
                if url != "https://speech.invalid" or json.get("room") != "verified-room" or json.get("agent_id") != "verified-agent":
                    raise ValueError("unverified dispatch")
                if json.get("turn_id") != "synthetic-turn-0001": raise ValueError("missing correlation")
                return response

        with patch.dict(os.environ, {"LIVE_VOICE_CHAT":"1", "BITHUMAN_AGENT_SPEAK_URL": "https://speech.invalid"}), patch.dict(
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

