       ╭───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────╮
          │ AeroTUI Comprehensive Quality & Feature Completion Plan                                                                           │
          │                                                                                                                                   │
          │ Executive Summary                                                                                                                 │
          │                                                                                                                                   │
          │ Codebase Size: 35,234 lines across 81 TypeScript/TSX files                                                                        │
          │ Test Coverage: 0% (zero test files) → Target: 70%+ on core                                                                        │
          │ TypeScript Status: Clean (strict mode, no compiler errors)                                                                        │
          │ Scope: ALL issues fixed, ALL features implemented, FULL integration                                                               │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Implementation Approach                                                                                                           │
          │                                                                                                                                   │
          │ Priority: Parallel execution - bugs, tests, and features simultaneously                                                           │
          │ OpenVSP: Fetch documentation, write integration guide, implement fully                                                            │
          │ Testing: 70%+ coverage on core modules (geometry, analysis, data)                                                                 │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Findings Summary                                                                                                                  │
          │                                                                                                                                   │
          │ Critical Issues (Must Fix)                                                                                                        │
          │                                                                                                                                   │
          │ | #   | Issue                                                 | Location                          | Impact                      | │
          │ |-----|-------------------------------------------------------|-----------------------------------|-----------------------------| │
          │ | C1  | Vault polar points array empty - data not saved       | core/vault.ts                     | Polars useless              | │
          │ | C2  | Vault file deletion writes empty file, doesn't delete | core/vault.ts:459-460             | Orphaned files              | │
          │ | C3  | Settings: Alpha j/k keys inverted                     | SettingsOverlay.tsx:195-197       | Counterintuitive UX         | │
          │ | C4  | Settings: Display option cycling stuck                | SettingsOverlay.tsx:213-219       | Can't cycle through options | │
          │ | C5  | Settings: Alpha field h/l doesn't cycle               | SettingsOverlay.tsx:266, 282      | Navigation broken           | │
          │ | C6  | Zero test coverage                                    | Entire codebase                   | No safety net               | │
          │ | C7  | '?' help toggle not working                           | App.tsx:1053, HelpOverlay.tsx:137 | Can't toggle help with '?'  | │
          │                                                                                                                                   │
          │ High Priority Issues                                                                                                              │
          │                                                                                                                                   │
          │ | #   | Issue                                      | Location                             | Impact                   |            │
          │ |-----|--------------------------------------------|--------------------------------------|--------------------------|            │
          │ | H1  | No text input for analysis parameters      | SettingsOverlay, App.tsx             | Can't enter exact values |            │
          │ | H2  | Tutorial blocking inconsistent across tabs | DesignTab, VaultTab, ChatTab, GitTab | UX inconsistency         |            │
          │ | H3  | Global search state exists but no trigger  | appStore.ts                          | Dead code in guards      |            │
          │ | H4  | Export feature not implemented             | VaultTab.tsx                         | Users can't export       |            │
          │ | H5  | CLI missing vault/design/batch commands    | src/cli/                             | No CLI parity with TUI   |            │
          │                                                                                                                                   │
          │ Medium Priority Issues                                                                                                            │
          │                                                                                                                                   │
          │ | #   | Issue                                  | Location                   | Impact              |                               │
          │ |-----|----------------------------------------|----------------------------|---------------------|                               │
          │ | M1  | XFOIL inverse design UI missing        | No UI exists               | Feature incomplete  |                               │
          │ | M2  | XFOIL BL analysis panel missing        | No UI exists               | Feature incomplete  |                               │
          │ | M3  | Vault comparison mode not implemented  | VaultTab.tsx               | Feature placeholder |                               │
          │ | M4  | Mach step inconsistency (0.01 vs 0.05) | SettingsOverlay vs App.tsx | Confusing UX        |                               │
          │ | M5  | No side-by-side comparison in Design   | DesignTab.tsx              | Limited comparison  |                               │
          │                                                                                                                                   │
          │ Feature Gaps                                                                                                                      │
          │                                                                                                                                   │
          │ | Feature              | TUI Status   | CLI Status | Notes            |                                                           │
          │ |----------------------|--------------|------------|------------------|                                                           │
          │ | XFOIL Analysis       | Complete     | Complete   | Working          |                                                           │
          │ | XFOIL Graphics       | Complete     | N/A        | X11 windows work |                                                           │
          │ | XFOIL Inverse Design | Backend only | Missing    | No UI            |                                                           │
          │ | XFOIL BL Display     | Backend only | Missing    | No UI            |                                                           │
          │ | OpenVSP              | FFI ready    | Missing    | Phase 4 planned  |                                                           │
          │ | Vault Storage        | Buggy        | Missing    | Critical bugs    |                                                           │
          │ | Batch Analysis       | TUI only     | Missing    | Need CLI support |                                                           │
          │ | Design GDES          | Complete     | Missing    | Need CLI support |                                                           │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Phase 1: Critical Bug Fixes (Week 1)                                                                                              │
          │                                                                                                                                   │
          │ 1.1 Fix Vault Data Storage                                                                                                        │
          │                                                                                                                                   │
          │ File: src/core/vault.ts                                                                                                           │
          │                                                                                                                                   │
          │ Bug C1: Empty polar points                                                                                                        │
          │ - Investigate storePolar() function - why are points not being saved                                                              │
          │ - Ensure polar.points array is serialized correctly                                                                               │
          │ - Add validation before storage                                                                                                   │
          │                                                                                                                                   │
          │ Bug C2: File deletion                                                                                                             │
          │ // Current (WRONG):                                                                                                               │
          │ if (existsSync(jsonPath)) await Bun.write(jsonPath, "");                                                                          │
          │                                                                                                                                   │
          │ // Fix:                                                                                                                           │
          │ import { unlink } from "node:fs/promises";                                                                                        │
          │ if (existsSync(jsonPath)) await unlink(jsonPath);                                                                                 │
          │ if (existsSync(csvPath)) await unlink(csvPath);                                                                                   │
          │                                                                                                                                   │
          │ 1.2 Fix Settings Overlay Bugs                                                                                                     │
          │                                                                                                                                   │
          │ File: src/tui/components/SettingsOverlay.tsx                                                                                      │
          │                                                                                                                                   │
          │ Bug C3: Alpha j/k inverted (lines 195-197, 232-234)                                                                               │
          │ // Current (WRONG - down decreases):                                                                                              │
          │ if (field === "min") setAlphaMin((prev) => prev - 1);                                                                             │
          │                                                                                                                                   │
          │ // Fix (down should increase for this UI):                                                                                        │
          │ if (field === "min") setAlphaMin((prev) => prev + 1);                                                                             │
          │                                                                                                                                   │
          │ Bug C4: Display cycling stuck (lines 213-219)                                                                                     │
          │ // Current (WRONG):                                                                                                               │
          │ setDisplayOption((prev) =>                                                                                                        │
          │     prev === "confidence" ? "transition"                                                                                          │
          │     : prev === "transition" ? "cdp"                                                                                               │
          │     : "cdp"  // BUG: stays on cdp                                                                                                 │
          │ );                                                                                                                                │
          │                                                                                                                                   │
          │ // Fix:                                                                                                                           │
          │ setDisplayOption((prev) =>                                                                                                        │
          │     prev === "confidence" ? "transition"                                                                                          │
          │     : prev === "transition" ? "cdp"                                                                                               │
          │     : "confidence"  // Cycle back                                                                                                 │
          │ );                                                                                                                                │
          │                                                                                                                                   │
          │ Bug C5: Alpha field h/l cycling (lines 266, 282-283)                                                                              │
          │ // Fix handleLeft:                                                                                                                │
          │ setAlphaField((prev) =>                                                                                                           │
          │     prev === "step" ? "max" : prev === "max" ? "min" : "step"                                                                     │
          │ );                                                                                                                                │
          │                                                                                                                                   │
          │ // Fix handleRight:                                                                                                               │
          │ setAlphaField((prev) =>                                                                                                           │
          │     prev === "min" ? "max" : prev === "max" ? "step" : "min"                                                                      │
          │ );                                                                                                                                │
          │                                                                                                                                   │
          │ 1.3 Fix '?' Help Toggle (Bug C7)                                                                                                  │
          │                                                                                                                                   │
          │ Root Cause: '?' is a shifted character (Shift + /). The code checks key.name === "?" but for shifted keys:                        │
          │ - key.name = "/" (the base key)                                                                                                   │
          │ - key.sequence = "?" (the actual typed character)                                                                                 │
          │                                                                                                                                   │
          │ Files to fix:                                                                                                                     │
          │                                                                                                                                   │
          │ File 1: src/tui/App.tsx (line 1053)                                                                                               │
          │ // Current (WRONG):                                                                                                               │
          │ case "?":                                                                                                                         │
          │     toggleHelp();                                                                                                                 │
          │     break;                                                                                                                        │
          │                                                                                                                                   │
          │ // Fix - check key.sequence for shifted chars:                                                                                    │
          │ // Add before the switch statement or use if-else:                                                                                │
          │ if (key.sequence === "?") {                                                                                                       │
          │     toggleHelp();                                                                                                                 │
          │ }                                                                                                                                 │
          │                                                                                                                                   │
          │ File 2: src/tui/components/HelpOverlay.tsx (lines 136-138)                                                                        │
          │ // Current (WRONG):                                                                                                               │
          │ case "?":                                                                                                                         │
          │     closeHelp();                                                                                                                  │
          │     break;                                                                                                                        │
          │                                                                                                                                   │
          │ // Fix:                                                                                                                           │
          │ // Check key.sequence === "?" instead                                                                                             │
          │ if (key.name === "escape" || key.sequence === "?") {                                                                              │
          │     closeHelp();                                                                                                                  │
          │ }                                                                                                                                 │
          │                                                                                                                                   │
          │ 1.4 Standardize Tutorial Blocking                                                                                                 │
          │                                                                                                                                   │
          │ Files to update: Remove isTutorialActive() from guards in:                                                                        │
          │ - src/tui/tabs/DesignTab.tsx (2 handlers)                                                                                         │
          │ - src/tui/tabs/VaultTab.tsx (2 handlers)                                                                                          │
          │ - src/tui/tabs/ChatTab.tsx (2 handlers)                                                                                           │
          │ - src/tui/tabs/GitTab.tsx (1 handler)                                                                                             │
          │                                                                                                                                   │
          │ Per CLAUDE.md: Tutorial should observe, not block.                                                                                │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Phase 2: Test Infrastructure (Week 2)                                                                                             │
          │                                                                                                                                   │
          │ 2.1 Create Test Directory Structure                                                                                               │
          │                                                                                                                                   │
          │ src/                                                                                                                              │
          │ ├── __tests__/                                                                                                                    │
          │ │   ├── core/                                                                                                                     │
          │ │   │   ├── airfoil.test.ts                                                                                                       │
          │ │   │   ├── geometry.test.ts                                                                                                      │
          │ │   │   ├── polar.test.ts                                                                                                         │
          │ │   │   └── vault.test.ts                                                                                                         │
          │ │   ├── analysis/                                                                                                                 │
          │ │   │   ├── validation.test.ts                                                                                                    │
          │ │   │   └── cache.test.ts                                                                                                         │
          │ │   ├── data/                                                                                                                     │
          │ │   │   └── parser.test.ts                                                                                                        │
          │ │   └── utils/                                                                                                                    │
          │ │       └── test-helpers.ts                                                                                                       │
          │                                                                                                                                   │
          │ 2.2 Core Module Tests (Priority)                                                                                                  │
          │                                                                                                                                   │
          │ Target: 70%+ coverage on core/                                                                                                    │
          │                                                                                                                                   │
          │ | File        | Test Cases                                       | Priority |                                                     │
          │ |-------------|--------------------------------------------------|----------|                                                     │
          │ | airfoil.ts  | NACA generation, Kulfan, CST, coordinate parsing | CRITICAL |                                                     │
          │ | geometry.ts | Thickness scaling, camber, flap, transforms      | CRITICAL |                                                     │
          │ | polar.ts    | Interpolation, characteristic extraction         | HIGH     |                                                     │
          │ | vault.ts    | Storage, retrieval, deletion                     | HIGH     |                                                     │
          │                                                                                                                                   │
          │ 2.3 Analysis Tests                                                                                                                │
          │                                                                                                                                   │
          │ | File          | Test Cases                                      | Priority |                                                    │
          │ |---------------|-------------------------------------------------|----------|                                                    │
          │ | validation.ts | Physical limits, NaN detection, stall detection | CRITICAL |                                                    │
          │ | cache.ts      | Key generation, hits/misses, invalidation       | HIGH     |                                                    │
          │                                                                                                                                   │
          │ 2.4 Data Parser Tests                                                                                                             │
          │                                                                                                                                   │
          │ | File           | Test Cases                                    | Priority |                                                     │
          │ |----------------|-----------------------------------------------|----------|                                                     │
          │ | uiuc/parser.ts | Selig format, Lednicer format, error handling | CRITICAL |                                                     │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Phase 3: Feature Completion (Weeks 3-4)                                                                                           │
          │                                                                                                                                   │
          │ 3.1 Text Input for Analysis Parameters                                                                                            │
          │                                                                                                                                   │
          │ Files: SettingsOverlay.tsx, App.tsx                                                                                               │
          │                                                                                                                                   │
          │ Add text input mode for:                                                                                                          │
          │ - Reynolds number (exact value)                                                                                                   │
          │ - Alpha min/max/step (exact values)                                                                                               │
          │ - Mach number                                                                                                                     │
          │ - N-crit                                                                                                                          │
          │                                                                                                                                   │
          │ Implementation:                                                                                                                   │
          │ - Add <input> components with numeric validation                                                                                  │
          │ - Toggle between preset/manual modes                                                                                              │
          │ - Validate ranges before applying                                                                                                 │
          │                                                                                                                                   │
          │ 3.2 CLI Feature Parity                                                                                                            │
          │                                                                                                                                   │
          │ File: src/cli/index.ts                                                                                                            │
          │                                                                                                                                   │
          │ Add missing commands:                                                                                                             │
          │                                                                                                                                   │
          │ // Vault commands                                                                                                                 │
          │ vault list              // List stored polars                                                                                     │
          │ vault save <id>         // Save current polar                                                                                     │
          │ vault load <id>         // Load polar                                                                                             │
          │ vault delete <id>       // Delete polar                                                                                           │
          │ vault export <id> <fmt> // Export polar                                                                                           │
          │                                                                                                                                   │
          │ // Design commands                                                                                                                │
          │ design tfac <airfoil> --thickness=1.2 --camber=1.0                                                                                │
          │ design tset <airfoil> --thickness=12%                                                                                             │
          │ design flap <airfoil> --angle=10 --hinge=0.75                                                                                     │
          │ design blend <a1> <a2> --weight=0.5                                                                                               │
          │                                                                                                                                   │
          │ // Batch commands                                                                                                                 │
          │ batch analyze <pattern> --re=1e6 --alpha=-5:15:1                                                                                  │
          │ batch polar <pattern> --re=1e6                                                                                                    │
          │                                                                                                                                   │
          │ 3.3 Complete Export Feature                                                                                                       │
          │                                                                                                                                   │
          │ File: src/tui/tabs/VaultTab.tsx                                                                                                   │
          │                                                                                                                                   │
          │ Implement handleExport():                                                                                                         │
          │ - Export to .dat (Selig format)                                                                                                   │
          │ - Export to .csv (polar data)                                                                                                     │
          │ - Export to .json (full metadata)                                                                                                 │
          │ - Custom path selection                                                                                                           │
          │                                                                                                                                   │
          │ 3.4 Remove Dead Global Search Code                                                                                                │
          │                                                                                                                                   │
          │ Option A: Implement global search (Ctrl+F or /)                                                                                   │
          │ Option B: Remove globalSearchOpen from all guards                                                                                 │
          │                                                                                                                                   │
          │ Recommend Option B for now - clean up dead code.                                                                                  │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Phase 4: XFOIL UI Enhancements (Week 5)                                                                                           │
          │                                                                                                                                   │
          │ 4.1 Boundary Layer Analysis Panel                                                                                                 │
          │                                                                                                                                   │
          │ Create new component: src/tui/components/BLAnalysisPanel.tsx                                                                      │
          │                                                                                                                                   │
          │ Display:                                                                                                                          │
          │ - Separation location                                                                                                             │
          │ - Stagnation point                                                                                                                │
          │ - H parameter (shape factor)                                                                                                      │
          │ - Transition location                                                                                                             │
          │ - Skin friction coefficient (Cf)                                                                                                  │
          │ - Boundary layer thickness                                                                                                        │
          │                                                                                                                                   │
          │ 4.2 Inverse Design UI                                                                                                             │
          │                                                                                                                                   │
          │ Create new tab or mode in Design: src/tui/components/InverseDesignMode.tsx                                                        │
          │                                                                                                                                   │
          │ Features:                                                                                                                         │
          │ - Target Cp input (load from file or specify points)                                                                              │
          │ - Current vs target Cp visualization                                                                                              │
          │ - MDES/QDES mode toggle                                                                                                           │
          │ - Iterative refinement with RMS display                                                                                           │
          │ - Convergence tracking                                                                                                            │
          │                                                                                                                                   │
          │ 4.3 CL Sweep Support                                                                                                              │
          │                                                                                                                                   │
          │ Add to Analysis tab:                                                                                                              │
          │ - Toggle between alpha sweep (ASEQ) and CL sweep (CSEQ)                                                                           │
          │ - CL range input (min, max, step)                                                                                                 │
          │ - Results display                                                                                                                 │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Phase 5: OpenVSP Full Integration [COMPLETE]                                                                                        │
          │                                                                                                                                   │
          │ 5.1 Documentation & Setup                                                                                                         │
          │                                                                                                                                   │
          │ Create: docs/openvsp-integration-guide.md                                                                                         │
          │                                                                                                                                   │
          │ Fetch and document:                                                                                                               │
          │ - OpenVSP API reference from official sources                                                                                     │
          │ - Build instructions for libvsp.so (Linux/macOS/Windows)                                                                          │
          │ - FFI binding patterns and memory management                                                                                      │
          │ - VSPAero analysis workflow                                                                                                       │
          │ - Export format specifications                                                                                                    │
          │                                                                                                                                   │
          │ Sources to fetch:                                                                                                                 │
          │ - https://openvsp.org/api/                                                                                                        │
          │ - https://github.com/OpenVSP/OpenVSP                                                                                              │
          │ - VSP API headers documentation                                                                                                   │
          │                                                                                                                                   │
          │ 5.2 Library Acquisition                                                                                                           │
          │                                                                                                                                   │
          │ Options (in order of preference):                                                                                                 │
          │ 1. Package manager: Check if distro provides libvsp                                                                               │
          │ 2. Pre-built binaries: Download from OpenVSP releases                                                                             │
          │ 3. Build from source: Clone and build with CMake                                                                                  │
          │                                                                                                                                   │
          │ # Ubuntu/Debian                                                                                                                   │
          │ sudo apt install openvsp-dev  # if available                                                                                      │
          │                                                                                                                                   │
          │ # Build from source                                                                                                               │
          │ git clone https://github.com/OpenVSP/OpenVSP.git                                                                                  │
          │ cd OpenVSP                                                                                                                        │
          │ mkdir build && cd build                                                                                                           │
          │ cmake .. -DVSP_LIBRARY_BUILD=ON                                                                                                   │
          │ make -j$(nproc)                                                                                                                   │
          │ # Output: lib/libvsp.so                                                                                                           │
          │                                                                                                                                   │
          │ 5.3 Service Layer                                                                                                                 │
          │                                                                                                                                   │
          │ Create src/integrations/openvsp/service.ts:                                                                                       │
          │ - High-level API wrapping FFI                                                                                                     │
          │ - Error handling and cleanup                                                                                                      │
          │ - Model state management                                                                                                          │
          │ - Automatic library detection                                                                                                     │
          │                                                                                                                                   │
          │ 5.4 UI Components                                                                                                                 │
          │                                                                                                                                   │
          │ Create:                                                                                                                           │
          │ - src/tui/tabs/VSPTab.tsx - Main VSP interface                                                                                    │
          │ - src/tui/components/GeomTree.tsx - Component browser                                                                             │
          │ - src/tui/components/VSPAnalysis.tsx - VSPAero setup                                                                              │
          │ - src/tui/components/VSP3DPreview.tsx - STL/OBJ viewer                                                                            │
          │                                                                                                                                   │
          │ 5.5 CLI Support                                                                                                                   │
          │                                                                                                                                   │
          │ Add commands:                                                                                                                     │
          │ aerotui vsp load <file.vsp3>                                                                                                      │
          │ aerotui vsp export <format> <output>                                                                                              │
          │ aerotui vsp analyze --alpha=5 --mach=0.3                                                                                          │
          │ aerotui vsp mass                                                                                                                  │
          │ aerotui vsp geom list                                                                                                             │
          │ aerotui vsp geom add wing --span=10 --chord=2                                                                                     │
          │                                                                                                                                   │
          │ 5.6 Integration Tests                                                                                                             │
          │                                                                                                                                   │
          │ - Library loading and availability check                                                                                          │
          │ - Basic geometry creation                                                                                                         │
          │ - VSPAero analysis execution                                                                                                      │
          │ - Export to STL/OBJ/STEP                                                                                                          │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Phase 6: Polish & Full Integration                                                                                                │
          │                                                                                                                                   │
          │ 6.1 Vim Mode Enhancements                                                                                                         │
          │                                                                                                                                   │
          │ - Ensure all navigation consistent with vim patterns                                                                              │
          │ - Document all keybindings in help overlay                                                                                        │
          │ - Add :commands for all features (vault, design, vsp, export)                                                                     │
          │ - Proper command completion                                                                                                       │
          │                                                                                                                                   │
          │ 6.2 Settings Consistency                                                                                                          │
          │                                                                                                                                   │
          │ - Unify Mach step size (0.01 everywhere)                                                                                          │
          │ - Add confirmation for destructive actions                                                                                        │
          │ - Improve visual feedback for all toggles                                                                                         │
          │ - Consistent j/k semantics across all components                                                                                  │
          │                                                                                                                                   │
          │ 6.3 View Mode Fixes                                                                                                               │
          │                                                                                                                                   │
          │ - Fix buggy view rendering                                                                                                        │
          │ - Ensure proper panel sizing                                                                                                      │
          │ - Handle terminal resize gracefully                                                                                               │
          │ - Fix any remaining display corruption                                                                                            │
          │                                                                                                                                   │
          │ 6.4 Full XFOIL Feature Integration                                                                                                │
          │                                                                                                                                   │
          │ - All XFOIL commands accessible from TUI and CLI                                                                                  │
          │ - Panel parameter presets (coarse/medium/fine)                                                                                    │
          │ - Multiple airfoil comparison visualization                                                                                       │
          │ - Progress tracking for long polar runs                                                                                           │
          │                                                                                                                                   │
          │ 6.5 Documentation                                                                                                                 │
          │                                                                                                                                   │
          │ - Update CLAUDE.md with all new features                                                                                          │
          │ - Create docs/openvsp-integration-guide.md                                                                                        │
          │ - Update keyboard shortcut reference                                                                                              │
          │ - Generate API documentation                                                                                                      │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Files to Modify (Summary)                                                                                                         │
          │                                                                                                                                   │
          │ Critical Fixes                                                                                                                    │
          │                                                                                                                                   │
          │ - src/core/vault.ts - Storage bugs                                                                                                │
          │ - src/tui/components/SettingsOverlay.tsx - UI bugs                                                                                │
          │ - src/tui/tabs/DesignTab.tsx - Tutorial guard                                                                                     │
          │ - src/tui/tabs/VaultTab.tsx - Tutorial guard, export                                                                              │
          │ - src/tui/tabs/ChatTab.tsx - Tutorial guard                                                                                       │
          │ - src/tui/tabs/GitTab.tsx - Tutorial guard                                                                                        │
          │                                                                                                                                   │
          │ New Files                                                                                                                         │
          │                                                                                                                                   │
          │ - src/__tests__/**/*.test.ts - Test suites                                                                                        │
          │ - src/tui/components/BLAnalysisPanel.tsx - BL display                                                                             │
          │ - src/tui/components/InverseDesignMode.tsx - Inverse design                                                                       │
          │ - src/tui/tabs/VSPTab.tsx - OpenVSP tab                                                                                           │
          │ - src/integrations/openvsp/service.ts - VSP service                                                                               │
          │                                                                                                                                   │
          │ CLI Expansion                                                                                                                     │
          │                                                                                                                                   │
          │ - src/cli/index.ts - New commands                                                                                                 │
          │ - src/cli/commands/vault.ts - Vault commands                                                                                      │
          │ - src/cli/commands/design.ts - Design commands                                                                                    │
          │ - src/cli/commands/vsp.ts - OpenVSP commands                                                                                      │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Testing Requirements                                                                                                              │
          │                                                                                                                                   │
          │ Unit Tests (300+ test cases)                                                                                                      │
          │                                                                                                                                   │
          │ - Core geometry functions                                                                                                         │
          │ - Analysis validation                                                                                                             │
          │ - Data parsing                                                                                                                    │
          │ - Cache behavior                                                                                                                  │
          │                                                                                                                                   │
          │ Integration Tests                                                                                                                 │
          │                                                                                                                                   │
          │ - XFOIL wrapper                                                                                                                   │
          │ - Vault storage/retrieval                                                                                                         │
          │ - Analysis pipeline                                                                                                               │
          │                                                                                                                                   │
          │ E2E Tests (Future)                                                                                                                │
          │                                                                                                                                   │
          │ - CLI command execution                                                                                                           │
          │ - TUI interaction flows                                                                                                           │
          │                                                                                                                                   │
          │ Coverage Targets                                                                                                                  │
          │                                                                                                                                   │
          │ - Core: 80%+                                                                                                                      │
          │ - Analysis: 70%+                                                                                                                  │
          │ - Data: 70%+                                                                                                                      │
          │ - CLI: 60%+                                                                                                                       │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Success Criteria                                                                                                                  │
          │                                                                                                                                   │
          │ - All critical bugs (C1-C6) fixed                                                                                                 │
          │ - 70%+ test coverage on core/analysis                                                                                             │
          │ - Text input for all analysis parameters                                                                                          │
          │ - CLI has vault, design, batch commands                                                                                           │
          │ - Export feature fully working                                                                                                    │
          │ - XFOIL BL analysis panel visible                                                                                                 │
          │ - XFOIL inverse design UI functional                                                                                              │
          │ - OpenVSP FFI tested (if library available)                                                                                       │
          │ - All navigation consistent and documented                                                                                        │
          │ - TypeScript strict mode maintained (zero errors)                                                                                 │
          │                                                                                                                                   │
          │ ---                                                                                                                               │
          │ Estimated Timeline                                                                                                                │
          │                                                                                                                                   │
          │ | Phase   | Duration  | Deliverables                    |                                                                         │
          │ |---------|-----------|---------------------------------|                                                                         │
          │ | Phase 1 | Week 1    | Critical bug fixes              |                                                                         │
          │ | Phase 2 | Week 2    | Test infrastructure, 100+ tests |                                                                         │
          │ | Phase 3 | Weeks 3-4 | Feature completion, CLI parity  |                                                                         │
          │ | Phase 4 | Week 5    | XFOIL UI enhancements           |                                                                         │
          │ | Phase 5 | Weeks 6-7 | OpenVSP integration             |                                                                         │
          │ | Phase 6 | Week 8    | Polish, documentation           |                                                                         │
          │                                                                                                                                   │
