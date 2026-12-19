"""Firestore chat turn protocol shared with functions/src/chatTurn.ts."""
import hashlib
import re
import time
import uuid
from threading import Event, Thread
from contextlib import contextmanager

from fastapi import HTTPException
import json
from firebase_admin import firestore
from .avatar_publication import can_read_avatar


LEASE_MS = 45_000
# Match ECMAScript trim and String.length in avatarChat.ts.
TRIM = "\t\n\v\f\r \xa0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff" + "".join(map(chr, range(0x2000, 0x200b)))


class ChatTurn:
    def __init__(self, db, user_id, avatar_id, turn_id, message, circle_id, revision):
        if not isinstance(message, str) or not message.strip(TRIM) or re.search(r"[\ud800-\udfff]", message):
            raise HTTPException(400, "Invalid message")
        if len(message) > 16000 or len(message.encode("utf-16-le")) > 32000:
            raise HTTPException(403, "Message too long")
        if (not isinstance(circle_id, str) or not circle_id or circle_id in ('.', '..') or '/' in circle_id
                or len(circle_id.encode('utf-8')) > 1500 or not revision):
            raise HTTPException(403, 'Circle required')
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", turn_id):
            raise HTTPException(400, "Invalid turn ID")
        self.db = db
        self.uid = user_id
        self.aid = avatar_id
        self.chat = db.collection("avatarUserChats").document(f"{user_id}_{avatar_id}")
        self.avatar = db.collection("avatars").document(avatar_id)
        self.circle = self.avatar.collection('circles').document(circle_id)
        self.member = self.circle.collection('members').document(user_id)
        self.revision = revision
        self.receipt = self.chat.collection("turns").document(turn_id)
        self.question = self.chat.collection("messages").document(f"u-{turn_id}")
        self.reply = self.chat.collection("messages").document(f"a-{turn_id}")
        self.message = message
        self.digest = hashlib.sha256(message.encode("utf-8")).hexdigest()
        self.claim = uuid.uuid4().hex
        self.speech_status = "notRequested"

    def _check_access(self, tx):
        blocked = self.avatar.collection("avatarMembers").document(self.uid).get(transaction=tx)
        if ((blocked.to_dict() or {}).get("blocked") is True or
                self.db.collection("accountErasures").document(self.uid).get(transaction=tx).exists):
            raise HTTPException(403, "Avatar unavailable")
        data = self.avatar.get(transaction=tx).to_dict() or {}
        circle = self.circle.get(transaction=tx).to_dict() or {}
        member = self.member.get(transaction=tx).to_dict() or {}
        posts = circle.get('posts', [])
        if (data.get('isPublic') is not True or not posts or not circle.get('active') or
                circle.get('ownerId') != data.get('userId') or circle.get('revision') != self.revision or
                member.get('revision') != self.revision or member.get('next') != len(posts) or
                not can_read_avatar(self.db, data, '', transaction=tx)):
            raise HTTPException(403, "Avatar unavailable")
        self.context = {'circle': circle['title'], 'posts': [{k: post[k] for k in ('title', 'caption')} for post in posts]}
        return member

    def _message_data(self, ref, sender, text):
        return {"sender": sender, "content": text, "text": text, "message_id": ref.id,
                "user_id": self.uid, "avatar_id": self.aid, "isUser": sender == "user",
                "timestamp": int(time.time() * 1000)}

    def begin(self):
        @firestore.transactional
        def begin(tx):
            current = self.receipt.get(transaction=tx).to_dict()
            member = self._check_access(tx)
            now = int(time.time() * 1000)
            if current:
                if not self.question.get(transaction=tx).exists:
                    raise HTTPException(410, "Question removed")
                if current.get('circleId') != self.circle.id or current.get('revision') != self.revision or current.get('digest') != self.digest:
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
            if member.get('answers', 0) >= 5:
                raise HTTPException(403, 'Circle complete')
            if member.get('leaseUntil', 0) > now:
                raise HTTPException(409, 'Another answer is pending')
            tx.update(self.member, {'lease': self.claim, 'leaseUntil': now + LEASE_MS})
            if not current:
                tx.set(self.question, self._message_data(self.question, "user", self.message))
                chat = {"userId": self.uid, "avatarId": self.aid, "circleId": self.circle.id, "updatedAt": now}
                if re.search(r"\b(?:mein\s+name\s+ist|ich\s+hei(?:ss|ß)e?)\s+([A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß-]*[A-Za-zÄÖÜäöüß](?:\s+[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß-]*[A-Za-zÄÖÜäöüß]){0,2})(?![\w-])", self.message, re.I):
                    chat["nameSource"] = self.question.id
                tx.set(self.chat, chat, merge=True)
            tx.set(self.receipt, {"circleId": self.circle.id, "revision": self.revision,
                                  "digest": self.digest, "claim": self.claim, "state": "processing",
                                  "leaseUntil": now + LEASE_MS})
            return None
        return begin(self.db.transaction())

    def renew(self):
        @firestore.transactional
        def renew(tx):
            row = self.receipt.get(transaction=tx).to_dict() or {}
            member = self.member.get(transaction=tx).to_dict() or {}
            now = int(time.time() * 1000)
            if (row.get("claim") != self.claim or row.get("state") != "processing" or
                    member.get("lease") != self.claim or row.get("leaseUntil", 0) <= now or
                    member.get("leaseUntil", 0) <= now):
                return False
            for ref in (self.receipt, self.member):
                tx.update(ref, {"leaseUntil": now + LEASE_MS})
            return True
        return renew(self.db.transaction())

    @contextmanager
    def keep_alive(self):
        stop = Event()
        deadline = time.monotonic() + 15 * 60

        def heartbeat():
            while not stop.wait(15) and time.monotonic() < deadline:
                try:
                    if not self.renew():
                        return
                except Exception:
                    # The next attempt and finish both recheck claim ownership.
                    continue
        Thread(target=heartbeat, daemon=True).start()
        try:
            yield
        finally:
            stop.set()

    def finish(self, answer):
        @firestore.transactional
        def finish(tx):
            row = self.receipt.get(transaction=tx).to_dict() or {}
            member = self._check_access(tx)
            if not self.question.get(transaction=tx).exists:
                raise HTTPException(410, "Question removed")
            if not answer.strip() or member.get('lease') != self.claim or row.get("claim") != self.claim or row.get("state") != "processing":
                raise HTTPException(409, "Turn was reclaimed")
            answers = member.get('answers', 0) + 1
            if answers > 5:
                raise HTTPException(403, 'Circle complete')
            if answers == 5:
                journal = self.db.collection('ghostWallets').document(self.uid)
                wallet = journal.collection('avatars').document(self.aid)
                key = json.dumps([self.aid, self.circle.id], separators=(',', ':'), ensure_ascii=False)
                entry = journal.collection('entries').document('chat_' + hashlib.sha256(key.encode()).hexdigest())
                if not entry.get(transaction=tx).exists:
                    balance = (wallet.get(transaction=tx).to_dict() or {}).get('balance', 0)
                    if type(balance) is not int or not 0 <= balance <= 2**53 - 26:
                        raise HTTPException(409, 'Invalid Ghost balance')
                    tx.set(wallet, {'balance': balance + 25}, merge=True)
                    tx.create(entry, {'avatarId': self.aid, 'avatarScoped': True, 'circleId': self.circle.id, 'points': 25,
                                      'reason': 'chat', 'grossCents': 0, 'sellerNetCents': 0, 'platformFeeCents': 0,
                                      'currency': 'eur', 'at': firestore.SERVER_TIMESTAMP})
            tx.update(self.member, {'answers': answers, 'lease': '', 'leaseUntil': 0})
            tx.set(self.reply, self._message_data(self.reply, "avatar", answer))
            tx.update(self.receipt, {"state": "done", "speechStatus": "notRequested"})
        finish(self.db.transaction())

    def release(self):
        @firestore.transactional
        def release(tx):
            row = self.receipt.get(transaction=tx).to_dict() or {}
            if row.get("claim") == self.claim and row.get("state") == "processing":
                member = self.member.get(transaction=tx).to_dict() or {}
                if member.get('lease') == self.claim:
                    tx.update(self.member, {'lease': '', 'leaseUntil': 0})
                tx.update(self.receipt, {"state": "retry"})
        release(self.db.transaction())
