"""Bind the HTML startup code to the Flutter release and its public web config."""
import argparse
import base64
import hashlib
from standalone_labels import localize_fallback
import json
import re
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

parser = argparse.ArgumentParser(add_help=False)
parser.add_argument("output", type=Path)
parser.add_argument("-t", "--target", default="lib/main.dart", type=Path)
args, _ = parser.parse_known_args()

output = args.output
loader = (output / "flutter_bootstrap.js").read_text()
release = re.search(r'^const release = "(\d+)"', loader, re.MULTILINE)[1]
index = output / "index.html"
html = index.read_text()

# These pages also open outside the Flutter frame on static servers, where
# Firebase Hosting's automatic initialization endpoint is unavailable.
def bind_standalone_firebase(source, options):
    if source.count("</head>") != 1:
        raise ValueError("Missing or ambiguous standalone page head")
    encoded = json.dumps({"options": options}, separators=(",", ":")).replace("<", "\\u003c")
    tag = f'<script type="application/json" id="hauau-firebase-release">{encoded}</script>'
    return source.replace("</head>", tag + "</head>", 1)


# Use only the public web options imported by the selected Dart entry point.
config_import = re.search(r"^import '(firebase_options_[\w]+\.dart)';",
                          args.target.read_text(), re.MULTILINE)
expected_project = {"main.dart": "hauau-dev", "main_dev.dart": "hauau-dev",
                    "main_prod.dart": "hauau-prod"}.get(args.target.name)
if expected_project and not config_import:
    raise ValueError("Missing release Firebase configuration")
if config_import:
    config = (args.target.parent / config_import[1]).read_text()
    web = re.search(r"static const FirebaseOptions web = FirebaseOptions\((.*?)\);",
                    config, re.DOTALL)[1]
    options = dict(re.findall(r"^\s*(\w+): '([^']*)',\s*$", web, re.MULTILINE))
    if not all(options.get(key) for key in ("apiKey", "projectId", "appId", "authDomain")):
        raise ValueError("Missing public web Firebase options")
    if expected_project and options["projectId"] != expected_project:
        raise ValueError("Firebase project does not match Dart entry point")
    for name in ("promotion", "kampagnen-admin", "creator-landing", "kasse", "ghost-return", "embed"):
        page = output / (name + ".html")
        page.write_text(bind_standalone_firebase(page.read_text(), options))

# Use the editor's actual markup, styles and module URLs, without waiting
# for a second document to navigate and import its modules after first paint.
creator = (output / "creator-landing.html").read_text()
# Keep both editor frames on the same entry document, even when a previous
# local response is still fresh in the browser's HTTP cache.
creator_version = hashlib.sha256(creator.encode()).hexdigest()[:16]
html = html.replace("<!-- hauau-firebase-release -->",
                    f'<meta name="hauau-creator-version" content="{creator_version}">\n  <!-- hauau-firebase-release -->')
dialog = re.search(r'<dialog id="ownerPreviewDialog".*?</dialog>', creator, re.S)[0]
styles = re.findall(r'<link rel="stylesheet" href="([^"?]+)', creator)
css = "\n".join((output / name).read_text() for name in styles if name != "creator-advertising.css")
imports = re.search(r'<script type="importmap">(.*?)</script>', creator, re.S)[1].strip()
renderer = re.search(r"import\('(\./creator-preview-start\.js\?v=\d+)'\)", creator)[1]
editor_module = re.search(r"import\('(\./creator-landing\.js\?aurora=\d+)'\)", creator)[1]
editor = creator.split("<body>", 1)[1].split('<script type="importmap">', 1)[0]
editor = re.sub(r"<script\b[^>]*>.*?</script>", "", editor, flags=re.S)
html = html.replace("/* creator-imports */ null", json.dumps(imports))
# Load only the module for the last visible step. The preview does not need
# the editor, and the editor never needs a second copy of the dialog.
for script, source, mount, content in (
    ("creator-first-paint.js", renderer, "paintStart", {"dialog": dialog}),
    ("creator-editor-paint.js", editor_module, "mountCreatorEditor", {"editor": editor}),
):
    module = (f"import {{{mount}}} from '{source}';\n"
              f"window.hauauCreatorPaint = {{{mount}, css:{json.dumps(css)}, ...{json.dumps(content)}}};\n")
    (output / script).write_text(module)
    version = hashlib.sha256(module.encode()).hexdigest()[:16]
    html = html.replace(script, f"{script}?v={version}")

# These scripts run alongside the new Flutter bundle, sometimes before it.
# Give preloads and script tags the same URL for the bytes in this release.
for script in ("avatar-list-start.js", "owner-avatar-connection.js",
               "guest-discovery-start.js", "owner-hero-start.js"):
    fingerprint = hashlib.sha256((output / script).read_bytes()).hexdigest()[:16]
    pattern = rf"{re.escape(script)}\?(?:v|navigation)=\d+\b"
    html, count = re.subn(pattern, f"{script}?v={fingerprint}", html)
    if not count:
        raise ValueError(f"Missing startup script in index.html: {script}")


def inline_webp(filename):
    data = base64.b64encode((output / filename).read_bytes()).decode("ascii")
    return "data:image/webp;base64," + data


# The public cover and the live guest page use the same DOM nodes. Their first
# paint needs no extra round trip for the logo, flag, labels or a web font.
html = html.replace("const landingPoster = 'landing-poster.webp';",
                    f"const landingPoster = '{inline_webp('landing-poster.webp')}';")
landing_css = (output / "guest-landing.css").read_text().replace(
    "url('guest-landing-flags.webp')", f"url('{inline_webp('guest-landing-flags.webp')}')")
