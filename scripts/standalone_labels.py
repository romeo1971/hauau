"""Render the first visible labels before a standalone page starts its modules."""
from html import escape
import json
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
catalog = json.loads((root / "assets/lang/de.json").read_text(encoding="utf-8"))


def localize_fallback(source):
    source = re.sub(
        r'data-aria="([\w.]+)"',
        lambda match: match[0] + ' aria-label="' + escape(catalog[match[1]]) + '"',
        source,
    )
    source = re.sub(
        r'(<[\w-]+\b[^<>]*\bdata-(?:copy|label)="([\w.]+)"[^<>]*>)(</[\w-]+>)',
        lambda match: match[1] + escape(catalog[match[2]]) + match[3],
        source,
    )
    return re.sub(
        r'data-placeholder="([\w.]+)"',
        lambda match: match[0] + ' placeholder="' + escape(catalog[match[1]]) + '"',
        source,
    )


if __name__ == "__main__":
    # The browser fixtures use the same first paint as the release build.
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("page", choices=("promotion.html", "kasse.html", "kampagnen-admin.html"))
    page = root / "web" / parser.parse_args().page
    print(localize_fallback(page.read_text(encoding="utf-8")), end="")
