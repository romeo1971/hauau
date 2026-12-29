"""Serialize Firebase releases sharing this checkout's build/web and functions."""
import fcntl


def acquire_release_lock(fd):
    # Both entry points open the same existing file, outside the build tree.
    # flock follows the open file description and needs no stale lock cleanup.
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("In diesem Projektverzeichnis läuft bereits eine Veröffentlichung.") from None


if __name__ == "__main__":
    acquire_release_lock(9)  # inherited from firebase_deploy_all.sh
