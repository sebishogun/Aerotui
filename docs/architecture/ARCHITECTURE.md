# AeroTUI Architecture

> Comprehensive system architecture documentation for the AeroTUI aerodynamic analysis platform.

## Table of Contents

1. [System Overview](#system-overview)
2. [Layer Architecture](#layer-architecture)
3. [Component Details](#component-details)
4. [Data Flow](#data-flow)
5. [Integration Patterns](#integration-patterns)
6. [Technology Decisions](#technology-decisions)

---

## System Overview

AeroTUI is designed as a **modular, layered system** with clear separation of concerns:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           USER INTERFACES                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │     TUI      │  │   Library    │  │  MCP Server  │  │    CLI       │    │
│  │  (OpenTUI)   │  │    (npm)     │  │  (Agentic)   │  │  (Commands)  │    │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘    │
├─────────────────────────────────────────────────────────────────────────────┤
│                           CORE SERVICES                                     │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │   Airfoil    │  │    Polar     │  │  Geometry    │  │  Results     │    │
│  │   Manager    │  │   Generator  │  │   Service    │  │   Cache      │    │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘    │
├─────────────────────────────────────────────────────────────────────────────┤
│                         ANALYSIS ENGINES                                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │  NeuralFoil  │  │    XFOIL     │  │   OpenVSP    │  │  Analytical  │    │
│  │ (Py Bridge)  │  │  (Binary)    │  │   (C++ FFI)  │  │   Models     │    │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘    │
├─────────────────────────────────────────────────────────────────────────────┤
│                         VISUALIZATION                                       │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │    ASCII     │  │   Terminal   │  │   Browser    │  │   Native     │    │
│  │   Renderer   │  │   Graphics   │  │   (WebGL)    │  │   (OpenGL)   │    │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘    │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Layer Architecture

### Layer 1: User Interfaces

#### TUI (Terminal User Interface)
- **Framework**: OpenTUI with SolidJS reconciler
- **Style**: Lazygit/Lazydocker inspired
- **Features**: 
  - Vim-style navigation (j/k/h/l)
  - Fuzzy search (/)
  - Command palette (g)
  - Contextual help (?)
  - Tab-based panels (1-5)

#### Library API
- **Package**: `aerotui` on npm
- **Usage**: Programmatic access to all analysis functions
- **Exports**: ESM and CommonJS

#### MCP Server
- **Protocol**: Model Context Protocol
- **Purpose**: AI agent integration
- **Features**: Tools, Resources, Prompts

#### CLI
- **Commands**: Direct command-line access
- **Integration**: Shell scripts, CI/CD pipelines

### Layer 2: Core Services

#### Airfoil Manager
```typescript
interface AirfoilManager {
  // Load airfoils from various sources
  loadFromDAT(path: string): Promise<Airfoil>;
  loadFromNACA(designation: string): Airfoil;
  loadFromUIUC(name: string): Promise<Airfoil>;
  loadFromCoordinates(coords: number[][]): Airfoil;
  
  // CST parameterization
  toKulfan(airfoil: Airfoil): KulfanParameters;
  fromKulfan(params: KulfanParameters): Airfoil;
  
  // Modification
  deflectFlap(airfoil: Airfoil, hingeLoc: number, angle: number): Airfoil;
  setTEGap(airfoil: Airfoil, gap: number): Airfoil;
  repanel(airfoil: Airfoil, nPoints: number): Airfoil;
}
```

#### Polar Generator
```typescript
interface PolarGenerator {
  // Single-point analysis
  analyze(airfoil: Airfoil, conditions: FlowConditions): Promise<AeroResult>;
  
  // Multi-point sweeps
  alphaSweep(airfoil: Airfoil, alphaRange: Range, Re: number): Promise<Polar>;
  ReSweep(airfoil: Airfoil, alpha: number, ReRange: Range): Promise<Polar[]>;
  
  // Batch analysis (vectorized)
  analyzeBatch(cases: AnalysisCase[]): Promise<AeroResult[]>;
}
```

#### Geometry Service (OpenVSP)
```typescript
interface GeometryService {
  // Model operations
  loadModel(path: string): Promise<VSPModel>;
  saveModel(model: VSPModel, path: string): Promise<void>;
  
  // Component creation
  createWing(params: WingParams): Component;
  createFuselage(params: FuselageParams): Component;
  createPod(params: PodParams): Component;
  
  // Analysis
  computeMassProps(model: VSPModel): MassProperties;
  runVSPAero(model: VSPModel, conditions: FlightConditions): AeroResults;
  generateMesh(model: VSPModel, settings: MeshSettings): Mesh;
}
```

#### Results Cache
```typescript
interface ResultsCache {
  // Caching for expensive operations
  get(key: string): CachedResult | null;
  set(key: string, result: AeroResult, ttl?: number): void;
  invalidate(pattern: string): void;
  
  // Persistence
  saveToDisk(): Promise<void>;
  loadFromDisk(): Promise<void>;
}
```

### Layer 3: Analysis Engines

#### NeuralFoil Engine (Primary)
- **Type**: Python bridge via Unix Domain Socket
- **Speed**: ~0.9ms per analysis (P50 latency)
- **Models**: xxsmall → xxxlarge (accuracy vs speed tradeoff)
- **Architecture**:
  ```
  ┌─────────────────┐   Unix Socket    ┌─────────────────┐
  │   AeroTUI       │◄────────────────►│  Python Server  │
  │   (Bun/TS)      │  /tmp/*.sock     │  NeuralFoil     │
  │                 │                  │                 │
  │  ~0.4ms IPC     │                  │  ~0.5ms compute │
  └─────────────────┘                  └─────────────────┘
  ```
- **Features**:
  - Vectorized batch analysis
  - Confidence estimation
  - Boundary layer data
  - Guaranteed convergence
  - Python stays "warm" - no startup penalty after first call

#### XFOIL Engine (Validation)
- **Type**: Binary wrapper (subprocess)
- **Speed**: ~73ms per analysis
- **Features**:
  - High-fidelity results
  - Inverse design
  - Full BL control
  - Used for validation

#### OpenVSP Engine (3D)
- **Type**: C++ FFI via Bun native bindings
- **Features**:
  - Parametric geometry
  - VSPAero panel/VLM
  - Mass properties
  - Mesh generation

#### Analytical Models
- **Thin Airfoil Theory**: Linear CL(α) for BEM/LLT
- **Post-Stall Model**: 360° α coverage
- **Compressibility**: Prandtl-Glauert corrections

### Layer 4: Visualization

#### ASCII Renderer
- Pure terminal output
- Unicode block characters
- Airfoil shapes, plots, tables

#### Terminal Graphics
- Kitty graphics protocol
- Sixel protocol
- iTerm2 inline images
- Auto-detection of terminal capabilities

#### Browser Rendering
- WebGL via Three.js
- Spawned browser window
- Real-time 3D model viewing
- Interactive rotation/zoom

#### Native OpenGL
- Optional native window via glfw-raub
- Direct OpenGL rendering
- Used for high-performance visualization

---

## Data Flow

### Analysis Request Flow

```
┌──────────┐    ┌──────────┐    ┌──────────┐    ┌──────────┐
│  Input   │───▶│  Parse   │───▶│  Route   │───▶│  Engine  │
│          │    │          │    │          │    │          │
│ • TUI    │    │ • Airfoil│    │ NeuralFoil    │ • Analyze│
│ • CLI    │    │ • Params │    │ XFOIL    │    │ • Cache  │
│ • API    │    │ • Options│    │ OpenVSP  │    │ • Return │
│ • MCP    │    │          │    │          │    │          │
└──────────┘    └──────────┘    └──────────┘    └──────────┘
                                     │
                                     ▼
                              ┌──────────┐
                              │  Output  │
                              │          │
                              │ • Results│
                              │ • Plots  │
                              │ • Export │
                              └──────────┘
```

### Engine Selection Logic

```typescript
function selectEngine(request: AnalysisRequest): Engine {
  // 1. User explicit preference
  if (request.engine) return request.engine;
  
  // 2. 3D analysis → OpenVSP
  if (request.is3D) return Engine.OpenVSP;
  
  // 3. Inverse design → XFOIL
  if (request.type === 'inverse') return Engine.XFOIL;
  
  // 4. High accuracy requested → XFOIL
  if (request.accuracy === 'high') return Engine.XFOIL;
  
  // 5. Batch/optimization → NeuralFoil (speed)
  if (request.cases > 10) return Engine.NeuralFoil;
  
  // 6. Default: NeuralFoil with XFOIL validation
  return Engine.NeuralFoil;
}
```

---

## Integration Patterns

### FFI Pattern (OpenVSP)

```typescript
// Bun FFI for OpenVSP C++ API
import { dlopen, FFIType, suffix } from 'bun:ffi';

const libPath = `/usr/local/lib/libvsp_api.${suffix}`;

const vsp = dlopen(libPath, {
  // Vehicle operations
  VSPRenew: { args: [], returns: FFIType.void },
  ReadVSPFile: { args: [FFIType.cstring], returns: FFIType.void },
  WriteVSPFile: { args: [FFIType.cstring, FFIType.int], returns: FFIType.void },
  
  // Geometry queries
  GetGeomTypes: { args: [], returns: FFIType.ptr },
  FindGeoms: { args: [], returns: FFIType.ptr },
  
  // Analysis
  ComputeMassProps: { args: [FFIType.int, FFIType.int], returns: FFIType.cstring },
  ExecAnalysis: { args: [FFIType.cstring], returns: FFIType.cstring },
});
```

### Binary Wrapper Pattern (XFOIL)

```typescript
import { spawn } from 'child_process';

async function runXfoil(commands: string[]): Promise<XfoilResult> {
  return new Promise((resolve, reject) => {
    const xfoil = spawn('xfoil', [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30000,
    });
    
    let stdout = '';
    xfoil.stdout.on('data', (data) => stdout += data);
    
    xfoil.on('close', (code) => {
      if (code === 0) {
        resolve(parseXfoilOutput(stdout));
      } else {
        reject(new Error(`XFOIL exited with code ${code}`));
      }
    });
    
    // Send commands
    xfoil.stdin.write(commands.join('\n'));
    xfoil.stdin.end();
  });
}
```

### MCP Server Pattern

```typescript
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({
  name: 'aerotui',
  version: '1.0.0',
});

// Register tools
server.registerTool('analyze_airfoil', {
  description: 'Analyze airfoil aerodynamics',
  inputSchema: { /* ... */ },
}, async (params) => {
  const result = await analyzeAirfoil(params);
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
});

// Start server
const transport = new StdioServerTransport();
await server.connect(transport);
```

---

## Technology Decisions

### Why Bun?
1. **Native FFI**: Required for OpenVSP C++ integration
2. **Fast Startup**: Critical for CLI experience
3. **TypeScript Native**: No build step needed
4. **JSX Support**: Works with OpenTUI/SolidJS

### Why OpenTUI?
1. **Modern Architecture**: Yoga layout engine (Flexbox)
2. **SolidJS Integration**: Reactive UI with fine-grained updates
3. **Feature Rich**: Select, Input, Scroll, Tabs built-in
4. **Same Team**: Used in OpenCode, proven at scale

### Why NeuralFoil Python Bridge (not TS port)?
1. **Speed**: ~0.9ms latency via Unix socket (71x faster than XFOIL)
2. **Reliability**: Always converges, Python stays warm
3. **Simplicity**: No need to reimplement 850+ lines of neural network code
4. **Accuracy**: Uses original NeuralFoil - guaranteed identical results
5. **Maintenance**: Auto-benefits from upstream NeuralFoil updates

### Why Keep XFOIL?
1. **Accuracy**: Ground truth for validation
2. **Inverse Design**: Not available in NeuralFoil
3. **Legacy Support**: Users expect XFOIL compatibility
4. **Edge Cases**: Unusual flow conditions

### Why OpenVSP FFI (not Python)?
1. **Performance**: Native speed for mesh operations
2. **Memory**: Direct data access, no serialization
3. **Integration**: Tighter control over lifecycle
4. **Distribution**: Easier to package as single binary

---

## File Structure

```
aerotui/
├── src/
│   ├── core/
│   │   ├── airfoil.ts         # Airfoil data structures
│   │   ├── kulfan.ts          # CST parameterization
│   │   ├── polar.ts           # Polar generation
│   │   └── cache.ts           # Results caching
│   │
│   ├── analysis/
│   │   ├── neuralfoil/
│   │   │   └── python-bridge.ts  # Unix socket client for Python NeuralFoil
│   │   ├── xfoil/
│   │   │   ├── wrapper.ts     # Binary wrapper
│   │   │   └── parser.ts      # Output parsing
│   │   ├── openvsp/
│   │   │   ├── service.ts     # Python-bridge operations (runVSPPythonScript)
│   │   │   ├── fea.ts         # FEA structures / mesh / solve
│   │   │   └── installer.ts   # Managed OpenVSP install
│   │   └── analytical/
│   │       ├── thin-airfoil.ts
│   │       └── post-stall.ts
│   │
│   ├── tui/
│   │   ├── app.tsx            # Main TUI application
│   │   ├── components/
│   │   │   ├── AirfoilBrowser.tsx
│   │   │   ├── AnalysisPanel.tsx
│   │   │   ├── ResultsView.tsx
│   │   │   ├── CommandBar.tsx
│   │   │   └── HelpOverlay.tsx
│   │   ├── hooks/
│   │   │   ├── useNavigation.ts
│   │   │   └── useSearch.ts
│   │   └── stores/
│   │       └── appStore.ts
│   │
│   ├── mcp/
│   │   ├── server.ts          # MCP server setup
│   │   ├── tools.ts           # Tool definitions
│   │   ├── resources.ts       # Resource providers
│   │   └── prompts.ts         # Prompt templates
│   │
│   ├── visualization/
│   │   ├── ascii.ts           # ASCII rendering
│   │   ├── terminal.ts        # Terminal graphics
│   │   ├── browser.ts         # Browser/WebGL
│   │   └── native.ts          # Native OpenGL
│   │
│   └── cli/
│       ├── index.ts           # CLI entry point
│       └── commands/
│
├── scripts/
│   ├── neuralfoil_server.py   # Python Unix socket server for NeuralFoil
│   ├── benchmark_bridge.ts    # TypeScript bridge benchmark
│   └── benchmark_neuralfoil.py # Pure Python benchmark
│
├── docs/
│   ├── api/
│   ├── architecture/
│   ├── guides/
│   └── reference/
│
└── packages/
    ├── aerotui/               # Main library package
    └── aerotui-mcp/           # MCP server package
```

---

## Security Considerations

### FFI Safety
- Validate all inputs before passing to C++ code
- Use TypeScript types to prevent buffer overflows
- Sandbox file operations to project directory

### XFOIL Process Isolation
- Run with timeout (30s default)
- Limit memory usage
- Sanitize file paths

### MCP Security
- No auto-execution of user code
- Require explicit tool approval
- Rate limiting on analysis calls
