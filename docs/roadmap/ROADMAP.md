# AeroTUI Development Roadmap

> Historical development phases and milestones. For the current release scope,
> verified status, remaining work and acceptance gates, use the
> [Full Release Roadmap](RELEASE_ROADMAP.md) (updated 2026-09-06).
> Completed checkboxes below describe earlier milestones, not current release readiness.

## Overview

Development follows the order: **A → B → C**
- **A**: Core TUI + 2D Analysis (Foundation)
- **B**: OpenVSP Integration (3D Capability)
- **C**: Agentic/AI Features (Intelligence Layer)

**Total Estimated Timeline**: 12-17 weeks

---

## Phase 1: Core TUI Framework
**Duration**: 2-3 weeks
**Priority**: Critical Path

### Week 1: Project Bootstrap

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Project setup | Bun + TypeScript + OpenTUI scaffolding | 1 day | Working dev environment |
| Package structure | Monorepo setup with packages/ | 0.5 day | package.json, tsconfig |
| OpenTUI integration | SolidJS reconciler setup | 1 day | Basic rendering working |
| Build system | Bun build for binary + library | 1 day | `aerotui` executable |
| CI/CD | GitHub Actions for tests/builds | 0.5 day | Automated pipeline |

### Week 2: Core TUI Components

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Main layout | 3-panel lazygit-style layout | 2 days | `App.tsx` with panels |
| Tab system | 5 main tabs (Airfoils, Analysis, etc.) | 1 day | `TabBar` component |
| Navigation | j/k/h/l, arrow keys, focus management | 2 days | `useNavigation` hook |
| Status bar | Mode indicator, hints, command input | 1 day | `StatusBar` component |

### Week 3: Search & Help System

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Fuzzy search | Search over all items with ranking | 2 days | `useSearch` hook |
| Command palette | `g` to open, fuzzy command search | 1.5 days | `CommandPalette` component |
| Help overlay | `?` for contextual help | 1.5 days | `HelpOverlay` component |
| Autocomplete | Tab completion in command bar | 1 day | `Autocomplete` component |

### Milestone 1 Checklist
- [x] TUI renders correctly in terminal
- [x] All vim motions work (j/k/h/l/g/G)
- [x] Tab switching works (1-7 keys)
- [x] Search filters items in real-time
- [x] Help shows relevant documentation
- [x] Command palette executes commands (36 commands)
- [x] Binary distribution works (`bun build --compile`)

---

## Phase 2: 2D Analysis Engine
**Duration**: 2-3 weeks
**Priority**: Critical Path

### Week 4: NeuralFoil Integration ✅ COMPLETE

| Task | Description | Effort | Status |
|------|-------------|--------|--------|
| Python bridge design | Unix socket vs subprocess evaluation | 0.5 day | ✅ Done |
| Socket server | `neuralfoil_server.py` - Python server | 1 day | ✅ Done |
| Socket client | `python-bridge.ts` - TypeScript client | 1 day | ✅ Done |
| Subprocess fallback | Alternative stdin/stdout bridge | 0.5 day | ✅ Done |
| Benchmarking | Performance validation | 0.5 day | ✅ Done |

**Results achieved:**
- Unix Socket: **0.88ms P50** latency (71x faster than XFOIL)
- Subprocess: **1.17ms P50** latency (60x faster than XFOIL)
- Python stays "warm" - no startup penalty after first call

### Week 5: NeuralFoil Polish & XFOIL Start

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Batch analysis | Vectorized batch API for bridge | 1 day | `analyzeBatch()` |
| Error handling | Connection recovery, timeouts | 1 day | Robust client |
| Model selection | xxsmall → xxxlarge switching | 0.5 day | Runtime model switching |
| Server lifecycle | Auto-start/stop Python server | 1 day | Managed server |

### Week 6: XFOIL Integration

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Binary detection | Find XFOIL in PATH or config | 0.5 day | Auto-detection |
| Command builder | Build XFOIL command sequences | 1 day | `buildXfoilCommands()` |
| Process wrapper | Spawn, timeout, error handling | 1.5 days | `runXfoil()` |
| Output parser | Parse polars, BL data, Cp | 1.5 days | `parseXfoilOutput()` |
| Hybrid routing | Select engine based on request | 0.5 day | Engine selection logic |

### Week 7: Results & Visualization

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Airfoil browser | UIUC database with search | 1.5 days | `AirfoilBrowser` component |
| Airfoil preview | ASCII shape rendering | 1 day | `AirfoilPreview` component |
| Polar plots | ASCII CL-α, CD-α, CL-CD plots | 2 days | `PolarPlot` component |
| Results panel | Tabular results display | 1 day | `ResultsPanel` component |

