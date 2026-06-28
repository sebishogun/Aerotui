# AeroTUI Development Guide for AI Agents

> Instructions and context for AI agents (Claude, GPT, etc.) contributing to AeroTUI development.

## Project Overview

**AeroTUI** is a Terminal User Interface for aerodynamic analysis combining:
- **NeuralFoil**: ML-based airfoil analysis (Python bridge)
- **XFOIL**: Traditional panel method (binary wrapper)
- **OpenVSP**: 3D vehicle geometry and analysis (C++ FFI)
- **MCP Server**: AI agent integration via Model Context Protocol

## Technology Stack

| Component | Technology |
|-----------|------------|
| Runtime | Bun |
| TUI Framework | OpenTUI + SolidJS |
| Language | TypeScript |
| 3D Integration | OpenVSP C++ via Bun FFI |
| AI Protocol | MCP (Model Context Protocol) |

## Key Documentation Files

Read these before making changes:

| File | Purpose |
|------|---------|
| `docs/architecture/ARCHITECTURE.md` | System design, layers, data flow |
| `docs/roadmap/ROADMAP.md` | Development phases, timeline |
| `CLAUDE.md` | OpenTUI framework reference |
| `docs/api/neuralfoil-api.md` | NeuralFoil Python bridge implementation |
| `docs/api/xfoil-api.md` | XFOIL binary integration |
| `docs/api/openvsp-api.md` | OpenVSP FFI bindings |
| `docs/api/mcp-server.md` | MCP server tools/resources |
| `docs/architecture/tui-design.md` | TUI components and patterns |
| `docs/architecture/rendering.md` | Visualization system |

## Directory Structure

```
aerotui/
├── src/
│   ├── core/              # Data structures (airfoil, polar, vault, geometry)
│   ├── data/              # UIUC database, SQLite layer
│   ├── analysis/          # Analysis engines
│   │   ├── neuralfoil/    # NeuralFoil Python bridge + TS engine
│   │   └── xfoil/         # XFOIL binary wrapper + process pool
│   ├── integrations/
│   │   ├── openvsp/       # OpenVSP FFI + Python bridge
│   │   ├── ai-cli/        # Claude Code / OpenCode integration
│   │   └── deps/          # Dependency installer
│   ├── tui/               # Terminal UI (OpenTUI + SolidJS)
│   │   ├── components/    # 16 reusable UI components
│   │   ├── tabs/          # 7 tab views
│   │   ├── hooks/         # Navigation, search, keyboard hooks
│   │   └── stores/        # SolidJS reactive state
│   ├── mcp/               # MCP server (31 tools, lazy router)
│   ├── visualization/     # ASCII, Kitty, Sixel renderers
│   └── cli/               # CLI entry points + shell completions
├── scripts/               # Python bridge server, benchmarks
├── docs/                  # Documentation (organized by topic)
└── tests/                 # 11 test suites
```

## Development Guidelines

### Code Style

```typescript
// Use explicit types
function analyzeAirfoil(
  airfoil: Airfoil,
  conditions: FlowConditions
): Promise<AnalysisResult> {
  // ...
}

// Prefer async/await over raw promises
async function loadModel(path: string): Promise<VSPModel> {
  const data = await Bun.file(path).text();
  return parseVSPModel(data);
}

// Use descriptive names
const maxLiftToDragRatio = CL / CD;  // Good
const x = CL / CD;                    // Bad
```

### Error Handling

```typescript
// Always wrap FFI calls
function safeVSPCall<T>(fn: () => T, operation: string): T {
  try {
    const result = fn();
    checkVSPError();  // Check OpenVSP error stack
    return result;
  } catch (error) {
    throw new AeroTUIError(`OpenVSP ${operation} failed: ${error.message}`);
  }
}

// Provide fallbacks for non-critical features
async function visualize(data: any): Promise<void> {
  try {
    await renderWithTerminalGraphics(data);
  } catch {
    // Fallback to ASCII if terminal graphics fail
    console.log(renderASCII(data));
  }
}
```

### Testing

```typescript
// Place tests in tests/ directory
// Use Bun's built-in test runner
import { describe, test, expect } from 'bun:test';

describe('NeuralFoil', () => {
  test('NACA 0012 symmetry', () => {
    const engine = new NeuralFoilEngine('large');
    const pos = engine.analyze({ kulfan: naca0012, alpha: 5, Re: 1e6 });
    const neg = engine.analyze({ kulfan: naca0012, alpha: -5, Re: 1e6 });
    
    expect(pos.CL).toBeCloseTo(-neg.CL, 3);
  });
});
```

## Common Tasks

### Adding a New MCP Tool

1. Define tool in `src/mcp/tools/`
2. Add to tool registry in `src/mcp/server.ts`
3. Document in `docs/api/mcp-server.md`

