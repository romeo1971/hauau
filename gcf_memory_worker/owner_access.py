"""Authenticate before accepting text for an avatar's private memory."""
import firebase_admin
from firebase_admin import auth, firestore

try:
    firebase_admin.get_app()
except ValueError:
    firebase_admin.initialize_app()


def access_status(header, body):
    if not header.startswith("Bearer "):
        return 401
    try:
        uid = auth.verify_id_token(header[7:], check_revoked=True)["uid"]
    except (ValueError, auth.InvalidIdTokenError, auth.UserDisabledError, auth.UserNotFoundError):
        return 401
    aid = body.get("avatar_id")
    if uid != body.get("user_id") or not isinstance(aid, str) or not aid or "/" in aid:
        return 403
    db = firestore.client()
    if db.collection("accountErasures").document(uid).get().exists:
        return 403
    row = db.collection("avatars").document(aid).get().to_dict() or {}
    return 200 if row.get("userId") == uid and not row.get("deleting") else 403
