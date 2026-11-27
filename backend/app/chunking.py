from __future__ import annotations

from typing import List, Dict, Optional
import os


def _try_import_tiktoken():
    try:
        import tiktoken  # type: ignore

        return tiktoken
    except Exception:
        return None


def chunk_text(
    text: str,
    target_tokens: int = 900,
    overlap: int = 100,
    *,
    min_chunk_tokens_override: Optional[int] = None,
) -> List[Dict]:
    text = (text or "").strip()
    if not text:
        return []

    tk = _try_import_tiktoken()
    # Mindestgröße kleiner Chunks (Default: 70% von target_tokens oder ENV MIN_CHUNK_TOKENS)
    if min_chunk_tokens_override is not None:
        min_chunk_tokens = int(max(1, min_chunk_tokens_override))
    else:
        try:
            min_chunk_tokens = int(os.getenv("MIN_CHUNK_TOKENS", "0"))
        except Exception:
            min_chunk_tokens = 0
    if min_chunk_tokens <= 0:
        min_chunk_tokens = max(1, int(target_tokens * 0.7))

    # Merge source ranges before decoding. The overlap belongs to both adjacent
    # windows and must appear only once when the final window joins its predecessor.
    if tk is None:
        source = text
        width = max(target_tokens * 4, 2000)
        step = width - min(max(overlap * 4, 0), width - 1)
        minimum = min_chunk_tokens * 4
        decode = str
    else:
        encoding = tk.get_encoding("cl100k_base")
        source = encoding.encode(text)
        width = target_tokens
        step = max(1, target_tokens - overlap)
        minimum = min_chunk_tokens
        decode = encoding.decode
    if width < 1:
        return []
    ranges = []
    for start in range(0, len(source), step):
        end = min(start + width, len(source))
        ranges.append((start, end))
        if end == len(source):
            break
    while len(ranges) > 1 and ranges[-1][1] - ranges[-1][0] < minimum:
        _, end = ranges.pop()
        ranges[-1] = (ranges[-1][0], end)
    return [{"index": i, "text": decode(source[start:end])} for i, (start, end) in enumerate(ranges)]


