# AeroTUI

> A next-generation Terminal User Interface for aerodynamic analysis, combining XFOIL, NeuralFoil, and OpenVSP with AI-powered assistance.

```
┌─ AeroTUI ─────────────────────────────────────────────────────────────────┐
│ [1] Airfoils  [2] Analysis  [3] Design  [4] 3D/VSP  [5] AI Assistant      │
├────────────────────┬──────────────────────────────────────────────────────┤
│ 📁 Airfoil Library │                                                      │
│                    │    ┌─ CL vs Alpha ──────────────┐                    │
│ ▶ NACA Series      │    │     *                      │                    │
│   ├─ 0012          │    │    * *                     │                    │
│   ├─ 2412 ◀        │    │   *   *         CL         │                    │
│   └─ 4415          │    │  *     *        ──         │                    │
│ ▶ Custom           │    │ *       *       Alpha      │                    │
│                    │    └────────────────────────────┘                    │
│ Filter: ________   │                                                      │
├────────────────────┴──────────────────────────────────────────────────────┤
│ > analyze alpha=-5:15:0.5 Re=1e6                                    [ESC] │
└───────────────────────────────────────────────────────────────────────────┘
```

## Features

- **Hybrid 2D Analysis**: NeuralFoil (ML-based, ~0.9ms via Python bridge) + XFOIL (high-fidelity validation)
- **3D Vehicle Design**: Full OpenVSP integration via native C++ FFI
- **AI-Powered Assistance**: MCP server for LLM integration, bring your own API key
- **Lazygit-style UX**: Vim motions, fuzzy search, command palette, contextual help
- **Comprehensive Documentation**: Searchable in-app docs with governing equations
- **Dual Distribution**: Use as a library or standalone binary

## Quick Start

```bash
# Recommended: run with Bun
bunx aerotui

# Install globally with Bun
bun add -g aerotui

# Fallback (if Bun is unavailable)
npm install -g aerotui
npx aerotui

# Library install fallback
npm install aerotui
```

```typescript
import { analyzeAirfoil, generatePolar } from 'aerotui';

const result = await analyzeAirfoil({
  airfoil: 'naca2412',
  alpha: 5,
  Re: 1e6,
});

console.log(result.CL, result.CD, result.CM);
```

## Documentation

| Document | Description |
|----------|-------------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System design and component overview |
| [ROADMAP.md](./ROADMAP.md) | Development phases and timeline |
| [AGENTS.md](./AGENTS.md) | Instructions for AI agents contributing |
| [docs/api/](./docs/api/) | API documentation for all integrations |
| [docs/architecture/](./docs/architecture/) | Technical architecture details |
| [docs/reference/](./docs/reference/) | Command and keybinding reference |
| [docs/guides/](./docs/guides/) | User guides and tutorials |

## Key Technologies

- **TUI Framework**: [OpenTUI](https://github.com/sst/opentui) + SolidJS
- **2D Aerodynamics**: NeuralFoil (Python via Unix socket bridge, ~0.9ms latency) + XFOIL binary
- **3D Aerodynamics**: OpenVSP C++ API via Bun FFI
- **AI Integration**: Model Context Protocol (MCP) server
- **Runtime**: Bun (for FFI support and fast startup)

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              AeroTUI                                    │
├─────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────────────┐  │
│  │   TUI Layer     │  │  Analysis Core  │  │     Agentic Layer       │  │
│  │  (OpenTUI)      │  │                 │  │                         │  │
│  │                 │  │ ┌─────────────┐ │  │  ┌───────────────────┐  │  │
│  │ • Panels        │  │ │ NeuralFoil  │ │  │  │  MCP Server       │  │  │
│  │ • Navigation    │  │ │ (Py Bridge) │ │  │  │  • Tools          │  │  │
│  │ • Search        │  │ └─────────────┘ │  │  │  • Resources      │  │  │
│  │ • Help System   │  │ ┌─────────────┐ │  │  │  • Prompts        │  │  │
│  │ • Command Bar   │  │ │ XFOIL       │ │  │  └───────────────────┘  │  │
│  │                 │  │ │ (Fallback)  │ │  │                         │  │
│  └─────────────────┘  │ └─────────────┘ │  │  ┌───────────────────┐  │  │
│                       │ ┌─────────────┐ │  │  │  LLM Integration  │  │  │
│                       │ │ OpenVSP     │ │  │  │  • Explanations   │  │  │
│                       │ │ (FFI)       │ │  │  │  • Suggestions    │  │  │
│                       │ └─────────────┘ │  │  └───────────────────┘  │  │
│                       └─────────────────┘  └─────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

## License

MIT

## Contributing

See [AGENTS.md](./AGENTS.md) for contribution guidelines and instructions for AI agents.
