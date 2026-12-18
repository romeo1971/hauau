"""Validate the participant against the same room and server-owned grants as Firebase."""
import hashlib
import json
import os

from .avatar_publication import can_read_avatar


def _key(parts):
    encoded = json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def verified_config(db, room, participant, agent):
    if os.getenv("LIVE_VOICE_CHAT") != "1" or db.project not in ("hauau-dev", "hauau-prod"):
        raise PermissionError("Voice unavailable")
    uid = participant.identity
    avatar, circle, revision = json.loads(participant.metadata)
    if not all(isinstance(part, str) and part and "/" not in part and part not in (".", "..")
               for part in (uid, avatar, circle)) or not isinstance(revision, str) or not revision:
        raise PermissionError("Invalid voice context")
    if room != "hauau-" + _key([db.project, uid, avatar, circle, revision]):
        raise PermissionError("Wrong room")

    root = db.collection("avatars").document(avatar)
    profile = root.get().to_dict() or {}
    owner = profile.get("userId")
    settings = profile.get("training") or {}
    if (not can_read_avatar(db, profile, "") or (profile.get("liveAvatar") or {}).get("agentId") != agent
            or settings.get("lipsyncEnabled") is False or settings.get("voiceCloneChatEnabled") is False
            or (root.collection("avatarMembers").document(uid).get().to_dict() or {}).get("blocked")
            or any(db.collection("accountErasures").document(key).get().exists for key in (uid, owner))):
        raise PermissionError("Avatar unavailable")
    source = root.collection("circles").document(circle)
    item = source.get().to_dict() or {}
    member = source.collection("members").document(uid).get().to_dict() or {}
    if (not item.get("active") or item.get("ownerId") != owner or item.get("revision") != revision
            or member.get("revision") != revision or member.get("next") != len(item.get("posts", []))
            or member.get("answers", 0) >= 5):
        raise PermissionError("Circle unavailable")
    orders = db.collection("liveAvatarPayments").document(owner).collection("requests")
    if not any(row.get("state") == "ready" and row.get("avatarId") == avatar
               for row in orders.where("agentId", "==", agent).stream()):
        raise PermissionError("Agent unavailable")
    selected = settings.get("voice") or {}
    voice = (selected.get("elevenVoiceId") or selected.get("cloneVoiceId")
             or settings.get("elevenVoiceId") or settings.get("cloneVoiceId"))
    if voice and voice != "__CLONE__":
        slot = db.collection("avatarTrainingSlots").document(_key([owner, avatar, "voiceClone"]))
        saved = slot.get().to_dict() or {}
        if voice != saved.get("voiceId") or voice in saved.get("retiredVoices", []):
            # The worker must never use an unverified profile value as a clone.
            voice = None
    else:
        voice = None
    return {"voice_id": voice, "namespace": f"{uid}_{avatar}",
            "instructions": profile.get("personality") or profile.get("description"),
            "avatar_name": profile.get("name", "Avatar")}
