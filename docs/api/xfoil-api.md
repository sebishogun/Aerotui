# XFOIL Integration API

> Complete documentation for XFOIL binary integration via subprocess wrapper.

## Table of Contents

1. [Overview](#overview)
2. [Installation](#installation)
3. [Command Reference](#command-reference)
4. [Wrapper Implementation](#wrapper-implementation)
5. [Scripting Patterns](#scripting-patterns)
6. [Output Parsing](#output-parsing)
7. [Error Handling](#error-handling)
8. [Performance Optimization](#performance-optimization)

---

## Overview

XFOIL is the gold standard for 2D airfoil analysis, developed by Mark Drela and Harold Youngren at MIT. It provides:

- **Viscous/Inviscid Analysis**: Coupled panel method with integral boundary layer
- **Inverse Design**: Modify airfoil to achieve target pressure distribution
- **Transition Prediction**: e^N envelope method
- **Polar Generation**: Multi-point analysis sweeps

### Why Use XFOIL in AeroTUI?

| Aspect | NeuralFoil | XFOIL |
|--------|------------|-------|
| Speed | ~5ms | ~73ms |
| Accuracy | ~2% vs XFOIL | Ground truth |
| Convergence | Always | Sometimes fails |
| Inverse Design | No | Yes |
| Use Case | Primary solver | Validation, edge cases |

### Integration Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      AeroTUI Process                            │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                XFOIL Wrapper (TypeScript)                 │  │
│  │                                                           │  │
│  │  ┌─────────────┐    ┌─────────────┐    ┌─────────────┐   │  │
│  │  │   Build     │───▶│   Execute   │───▶│    Parse    │   │  │
│  │  │  Commands   │    │   Process   │    │   Output    │   │  │
│  │  └─────────────┘    └─────────────┘    └─────────────┘   │  │
│  │         │                  │                  │           │  │
│  │         ▼                  ▼                  ▼           │  │
│  │  commands.txt       stdin/stdout         results         │  │
│  └──────────────────────────────────────────────────────────┘  │
│                              │                                  │
│                              ▼                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                    XFOIL Process                          │  │
│  │  • Menu-driven interface                                  │  │
│  │  • Reads commands from stdin                              │  │
│  │  • Writes output to stdout/files                          │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

---

## Installation

### Linux (Ubuntu/Debian)

```bash
sudo apt-get install xfoil
```

### macOS (Homebrew)

```bash
brew install xfoil
```

### Windows

Download from [MIT XFOIL page](https://web.mit.edu/drela/Public/web/xfoil/) or use WSL.

### Building from Source

```bash
# Download source
wget https://web.mit.edu/drela/Public/web/xfoil/xfoil6.99.tgz
tar xzf xfoil6.99.tgz
cd Xfoil

# Build (requires gfortran)
cd plotlib && make && cd ..
cd bin && make && cd ..

# Install
sudo cp bin/xfoil /usr/local/bin/
```

### Verifying Installation

```bash
# Check XFOIL is available
which xfoil
xfoil -h  # Should show help

# Test basic operation
echo -e "NACA 0012\nOPER\nALFA 5\n\nQUIT" | xfoil
```

---

## Command Reference

### Main Menu Commands

| Command | Description | Example |
|---------|-------------|---------|
| `NACA xxxx` | Generate NACA airfoil | `NACA 2412` |
| `LOAD file` | Load airfoil coordinates | `LOAD airfoil.dat` |
| `SAVE file` | Save current airfoil | `SAVE modified.dat` |
| `OPER` | Enter operating point menu | `OPER` |
| `GDES` | Enter geometry design menu | `GDES` |
| `MDES` | Enter full-inverse design | `MDES` |
| `QDES` | Enter mixed-inverse design | `QDES` |
| `QUIT` | Exit XFOIL | `QUIT` |

### OPER Menu Commands

| Command | Description | Example |
|---------|-------------|---------|
| `ALFA α` | Set angle of attack | `ALFA 5` |
| `CL cl` | Set lift coefficient | `CL 0.5` |
| `VISC Re` | Enable viscous mode | `VISC 1000000` |
| `ITER n` | Set max iterations | `ITER 100` |
| `PACC` | Toggle polar accumulation | `PACC` |
| `ASEQ a1 a2 da` | Alpha sequence | `ASEQ -5 15 0.5` |
| `CSEQ c1 c2 dc` | CL sequence | `CSEQ 0.1 1.5 0.1` |
| `CPWR file` | Write Cp to file | `CPWR cp.dat` |
| `DUMP file` | Write BL data | `DUMP bl.dat` |
| `PWRT file` | Write polar | `PWRT polar.dat` |

### VPAR Menu (Viscous Parameters)

| Command | Description | Default |
|---------|-------------|---------|
| `N n` | Set N_crit for transition | 9.0 |
| `XTR xtop xbot` | Set forced transition | 1.0 1.0 |
| `SHOW` | Display current settings | - |

### PPAR Menu (Panel Parameters)

| Command | Description | Default |
|---------|-------------|---------|
| `N n` | Number of panels | 160 |
| `P p` | Panel bunching parameter | 1.0 |
| `T t` | TE/LE density ratio | 1.0 |
| `R r` | Refined area location | 1.0 |

### Geometry Design (GDES) Commands

| Command | Description | Example |
|---------|-------------|---------|
| `TSET t/c te_gap` | Set thickness/gap | `TSET 0.12 0.002` |
| `FLAP xhinge yhinge deflect` | Deflect flap | `FLAP 0.7 0 10` |
| `HIGH` | Increase panel density | `HIGH` |
| `CADD` | Add corner points | `CADD` |
| `DERO` | De-rotate to α=0 | `DERO` |
| `NORM` | Normalize chord | `NORM` |
| `EXEC` | Execute changes | `EXEC` |

---

## Wrapper Implementation

### Direct sweep admission

`XfoilWrapper.generatePolar()` and `generateCLPolar()` reject requests above
**1,000 nominal grid points** before command construction or temporary-input
creation. Explicit alpha lists are copied and validated in full before the
first analysis; duplicates count as requested work. Uniform ranges are
snapshotted before awaits. Reynolds must be positive and finite; ranges must
be finite, nonzero-step and numerically progressing without overflow.

The existing outward alpha anchor, signed command behavior, alpha `ceil` and
CL `floor(... + 1e-9)` accounting are preserved. The work guard also checks
tiny-step native requests even though the historical `|step| ≤ 1e-12`
reporting/timeout-recovery branch treats them as one point. That branch and
six-decimal fallback rounding are not accepted as equivalent tiny-grid
sampling. The nominal-point limit does not count anchor revisits, retries or
internal viscous iterations.

This admission guard does **not** fix native cancellation or PTY descendant
cleanup. Those remain open release blockers.

Both direct sweep methods accept `XfoilRequestOptions` as their final argument:

- `XfoilWrapper.generatePolar(airfoil, range, Re, options?, onProgress?, alphas?, request?)`
- `XfoilWrapper.generateCLPolar(airfoil, range, Re, options?, request?)`

The `generateCLPolarWithXfoil(airfoil, range, Re, options?, request?)`
helper forwards the same request options to `XfoilWrapper.generateCLPolar`.

Pass `{ signal }` to reject a pre-aborted sweep before work or to discard late
results and progress after abort. An aborted active sweep waits for its
transport to settle and rejects with the original abort reason after clean
settlement. An aborted alpha sweep does not start or continue per-point
recovery. A distinct transport failure is not replaced by the abort reason.
These APIs do not stop the legacy transport.

`aerotui analyze`, `polar`, `resweep`, and `machsweep` with `--engine xfoil`,
plus `aerotui clpolar`, forward SIGINT and SIGTERM while XFOIL is running.
After the transport settles, clean cancellation reports `Interrupted
(SIGINT)` or `Interrupted (SIGTERM)` and exits 130 or 143 without writing
a result. Cancellation does not start retries, fallback, or later points.
A distinct transport error is printed instead of the interruption line.
A running legacy solver may take until its existing timeout to settle.

Batch executions use an asynchronously created private working directory. The
wrapper copies each `LOAD` input there and supplies short relative filenames for
`LOAD`, `CPWR`, `DUMP` and `SAVE`, so XFOIL's input buffer does not truncate long
user or temporary paths. Output files return to their existing parse targets
before the private directory is removed. Relative input and executable paths are
resolved before changing the child working directory; the PTY launcher quotes
the executable path. Interactive plotting and persistent sessions have separate
execution paths.

Constructing a wrapper performs no availability probe. Default batch and pool
jobs asynchronously select the executable when they run, honoring `XFOIL_PATH`
and then runtime PATH and standard installation locations. An invalid explicit
selection fails without silently choosing another installation. Use
`findScientificExecutable("xfoil")` from `src/integrations/scientific-executable.ts`
to inspect availability; the dependency report's explicit verification mode
additionally runs a private viscous point and validates its numerical output.
Persistent sessions recheck executable/environment identity before reuse and
replace the process when setup changes. `stop()` also cancels a pending start
and waits for owned process cleanup; a cancelled `start()` rejects.

### Core Wrapper Class

```typescript
// src/analysis/xfoil/wrapper.ts
import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { findScientificExecutable } from '../../integrations/scientific-executable';

export interface XfoilConfig {
  binary?: string;          // Path to xfoil binary
  timeout?: number;         // Timeout in ms (default: 30000)
  maxIterations?: number;   // Max viscous iterations (default: 100)
}

export interface FlowConditions {
  alpha?: number;           // Angle of attack [deg]
  cl?: number;              // Target lift coefficient
  Re: number;               // Reynolds number
  Mach?: number;            // Mach number (default: 0)
  Ncrit?: number;           // Transition N-factor (default: 9)
  xtrTop?: number;          // Forced transition top (default: 1.0)
  xtrBot?: number;          // Forced transition bottom (default: 1.0)
}

export interface XfoilResult {
  alpha: number;
  CL: number;
  CD: number;
  CDp: number;              // Pressure drag
  CM: number;
  Top_Xtr: number;          // Top transition x/c
  Bot_Xtr: number;          // Bottom transition x/c
  converged: boolean;
}

export interface PolarResult {
  points: XfoilResult[];
  airfoil: string;
  Re: number;
  Mach: number;
  Ncrit: number;
}

export class XfoilWrapper extends EventEmitter {
  private config: Required<XfoilConfig>;
  private defaultExecutable: boolean;
  private process: ChildProcess | null = null;
  
  constructor(config: XfoilConfig = {}) {
    super();
    this.defaultExecutable = !config.binary;
    this.config = {
      binary: config.binary || 'xfoil',
      timeout: config.timeout || 30000,
      maxIterations: config.maxIterations || 100,
    };
  }
  
  async analyze(
    airfoil: string | number[][],
    conditions: FlowConditions
  ): Promise<XfoilResult> {
    const commands = this.buildAnalysisCommands(airfoil, conditions);
    const output = await this.execute(commands);
    return this.parseAnalysisOutput(output);
  }
  
  async generatePolar(
    airfoil: string | number[][],
    alphaRange: { start: number; end: number; step: number },
    Re: number,
    options: Partial<FlowConditions> = {}
  ): Promise<PolarResult> {
    const commands = this.buildPolarCommands(airfoil, alphaRange, Re, options);
    const output = await this.execute(commands);
    return this.parsePolarOutput(output, Re, options);
  }
  
  private buildAnalysisCommands(
    airfoil: string | number[][],
    conditions: FlowConditions
  ): string[] {
    const cmds: string[] = [];
    
    // Load airfoil
    if (typeof airfoil === 'string') {
      if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
        cmds.push(airfoil.toUpperCase());
      } else {
        cmds.push(`LOAD ${airfoil}`);
      }
    } else {
      // Write coordinates to temp file
      const tempFile = `/tmp/xfoil_airfoil_${Date.now()}.dat`;
      this.writeCoordinates(airfoil, tempFile);
      cmds.push(`LOAD ${tempFile}`);
    }
    
    // Panel settings
    cmds.push('PANE');
    
    // Enter OPER mode
    cmds.push('OPER');
    
    // Set viscous parameters
    cmds.push(`VISC ${conditions.Re}`);
    if (conditions.Mach) cmds.push(`MACH ${conditions.Mach}`);
    cmds.push(`ITER ${this.config.maxIterations}`);
    
    // Set transition
    if (conditions.Ncrit !== undefined || 
        conditions.xtrTop !== undefined || 
        conditions.xtrBot !== undefined) {
      cmds.push('VPAR');
      if (conditions.Ncrit !== undefined) cmds.push(`N ${conditions.Ncrit}`);
      if (conditions.xtrTop !== undefined || conditions.xtrBot !== undefined) {
        const top = conditions.xtrTop ?? 1.0;
        const bot = conditions.xtrBot ?? 1.0;
        cmds.push(`XTR ${top} ${bot}`);
      }
      cmds.push(''); // Exit VPAR
    }
    
    // Run analysis
    if (conditions.alpha !== undefined) {
      cmds.push(`ALFA ${conditions.alpha}`);
    } else if (conditions.cl !== undefined) {
      cmds.push(`CL ${conditions.cl}`);
    }
    
    // Exit
    cmds.push('');
    cmds.push('QUIT');
    
    return cmds;
  }
  
  private buildPolarCommands(
    airfoil: string | number[][],
    alphaRange: { start: number; end: number; step: number },
    Re: number,
    options: Partial<FlowConditions>
  ): string[] {
    const cmds: string[] = [];
    
    // Load airfoil (same as analyze)
    if (typeof airfoil === 'string') {
      if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
        cmds.push(airfoil.toUpperCase());
      } else {
        cmds.push(`LOAD ${airfoil}`);
      }
    } else {
      const tempFile = `/tmp/xfoil_airfoil_${Date.now()}.dat`;
      this.writeCoordinates(airfoil, tempFile);
      cmds.push(`LOAD ${tempFile}`);
    }
    
    cmds.push('PANE');
    cmds.push('OPER');
    cmds.push(`VISC ${Re}`);
    if (options.Mach) cmds.push(`MACH ${options.Mach}`);
    cmds.push(`ITER ${this.config.maxIterations}`);
    
    // Viscous parameters
    if (options.Ncrit !== undefined) {
      cmds.push('VPAR');
      cmds.push(`N ${options.Ncrit}`);
      cmds.push('');
    }
    
    // Enable polar accumulation
    cmds.push('PACC');
    cmds.push(''); // No save file
    cmds.push(''); // No dump file
    
    // Run alpha sequence
    cmds.push(`ASEQ ${alphaRange.start} ${alphaRange.end} ${alphaRange.step}`);
    
    // Disable polar accumulation and dump
    cmds.push('PACC');
    cmds.push('PLIS'); // Print polar to stdout
    
    cmds.push('');
    cmds.push('QUIT');
    
    return cmds;
  }
  
  private async execute(commands: string[]): Promise<string> {
    const selected = this.defaultExecutable ? await findScientificExecutable('xfoil') : undefined;
    if (selected && selected.state !== 'found') throw new Error(selected.reason);
    const binary = selected?.path ?? this.config.binary;
    return new Promise((resolve, reject) => {
      const proc = spawn(binary, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      
      let stdout = '';
      let stderr = '';
      
      proc.stdout.on('data', (data) => {
        stdout += data.toString();
      });
      
      proc.stderr.on('data', (data) => {
        stderr += data.toString();
      });
      
      // Timeout handler
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error(`XFOIL timed out after ${this.config.timeout}ms`));
      }, this.config.timeout);
      
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 || stdout.includes('QUIT')) {
          resolve(stdout);
        } else {
          reject(new Error(`XFOIL exited with code ${code}: ${stderr}`));
        }
      });
      
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      
      // Send commands
      proc.stdin.write(commands.join('\n'));
      proc.stdin.end();
    });
  }
  
  private parseAnalysisOutput(output: string): XfoilResult {
    // Look for result line like:
    // alpha =   5.000    CL =  0.8234
    // CD =  0.01234    CDp =  0.00234    CM = -0.0567
    // Xtr =  0.234     Xtr =  0.567
    
    const alphaMatch = output.match(/alpha\s*=\s*([-\d.]+)/i);
    const clMatch = output.match(/CL\s*=\s*([-\d.]+)/i);
    const cdMatch = output.match(/CD\s*=\s*([-\d.]+)/i);
    const cdpMatch = output.match(/CDp\s*=\s*([-\d.]+)/i);
    const cmMatch = output.match(/CM\s*=\s*([-\d.]+)/i);
    const xtrMatches = output.match(/Xtr\s*=\s*([\d.]+)/gi);
    
    const converged = !output.includes('VISCAL:  Convergence failed');
    
    return {
      alpha: alphaMatch ? parseFloat(alphaMatch[1]) : NaN,
      CL: clMatch ? parseFloat(clMatch[1]) : NaN,
      CD: cdMatch ? parseFloat(cdMatch[1]) : NaN,
      CDp: cdpMatch ? parseFloat(cdpMatch[1]) : NaN,
      CM: cmMatch ? parseFloat(cmMatch[1]) : NaN,
      Top_Xtr: xtrMatches?.[0] ? parseFloat(xtrMatches[0].split('=')[1]) : NaN,
      Bot_Xtr: xtrMatches?.[1] ? parseFloat(xtrMatches[1].split('=')[1]) : NaN,
      converged,
    };
  }
  
  private parsePolarOutput(
    output: string, 
    Re: number,
    options: Partial<FlowConditions>
  ): PolarResult {
    // Parse PLIS output table
    // Format:
    // -----------------------------------------------
    //  alpha     CL        CD       CDp       CM     Top_Xtr  Bot_Xtr
    // -----------------------------------------------
    //  -5.000  -0.1234   0.0123   0.0023  -0.0456   0.567    0.789
    
    const lines = output.split('\n');
    const points: XfoilResult[] = [];
    
    let inTable = false;
    for (const line of lines) {
      if (line.includes('alpha') && line.includes('CL') && line.includes('CD')) {
        inTable = true;
        continue;
      }
      if (line.includes('----')) continue;
      if (!inTable) continue;
      if (line.trim() === '') {
        inTable = false;
        continue;
      }
      
      const values = line.trim().split(/\s+/).map(parseFloat);
      if (values.length >= 7 && !isNaN(values[0])) {
        points.push({
          alpha: values[0],
          CL: values[1],
          CD: values[2],
          CDp: values[3],
          CM: values[4],
          Top_Xtr: values[5],
          Bot_Xtr: values[6],
          converged: true, // Points in table converged
        });
      }
    }
    
    return {
      points,
      airfoil: 'unknown', // Would need to track this
      Re,
      Mach: options.Mach ?? 0,
      Ncrit: options.Ncrit ?? 9,
    };
  }
  
  private writeCoordinates(coords: number[][], path: string): void {
    const lines = ['Airfoil'];
    for (const [x, y] of coords) {
      lines.push(`  ${x.toFixed(6)}  ${y.toFixed(6)}`);
    }
    Bun.write(path, lines.join('\n'));
  }
}
```

---

## Scripting Patterns

### Basic Analysis

```typescript
const xfoil = new XfoilWrapper();

const result = await xfoil.analyze('NACA 2412', {
  alpha: 5,
  Re: 1e6,
});

console.log(`CL = ${result.CL.toFixed(4)}`);
console.log(`CD = ${result.CD.toFixed(5)}`);
console.log(`L/D = ${(result.CL / result.CD).toFixed(1)}`);
```

### Polar Generation

```typescript
const polar = await xfoil.generatePolar(
  'NACA 0012',
  { start: -5, end: 15, step: 0.5 },
  1e6,
  { Ncrit: 9 }
);

for (const point of polar.points) {
  console.log(`α=${point.alpha.toFixed(1)}° CL=${point.CL.toFixed(3)} CD=${point.CD.toFixed(5)}`);
}
```

### Custom Airfoil from Coordinates

```typescript
const coordinates = [
  [1.0, 0.0],
  [0.9, 0.02],
  // ... more points
  [0.0, 0.0],
  // ... lower surface
  [1.0, 0.0],
];

const result = await xfoil.analyze(coordinates, {
  alpha: 3,
  Re: 500000,
  Ncrit: 7,
});
```

### Multi-Reynolds Sweep

```typescript
const reNumbers = [1e5, 5e5, 1e6, 3e6, 6e6];
const polars: PolarResult[] = [];

for (const Re of reNumbers) {
  const polar = await xfoil.generatePolar(
    'NACA 4412',
    { start: -2, end: 12, step: 0.5 },
    Re
  );
  polars.push(polar);
}
```

### With Forced Transition

```typescript
const result = await xfoil.analyze('NACA 0012', {
  alpha: 5,
  Re: 1e6,
  xtrTop: 0.1,  // Trip at 10% chord (top)
  xtrBot: 0.1,  // Trip at 10% chord (bottom)
});
```

---

## Output Parsing

### Polar File Format

XFOIL polar files (from `PWRT`) have this format:

```
 XFOIL         Version 6.99

 Calculated polar for: NACA 2412                                       

 1 1 Reynolds number fixed          Mach number fixed         

 xtrf =   1.000 (top)        1.000 (bottom)  
 Mach =   0.000     Re =     1.000 e 6     Ncrit =   9.000

   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr
  ------ -------- --------- --------- -------- -------- --------
  -5.000  -0.2871   0.00839   0.00371  -0.0563   0.8213   0.0161
  -4.500  -0.2348   0.00787   0.00331  -0.0600   0.8497   0.0181
  ...
```

### Parsing Implementation

```typescript
interface ParsedPolar {
  name: string;
  Re: number;
  Mach: number;
  Ncrit: number;
  xtrfTop: number;
  xtrfBot: number;
  data: {
    alpha: number[];
    CL: number[];
    CD: number[];
    CDp: number[];
    CM: number[];
    Top_Xtr: number[];
    Bot_Xtr: number[];
  };
}

function parsePolarFile(content: string): ParsedPolar {
  const lines = content.split('\n');
  
  // Extract header info
  const nameMatch = content.match(/Calculated polar for: (.+)/);
  const reMatch = content.match(/Re\s*=\s*([\d.]+)\s*e\s*(\d+)/);
  const machMatch = content.match(/Mach\s*=\s*([\d.]+)/);
  const ncritMatch = content.match(/Ncrit\s*=\s*([\d.]+)/);
  const xtrfMatch = content.match(/xtrf\s*=\s*([\d.]+)\s*\(top\)\s*([\d.]+)/);
  
  const polar: ParsedPolar = {
    name: nameMatch?.[1]?.trim() ?? 'Unknown',
    Re: reMatch ? parseFloat(reMatch[1]) * Math.pow(10, parseInt(reMatch[2])) : 0,
    Mach: machMatch ? parseFloat(machMatch[1]) : 0,
    Ncrit: ncritMatch ? parseFloat(ncritMatch[1]) : 9,
    xtrfTop: xtrfMatch ? parseFloat(xtrfMatch[1]) : 1,
    xtrfBot: xtrfMatch ? parseFloat(xtrfMatch[2]) : 1,
    data: {
      alpha: [], CL: [], CD: [], CDp: [], CM: [], Top_Xtr: [], Bot_Xtr: []
    }
  };
  
  // Parse data rows
  let inData = false;
  for (const line of lines) {
    if (line.includes('------')) {
      inData = true;
      continue;
    }
    if (!inData) continue;
    
    const values = line.trim().split(/\s+/).map(parseFloat);
    if (values.length >= 7 && !isNaN(values[0])) {
      polar.data.alpha.push(values[0]);
      polar.data.CL.push(values[1]);
      polar.data.CD.push(values[2]);
      polar.data.CDp.push(values[3]);
      polar.data.CM.push(values[4]);
      polar.data.Top_Xtr.push(values[5]);
      polar.data.Bot_Xtr.push(values[6]);
    }
  }
  
  return polar;
}
```

### Cp Distribution Parsing

```typescript
interface CpDistribution {
  x: number[];
  Cp: number[];
  // Optional BL data
  theta?: number[];
  H?: number[];
}

function parseCpFile(content: string): CpDistribution {
  const lines = content.split('\n');
  const result: CpDistribution = { x: [], Cp: [] };
  
  for (const line of lines) {
    const values = line.trim().split(/\s+/).map(parseFloat);
    if (values.length >= 2 && !isNaN(values[0])) {
      result.x.push(values[0]);
      result.Cp.push(values[1]);
    }
  }
  
  return result;
}
```

---

## Error Handling

### Common XFOIL Errors

| Error | Cause | Recovery |
|-------|-------|----------|
| `Convergence failed` | Viscous iteration diverged | Reduce α step, try different init |
| `Illegal input` | Invalid command | Check command syntax |
| `PANE: node overlap` | Bad paneling | Repanel with CADD |
| Hang/timeout | Non-converging case | Kill process, use NeuralFoil |

### Robust Error Handling

```typescript
class XfoilError extends Error {
  constructor(
    message: string,
    public readonly type: 'convergence' | 'input' | 'timeout' | 'unknown',
    public readonly output?: string
  ) {
    super(message);
    this.name = 'XfoilError';
  }
}

async function safeAnalyze(
  wrapper: XfoilWrapper,
  airfoil: string,
  conditions: FlowConditions,
  retries = 2
): Promise<XfoilResult | null> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const result = await wrapper.analyze(airfoil, conditions);
      if (result.converged) return result;
      
      // Didn't converge, try with modified conditions
      if (attempt < retries) {
        console.warn(`XFOIL didn't converge, retrying with modified init`);
        // Start from nearby alpha that might converge
        conditions = { ...conditions, alpha: (conditions.alpha ?? 0) - 1 };
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('timed out')) {
        throw new XfoilError('XFOIL timed out', 'timeout');
      }
      throw err;
    }
  }
  
  return null; // Failed after retries
}
```

### Fallback to NeuralFoil

```typescript
async function hybridAnalyze(
  airfoil: Airfoil,
  conditions: FlowConditions
): Promise<AeroResult> {
  // Try NeuralFoil first (fast, reliable)
  const nfResult = await neuralfoil.analyze(airfoil, conditions);
  
  // If confidence is low, validate with XFOIL
  if (nfResult.analysis_confidence < 0.7) {
    try {
      const xfResult = await xfoil.analyze(airfoil, conditions);
      if (xfResult.converged) {
        return { ...xfResult, source: 'xfoil', validated: true };
      }
    } catch {
      // XFOIL failed, use NeuralFoil anyway
    }
  }
  
  return { ...nfResult, source: 'neuralfoil', validated: false };
}
```

---

## Performance Optimization

### Process Pooling

```typescript
class XfoilPool {
  private available: XfoilWrapper[] = [];
  private inUse: Set<XfoilWrapper> = new Set();
  private maxSize: number;
  
  constructor(maxSize = 4) {
    this.maxSize = maxSize;
  }
  
  async acquire(): Promise<XfoilWrapper> {
    // Try to get available wrapper
    const wrapper = this.available.pop();
    if (wrapper) {
      this.inUse.add(wrapper);
      return wrapper;
    }
    
    // Create new if under limit
    if (this.inUse.size < this.maxSize) {
      const newWrapper = new XfoilWrapper();
      this.inUse.add(newWrapper);
      return newWrapper;
    }
    
    // Wait for one to become available
    return new Promise((resolve) => {
      const check = setInterval(() => {
        const w = this.available.pop();
        if (w) {
          clearInterval(check);
          this.inUse.add(w);
          resolve(w);
        }
      }, 10);
    });
  }
  
  release(wrapper: XfoilWrapper): void {
    this.inUse.delete(wrapper);
    this.available.push(wrapper);
  }
}
```

### Batch Analysis

```typescript
async function batchAnalyze(
  airfoil: string,
  cases: FlowConditions[],
  concurrency = 4
): Promise<XfoilResult[]> {
  const pool = new XfoilPool(concurrency);
  
  const results = await Promise.all(
    cases.map(async (conditions) => {
      const wrapper = await pool.acquire();
      try {
        return await wrapper.analyze(airfoil, conditions);
      } finally {
        pool.release(wrapper);
      }
    })
  );
  
  return results;
}
```

---

## References

- [XFOIL Homepage (MIT)](https://web.mit.edu/drela/Public/web/xfoil/)
- [XFOIL User Guide](https://web.mit.edu/drela/Public/web/xfoil/xfoil_doc.txt)
- [Mark Drela's Course Notes](https://web.mit.edu/16.unified/www/FALL/fluids/index.html)
- [XFOIL Theory (Drela & Youngren)](https://web.mit.edu/drela/Public/papers/xfoil_sv.pdf)
