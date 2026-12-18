#!/usr/bin/env python3
"""
Self-test for scripts/neuralfoil_socket_utils.py — socket ownership / protocol
helpers for the NeuralFoil bridge server. Runs WITHOUT importing neuralfoil
(plain asserts, exit code 0/1) so the Bun suite can shell out to it
deterministically.

Covered behaviors (finding 5):
  - default_socket_path is per-user (uid-suffixed), not a world-shared path
  - is_socket_live distinguishes a live server from a stale file
  - prepare_server_socket REFUSES to steal a live server's socket
  - prepare_server_socket unlinks only a stale file and binds privately (0o700)
  - unlink_if_owned removes only the path this server bound
  - MAX_FRAME_BYTES caps an unbounded no-newline buffer
  - sanitize never emits NaN/Infinity (strict JSON)
"""

import json
import atexit
import hashlib
import os
import socket
import stat
import sys
import tempfile
import threading
import time
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import neuralfoil_socket_utils as u  # noqa: E402

FAILURES = []
TEMP_DIRECTORIES = []


def socket_fixture_directory():
    # Socket fixtures need a bounded sockaddr_un, not merely a valid filename.
    base = tempfile.gettempdir()
    if len(os.fsencode(os.path.join(base, "nft-XXXXXXXX/probe.sock"))) > 103:
        base = "/tmp"
    directory = tempfile.TemporaryDirectory(prefix="nft-", dir=base)
    TEMP_DIRECTORIES.append(directory)
    return directory.name


atexit.register(lambda: [directory.cleanup() for directory in TEMP_DIRECTORIES])


def check(name, cond):
    if cond:
        print(f"PASS {name}")
    else:
        print(f"FAIL {name}")
        FAILURES.append(name)


def test_default_socket_path():
    p = u.default_socket_path()
    candidate = os.path.join(tempfile.gettempdir(), f"aerotui-neuralfoil-{os.getuid()}.sock")
    if len(os.fsencode(candidate)) <= 103:
        check("fitting default_socket_path unchanged", p == candidate)
    else:
        digest = hashlib.sha256(os.path.realpath(tempfile.gettempdir()).encode()).hexdigest()[:32]
        check("long default_socket_path uses private namespace", p == f"/tmp/aerotui-sockets-{os.getuid()}/{digest}.sock")
    check("default_socket_path has per-user identity", str(os.getuid()) in p)
    check("default_socket_path fits byte ceiling", len(os.fsencode(p)) <= 103)
    check("default_socket_path ends .sock", p.endswith(".sock"))


def test_long_default_path():
    temporary = socket_fixture_directory()
    long = os.path.join(temporary, "µ" * 80)
    os.mkdir(long, 0o700)
    with mock.patch.object(tempfile, "tempdir", long):
        path = u.default_socket_path()
    fits = len(os.fsencode(path)) <= 103
    check("long Unicode default fits AF_UNIX byte limit", fits)
    if not fits:
        return
    info = os.lstat(os.path.dirname(path))
    check("fallback is an owned real directory", stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid())
    check("fallback directory is 0700", stat.S_IMODE(info.st_mode) == 0o700)
    server = u.prepare_server_socket(path)
    try:
        check("long default binds and listens", u.is_socket_live(path))
    finally:
        u.unlink_if_owned(path, u.bound_socket_inode(path))
        server.close()


def test_unsafe_fallback_directory():
    temporary = socket_fixture_directory()
    long = os.path.join(temporary, "x" * 100)
    os.mkdir(long, 0o700)
    directory = f"/tmp/aerotui-sockets-{os.getuid()}"
    safe = os.lstat(temporary)
    real_lstat, real_mkdir = os.lstat, os.mkdir
    for kind in ["symlink", "file", "permissions", "owner", "sticky", "setgid", "setuid"]:
        fields = list(safe)
        if kind == "symlink":
            fields[0] = stat.S_IFLNK | 0o700
        elif kind == "file":
            fields[0] = stat.S_IFREG | 0o700
        elif kind == "permissions":
            fields[0] = stat.S_IFDIR | 0o755
        elif kind in ["sticky", "setgid", "setuid"]:
            fields[0] = stat.S_IFDIR | 0o700 | {"sticky": 0o1000, "setgid": 0o2000, "setuid": 0o4000}[kind]
        else:
            fields[4] += 1
        unsafe = os.stat_result(fields)

        def inspect(path, *args, **kwargs):
            return unsafe if path == directory else real_lstat(path, *args, **kwargs)

        def mkdir(path, *args, **kwargs):
            if path == directory:
                raise FileExistsError(path)
            return real_mkdir(path, *args, **kwargs)

        with mock.patch.object(tempfile, "tempdir", long), \
                mock.patch.object(os, "lstat", side_effect=inspect), \
                mock.patch.object(os, "mkdir", side_effect=mkdir), \
                mock.patch.object(os, "chmod") as chmod, \
                mock.patch.object(os, "unlink") as unlink:
            refused = False
            try:
                u.default_socket_path()
            except OSError:
                refused = True
            check(f"unsafe fallback {kind} refused", refused)
            check(f"unsafe fallback {kind} not modified", not chmod.called and not unlink.called)


