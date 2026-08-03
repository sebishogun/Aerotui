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

SOCKET_PATH = '/tmp/aerotui-neuralfoil.sock'
BUFFER_SIZE = 65536

def convert_result(result: dict) -> dict:
    """Convert numpy types to JSON-serializable types"""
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
    return converted

def handle_request(request: dict) -> dict:
    """Process a NeuralFoil analysis request"""
    try:
        # alpha/Re arrive as JSON scalars or lists; aerosandbox needs numpy or its trig
        # breaks ("can't multiply sequence by float"). Mirrors the subprocess bridge.
        if 'alpha' in request:
            request['alpha'] = np.array(request['alpha'], dtype=float)
        if isinstance(request.get('Re'), list):
            request['Re'] = np.array(request['Re'], dtype=float)
        result = nf.get_aero_from_kulfan_parameters(**request)
        return {'success': True, 'result': convert_result(result)}
    except Exception as e:
        return {'success': False, 'error': str(e)}

def run_server(socket_path: str):
    """Run the Unix domain socket server"""
    
    # Cleanup old socket
    if os.path.exists(socket_path):
        os.unlink(socket_path)
    
    # Create server socket
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(socket_path)
    server.listen(5)
    
    # Set permissions so any user can connect
    os.chmod(socket_path, 0o777)
    
    print(f"NeuralFoil server listening on {socket_path}", file=sys.stderr)
    print("READY", flush=True)  # Signal to parent process
    
    def cleanup(signum=None, frame=None):
        server.close()
        if os.path.exists(socket_path):
            os.unlink(socket_path)
        sys.exit(0)
    
    signal.signal(signal.SIGINT, cleanup)
    signal.signal(signal.SIGTERM, cleanup)
    
    try:
        while True:
            conn, _ = server.accept()
            conn.setblocking(True)
            
            try:
                buffer = b''
                while True:
                    chunk = conn.recv(BUFFER_SIZE)
                    if not chunk:
                        break
                    
                    buffer += chunk
                    
                    # Process complete JSON messages (newline-delimited)
                    while b'\n' in buffer:
                        line, buffer = buffer.split(b'\n', 1)
                        if not line.strip():
                            continue
                        
                        try:
                            request = json.loads(line.decode('utf-8'))
                            response = handle_request(request)
                            conn.sendall((json.dumps(response) + '\n').encode('utf-8'))
                        except json.JSONDecodeError as e:
                            error_response = {'success': False, 'error': f'Invalid JSON: {e}'}
                            conn.sendall((json.dumps(error_response) + '\n').encode('utf-8'))
                            
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                conn.close()
                
    finally:
        cleanup()

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='NeuralFoil Unix Socket Server')
    parser.add_argument('--socket', '-s', default=SOCKET_PATH, help='Socket path')
    args = parser.parse_args()
    
    run_server(args.socket)
