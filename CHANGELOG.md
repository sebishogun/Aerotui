# Changelog

All notable changes to AeroTUI are documented here. This project follows
[Keep a Changelog](https://keepachangelog.com/) and
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.3.0] - 2026-12-19

### Added
- **Offline Browser / Web Terminal Mode (`aerotui --web`, `bun run web`, #483):**
  - Serves a self-contained Ghostty-inspired `xterm.js` web terminal over localhost (`127.0.0.1:4173` by default; supports `--port`, `--host`, `--open`) backed by Bun's native PTY (`Bun.Terminal`) over WebSockets.
  - Zero external CDN dependencies — `@xterm/xterm`, `@xterm/addon-fit`, and `@xterm/addon-image` are embedded into the standalone binary via static file imports.
  - Security hardened with per-session 192-bit constant-time auth tokens, same-origin CSWSH protection, loopback-only default binding, and strict CSP headers (`'wasm-unsafe-eval'` + `blob:` images, JS `'unsafe-eval'` blocked).
- **Full 24-Bit Inline Pixel Graphics Parity in `aerotui --web` (#484):**
  - Emits lossless 24-bit iTerm2 Inline Image Protocol (OSC 1337 PNG) with exact `cols × rows` cell-grid scaling via `@xterm/addon-image@0.9.0`, delivering smooth anti-aliased airfoil curves, Cp distributions, polar plots, 3D VSP/CFD views, and Learn diagrams directly inside the browser canvas.
  - Unified all TUI visualization components (`AirfoilsTab`, `AnalysisTab`, `DesignTab`, `VSPTab`, `CfdFieldViewer`, `CfdMeshViewer`, `ChatTab`, `CommandMode`, `LearnOverlay`, `SnapshotGallery`, `FeaHistoryOverlay`, `KittyPlotImage`, `KittySceneImage`, `KittyWireframeImage`) and CLI `aerotui show` behind `isInlineGraphicsProtocol()`.
  - Added theme-matched dark canvas backgrounds (`Ctrl+T` reactive) and cell-grid tile clearing (`eraseTerminalCellRect` / `clearCellGridImage`) so switching tabs, opening modals, toggling display modes, or resizing leaves zero ghost image tiles.

### Fixed
- **Virtualized Scrollbars & Narrow `80×24` Layout Polish Across All Screens (#482):**
  - Replaced manual slice lists in `AirfoilBrowser` and `VaultTab` with virtualized native `<scrollbox>` containers (exact proportional thumbs, mouse wheel, track click, and thumb drag), added a scrollable messages viewport in `ChatTab`, set `focusable={false}` across all 32 `<scrollbox>` instances, and applied unified theme-reactive scrollbar styling (`themedScrollbarOptions()`).
  - Fixed narrow `80×24` clipping and footer overflow across `AirfoilsTab`, `AnalysisTab`, `DesignTab`, `VaultTab`, and `GitTab`.
- **Plot Axis Label Spacing & Runtime Polish (#483, #484):**
  - Clamped rightmost x-axis tick labels inside the plot buffer (`1.0` on `geom` plots no longer clips) and skipped colliding ticks on narrow drag polars (`CD` labels stay legible).
  - Raised `renderer.setMaxListeners(64)` in `App.tsx` to prevent `MaxListenersExceededWarning` PTY bleed-through when opening overlays.
  - Eliminated a redundant CRC buffer allocation in `encodePng`.

## [1.2.0] - 2026-12-19

### Added
- **SolidJS Reactive Theme Engine & 6 Curated Palettes (`src/config/theme.ts`, `src/config/loader.ts`):**
  - Live-reactive themes (`aero-dark`, `terminal-native` with transparent background for Ghostty/Kitty/Omarchy, `catppuccin-mocha`, `tokyo-night`, `gruvbox-dark`, and `light`) with `config.toml` persistence, `SettingsOverlay` live preview, `:theme [name]` command, and `Ctrl+T` cycling.
- **TUI Ergonomics & Laptop-Screen UX:**
  - Clickable `TabBar` tabs, clickable `StatusBar` chips (mode/panel toggle, engine cycle, ZEN badge, `:` command palette, `?` help), and clickable Analysis plot pills.
  - Progressive laptop-friendly `StatusBar` breakpoints keeping active airfoil and solver visible down to ~92–105 columns.
  - Context-aware per-tab panel titles (`Airfoils` / `Preview` / `Quick Metrics`, `Conditions` / `Polar Plots` / `Polar Summary`, etc.).
  - **Zen / Maximize mode (`z` / `:zen`)** expanding the center Main viewport to 100% terminal width with automatic `layoutEpoch` redraws for Kitty/Sixel plots and 3D viewports.
- **Live NeuralFoil vs. XFOIL Side-by-Side Validation (`Shift+V` in Analysis / `:validate`):**
  - Runs NeuralFoil and XFOIL at identical flow conditions (never substituting fallback estimates for XFOIL), overlays both polars across all charts, and reports RMSE $C_L$, mean $|\Delta C_D|$ in drag counts, $\Delta C_{L,\max}$, $\Delta(L/D)_{\max}$, NeuralFoil confidence, and agreement verdict.
- **Self-Contained Engineering Report Export (`e` → `report`, `:report [html|md|both]`, `aerotui report <airfoil>`):**
  - Generates offline single-file HTML5 engineering dossiers (zero external CDNs, print-ready CSS, inline SVG airfoil contour + 2×2 inline SVG polar charts, full polar table, optional NF-vs-XFOIL validation deltas, strict HTML escaping) and Markdown reports.
- **Closed-Loop Conceptual Sizing → OpenVSP 3D Wing Handoff (`v` in `:wing`, `:mission`, and `:screen`):**
  - Derives exact trapezoidal wing chords and airfoil `.dat` cross-sections, builds a 3D wing directly in OpenVSP (Python API or `vspscript`), or loads an honest parametric 3D wireframe preview in the VSP tab when OpenVSP is not installed.

### Changed
- **Upgraded OpenTUI runtime to `@opentui/core@0.9.19` and `@opentui/solid@0.9.19`** (Zig `0.17.1`, differential rendering, native `ScrollBox`, native streaming Markdown; zero CVEs across 239 resolved packages; upstream absorbed `#413` combining-grapheme joining, trimming AeroTUI's native patches to 2 minimal verified diffs).
- **Maintainability refactor:** extracted `AnalysisTab` and `AnalysisSettingsPanel` out of `src/tui/App.tsx` into `src/tui/tabs/AnalysisTab.tsx` (reducing `App.tsx` from 1,856 to 736 lines) and added shared reactive themed UI primitives in `src/tui/components/ui.tsx`.

### Fixed
- Resolved OpenTUI `0.9.19` `ScrollBox` `defaultFocusable` focus capture on `scrollX={false}` panels (`VaultTab`, `LearnOverlay`), microtask deferred focus in shared note editors (`SnapshotNoteEditor`, `VaultTab`, `LearnOverlay`), and `OutputBusy` buffer-lease races in golden frame captures.

## [1.1.0] - 2026-12-19

### Added
- **Conceptual aerodynamic design & sizing suite (CLI + 63 MCP tools):**
  - Mission-constrained airfoil screening (`aerotui screen` / `screen_airfoils`).
  - 3D finite-wing Prandtl Lifting-Line Theory (LLT) + ISO 2533 ISA flight loads (`aerotui wing` / `analyze_wing_llt`).
  - Breguet mission range/endurance & climb/ceiling sizing (`aerotui mission` / `analyze_mission_performance`).
  - Longitudinal static stability, neutral point, static margin & trim (`aerotui stability` / `analyze_longitudinal_stability`).
- **Expanded 2D CFD physics regimes (experimental / `diagnostic-only`, OpenFOAM Foundation + OpenCFD & SU2):**
  - `compressible-steady` (isentropic flow state, critical $C_p^*$, transonic shock detection).
  - `low-re-transition` (`kOmegaSSTLM`, Mack $N_{\text{crit}} \to Tu$, Langtry-Menter $\text{Re}_{\theta t}$, wall-shear transition extraction).
  - `unsteady-separated` (`PIMPLE` / dual-time stepping, transient discard, Hann-windowed Strouhal FFT, `"periodic"` convergence verdict).
- **Structured `500c` C-grid mesh generator (`cgrid.ts` v2)** with pre-solve mesh preview across all four 2D CFD regimes and quantitative geometry/mesh auditors (`wall-distance.ts`, `surface-smoothness.ts`, `su2-mesh-audit.ts`).
- **Windows VSPAERO native Win32 Job-Object supervisor** (`scripts/windows/vspaero-supervisor.c`) embedded into `aerotui-windows-x64.exe` and verified natively on `windows-latest` (#388).
- **Five-target release provenance & channels:** deterministic SPDX 2.3 SBOMs, canonical `release-manifest.json`, native archive/PowerShell installer smokes across `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-latest`, `macos-15-intel`, and `windows-latest`, plus rendered Homebrew, AUR, Scoop, WinGet, and nFPM DEB/RPM feeds (#425, #428).
- **Unified dependency catalog & async feature reports** covering all 48 dependencies across `aerotui doctor`, MCP `env_doctor`, and installers (#356).

### Changed
- **Chat tab graduated from `·dev` to Stable** with built-in OpenAI & Google Gemini providers, full workspace CFD/FEA/VSP context injection, `/context`/`/model`/`/tools`/`/export`/`/clear` slash commands, and native in-process tool calling with interactive approval UX.
- **OpenFOAM low-speed-steady preset upgraded to `low-speed-steady-v4`** (`SIMPLEC`, exact `wallDist`, `bounded Gauss upwind` on SA `nuTilda`), validated via a 3-grid OpenFOAM 14 study (`docs/cfd/v12-openfoam14-study-2026-12.md`).

### Fixed
- **OpenFOAM default tutorial convergence & OpenFOAM 14 compatibility** (#399): pressure convergence, `0/U` `[deg]` & `Ry` sign handling, and continuation recovery verified live (`state="converged"`, all trailing residuals `<= 1e-5`).
- **CFD capability probe runtime-identity cache hardening** (#390): SU2 and OpenFOAM probes snapshot on-disk file metadata (`dev:ino:mode:size:mtimeNs:ctimeNs`) before and after discovery/probing to invalidate same-version binary swaps and reject mid-probe mutations.
- **CalculiX FEA structural load transfer** (#371): validated against Euler-Bernoulli cantilever theory on full-span and half-span student wings.
- **Vim editor:** bounded huge counts and counted puts, and added grapheme-safe rendered-row `gg`/`G` motions for normal, visual, and operator modes.

## [1.0.0] - 2026-12-18

Initial public multi-platform release across Linux (`x64`/`arm64`), macOS (`arm64`/`x64`), and Windows (`x64`) with standalone compiled executables, `SHA256SUMS`, Ghostty-inspired GitHub Pages website, 0-CVE audited dependencies, structured C-grid CFD diagnostic mode, `aerotui doctor` grouped diagnostics, and the offline 21-module Learn curriculum.

## [0.5.2] - 2026-06-28

A polish + reliability pass over the in-development features (Chat / CFD /
FEA), plus a render-performance bump. These features are now functional
end-to-end and carry an "in development" marker.

### Added
- **CFD: save a run to the Vault** (`Shift+S`) as a one-point OpenFOAM polar,
  to keep + compare alongside XFOIL/NeuralFoil polars.
- **CFD: platform-aware OpenFOAM install guide** shown when none is detected
  (Arch/Ubuntu/Fedora/macOS/Windows); `r` re-checks after installing.
- **CFD: richer convergence** — a CD-convergence sparkline plus a
  "settled (last ⅕)" CL/CD spread readout (green when converged).
- **FEA: more materials** — Aluminium 7075-T6, fiberglass (GFRP), balsa.
- **"In development" markers** on the CFD and Chat tabs and the AeroTUI Cloud
  provider, so users know what isn't release-ready yet.
- **Programmatic examples (`examples/`)** for driving AeroTUI from Python, Go,
  TypeScript, Rust, Java, C, C++ and R via the CLI + `--json`.

### Fixed
- **Chat**: launch agents detached so OpenCode doesn't crash on `o`; render the
  streaming reply as markdown and fit tables to the panel; stop OpenCode's
  stderr status lines (`> build · …`) polluting the message; fix the garbled
  agent-list rows + make the description scroll with the action keys pinned;
  vim mode now needs a double-Esc to leave.
- **VSP FEA**: the structure now attaches to the **wing** (not the fuselage) —
  the real cause of "add rib does nothing / mesh never completes"; the shared
  session model is no longer empty after Create; part-add failures surface
  instead of a fake success; a bare-skin solve is guarded before it crashes
  CalculiX.
- **VSP wireframe**: rotation no longer paints solid cyan bars.
- **CFD**: async OpenFOAM detection + a loading screen (no first-load freeze);
  the run result and setup persist across tab switches; status-message
  feedback is now visible.
- **Git**: the in-terminal diff scrolls with the keyboard (j/k · g/G · PgDn).
- **Navigation**: cross-panel commands (e.g. VSP Create) auto-engage the centre
  panel; `h/l` is no longer stuck after `Esc`.
- **Security**: moved the VSP session model out of world-writable `/tmp`
  (CWE-59 / CWE-377).
- Normalized all line endings to LF.

### Changed
- **Render fps cap raised 30 → 240** (idle stays event-driven, so no CPU cost
  when nothing is animating).

## [0.3.2] - 2026-06-20

### Fixed
- **Release binaries now actually build and upload.** The self-hosted runner ran
  the `Release` / `Update Release Badge` jobs on the host while CI ran inside a
  root Docker container — so every tag failed `actions/checkout` with
  `EACCES … .git/index.lock` and published a release with **no binaries** (0.3.0
  and 0.3.1 carry no assets for this reason). All release workflows now run in the
  same `oven/bun` container, so checkout can clean the shared workspace and the
  cross-compiled binaries (linux/macos/windows × x64/arm64) attach to the release.
- **`createAirfoil` resolves any UIUC / classic airfoil, not just NACA.** It used
  to throw `Unknown airfoil specification` for famous sections like `clark-y` or
  `e423`. It now resolves the common classics from the in-memory embedded catalogue
  first (normalized id/name match, so `clark-y`, `clarky` and `Clark Y` all hit),
  then the seeded UIUC database — and a missing/unseeded database degrades to a
  clean "unknown" error instead of crashing with a raw `SQLiteError`.

## [0.3.1] - 2026-06-20

### Added
- **VSPAERO results plot as polars.** The VSP Analyze view renders a VSPAERO sweep
  as cyclable CL-α / drag / CM-α / L/D plots (`.` / `,`), like the airfoil polars,
  instead of a raw text table (shown once a run produces results).

### Fixed
- **Use a local OpenVSP install instead of asking to install it.** Detection only
  did `which vsp`/`which vspaero`, so a perfectly good local install (e.g. the
  OpenVSP Python package, which bundles `vspaero` in its own dir) read as "not
  found" and AeroTUI offered to install it. `checkVSPAvailability` now treats a
  working Python API as OpenVSP being available and detects the bundled `vspaero`,
  so the VSP tab shows **Available** + the Analyze view is usable (verified live
  with OpenVSP 3.46.0).
- **OpenVSP 3.46 API crashes in the VSPAERO run.** The embedded Python used
  `vsp.DEGEN_GEOM_ONE` and `vsp.VORTEX_LATTICE`, both removed in newer OpenVSP — so
  a run threw `module 'openvsp' has no attribute …`. Use `DEGEN_GEOM_CSV_TYPE` and
  the integer `AnalysisMethod` (0 = VLM). (A full VSPAERO *result* read-back for
  3.46 / VSPAERO 7.2.2 — which reorganised the results — is still in progress.)
- **`Shift+G` (jump to bottom)** now works in the airfoil browser, the shared list
  navigation, and the Chat tab — it arrives as `name:"g", shift:true`, so the dead
  `case "G"` never fired (same class of bug as the `Shift+S` fix).

### Changed
- **More cross-platform tests + testable platform helpers.** `openCommand` and
  `pythonExecutable` (core/paths) are now pure functions taking the platform, and
  `python-bridge` uses the latter. New cross-platform suite: macOS / Windows /
  Linux open + python commands, env-overridable data/export/vault dirs, ensureDir,
  findExecutable. 568 tests.

## [0.3.0] - 2026-06-20

### Added
- **OpenVSP install — GUI password dialog.** The AUR/sudo install used to prompt
  for the password on the terminal, which AeroTUI's alternate screen hides. It now
  routes sudo through a graphical askpass (a real ssh-askpass, else a zenity/kdialog
  wrapper) via `--sudoflags -A` + `SUDO_ASKPASS`, so a password **dialog box** pops
  up; it only falls back to a terminal prompt when no dialog helper exists. (Platform
  + package-manager detection — pacman/apt/dnf/brew, yay/paru — and on-open install
  detection in the VSP tab were already present.)
- **Terminal 3D wireframe.** Parse an STL mesh (the format OpenVSP exports) and
  draw it as a rotatable **braille wireframe right in the terminal** — AeroTUI's
  "never leave the terminal" answer to a 3D model view, no browser or GL window.
  `aerotui wireframe model.stl [--cols --rows --yaw --pitch]`. It's also a view in
  the **VSP tab — press `w`** for the in-terminal "3D Wireframe" (a demo wing until
  you load/export a model; arrows rotate it, drawn as a kitty image like the
  airfoil). For the full interactive 3D of an aircraft/wing, the VSP tab's `o`
  opens the OpenVSP GUI.
- **VSPAERO full flight-condition control + result polars.** The `vsp_run_vspaero`
  MCP tool now accepts **beta** (sideslip), **Reynolds** (ReCref) and reference
  **area/span/chord** — not just alpha/Mach — so an agent can drive VSPAERO across
  the full flight envelope; Reynolds flows through to the VSPAERO sweep script
  (`ReCref`). A new `vspPolarSpecs` adapter turns a VSPAERO alpha-sweep into the
  same CL-α / drag / CM-α / L/D polar views as the 2D airfoil polars. (The VSPAERO
  Analysis-tab plot rendering + a live run need OpenVSP installed to verify.)
- **Native in-terminal git diff + hunk (Git tab).** Press `d` to render the
  working-tree diff *inside* AeroTUI — colourised (adds green, dels red, hunks
  cyan), scrollable, `Esc` to close — with no subprocess taking over the terminal,
  so none of lazygit's redraw glitches. The old lazygit shell-out is replaced by
  `hunk` (a review-first diff viewer built on the same OpenTUI stack) on `g` when
  installed (`npm i -g hunkdiff`). New `docs/guides/GIT.md` explains what git is,
  the Git-tab keys, the CLI essentials, remotes/GitHub, `jj`, and tutorial links.
- **Save graphs per-project (`Shift+S`).** The current preview/plot is written as a
  timestamped PNG under the project vault (`<vault>/plots/`), kept (never
  overwritten) so graphs accumulate per-project and can be recovered. `w` still
  pops a view to a throwaway OS window; `Shift+S` persists it.
- **CDp drag-breakdown view.** A new polar view (in the Airfoils- and Analysis-tab
  cycles, labelled `CDp`) splits total drag into its pressure (CDp) and friction
  (CDf = CD − CDp) components vs alpha. Appears only when XFOIL provides CDp —
  NeuralFoil omits it.
- **Forced (tripped) transition.** `:set xtr <top> [bot]` forces boundary-layer
  transition at a given x/c on each surface (1 = free, `:set xtr free` resets);
  the trip flows through to XFOIL's VPAR. The current trip is shown in the
  Settings → N-crit section so its state is always visible.
- **Hinge-moment view.** After fetching Cp (`c`), a new `Ch` view integrates the
  flap load about a hinge (default 0.75c, set with `:hmom [hinge]`) to give the
  hinge-moment coefficient — XFOIL HMOM-style — and plots the moment-arm-weighted
  load distribution with `Ch` annotated.
- **Inverse-design Cp comparison.** Running MDES/QDES inverse design now draws a
  target-vs-achieved −Cp plot in the Design-tab preview (grey target, cyan/orange
  achieved upper/lower), so you can see how closely the redesign matched the
  target distribution — graph-paper style like the rest of the plots.
- **CPV pressure-vector view.** A new Airfoils-tab cycle view (after fetching Cp
  with `c`) draws the airfoil with a vector at each surface station, normal to the
  surface and scaled by -Cp — suction outward, pressure inward, upper cyan / lower
  orange — exactly like XFOIL's CPV. The vectors fan out at the leading-edge
  suction peak.
- **Full boundary-layer plot set.** The BL views (fetched with `Shift+B`) now
  cover every XFOIL BL output: skin friction Cf, shape factor H, kinetic-energy
  shape factor H*, edge velocity Ue/Vinf, displacement/momentum thickness δ*/θ,
  max shear coefficient Ctau, amplification ratio N (the e^N transition curve),
  and Re_θ. The optional ones (H*, Ctau, N, Re_θ) appear only when XFOIL
  populated them.
- **Plot views in the airfoil preview.** The center preview now cycles (`.` / `,`)
  through the airfoil and graph-paper plots of its analysis data — the polars
  (CL-α, CL-CD drag polar, CM-α, L/D-α, transition location Xtr-α, one curve per
  Reynolds), the boundary
  layer (Cf, shape factor H, H*, Ue, δ*/θ, Ctau, N, Re_θ), the section geometry
  (thickness + camber vs x/c), and the Cp distribution — each a crisp kitty
  image with gridlines, axis values, sub/superscript titles and a legend, built
  on a shared `renderGraphPaperPlot`. The active view is shown in the box title.
  Each plot also shows the airfoil section beneath it, and `.` / `,` work from any
  panel on the tab (no need to focus the centre first).
- **Polar plots on the Analysis tab.** Generating a polar lands you on the Analysis
  tab; its center view now cycles (`.` / `,`) from the data table through the polar
  plots (CL-α, drag, CM-α, L/D), drawn large with the airfoil section full-width
  underneath the graph, and `w` pops the active plot to a window. Comparison polars
  overlay on each plot, and the data-table view fills the rest of the panel with
  the airfoil section beneath the numbers (so it doesn't leave a void at larger
  window sizes). Also fixed the data table's column alignment — negative values no
  longer shift the columns sideways.
- **Plot-view tab bar.** Above the preview, a header per view (airfoil + each
  available plot — CL-α, drag, CM-α, L/D, Cf, H, δ*/θ, Cp) with the active one
  highlighted, so every view reads at a glance instead of blind-cycling to find
  one. Still navigated with `.` / `,`; only shown once there are plots to switch
  between.
- **Spawn a plot in its own window (`w`).** Any preview view (the airfoil or a
  plot) can be popped out as a PNG opened in your OS image viewer — cross-platform
  and compositor-agnostic (`xdg-open` / `open` / `start`), so plots can sit in
  separate windows next to the TUI. Uses a tiny built-in PNG encoder, so no
  external image tools are required.
- **Pressure (Cp) overlaid on the airfoil.** Fetching the Cp distribution now draws
  it XFOIL CPx-style directly on the airfoil image — the −Cp curves (upper surface
  cyan, lower orange, suction up) over the airfoil shape, in one crisp view —
  instead of a separate chart squeezed underneath. Graph-paper style: faint grid,
  axis values (−Cp on the left, x/c on the bottom), a Cp=0 line, a small legend,
  and proper sub/superscript labels (a tiny bitmap font with `_`/`^` markup, so
  it's "C_p" not "Cp"). Text mode still shows the ASCII Cp chart.
- **`aerotui doctor` now detects local AI backends.** It probes Ollama, llama.cpp,
  LM Studio and vLLM at their well-known ports (with fast timeouts) and reports
  which are running, so you can see at a glance what the Chat tab / local agent can
  use. Included in the `--json` output too.

### Fixed
- **Honest plot provenance + no fabricated aero values.** A data-provenance audit
  confirmed the plots/renderer are faithful (XFOIL parsers extract every field from
  real output; the graph-paper renderer maps real points with linear scaling). Two
  upstream issues are fixed: (1) the pure-TS thin-airfoil engine stamped results
  `source:"neuralfoil"`, so a plot could read as NeuralFoil while being analytical —
  it now stamps `"analytical"` (only the real Python ML bridge keeps `"neuralfoil"`),
  surfaced via an `analysisSourceLabel()` in the UI; (2) fabricated fallbacks reaching
  plots/exports are removed — analytical `Top_Xtr/Bot_Xtr` constant `0.1` → `NaN`
  (gaps), BL H-meter `2.5` → `N/A`, BL specs `?? 0` → `NaN`, and `CDp ?? CD*0.7` /
  `?? 0` in `.dat`/CSV/vault/MCP exports → `---`/blank.
- **Cross-platform parity gaps.** The NeuralFoil Python bridge used a hard-coded
  `/tmp` socket and `python3`; it now uses the OS temp dir and the platform's
  Python (`python` on Windows), and the bridge already falls back to a
  stdin/stdout subprocess where Unix sockets aren't available. The vault CLI's
  default workspace now goes through the central `core/paths` helper (override-
  aware via `AEROTUI_VAULT`/`AEROTUI_HOME`) instead of a hard-coded path.
- **opencode integration now actually registers AeroTUI's tools.** AeroTUI wrote
  its MCP server to `~/.config/opencode/mcp.json` in the Claude/`mcpServers` format,
  but opencode reads `opencode.json` with a different `mcp` shape — so the server
  was silently ignored and the agent couldn't call any AeroTUI tools. It now merges
  an `mcp.aerotui` entry into `opencode.json` in opencode's own format (preserving
  and backing up your existing config). Verified: `opencode mcp list` now reports
  `aerotui connected`, so the local agent can drive AeroTUI through opencode.
- **`install.sh` / `build-binary.sh` were CRLF and wouldn't run.** They had Windows
  line endings, so bash failed at the first line (`$'{\r'`) — the installer was
  effectively broken on Linux/macOS. Converted to LF and added a `.gitattributes`
  that forces LF for scripts and source, so it can't regress.
- **UIUC airfoils can now be analyzed.** The 1,600+ airfoils loaded from the
  UIUC database are stored without Kulfan/CST parameters, so analysis and polar
  generation threw "Airfoil must have Kulfan parameters". Kulfan is now fitted on
  demand from the coordinates at the analysis-service chokepoint, so every path
  (single-point, polar, CL-sweep) is covered. Surfaced by the deeper e2e drive.
- **Tutorial overlays are no longer hidden behind the airfoil preview.** The
  preview is a raw Kitty image that always wins z-order. The tutorial list is now
  suppressed while open, and the bottom tutorial banner is kept clear by shrinking
  the preview to sit above it.
- **Saving a polar to the vault no longer fails with "object can not be cloned".**
  `state.currentPolar` is a Solid store proxy, which `structuredClone` rejects; it
  is now `unwrap()`-ed before being persisted. The same guard is applied to
  airfoil selection.
- **One airfoil can now be compared at multiple Reynolds numbers.** The comparison
  set stored a live reference to `state.currentPolar`, so regenerating the polar
  mutated every prior entry in place and the dedup then rejected each new add — the
  comparison never held more than one. It now stores an unwrapped snapshot.
- **Inverse design (`i`) and the other Design-tab mode switches now work.** Two
  bugs: (1) `i`/`c`/`n`/`b`/`o` required the left GDES panel to be focused, so they
  did nothing from the preview/actions panel — they now switch mode from any
  Design-tab panel (and Esc exits a sub-mode from any panel too); (2) tab content
  was built by calling the tab function *inside* a memo, so any state a tab read
  recomputed the memo and re-ran the tab from scratch — pressing `i` reset the mode
  straight back to "modify". Tabs are now created untracked, so they keep their
  internal state.
- **Chart panels no longer drift sideways.** The ASCII charts (`renderLineChart`,
  `renderCpChart` — Cp distribution, CL-α, drag polar) used a *minimum*-width y-axis
  label, so larger or negative values widened the gutter and the plotted line
  "moved out from underneath" the axis. Labels are now a strict fixed width, so the
  plot stays aligned regardless of magnitude or sign. The airfoil image is also
  suppressed while a Cp distribution is shown, so the Cp chart isn't hidden behind
  it.

### Changed
- **Help + status bar cover everything.** The help overlay (`?`) now has a
  dedicated "Preview & Plot Views" section listing the cycle (`.`/`,`), window
  (`w`) and fetch keys (`p`/`c`/`Shift+B`) with the views each adds; the Tabs
  section is corrected to all seven tabs (the VSP tab was missing, numbers were
  off); and the Design tab lists inverse design (`i`). The status bar is now
  context-aware — on the Airfoils/Analysis tabs it shows the live preview keys.
- **`install.sh` sets up AI backends and self-checks.** Added an optional Ollama
  install step (any OpenAI-compatible backend works too) and a final
  `aerotui doctor` run so you immediately see what's installed and what's missing.
  VSPAERO ships with OpenVSP, which the script already builds/installs.
- **Cross-platform paths + binary detection.** Runtime `process.platform` checks
  now pick the right location per OS instead of assuming Linux. XFOIL / OpenVSP /
  VSPAERO detection uses `Bun.which` plus platform-specific install dirs (including
  `C:\Program Files\...` and `xfoil.exe` on Windows); `commandExists` uses `where`
  on Windows and `which` elsewhere; Python resolves to `python3` or `python`; and
  XFOIL's scratch files use the OS temp dir instead of `/tmp`. Centralised in
  `core/paths.ts` (`findExecutable`, `isWindows`) so there's one place that decides
  which path on which platform.
- **Exports go to a clear, configurable folder.** The TUI export dialog used to
  write to a relative `exports/` (wherever you happened to launch from). It now
  writes to `~/.aerotui/exports` (override with `AEROTUI_OUTPUT_DIR`), shows the
  full destination folder in the dialog, and reports the absolute path on success.
  Backed by a new cross-platform `core/paths.ts` (uses the OS home dir + path.join,
  so it works the same on Windows/macOS/Linux).
- **The polar comparison view is much clearer.** It's reachable with `c` from
  anywhere on the Analysis tab (not only the focused center panel), shows how many
  polars are being compared, and gives each polar a colour-coded CL-vs-α sparkline
  so several polars (e.g. one airfoil swept across Reynolds numbers) are visible at
  a glance.

## [0.2.3] - 2026-06-19

### Added
- **Global search (`Ctrl+F`)** — a Telescope-style fuzzy finder over the airfoil
  database and the tabs, reachable from anywhere; Enter jumps to the result.
- `CONTRIBUTING.md` — a contributor guide for students learning real-project
  development (curated vim/Neovim, git, and stack resources; an honest note on
  learning without leaning on AI).

### Changed
- README: replaced the feature bullet list with an honest status / maturity
  matrix, and moved the release process out of the README (maintainer-only).

## [0.2.2] - 2026-06-19

### Fixed
- **Analysis never hangs.** The default/auto and `neuralfoil` engines spawned the
  Python NeuralFoil bridge and, when the optional `neuralfoil` package was
  missing, waited 10s then threw — and the surviving Python child kept the event
  loop alive, hanging the CLI. The bridge now fails fast (3s) and kills the
  child, and both single-point analysis and polar generation degrade gracefully
  to the pure-TS estimation engine, so analysis always returns a result. The
  availability probe is cached (timeout paid at most once per process).

## [0.2.1] - 2026-06-18

### Added
- `aerotui doctor` — dependency/environment report (XFOIL, Python, NeuralFoil,
  OpenVSP, VSPAERO, Docker, build tools, …) with versions, install hints, `--json`.

### Changed
- **CI/release now run on a self-hosted runner** (no GitHub-hosted Actions
  billing). A single Linux runner cross-compiles every target (linux x64/arm64,
  windows x64, darwin x64/arm64) via `bun build --target=...` and publishes them.

## [0.2.0] - 2026-06-18

### Changed
- **Upgraded OpenTUI 0.1.78 → 0.4.1** (reworked compositor; all 7 tabs verified).

### Fixed
- **Airfoil previews**: image now sizes in terminal *cells* (kitty `c=`/`r=`) so
  it fills the box at any font/resolution, is centered (placement is unit-tested
  so it can't touch/cross the panel border), de-distorted (no more "raindrop"),
  and free of stale duplicates — across the Airfoils, Design, and command-palette
  previews.
- **Command palette** no longer tears: the visible-row count was hardcoded and
  overflowed the palette onto the status bar; it now derives from terminal height.
- **OpenVSP works for agents/MCP**: the Python bridge resolves a compatible
  interpreter by absolute path and propagates `LD_LIBRARY_PATH` (fixes silent
  failures in non-mise PATH contexts).

### Added
- e2e Hyprland screenshot harness (`scripts/e2e/render-capture.sh`) for visual
  regression testing.

[Unreleased]: https://github.com/sebishogun/Aerotui/compare/v0.2.3...HEAD
[0.2.3]: https://github.com/sebishogun/Aerotui/releases/tag/v0.2.3
[0.2.2]: https://github.com/sebishogun/Aerotui/releases/tag/v0.2.2
[0.2.1]: https://github.com/sebishogun/Aerotui/releases/tag/v0.2.1
[0.2.0]: https://github.com/sebishogun/Aerotui/releases/tag/v0.2.0