def test_explicit_path_limits():
    temporary = socket_fixture_directory()
    path = os.path.join(temporary, "µ" * 60)
    with open(path, "w") as stream:
        stream.write("preserve")
    refused = False
    try:
        u.prepare_server_socket(path)
    except (OSError, ValueError) as error:
        refused = "103" in str(error) and "bytes" in str(error)
    check("oversized explicit socket has actionable byte error", refused)
    check("oversized explicit socket rejected before stale unlink", os.path.exists(path))
    nul_refused = False
    try:
        u.prepare_server_socket(os.path.join(temporary, "a\0b"))
    except (OSError, ValueError) as error:
        nul_refused = "NUL" in str(error)
    check("explicit NUL pathname rejected", nul_refused)


def test_is_socket_live():
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "probe.sock")
    check("is_socket_live False when missing", u.is_socket_live(path) is False)

    # Stale file (regular file, nothing listening) -> not live.
    with open(path, "w") as f:
        f.write("stale")
    check("is_socket_live False on stale file", u.is_socket_live(path) is False)
    os.unlink(path)

    # Live server -> live.
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(path)
    server.listen(1)
    check("is_socket_live True on live server", u.is_socket_live(path) is True)
    server.close()
    os.unlink(path)


def test_prepare_refuses_live_steal():
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "live.sock")

    first = u.prepare_server_socket(path)
    check("prepare binds a fresh path", u.is_socket_live(path) is True)

    try:
        u.prepare_server_socket(path)
        check("prepare refuses a live socket", False)
    except OSError as e:
        check("prepare refuses a live socket", "refusing" in str(e))

    # The original server is still reachable after the refused steal.
    check("original server survives refused steal", u.is_socket_live(path) is True)

    u.unlink_if_owned(path, u.bound_socket_inode(path))
    first.close()


def test_prepare_replaces_stale_file():
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "stale.sock")
    with open(path, "w") as f:
        f.write("stale")

    server = u.prepare_server_socket(path)
    check("prepare replaces a stale file with a live socket", u.is_socket_live(path) is True)
    check("prepare chmod 0o700 (private)", oct(os.stat(path).st_mode & 0o777) == "0o700")
    server.close()
    u.unlink_if_owned(path, u.bound_socket_inode(path))


def test_unlink_if_owned():
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "owned.sock")

    server = u.prepare_server_socket(path)
    ino = u.bound_socket_inode(path)
    check("owns_socket_path True while bound", u.owns_socket_path(path, ino) is True)

    # A path that is NOT ours (another file at the same name) must not be removed.
    # Create the replacement BEFORE unlinking the old socket so the filesystem
    # cannot immediately recycle the freed inode onto the new file.
    server.close()
    other_path = os.path.join(tmp, "other.tmp")
    with open(other_path, "w") as f:
        f.write("someone else's")
    os.replace(other_path, path)
    u.unlink_if_owned(path, ino)
    check("unlink_if_owned leaves a non-owned path alone", os.path.exists(path) is True)
    os.unlink(path)

    # Our own path is removed exactly once.
    server2 = u.prepare_server_socket(path)
    ino2 = u.bound_socket_inode(path)
    u.unlink_if_owned(path, ino2)
    check("unlink_if_owned removes the owned path", os.path.exists(path) is False)
    server2.close()


def test_frame_cap():
    check("MAX_FRAME_BYTES is a sane positive cap", u.MAX_FRAME_BYTES >= 64 * 1024)


def test_sanitize():
    import math
    check("sanitize NaN -> None", u.sanitize(float("nan")) is None)
    check("sanitize +Inf -> None", u.sanitize(float("inf")) is None)
    check("sanitize -Inf -> None", u.sanitize(float("-inf")) is None)
    check("sanitize finite float preserved", u.sanitize(1.25) == 1.25)
    check("sanitize int preserved", u.sanitize(3) == 3)
    check("sanitize nested list recurses", u.sanitize([1.0, [float("nan"), 2.0]]) == [1.0, [None, 2.0]])
    check("sanitize strings untouched", u.sanitize("n/a") == "n/a")
    check("sanitize None untouched", u.sanitize(None) is None)
    # Round-trip proof: json.dumps of a sanitized value is strict JSON.
    import json
    text = json.dumps({"CL": u.sanitize(float("nan"))})
    check("sanitized output is strict JSON (no NaN bareword)", "NaN" not in text and json.loads(text)["CL"] is None)


