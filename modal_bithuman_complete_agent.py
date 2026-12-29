#!/usr/bin/env python3
"""Compatibility endpoint for deployments still using BitHuman /join.

LiveKit dispatches the room worker in modal_bithuman_worker_serve.py. That
worker validates the visitor before starting. Never mint a visitor token for
a service, run a second agent, or report a start based on a queued task.
"""

import asyncio
import hashlib
import os
import re

import modal


image = modal.Image.debian_slim().pip_install("livekit-api", "fastapi>=0.115.0")
app = modal.App("bithuman-complete-agent", image=image)
secrets = [modal.Secret.from_name("livekit-cloud")]


async def _running(room: str, agent_id: str) -> bool:
    from livekit import api

    async with api.LiveKitAPI() as client:
        result = await client.room.list_participants(api.ListParticipantsRequest(room=room))
    visitors = {p.sid for p in result.participants
                if p.kind == api.ParticipantInfo.STANDARD and p.state == api.ParticipantInfo.ACTIVE and p.sid}
    expected = hashlib.sha256(agent_id.encode()).hexdigest()
    return any(p.kind == api.ParticipantInfo.AGENT and p.state == api.ParticipantInfo.ACTIVE
               and p.attributes.get("hauau.visitor") in visitors
               and p.attributes.get("hauau.agent") == expected for p in result.participants)


@app.function(secrets=secrets, timeout=10)
async def run_agent(room: str, agent_id: str):
    if os.getenv("LIVE_VOICE_CHAT") != "1":
        return {"status": "ignored"}
    if (not isinstance(room, str) or not re.fullmatch(r"hauau-[0-9a-f]{64}", room)
            or not isinstance(agent_id, str) or not agent_id.strip()):
        return {"status": "error"}
    try:
        if await asyncio.wait_for(_running(room, agent_id), timeout=3):
            return {"status": "already_running", "room": room, "agent_id": agent_id}
    except Exception:
        pass  # Never expose SDK errors or session details.
    return {"status": "unavailable"}


@app.function(secrets=secrets)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
async def join(data: dict):
    from fastapi import HTTPException

    if os.getenv("LIVE_VOICE_CHAT") != "1":
        return {"status": "ignored"}
    if not data or data.get("health"):
        return {"status": "ok", "service": "bithuman-complete-agent"}
    result = await run_agent.local(data.get("room"), data.get("agent_id"))
    if result["status"] == "error":
        raise HTTPException(status_code=400, detail="Invalid agent request")
    if result["status"] != "already_running":
        raise HTTPException(status_code=503, detail="Agent unavailable")
    return result

