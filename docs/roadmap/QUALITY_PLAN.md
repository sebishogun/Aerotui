# AeroTUI Quality & Feature Completion Plan

> Living tracker for bugs, features, and improvements.
> Last updated: 2026-02-08

---

## Completed

### Bug Fixes (Shipped)

| Commit | Description | Files |
|--------|-------------|-------|
| `44e9dd3` | Fixed Solid store mutation corrupting airfoil list — `setState("selectedAirfoil", structuredClone(airfoil))` prevents mergeStoreNode from mutating the resource array | `src/tui/stores/appStore.ts` |
| `0b39ede` | Removed 12,410 node_modules files from git tracking — already in `.gitignore`, force-added in initial commit | `.gitignore`, git index |
| `c08118f` | Fixed Kitty graphics bleeding through overlays — added `isAnyOverlayOpen()` guard to suppress image rendering when command palette/help/settings/export is open | `src/tui/stores/appStore.ts`, `src/tui/tabs/AirfoilsTab.tsx`, `src/tui/tabs/DesignTab.tsx` |

### Documentation (Shipped)

| Commit | Description |
|--------|-------------|
| `49e0f7a` | Reorganized docs into `docs/architecture/`, `docs/roadmap/`, `docs/guides/`, `docs/planning/`. Rewrote README with install instructions and architecture diagram. Updated ROADMAP milestones. |

### Previously Reported — Confirmed NOT Bugs

These were listed as C1-C5 in the original plan. Investigation confirmed they work correctly:

| Original ID | Claim | Investigation Result |
|-------------|-------|---------------------|
| C1 | Vault polar points array empty | Vault uses `structuredClone()` + `JSON.stringify()` correctly. Points are stored and retrieved. Tests pass. |
| C2 | Vault file deletion broken | Deletion uses `unlinkSync()` properly. Files are removed from disk. |
| C3 | Settings j/k keys inverted | Intentional — j moves selection down (next item), k moves up. Standard vim convention. |
| C4 | Settings display option cycling stuck | Works as designed. |
| C5 | Settings alpha field h/l cycling | Works as designed. |

---

## In Progress — Awaiting Manual Test Before Commit

### WI-1: Auto-Import 1,647 UIUC Airfoils on DB Init

**Status:** Code complete, 16 tests pass
**Priority:** High
**Impact:** Database only seeds 31 embedded airfoils (24 NACA + 7 classics). The 1,647 UIUC `.dat` files exist at `data/uiuc/coord_seligFmt/` but require manually running `scripts/import-uiuc.ts`.

**Plan:**
- [x] Modify `initializeDatabase()` in `src/data/sqlite/schema.ts` to call a new `seedUIUCAirfoils()` function after `seedEmbeddedAirfoils()`
- [x] `seedUIUCAirfoils()` scans `data/uiuc/coord_seligFmt/*.dat`, parses with `parseDatFileToSeedAirfoil()`, inserts in batches of 100 using `withTransaction()`
- [x] Skip files already in DB (check `repo.getById(id)`)
- [x] Write unit tests for the import pipeline (16 tests in `src/__tests__/data/uiuc-import.test.ts`)
- [x] Export `resolveUIUCDataDir()` from `src/data/sqlite/index.ts`

**Key files:**
- `src/data/sqlite/schema.ts` — `initializeDatabase()` at line 211, `seedEmbeddedAirfoils()` at line 251
- `src/data/uiuc/parser.ts` — `parseDatFileToSeedAirfoil()` at line 263, `readDatFilesFromDirectory()` at line 425
- `scripts/import-uiuc.ts` — existing manual import logic (reference implementation)
- `src/data/sqlite/seed.ts` — `seedAirfoilToInsertParams()` at line 385

**Data flow:**
```
initializeDatabase()
  -> createSchema()
  -> seedEmbeddedAirfoils()       (31 NACA + classics)
  -> seedUIUCAirfoils()           (NEW — 1,647 UIUC .dat files)
       -> Bun.Glob("*.dat").scan(data/uiuc/coord_seligFmt/)
       -> parseDatFileToSeedAirfoil(content, fileName)
       -> withTransaction: repo.insert(params, coords, kulfan)
```

---

### WI-2: XFOIL Window Cleanup on Exit

**Status:** Code complete, 13 tests pass
**Priority:** High
**Impact:** XFOIL child processes are orphaned on exit. Three independent subsystems (graphics windows, persistent session, process pool) need coordinated cleanup.

**Cleanup coverage before fix:**

