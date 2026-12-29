"""Read the same server-managed owner entitlement as the Firebase chat entry points."""
import time


def can_read_avatar(db, profile, uid, *, allow_public=True, transaction=None):
    owner = profile.get("userId")
    if not isinstance(owner, str) or not owner or "/" in owner or profile.get("deleting"):
        return False
    # Check the same reservation window and durable marker as the Firebase
    # chat, within the caller's transaction on both claim and completion.
    if db.collection("accountErasures").document(owner).get(transaction=transaction).exists:
        return False
    reservation = db.collection("creditPackageOrders").document(owner).get(transaction=transaction).to_dict() or {}
    if (reservation.get("deletionUntil") or 0) > int(time.time() * 1000):
        return False
    if owner == uid:
        return True
    if not allow_public or profile.get("isPublic") is not True:
        return False
    term = db.collection("ownerStorage").document(owner).get(transaction=transaction).to_dict() or {}
    deadline = term.get("paidUntil")
    return (term.get("plan") in ("month", "year") and type(deadline) is int
            and deadline > int(time.time() * 1000))

