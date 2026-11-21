# NeuralFoil Python Bridge

> AeroTUI integrates NeuralFoil via a high-performance Python bridge, achieving ~0.9ms latency per analysis.

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Performance](#performance)
4. [TypeScript API](#typescript-api)
5. [Python Server](#python-server)
6. [Usage Examples](#usage-examples)
7. [Configuration](#configuration)
8. [Troubleshooting](#troubleshooting)

---

## Overview

Instead of porting NeuralFoil to TypeScript (850+ lines of neural network code), AeroTUI uses a **Python bridge** that achieves near-native performance:

| Approach | Latency | Complexity | Accuracy |
|----------|---------|------------|----------|
| **Unix Socket Bridge** | **0.88ms** | Low | Identical to Python |
| Subprocess Bridge | 1.17ms | Lowest | Identical to Python |
| TypeScript Port | ~5ms (est.) | High | Needs validation |
| Direct XFOIL | ~70ms | Medium | Ground truth |

### Why a Python Bridge?

1. **Speed**: Unix sockets achieve ~0.5-1ms IPC overhead
2. **Simplicity**: No need to reimplement neural network inference
3. **Accuracy**: Uses original NeuralFoil - guaranteed identical results
4. **Maintenance**: Auto-benefits from upstream NeuralFoil updates
5. **Warm Start**: Python stays loaded - no startup penalty after first call

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              AeroTUI Process                                 │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │                         TypeScript Client                              │  │
│  │  ┌─────────────────┐     ┌─────────────────┐                          │  │
│  │  │ NeuralFoilSocket│     │ NeuralFoilSub   │                          │  │
│  │  │ Client          │     │ process         │                          │  │
│  │  │ (Unix socket)   │     │ (stdin/stdout)  │                          │  │
│  │  └────────┬────────┘     └────────┬────────┘                          │  │
│  └───────────│───────────────────────│───────────────────────────────────┘  │
│              │                       │                                       │
│              │ Unix Socket           │ stdin/stdout                          │
│              │ <tmpdir>/aerotui-     │ pipes                                 │
│              │ neuralfoil-<uid>.sock │ ~1-2ms                                │
│              │ ~0.5-1ms              │                                       │
└──────────────│───────────────────────│───────────────────────────────────────┘
               │                       │
               ▼                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                           Python Process                                      │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │                        neuralfoil_server.py                             │  │
│  │                                                                         │  │
│  │   ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐   │  │
│  │   │  JSON Parser    │───▶│  NeuralFoil     │───▶│  JSON Response  │   │  │
│  │   │                 │    │  get_aero_from  │    │                 │   │  │
│  │   │  ~0.05ms        │    │  _kulfan_params │    │  ~0.05ms        │   │  │
│  │   │                 │    │  ~0.5ms         │    │                 │   │  │
│  │   └─────────────────┘    └─────────────────┘    └─────────────────┘   │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Communication Protocol

- **Format**: Newline-delimited JSON (NDJSON)
- **Request**: JSON object with Kulfan parameters and flow conditions
- **Response**: JSON object with aerodynamic coefficients

```json
// Request
{
  "kulfan_parameters": {
    "upper_weights": [0.2, 0.3, 0.2, 0.15, 0.12, 0.1, 0.08, 0.06],
    "lower_weights": [-0.2, -0.1, -0.05, -0.02, 0.0, 0.01, 0.02, 0.03],
    "leading_edge_weight": 0.0,
    "TE_thickness": 0.0
  },
  "alpha": 5.0,
  "Re": 1000000,
  "model_size": "large"
}

// Response
{
  "success": true,
  "result": {
    "CL": 0.5523,
    "CD": 0.00742,
    "CM": -0.0891,
    "Top_Xtr": 0.412,
    "Bot_Xtr": 0.623,
    "analysis_confidence": 0.94
  }
}
```

---

## Performance

### Benchmark Results

Tested on typical development hardware:

| Method | P50 | P95 | P99 | Throughput |
|--------|-----|-----|-----|------------|
| Unix Socket | 0.88ms | 1.12ms | 1.45ms | ~1100/sec |
| Subprocess | 1.17ms | 1.52ms | 1.89ms | ~850/sec |
| XFOIL | ~70ms | ~90ms | ~120ms | ~14/sec |

### Latency Breakdown (Unix Socket)

```
Total: ~0.88ms
├── TypeScript → JSON serialization:  0.05ms
├── Unix socket send:                 0.10ms
├── Python JSON parse:                0.05ms
├── NeuralFoil inference:             0.50ms
├── Python JSON serialize:            0.05ms
├── Unix socket receive:              0.10ms
└── TypeScript JSON parse:            0.03ms
```

### Batch Performance

For batch analysis, send multiple requests in parallel:

```typescript
// Batch of 100 analyses
const inputs = alphas.map(alpha => ({ ...baseInput, alpha }));
const results = await Promise.all(inputs.map(inp => client.analyze(inp)));
// Total time: ~50ms (0.5ms per analysis effective)
```

---

## TypeScript API

> These are **internal source modules** — AeroTUI is not published to npm, so import
> them from source (e.g. `src/analysis/neuralfoil/python-bridge`), not from a package.
> The exports below (`NeuralFoilSocketClient`, `NeuralFoilSubprocess`,
> `analyzeAirfoil`, `getNeuralFoil`) live in `src/analysis/neuralfoil/python-bridge.ts`.

### Classes

#### `NeuralFoilSocketClient`

Optional client using Unix Domain Sockets. The application's default bridge is
`NeuralFoilSubprocess` (stdin/stdout).

Concurrent `start()` calls share one startup attempt. Its 20-second deadline is
cleared on success or failure, so a completed command can exit promptly and a
ready server is not killed by an old startup timer. Failed startup cleans up the
owned Python process. `stop()` cancels pending startup and requests; a late
connection from that attempt cannot replace a subsequent connection. A live
server already listening at the requested socket path is reused without taking
ownership of its process.

```typescript
import { NeuralFoilSocketClient } from '../analysis/neuralfoil/python-bridge';

const client = new NeuralFoilSocketClient();
await client.start();  // Spawns Python server

const result = await client.analyze({
  kulfan_parameters: {
    upper_weights: [0.2, 0.3, 0.2, 0.15, 0.12, 0.1, 0.08, 0.06],
    lower_weights: [-0.2, -0.1, -0.05, -0.02, 0.0, 0.01, 0.02, 0.03],
    leading_edge_weight: 0.0,
    TE_thickness: 0.0,
  },
  alpha: 5,
  Re: 1e6,
  model_size: 'large',
});

console.log(result.CL, result.CD);  // 0.5523, 0.00742

client.stop();  // Cleanup
```

#### `NeuralFoilSubprocess`

Fallback client using stdin/stdout pipes (simpler, slightly slower).

```typescript
import { NeuralFoilSubprocess } from '../analysis/neuralfoil/python-bridge';

const client = new NeuralFoilSubprocess();
await client.start();

const result = await client.analyze(input);
const batch = await client.analyzeBatch(inputs);

client.stop();
```

### Convenience Functions

```typescript
import { analyzeAirfoil, getNeuralFoil } from '../analysis/neuralfoil/python-bridge';

// Single analysis (auto-starts server)
const result = await analyzeAirfoil({
  kulfan_parameters: { /* ... */ },
  alpha: 5,
  Re: 1e6,
});

// Get singleton instance for multiple analyses
const nf = await getNeuralFoil();
const r1 = await nf.analyze(input1);
const r2 = await nf.analyze(input2);
```

### Types

```typescript
interface NeuralFoilInput {
  kulfan_parameters: {
    upper_weights: number[];    // 8 Bernstein weights for upper surface
    lower_weights: number[];    // 8 Bernstein weights for lower surface
    leading_edge_weight: number;
    TE_thickness: number;
  };
  alpha: number | number[];     // Angle of attack [degrees]
  Re: number | number[];        // Reynolds number
  model_size?: string;          // 'xxsmall' | 'xsmall' | ... | 'xxxlarge'
  n_crit?: number;              // Transition criterion (default: 9)
}

interface NeuralFoilResult {
  CL: number | number[];              // Lift coefficient
  CD: number | number[];              // Drag coefficient
  CM: number | number[];              // Moment coefficient (about c/4)
  Top_Xtr: number | number[];         // Upper surface transition location
  Bot_Xtr: number | number[];         // Lower surface transition location
  analysis_confidence: number | number[]; // 0-1 confidence score
}
```

---

## Python Server

### Socket Server (`neuralfoil_server.py`)

Located at `scripts/neuralfoil_server.py`:

```bash
# Start manually (for debugging)
python3 scripts/neuralfoil_server.py --socket /tmp/custom.sock

# Server outputs READY when initialized
# Handles multiple sequential connections
# Graceful shutdown on SIGINT/SIGTERM
```

### Embedded Subprocess Server

For the subprocess bridge, Python code is embedded in `python-bridge.ts`:

```python
import sys
import json
import neuralfoil as nf

print("READY", flush=True)

for line in sys.stdin:
    request = json.loads(line)
    result = nf.get_aero_from_kulfan_parameters(**request)
    print(json.dumps({'id': request['id'], 'result': result}), flush=True)
```

---

## Usage Examples

### Basic Analysis

```typescript
import { analyzeAirfoil } from '../analysis/neuralfoil/python-bridge';

// NACA 2412-like airfoil
const result = await analyzeAirfoil({
  kulfan_parameters: {
    upper_weights: [0.172, 0.261, 0.227, 0.195, 0.171, 0.154, 0.141, 0.130],
    lower_weights: [-0.172, -0.081, -0.038, -0.016, -0.002, 0.008, 0.016, 0.022],
    leading_edge_weight: 0.0,
    TE_thickness: 0.0,
  },
  alpha: 5,
  Re: 1e6,
});

console.log(`CL = ${result.CL.toFixed(4)}`);  // CL = 0.7823
console.log(`CD = ${result.CD.toFixed(5)}`);  // CD = 0.00891
console.log(`L/D = ${(result.CL / result.CD).toFixed(1)}`);  // L/D = 87.8
```

### Alpha Sweep

```typescript
const client = await getNeuralFoil();

const alphas = Array.from({ length: 21 }, (_, i) => -5 + i);
const results = await Promise.all(
  alphas.map(alpha => client.analyze({
    kulfan_parameters: airfoil.kulfan,
    alpha,
    Re: 1e6,
  }))
);

// Find max L/D
const ldRatios = results.map(r => r.CL / r.CD);
const maxIdx = ldRatios.indexOf(Math.max(...ldRatios));
console.log(`Max L/D = ${ldRatios[maxIdx].toFixed(1)} at α = ${alphas[maxIdx]}°`);
```

### Reynolds Number Sweep

```typescript
const reynoldsNumbers = [1e5, 2e5, 5e5, 1e6, 2e6, 5e6];

for (const Re of reynoldsNumbers) {
  const result = await client.analyze({
    kulfan_parameters: airfoil.kulfan,
    alpha: 5,
    Re,
  });
  
  console.log(`Re = ${Re.toExponential(0)}: CD = ${result.CD.toFixed(5)}`);
}
```

### Model Size Selection

```typescript
// Faster but less accurate
const quick = await client.analyze({ ...input, model_size: 'small' });

// Best accuracy/speed tradeoff (default)
const balanced = await client.analyze({ ...input, model_size: 'large' });

// Highest accuracy
const precise = await client.analyze({ ...input, model_size: 'xxxlarge' });
```

---

## Configuration

The bridge is **auto-managed**: the first analysis spawns a warm Python server
(using the managed venv from `aerotui neuralfoil install`, falling back to a
system Python that has neuralfoil), and later calls reuse it — a live server is
never duplicated. Ordinary analysis uses the **subprocess** bridge by default.
The optional Unix-socket server keeps a fitting **per-user, uid-suffixed** path
in the system temp dir: `aerotui-neuralfoil-<uid>.sock`. If this exceeds the
portable103-byte UTF-8 pathname limit on POSIX, both implementations use
`/tmp/aerotui-sockets-<uid>/<namespace>.sock`. The namespace is the first32
hex characters of SHA-256 of the canonical original temp directory. The
fallback directory must be a real, current-UID-owned directory with exactly
mode0700; unsafe existing objects are refused, not chmodded or deleted.

Explicit socket paths are never relocated: oversized or NUL-containing paths
fail early. Default derivation is lazy, so an unused unsafe socket fallback
cannot break ordinary subprocess imports/startup. Stale socket files are
handled automatically: the server probes the path before binding and only unlinks
a leftover file no live server holds. There is no manual start or cleanup step.

Per-analysis `model_size` selects the accuracy/speed tradeoff (`"xxsmall"` …
`"xxxlarge"`). Options are passed on the request, not via environment variables.
When the bridge isn't running, AeroTUI falls back to the pure-TS **analytical**
engine and labels results `source: "analytical"`.

---

## Troubleshooting

### Python Not Found

```
Error: Python server exited before ready
```

**Solution**: Ensure Python 3 with NeuralFoil is installed:
```bash
pip install neuralfoil numpy
```

### Socket Permission Denied

```
Error: EACCES: permission denied, connect '/tmp/aerotui-neuralfoil-<uid>.sock'
```

**Solution**: Check the socket directory's ownership and permissions. The
fallback requires a non-symlink directory owned by your UID with mode0700.
Do not delete live sockets or change foreign objects. A trusted shorter
TMPDIR or explicit socket pathname can avoid a blocked fallback. The server
probes before binding and removes only its own bound socket during shutdown.

### High Latency

If latency exceeds 2ms:

1. Check for other processes using CPU
2. Ensure NeuralFoil is using the right model size
3. Try the subprocess client as a diagnostic

### Server Not Responding

```typescript
// Add timeout
const result = await Promise.race([
  client.analyze(input),
  new Promise((_, reject) => 
    setTimeout(() => reject(new Error('Timeout')), 5000)
  ),
]);
```

---

## References

- [NeuralFoil GitHub](https://github.com/peterdsharpe/NeuralFoil)
- [NeuralFoil Paper](https://arxiv.org/abs/2503.16323)
- [CST/Kulfan Parameterization](https://arc.aiaa.org/doi/10.2514/6.2006-7109)
- [Unix Domain Sockets](https://man7.org/linux/man-pages/man7/unix.7.html)
