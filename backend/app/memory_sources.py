"""Personal-memory revision visibility shared by the Python search and import paths."""
from hashlib import sha256
import re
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


def _profile_file(meta):
    return (meta.get("source") == "profile" or meta.get("file_name") == "profile.txt"
            or str(meta.get("file_path", "")).endswith("/profile.txt"))


def _fact(meta):
    return (meta.get("source") == "fact_review" or meta.get("type") == "approved_fact"
            and any(key in meta for key in ("text", "description", "fact_id")))


def _chat_sources(db, uid, aid, matches):
    """Batch owner search excerpts from Firestore, never from old vector text."""
    messages = db.collection("avatarUserChats").document(f"{uid}_{aid}").collection("messages")
    daily = db.collection("users").document(uid).collection("avatars").document(aid).collection("dailySummaries")
    pairs, days, content = {}, {}, {}
    for i, hit in enumerate(matches):
        meta = hit.get("metadata") or {}
        if meta.get("user_id") != uid or meta.get("avatar_id") != aid:
            continue
        if meta.get("type") == "chat_conversation":
            question, reply = meta.get("question_id"), meta.get("reply_id")
            if (isinstance(question, str) and re.fullmatch(r"u-[A-Za-z0-9_-]{16,80}", question)
                    and reply == "a-" + question[2:]):
                pairs[i] = (question, reply)
        if meta.get("type") == "user_daily_summary":
            day = meta.get("date")
            if isinstance(day, str) and re.fullmatch(r"[0-9]{8}", day):
                days[i] = day
    if pairs:
        refs = [messages.document(key) for key in {key for pair in pairs.values() for key in pair}]
        rows = {s.id: s.to_dict() or {} for s in db.get_all(refs)}
        for i, (q, a) in pairs.items():
            question, reply = rows.get(q, {}), rows.get(a, {})
            if (question.get("sender") == "user" and reply.get("sender") == "avatar"
                    and all(row.get("user_id") == uid and row.get("avatar_id") == aid
                            and isinstance(row.get("content"), str) for row in (question, reply))):
                content[i] = {"user_message": question["content"], "avatar_response": reply["content"]}
    if days:
        summaries = {s.id: s.to_dict() or {} for s in db.get_all([daily.document(d) for d in set(days.values())])}
        versions = {}
        for i, day in days.items():
            current, meta = summaries.get(day, {}), matches[i]["metadata"]
            ids, created = current.get("source_message_ids"), current.get("source_created")
            if (ids and created and len(ids) == len(created) and current.get("indexed") and current.get("summary_writer")
                    and current["summary_writer"] == meta.get("summary_writer") and ids == meta.get("source_message_ids")):
                versions[i] = dict(zip(ids, created))
        if versions:
            refs = [messages.document(key) for key in {key for day in versions.values() for key in day}]
            live = {s.id: s.create_time for s in db.get_all(refs, field_paths=["timestamp"]) if s.exists}
            for i, expected in versions.items():
                if all(live.get(key) == version for key, version in expected.items()):
                    content[i] = {key: summaries[days[i]].get(key) for key in ("summary", "sentiments", "topics")}
    return content


def visible_matches(db, uid, avatar_id, matches, *, include_chat=False, origins=None):
    avatar = db.collection("avatars").document(avatar_id)
    sources = avatar.collection("memorySources")
    ids = set()
    fact_ids = set()
    needs_profile = include_chat
    for row in matches:
        meta = row.get("metadata") or {}
        if _fact(meta):
            fid = meta.get("fact_id")
            if isinstance(fid, str) and fid and "/" not in fid and fid not in (".", ".."):
                fact_ids.add(fid)
        if _profile_file(meta) or meta.get("source") == "avatar_profile":
            needs_profile = True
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
    facts = {s.id: s.to_dict() or {} for s in db.get_all([
        db.collection("avatarFactsQueue").document(key) for key in fact_ids])} if fact_ids else {}
    profile = (avatar.get().to_dict() or {}) if needs_profile or fact_ids else {}
    owner = profile.get("userId") if not profile.get("deleting") else None
    profile_text = avatar_profile_facts(profile) if owner == uid else ""
    excerpts = _chat_sources(db, uid, avatar_id, matches) if include_chat and owner == uid else {}
    result = []
    for i, row in enumerate(matches):
        meta = row.get("metadata") or {}
        if meta.get("type") in ("chat_conversation", "user_daily_summary") or meta.get("source") == "chat":
            if i in excerpts:
                safe = {k: meta[k] for k in ("user_id", "avatar_id", "type", "question_id", "reply_id",
                                            "date", "created_at") if k in meta}
                result.append({**row, "metadata": {**safe, **excerpts[i]}})
            continue
        if _profile_file(meta) and owner != uid:
            continue
        if _fact(meta):
            fact = facts.get(meta.get("fact_id"), {})
            if (not owner or meta.get("avatar_id") != avatar_id or meta.get("user_id") != owner
                    or fact.get("avatar_id") != avatar_id or fact.get("user_id") != owner
                    or fact.get("status") != "approved" or not fact.get("fact_text")
                    or fact["fact_text"] != meta.get("text") or (uid != owner and fact.get("scope") != "avatar")):
                continue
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
            if state.get("index") and origins is not None and origins[i] != state["index"]:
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
