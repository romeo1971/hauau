"""Owner-maintained avatar facts shared by profile indexing and chat."""
import json


_INTERESTS = ("Fashion", "Healthy Food", "Technology", "DIY", "Relationships", "Family", "Career")
# String.trim in the Functions indexer uses ECMAScript whitespace.
_TRIM = " \t\r\n\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def avatar_profile_facts(avatar: dict | None) -> str:
    if not isinstance(avatar, dict) or avatar.get("deleting") is True:
        return ""
    topics = avatar.get("chatAdTopics")
    topics = topics if isinstance(topics, dict) else {}
    facts = {}
    for key, value, limit in (
        ("bio", avatar.get("shortBio"), 2500),
        ("favoriteSport", topics.get("sport"), 48),
        ("favoriteAnimal", topics.get("animal"), 48),
        ("futureInterests", topics.get("future"), 48),
        ("supportedCause", topics.get("charity"), 48),
    ):
        if isinstance(value, str):
            text = value.strip(_TRIM)[:limit]
            if text:
                facts[key] = text
    selected = topics.get("favorites")
    if isinstance(selected, list):
        interests = [interest for interest in _INTERESTS if interest in selected]
        if interests:
            facts["interests"] = interests
    return json.dumps(facts, ensure_ascii=False, separators=(",", ":")) if facts else ""
