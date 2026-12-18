#!/usr/bin/env python3
"""
NeuralFoil bridge socket helpers — pure stdlib, NO neuralfoil import, so the
protocol/ownership rules are testable without the ML dependency
(scripts/test_neuralfoil_socket_utils.py, run by the Bun suite).

Ownership model (finding 5):
  - Socket paths are PER-USER (uid-suffixed), never a world-shared /tmp path.
  - A server binds over a path ONLY after proving nothing is listening: a LIVE
    server's socket is REFUSED (no stealing), a stale file (crash leftover) is
    unlinked and replaced.
  - The bound socket is chmod 0o700 — private to the owning user.
  - Cleanup removes the path only while it still refers to THIS server's bound
    socket (inode match), so a shutdown never deletes a successor's socket.
  - Request frames are capped: a client that never sends a newline cannot grow
    a per-connection buffer without bound.
"""

import json
import hashlib
import math
import os
import socket
import stat
import tempfile
import threading
import time

# Hard cap on one request frame. A client that streams data without a newline
# (or a garbage connection) must not grow the per-connection buffer unbounded.
MAX_FRAME_BYTES = 1 << 20  # 1 MiB

# Bound on concurrently served connections. One thread per connection: two
# AeroTUI instances + a benchmark stay well under this.
MAX_CONNECTIONS = 16

# Bounded shutdown: after the accept loop stops, wait at most this long for
# connection threads before letting the process exit (daemon threads die with
# it). A model call in flight counts against this bound.
SHUTDOWN_TIMEOUT = 2.0
MAX_SOCKET_PATH_BYTES = 103


def validate_socket_path(path: str) -> None:
    if "\0" in path:
        raise ValueError("NeuralFoil socket path must not contain NUL")
    if len(path.encode("utf-8")) > MAX_SOCKET_PATH_BYTES:
        raise ValueError(
            f"NeuralFoil socket path must fit {MAX_SOCKET_PATH_BYTES} UTF-8 bytes; choose a shorter --socket path"
        )


def default_socket_path() -> str:
    """Per-user socket path — mirrors the TS client's getDefaultSocketPath()."""
    uid = getattr(os, "getuid", lambda: None)()
    temporary = tempfile.gettempdir()
    candidate = os.path.join(
        temporary,
        f"aerotui-neuralfoil-{uid if uid is not None else 'user'}.sock",
    )
    if "\0" in candidate:
        validate_socket_path(candidate)
    if len(candidate.encode("utf-8")) <= MAX_SOCKET_PATH_BYTES:
        return candidate
    if uid is None or os.name != "posix":
        raise OSError("Long NeuralFoil socket paths need a POSIX UID; choose a shorter TMPDIR or explicit socket path")
    digest = hashlib.sha256(os.path.realpath(temporary).encode("utf-8")).hexdigest()[:32]
    directory = f"/tmp/aerotui-sockets-{uid}"
    try:
        os.mkdir(directory, 0o700)
    except FileExistsError:
        pass
    info = os.lstat(directory)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o700:
        raise OSError(
            f"Unsafe private NeuralFoil socket directory {directory}; require a UID-owned real directory with mode 0700"
        )
    path = os.path.join(directory, f"{digest}.sock")
    validate_socket_path(path)
    return path


def is_socket_live(path: str) -> bool:
    """True iff a server is currently accepting connections on `path`.

    Connect probe: a successful connect means a live listener; a refused /
    missing / non-socket path means stale.
    """
    if not os.path.exists(path):
        return False
    probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        probe.settimeout(0.5)
        probe.connect(path)
        return True
    except OSError:
        return False
    finally:
        probe.close()


def prepare_server_socket(path: str):
    """Bind `path` as a NEW server, refusing to steal a live server's socket.

    Raises OSError if a live server holds the path (the caller should exit and
    let the existing server serve). Unlinks a stale leftover file, binds,
    chmods 0o700 (private to the owning user) and listens.
    """
    validate_socket_path(path)
    if os.path.exists(path) and is_socket_live(path):
        raise OSError(
            f"refusing to steal live NeuralFoil socket {path} (another server is running)"
        )
    if os.path.exists(path):
        try:
            os.unlink(path)
        except OSError:
            pass
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(path)
    os.chmod(path, 0o700)
    server.listen(5)
    return server