def test_strip_incompressible_mach():
    # Mach exactly 0 (int or float) or absent: never passed, never warned.
    req0, nonzero = u.strip_incompressible_mach({"alpha": 5, "mach": 0})
    check("mach 0 stripped", "mach" not in req0 and req0["alpha"] == 5)
    check("mach 0 not flagged nonzero", nonzero is False)

    req00, nonzero = u.strip_incompressible_mach({"alpha": 5, "mach": 0.0})
    check("mach 0.0 stripped", "mach" not in req00)
    check("mach 0.0 not flagged nonzero", nonzero is False)

    reqabsent, nonzero = u.strip_incompressible_mach({"alpha": 5})
    check("absent mach untouched", reqabsent == {"alpha": 5})
    check("absent mach not flagged nonzero", nonzero is False)

    reqnz, nonzero = u.strip_incompressible_mach({"alpha": 5, "mach": 0.3})
    check("nonzero mach kept", reqnz == {"alpha": 5, "mach": 0.3})
    check("nonzero mach flagged", nonzero is True)


def test_call_model_mach_handling():
    calls = []

    def unsupported(handler_request):
        # Simulates neuralfoil 0.3.x: refuses the mach kwarg.
        calls.append(dict(handler_request))
        if "mach" in handler_request:
            raise TypeError("get_aero_from_kulfan_parameters() got an unexpected keyword argument 'mach'")
        return {"CL": 1.0}

    def supported(handler_request):
        calls.append(dict(handler_request))
        return {"CL": 2.0}

    # Nonzero mach on an unsupported model: ONE truthful degradation note.
    result, note = u.call_model(unsupported, {"alpha": 5, "mach": 0.3})
    check("unsupported nonzero mach: result returned", result == {"CL": 1.0})
    check("unsupported nonzero mach: single truthful note", note == "mach dropped: installed neuralfoil does not support compressibility")
    check("unsupported nonzero mach: retried without kwarg", calls[-1] == {"alpha": 5})

    # Mach exactly 0 on an unsupported model: NO note, kwarg never passed.
    calls.clear()
    result, note = u.call_model(unsupported, {"alpha": 5, "mach": 0})
    check("mach 0 unsupported: no note", note is None)
    check("mach 0 unsupported: kwarg never passed", calls == [{"alpha": 5}])

    # Mach absent: no note, no kwarg.
    calls.clear()
    result, note = u.call_model(unsupported, {"alpha": 5})
    check("absent mach: no note", note is None)
    check("absent mach: kwarg never passed", calls == [{"alpha": 5}])

    # Nonzero mach on a SUPPORTING model: passed through, no note.
    calls.clear()
    result, note = u.call_model(supported, {"alpha": 5, "mach": 0.3})
    check("supported nonzero mach: passed through", calls == [{"alpha": 5, "mach": 0.3}])
    check("supported nonzero mach: no note", note is None)

    # An unrelated TypeError still propagates.
    def broken(handler_request):
        raise TypeError("something else broke")

    try:
        u.call_model(broken, {"alpha": 5})
        check("unrelated TypeError propagates", False)
    except TypeError:
        check("unrelated TypeError propagates", True)


def _drain_frame(conn, buf, timeout=5.0):
    """Read until one newline-terminated frame; returns (parsed, remaining)."""
    conn.settimeout(timeout)
    try:
        while b"\n" not in buf:
            buf += conn.recv(65536)
        line, buf = buf.split(b"\n", 1)
        return json.loads(line.decode("utf-8")), buf
    except (socket.timeout, OSError):
        return {"timeout": True}, buf


def _roundtrip(conn, tag, timeout=5.0):
    conn.settimeout(timeout)
    try:
        conn.sendall((json.dumps({"tag": tag}) + "\n").encode("utf-8"))
        resp, _ = _drain_frame(conn, b"", timeout)
        return resp
    except (socket.timeout, OSError):
        # Starvation: the connection was never served (serial accept loop).
        return {"timeout": True, "tag": tag}


