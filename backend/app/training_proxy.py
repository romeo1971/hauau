import base64
import json
from urllib.error import HTTPError, URLError
from urllib.request import Request as HttpRequest, urlopen

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool


async def forward_voice_order(request: Request):
    return await forward_training_order(request, "voiceClone")


def firebase_target(request: Request):
    bearer = request.headers.get("Authorization", "")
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