### Milestone 2 Checklist
- [x] NeuralFoil Python bridge working (~0.9ms latency)
- [x] All 8 model sizes work correctly via bridge
- [x] XFOIL wrapper handles edge cases (process pool, persistent sessions)
- [x] Polar generation works for both engines
- [x] Results display correctly in TUI
- [x] Airfoil shapes render in ASCII + Kitty/Sixel graphics
- [x] Performance: NeuralFoil < 1ms/analysis (0.88ms achieved)

---

## Phase 3: Airfoil Design Tools
**Duration**: 2 weeks
**Priority**: High

### Week 8: Geometry Operations

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| NACA generator | 4-digit, 5-digit generation | 1 day | `generateNACA()` |
| Coordinate I/O | .dat file read/write | 1 day | Import/export working |
| Flap deflection | Trailing edge flap modification | 1.5 days | `deflectFlap()` |
| Repaneling | Redistribute points on airfoil | 1 day | `repanel()` |
| TE gap | Trailing edge thickness control | 0.5 day | `setTEGap()` |

### Week 9: Design Workflows

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Design panel | Interactive parameter editing | 2 days | `DesignPanel` component |
| Comparison view | Side-by-side airfoil comparison | 1 day | `ComparisonView` component |
| Export formats | JSON, CSV, DAT export | 1 day | Multi-format export |
| Optimization UI | Basic objective selection | 1 day | `OptimizationPanel` component |

### Milestone 3 Checklist
- [x] NACA generation matches XFOIL
- [x] Flap deflection works correctly
- [x] Design modifications are interactive (GDES-like sliders)
- [x] Comparison shows differences clearly
- [x] All export formats work (JSON, CSV, DAT)

---

## Phase 4: OpenVSP Integration
**Duration**: 3-4 weeks
**Priority**: High

> **Delivered differently than planned below.** OpenVSP was integrated via a **Python
> bridge** (subprocess running `import openvsp`), *not* native FFI — there is no
> `libvsp_api.so`/`ffi.ts`. 3D visualization ships **in the terminal** (kitty/sixel +
> WebGPU/CPU raster), *not* a Three.js browser viewer or a native OpenGL window. The
> week-by-week tasks below are the original estimate; see
> [../api/openvsp-api.md](../api/openvsp-api.md) and
> [../architecture/rendering.md](../architecture/rendering.md) for what actually shipped.

### Week 10: FFI Foundation

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| OpenVSP build | Build VSP shared library | 1 day | `libvsp_api.so` |
| FFI bindings | Bun FFI type definitions | 2 days | `src/integrations/openvsp/ffi.ts` |
| Memory management | Handle string/array returns | 1 day | Safe memory handling |
| Error handling | Exception bridging | 1 day | Graceful error recovery |

### Week 11: Geometry Operations

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Model I/O | Load/save .vsp3 files | 1 day | File operations |
| Component tree | List all geoms and hierarchy | 1.5 days | `GeomTree` component |
| Wing creation | Parametric wing builder | 2 days | `createWing()` |
| Fuselage creation | Parametric fuselage builder | 1.5 days | `createFuselage()` |

### Week 12: Analysis Integration

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Mass properties | Compute inertia, CG | 1 day | `computeMassProps()` |
| Mesh generation | CFD mesh export | 1.5 days | Mesh operations |
| VSPAero setup | Configure analysis | 1.5 days | Analysis configuration |
| VSPAero run | Execute and parse results | 2 days | Full VSPAero pipeline |

### Week 13: 3D Visualization

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| STL export | Export for visualization | 0.5 day | Export working |
| Browser viewer | Three.js model viewer | 2 days | Browser rendering |
| Native viewer | Optional OpenGL window | 2 days | Native rendering |
| Terminal preview | ASCII wireframe | 1 day | Terminal fallback |

### Milestone 4 Checklist
- [x] OpenVSP Python bridge stable (no crashes)
- [x] Can load/save .vsp3 files
- [x] Wing/fuselage creation works
- [x] VSPAero analysis completes
- [ ] 3D model visible in browser (not implemented)
- [x] Results parse correctly

---

## Phase 5: Agentic/AI Features
**Duration**: 2-3 weeks
**Priority**: High

