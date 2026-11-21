"""Bounded real-terminal probe for the TUI's injected XFOIL owner."""

import fcntl
import json
import os
from pathlib import Path
import pty
import selectors
import signal
import struct
import subprocess
import sys
import termios
import time


def run(bun, root, scratch, mode="promise"):
    master, slave = pty.openpty()
    reader, writer = os.pipe()
    events = []
    event_bytes = bytearray()
    screen = bytearray()
    event_eof = False
    proc = None
    with selectors.DefaultSelector() as selector:
        try:
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
            baseline = termios.tcgetattr(slave)
            os.set_blocking(master, False)
            selector.register(master, selectors.EVENT_READ, "pty")
            selector.register(reader, selectors.EVENT_READ, "events")
            env = {
                **os.environ,
                "TERM": "xterm-256color",
                "AEROTUI_TEST_PTY_EVENTS_FD": str(writer),
            }
            if mode == "io":
                fifo = Path(scratch, "persist.fifo")
                os.mkfifo(fifo, 0o600)
                # Never open a reader, including during shutdown or reaping.
                env["AEROTUI_TEST_PERSISTENCE_FIFO"] = str(fifo)

            def attach_terminal():
                os.setsid()
                fcntl.ioctl(slave, termios.TIOCSCTTY, 0)

            proc = subprocess.Popen(
                [bun, f"--config={root}/bunfig.toml", "run", "--preload",
                 f"{root}/src/__tests__/fixtures/xfoil/tui-xfoil-prelaunch.ts",
                 f"{root}/src/index.tsx"],
                cwd=root, env=env, stdin=slave, stdout=slave, stderr=slave,
                pass_fds=(writer,), preexec_fn=attach_terminal,
            )
            os.close(writer)
            writer = None

            def read_pty():
                data = os.read(master, 65536)
                screen.extend(data)
                if len(screen) > 2 * 1024 * 1024:
                    raise RuntimeError("PTY byte bound exceeded")

            def pump_until(done, seconds, label):
                nonlocal event_eof
                deadline = time.monotonic() + seconds
                while not done():
                    left = deadline - time.monotonic()
                    if left <= 0:
                        raise RuntimeError(f"PTY fixture deadline: {label}")
                    for key, _ in selector.select(left):
                        if key.data == "pty":
                            read_pty()
                        else:
                            data = os.read(reader, 4096)
                            if not data:
                                selector.unregister(reader)
                                event_eof = True
                                continue
                            event_bytes.extend(data)
                            if len(event_bytes) > 16 * 1024 or len(events) > 32:
                                raise RuntimeError("owner event bound exceeded")
                            while b"\n" in event_bytes:
                                line, _, rest = event_bytes.partition(b"\n")
                                event_bytes[:] = rest
                                events.append(json.loads(line))

            def event(name):
                return next((entry for entry in events if entry["event"] == name), None)

            # First-run Solid transforms are not part of the shutdown clock.
            pump_until(lambda: event("persistence-pending") or event_eof, 16, "stalled persistence")
            pending = event("persistence-pending")
            if pending is None:
                raise RuntimeError("TUI exited before its fake owner entered prelaunch")
            before = Path(pending["workspace"], "job.json").read_bytes()
            raw_before_signal = termios.tcgetattr(slave) != baseline
            proc.send_signal(signal.SIGTERM)
            pump_until(lambda: event("stop") or event_eof, 2, "STOP on SIGTERM")
            if event("stop") is None:
                raise RuntimeError("TUI exited without requesting STOP")
            raw_on_stop = termios.tcgetattr(slave) != baseline
            pump_until(lambda: event_eof, 7.5, "natural TUI exit after handoff")
            code = proc.wait(timeout=1)
            while True:
                try:
                    read_pty()
                except BlockingIOError:
                    break
            stop, handoff = event("stop"), event("handoff")
            return {
                "events": events, "exit": code,
                "elapsedMs": handoff["at"] - stop["at"] if handoff else None,
                "rawBeforeSignal": raw_before_signal,
                "rawOnStop": raw_on_stop,
                "termiosRestored": termios.tcgetattr(slave) == baseline,
                "enteredAlternate": b"\x1b[?1049h" in screen,
                "leftAlternate": b"\x1b[?1049l" in screen,
                "terminalReset": b"\x1b]111\x07\x1b[0m\x1b[2J\x1b[3J\x1b[H\x1b[?25h" in screen,
                "recordPreserved": Path(pending["workspace"], "job.json").read_bytes() == before,
            }
        finally:
            if proc is not None:
                if proc.poll() is None:
                    proc.kill()
                proc.wait(timeout=2)
            Path(scratch, "tui-owner-events.json").write_text(json.dumps(events) + "\n")
            Path(scratch, "tui-pty.log").write_bytes(screen)
            for fd in (master, slave, reader, writer):
                if fd is not None:
                    os.close(fd)


if __name__ == "__main__":
    def terminate(_signum, _frame):
        raise RuntimeError("PTY probe stopped by its external deadline")

    signal.signal(signal.SIGTERM, terminate)
    print(json.dumps(run(*sys.argv[1:])))
