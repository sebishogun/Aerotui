# Full codebase audit — 2026-07-06 (task #194)

Line-by-line pass over all production source (219 files, ~87k LOC prod +
tests), ordered by the locality phase-a graph (danger zones, fan-in hubs,
cycles) and by how little each file has been read in past work. This ledger
is the source of truth for progress — update the checkbox + findings as each
file/batch completes.

## Method

Per file: read fully; check against every bug family this project has
actually shipped:

1. **Isolation** — hardcoded `homedir()`/`~/.aerotui`/`/tmp` paths that must
   route through `getDataDir()`/env overrides.
2. **Engine-config threading** — analysis calls that drop
   `buildAnalysisConfig` (engine/Mach/Ncrit silently defaulting).
3. **Overlay registry** — any hand-written "is a popup open?" boolean list
   (must derive from `BLOCKING_OVERLAYS`).
4. **Key handling** — chords colliding across handlers; handlers missing
   tab/panel gates; digits/letters leaking to globals.
5. **Graphics contract** — fixed-size buffers, missing layoutTick/layoutEpoch,
   missing `paintOverOverlay`, kitty-only (no sixel) paths, text fallback
   bleed in graphics mode.
6. **Silent failures** — empty catches that swallow real errors; error
   rewrites that lie (the "XFOIL not available" class); fallbacks that mask
   dead subsystems (honest `source` tags).
7. **Order/race assumptions** — unsorted data plotted as polylines; async
   effects racing store updates (the 2032c class); spawn env leaks (DISPLAY).
8. **Doc drift** — keys/commands documented ≠ code.

Fix small in batch branches; ticket big. Gate-merge each batch on green CI.

## Graph headlines (locality phase-a, syntactic tier)

- **Critical fan-in hubs** (blast radius — extra scrutiny + tests):
  `setStatusMessage` (23), `setError` (17), `ensureDatabaseInitialized` (11),
  `runVSPPythonScript` (11), `escapePythonString` (11), `getXfoil` (10),
  `drawLineAA` (10).
- **Cycles**: ai-cli providers ↔ registry (`getInstallCommand` ×3);
  graphics-airfoil-renderer ↔ kitty/sixel renderers (`drawLineAA`,
  `renderGraphics`).
- **Conventions**: only 10% of functions handle errors explicitly; 26%
  documented. Silent-failure family is the prime suspect codebase-wide.

## Batches

### A — MCP server + live tool tests (3.3k LOC, never audited)
- [x] src/mcp/server.ts — read; 3 structural bugs (lazy-gate, raw
      registrations, 575-line duplicate block) + router threading + tool
      params fixed; see findings ledger
- [x] Live-test tools: both modes driven over stdio JSON-RPC (lazy: 3
      meta-tools, previously-dead tools now execute; standard: 39 tools,
      polar honors engine/Mach/Ncrit)

### B — CLI (≈2.5k LOC)
- [x] src/cli/index.ts — read fully; Mach/Ncrit config threading, AEROTUI_ENGINE,
      Xtr NaN, CSV undefined, clpolar/design condition drops — all fixed
- [x] src/cli/standalone.ts — 1570-line shipped-binary fork DELETED (16 missing
      commands); single entry point now
- [x] src/cli/registry.ts + completions/ + doctor.ts — clean

### C — TUI components not yet deep-read
- [x] CommandMode.tsx — read; /tmp export fixed; self-gating by design (mounted only while open)
- [x] ChatTab.tsx + chat DB — registry-derived gating ✓, DB isolated ✓
- [x] VSPTab.tsx — graphics-contract gaps fixed (3 painters wired for box reflow)
- [x] TutorialOverlay — registry-derived ✓
- [x] Guide/Export overlays migrated to useGuardedKeyboard; StatusBar keycast legit
- [x] Learn views: deep-read in prior sessions; family sweeps clean

### D — Integrations
- [x] openvsp service + fea: injection surface VERIFIED clean (all Python
      interpolations pre-escaped)
