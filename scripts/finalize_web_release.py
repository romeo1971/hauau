"""Bind the HTML startup code to the Flutter release and its public web config."""
import argparse
from html import escape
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

# Use only the public web options imported by the selected Dart entry point.
config_import = re.search(r"^import '(firebase_options_[\w]+\.dart)';",
                          args.target.read_text(), re.MULTILINE)
if config_import:
    config = (args.target.parent / config_import[1]).read_text()
    web = re.search(r"static const FirebaseOptions web = FirebaseOptions\((.*?)\);",
                    config, re.DOTALL)[1]
    options = dict(re.findall(r"^\s*(\w+): '([^']*)',\s*$", web, re.MULTILINE))
    if not all(options.get(key) for key in ("apiKey", "projectId", "appId", "authDomain")):
        raise ValueError("Missing public web Firebase options")

    packages = Path(".dart_tool/package_config.json")
    core = next(p for p in json.loads(packages.read_text())["packages"]
                if p["name"] == "firebase_core_web")
    root = urljoin(packages.resolve().as_uri(), core["rootUri"].rstrip("/") + "/")
    sdk_file = urljoin(root, core["packageUri"] + "src/firebase_sdk_version.dart")
    version = Path(unquote(urlsplit(sdk_file).path)).read_text()
    sdk = re.search(r"supportedFirebaseJsSdkVersion = '(\d+\.\d+\.\d+)'", version)[1]
    binding = {"build": "release-" + release, "sdk": sdk, "options": options}
    encoded = json.dumps(binding, separators=(",", ":")).replace("<", "\\u003c")
    html = html.replace("<!-- hauau-firebase-release -->",
                        f'<script type="application/json" id="hauau-firebase-release">{encoded}</script>')
index.write_text(html)

# The public legal form is German and must work without waiting for Flutter
# or a translation request. Inline its catalog entries in the hosted HTML.
contract_page = output / "vertrag.html"
catalog = json.loads(Path("assets/lang/de.json").read_text())
contract_page.write_text(re.sub(
    r'(<[\w-]+\b[^<>]*\bdata-copy="(contract\.\w+)"[^<>]*>)[^<>]*(</[\w-]+>)',
    lambda match: match[1] + escape(catalog[match[2]]) + match[3],
    contract_page.read_text(),
))
