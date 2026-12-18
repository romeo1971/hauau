import base64
import json
from urllib.error import HTTPError, URLError
from urllib.request import Request as HttpRequest, urlopen

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool


async def forward_voice_order(request: Request):
    return await forward_training_order(request, "voiceClone")


def firebase_target(request: Request):
    return _target(request.headers.get("Authorization", ""))


def _target(bearer: str):
    if not isinstance(bearer, str):
        raise HTTPException(401, "Firebase sign-in required")
    if not bearer.startswith("Bearer "):
        raise HTTPException(401, "Firebase sign-in required")
    try:
        segment = bearer[7:].split(".")[1]
        project = json.loads(base64.urlsafe_b64decode(segment + "=" * (-len(segment) % 4)))["aud"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise HTTPException(401, "Invalid Firebase token")
    # The decoded audience only selects one of two trusted destinations. The
    # destination verifies the bearer, ownership, media and quoted charge.
    if project not in ("hauau-dev", "hauau-prod"):
        raise HTTPException(403, "Invalid project")
    return bearer, project


def speech_access(bearer: str, body: dict, action: str):
    """Only Firebase decides the voice, room and agent for this participant."""
    import httpx
    header, project = _target(bearer)
    if not isinstance(body, dict):
        raise HTTPException(400, "Invalid speech request")
    data = {field: body[field] for field in (
        "avatar_id", "circle_id", "revision", "user_id", "turn_id", "text",
        "voice_id", "room", "agent_id") if field in body}
    try:
        response = httpx.post(f"https://us-central1-{project}.cloudfunctions.net/authorizeLiveSpeech",
                              headers={"Authorization": header}, json={**data, "action": action},
                              timeout=10, follow_redirects=False)
        if response.status_code != 200:
            raise HTTPException(403 if response.status_code < 500 else 503, "Speech not authorized")
        proof = response.json()
        if not isinstance(proof, dict) or not proof.get("uid"):
            raise HTTPException(403, "Speech not authorized")
        if action in ("token", "start", "stop", "join", "speak") and not proof.get("room"):
            raise HTTPException(403, "Room unavailable")
        if action in ("audio", "speak") and not proof.get("voice_id"):
            raise HTTPException(403, "Voice unavailable")
        return proof
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "Speech authorization unavailable") from None


async def forward_voice_list(request: Request):
    """Use the verified, filtered voice catalogue of the caller's project."""
    bearer, project = firebase_target(request)

    def call():
        req = HttpRequest(f"https://us-central1-{project}.cloudfunctions.net/listAvatarVoices",
                          data=b'{"data":{}}',
                          headers={"Authorization": bearer, "Content-Type": "application/json"})
        try:
            with urlopen(req, timeout=30) as response:
                return json.load(response)["result"]
        except HTTPError as exc:
            raise HTTPException(exc.code, "Voice list request rejected")
        except (URLError, TimeoutError, ValueError, KeyError):
            raise HTTPException(503, "Voice list unavailable")

    return await run_in_threadpool(call)


async def forward_training_order(request: Request, service: str):
    """Keep the old HTTP entry points on the same authenticated booking path."""
    bearer, project = firebase_target(request)
    body = await request.json()
    request_id = body.get("request_id") or request.headers.get("Idempotency-Key")
    if not request_id or not body.get("avatar_id"):
        raise HTTPException(409, "Use the current app to submit a training order")
    payload = {"service":service, "requestId":request_id, "avatarId":body["avatar_id"],
               "maxCredits":body.get("max_credits", 0)}
    if service == "dynamics":
        payload.update(dynamicsId=body.get("dynamics_id"), parameters=body.get("parameters", {}))
    else:
        urls = body.get("audio_urls")
        if not isinstance(urls, list) or len(urls) != 1:
            raise HTTPException(409, "Select a saved voice sample")
        payload["sample"] = urls[0]
        if body.get("credit_unit") == "cent" or body.get("creditUnit") == "cent":
            payload["creditUnit"] = "cent"
        consent = body.get("voiceConsentVersion") or body.get("voice_consent_version")
        if consent:
            payload["voiceConsentVersion"] = consent

    def call():
        req = HttpRequest(f"https://us-central1-{project}.cloudfunctions.net/generateAvatarTraining",
                          data=json.dumps({"data":payload}).encode(),
                          headers={"Authorization":bearer, "Content-Type":"application/json"})
        try:
            with urlopen(req, timeout=290) as response:
                return json.load(response)["result"]
        except HTTPError as exc:
            raise HTTPException(exc.code, "Voice generation request rejected")
        except (URLError, TimeoutError):
            raise HTTPException(503, "Voice generation status unavailable")
    result = await run_in_threadpool(call)
    if service == "dynamics":
        return {"status":result["status"], "avatar_id":body["avatar_id"], "dynamics_id":body.get("dynamics_id")}
    return {"status":result["status"], "voice_id":result.get("voiceId"),
            "name":"avatar_" + body["avatar_id"]}
