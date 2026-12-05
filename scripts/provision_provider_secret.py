"""Create one missing Hauau provider secret without exposing its value in argv or logs."""
import argparse
from pathlib import Path
import shlex
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", choices=("hauau-dev", "hauau-prod"))
    parser.add_argument("name", choices=("BITHUMAN_API_SECRET", "GOOGLE_CLOUD_VISION_API_KEY", "AGENTADS_PUBLISHER_KEY", "GRAVITY_API_KEY", "BREVO_API_KEY"))
    parser.add_argument("--if-missing", action="store_true")
    args = parser.parse_args()
    if args.if_missing:
        result = subprocess.run(
            ["gcloud", "secrets", "describe", args.name, "--project", args.project, "--format=value(name)"],
            capture_output=True, text=True,
        )
        if result.returncode == 0:
            return
        if "NOT_FOUND:" not in result.stderr:
            raise SystemExit(result.stderr.strip() or "Secret lookup failed.")
    path = Path(__file__).resolve().parents[1] / (".env." + args.project.split("-")[1])
    with path.open() as source:
        for line in source:
            key, _, raw = line.partition("=")
            if key.strip().removeprefix("export ").strip() != args.name:
                continue
            values = shlex.split(raw, comments=True)
            if len(values) != 1 or not values[0]:
                raise SystemExit("Provider credential missing or ambiguous.")
            subprocess.run(
                ["gcloud", "secrets", "create", args.name, "--project", args.project,
                 "--data-file=-", "--replication-policy=automatic", "--quiet"],
                input=values[0].encode(), check=True,
            )
            return
    raise SystemExit("Provider credential missing.")


if __name__ == "__main__":
    main()
