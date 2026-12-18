"""Offline regression for concurrent PCM delivery. No service imports or network."""
import ast
import asyncio
import base64
from contextlib import AsyncExitStack
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch


def handlers(**scope):
    path = Path(__file__).with_name("py_asgi_app.py")
    tree = ast.parse(path.read_text(encoding="utf-8"))
    tree.body = [node for node in tree.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                 and node.name in ("stream_eleven", "_upsample_16k_to_48k_int16le", "ws_root",
                                   "_start_agent", "_request_agent", "publisher_start")]
    for node in tree.body:
        node.decorator_list = []
    scope.update(asyncio=asyncio, base64=base64, json=json, struct=struct, AsyncExitStack=AsyncExitStack,
                 ELEVEN_BASE="example.invalid", ELEVEN_KEY="synthetic", ELEVEN_MODEL="test",
                 ORCH_PUBLISH_AUDIO=True, _audio_streams={}, _publisher_starts={})
    import __future__
    exec(compile(tree, str(path), "exec", flags=__future__.annotations.compiler_flag), scope)
    return scope


def stream_under_test(connect):
    async def send(ws, data):
        ws.append(data)

    return handlers(_safe_send=send, websockets=SimpleNamespace(connect=connect))["stream_eleven"]


class Provider:
    closed = False

    def __init__(self, value):
        self.value = value

    async def send(self, _message):
        pass

    async def close(self):
        self.closed = True

    async def __aiter__(self):
        # Each stream requires two fragments to complete a 20 ms frame.
        for size in (192, 448):
            await asyncio.sleep(0)
            yield json.dumps({"audio": base64.b64encode(bytes([self.value])*size).decode()})
        yield '{"isFinal":true}'


class Publisher:
    _connected_room = None

    def __init__(self):
        self.frames = []

    async def ensure_connected(self, room):
        self._connected_room = room

    async def publish_pcm16_48k_mono(self, chunk):
        self.frames.append((self._connected_room, chunk))


class Isolation(unittest.IsolatedAsyncioTestCase):
    async def test_parallel_rooms_and_roomless_client(self):
        opened = []

        async def connect(url, **_kwargs):
            source = Provider(int(url.split("/text-to-speech/")[1].split("/")[0]))
            opened.append(source)
            return source

        stream = stream_under_test(connect)

        async def play(room, value):
            sink, events = Publisher(), []
            async with AsyncExitStack() as stack:
                await stream(events, str(value), "Hallo", sink, room, False, True, stack)
            self.assertEqual([event["type"] for event in events], ["pcm", "pcm", "done"])
            self.assertEqual(sink.frames, [(room, bytes([value])*1920)] if room else [])

        await asyncio.gather(play("one", 1), play("two", 2), play(None, 3))
        self.assertEqual(len(opened), 3)
        self.assertTrue(all(source.closed for source in opened))

    @unittest.skipUnless(shutil.which("ffmpeg"), "Requires local FFmpeg")
    async def test_one_synthesis_preserves_mp3_and_produces_live_pcm(self):
        mp3 = await asyncio.to_thread(subprocess.check_output, [
            "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi",
            "-i", "sine=frequency=440:duration=0.3", "-b:a", "128k", "-f", "mp3", "-"])

        class Mp3(Provider):
            async def __aiter__(self):
                for pos in range(0, len(mp3), 457):
                    yield json.dumps({"audio": base64.b64encode(mp3[pos:pos+457]).decode()})
                yield '{"isFinal":true}'

        provider, sink, events = Mp3(0), Publisher(), []
        connect = AsyncMock(return_value=provider)
        async with AsyncExitStack() as stack:
            await stream_under_test(connect)(events, "1", "Hallo", sink, "one", True, True, stack)
        connect.assert_awaited_once()
        self.assertIn("output_format=mp3_44100_128", connect.await_args.args[0])
        self.assertEqual(b"".join(base64.b64decode(e["data"]) for e in events if e["type"] == "audio"), mp3)
        self.assertTrue(any(e["type"] == "pcm" for e in events))
        self.assertTrue(sink.frames)
        self.assertTrue(all(room == "one" and len(frame) == 1920 for room, frame in sink.frames))
        self.assertEqual(events[-1], {"type": "done"})
        self.assertTrue(provider.closed)

    async def test_stop_and_disconnect_release_a_silent_provider(self):
        for disconnect in (False, True):
            started, release = asyncio.Event(), AsyncMock()

            async def play(*args):
                args[-1].push_async_callback(release)
                started.set()
                await asyncio.Future()

            async def receive():
                if ws.receive_text.await_count == 1:
                    return '{"type":"speak","room":"one","pcm":true,"text":"fixture"}'
                await started.wait()
                if disconnect:
                    raise ConnectionError
                return '{"type":"stop"}'

            ws = AsyncMock()
            ws.receive_text.side_effect = receive
            publisher = AsyncMock()
            scope = handlers(os=SimpleNamespace(getenv=lambda key: "1"),
                             speech_access=lambda *args: {"room": "one", "voice_id": "test"},
                             _LkAudioPub=lambda: publisher, HTTPException=ValueError,
                             WebSocketDisconnect=ConnectionError)
            scope["stream_eleven"] = play
            await asyncio.wait_for(scope["ws_root"](ws), timeout=1)
            release.assert_awaited_once()
            publisher.disconnect.assert_awaited_once()
            self.assertEqual(scope["_audio_streams"], {})

    async def test_concurrent_agent_starts_wait_for_confirmation_and_allow_retry(self):
        class HttpError(Exception):
            def __init__(self, status_code, detail):
                self.status_code = status_code

        response = Mock()
        response.json.return_value = {"status": "error"}
        client = AsyncMock()
        client.__aenter__.return_value = client
        client.post.return_value = response
        scope = handlers(os=SimpleNamespace(getenv=lambda *args: "https://example.invalid"),
                         _verified=AsyncMock(return_value={"room":"one", "agent_id":"agent"}),
                         require_live_voice=Mock(), HTTPException=HttpError)
        with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=lambda **kwargs: client)}):
            start = scope["publisher_start"]
            errors = await asyncio.gather(start(AsyncMock()), start(AsyncMock()), return_exceptions=True)
            self.assertEqual([error.status_code for error in errors], [502, 502])
            self.assertEqual(client.post.await_count, 1)
            response.json.return_value = {"status":"started"}
            self.assertEqual((await start(AsyncMock()))["status"], "started")
            self.assertEqual(client.post.await_count, 2)
            self.assertEqual(scope["_publisher_starts"], {})

    async def test_failed_setup_also_closes_provider(self):
        provider = Provider(1)

        async def fail(_message):
            raise OSError("test")

        async def connect(_url, **_kwargs):
            provider.send = fail
            return provider

        with self.assertRaises(OSError):
            async with AsyncExitStack() as stack:
                await stream_under_test(connect)([], "1", "Hallo", Publisher(), "one", True, False, stack)
        self.assertTrue(provider.closed)


if __name__ == "__main__":
    unittest.main()
