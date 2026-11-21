#!/usr/bin/env python3
"""
NeuralFoil Unix Domain Socket Server
Ultra-low latency IPC for AeroTUI

Usage:
  python3 neuralfoil_server.py [--socket /tmp/neuralfoil.sock]
"""

import socket
import os
import sys
import json
import argparse
import signal
import warnings

# Suppress numpy warnings
warnings.filterwarnings('ignore')
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'

import numpy as np
import neuralfoil as nf

# Socket ownership / protocol / concurrency helpers (pure stdlib, testable
# without neuralfoil).
from neuralfoil_socket_utils import (
    SocketServer,
    bound_socket_inode,
    call_model,
    default_socket_path,
    prepare_server_socket,
    sanitize,
    unlink_if_owned,
)

def convert_result(result: dict) -> dict:
    """Convert numpy types to JSON-serializable types; non-finite -> None.

    json.dumps would emit NaN/Infinity barewords (invalid strict JSON), which
    breaks the TS client's JSON.parse and loses whole vectorized requests.
    """
    converted = {}
    for k, v in result.items():
        if isinstance(v, np.ndarray):
            if v.size == 1:
                converted[k] = float(v.flat[0])
            else:
                converted[k] = v.tolist()
        elif isinstance(v, (np.floating, np.integer)):
            converted[k] = float(v)
        elif isinstance(v, (list, tuple)):
            converted[k] = [float(x) if isinstance(x, (np.floating, np.integer)) else x for x in v]
        else:
            converted[k] = v
    return {k: sanitize(v) for k, v in converted.items()}

def call_neuralfoil(request: dict):
    """Call nf.get_aero_from_kulfan_parameters with graceful Mach handling.

    Mach 0 / absent is stripped before the call (never passed, never warned).
    A nonzero Mach that the installed neuralfoil (0.3.x) rejects is retried
    without it and surfaces a single truthful degradation note.
    Returns (result, note_or_None).
    """
    return call_model(
        lambda r: nf.get_aero_from_kulfan_parameters(**r), request
    )

def handle_request(request: dict) -> dict:
    """Process a NeuralFoil analysis request"""
    try:
        # alpha/Re arrive as JSON scalars or lists; aerosandbox needs numpy or its trig
        # breaks ("can't multiply sequence by float"). Mirrors the subprocess bridge.
        if 'alpha' in request:
            request['alpha'] = np.array(request['alpha'], dtype=float)
        if isinstance(request.get('Re'), list):
            request['Re'] = np.array(request['Re'], dtype=float)
        result, mach_note = call_neuralfoil(request)
        response = {'success': True, 'result': convert_result(result)}
        if mach_note:
            response['note'] = mach_note
        return response
    except Exception as e:
        return {'success': False, 'error': str(e)}

def run_server(socket_path: str):
    """Run the Unix domain socket server"""

    # Refuse to steal a live server's socket; unlink only a stale leftover;
    # private 0o700 permissions (per-user path). Exits cleanly on refusal so a
    # second instance doesn't hijack the first's clients.
    try:
        server = prepare_server_socket(socket_path)
    except (OSError, ValueError) as e:
        print(f"NeuralFoil server error: {e}", file=sys.stderr)
        sys.exit(1)
    bound_ino = bound_socket_inode(socket_path)

    print(f"NeuralFoil server listening on {socket_path}", file=sys.stderr)
    print("READY", flush=True)  # Signal to parent process

    # Concurrent connections: one bounded thread per client, model calls
    # serialized (NeuralFoil is not thread-safe), so a long-lived client from
    # one AeroTUI instance never starves another instance's requests.
    srv = SocketServer(server, handle_request)

    def cleanup(signum=None, frame=None):
        # Remove the path ONLY if it is still OUR socket — never a successor's.
        unlink_if_owned(socket_path, bound_ino)
        srv.shutdown()  # bounded: stop accepting, close conns, join ≤2s
        sys.exit(0)

    signal.signal(signal.SIGINT, cleanup)
    signal.signal(signal.SIGTERM, cleanup)

    try:
        srv.serve_forever()
    finally:
        cleanup()

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='NeuralFoil Unix Socket Server')
    parser.add_argument('--socket', '-s', help='Socket path')
    args = parser.parse_args()

    try:
        run_server(args.socket if args.socket is not None else default_socket_path())
    except (OSError, ValueError) as e:
        print(f"NeuralFoil server error: {e}", file=sys.stderr)
        sys.exit(1)
