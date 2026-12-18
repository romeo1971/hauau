"""Local provider doubles. Do not initialize the application or its configuration."""
import ast
import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, Mock, patch
import uuid

from backend.app import chunking, memory_sources
if __package__:
    from .chat_turn_protocol_test import HttpError, Ref, Store
else:
    from chat_turn_protocol_test import HttpError, Ref, Store


def handlers(names, **scope):
    source = Path(__file__).resolve().parents[1] / "backend/app/main.py"
    methods = [n for n in ast.parse(source.read_text()).body if getattr(n, "name", "") in names]
    for fn in methods:
        fn.decorator_list = []
    scope.update(__file__=str(source), HTTPException=HttpError)
    exec(compile(ast.Module(body=methods,type_ignores=[]), str(source), "exec"),scope)
    return scope


class SpeechLimits(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.post = AsyncMock(return_value=SimpleNamespace(status_code=200,content=b"audio"))
        client = MagicMock()
        client.__aenter__.return_value = SimpleNamespace(post=self.post)
        db = Mock()
        db.collection.return_value.document.return_value.get.return_value.exists = False
        self.grant = Mock(return_value={"voice_id":"fixture"})
        settings = {"LIVE_VOICE_CHAT":"1", "ELEVENLABS_API_KEY":"fixture"}
        self.scope = handlers({"tts_endpoint","_speech_parts","_speech_ffmpeg"},
            db=db, verified_firebase_token=lambda _:{"uid":"local"}, speech_access=self.grant,
            httpx=SimpleNamespace(AsyncClient=Mock(return_value=client),TimeoutException=TimeoutError),
            os=SimpleNamespace(getenv=settings.get),shutil=SimpleNamespace(which=Mock(return_value="local")),
            asyncio=asyncio,base64=base64,re=re,Path=Path,tempfile=tempfile,subprocess=subprocess,
            TTSRequest=object,Request=object)
        self.mix = self.scope["_speech_ffmpeg"]
        self.scope["_speech_ffmpeg"] = AsyncMock(return_value=b"combined")

    def call(self, text, speed=None):
        request = SimpleNamespace(text=text,avatar_id="avatar",model_id=None,speed=speed,model_dump=lambda:{},
                                  stability=None,similarity=None)
        return self.scope["tts_endpoint"](request,SimpleNamespace(headers={}))

    async def test_invalid_markers_do_not_consume_a_grant(self):
        for text in ("[pause:99999999ms]", "[pause:nan]", "[pause:5000ms]"*7, "x[pause]"*16+"y"):
            with self.assertRaises(HttpError) as error:
                await self.call(text)
            self.assertEqual(error.exception.status_code,400)
        self.grant.assert_not_called()
        self.post.assert_not_called()

    async def test_no_full_text_repeat_after_mix_failure_and_speed_keeps_the_original(self):
        self.scope["_speech_ffmpeg"].side_effect = RuntimeError("failed")
        with self.assertRaises(HttpError) as error:
            await self.call("first[pause:500ms]second")
        self.assertEqual(error.exception.status_code,502)
        self.assertEqual([call.kwargs["json"]["text"] for call in self.post.await_args_list],["first","second"])
        self.assertEqual(base64.b64decode((await self.call("original",1.3))["audio_b64"]),b"audio")
        self.assertEqual(self.post.await_count,3)

    async def test_missing_mixer_decided_before_the_first_call(self):
        self.scope["shutil"].which.return_value = None
        await self.call("first[pause]last")
        self.post.assert_awaited_once()
        self.assertEqual(self.post.await_args.kwargs["json"]["text"],"first … last")

    async def test_cancelled_mix_kills_and_reaps_the_child(self):
        process = Mock(returncode=None)
        process.communicate = AsyncMock(side_effect=[asyncio.CancelledError(),(b"",b"")])
        self.scope["asyncio"] = SimpleNamespace(create_subprocess_exec=AsyncMock(return_value=process))
        with self.assertRaises(asyncio.CancelledError):
            await self.mix([])
        process.kill.assert_called_once()
        self.assertEqual(process.communicate.await_count,2)

    async def test_a_rejected_second_segment_does_not_restart_the_synthesis(self):
        self.post.side_effect = [self.post.return_value, SimpleNamespace(status_code=429)]
        with self.assertRaises(HttpError) as error:
            await self.call("a[pause]b[pause]c")
        self.assertEqual(error.exception.status_code,429)
        self.assertEqual(self.post.await_count,2)
        self.scope["_speech_ffmpeg"].assert_not_awaited()

    async def test_one_deadline_cancels_the_pending_segment(self):
        async def shorter(coro, timeout):
            self.assertEqual(timeout,30)
            return await asyncio.wait_for(coro, 0.1)
        self.scope["asyncio"] = SimpleNamespace(to_thread=asyncio.to_thread,wait_for=shorter,
                                                TimeoutError=asyncio.TimeoutError)
        stopped = asyncio.Event()
        async def blocked(*args, **kwargs):
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()
        self.post.side_effect = blocked
        with self.assertRaises(HttpError) as error:
            await self.call("a[pause]b")
        self.assertEqual(error.exception.status_code,504)
        self.assertTrue(stopped.is_set())
        self.post.assert_awaited_once()

    @unittest.skipUnless(shutil.which("ffmpeg"), "requires a local ffmpeg")
    async def test_real_mixer_combines_two_generated_tones_and_a_pause(self):
        tone = await self.mix(["-f","lavfi","-t","0.1","-i","sine=frequency=480"])
        self.post.return_value.content = tone
        self.scope["_speech_ffmpeg"] = self.mix
        data = base64.b64decode((await self.call("one[pause:700ms]two"))["audio_b64"])
        self.assertGreater(len(data), 5 * len(tone))
        self.assertEqual(self.post.await_count,2)


class ImportAndWorkerLimits(unittest.TestCase):
    def test_import_budget_fails_before_transactions_or_provider_requests(self):
        db, embed, split = Mock(), Mock(), Mock()
        scope = handlers({"_process_memory_insert"},db=db,InsertRequest=object,InsertResponse=object,
                         chunk_text=split, _create_embeddings_with_timeout=embed, EMBEDDING_DIM=1536)
        payload = SimpleNamespace(user_id="owner",avatar_id="a",full_text="file",
                                  target_tokens=1000,overlap=999,min_chunk_tokens=700)
        run = lambda: scope["_process_memory_insert"](payload)
        with self.assertRaisesRegex(HttpError,"40%"):
            run()
        payload.overlap = 100
        payload.full_text = "x" * 5_000_001
        with self.assertRaisesRegex(HttpError,"5,000,000"):
            run()
        split.assert_not_called()
        payload.full_text = "file"
        for count, dim in ((5121,1536),(5120,1537)):
            split.return_value = range(count)
            scope["EMBEDDING_DIM"] = dim
            with self.assertRaisesRegex(HttpError,"60 MiB") as error:
                run()
            self.assertEqual(error.exception.status_code,413)
        db.collection.assert_not_called()
        embed.assert_not_called()

    def test_full_size_with_editor_settings_fits_without_truncating_the_tail(self):
        text = "x" * 4_999_997 + "end"
        with patch.object(chunking,"_try_import_tiktoken",return_value=None):
            for size, overlap in ((1000,100),(400,60),(200,80),(500,200),(2000,800)):
                windows = chunking.chunk_text(text,size,overlap,lazy=True)
                self.assertLessEqual(len(windows),5120)
                self.assertTrue(windows[-1]["text"].endswith("end"))

    def test_one_token_step_only_decodes_requested_batch_and_preserves_tail(self):
        encoding = SimpleNamespace(encode=lambda text:text,decode=Mock(side_effect=str))
        tokenizer = SimpleNamespace(get_encoding=lambda _:encoding)
        text = "🍎" * 100000 + "Ende"
        with patch.object(chunking,"_try_import_tiktoken",return_value=tokenizer):
            windows = chunking.chunk_text(text, target_tokens=1000, overlap=999, lazy=True)
            self.assertEqual(len(windows),len(text)-999)
            encoding.decode.assert_not_called()
            self.assertEqual(len(windows[:16]),16)
            self.assertEqual(encoding.decode.call_count,16)
            self.assertEqual(windows[-1]["text"],text[-1000:])
            merged = chunking.chunk_text("abcdefghijk", target_tokens=5, overlap=1,
                                         min_chunk_tokens_override=4, lazy=True)
            self.assertEqual([item["text"] for item in merged], ["abcde","efghijk"])

    def test_late_index_failure_replays_the_full_prefix_without_embedding_twice(self):
        store = Store()
        store.rows["avatars/a"] = {"userId":"owner"}
        texts = [f"part-{i}" for i in range(35)]
        embedded, fallback = [], []
        def embed(batch, _):
            embedded.extend(batch)
            return [[float(texts.index(text))] for text in batch], 1
        def upload(pc, index, namespace, batch):
            if index == "first" and len(batch) < 16:
                raise RuntimeError("index unavailable")
            if index == "second":
                fallback.extend((v["metadata"]["text"],v["values"][0]) for v in batch)
        remove = Mock()
        scope = handlers({"_process_memory_insert"}, **vars(memory_sources), db=store,
            InsertRequest=object,InsertResponse=SimpleNamespace,json=json,uuid=uuid,time=time,logger=Mock(),
            chunk_text=lambda *a, **kw:[{"text":t} for t in texts],
            firestore=SimpleNamespace(transactional=lambda fn:fn,DELETE_FIELD=None,ArrayRemove=lambda x:[]),
            EMBEDDING_MODEL="fixture",EMBEDDING_DIM=1,pc=None,PINECONE_INDEX="second",PINECONE_CLOUD="",PINECONE_REGION="",
            _pinecone_index_for=lambda *args:"first",_create_embeddings_with_timeout=embed,
            ensure_index_exists=Mock(),upsert_vectors=upload,delete_by_filter=remove)
        payload = SimpleNamespace(user_id="owner",avatar_id="a",file_path="file.txt",file_name="file.txt",
                                  source=None,full_text="".join(texts),file_url=None,
                                  target_tokens=1000,overlap=100,min_chunk_tokens=700)
        with patch.object(Ref,"update",create=True), patch.object(Ref,"delete",lambda row: store.delete(row),create=True):
            result = scope["_process_memory_insert"](payload)
        self.assertFalse(any(path.startswith("avatars/a/imports/") for path in store.rows))
        self.assertEqual((result.index_name,result.inserted),("second",len(texts)))
        self.assertEqual(embedded,texts)
        self.assertEqual(fallback,[(text,float(i)) for i,text in enumerate(texts)])
        self.assertEqual(remove.call_args.args[1],"first")

    def test_worker_defers_optional_work_and_releases_the_slot_on_task_error(self):
        entered, finish = threading.Event(),threading.Event()
        def first():
            entered.set()
            finish.wait(2)
            raise RuntimeError("fixture")
        second = threading.Event()
        with ThreadPoolExecutor(1) as tasks, ThreadPoolExecutor(1) as callers:
            submit = handlers({"_submit_chat_work"},_CHAT_WORKERS=tasks,
                              _CHAT_SLOTS=threading.BoundedSemaphore(1))["_submit_chat_work"]
            submit(first)
            self.assertTrue(entered.wait(1))
            self.assertFalse(callers.submit(submit,second.set).result(timeout=1))
            self.assertFalse(second.is_set())
            finish.set()
            tasks.submit(lambda:None).result(timeout=1)
            self.assertTrue(submit(second.set))
            self.assertTrue(second.wait(1))

    def test_stalled_fact_provider_has_an_absolute_deadline_and_keeps_the_local_fallback(self):
        async def shorter(coro, timeout):
            self.assertEqual(timeout,30)
            return await asyncio.wait_for(coro,0.05)
        async def blocked(*args, **kwargs):
            await asyncio.Event().wait()
        client = MagicMock()
        post = AsyncMock(side_effect=blocked)
        client.__aenter__.return_value = SimpleNamespace(post=post)
        scope = handlers({"_extract_chat_facts"},Any=object,MISTRAL_MODEL="fixture",MISTRAL_API_KEY="fixture",
                         re=re,json=json,logger=Mock(),httpx=SimpleNamespace(AsyncClient=Mock(return_value=client)),
                         asyncio=SimpleNamespace(run=asyncio.run,wait_for=shorter))
        facts = scope["_extract_chat_facts"]("owner","avatar","message","Ich habe 2 Hunde.",None)
        post.assert_awaited_once()
        self.assertEqual(facts[0]["fact_text"],"Ich habe 2 Hunde")
