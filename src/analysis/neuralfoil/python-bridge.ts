/**
 * NeuralFoil Python Bridge
 * 
 * Multiple methods to call Python NeuralFoil from TypeScript:
 * 1. Unix Domain Socket (fastest IPC) - ~0.5-1ms overhead
 * 2. Persistent subprocess with stdin/stdout - ~1-2ms overhead
 * 
 * Both keep Python warm so no startup penalty after first call.
 */

import { spawn, type Subprocess } from 'bun';
import { unlinkSync, existsSync } from 'fs';
import { resolve } from 'path';

const SOCKET_PATH = '/tmp/aerotui-neuralfoil.sock';
const SERVER_SCRIPT = resolve(import.meta.dir, '../../../scripts/neuralfoil_server.py');

export interface NeuralFoilInput {
  kulfan_parameters: {
    upper_weights: number[];
    lower_weights: number[];
    leading_edge_weight: number;
    TE_thickness: number;
  };
  alpha: number | number[];
  Re: number | number[];
  model_size?: string;
  n_crit?: number;
}

export interface NeuralFoilResult {
  CL: number | number[];
  CD: number | number[];
  CM: number | number[];
  Top_Xtr: number | number[];
  Bot_Xtr: number | number[];
  analysis_confidence: number | number[];
}

/**
 * Unix Domain Socket client for NeuralFoil
 * Lowest latency IPC method on Linux (~0.5-1ms overhead)
 */
export class NeuralFoilSocketClient {
  private pythonProcess: Subprocess | null = null;
  private socket: ReturnType<typeof Bun.connect> | null = null;
  private connected = false;
  private responseBuffer = '';
  private pendingResolve: ((result: NeuralFoilResult) => void) | null = null;
  private pendingReject: ((error: Error) => void) | null = null;

  async start(): Promise<void> {
    // Clean up old socket
    if (existsSync(SOCKET_PATH)) {
      try { unlinkSync(SOCKET_PATH); } catch {}
    }

    // Start Python server
    this.pythonProcess = spawn({
      cmd: ['python3', SERVER_SCRIPT, '--socket', SOCKET_PATH],
      stdout: 'pipe',
      stderr: 'inherit',
    });

    // Wait for READY signal
    const stdout = this.pythonProcess.stdout;
    if (!stdout || typeof stdout === 'number') {
      throw new Error('Failed to get stdout from Python process');
    }
    const reader = stdout.getReader();
    const decoder = new TextDecoder();
    let output = '';
    
    while (!output.includes('READY')) {
      const { value, done } = await reader.read();
      if (done) throw new Error('Python server exited before ready');
      output += decoder.decode(value);
    }
    reader.releaseLock();

    // Connect to socket
    await this.connect();
  }

  private async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = Bun.connect({
        unix: SOCKET_PATH,
        socket: {
          open: (socket) => {
            this.socket = socket as any;
            this.connected = true;
            resolve();
          },
          data: (socket, data) => {
            this.responseBuffer += new TextDecoder().decode(data);
            this.processBuffer();
          },
          error: (socket, error) => {
            if (this.pendingReject) {
              this.pendingReject(new Error(`Socket error: ${error}`));
              this.pendingReject = null;
              this.pendingResolve = null;
            }
          },
          close: () => {
            this.connected = false;
          },
        },
      }).catch(reject);
    });
  }

  private processBuffer(): void {
    const newlineIdx = this.responseBuffer.indexOf('\n');
    if (newlineIdx === -1) return;

    const line = this.responseBuffer.slice(0, newlineIdx);
    this.responseBuffer = this.responseBuffer.slice(newlineIdx + 1);

    if (this.pendingResolve) {
      try {
        const response = JSON.parse(line);
        if (response.success) {
          this.pendingResolve(response.result);
        } else {
          this.pendingReject?.(new Error(response.error));
        }
      } catch (e) {
        this.pendingReject?.(new Error(`Invalid response: ${line}`));
      }
      this.pendingResolve = null;
      this.pendingReject = null;
    }
  }

  async analyze(input: NeuralFoilInput): Promise<NeuralFoilResult> {
    if (!this.connected) await this.start();

    return new Promise((resolve, reject) => {
      this.pendingResolve = resolve;
      this.pendingReject = reject;
      
      const request = JSON.stringify(input) + '\n';
      (this.socket as any).write(request);
    });
  }

  stop(): void {
    (this.socket as any)?.end?.();
    this.pythonProcess?.kill();
    if (existsSync(SOCKET_PATH)) {
      try { unlinkSync(SOCKET_PATH); } catch {}
    }
    this.connected = false;
  }
}