html = html.replace('<link rel="stylesheet" href="guest-landing.css">',
                    f'<style>{landing_css}</style>')
html = html.replace('src="guest-landing-logo.webp"', f'src="{inline_webp("guest-landing-logo.webp")}"')
landing_js = (output / "guest-landing.js").read_text()
html = html.replace('<script src="guest-landing.js"></script>', f'<script>{landing_js}</script>')
# A child browsing context can paint after the parent even with srcdoc. Draw
# its first controls in the feed itself using the same artwork and renderer.
panel = (output / "assets/assets/community/avatar_panel_v3.html").read_text()
paint = panel.split("// BEGIN shared feed paint", 1)[1].split("// END shared feed paint", 1)[0]
css = panel.split("<style>", 1)[1].split("</style>", 1)[0]
caption = panel.split("<body>", 1)[1].split('<div class="overlay"', 1)[0]
rail = '<div class="card-side-actions"' + panel.split('<div class="card-side-actions"', 1)[1].split('<div class="overlay"', 1)[0]
css = css.replace("html:not(.compact-type)", ":host(:not(.compact-type))")
html = html.replace("<!-- hauau-first-feed-controls -->",
    f'<template id="first-feed-panel"><style>{css}</style>{caption}{rail}</template>'
    f'<script>(() => {{{paint}\nwindow.hauauFirstPanel = {{paintFeedRail, fitFeedCaption}};}})();</script>')
# Register the returning video's first-paint guard in the head. Inline its two
# small helpers so a new guest can still paint without an extra blocking request.
for script in ("avatar-playback-v1.js", "hero-sound.js", "home-video.js", "private-gallery-cache.js",
               "private-gallery-start.js", "hero-media-start.js"):
    source = (output / script).read_text()
    tag = rf'<script src="{re.escape(script)}(?:\?[^"]*)?"></script>'
    html, count = re.subn(tag, lambda _: f'<script>{source}</script>', html)
    if count != 1:
        raise ValueError(f"Expected one startup script tag for {script}, found {count}")

# The source HTML also carries these labels for an unfinalized Flutter debug
# run. For every hosted build derive them from its actual LocalizationService catalogs.
keys = set(re.findall(r'data-copy="([^"]+)"', html.split('id="guest-landing-template">', 1)[1].split('</template>', 1)[0]))
keys.update(("language.chooseTitle", "profile", "avatars.setup.back"))
language_dir = Path("assets/lang")
english = json.loads((language_dir / "en.json").read_text())
copy = {}
embed_labels = {}
for file in sorted(language_dir.glob("*.json")):
    if file.name == "lang.template.json":
        continue
    catalog = json.loads(file.read_text())
    embed_labels[file.stem] = [catalog["avatars.details.playTooltip"], catalog["campaignShop.retryTranslation"]]
    copy[file.stem] = {key: catalog.get(key) or english[key] for key in sorted(keys)}
embed_page = output / "embed.html"
embed_page.write_text(embed_page.read_text().replace(
    "bootstrap.src = 'flutter_bootstrap.js'", f"bootstrap.src = 'flutter_bootstrap.js?v={release}'").replace(
    'id="embed-labels">{}</script>',
    'id="embed-labels">' + json.dumps(embed_labels,ensure_ascii=False,separators=(",",":")).replace("<","\\u003c") + '</script>'))
encoded_copy = json.dumps(copy, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
html = re.sub(r'(<script type="application/json" id="guest-landing-labels">).*?(</script>)',
              lambda match: match[1] + encoded_copy + match[2], html, flags=re.DOTALL)

if config_import:
    packages = Path(".dart_tool/package_config.json")
    core = next(p for p in json.loads(packages.read_text())["packages"]
                if p["name"] == "firebase_core_web")
    root = urljoin(packages.resolve().as_uri(), core["rootUri"].rstrip("/") + "/")
    sdk_file = urljoin(root, core["packageUri"] + "src/firebase_sdk_version.dart")
    version = Path(unquote(urlsplit(sdk_file).path)).read_text()
    sdk = re.search(r"supportedFirebaseJsSdkVersion = '(\d+\.\d+\.\d+)'", version)[1]
    owner_worker = (output / "owner-avatar-worker.js").read_bytes()
    entry = output / "main.dart.js"
    binding = {"build": "release-" + release, "sdk": sdk, "options": options,
               "entryVersion": hashlib.sha256(entry.read_bytes()).hexdigest()[:16] if entry.is_file() else release,
               "ownerFeedWorker": hashlib.sha256(owner_worker).hexdigest()}
    encoded = json.dumps(binding, separators=(",", ":")).replace("<", "\\u003c")
    html = html.replace("<!-- hauau-firebase-release -->",
                        f'<script type="application/json" id="hauau-firebase-release">{encoded}</script>')
index.write_text(html)

sign_in = output / "landing-sign-in.html"
sign_in.write_text(sign_in.read_text().replace('src="flutter_bootstrap.js"',
                                              f'src="flutter_bootstrap.js?v={release}"'))

# Keep the German fallback available without Flutter or a language request.
# The standalone form applies the requested locale to the same elements.
contract_page = output / "vertrag.html"
contract_html = contract_page.read_text()
if config_import:
    project = options["projectId"]
    if project not in ("hauau-dev", "hauau-prod"):
        raise ValueError("Invalid contract project")
    contract_html = contract_html.replace('name="hauau-project" content=""',
                                          f'name="hauau-project" content="{project}"')


contract_page.write_text(localize_fallback(contract_html))
for page_name in ("terms", "privacy", "imprint", "impressum", "support", "kampagnen-admin", "promotion", "kasse"):
    page = output / (page_name + ".html")
    page.write_text(localize_fallback(page.read_text()))