def bound_socket_inode(path: str) -> int:
    """Inode of the socket file at `path` — the ownership token captured right
    after bind.

    NOTE: on Linux a bound AF_UNIX socket's fd inode differs from the path's
    filesystem inode, so `os.fstat(server.fileno())` cannot identify the path.
    The path's inode at bind time is the token: if a successor server rebinds
    the same path it creates a NEW file with a NEW inode, so the token no
    longer matches and the old owner will not delete the successor's socket.
    """
    return os.stat(path).st_ino


def owns_socket_path(path: str, bound_inode: int) -> bool:
    """True iff `path` still refers to the socket file we bound (socket + inode match)."""
    try:
        st = os.lstat(path)
        return stat.S_ISSOCK(st.st_mode) and st.st_ino == bound_inode
    except OSError:
        return False


def unlink_if_owned(path: str, bound_inode: int) -> None:
    """Remove `path` only if it is still the socket we bound — never a
    successor's (another instance may have rebound the same path)."""
    if owns_socket_path(path, bound_inode):
        try:
            os.unlink(path)
        except OSError:
            pass


def sanitize(value):
    """Recursively replace non-finite numbers with None (strict JSON).

    Python's json.dumps emits NaN/Infinity as barewords, which are NOT valid
    strict JSON — the TS side's JSON.parse throws, a whole vectorized polar is
    lost, and the request only fails at the 15s timeout. None round-trips as
    JSON null, letting the TS side keep the good points.
    """
    if hasattr(value, "tolist") and hasattr(value, "dtype"):  # numpy array
        value = value.tolist()
    if isinstance(value, (list, tuple)):
        return [sanitize(v) for v in value]
    if isinstance(value, (float, int)):
        f = float(value)
        return f if math.isfinite(f) else None
    return value


# ============================================================================
# Mach handling (finding: don't pass/warn about unsupported Mach for Mach 0)
# ============================================================================

def strip_incompressible_mach(request: dict):
    """Remove `mach` when it is 0 / 0.0 / absent — the incompressible default
    needs no compressibility support, so it must never be passed to the model
    and never trigger a degradation warning. Returns (request, mach_is_nonzero).
    """
    if request.get("mach") in (None, 0):
        return {k: v for k, v in request.items() if k != "mach"}, False
    return request, True


def call_model(handle_call, request: dict):
    """Call the model with graceful Mach degradation around an injected call.

    - mach 0/absent: stripped first (never passed, never warned).
    - nonzero mach: attempt with mach; if the installed model rejects the
      kwarg (TypeError naming 'mach'), retry WITHOUT it and return a single
      truthful degradation note for the caller to surface.
    - any other error propagates.
    Returns (result, note_or_None).
    """
    request, nonzero_mach = strip_incompressible_mach(request)
    try:
        return handle_call(request), None
    except TypeError as e:
        if nonzero_mach and "mach" in str(e) and "mach" in request:
            request = {k: v for k, v in request.items() if k != "mach"}
            return handle_call(request), (
                "mach dropped: installed neuralfoil does not support compressibility"
            )
        raise


# ============================================================================
# Concurrent connection serving
# ============================================================================

