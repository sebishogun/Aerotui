# AeroTUI Release Roadmap

- **Updated:** 2026-12-18
- **Current Release:** [`v1.0.0`](https://github.com/sebishogun/Aerotui/releases/tag/v1.0.0) (published across Linux x64/arm64, macOS arm64/x64, and Windows x64)
- **Website:** https://sebishogun.github.io/Aerotui/
- **Status:** Active work in progress — `v1.0.0` shipped; tracking `v1.0.x` → `v1.1` → `v1.2` → `v2.0`
- **Historical evidence:** [RELEASE_EXECUTION.md](RELEASE_EXECUTION.md) (Sep 2026 integration ledger), [ROADMAP.md](ROADMAP.md) (initial phases), [audit-2026-09.md](../security/audit-2026-09.md) (security ledger), and [oss-publication-checklist.md](../security/oss-publication-checklist.md) (public-repo gate).

---

## Product Boundary (Current `v1.0.x`)

AeroTUI ships as **one standalone executable** (`aerotui`) that runs the full Terminal UI, headless CLI, and 59-tool MCP server with zero Bun or source checkout required on the user's machine.

### Tier 1 — Stable
- **Airfoils:** 1,500+ UIUC airfoils in SQLite with fuzzy search, NACA 4/5-digit generator, Kitty/Sixel/ASCII preview with explicit scale labelling (`1:1` or vertical exaggeration badge).
- **2D Analysis:** Built-in analytical estimator out of the box, one-command managed **NeuralFoil** Python ML bridge (`aerotui neuralfoil install`), and **XFOIL** (polars, Cp, boundary layer, forced transition, inverse design, clean process-tree cancellation).
- **Design:** GDES-like sliders, git-versioned snapshots, lineage tree, side-by-side comparison, Figure Studio, and exports (`.dat`, `.csv`, `.plr`, `.xlsx`, `.py`, `.png`).
- **Vault, Learn & Git:** Persistent polar vault, 21-module offline aerodynamics curriculum (`Shift+L`), and native in-terminal Git diff viewer (plus optional `hunk`).
- **CLI & MCP:** Headless automation CLI and 59-tool stdio MCP server.

### Tier 2 — Beta / Experimental (usable, honestly badged)
- **CFD (OpenFOAM & SU2 — low-speed steady RANS):** In-process structured C-grid mesh generator (`cgrid.ts`), pre-solve mesh viewer, `potentialFoam` initialization, and in-terminal flow-field visualization. Runs clearly labelled **Experimental / Unqualified** (`diagnostic-only`) when a compatible local solver is detected, always reporting measured mesh quality, wall `y⁺`, residuals, and convergence verdicts.
- **OpenVSP + CalculiX FEA:** 3D geometry, VSPAERO, and wing structures on Linux/macOS where OpenVSP/CalculiX are installed.
- **Chat:** Multi-provider LLM (Anthropic, OpenAI, Gemini, Ollama, llama.cpp, LM Studio, vLLM) and AI CLI chat tab with full workspace context, slash commands, and interactive tool-call approval.

---

## Shipped Platforms (`v1.0.0`)

| Platform | Published Assets | Verification |
|---|---|---|
| **Linux x64 / arm64** | `aerotui-linux-x64`, `aerotui-linux-arm64`, `install-native-linux.sh` | Full test suite, compiled TUI/CLI/MCP PTY smoke, independent frozen reproducibility, native installer smoke |
| **macOS arm64 / x64** | `aerotui-darwin-arm64`, `aerotui-darwin-x64` | Native Apple Silicon `macos-latest` build with real Apple SDK + compiled CLI/doctor/analyze smoke |
| **Windows x64** | `aerotui-windows-x64.exe` | Native `windows-latest` build (System32 BSD `tar.exe`) + compiled CLI/doctor/analyze smoke |
| **Integrity** | `SHA256SUMS` | Strict `sha256sum --check --strict` verification prior to GitHub Release upload |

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
- [x] Wire deterministic SPDX 2.3 SBOM generation (`scripts/release/build-inputs.ts` + `generate-sbom.ts` + `assemble-release-manifest.ts`), canonical five-target native verification (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-latest`, `macos-15-intel`, `windows-latest`), and native archive/PowerShell installer smokes into `release.yml` (#428, #425 — ready for `v1.0.1` publication).
- [ ] Cut `v1.0.1` to publish verified five-target SPDX 2.3 SBOMs, `release-manifest.json`, and rendered package-manager feeds (`brew install sebishogun/tap/aerotui`, Arch AUR `aerotui-bin`).
- [ ] Submit AeroTUI to OpenTUI / `awesome-opentui` and `awesome-tui` community showcases.

### `v1.1` — User Acceptance, Windows Parity & Chat Graduation
- [ ] Run clean-machine student acceptance with 5 fresh users (`install → aerotui doctor → first polar → export → Learn`) and fix friction points (#426).
- [x] Verify Windows OpenVSP / VSPAERO supervised nested solver exit handling with a packaged Win32 Job-Object native supervisor (`scripts/windows/vspaero-supervisor.c`, embedded into `aerotui.exe` for `bun-windows-x64` and verified natively on `windows-latest` across CI & release matrices) (#388).
- [x] Unify complete dependency inventory and async feature reports across `doctor`, MCP `env_doctor`, installers (`src/integrations/deps/installer.ts`), and all 48 catalog dependencies including desktop OpenVSP GUI, X11 fonts, Python `pip`, all 8 AI providers with secret redaction, and C/C++ build libraries (#356).
- [x] Graduate the **Chat** tab from `·dev` to Stable (built-in OpenAI & Google Gemini providers, full-workspace CFD/FEA/VSP context injection, `/context`, `/model`, `/tools`, `/export`, `/clear` slash commands, and native in-process tool calling with interactive tool-call approval UX).

### `v1.2` — Scientific CFD Qualification & Structural Validation
- [ ] Inspect generated C-grid mesh over the selected airfoil before solving (#433).
- [ ] Fix sharp trailing-edge wall distance (#431), persistent leading-edge pressure ripples (#416), default tutorial pressure convergence (#399), SA residual stagnation / negative viscosity clipping (#376), and SU2 NaN mesh orthogonality (#340).
- [ ] Bind qualification evidence to immutable solver builds (#390), enforce wall-resolved SA acceptance (#351), pin reviewed `QUALIFICATION_IMAGE` + `GMSH_SHA256` in [cfd-qualification.yml](../../.github/workflows/cfd-qualification.yml), and graduate qualified `low-speed-steady` tuples in `support-manifest.json`.
- [x] Validate CalculiX structural load transfer and geometry-aware root constraints on full-span and half-span student wing models against Euler-Bernoulli cantilever theory (#371).

### `v2.0` — Expanded Physics, Signed Releases & Upstream OpenTUI Sync
- [ ] Additional CFD physics regimes: `low-re-transition`, `compressible-steady`, `unsteady-separated`, and 3D scale-resolving CFD.
- [ ] Apple Developer ID notarization (macOS), Windows EV code signing, and WinGet / Scoop / DEB / RPM package feeds.
- [ ] Evaluate upgrading `@opentui/core` / `@opentui/solid` (`0.5.9` → `0.9.x+`) once upstream incorporates our terminal-protocol & combining-character fixes, removing the custom Zig build step.
