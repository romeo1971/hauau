"""Install the Firebase SDK registration for the Flutter entry point before Xcode signs Runner."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import re
import sys


def configure(platform, target, bundle_id, sdk_output=None, info_path=None, release=False):
    root = Path(__file__).resolve().parents[1]
    production = Path(target).name == "main_prod.dart"
    environment = "prod" if production else "dev"
    project = "hauau-" + environment
    source = root / platform / ("Firebase/prod" if production else "Runner") / "GoogleService-Info.plist"
    with source.open("rb") as stream:
        sdk = plistlib.load(stream)
    registry = json.loads((root / "firebase.json").read_text())["flutter"]["platforms"]["dart"]
    registration = registry["lib/firebase_options_hauau_prod.dart" if production else "lib/firebase_options_dev.dart"]
    if registration["projectId"] != project or sdk["PROJECT_ID"] != project or sdk["GOOGLE_APP_ID"] != registration["configurations"][platform]:
        raise ValueError(f"{source.relative_to(root)} does not match the registered {platform} app for {project}")
    if sdk["BUNDLE_ID"] != bundle_id:
        raise ValueError(f"{platform} {project} requires the SDK configuration registered for {bundle_id}; current registration uses {sdk['BUNDLE_ID']}")
    setting = f"HAUAU_{platform.upper()}_{environment.upper()}_GOOGLE_CLIENT_ID"
    client = sdk.get("CLIENT_ID") or os.environ.get(setting)
    scheme = sdk.get("REVERSED_CLIENT_ID") or (".".join(reversed(client.split("."))) if client else None)
    # OAuth client IDs are public but specific to the project. Never reuse a callback
    # scheme from a different Firebase registration, including on incremental builds.
    if client or scheme:
        expected_prefix = re.escape(sdk["GCM_SENDER_ID"]) + r"-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com"
        if not isinstance(client, str) or not re.fullmatch(expected_prefix, client) or scheme != ".".join(reversed(client.split("."))):
            raise ValueError(f"Google Sign-In client and URL scheme must match {project}")
    else:
        message = f"{source.relative_to(root)} has no Google Sign-In OAuth client for {project}; configure its official SDK file or {setting}"
        if release:
            raise ValueError(message)
        print(f"warning: {message}", file=sys.stderr)
    if sdk_output is None:
        return
    info_bytes = info_path.read_bytes()
    info = plistlib.loads(info_bytes)
    current_types = []
    for row in info.get("CFBundleURLTypes", []):
        schemes = [s for s in row.get("CFBundleURLSchemes", []) if not s.startswith("com.googleusercontent.apps.")]
        if schemes:
            current_types.append({**row, "CFBundleURLSchemes": schemes})
    info.pop("GIDClientID", None)
    if client:
        info["GIDClientID"] = client
        sdk["CLIENT_ID"] = client
        sdk["REVERSED_CLIENT_ID"] = scheme
        current_types.append({"CFBundleTypeRole": "Editor", "CFBundleURLSchemes": [scheme]})
    if current_types:
        info["CFBundleURLTypes"] = current_types
    else:
        info.pop("CFBundleURLTypes", None)
    # Xcode has already processed variables in the app's Info.plist at this point.
    fmt = plistlib.FMT_BINARY if info_bytes.startswith(b"bplist") else plistlib.FMT_XML
    info_path.write_bytes(plistlib.dumps(info, fmt=fmt, sort_keys=False))
    sdk_output.parent.mkdir(parents=True, exist_ok=True)
    sdk_output.write_bytes(plistlib.dumps(sdk, sort_keys=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=["ios", "macos"])
    parser.add_argument("--check", action="store_true", help="validate registration without writing build output")
    parser.add_argument("--release", action="store_true", default=os.environ.get("CONFIGURATION", "").lower().startswith("release"))
    parser.add_argument("--target", default=os.environ.get("FLUTTER_TARGET", "lib/main.dart"))
    parser.add_argument("--bundle-id", default=os.environ.get("PRODUCT_BUNDLE_IDENTIFIER"))
    args = parser.parse_args()
    if not args.bundle_id:
        parser.error("a product bundle identifier is required")
    try:
        base = None if args.check else Path(os.environ["TARGET_BUILD_DIR"])
        configure(args.platform, args.target, args.bundle_id,
                  base / os.environ["UNLOCALIZED_RESOURCES_FOLDER_PATH"] / "GoogleService-Info.plist" if base else None,
                  base / os.environ["INFOPLIST_PATH"] if base else None, args.release)
    except (KeyError, OSError, ValueError) as error:
        parser.exit(1, f"error: {error}\n")
