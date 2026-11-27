"""Read the same server-managed owner entitlement as the Firebase chat entry points."""
import time


def can_read_avatar(db, profile, uid, *, allow_public=True, transaction=None):
    owner = profile.get("userId")
    if not owner or profile.get("deleting"):
        return False
    if owner == uid:
        return True
    if not allow_public or profile.get("isPublic") is not True or "/" in owner:
        return False
    term = db.collection("ownerStorage").document(owner).get(transaction=transaction).to_dict() or {}
    deadline = term.get("paidUntil")
    return (term.get("plan") in ("month", "year") and type(deadline) is int
            and deadline > int(time.time() * 1000)
            and profile.get("publicationEpoch", 0) == term.get("publicationEpoch", 0))

