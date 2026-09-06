#!/usr/bin/env python3
"""Open a compiled TUI in an isolated POSIX PTY, navigate, and quit cleanly."""
import argparse
import errno
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import signal
import struct
import subprocess
import tempfile
import termios
import time


def main():
    cleaning_up = False
    requested_exit = 0

    def terminate(signum, _frame):
        nonlocal requested_exit
        requested_exit = 128 + signum
        # Cancellation must not interrupt the cleanup grace period itself.
        if not cleaning_up:
            raise SystemExit(requested_exit)

    signal.signal(signal.SIGTERM, terminate)
    signal.signal(signal.SIGINT, terminate)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=lambda value: Path(value).resolve(strict=True))
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="aerotui-binary-smoke-") as directory:
        root = Path(directory)
        for name in ("home", "config", "data", "vault", "output", "tmp", "empty-path"):
            (root / name).mkdir()
        # Prove the executable does not load a working-directory Bun preload.
        (root / "bunfig.toml").write_text('preload = ["./must-not-load.ts"]\n')
        (root / "must-not-load.ts").write_text('throw new Error("UNEXPECTED_BUNFIG_PRELOAD");\n')
        env = {
            "HOME": str(root / "home"), "XDG_CONFIG_HOME": str(root / "config"),
            "AEROTUI_HOME": str(root / "data"), "AEROTUI_VAULT": str(root / "vault"),
            "AEROTUI_OUTPUT_DIR": str(root / "output"), "TMPDIR": str(root / "tmp"),
            "PATH": str(root / "empty-path"), "TERM": "xterm-256color", "LANG": "C.UTF-8",
        }
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
        started = time.monotonic()
        process = subprocess.Popen([str(args.binary)], cwd=root, env=env,
                                   stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
        os.close(slave)
        transcript = bytearray()
        milestones = {}

        def read_output():
            if not select.select([master], [], [], 0.05)[0]:
                return
            try:
                data = os.read(master, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    return
                raise
            transcript.extend(data)
            if len(transcript) > 2 * 1024 * 1024:
                raise RuntimeError("TUI output exceeded 2 MiB")

        def text_since(offset):
            raw = bytes(transcript[offset:]).decode("utf-8", errors="replace")
            return re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", raw)

        def wait_for(marker, offset=0):
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                read_output()
                text = text_since(offset)
                for failure in ("getNextContextId cannot be used", "UNEXPECTED_BUNFIG_PRELOAD", "Failed to start AeroTUI"):
                    if failure in text:
                        raise RuntimeError(failure)
                if marker in text:
                    milestones[marker] = round((time.monotonic() - started) * 1000, 2)
                    return
                if process.poll() is not None:
                    raise RuntimeError(f"TUI exited {process.returncode} before {marker}")
            raise RuntimeError(f"Timed out waiting for {marker}")

        try:
            wait_for("[airfoils]")
            wait_for("NACA 2412")
            offset = len(transcript)
            os.write(master, b"5")
            # OpenTUI can retain '[' and write only 'cfd]' during a diff.
            # Require newly rendered CFD content after the key, not a status
            # token whose unchanged cells need not appear in the byte stream.
            wait_for("OpenFOAM CFD", offset)
            offset = len(transcript)
            os.write(master, b"?")
            wait_for("AeroTUI Help", offset)
            os.write(master, b"\x1b")
            # Allow the terminal's standalone-Escape ambiguity timer to settle.
            deadline = time.monotonic() + 0.2
            while time.monotonic() < deadline:
                read_output()
            os.write(master, b"q")
            deadline = time.monotonic() + 10
            while process.poll() is None and time.monotonic() < deadline:
                read_output()
            if process.poll() != 0:
                raise RuntimeError(f"TUI did not quit successfully: {process.poll()}")
        except Exception:
            # JSON escapes terminal controls before exposing failure diagnostics.
            print(json.dumps({"status": "failed", "terminal_tail": text_since(0)[-5000:]}))
            raise
        finally:
            cleaning_up = True
            # Children are confined to this explicitly created process group.
            # Leader exit does not imply that its descendants have exited.
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                process.poll()  # Reap the leader independently of the group.
                try:
                    os.killpg(process.pid, 0)
                except ProcessLookupError:
                    break
                time.sleep(0.05)
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait(timeout=2)
            os.close(master)
            cleaning_up = False
            if requested_exit:
                raise SystemExit(requested_exit)
        print(json.dumps({"status": "passed", "milestones_ms": milestones, "exit_code": 0}))


if __name__ == "__main__":
    main()