| Exit path | Graphics | Persistent Session | Pool |
|-----------|----------|--------------------|------|
| `q` key (App.tsx:1088) | YES | NO | NO |
| `Ctrl+C` (App.tsx:1230) | YES | NO | NO |
| `:quit` command (App.tsx:1275) | NO | NO | NO |
| `SIGINT` (index.tsx:96) | NO | NO | NO |
| `SIGTERM` (index.tsx:101) | NO | NO | NO |

**Plan:**
- [x] Centralized all 3 cleanup calls (`closeXfoilGraphics`, `closePersistentSession`, `shutdownXfoilPool`) in `cleanupAndExit()` in `App.tsx`
- [x] Removed duplicate `closeXfoilGraphics()` from `q` key and `Ctrl+C` handlers (now handled by `cleanupAndExit`)
- [x] Added `cleanupAll()` function in `src/index.tsx` — calls all 3 cleanups + terminal background restore
- [x] Wired `cleanupAll()` into `SIGINT`, `SIGTERM`, `exit`, and `main().catch()` handlers
- [x] Made `XfoilGraphics.close()` synchronous-safe — immediate `kill()` after `QUIT` (no more 500ms setTimeout)
- [x] Write tests for cleanup sequencing (13 tests in `src/__tests__/analysis/xfoil-cleanup.test.ts`)

**Key files:**
- `src/index.tsx` — signal handlers at lines 92-104
- `src/visualization/xfoil-graphics.ts` — `close()` at line 488, `openWindows` map at line 520, `closeAllXfoilGraphics()` at line 568
- `src/tui/App.tsx` — `cleanupAndExit()` at line 76, `q` key at line 1088, `Ctrl+C` at line 1230, `onQuit` at line 1275
- `src/analysis/xfoil/persistent-wrapper.ts` — `closePersistentSession()` at line 467
- `src/analysis/xfoil/pool.ts` — `shutdownXfoilPool()` at line 348

---

### WI-3: XFOIL Graphics View Switching

**Status:** Code complete, tests pass
**Priority:** High
**Impact:** Users need to view different XFOIL plot types (Cp, polar, BL variables) for a single airfoil analysis session.

**Root cause of previous approach failure:**
PPLO is NOT a submenu — it's a single command that draws a multi-panel plot (CL-CD, CL-alpha, CM-alpha, transition) and returns to OPER. There are no A/M sub-commands. The previous `a`/`m` keybindings were sending OPER-level commands (ALFA, MACH) which drew additional plots on top, causing the overlapping mess.

**Correct approach — OPER-level plot command switching:**
Each XFOIL plot command (CPX, PPLO, VPLO H, etc.) clears the graphics window and redraws. Within a single XFOIL session that has a computed solution, we can freely switch between views by sending different commands to stdin. This is cross-platform (works on any OS/compositor).

**Plan:**
- [x] Removed broken `showPolarPlotType()` and `a`/`m` keybindings
- [x] Removed `getWindowNumber()` — no longer needed
- [x] Added `XfoilPlotType` union type covering all XFOIL plot commands (13 types)
- [x] Added `XFOIL_PLOT_LABELS` — human-readable descriptions for each plot type
- [x] Added `showPlot(plotType)` to `XfoilGraphics` class — sends correct OPER/VPLO commands
- [x] Added `changeAlpha(alpha)` to re-run XFOIL at a new angle of attack
- [x] Added `ensureOperMode()` private method with menu state tracking
- [x] Added `menuState` tracker ("top" | "oper" | "vplo" | "gdes") to all existing methods
- [x] Expanded `:xfoil` command to support all plot types with view switching on active sessions
- [x] Optional `[alpha]` argument on cp/bl/h/etc. re-runs ALFA before switching view
- [x] Restored `a` key to quick-analysis-only (no XFOIL forwarding)

**Available `:xfoil` commands:**
| Command | Plot | Requires |
|---------|------|----------|
| `:xfoil cp [alpha]` | Cp vs x | Active session |
| `:xfoil cpv` | Pressure vectors | Active session |
| `:xfoil polar` | Multi-panel polar (PPLO) | Stored polar |
| `:xfoil bl` | BL velocity profiles | Viscous solution |
| `:xfoil h` | Shape parameter H vs x | Viscous solution |
| `:xfoil ue` | Edge velocity vs x | Viscous solution |
| `:xfoil cf` | Skin friction Cf vs x | Viscous solution |
| `:xfoil cd` | Dissipation coefficient vs x | Viscous solution |
| `:xfoil n` | Amplification ratio (e^n) vs x | Viscous solution |
| `:xfoil dt` / `db` | Displacement/momentum thickness | Viscous solution |
| `:xfoil close` | Close all windows | — |

