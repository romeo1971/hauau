"""Firestore chat turn protocol shared with functions/src/chatTurn.ts."""
import hashlib
import re
import time
import uuid

from fastapi import HTTPException
from firebase_admin import firestore
from .avatar_publication import can_read_avatar


class ChatTurn:
    def __init__(self, db, user_id, avatar_id, turn_id, message):
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", turn_id):
            raise HTTPException(400, "Invalid turn ID")
        self.db = db
        self.uid = user_id
        self.aid = avatar_id
        self.chat = db.collection("avatarUserChats").document(f"{user_id}_{avatar_id}")
        self.avatar = db.collection("avatars").document(avatar_id)
        self.receipt = self.chat.collection("turns").document(turn_id)
        self.question = self.chat.collection("messages").document(f"u-{turn_id}")
        self.reply = self.chat.collection("messages").document(f"a-{turn_id}")
        self.message = message
        self.digest = hashlib.sha256(message.encode("utf-8")).hexdigest()
        self.claim = uuid.uuid4().hex
        self.speech_status = "notRequested"

    def _check_access(self, tx):
        data = self.avatar.get(transaction=tx).to_dict() or {}
        if not can_read_avatar(self.db, data, self.uid, transaction=tx):
            raise HTTPException(403, "Avatar unavailable")

    def _message_data(self, ref, sender, text):
        return {"sender": sender, "content": text, "text": text, "message_id": ref.id,
                "user_id": self.uid, "avatar_id": self.aid, "isUser": sender == "user",
                "timestamp": int(time.time() * 1000)}

    def begin(self):
        @firestore.transactional
        def begin(tx):
            current = self.receipt.get(transaction=tx).to_dict()
            self._check_access(tx)
            now = int(time.time() * 1000)
            if current:
                if current.get("digest") != self.digest:
                    raise HTTPException(409, "Turn ID already used")
                if current.get("state") == "done":
                    if current.get("speechPendingUntil", 0) > now:
                        raise HTTPException(202, "Confirming speech")
                    self.speech_status = current.get("speechStatus") or (
                        "accepted" if current.get("speechConfirmed") is True else
                        "unknown" if "speechPendingUntil" in current else "notRequested")
                    answer = self.reply.get(transaction=tx).to_dict()
                    if not answer:
                        raise HTTPException(410, "Answer removed")
                    return answer["content"]
                if current.get("state") == "processing" and current["leaseUntil"] > now:
                    raise HTTPException(202, "Processing")
            else:
                tx.set(self.question, self._message_data(self.question, "user", self.message))
                tx.set(self.chat, {"userId": self.uid, "avatarId": self.aid, "updatedAt": now}, merge=True)
            tx.set(self.receipt, {"digest": self.digest, "claim": self.claim, "state": "processing",
                                  "leaseUntil": now + 15 * 60_000})
            return None
        return begin(self.db.transaction())

    def finish(self, answer):
        @firestore.transactional
        def finish(tx):
            row = self.receipt.get(transaction=tx).to_dict() or {}
            self._check_access(tx)
            if row.get("claim") != self.claim or row.get("state") != "processing":
                raise HTTPException(409, "Turn was reclaimed")
            tx.set(self.reply, self._message_data(self.reply, "avatar", answer))
            tx.update(self.receipt, {"state": "done", "speechStatus": "notRequested"})
        finish(self.db.transaction())

    def release(self):
        @firestore.transactional
        def release(tx):
            row = self.receipt.get(transaction=tx).to_dict() or {}
            if row.get("claim") == self.claim and row.get("state") == "processing":
                tx.update(self.receipt, {"state": "retry"})
        release(self.db.transaction())
