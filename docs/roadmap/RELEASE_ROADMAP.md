# AeroTUI Release Roadmap

- **Updated:** 2026-12-19
- **Current Release:** [`v1.3.0`](https://github.com/sebishogun/Aerotui/releases/tag/v1.3.0) (offline `aerotui --web` browser terminal with 24-bit `@xterm/addon-image` pixel graphics parity, virtualized themed scrollbars across all screens, OpenTUI `0.9.19` / Zig `0.17.1`, reactive themes, Zen maximize, live NeuralFoil-vs-XFOIL validation, offline HTML+SVG reports, sizing-to-OpenVSP handoff, five-target native builds & SPDX 2.3 SBOMs)
- **Website:** https://sebishogun.github.io/Aerotui/
- **Status:** Active work in progress — `v1.3.0` ready; tracking external user acceptance, scientific CFD qualification, and `v2.0` signed releases
- **Historical evidence:** [RELEASE_EXECUTION.md](RELEASE_EXECUTION.md) (Sep 2026 integration ledger), [v12-openfoam14-study-2026-12.md](../cfd/v12-openfoam14-study-2026-12.md) (Dec 2026 OpenFOAM 14 3-grid & TVD SA study), [ROADMAP.md](ROADMAP.md) (initial phases), [audit-2026-09.md](../security/audit-2026-09.md) (security ledger), and [oss-publication-checklist.md](../security/oss-publication-checklist.md) (public-repo gate).

---

## Product Boundary (Current `v1.3.0`)

AeroTUI ships as **one standalone executable** (`aerotui`) that runs the full Terminal UI, headless CLI, and 63-tool MCP server with zero Bun or source checkout required on the user's machine.

### Tier 1 — Stable
- **Airfoils:** 1,500+ UIUC airfoils in SQLite with fuzzy search, NACA 4/5-digit generator, Kitty/Sixel/ASCII preview with explicit scale labelling (`1:1` or vertical exaggeration badge).
- **2D Analysis, Validation & Conceptual Sizing:** Built-in analytical estimator out of the box, managed **NeuralFoil** ML bridge (`aerotui neuralfoil install`), **XFOIL** (polars, Cp, boundary layer, forced transition, inverse design, clean process-tree cancellation), live **NeuralFoil vs. XFOIL cross-validation** (`Shift+V` / `:validate`), offline **HTML+SVG / Markdown engineering reports** (`:report` / `aerotui report`), plus **Mission Airfoil Screener** (`aerotui screen`), **3D Prandtl Lifting-Line Finite-Wing + ISO 2533 ISA Flight Loads** (`aerotui wing`), **Breguet Mission Performance & Climb/Ceiling Sizing** (`aerotui mission`), **Longitudinal Static Stability & Trim** (`aerotui stability`), and closed-loop **`v` push → OpenVSP 3D wing handoff**.
- **Design:** GDES-like sliders, git-versioned snapshots, lineage tree, side-by-side comparison, Figure Studio, and exports (`.dat`, `.csv`, `.plr`, `.xlsx`, `.py`, `.png`).
- **Chat:** Multi-provider LLM (Anthropic, OpenAI, Gemini, Ollama, llama.cpp, LM Studio, vLLM) and AI CLI chat tab with full workspace context, `/context`, `/model`, `/tools`, `/export`, `/clear` slash commands, and native in-process tool calling with interactive tool-call approval.
- **Vault, Learn & Git:** Persistent polar vault, 21-module offline aerodynamics curriculum (`Shift+L`), and native in-terminal Git diff viewer (plus optional `hunk`).
- **CLI & MCP:** Headless automation CLI and 63-tool stdio MCP server.

### Tier 2 — Beta / Experimental (usable, honestly badged)
- **CFD (OpenFOAM & SU2 — 2D RANS regimes):** In-process structured `500c` C-grid mesh generator (`cgrid.ts` v2), pre-solve mesh viewer, `potentialFoam` initialization, in-terminal flow-field visualization, and four selectable 2D regimes (`low-speed-steady`, `compressible-steady`, `low-re-transition`, `unsteady-separated`). Runs clearly labelled **Experimental / Unqualified** (`diagnostic-only`) when a compatible local solver is detected, always reporting measured mesh quality, wall `y⁺`, residuals, and convergence verdicts.
- **OpenVSP + CalculiX FEA:** 3D geometry, VSPAERO (with packaged Win32 Job-Object native supervisor on Windows), and CalculiX wing structures validated against Euler-Bernoulli cantilever theory.

---

## Shipped Platforms (`v1.1.0`)

| Platform | Published Assets | Verification |
|---|---|---|
| **Linux x64 / arm64** | `aerotui-linux-x64`, `aerotui-linux-arm64`, `.tar.gz`, `.spdx.json`, `install-native-linux.sh`, `install.sh` | Full test suite, compiled TUI/CLI/MCP PTY smoke, independent frozen reproducibility on both x64 & arm64, raw + archive installer smokes |
| **macOS arm64 / x64** | `aerotui-darwin-arm64`, `aerotui-darwin-x64`, `.tar.gz`, `.spdx.json` | Native Apple Silicon (`macos-latest`) and Intel (`macos-15-intel`) builds with real Apple SDK + compiled CLI & archive installer smokes |
| **Windows x64** | `aerotui-windows-x64.exe`, `.zip`, `.spdx.json`, `install.ps1` | Native `windows-latest` build + Win32 Job-Object VSPAERO supervisor smoke + PowerShell 5.1 & 7 installer smokes |
| **Provenance & Channels** | `release-manifest.json`, `SHA256SUMS`, `packages/` (Homebrew, AUR, Scoop, WinGet, nFPM) | Strict `sha256sum --check --strict` + canonical manifest verification prior to GitHub Release upload |

---

## Completed: `v1.0.0` Launch Checklist (Stages 1–4)

### Stage 1 — Land Ready Work & Clean House
- [x] Land PR #445 (XFOIL process-tree kill, cancellation, cache accuracy, dependency fixes).
- [x] Land PR #446 (structured C-grid mesh generator replacing Gmsh BL mesh + Dec 2026 audit patches).
- [x] Clean up stale local worktrees (including 23 GB `.worktrees/release-evidence/`) and close 79 already-merged GitHub issues.
- [x] Untrack root scratch files (`polar_figures.png`, `test-sixel.ts`) and stop embedding 16 MB of qualification `.msh.gz` fixtures in the release binary.

### Stage 2 — Honest Surfaces & Immediate Utility
- [x] Add `potentialFoam` flow-field initialization to owned OpenFOAM C-grid solves.
- [x] Unlock owned `low-speed-steady` OpenFOAM and SU2 runs in **Experimental / Diagnostic** mode (`support: "diagnostic-only"`), reporting wall `y⁺` and convergence verdicts across TUI, CLI, and MCP.
- [x] Polish `aerotui doctor` (grouped summary, install hints, `--all` flag, `--json` unchanged).
- [x] Fix short-window (80×24) layout collisions in Design, Vault, and Git tabs (#345).
- [x] Label vertical thickness exaggeration explicitly on airfoil previews and add optional true `1:1` scale (#346).
- [x] Rewrite [README.md](../../README.md) with project philosophy, visual step-by-step walkthrough, prebuilt install commands, 60-second onboarding, and honest Stable vs. Experimental status.

### Stage 3 — Public-Safe CI, Security & Website
- [x] Decouple [.github/workflows/release.yml](../../.github/workflows/release.yml) from unconfigured `cfd-qualification.yml` and build/verify Linux, macOS, and Windows natively.
- [x] Speed up native builds & CI (verified native cache, parallel isolated shards, fixed Bun 1.3.14 `stdin` EPIPE swallow in `process-runner.ts` and Windows System32 `tar.exe` in `native-opentui.ts`).
- [x] Migrate all 7 workflows off self-hosted runners onto GitHub-hosted `ubuntu-latest` / `macos-latest` / `windows-latest` with Node 24 40-char SHA pins and `actions/cache@v6.1.0`.
- [x] Launch Ghostty-inspired GitHub Pages site at https://sebishogun.github.io/Aerotui/ with **Built with OpenTUI / SolidJS / Bun** attribution.
- [x] Configure `.github/dependabot.yml`, enable Dependabot security updates, Secret Scanning, Push Protection, Private Vulnerability Reporting, and active branch protection ruleset on `main` (0 CVEs in `bun audit` and OSV.dev).

### Stage 4 — Public Cutover & `v1.0.0`
- [x] Flip `sebishogun/Aerotui` to `PUBLIC`, populate description/homepage/topics (`opentui`, `solidjs`, `bun`, `aerodynamics`, `xfoil`, `neuralfoil`, `openvsp`, `cfd`, `mcp`, `tui`).
- [x] Tag and publish [`v1.0.0`](https://github.com/sebishogun/Aerotui/releases/tag/v1.0.0) across all 3 operating systems (release run `50288276037`, closing #412, #413, #414).

---

## Next: Post-`v1.0.0` Roadmap

### `v1.0.x` — Polish, Distribution & Release Provenance
- [x] Merge Dependabot PR #452 (`@anthropic-ai/sdk` + `@types/three`) and keep `bun audit` + OSV.dev at 0 CVEs.
- [x] Switch README release badge to live shields.io GitHub Releases endpoint and remove direct-push tag trigger from `update-release-badge.yml` for protected `main`.
- [x] Wire deterministic SPDX 2.3 SBOM generation (`scripts/release/build-inputs.ts` + `generate-sbom.ts` + `assemble-release-manifest.ts`), canonical five-target native verification (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-latest`, `macos-15-intel`, `windows-latest`), and native archive/PowerShell installer smokes into `release.yml` (#428, #425 — shipping in `v1.1.0`).
- [x] Cut `v1.1.0` to publish verified five-target SPDX 2.3 SBOMs, `release-manifest.json`, and rendered package-manager feeds (Homebrew, Arch AUR, WinGet, Scoop, DEB/RPM nFPM).
- [ ] Submit AeroTUI to OpenTUI / `awesome-opentui` and `awesome-tui` community showcases (external PR).

### `v1.1` — Core Aero Features, Windows Parity & Chat Graduation
- [x] Ship core conceptual aerodynamic sizing suite across CLI (`aerotui screen`, `aerotui wing`, `aerotui mission`, `aerotui stability`) and 63-tool MCP (`screen_airfoils`, `analyze_wing_llt`, `analyze_mission_performance`, `analyze_longitudinal_stability`).
- [x] Verify Windows OpenVSP / VSPAERO supervised nested solver exit handling with a packaged Win32 Job-Object native supervisor (`scripts/windows/vspaero-supervisor.c`, embedded into `aerotui.exe` for `bun-windows-x64` and verified natively on `windows-latest` across CI & release matrices) (#388).
- [x] Unify complete dependency inventory and async feature reports across `doctor`, MCP `env_doctor`, installers (`src/integrations/deps/installer.ts`), and all 48 catalog dependencies including desktop OpenVSP GUI, X11 fonts, Python `pip`, all 8 AI providers with secret redaction, and C/C++ build libraries (#356).
- [x] Graduate the **Chat** tab from `·dev` to Stable (built-in OpenAI & Google Gemini providers, full-workspace CFD/FEA/VSP context injection, `/context`, `/model`, `/tools`, `/export`, `/clear` slash commands, and native in-process tool calling with interactive tool-call approval UX).
- [ ] Run clean-machine student acceptance with 5 external users (`install → aerotui doctor → first polar → export → Learn`) and fix friction points (#426 — requires external testers).

### `v1.2` — Scientific CFD Qualification & Structural Validation
- [x] Implement pre-solve structured C-grid mesh preview (`cgrid.ts` v2 `500c` farfield + `mesh-preview.ts` across all four 2D regimes) (#433 — kept open for manual desktop/student visual acceptance).
- [x] Fix OpenFOAM default tutorial pressure convergence & OpenFOAM 14 compatibility (#399 — closed & live-verified `state="converged"` with all 5 trailing-window residuals `<= 1e-5`).
- [x] Fix sharp trailing-edge wall distance (`wallDist` exact meshWave + `wall-distance.ts` auditor, #431), leading-edge Cp smoothness (`surface-smoothness.ts`, #416), SA residual stagnation / clipping (`low-speed-steady-v4` SIMPLEC + `bounded Gauss upwind` confirmed via controlled 3-grid & TVD SA study in [v12-openfoam14-study-2026-12.md](../cfd/v12-openfoam14-study-2026-12.md), #376), and SU2 NaN mesh orthogonality (`su2-mesh-audit.ts`, #340).
- [x] Harden solver capability probe caches against in-place binary replacement and mid-probe file mutation (`su2/discovery.ts` & `openfoam/probe.ts`, PR #470) and verify all 139 native Linux x64 runtime-capture tests (#390).
- [ ] Run pinned-image `linux-glibc-audit` qualification captures (`QUALIFICATION_IMAGE` + `GMSH_SHA256` in [cfd-qualification.yml](../../.github/workflows/cfd-qualification.yml)) with human review sign-off to graduate qualified `low-speed-steady` tuples in `support-manifest.json` (#390, #351).
- [x] Validate CalculiX structural load transfer and geometry-aware root constraints on full-span and half-span student wing models against Euler-Bernoulli cantilever theory (#371).

### `v2.0` — Expanded Physics, Signed Releases & Upstream OpenTUI Sync
- [x] Implement and live-verify (OpenFOAM 14, `diagnostic-only`) three additional 2D CFD physics regimes across OpenFOAM (Foundation + OpenCFD), SU2, CLI, MCP, and TUI: `compressible-steady` (isentropic state + shock detection), `low-re-transition` (`kOmegaSSTLM` / Mack $N_{\text{crit}}$ + transition detection), and `unsteady-separated` (`PIMPLE` / dual-time + transient discard & Hann-windowed Strouhal FFT) (PR #469).
- [ ] 3D scale-resolving CFD (`scale-resolving-3d` — intentionally deferred / disabled in catalog).
- [x] Wire automated WinGet, Scoop, Homebrew, Arch AUR, and nFPM DEB/RPM package-channel rendering into `scripts/release/render-packages.ts` and `release.yml`.
- [ ] Apple Developer ID notarization (macOS) and Windows EV code signing (requires external paid signing certificates & secrets).
- [x] Upgraded `@opentui/core@0.9.19` and `@opentui/solid@0.9.19` (Zig `0.17.1`, differential rendering, native `ScrollBox`, native streaming Markdown): upstream absorbed `#413` (`joinSegmentCallback` grapheme joining across rope chunks), and our two minimal verified patches (`0.9.19-terminal-negotiation.patch` + `0.9.19-release-strip.patch`) pass all 7 PTY profiles (`smoke-terminal-protocol.py --typed-combining --split-input`).
