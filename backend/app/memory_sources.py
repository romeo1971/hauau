"""Personal-memory revision visibility shared by the Python search and import paths."""
from hashlib import sha256
from urllib.parse import unquote, urlparse

from .avatar_profile import avatar_profile_facts


def source_id(path):
    return sha256(path.encode("utf-8")).hexdigest()


def storage_path(url):
    path = urlparse(url or "").path
    return unquote(path.split("/o/", 1)[-1].lstrip("/")) or None


def raw_guard(kind, value):
    return f"rawFile-{kind}-{source_id(value)}"


def raw_guards(path, name):
    if not path and not name:
        return []
    ids = [raw_guard("path", path) if path else raw_guard("nameOnly", name)]
    if name:
        ids.append(raw_guard("name", name))
    return ids


def raw_epoch(states, path, name, uid):
    return max((states[key].get("epoch", 0) for key in raw_guards(path, name)
                if states.get(key, {}).get("uid") == uid), default=0)


def legacy_file(meta):
    return (meta.get("type") == "meta_summary"
            or (meta.get("source") == "app" and isinstance(meta.get("doc_id"), str))
            or (meta.get("type") == "text" and meta.get("description") == "app"))


def visible_matches(db, uid, avatar_id, matches):
    avatar = db.collection("avatars").document(avatar_id)
    sources = avatar.collection("memorySources")
    ids = set()
    for row in matches:
        meta = row.get("metadata") or {}
        key = meta.get("source_id")
        if isinstance(key, str) and len(key) == 64 and all(c in "0123456789abcdef" for c in key):
            ids.add(key)
        if not key or meta.get("legacy_mixed"):
            if legacy_file(meta):
                ids.add("legacy")
        if meta.get("file_path"):
            ids.add(source_id(meta["file_path"]))
        if not meta.get("file_path") or key != source_id(meta["file_path"]):
            ids.update(raw_guards(meta.get("file_path"), meta.get("file_name")))
    states = {s.id: s.to_dict() or {} for s in db.get_all([sources.document(i) for i in ids])} if ids else {}
    profile_text = ""
    if any((row.get("metadata") or {}).get("source") == "avatar_profile" for row in matches):
        data = avatar.get().to_dict() or {}
        if data.get("userId") == uid and not data.get("deleting"):
            profile_text = avatar_profile_facts(data)
    result = []
    for row in matches:
        meta = row.get("metadata") or {}
        if meta.get("source") == "avatar_profile":
            if (profile_text and meta.get("avatar_id") == avatar_id and meta.get("user_id") == uid
                    and meta.get("text") == profile_text):
                result.append(row)
            continue
        if "source_id" in meta:
            state = states.get(meta["source_id"], {})
            if not (state.get("uid") == uid and isinstance(meta.get("revision"), str)
                    and state.get("revision") == meta["revision"] and not state.get("revoked")):
                continue
        if (not meta.get("source_id") or meta.get("legacy_mixed")) and legacy_file(meta) and states.get("legacy", {}).get("suppressMixed"):
            continue
        path = meta.get("file_path")
        path_id = source_id(path) if path else None
        state = states.get(path_id, {}) if path_id != meta.get("source_id") else {}
        if state.get("uid") == uid and (state.get("revision") or state.get("revoked")):
            continue
        if (not path_id or path_id != meta.get("source_id")) and meta.get("raw_generation", 0) < raw_epoch(
                states, path, meta.get("file_name"), uid):
            continue
        result.append(row)
    return result
