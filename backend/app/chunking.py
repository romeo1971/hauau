from __future__ import annotations

from collections.abc import Sequence
from typing import Optional
import os


def _try_import_tiktoken():
    try:
        import tiktoken  # type: ignore

        return tiktoken
    except Exception:
        return None


class _ChunkWindows(Sequence):
    """Keep only the source and offsets, even for one-token steps."""

    def __init__(self, source, decode, width, step, minimum):
        self.source, self.decode = source, decode
        self.width, self.step = width, step
        # Stop on the first full window that covers the tail. Move the
        # last start back until the merged tail meets the minimum size.
        last = min((len(source) - width + step - 1) // step, (len(source) - minimum) // step)
        self.count = max(0, last) + 1

    def __len__(self):
        return self.count

    def __getitem__(self, index):
        if isinstance(index, slice):
            return [self[i] for i in range(*index.indices(self.count))]
        index = range(self.count)[index]
        start = index * self.step
        end = len(self.source) if index == self.count - 1 else start + self.width
        return {"index": index, "text": self.decode(self.source[start:end])}


def chunk_text(
    text: str,
    target_tokens: int = 900,
    overlap: int = 100,
    *,
    min_chunk_tokens_override: Optional[int] = None,
    lazy: bool = False,
) -> Sequence[dict]:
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
    windows = _ChunkWindows(source, decode, width, step, minimum)
    return windows if lazy else list(windows)