def serve_connection(conn, handle_request, model_lock=None,
                     max_frame_bytes=MAX_FRAME_BYTES, recv_size=65536):
    """Serve ONE connection: read newline-delimited frames, call the request
    handler in FIFO order, respond in order, cap the no-newline buffer.

    `model_lock` serializes handle_request across connections — NeuralFoil /
    aerosandbox are not thread-safe, and a single model lock keeps that true
    while other connections still get accepted and read.
    """
    conn.setblocking(True)
    buffer = b""
    try:
        while True:
            chunk = conn.recv(recv_size)
            if not chunk:
                break

            buffer += chunk

            # Process complete JSON messages (newline-delimited) first, so
            # legitimate framed traffic never trips the cap below.
            while b"\n" in buffer:
                line, buffer = buffer.split(b"\n", 1)
                if not line.strip():
                    continue

                try:
                    request = json.loads(line.decode("utf-8"))
                    if model_lock is not None:
                        with model_lock:
                            response = handle_request(request)
                    else:
                        response = handle_request(request)
                    conn.sendall((json.dumps(response) + "\n").encode("utf-8"))
                except json.JSONDecodeError as e:
                    error_response = {"success": False, "error": f"Invalid JSON: {e}"}
                    conn.sendall((json.dumps(error_response) + "\n").encode("utf-8"))

            # Cap the no-newline buffer: a garbage/slow connection must not
            # grow our per-connection memory without bound.
            if len(buffer) > max_frame_bytes:
                error_response = {
                    "success": False,
                    "error": f"Request frame exceeds {max_frame_bytes} bytes",
                }
                conn.sendall((json.dumps(error_response) + "\n").encode("utf-8"))
                break

    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        try:
            conn.close()
        except OSError:
            pass


class SocketServer:
    """Accept loop with one thread per connection.

    The accept loop never blocks on a connection's traffic: a long-lived idle
    client cannot starve other clients (the serial accept loop could serve
    exactly one connection at a time). Model calls are serialized by a single
    lock so the not-thread-safe NeuralFoil is never called concurrently, while
    every connection still gets its I/O drained.

    Shutdown is bounded: stop accepting, close all client sockets, wait at
    most `timeout` seconds for the connection threads, then give up (threads
    are daemons — the process exit reclaims them).
    """

    def __init__(self, server, handle_request,
                 max_connections=MAX_CONNECTIONS,
                 max_frame_bytes=MAX_FRAME_BYTES):
        self.server = server
        self.handle_request = handle_request
        self.max_connections = max_connections
        self.max_frame_bytes = max_frame_bytes
        self.model_lock = threading.Lock()
        self._stop = threading.Event()
        self._guard = threading.Lock()
        self._threads = []
        self._conns = []
        # A blocked accept() is NOT woken by close() from another thread on
        # Linux — poll so shutdown() (which only closes the socket) is
        # observed within this interval, keeping shutdown bounded.
        self.server.settimeout(0.5)

    def serve_forever(self):
        """Accept connections until shutdown() (or the server socket dies)."""
        while not self._stop.is_set():
            try:
                conn, _ = self.server.accept()
            except socket.timeout:
                continue  # periodic wake — re-check the stop flag
            except OSError:
                return  # server socket closed by shutdown()
            self._accept_connection(conn)

    def _accept_connection(self, conn):
        with self._guard:
            if len(self._threads) >= self.max_connections:
                # Bounded: refuse beyond the cap (the client sees EOF and
                # retries later; normal usage is far below the cap).
                try:
                    conn.close()
                except OSError:
                    pass
                return
            self._conns.append(conn)
            thread = threading.Thread(
                target=self._serve_one, args=(conn,), daemon=True
            )
            self._threads.append(thread)
        thread.start()

    def _serve_one(self, conn):
        try:
            serve_connection(
                conn, self.handle_request, self.model_lock, self.max_frame_bytes
            )
        finally:
            with self._guard:
                try:
                    self._conns.remove(conn)
                except ValueError:
                    pass
                try:
                    self._threads.remove(threading.current_thread())
                except ValueError:
                    pass

    def shutdown(self, timeout=SHUTDOWN_TIMEOUT):
        """Stop accepting, close every client socket, join threads bounded."""
        self._stop.set()
        try:
            self.server.close()
        except OSError:
            pass
        with self._guard:
            conns = list(self._conns)
        for conn in conns:
            try:
                conn.close()  # unblocks a blocked recv with b''
            except OSError:
                pass
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._guard:
                alive = [t for t in self._threads if t.is_alive()]
            if not alive:
                break
            time.sleep(0.02)
        # Bounded by construction: beyond the deadline we stop waiting. The
        # threads are daemons, so the process exit reclaims anything still in
        # a model call.