**Key files:**
- `src/visualization/xfoil-graphics.ts` — `XfoilPlotType`, `showPlot()`, `changeAlpha()`, `ensureOperMode()`
- `src/tui/components/CommandMode.tsx` — Expanded `:xfoil` command
- `src/tui/App.tsx` — Cleaned up keybindings

---

### WI-4: Analysis Tab Typed Input for Re/Mach/Alpha/Ncrit

**Status:** Code complete, 32 tests pass
**Priority:** Medium
**Impact:** `AnalysisSettingsPanel` only supports h/l incremental adjustment. Users can't type exact values like `Re = 1.5e6`.

**Plan:**
- [x] Added `isTyping`/`typedValue` signals to `AnalysisSettingsPanel`
- [x] Added `startTyping()` — reads current field value into `typedValue` string
- [x] Added `applyTypedValue()` — parses float, clamps to validation ranges:
  - Re: 10,000 — 20,000,000 (rounded to integer)
  - Alpha min/max: -20 — 25
  - Alpha step: 0.25 — 5
  - Mach: 0 — 0.9
  - Ncrit: 1 — 14 (rounded to integer)
- [x] Added `i` keybinding in editing mode to enter typing mode
- [x] Typing mode handles: `escape` (cancel), `return` (apply), `backspace` (delete), char filter `/^[\d.eE\-+]$/`
- [x] Inline display: `[value_]` with cursor indicator when typing, `h/l/i` hint when editing
- [x] Updated footer: "Type value | Enter apply | Esc cancel" during typing
- [x] Tests: 32 tests for parsing, clamping, char filtering in `src/__tests__/tui/analysis-settings.test.ts`

**Reference implementation:** `src/tui/components/SettingsOverlay.tsx` lines 105-203 (inline text edit pattern with `isEditing`/`editValue` signals, `startEdit()`/`applyEdit()` functions)

**Key files:**
- `src/tui/App.tsx` — `AnalysisSettingsPanel` at line 131, `adjustField()` at line 276
- `src/tui/components/SettingsOverlay.tsx` — reference pattern at lines 105-203

---

### WI-5: Cross-Platform CI/CD Binary Builds

**Status:** Code complete
**Priority:** Medium
**Impact:** No automated builds or release pipeline. Users must clone and run from source.

**Plan:**
- [x] Created `.github/workflows/ci.yml` — on PR/push to main: runs test, lint, and build jobs in parallel
- [x] Created `.github/workflows/release.yml` — on tag push (`v*`): builds 5 targets, runs tests, creates GitHub Release
- [x] Build targets: `bun-linux-x64`, `bun-linux-arm64`, `bun-darwin-x64`, `bun-darwin-arm64`, `bun-windows-x64`
- [x] macOS targets use `macos-13` (Intel) and `macos-latest` (ARM) runners
- [x] Note: NeuralFoil Python bridge uses Unix sockets — may need TCP fallback for Windows (not blocking)

**Build command:**
```bash
bun build src/cli/index.ts --compile --minify --no-compile-autoload-bunfig --target=<target>
```

---

## Backlog (Not Planned This Cycle)

| ID | Feature | Notes |
|----|---------|-------|
| B1 | XFOIL inverse design UI | Backend exists, no TUI panel |
| B2 | XFOIL boundary layer analysis panel | Backend exists, no TUI panel |
| B3 | Vault comparison mode | Placeholder in VaultTab.tsx |
| B4 | CLI feature parity (vault/design/batch commands) | TUI-only features need CLI equivalents |
| B5 | Global search implementation | `globalSearchOpen` state exists but no trigger |
| B6 | CL sweep support (CSEQ mode) | Currently only alpha sweep (ASEQ) |
| B7 | Side-by-side airfoil comparison in Design tab | Limited comparison currently |
| B8 | Tutorial system — observe mode | Tutorial blocking is inconsistent across tabs |

---

## Test Coverage Targets

| Module | Current | Target | Notes |
|--------|---------|--------|-------|
| Core (airfoil, geometry, polar) | ~60% | 80%+ | 11 test suites exist |
| Analysis (validation, cache) | ~40% | 70%+ | Some tests exist |
| Data (UIUC parser, SQLite) | ~30% | 70%+ | Parser tests needed for auto-import |
| CLI | 0% | 60%+ | No CLI tests yet |