- [x] openfoam service: paraview shell injection FIXED; run-dir isolation FIXED
- [x] ai-cli: paths isolated (#265); cycle = benign barrel pattern
- [x] deps checker/docker: X11 mounts + binary lookups legit

### E — Visualization tail
- [x] kitty/sixel renderers — dual-protocol parity verified; "cycle" is benign
- [x] xfoil-graphics.ts — /tmp→tmpdir + temp-file dedupe; exit cleanup wired ✓
- [x] ascii-charts/figure-board/export — clean (file-export sizes are correct)
- [x] plot renderer NaN-guards verified

### F — Core + data + analysis tails
- [x] data/sqlite/connection.ts — DB isolation hole FIXED (ignored AEROTUI_HOME)
- [x] data/airfoil-database.ts — init-retry-on-failure FIXED
- [x] core/polar.ts — CL_alpha denominator guarded + test
- [x] core/vault/geometry/airfoil — dependency-injected paths + guards clean
- [x] analysis validation/stall/transition/pool — pure/guarded/re-audited

### G — App shell tails
- [x] App.tsx — full re-read; Shift+B tab-gate fixed; all other chords gated
- [x] stores/appStore.ts — hubs clean, registry discipline intact
- [x] session.ts, config/loader.ts — precedence + parse-safety verified

### H — Learn content + untouched dirs (structural)
- [x] learn/content — validator comprehensive (53 tests), zero drift
- [x] tutorials/store.ts — progress path isolation FIXED
- [x] optimization, ai, hooks — swept clean

## Findings ledger

(appended as the audit runs — file · line · family · severity · fix/ticket)
- mcp/server.ts:468 `generate_polar` — family 2 (config threading): no engine/Mach/Ncrit params; router always auto @ M0/N9. Agents cannot request xfoil polars. FIX in batch A.
- mcp/server.ts:449 L/D = CL/CD without CD≠0 guard → Infinity/NaN → JSON null. Minor. FIX.
- mcp/server.ts:626 CRITICAL family-3-adjacent: 26 tools wrapped in `if (!LAZY_ROUTER_MODE)` → invisible to the lazy router (browse advertised them; execute_tool "Tool not found"). Un-gated; registerTool gates internally. FIXED + live-verified both modes.
- mcp/server.ts (was 609–2278): 29 raw `server.tool()` registrations bypassed the dual-mode helper. Converted to a generic `registerTool` (zod types preserved). FIXED.
- mcp/server.ts (was 2710–3284): 575-line lazy-mode DUPLICATE handler block — hand-written skinny copies, drifted (hardcoded α-step 0.5, missing engine/output params), clobbered the real handlers in lazy mode. DELETED; one tool = one handler. Live-verified.
- analysis/router.ts:generatePolar — family 2: per-point conditions dropped config.Mach/Ncrit (every polar point ran M0/N9 regardless of config); NF-bridge branch dropped n_crit; returned Polar hardcoded Mach: 0. FIXED + regression test.
- mcp/server.ts generate_polar tool: no engine/Mach/Ncrit params. ADDED + threaded + registry text updated.
- mcp/server.ts analyze_stall (≈1125): generatePolar without config → auto-only, α-step hardcoded 0.5. Note: acceptable default; ENHANCEMENT ticket (engine param), not fixed here.
- mcp/server.ts get_bl_data: δ*/θ labelled "[mm]" but values are ×10⁻³ chord (only mm for a 1 m chord). Cosmetic-honesty; FIXED label.
- mcp/server.ts compare_airfoils: results[0] crash on empty array (no .min(1)); L/D sort divides by CD unguarded. FIXED (min(1)).
- mcp/server.ts stale "31 tools" comments → 39. FIXED.
- cli/standalone.ts CRITICAL duplicate-drift: the SHIPPED release binary was a 1570-line fork of index.ts missing 16 documented commands (bl, clpolar, compare, cp, design, foam, foampolar, hmom, inviscid, learn, machsweep, plr, resweep, smooth, stall, wireframe) and ALL dataset-export routing (.plr/.xlsx/.py). DELETED — package.json/CI/release now compile src/cli/index.ts (verified: compiles, runs analyze/hmom/exports; TUI default branch fails gracefully in the binary).
- cli/index.ts getAnalysisConfig — family 2: dropped Mach/Ncrit from config → `aerotui polar -M 0.3 -n 7` LIED (printed requested values in the header, ran M0/N9). FIXED; verified end-to-end (polar.Mach=0.3, Ncrit=7 in JSON output).
- cli/index.ts: AEROTUI_ENGINE documented in --help but never read. IMPLEMENTED (flag > env > auto, validated values).
- cli/index.ts: Xtr "NaN%" on analytical/NF-TS results (analyze + polar tables); batch CSV wrote literal "undefined". FIXED (— dash / empty cell).
- cli/index.ts clpolar: dropped --vacc/--wake; design baseline dropped -M/-n. FIXED.
- cli/doctor.ts, registry.ts, completions/*: clean (registry↔dispatch sync test green; completions homedir use is legit shell-config pathing).
- tui/components/CommandMode.tsx:1296 — family 1: `:xfoil dat` exported to hardcoded `/tmp` (breaks Windows, vanishes on reboot). FIXED → getExportDir().
- tui/components/GuideOverlay.tsx + ExportOverlay.tsx — family 4: registry members using RAW useKeyboard (self-gate on their own flag only) — keys leak when another overlay stacks above. MIGRATED to useGuardedKeyboard(scope).
- tui/tabs/VSPTab.tsx — family 5: ZERO onSizeChange; all three painters (analyze plot 4600, wireframe 4500/4501, FEA mesh 4601) missed the box-reflow half of the responsiveness contract. WIRED layoutTick on all three hosts.
- tui/tabs/ChatTab.tsx + TutorialOverlay: registry-derived gating ✓ (post-#264); bare catches are commented best-effort. Chat DB routes through getDataDir ✓. StatusBar raw useKeyboard = passive keycast widget, legit.
- integrations/openfoam/service.ts:342 SECURITY (family 7): openInParaView spliced the USER-SUPPLIED case path (`:foam <path>`) into a bash -c string — a quote in the path escaped the quoting (shell injection). FIXED: cwd + positional-arg passing, no path interpolation.
- integrations/openfoam/service.ts:386 — family 1: default CFD run dir hardcoded homedir()/.local/share → isolated e2e CFD runs wrote into the real user dir. FIXED → getDataDir()/openfoam/run.
- integrations/openvsp/service.ts + fea.ts: escapePythonString covers \\ ' " newlines + control chars; ALL string interpolations into generated Python verified pre-escaped (p/gid). Injection surface clean.
- integrations/ai-cli: context paths via getDataDir ✓ (#265); locality "cycle" = barrel re-export pattern, no runtime cycle. deps/docker.ts X11 socket mounts legit.
- visualization/xfoil-graphics.ts:240 — family 1 + leak: interactive XFOIL session wrote LOAD temp files to hardcoded /tmp (Windows has none) AND pushed a new path per LOAD call while reusing the same instanceId filename — the array accumulated duplicate entries (cleanup still worked, but the list grew unbounded on repeated loads). FIXED: tmpdir() + dedupe-on-push.
- visualization/xfoil-graphics.ts homedir uses (136/141): xfoil BINARY path lookups — legit, not data isolation.
- visualization/figure-export.ts fixed 900×680 / 960×720: FILE exports (png/svg to disk) — no terminal box to measure, correct to fix a size. NOT the responsive-graphics contract (that's terminal paints).
- KittySceneImage (VSP/FEA/CFD 3D painter): dual-protocol VERIFIED — branches protocol==="sixel" → rgbaToPositionedSixel, else kitty. The locality drawLineAA "cycle" is one-way (sixel imports rgbaToPositionedKitty); drawLineAA is defined independently in kitty (exported) and sixel (private) — mild duplication, not a cycle. Left as-is (divergent AA needs).
- Shared plot renderer (renderPlotToBuffer): NaN-guards every series point + range calc (from the polar-clarity work). Clean.
- data/sqlite/connection.ts:39 CRITICAL isolation (family 1): the airfoil DB dir used homedir()/.aerotui with only an AEROTUI_DB_DIR override — it IGNORED AEROTUI_HOME, so every "isolated" e2e run (and the whole audit) shared the user's REAL airfoil database. FIXED → AEROTUI_DB_DIR > getDataDir(); verified AEROTUI_HOME=/tmp/x → /tmp/x.
- data/airfoil-database.ts:64 — family 7 (init race/failure): ensureDatabaseInitialized memoized the init promise but never cleared it on REJECTION — one transient failure wedged all 11 callers on the stale rejection forever. FIXED: .catch clears _initPromise so the next call retries.
- core/polar.ts:78 — family 7 (math): analyzePolar's CL_alpha least-squares denominator (n·Σx² − (Σx)²) is zero when linear-region alphas collapse to one value (CL-sweep near stall) → NaN/Infinity CL_alpha in a HUB consumed by CLI/MCP/TUI. GUARDED + regression test.
- core/vault.ts: path is dependency-injected by callers; all callers (appStore, MCP vaultDir) route through getDataDir ✓.
- core/geometry.ts normalize: chord<0.0001 early-return guards the div ✓. core/airfoil parse/Kulfan tails clean. analysis validation/stall/transition: pure, guarded. pool.ts: re-audited during PTY work (double-acquire already fixed).
- tui/App.tsx:1689 — family 4 (key gate): Shift+B (fetch boundary layer) was NOT tab-gated, unlike its sibling XFOIL-graphics chords O/C/P. On Design/VSP `b` adds a rib, so Shift+B fired a stray XFOIL BL fetch (X11 window + subprocess) from tabs where it makes no sense. GATED to airfoils/analysis.
- tui/stores/appStore.ts: setStatusMessage/setError hubs clean (timeout cleared); isAnyOverlayOpen + main gate + store test all derive from BLOCKING_OVERLAYS (registry discipline intact post-#264, designCompare pinned). Other chords (O/C/P gated; X compare-view; G passthrough) correct.
- config/loader.ts: XDG_CONFIG_HOME convention (correct — global config, not per-run); malformed TOML → defaults + logged error (robust). session.ts precedence defaults<config<session ✓.
- learn/content/*.ts: content validator (learn-core.test.ts) already comprehensive — 53 tests pin citation-key resolution, xref resolution, asset decode, unique ids; all 33 diagramIds verified registered. Zero structural drift. (Editorial quality is the separate sunny-napping-starlight plan, not this audit.)
- tutorials/store.ts:17 — family 1: tutorial-progress.json under homedir()/.config split it from its sibling learn-progress.json (~/.aerotui) AND ignored AEROTUI_HOME. FIXED → getDataDir() (isolation + co-location).
- optimization/optimizer.ts: /0.11 is a constant thin-airfoil slope divisor (safe); Math.random is swappable for a seeded PRNG (ga-determinism test). Clean.
- FINAL codebase-wide sweep: zero hardcoded /tmp (excluding legit X11 socket mounts) and zero un-isolated `.aerotui` joins outside core/paths.ts (the single source of truth). The isolation family is fully closed.

## Audit complete — summary
8 batches (A–H), all 219 production files read against 8 bug families.
21 fixes across 8 PRs (#266–#272), 1 shell-injection vuln, ~2200 lines of
dead duplicate code removed, the AEROTUI_HOME isolation family fully closed
(DB, tutorial progress were the last two holes). 1097 tests green throughout.
