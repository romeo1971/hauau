"""Start Hauau's local Chrome session or attach to it and reload changed Dart files."""

import fcntl
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
PORT = 53722


def listener():
    result = subprocess.run(
        ["lsof", "-nP", "-t", f"-iTCP:{PORT}", "-sTCP:LISTEN"],
        capture_output=True, text=True,
    )
    if result.returncode == 1 and not result.stdout and not result.stderr:
        return None
    result.check_returncode()
    pids = set(result.stdout.split())
    if len(pids) != 1:
        sys.exit(f"Port {PORT} hat keinen eindeutigen Besitzer.")
    return int(pids.pop())


def check_flutter(pid):
    cwd = subprocess.check_output(["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], text=True)
    command = subprocess.check_output(["ps", "-p", str(pid), "-o", "command="], text=True)
    _, marker, args = command.partition("flutter_tools.snapshot run ")
    arguments = args.split()
    chrome = any(pair == ("-d", "chrome") for pair in zip(arguments, arguments[1:]))
    if (f"n{ROOT}" not in cwd.splitlines() or not marker or not chrome
            or {"--release", "--profile", "--no-hot", "--no-resident"}.intersection(arguments)):
        sys.exit(f"Port {PORT} gehört nicht zum Hauau-Entwicklungslauf in Chrome.")


def dart_files():
    versions = {}
    for path in (ROOT / "lib").rglob("*.dart"):
        try:
            stat = path.stat()
        except FileNotFoundError:
            continue  # Editors may rename a file while saving it.
        versions[path] = (stat.st_mtime_ns, stat.st_size, stat.st_ino)
    return versions


def watch(pid, previous, reload_now, child=None):
    print(f"Hauau auf http://localhost:{PORT}/ – automatischer Dart-Reload aktiv.", flush=True)
    while child is None or child.poll() is None:
        current = dart_files()
        if current != previous:
            previous = current
            reload_now = True
        elif reload_now:  # Wait for a quiet interval after multi-file saves.
            if listener() != pid:
                return
            check_flutter(pid)
            os.kill(pid, signal.SIGUSR1)
            print("Hot Reload an Flutter gesendet.", flush=True)
            reload_now = False
        time.sleep(0.7)
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return


def main():
    os.chdir(ROOT)
    state = ROOT / ".dart_tool"
    state.mkdir(exist_ok=True)
    with (state / "hauau-web-reload.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Der automatische Hauau-Reload läuft bereits.")
            return 0
        previous = dart_files()
        pid = listener()
        if pid is not None:
            check_flutter(pid)
            watch(pid, previous, reload_now=True)
            return 0

        with tempfile.TemporaryDirectory(prefix="hauau-web-") as temp:
            pid_file = Path(temp) / "flutter.pid"
            flutter = subprocess.Popen([
                "flutter", "run", "-d", "chrome", "-t", "lib/main.dart",
                "--web-port", str(PORT), "--pid-file", str(pid_file),
            ])
            try:
                while flutter.poll() is None:
                    if pid_file.exists():
                        pid_text = pid_file.read_text().strip()
                        if pid_text.isdecimal() and listener() == int(pid_text):
                            watch(int(pid_text), previous, reload_now=False, child=flutter)
                            break
                    time.sleep(0.7)
                return flutter.wait()
            finally:
                if flutter.poll() is None:
                    flutter.terminate()
                    flutter.wait()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