// ============================================================================
// Option 2: Persistent Subprocess with stdin/stdout (Simplest - ~3-5ms overhead)
// ============================================================================

/**
 * Persistent Python subprocess for NeuralFoil
 * Simple and reliable, slightly higher latency than sockets
 */
export class NeuralFoilSubprocess {
  private process: Subprocess<'pipe', 'pipe', 'inherit'> | null = null;
  private ready = false;
  private pendingRequests: Map<number, {
    resolve: (result: NeuralFoilResult) => void;
    reject: (error: Error) => void;
  }> = new Map();
  private requestId = 0;
  private buffer = '';

  async start(): Promise<void> {
    this.process = spawn({
      cmd: ['python3', '-u', '-c', PYTHON_SUBPROCESS_SERVER],
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit',
    });

    // Read responses
    this.readResponses();

    // Wait for ready signal
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Python startup timeout')), 10000);
      const checkReady = setInterval(() => {
        if (this.ready) {
          clearInterval(checkReady);
          clearTimeout(timeout);
          resolve();
        }
      }, 10);
    });
  }

  private async readResponses(): Promise<void> {
    if (!this.process?.stdout) return;

    const reader = this.process.stdout.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      this.buffer += decoder.decode(value, { stream: true });
      
      // Process complete lines
      let newlineIdx;
      while ((newlineIdx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, newlineIdx);
        this.buffer = this.buffer.slice(newlineIdx + 1);
        
        if (line === 'READY') {
          this.ready = true;
          continue;
        }

        try {
          const response = JSON.parse(line);
          const pending = this.pendingRequests.get(response.id);
          if (pending) {
            this.pendingRequests.delete(response.id);
            if (response.error) {
              pending.reject(new Error(response.error));
            } else {
              pending.resolve(response.result);
            }
          }
        } catch (e) {
          console.error('Failed to parse response:', line);
        }
      }
    }
  }

  async analyze(input: NeuralFoilInput): Promise<NeuralFoilResult> {
    if (!this.ready) await this.start();

    const id = this.requestId++;
    const request = JSON.stringify({ id, ...input }) + '\n';

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      this.process!.stdin.write(request);
    });
  }

  async analyzeBatch(inputs: NeuralFoilInput[]): Promise<NeuralFoilResult[]> {
    // Send all at once for better throughput
    return Promise.all(inputs.map(input => this.analyze(input)));
  }

  stop(): void {
    this.process?.stdin.end();
    this.process?.kill();
    this.process = null;
    this.ready = false;
  }
}

const PYTHON_SUBPROCESS_SERVER = `
import sys
import json
import numpy as np

# Suppress warnings
import warnings
warnings.filterwarnings('ignore')

import neuralfoil as nf

def convert_result(result):
    """Convert numpy types to native Python types"""
    converted = {}
    for k, v in result.items():
        if isinstance(v, np.ndarray):
            if v.size == 1:
                converted[k] = float(v.flat[0])
            else:
                converted[k] = v.tolist()
        elif isinstance(v, (np.floating, np.integer)):
            converted[k] = float(v)
        else:
            converted[k] = v
    return converted

# Signal ready
print("READY", flush=True)

# Process requests
for line in sys.stdin:
    try:
        request = json.loads(line.strip())
        req_id = request.pop('id', 0)
        
        result = nf.get_aero_from_kulfan_parameters(**request)
        response = {'id': req_id, 'result': convert_result(result)}
        
    except Exception as e:
        response = {'id': req_id, 'error': str(e)}
    
    print(json.dumps(response), flush=True)
`;

// ============================================================================
// Option 3: Shared Memory for Large Batches (Zero-copy - best for >1000 points)
// ============================================================================

// This would use mmap/SharedArrayBuffer for zero-copy data transfer
// More complex to implement but fastest for large batch analyses

// ============================================================================
// Singleton instance for easy use
// ============================================================================

let _instance: NeuralFoilSubprocess | null = null;

export async function getNeuralFoil(): Promise<NeuralFoilSubprocess> {
  if (!_instance) {
    _instance = new NeuralFoilSubprocess();
    await _instance.start();
  }
  return _instance;
}

export async function analyzeAirfoil(input: NeuralFoilInput): Promise<NeuralFoilResult> {
  const nf = await getNeuralFoil();
  return nf.analyze(input);
}

// Cleanup on exit
process.on('exit', () => _instance?.stop());
process.on('SIGINT', () => { _instance?.stop(); process.exit(); });
process.on('SIGTERM', () => { _instance?.stop(); process.exit(); });