### Week 14: MCP Server Foundation

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Server setup | MCP SDK integration | 1 day | Server running |
| Tool definitions | All analysis as MCP tools | 2 days | Full tool catalog |
| Resource providers | Airfoil DB, docs as resources | 1.5 days | Resources queryable |
| Transport layer | stdio + HTTP transports | 1 day | Both transports work |

### Week 15: AI Integration

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Prompt templates | Design assistance prompts | 1 day | Reusable prompts |
| API key management | Secure key storage | 1 day | Bring-your-own-key |
| LLM provider abstraction | OpenAI/Anthropic/local | 1.5 days | Provider switching |
| Chat interface | In-TUI chat panel | 2 days | `ChatPanel` component |

### Week 16: OpenCode Integration

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| OpenCode testing | Test as MCP client | 1 day | Integration verified |
| Async analysis | Agent-triggered analysis | 1.5 days | Async operations |
| Result explanation | AI explains results | 1 day | Explanation feature |
| Documentation | Integration guide | 0.5 day | User documentation |

### Milestone 5 Checklist
- [x] MCP server passes protocol tests
- [x] All tools callable from LLM (59 tools)
- [x] Resources return correct data
- [x] Chat interface works (ChatTab with Claude/OpenCode)
- [x] OpenCode can use AeroTUI
- [x] Async analysis completes correctly

---

## Phase 6: Polish & Documentation
**Duration**: 1-2 weeks
**Priority**: Medium

### Week 17: Final Polish

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Error messages | User-friendly error handling | 1 day | Better UX |
| Loading states | Spinners, progress bars | 0.5 day | Visual feedback |
| Keybinding customization | User keybind config | 1 day | Custom keybinds |
| Theme support | Light/dark themes | 0.5 day | Theme switching |
| Performance optimization | Profiling and fixes | 1 day | Faster response |

### Week 18: Documentation & Release

| Task | Description | Effort | Deliverable |
|------|-------------|--------|-------------|
| Interactive tutorials | Step-by-step workflows | 2 days | Tutorial system |
| API documentation | TSDoc for all exports | 1 day | API docs |
| User guide | Comprehensive usage guide | 1 day | User documentation |
| Release preparation | Version, changelog, npm | 1 day | v1.0.0 release |

### Milestone 6 (Final) Checklist
- [ ] All documented features work (vault has known bugs)
- [ ] No critical bugs (see QUALITY_PLAN.md)
- [x] Performance meets targets
- [x] Documentation complete
- [ ] npm package published
- [x] Binary distribution ready
- [x] MCP server documented

---

## Performance Targets

| Operation | Target | Achieved | Measurement |
|-----------|--------|----------|-------------|
| TUI startup | < 500ms | ~300ms | Time to interactive |
| NeuralFoil single | < 10ms | **0.88ms** | Single analysis (Unix socket) |
| NeuralFoil batch (1000) | < 2s | ~1s | Vectorized |
| XFOIL single | < 100ms | ~70ms | Including spawn |
| OpenVSP load | < 1s | ~0.5s | Typical model |
| VSPAero analysis | < 30s | varies | Panel method |
| Search filter | < 50ms | ~10ms | 1500+ items (SQLite FTS) |
| Help lookup | < 100ms | ~20ms | Any topic |

---

## Risk Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| OpenVSP build complexity | High | Provide pre-built binaries |
| XFOIL binary not available | Medium | Bundle statically compiled XFOIL |
| NeuralFoil accuracy issues | Medium | Extensive validation suite |
| FFI memory leaks | High | Automated memory tests |
| Terminal compatibility | Medium | Fallback to basic rendering |

---

## Dependencies Graph

```
Phase 1 (TUI) ──────────────────────────────────┐
    │                                           │
    ▼                                           │
Phase 2 (2D Analysis) ──────────────────────────┤
    │                                           │
    ├──────────────────────┐                    │
    ▼                      ▼                    │
Phase 3 (Design)     Phase 4 (OpenVSP) ─────────┤
    │                      │                    │
    └──────────┬───────────┘                    │
               ▼                                │
         Phase 5 (AI/MCP) ◀─────────────────────┘
               │
               ▼
         Phase 6 (Polish)
               │
               ▼
           Release v1.0
```

---

## Success Metrics

### User Experience
- First analysis within 2 minutes of install
- Help available for every feature
- No crashes during normal operation

### Performance
- NeuralFoil: 1000x faster than XFOIL
- TUI: 60fps smooth scrolling
- Search: Instant feedback

### Adoption
- Works on Linux, macOS, Windows
- Library usable without TUI
- MCP server usable with any LLM client
