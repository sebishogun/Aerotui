# AeroTUI MCP Server

> Complete documentation for the Model Context Protocol (MCP) server that enables AI agents to interact with AeroTUI.

## Table of Contents

1. [Overview](#overview)
2. [MCP Protocol Basics](#mcp-protocol-basics)
3. [Server Implementation](#server-implementation)
4. [Tool Catalog](#tool-catalog)
5. [Resource Providers](#resource-providers)
6. [Prompt Templates](#prompt-templates)
7. [OpenCode Integration](#opencode-integration)
8. [Async Analysis Patterns](#async-analysis-patterns)
9. [Security Considerations](#security-considerations)

---

## Overview

The AeroTUI MCP Server exposes aerodynamic analysis capabilities to AI agents through the Model Context Protocol. This enables:

- **Natural Language Commands**: "Analyze NACA 2412 at 5 degrees angle of attack"
- **Assisted Design**: AI suggests airfoil modifications based on requirements
- **Automated Workflows**: Complex analysis sequences triggered by simple prompts
- **Documentation Access**: AI retrieves relevant theory and equations

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      AI Assistant (Client)                      │
│  (OpenCode, Claude Desktop, Custom LLM App)                    │
└─────────────────────────────────────────────────────────────────┘
                              │
                        MCP Protocol
                      (stdio or HTTP)
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    AeroTUI MCP Server                           │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │    Tools     │  │  Resources   │  │   Prompts    │          │
│  │ • analyze    │  │ • airfoils   │  │ • explain    │          │
│  │ • polar      │  │ • docs       │  │ • suggest    │          │
│  │ • optimize   │  │ • results    │  │ • compare    │          │
│  │ • vsp_*      │  │ • equations  │  │ • design     │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
│                              │                                  │
│                              ▼                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                   AeroTUI Core                            │  │
│  │  NeuralFoil │ XFOIL │ OpenVSP │ Analytical Models        │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

---

## MCP Protocol Basics

### What is MCP?

The Model Context Protocol (MCP) is an open standard for connecting AI models to external tools and data sources. It defines:

- **Tools**: Functions the AI can call (with user approval)
- **Resources**: Data the AI can read (like files or databases)
- **Prompts**: Pre-defined templates for common tasks

### Transport Layers

| Transport | Use Case | Supported By |
|-----------|----------|--------------|
| **stdio** | Local integrations | Claude Desktop, OpenCode |
| **HTTP/SSE** | Remote/web integrations | Web apps, remote services |

### Message Format (JSON-RPC 2.0)

```json
// Request (Client → Server)
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "analyze_airfoil",
    "arguments": { "airfoil": "NACA 2412", "alpha": 5, "Re": 1000000 }
  }
}

// Response (Server → Client)
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [{ "type": "text", "text": "CL = 0.823, CD = 0.0091" }]
  }
}
```

---

## Server Implementation

### Dependencies

```bash
bun add @modelcontextprotocol/sdk zod
```

### Basic Server Setup

```typescript
// src/mcp/server.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({
  name: 'aerotui',
  version: '1.0.0',
});

// Register all tools (see Tool Catalog below)
registerAnalysisTools(server);
registerGeometryTools(server);
registerVSPTools(server);

// Start server
const transport = new StdioServerTransport();
await server.connect(transport);
```

---

## Tool Catalog

### 2D Analysis Tools

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `analyze_airfoil` | Single-point analysis | airfoil, alpha, Re, Mach, Ncrit |
| `generate_polar` | Alpha sweep | airfoil, alpha_range, Re |
| `compare_airfoils` | Multi-airfoil comparison | airfoils[], alpha, Re |
| `validate_with_xfoil` | High-fidelity check | airfoil, alpha, Re |

### Geometry Tools

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `generate_naca` | Create NACA airfoil | designation (e.g., "2412") |
| `modify_airfoil` | Apply modifications | flap_deflection, te_gap |
| `get_coordinates` | Export coordinates | airfoil, format |
| `fit_kulfan` | Fit CST parameters | coordinates |

### OpenVSP Tools

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `vsp_load_model` | Load .vsp3 file | filepath |
| `vsp_create_wing` | Parametric wing | span, chord, sweep, etc. |
| `vsp_run_vspaero` | Panel/VLM analysis | alpha, Mach, analysis_type |
| `vsp_mass_props` | Compute mass properties | (none) |
| `vsp_export` | Export geometry | format (STL, OBJ, etc.) |

### Example Tool Implementation

```typescript
server.tool(
  'analyze_airfoil',
  {
    airfoil: z.string().describe('NACA code, UIUC name, or file path'),
    alpha: z.number().describe('Angle of attack [deg]'),
    Re: z.number().describe('Reynolds number'),
    engine: z.enum(['auto', 'neuralfoil', 'xfoil', 'analytical', 'openfoam']).optional(),
  },
  async ({ airfoil, alpha, Re, engine = 'auto' }) => {
    const result = await analyzeAirfoil(airfoil, { alpha, Re }, engine);
    return {
      content: [{
        type: 'text',
        text: formatResult(result),
      }],
    };
  }
);
```

---

## Resource Providers

### Available Resources

| URI Pattern | Description | MIME Type |
|-------------|-------------|-----------|
| `airfoil://list` | All available airfoils | application/json |
| `airfoil://{name}/coordinates` | Airfoil coordinates | text/plain |
| `airfoil://{name}/polar` | Cached polar data | application/json |
| `docs://{topic}` | Documentation by topic | text/markdown |
| `equations://{name}` | Governing equations | text/latex |

### Example Resource Handler

```typescript
server.resource(
  'docs://{topic}',
  async (uri) => {
    const topic = uri.pathname.slice(1);
    const content = await getDocumentation(topic);
    return {
      contents: [{
        uri: uri.href,
        mimeType: 'text/markdown',
        text: content,
      }],
    };
  }
);
```

---

## Prompt Templates

### Available Prompts

| Prompt | Description | Arguments |
|--------|-------------|-----------|
| `explain_analysis` | Explain results in plain language | results, audience |
| `suggest_airfoil` | Recommend airfoils for application | application, Re_range, priorities |
| `optimize_design` | Guide optimization process | baseline, objective, constraints |
| `troubleshoot` | Debug analysis issues | error_message, context |

---

## OpenCode Integration

### Configuration

```json
// ~/.config/opencode/config.json
{
  "mcpServers": {
    "aerotui": {
      "command": "aerotui",
      "args": ["--mcp"]
    }
  }
}
```

### Example Conversation

```
User: Analyze NACA 2412 at 5 degrees with Re=1 million