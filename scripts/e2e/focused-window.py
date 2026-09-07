#!/usr/bin/env python3
"""Drive one isolated AeroTUI window on the current Hyprland workspace.

start BINARY prints the state path. Further commands: STATE text, send TEXT,
size COLS ROWS, shot NAME, wait TEXT, close. send accepts literal text; pass
actual control characters for keys. Screenshots include only the owned window.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time


def run(args):
    return subprocess.check_output(args, text=True, timeout=10)


def active_workspace():
    return json.loads(run(["hyprctl", "activeworkspace", "-j"]))["id"]


def client(state):
    windows = json.loads(run(["hyprctl", "clients", "-j"]))
    window = next((w for w in windows if w["class"] == state["class"] and w["pid"] == state["pid"]), None)
    if window is None:
        raise RuntimeError("Owned window is not running")
    if active_workspace() != state["workspace"] or window["workspace"]["id"] != state["workspace"]:
        raise RuntimeError("Workspace changed; leave the desktop in place")
    return window


def action(state, code):
    window = client(state)
    script = "(function() for _, w in ipairs(hl.get_windows()) do if w.address == " + json.dumps(window["address"]) + " then return " + code + " end end end)()"
    run(["hyprctl", "dispatch", script])


def remote(state, *args):
    client(state)
    return run(["kitten", "@", "--to", "unix:" + state["socket"], *args])


def text(state):
    return remote(state, "get-text", "--ansi=no")


def grid_metadata(state):
    """Retain grid evidence without inherited environment or command details."""
    windows = json.loads(remote(state, "ls"))
    return json.dumps([
        {"id": window["id"], "tabs": [
            {"id": tab["id"], "windows": [
                {key: terminal[key] for key in ("id", "pid", "columns", "lines", "in_alternate_screen")}
                for terminal in tab["windows"]
            ]} for tab in window["tabs"]
        ]} for window in windows
    ], indent=2)


def resize(state, columns, rows):
    if not 40 <= columns <= 200 or not 15 <= rows <= 60:
        raise ValueError("Grid outside the focused capture bounds")
    if not client(state)["floating"]:
        action(state, 'hl.dsp.window.float({action="toggle",window=w})')
    for _ in range(12):
        terminal = json.loads(remote(state, "ls"))[0]["tabs"][0]["windows"][0]
        c, r = terminal["columns"], terminal["lines"]
        if (c, r) == (columns, rows):
            return
        window = client(state)
        dx = round((columns - c) * window["size"][0] / c)
        dy = round((rows - r) * window["size"][1] / r)
        action(state, f"hl.dsp.window.resize({{x={dx},y={dy},relative=true,window=w}})")
        time.sleep(.2)
    raise RuntimeError("Terminal grid did not settle")


def start(binary):
    executable = Path(binary).resolve(strict=True)
    workspace = active_workspace()
    root = Path(tempfile.mkdtemp(prefix="aerotui-focused-"))
    for name in ("data", "vault", "config", "output", "tmp"):
        (root / name).mkdir(mode=0o700)
    state = {"root": str(root), "socket": str(root / "kitty.sock"), "class": root.name,
             "workspace": workspace, "binary": str(executable)}
    with executable.open("rb") as file:
        state["sha256"] = hashlib.file_digest(file, "sha256").hexdigest()
    environment = {**os.environ, "AEROTUI_HOME": str(root / "data"), "AEROTUI_VAULT": str(root / "vault"),
                   "XDG_CONFIG_HOME": str(root / "config"), "AEROTUI_OUTPUT_DIR": str(root / "output"), "TMPDIR": str(root / "tmp")}
    with (root / "terminal.log").open("w") as log:
        process = subprocess.Popen(["kitty", "--class", state["class"], "--listen-on", "unix:" + state["socket"],
                                    "-o", "allow_remote_control=yes", "-o", "confirm_os_window_close=0",
                                    "-o", "font_size=10", "-o", "background_opacity=1", "-e", str(executable)],
                                   cwd=root, env=environment, stdout=log, stderr=log, start_new_session=True)
    state["pid"] = process.pid
    path = root / "state.json"
    path.write_text(json.dumps(state, indent=2) + "\n")
    print(path, flush=True)
    for _ in range(50):
        if process.poll() is not None:
            raise RuntimeError("Terminal exited; inspect terminal.log")
        windows = json.loads(run(["hyprctl", "clients", "-j"]))
        if Path(state["socket"]).exists() and any(w["class"] == state["class"] and w["pid"] == process.pid for w in windows):
            resize(state, 120, 40)
            return
        time.sleep(.2)
    raise RuntimeError("Owned window did not appear; retain state and inspect the process")


def main():
    if sys.argv[1] == "start":
        start(sys.argv[2])
        return
    state = json.loads(Path(sys.argv[1]).read_text())
    command = sys.argv[2]
    if command == "text":
        print(text(state))
    elif command == "send":
        remote(state, "send-text", "--", sys.argv[3])
        time.sleep(.16)  # Keep Escape distinct from a following Alt-key sequence.
    elif command == "size":
        resize(state, int(sys.argv[3]), int(sys.argv[4]))
    elif command == "wait":
        for _ in range(150):
            if sys.argv[3] in text(state):
                return
            time.sleep(.2)
        raise RuntimeError("Requested UI text did not appear")
    elif command == "shot":
        name = sys.argv[3]
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", name):
            raise ValueError("Use a simple capture name")
        root = Path(state["root"])
        destination = root / (name + ".png")
        if destination.exists():
            raise FileExistsError(destination)
        action(state, "hl.dsp.focus({window=w})")
        time.sleep(.3)
        window = client(state)
        geometry = f"{window['at'][0]},{window['at'][1]} {window['size'][0]}x{window['size'][1]}"
        subprocess.run(["grim", "-g", geometry, str(destination)], check=True, timeout=10)
        (root / (name + ".txt")).write_text(text(state))
        (root / (name + "-grid.json")).write_text(grid_metadata(state))
        print(destination)
    elif command == "close":
        remote(state, "close-window")
    else:
        raise ValueError("Unknown focused capture command")


if __name__ == "__main__":
    main()
