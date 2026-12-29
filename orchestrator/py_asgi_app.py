from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request, HTTPException
from fastapi.responses import StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from starlette.websockets import WebSocketState
import os
import json
import base64
import asyncio
import websockets
import datetime as dt
import jwt
import struct
from contextlib import AsyncExitStack
from typing import Optional

try:
    from livekit import rtc
except Exception:
    rtc = None

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ELEVEN_BASE = os.getenv("ELEVENLABS_BASE", "api.elevenlabs.io")
ELEVEN_MODEL = os.getenv("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2")
ELEVEN_KEY = os.getenv("ELEVENLABS_API_KEY")

# --- PCM Utils ---
def _pcm_float32_to_int16le(data: bytes) -> bytes:
    """Convert little-endian float32 PCM [-1,1] to int16 LE."""
    if not data:
        return data
    if len(data) % 4 != 0:
        return data
    try:
        sample_count = len(data) // 4
        floats = struct.unpack('<' + 'f' * sample_count, data)
        ints = [
            32767 if x >= 1.0 else (-32768 if x <= -1.0 else int(x * 32767.0))
            for x in floats
        ]
        return struct.pack('<' + 'h' * sample_count, *ints)
    except Exception:
        return data

def _ensure_int16_le(data: bytes) -> bytes:
    """Heuristically ensure PCM is int16 LE; if it looks like float32, convert."""
    if not data:
        return data
    if len(data) >= 4 and (len(data) % 4 == 0):
        try:
            first = struct.unpack('<f', data[:4])[0]
            if -2.0 <= first <= 2.0:
                converted = _pcm_float32_to_int16le(data)
                if len(converted) == (len(data) // 2):
                    return converted
        except Exception:
            pass
    return data

def _upsample_16k_to_48k_int16le(data: bytes) -> bytes:
    """Naiver 3x-Upsampler (ZOH) 16k → 48k mono int16."""
    if not data:
        return data
    if len(data) % 2 != 0:
        return data
    try:
        samples = struct.unpack('<' + 'h' * (len(data) // 2), data)
        out = []
        for s in samples:
            out.extend((s, s, s))
        return struct.pack('<' + 'h' * len(out), *out)
    except Exception:
        return data

# --- LiveKit Audio Publisher (optional) ---
# Default: aktiv (kein Secret/Flag nötig)
ORCH_PUBLISH_AUDIO = os.getenv("ORCH_PUBLISH_AUDIO", "1").strip() not in ("0", "false", "False")

try:
    from training_proxy import speech_access
except ImportError:
    from backend.app.training_proxy import speech_access


async def _verified(req: Request, body: dict, action: str):
    return await asyncio.to_thread(speech_access, req.headers.get("Authorization", ""), body, action)


class _LkAudioPub:
    def __init__(self):
        self._room: Optional["rtc.Room"] = None
        self._source: Optional["rtc.AudioSource"] = None
        self._track: Optional["rtc.LocalAudioTrack"] = None
        self._connected_room: Optional[str] = None

    async def ensure_connected(self, room_name: str):
        if not ORCH_PUBLISH_AUDIO or rtc is None:
            return
        if self._room and self._connected_room == room_name:
            return
        try:
            url = LIVEKIT_URL
            token = None
            token_url = os.getenv("LIVEKIT_TOKEN_URL", "").strip()
            # The internal audio publisher uses its own server credential. A visitor's
            # Circle token is issued only to that visitor and cannot be reused here.
            if token_url and not (LIVEKIT_API_KEY and LIVEKIT_API_SECRET):
                import httpx
                async with httpx.AsyncClient(timeout=10.0) as client:
                    r = await client.post(token_url, json={"room": room_name, "identity": "orchestrator-audio"})
                    r.raise_for_status()
                    j = r.json()
                    token = j.get("token")
                    url = j.get("url", url)
            else:
                now = dt.datetime.utcnow()
                exp = now + dt.timedelta(hours=1)
                payload = {
                    "iss": LIVEKIT_API_KEY,
                    "sub": "orchestrator-audio",
                    "nbf": int(now.timestamp()),
                    "exp": int(exp.timestamp()),
                    "video": {"room": room_name, "roomJoin": True, "canPublish": True},
                }
                token = jwt.encode(payload, LIVEKIT_API_SECRET, algorithm="HS256")

            self._room = rtc.Room()
            await self._room.connect(url, token, options=rtc.RoomOptions(auto_subscribe=False))
            self._source = rtc.AudioSource(48000, 1)
            # Track als "microphone" publishen (Source.MICROPHONE)
            self._track = rtc.LocalAudioTrack.create_audio_track("user-voice", self._source)
            await self._room.local_participant.publish_track(self._track)
            self._connected_room = room_name
        except Exception:
            await self.disconnect()

    async def disconnect(self):
        room, self._room = self._room, None
        self._source = self._track = self._connected_room = None
        if room:
            try:
                await room.disconnect()
            except Exception:
                pass

    async def publish_pcm16_48k_mono(self, data: bytes):
        if not ORCH_PUBLISH_AUDIO or rtc is None:
            return
        if not self._source or not data:
            return
        samples = len(data) // 2
        try:
            frame = rtc.AudioFrame(
                data=data,
                sample_rate=48000,
                num_channels=1,
                samples_per_channel=samples,
            )
            await self._source.capture_frame(frame)
        except Exception:
            return

# Only used to cancel an authorized stream. Buffers belong to the WS.
_audio_streams: dict[str, asyncio.Task] = {}

@app.get("/health")
async def health():
    return {"ok": True}

LIVEPORTRAIT_WS_URL = os.getenv("LIVEPORTRAIT_WS_URL")  # e.g. wss://.../stream
LIVEKIT_URL = os.getenv("LIVEKIT_URL", "").strip()
LIVEKIT_API_KEY = os.getenv("LIVEKIT_API_KEY", "").strip()
LIVEKIT_API_SECRET = os.getenv("LIVEKIT_API_SECRET", "").strip()

@app.websocket("/")
async def ws_root(ws: WebSocket):
    if os.getenv("LIVE_VOICE_CHAT") != "1":
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        # Timeout: WS schließen nach 5 Min Inaktivität
        while True:
            try:
                msg = await asyncio.wait_for(ws.receive_text(), timeout=300.0)
            except asyncio.TimeoutError:
                await ws.close(code=1000, reason="Idle timeout")
                return
            data = json.loads(msg)
            if data.get("type") == "speak":
                async def play():
                    proof = await asyncio.to_thread(speech_access, data.pop("authorization", ""), data, "audio")
                    room = proof["room"] if data.get("room") and data.get("pcm") else None
                    publisher = _LkAudioPub()
                    current = asyncio.current_task()
                    if room:
                        previous = _audio_streams.get(room)
                        if previous:
                            previous.cancel()
                        _audio_streams[room] = current
                    try:
                        async with AsyncExitStack() as streams:
                            await stream_eleven(ws, proof["voice_id"], data["text"], publisher, room,
                                                bool(data.get("mp3", True)), bool(data.get("pcm")), streams)
                    finally:
                        if room and _audio_streams.get(room) is current:
                            _audio_streams.pop(room, None)
                        await publisher.disconnect()

                # Each client opens one socket per utterance. A stop message
                # or disconnect must interrupt even a silent provider.
                stopped = asyncio.create_task(ws.receive_text())
                task = asyncio.create_task(play())
                try:
                    await asyncio.wait((task, stopped), return_when=asyncio.FIRST_COMPLETED)
                    if stopped.done():
                        stopped.result()
                    elif not task.cancelled():
                        task.result()
                except WebSocketDisconnect:
                    return
                except HTTPException:
                    await ws.close(code=1008)
                    return
                except Exception:
                    await _safe_send(ws, {"type": "error", "message": "Audio unavailable"})
                finally:
                    task.cancel()
                    stopped.cancel()
                    await asyncio.gather(task, stopped, return_exceptions=True)
                try:
                    await ws.close(code=1000)
                except Exception:
                    pass
                return
            elif data.get("type") == "stop":
                try:
                    await ws.close(code=1000)
                except Exception:
                    pass
                return
    except WebSocketDisconnect:
        return


def require_live_voice():
    if os.getenv("LIVE_VOICE_CHAT") != "1":
        raise HTTPException(status_code=404)


@app.post("/livekit/token")
async def mint_livekit_token(req: Request):
    require_live_voice()
    if not (LIVEKIT_URL and LIVEKIT_API_KEY and LIVEKIT_API_SECRET):
        raise HTTPException(status_code=500, detail="LiveKit env missing")
    body = await req.json()
    proof = await _verified(req, body, "token")
    room, identity, avatar_id = proof["room"], proof["uid"], body["avatar_id"]
    now = dt.datetime.utcnow()
    exp = now + dt.timedelta(hours=1)
    payload = {
        "iss": LIVEKIT_API_KEY,
        "sub": identity,
        "name": avatar_id,
        "metadata": json.dumps([avatar_id, body["circle_id"], body["revision"]]),
        "nbf": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "video": {"room": room, "roomJoin": True}
    }
    token = jwt.encode(payload, LIVEKIT_API_SECRET, algorithm="HS256")
    return {"url": LIVEKIT_URL, "room": room, "token": token}


_publisher_starts: dict[tuple[str, str, str], asyncio.Task] = {}


async def _request_agent(url: str, room: str, agent_id: str, timeout: float):
    """Wait for upstream confirmation before reporting success for this room."""
    import httpx
    try:
        headers = {}
        # Proxy credentials are scoped to this one protected compatibility
        # endpoint. Never forward them to a configurable third-party host.
        if url.rstrip("/") == "https://romeo1971--bithuman-complete-agent-join.modal.run":
            headers = {"Modal-Key": os.getenv("MODAL_PROXY_TOKEN_ID"),
                       "Modal-Secret": os.getenv("MODAL_PROXY_TOKEN_SECRET")}
            if not all(headers.values()):
                raise ValueError("Proxy unavailable")
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await asyncio.wait_for(client.post(url, json={"room": room, "agent_id": agent_id},
                                                          headers=headers, follow_redirects=False), timeout=timeout)
            response.raise_for_status()
            result = response.json()
            if not isinstance(result, dict):
                raise ValueError("Start not confirmed")
            confirmed = result.get("status") in ("started", "already_running", "ok")
            if "status" not in result:
                confirmed = result.get("success") is True or result.get("ok") is True
            if (not confirmed or result.get("room", room) != room or result.get("agent_id", agent_id) != agent_id
                    or result.get("success") is False or result.get("ok") is False):
                raise ValueError("Start not confirmed")
    except Exception:
        raise HTTPException(status_code=502, detail="Agent start unconfirmed") from None


async def _start_agent(url: str, room: str, agent_id: str, timeout: float):
    key = room, agent_id, url
    task = _publisher_starts.get(key)
    if task is None:
        task = asyncio.create_task(_request_agent(url, room, agent_id, timeout))
        _publisher_starts[key] = task
    try:
        await task
    finally:
        if _publisher_starts.get(key) is task:
            _publisher_starts.pop(key, None)


@app.post("/publisher/start")
async def publisher_start(req: Request):
    require_live_voice()
    """Start LiveKit publisher und optional BitHuman-Agent (falls konfiguriert)."""
    body = await req.json()
    proof = await _verified(req, body, "start")
    room, agent_id = proof["room"], proof["agent_id"]
    if not agent_id:
        # Audio-only publishing happens in the verified streaming session.
        return {"status": "audio_only", "room": room}
    url = os.getenv("BITHUMAN_AGENT_START_URL", "").strip()
    if not url.startswith("https://"):
        raise HTTPException(status_code=503, detail="Agent start unavailable")
    await _start_agent(url, room, agent_id, 5.0)
    return {"status": "started", "room": room}


@app.post("/publisher/stop")
async def publisher_stop(req: Request):
    require_live_voice()
    proof = await _verified(req, await req.json(), "stop")
    room = proof["room"]
    for key, pending in list(_publisher_starts.items()):
        if key[0] == room:
            pending.cancel()
    task = _audio_streams.pop(room, None)
    if task:
        task.cancel()
    return {"status": "stopped", "room": room}


async def _speech_packets(provider, text):
    """Keep both speech transports open until the provider confirms the audio."""
    for frame in ({"text": " ", "voice_settings": {"stability": 0.5, "similarity_boost": 0.8, "speed": 1}},
                  {"text": text}, {"text": ""}):
        await asyncio.wait_for(provider.send(json.dumps(frame)), timeout=15)
    packets = provider.__aiter__()
    received_audio = False
    while True:
        try:
            raw = await asyncio.wait_for(packets.__anext__(), timeout=15)
        except StopAsyncIteration:
            raise RuntimeError("Missing speech confirmation") from None
        msg = json.loads(raw)
        if msg.get("error") or msg.get("detail") or msg.get("status") == "error":
            raise RuntimeError("Speech request failed")
        audio = base64.b64decode(msg.get("audio") or "", validate=True)
        received_audio = received_audio or bool(audio)
        yield msg, audio
        if msg.get("isFinal") is True:
            if not received_audio:
                raise RuntimeError("Missing speech audio")
            return


async def stream_eleven(ws: WebSocket, voice_id: str, text: str, publisher: _LkAudioPub,
                        room: Optional[str], mp3_needed: bool, pcm_needed: bool, streams: AsyncExitStack):
    if not ELEVEN_KEY or not (mp3_needed or pcm_needed):
        await _safe_send(ws, {"type": "error", "message": "Audio unavailable"})
        return
    output_format = "mp3_44100_128" if mp3_needed else "pcm_16000"
    url = (
        f"wss://{ELEVEN_BASE}/v1/text-to-speech/{voice_id}/stream-input"
        f"?model_id={ELEVEN_MODEL}&output_format={output_format}"
    )
    provider = await websockets.connect(url, additional_headers=[("xi-api-key", ELEVEN_KEY)], close_timeout=2)
    streams.push_async_callback(provider.close)
    frame = bytearray()
    elapsed_bytes = 0

    async def publish_pcm(chunk):
        nonlocal elapsed_bytes
        await _safe_send(ws, {"type": "pcm", "data": base64.b64encode(chunk).decode(),
                              "pts_ms": elapsed_bytes // 32})
        elapsed_bytes += len(chunk)
        if room and publisher._connected_room == room:
            frame.extend(_upsample_16k_to_48k_int16le(chunk))
            # 20 ms frames, signed mono int16 at 48 kHz.
            while len(frame) >= 1920:
                await publisher.publish_pcm16_48k_mono(bytes(frame[:1920]))
                del frame[:1920]

    async def receive(decoder=None):
        async for msg, audio in _speech_packets(provider, text):
            if audio and mp3_needed:
                await _safe_send(ws, {"type": "audio", "data": msg["audio"], "format": output_format})
                if decoder:
                    decoder.stdin.write(audio)
                    await decoder.stdin.drain()
            elif audio:
                await publish_pcm(audio)
            alignment = msg.get("alignment") or {}
            starts = alignment.get("charStartTimesMs", [])
            durations = alignment.get("charDurationsMs", [])
            for i, char in enumerate(alignment.get("chars", [])):
                await _safe_send(ws, {"type": "viseme", "value": char,
                                      "pts_ms": starts[i] if i < len(starts) else 0,
                                      "duration_ms": durations[i] if i < len(durations) else 100})
        if decoder:
            decoder.stdin.close()

    if mp3_needed and pcm_needed:
        # Preserve the original MP3 bytes for playback. Derive the animation
        # and room track from that same utterance, draining both pipes concurrently.
        decoder = await asyncio.create_subprocess_exec(
            "ffmpeg", "-nostdin", "-loglevel", "error", "-probesize", "1024", "-analyzeduration", "0",
            "-f", "mp3", "-i", "pipe:0", "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )

        async def drain():
            if room and ORCH_PUBLISH_AUDIO:
                await publisher.ensure_connected(room)
            while chunk := await decoder.stdout.read(4096):
                await publish_pcm(chunk)
            if await decoder.wait():
                raise RuntimeError("Audio conversion failed")

        tasks = [asyncio.create_task(receive(decoder)), asyncio.create_task(drain())]
        try:
            await asyncio.gather(*tasks)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            if decoder.returncode is None:
                try:
                    decoder.kill()
                except ProcessLookupError:
                    pass
                await decoder.communicate()
    else:
        if pcm_needed and room and ORCH_PUBLISH_AUDIO:
            await publisher.ensure_connected(room)
        await receive()
    await _safe_send(ws, {"type": "done", "isFinal": True})


@app.post("/avatar/tts")
async def avatar_tts(req: Request):
    require_live_voice()
    """TTS Endpoint für Flutter (POST) - gibt MP3 als base64 zurück"""
    if not ELEVEN_KEY:
        raise HTTPException(status_code=500, detail="ELEVENLABS_API_KEY missing")
    
    body = await req.json()
    proof = await _verified(req, body, "audio")
    try:
        text = body["text"].strip()
        voice_id = proof["voice_id"]
        stability = body.get("stability", 0.5)
        similarity = body.get("similarity_boost", 0.8)
        
        if not text:
            raise HTTPException(status_code=400, detail="text required")
        if not voice_id:
            raise HTTPException(status_code=400, detail="voice_id required")
        
        import httpx
        url = f"https://{ELEVEN_BASE}/v1/text-to-speech/{voice_id}"
        headers = {"xi-api-key": ELEVEN_KEY, "Content-Type": "application/json"}
        payload = {
            "text": text,
            "model_id": ELEVEN_MODEL,
            "voice_settings": {
                "stability": stability,
                "similarity_boost": similarity
            }
        }
        
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            audio_bytes = resp.content
            audio_b64 = base64.b64encode(audio_bytes).decode('utf-8')
            return {"audio_b64": audio_b64}
    except Exception as e:
        raise HTTPException(status_code=500, detail="Provider request failed") from None


@app.post("/tts/stream")
async def tts_stream(req: Request):
    require_live_voice()
    body = await req.json()
    proof = await _verified(req, body, "audio")
    voice_id, text = proof["voice_id"], body["text"]
    if not ELEVEN_KEY:
        raise HTTPException(status_code=500, detail="ELEVENLABS_API_KEY missing")
    url_mp3 = (
        f"wss://{ELEVEN_BASE}/v1/text-to-speech/{voice_id}/stream-input"
        f"?model_id={ELEVEN_MODEL}&output_format=mp3_44100_128"
    )

    headers = [("xi-api-key", ELEVEN_KEY)]

    async def gen():
        try:
            async with websockets.connect(url_mp3, additional_headers=headers) as ew_mp3:
                async for _, audio in _speech_packets(ew_mp3, text):
                    if audio:
                        yield audio
        except Exception:
            # A truncated body must fail rather than appear to be a complete MP3.
            raise RuntimeError("Incomplete audio response") from None

    return StreamingResponse(gen(), media_type="audio/mpeg")


async def _safe_send(ws: WebSocket, obj: dict):
    """A closed connection must stop the upstream synthesis."""
    if ws.client_state != WebSocketState.CONNECTED:
        raise WebSocketDisconnect(code=1001)
    try:
        await ws.send_text(json.dumps(obj))
    except (OSError, RuntimeError):
        raise WebSocketDisconnect(code=1001) from None


@app.post("/agent/join")
async def agent_join(req: Request):
    require_live_voice()
    """Proxy: BitHuman Agent in Room joinen lassen"""
    proof = await _verified(req, await req.json(), "join")
    room, agent_id = proof["room"], proof["agent_id"]
    if not (room and agent_id):
        raise HTTPException(status_code=400, detail="Invalid agent request")
    bh_join_url = os.getenv("BITHUMAN_AGENT_JOIN_URL", "").strip()
    if not bh_join_url:
        # The room worker is dispatched by LiveKit without a webhook.
        return {"status": "ignored"}
    if not bh_join_url.startswith("https://"):
        raise HTTPException(status_code=503, detail="Agent unavailable")
    # Propagate an unconfirmed start as a non-2xx response to the client.
    await _start_agent(bh_join_url, room, agent_id, 8.0)
    return {"status": "ok"}

@app.post("/speak")
async def speak(req: Request):
    require_live_voice()
    """Triggert optional einen BitHuman-Agenten für Lipsync im Raum."""
    body = await req.json()
    proof = await _verified(req, body, "speak")
    try:
        text = body["text"].strip()
        room, agent_id = proof["room"], proof["agent_id"]
        if not (text and room and agent_id):
            return {"status": "ignored", "reason": "missing text/room/agent_id"}

        bh_url = os.getenv("BITHUMAN_AGENT_SPEAK_URL", "").strip()
        if not bh_url.startswith("https://"):
            return {"status": "ignored", "reason": "BITHUMAN_AGENT_SPEAK_URL not set"}

        import httpx
        payload = {"text": text, "room": room, "agent_id": agent_id}
        turn_id = body.get("turn_id")
        if isinstance(turn_id, str) and 16 <= len(turn_id) <= 80:
            payload["turn_id"] = turn_id
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await asyncio.wait_for(client.post(bh_url, json=payload), timeout=3.0)
            if response.status_code in (400, 401, 403, 404, 405, 415, 422, 429):
                return {"status": "rejected"}
            response.raise_for_status()
            if response.content and "json" in response.headers.get("content-type", ""):
                accepted = response.json()
                if isinstance(accepted, dict):
                    if accepted.get("status") in ("ignored", "rejected"):
                        return {"status": "rejected"}
                    if accepted.get("status") in ("unknown", "error", "failed") or accepted.get("success") is False or accepted.get("ok") is False:
                        return {"status": "unknown"}
        return {"status": "ok"}
    except Exception:
        return {"status": "unknown"}


# MuseTalk Debug-Endpoint entfernt


@app.get("/debug/audio")
async def debug_audio():
    return {"orch_publish_audio": ORCH_PUBLISH_AUDIO, "rtc_available": rtc is not None}


# ==================== ELEVENLABS PROXY (Flutter SSL-Workaround) ====================
@app.get("/api/elevenlabs/voices")
async def elevenlabs_voices_proxy(request: Request):
    try:
        from training_proxy import forward_voice_list
    except ImportError:
        from backend.app.training_proxy import forward_voice_list
    return await forward_voice_list(request)


@app.post("/api/elevenlabs/clone")
@app.post("/avatar/voice/create")
async def create_eleven_voice(request: Request):
    try:
        from training_proxy import forward_voice_order  # Modal image
    except ImportError:
        from backend.app.training_proxy import forward_voice_order  # repository launch
    return await forward_voice_order(request)
