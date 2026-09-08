#!/usr/bin/env python3
"""Drive native OpenTUI negotiation and Unicode editing without desktop windows.

The selected library is loaded through OpenTUI's public setRenderLibPath API.
Each profile gets a fresh process/PTY; transcripts and cleanup evidence survive.
This checks the native patch, not whether a release binary contains that patch.
"""
import argparse
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pty
import select
import signal
import struct
import subprocess
import tempfile
import termios
import time


ROOT = Path(__file__).resolve().parents[2]
CSI = b"\x1b["
PROFILES = {
    "kitty": {"unicode": 0, "kitty": True},
    "unicode-off": {"unicode": 2, "kitty": True},
    "unicode-on": {"unicode": 1, "kitty": True},
    "unicode-permanent-on": {"unicode": 3, "kitty": True},
    "unicode-permanent-off": {"unicode": 4, "kitty": True},
    "plain": {"unicode": 0, "kitty": False},
    "silent": {"unicode": None, "kitty": False},
}
cleaning_up = False
requested_exit = 0


def run_profile(bun, library, output, name, profile, typed_combining, split_input):
    global cleaning_up
    root = output / name
    root.mkdir()
    with tempfile.TemporaryDirectory(prefix="aerotui-protocol-") as temporary:
        env = {"TERM": "xterm-256color", "LANG": "C.UTF-8", "PATH": os.defpath,
               "AEROTUI_HOME": temporary, "TMPDIR": temporary, "OPENTUI_GRAPHICS": "0"}
        if "HOME" in os.environ:
            env["HOME"] = os.environ["HOME"]
        master, slave = pty.openpty()
        original = termios.tcgetattr(slave)
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
        process = None
        transcript = bytearray()
        sent = []
        answered = set()
        cleanup = {}
        started = time.monotonic()
        restored = False

        def send(data, label):
            os.write(master, data)
            sent.append({"label": label, "output_offset": len(transcript), "hex": data.hex(),
                         "elapsed_ms": round((time.monotonic() - started) * 1000, 2)})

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
                raise RuntimeError("Protocol output exceeded 2 MiB")
            if name == "silent":
                return
            # Follow query order, including queries split across reads. Primary
            # DA is the protocol's documented fence after the keyboard query.
            queries = [(CSI + b"?2027$p", "unicode", CSI + f"?2027;{profile['unicode']}$y".encode()),
                       (CSI + b"?2004$p", "paste", CSI + b"?2004;2$y"),
                       (CSI + b"?u", "kitty", CSI + b"?0u" if profile["kitty"] else b""),
                       (CSI + b"c", "primary-da", CSI + b"?1;2c")]
            for query, label, reply in sorted(queries, key=lambda item: transcript.find(item[0])):
                if label not in answered and query in transcript:
                    answered.add(label)
                    if reply:
                        send(reply, label)

        def settle(seconds):
            until = time.monotonic() + seconds
            while time.monotonic() < until:
                read_output()

        try:
            process = subprocess.Popen(
                [str(bun), "run", str(ROOT / "scripts/ci/fixtures/opentui-protocol.ts"), str(library), str(root / "input.json")],
                cwd=ROOT, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
            until = time.monotonic() + 10
            while b"PROTOCOL_READY" not in transcript:
                read_output()
                if process.poll() is not None or time.monotonic() >= until:
                    raise RuntimeError(f"Input did not become ready (exit={process.poll()})")
            (root / "ready.json").write_text(json.dumps({"pid": process.pid, "profile": name}) + "\n")
            settle(0.15)
            if name == "unicode-off":
                send(CSI + b"?2027;1$y", "repeat-unicode-after-enable")
            if typed_combining:
                # Both packet layouts produce separate keyboard events. #413
                # must preserve the same bytes and editing behavior in each.
                if split_input:
                    for character in "é界e\u0301":
                        send(character.encode(), "typed-codepoint")
                        settle(0.075)
                else:
                    send("é界e\u0301".encode(), "typed-combining")
            elif name == "silent":
                send("é界Z".encode(), "unicode-input")
            else:
                # A confirmed bracketed paste inserts the whole grapheme. This
                # checks #412 preservation separately from #413 split typing.
                send(CSI + b"200~" + "é界e\u0301".encode() + CSI + b"201~", "unicode-paste")
            settle(0.15)
            send(CSI + b"127u" if profile["kitty"] else b"\x7f", "delete-combining-grapheme")
            settle(0.1)
            send(CSI + b"D", "left-over-wide-character")
            settle(0.1)
            send(b"X", "insert-before-wide-character")
            settle(0.1)
            send(CSI + b"101;5u" if profile["kitty"] else b"\x05", "ctrl-e")
            settle(0.1)
            send(b"!", "insert-at-end")
            settle(0.1)
            send(CSI + b"99;5u" if profile["kitty"] else b"\x03", "ctrl-c")
            until = time.monotonic() + 5
            while process.poll() is None and time.monotonic() < until:
                read_output()
            settle(0.05)
            if process.poll() != 0:
                raise RuntimeError(f"Probe did not quit cleanly: {process.poll()}")
            restored = termios.tcgetattr(slave) == original
            if not restored:
                raise RuntimeError("Original termios state was not restored")
            result = json.loads((root / "input.json").read_text())
            if result["value"] != "éX界!":
                raise RuntimeError(f"Unicode editing mismatch: {result['value']!r}")
            if not all({"name": key, "ctrl": True} in result["keys"] for key in ("e", "c")):
                raise RuntimeError("Modifier keys were not preserved")
            controls = {"unicode-enable": (CSI + b"?2027h", int(name == "unicode-off")),
                        "unicode-reset": (CSI + b"?2027l", int(name == "unicode-off")),
                        "kitty-push": (CSI + b">5u", int(profile["kitty"])),
                        "kitty-pop": (CSI + b"<u", int(profile["kitty"])),
                        "legacy-enable": (CSI + b">4;1m", int(name == "plain")),
                        "legacy-reset": (CSI + b">4;0m", int(name == "plain"))}
            counts = {label: transcript.count(control) for label, (control, _) in controls.items()}
            for label, (_, expected) in controls.items():
                if counts[label] != expected:
                    raise RuntimeError(f"{label}: expected {expected}, got {counts[label]}")
            if name == "plain":
                fence = next(event["output_offset"] for event in sent if event["label"] == "primary-da")
                if transcript.find(CSI + b">4;1m") < fence:
                    raise RuntimeError("Legacy keyboard mode was enabled before the DA fence")
            return {"profile": name, "status": "passed", "controls": counts,
                    "typed_combining": typed_combining,
                    "split_input": split_input,
                    "input": result["value"], "termios_restored": restored}
        finally:
            cleaning_up = True
            if process is not None:
                # Only signal the process group created for this exact probe.
                for signum, grace in ((signal.SIGTERM, 1), (signal.SIGKILL, 1)):
                    try:
                        os.killpg(process.pid, signum)
                    except ProcessLookupError:
                        break
                    until = time.monotonic() + grace
                    while time.monotonic() < until:
                        process.poll()
                        try:
                            os.killpg(process.pid, 0)
                        except ProcessLookupError:
                            break
                        time.sleep(0.025)
                process.wait(timeout=2)
                try:
                    os.killpg(process.pid, 0)
                    gone = False
                except ProcessLookupError:
                    gone = True
                restored = termios.tcgetattr(slave) == original
                cleanup = {"pid": process.pid, "exit_code": process.returncode, "process_group_gone": gone,
                           "termios_restored": restored}
            (root / "transcript.bin").write_bytes(transcript)
            (root / "sent.json").write_text(json.dumps(sent, indent=2) + "\n")
            (root / "cleanup.json").write_text(json.dumps(cleanup, indent=2) + "\n")
            os.close(master)
            os.close(slave)
            cleaning_up = False
            if process is not None and not cleanup["process_group_gone"]:
                raise RuntimeError("Probe process group survived cleanup")
            if requested_exit:
                raise SystemExit(requested_exit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("library", type=lambda value: Path(value).resolve(strict=True))
    parser.add_argument("--bun", required=True, type=lambda value: Path(value).resolve(strict=True))
    parser.add_argument("--output", required=True, type=lambda value: Path(value).resolve())
    parser.add_argument("--profile", choices=list(PROFILES))
    parser.add_argument("--typed-combining", action="store_true", help="Exercise decomposed-character typing (#413)")
    parser.add_argument("--split-input", action="store_true", help="Send each typed Unicode codepoint in a separate write")
    args = parser.parse_args()
    if args.split_input and not args.typed_combining:
        parser.error("--split-input requires --typed-combining")
    args.output.mkdir(parents=True, exist_ok=True)
    # SystemExit unwinds run_profile's finally block on external cancellation.
    def cancel(signum, _frame):
        global requested_exit
        requested_exit = 128 + signum
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        if not cleaning_up:
            raise SystemExit(requested_exit)
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    signal.signal(signal.SIGHUP, cancel)
    results = []
    for name, profile in PROFILES.items():
        if args.profile and args.profile != name:
            continue
        results.append(run_profile(args.bun, args.library, args.output, name, profile, args.typed_combining, args.split_input))
    report = {"library_sha256": hashlib.sha256(args.library.read_bytes()).hexdigest(), "profiles": results}
    (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