```typescript
// src/mcp/tools/myTool.ts
server.tool(
  'my_new_tool',
  {
    param1: z.string().describe('Description'),
    param2: z.number().optional(),
  },
  async ({ param1, param2 }) => {
    const result = await doSomething(param1, param2);
    return { content: [{ type: 'text', text: formatResult(result) }] };
  }
);
```

### Adding an OpenVSP Operation

OpenVSP is driven through its **Python API** via a subprocess bridge
(`runVSPPythonScript`), not Bun FFI — the bridge is what's installed and tested.
To add an operation:

1. Find the call in the OpenVSP Python API (`vsp.*`).
2. Add a TypeScript wrapper in `src/integrations/openvsp/service.ts` (or
   `fea.ts`) that builds a Python script string and runs it through the bridge.
3. Read results back by **name** (`FindLatestResultsID` / `GetDoubleResults`),
   and map the parsed dict into a typed result.
4. Document in `docs/api/openvsp-api.md`.

```typescript
export async function myOp(name: string, value: number) {
  const script = `
${readModel(modelPath)}
vsp.MyApiCall("${escapePythonString(name)}", ${Number(value)})
vsp.Update()
result["data"] = { "ok": True }
`;
  return runVSPPythonScript(script);
}
```

### Adding TUI Component

1. Create component in `src/tui/components/`
2. Follow OpenTUI/SolidJS patterns (see CLAUDE.md)
3. Use existing hooks for navigation/search
4. Document keybindings in help system

```typescript
// src/tui/components/MyComponent.tsx
import { createSignal } from 'solid-js';
import { useKeyboard } from '@opentui/solid';

export function MyComponent(props: MyComponentProps) {
  const [value, setValue] = createSignal('');
  
  useKeyboard((key) => {
    // Handle keys
  });
  
  return (
    <box border flexDirection="column">
      <text>{value()}</text>
    </box>
  );
}
```

## Physics Context

### Airfoil Aerodynamics

**Key equations to know:**

```
Lift Coefficient:     CL = L / (0.5 × ρ × V² × S)
Drag Coefficient:     CD = D / (0.5 × ρ × V² × S)
Moment Coefficient:   CM = M / (0.5 × ρ × V² × S × c)
Reynolds Number:      Re = ρ × V × c / μ
```

**Typical values:**

| Parameter | Typical Range |
|-----------|---------------|
| CL (cruise) | 0.3 - 0.6 |
| CL (max) | 1.2 - 1.8 |
| CD (good airfoil) | 0.006 - 0.012 |
| L/D (max) | 50 - 150 |
| Re (RC model) | 50k - 500k |
| Re (GA aircraft) | 1M - 10M |

### CST/Kulfan Parameterization

Airfoils are parameterized using:
- 8 upper surface weights
- 8 lower surface weights
- 1 leading edge weight
- 1 trailing edge thickness

```
y(x) = C(x) × S(x) + y_TE × x

where:
  C(x) = x^0.5 × (1-x)^1.0      (class function for airfoils)
  S(x) = Σ wᵢ × Bᵢ(x)          (Bernstein polynomial sum)
```

## Debugging Tips

### NeuralFoil Issues

```typescript
// Check confidence score - low means uncertain
if (result.analysis_confidence < 0.7) {
  console.warn('Low confidence - consider using XFOIL');
}

// Compare with XFOIL for validation
const nfResult = neuralfoil.analyze(input);
const xfResult = await xfoil.analyze(input);
console.log('Diff:', Math.abs(nfResult.CL - xfResult.CL));
```

### OpenVSP FFI Issues

```typescript
// Always check error stack after FFI calls
const errorCount = vsp.symbols.GetErrorStringTotalCount();
if (errorCount > 0) {
  for (let i = 0; i < errorCount; i++) {
    console.error('VSP Error:', vsp.symbols.PopErrorString());
  }
}

// Memory issues - ensure cleanup
try {
  // VSP operations
} finally {
  vsp.symbols.ClearVSPModel();
  vsp.symbols.DeleteAllResults();
}
```

### TUI Issues

```typescript
// Check focus state
console.log('Focused panel:', state.focusedPanel);
console.log('Active tab:', state.activeTab);

// Force re-render
setState('_forceUpdate', Date.now());
```

## Performance Targets

| Operation | Target |
|-----------|--------|
| TUI startup | < 500ms |
| NeuralFoil single | < 10ms |
| NeuralFoil batch (1000) | < 2s |
| XFOIL single | < 100ms |
| OpenVSP load | < 1s |
| Search filter | < 50ms |

## Do NOT

- Modify weights/ files directly (they're generated from Python NeuralFoil)
- Use synchronous file I/O in TUI event handlers
- Call OpenVSP FFI from multiple threads
- Commit API keys or secrets
- Use `any` type without justification
- Skip error handling on FFI calls

## Do

- Read relevant docs before implementing
- Write tests for new analysis functions
- Document new keybindings in help system
- Use TypeScript strict mode
- Handle edge cases (NaN, infinity, empty arrays)
- Provide ASCII fallbacks for visualization