def test_concurrent_connections_do_not_starve():
    # A long-lived connection must not block OTHER clients: the serial accept
    # loop never accepts client B while client A holds its connection open.
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "concurrent.sock")
    server = u.prepare_server_socket(path)

    def fake_handle(request):
        time.sleep(0.05)  # emulate a model call
        return {"success": True, "echo": request["tag"]}

    srv = u.SocketServer(server, fake_handle)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()

    try:
        # Client A connects and HOLDS the connection open (no request yet).
        a = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        a.connect(path)

        # Client B connects, sends, and must get a response while A is held.
        b = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        b.connect(path)
        resp = _roundtrip(b, "B")
        check("client B round-trips while A is held open", resp.get("echo") == "B")

        # A itself still works on the SAME connection afterwards (FIFO intact).
        resp = _roundtrip(a, "A")
        check("held-open client A round-trips after B", resp.get("echo") == "A")

        # Per-connection FIFO: pipelined requests answer in order (both frames
        # may coalesce into one recv — drain line by line).
        b.sendall((json.dumps({"tag": "1"}) + "\n" + json.dumps({"tag": "2"}) + "\n").encode("utf-8"))
        first, buf = _drain_frame(b, b"")
        second, _ = _drain_frame(b, buf)
        check("per-connection FIFO order preserved", first.get("echo") == "1" and second.get("echo") == "2")

        a.close()
        b.close()
    finally:
        srv.shutdown(timeout=2.0)
        t.join(timeout=3.0)
        check("shutdown bounded: accept thread exits", not t.is_alive())


def test_concurrent_model_calls_serialized():
    # The model is not thread-safe: even with concurrent connections, at most
    # one handle_request call may be in flight at a time.
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "serialized.sock")
    server = u.prepare_server_socket(path)

    state = {"active": 0, "max_active": 0}

    def slow_handle(request):
        state["active"] += 1
        state["max_active"] = max(state["max_active"], state["active"])
        time.sleep(0.03)
        state["active"] -= 1
        return {"success": True, "echo": request["tag"]}

    srv = u.SocketServer(server, slow_handle)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()

    clients = []
    try:
        for i in range(4):
            c = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            c.connect(path)
            clients.append(c)
        for i, c in enumerate(clients):
            resp = _roundtrip(c, str(i))
            check(f"client {i} round-trips", resp.get("echo") == str(i))
        check("model calls serialized (max 1 in flight)", state["max_active"] == 1)
        for c in clients:
            c.close()
    finally:
        srv.shutdown(timeout=2.0)
        t.join(timeout=3.0)
        check("serialized shutdown bounded", not t.is_alive())


def test_frame_cap_still_enforced_per_connection():
    # The frame cap moves into the per-connection handler — still enforced.
    tmp = socket_fixture_directory()
    path = os.path.join(tmp, "cap.sock")
    server = u.prepare_server_socket(path)

    def fake_handle(request):
        return {"success": True}

    srv = u.SocketServer(server, fake_handle)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()

    try:
        c = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        c.connect(path)
        c.settimeout(5)
        c.sendall(b"x" * (u.MAX_FRAME_BYTES + 1))  # no newline
        buf = b""
        while b"\n" not in buf:
            buf += c.recv(65536)
        resp = json.loads(buf.decode("utf-8"))
        check("frame cap rejects oversized no-newline frame", resp.get("success") is False)
        c.close()
    finally:
        srv.shutdown(timeout=2.0)
        t.join(timeout=3.0)


def main():
    # Optional filter: `python3 test_neuralfoil_socket_utils.py <name>` runs
    # only the matching test (used to isolate a hanging test in CI).
    only = sys.argv[1] if len(sys.argv) > 1 else None
    for name, fn in [
        ("test_default_socket_path", test_default_socket_path),
        ("test_long_default_path", test_long_default_path),
        ("test_unsafe_fallback_directory", test_unsafe_fallback_directory),
        ("test_explicit_path_limits", test_explicit_path_limits),
        ("test_is_socket_live", test_is_socket_live),
        ("test_prepare_refuses_live_steal", test_prepare_refuses_live_steal),
        ("test_prepare_replaces_stale_file", test_prepare_replaces_stale_file),
        ("test_unlink_if_owned", test_unlink_if_owned),
        ("test_frame_cap", test_frame_cap),
        ("test_sanitize", test_sanitize),
        ("test_strip_incompressible_mach", test_strip_incompressible_mach),
        ("test_call_model_mach_handling", test_call_model_mach_handling),
        ("test_concurrent_connections_do_not_starve", test_concurrent_connections_do_not_starve),
        ("test_concurrent_model_calls_serialized", test_concurrent_model_calls_serialized),
        ("test_frame_cap_still_enforced_per_connection", test_frame_cap_still_enforced_per_connection),
    ]:
        if only is None or name == only:
            fn()
    if FAILURES:
        print(f"{len(FAILURES)} FAILURE(S): {FAILURES}", file=sys.stderr)
        sys.exit(1)
    print("ALL PASS")


if __name__ == "__main__":
    main()
