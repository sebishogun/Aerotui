# AeroTUI v1.0 Release Roadmap

- **Updated:** 2026-12-18
- **Baseline:** `main` after PR #446 (`ecddbd06`), package version `0.7.2`
- **Status:** Preparing v1.0 release candidate
- **Historical evidence:** [RELEASE_EXECUTION.md](RELEASE_EXECUTION.md) (Sep 2026 integration ledger), [ROADMAP.md](ROADMAP.md) (initial phases), [audit-2026-09.md](../security/audit-2026-09.md) (security ledger), and [oss-publication-checklist.md](../security/oss-publication-checklist.md) (public-repo gate).

---

## Product Boundary for v1.0

AeroTUI ships as **one standalone executable** (`aerotui`) that runs the full Terminal UI, headless CLI, and 59-tool MCP server with zero Bun or source checkout required on the user's machine.

### Tier 1 — Stable in v1.0
- **Airfoils:** 1,500+ UIUC airfoils in SQLite with fuzzy search, NACA 4/5-digit generator, Kitty/Sixel/ASCII preview with explicit scale labelling.
- **2D Analysis:** Built-in analytical estimator out of the box, one-command managed **NeuralFoil** Python ML bridge (`aerotui neuralfoil install`), and **XFOIL** (polars, Cp, boundary layer, forced transition, inverse design, clean process-tree cancellation).
- **Design:** GDES-like sliders, git-versioned snapshots, lineage tree, side-by-side comparison, Figure Studio, and exports (`.dat`, `.csv`, `.plr`, `.xlsx`, `.py`, `.png`).
- **Vault, Learn & Git:** Persistent polar vault, 21-module offline aerodynamics curriculum (`Shift+L`), and native in-terminal Git diff viewer (plus optional `hunk`).
- **CLI & MCP:** Headless automation CLI and 59-tool stdio MCP server.

### Tier 2 — Beta / Experimental in v1.0 (usable, honestly badged)
- **CFD (OpenFOAM & SU2 — low-speed steady RANS):** In-process structured C-grid mesh generator (`cgrid.ts`), pre-solve mesh viewer, `potentialFoam` initialization, and in-terminal flow-field visualization. Runs clearly labelled **Experimental / Unqualified** when a compatible local solver is detected, always reporting measured mesh quality, wall `y⁺`, residuals, and convergence verdicts.
- **OpenVSP + CalculiX FEA:** 3D geometry, VSPAERO, and wing structures on Linux/macOS where OpenVSP/CalculiX are installed.
- **Chat:** Multi-provider and AI CLI chat tab (`·dev`).

### Explicitly Deferred to Post-v1.0
- Formal scientific CFD qualification tuples & cryptographic runtime-identity manifests (`support-manifest.json` entries).
- Additional CFD physics regimes: `low-re-transition`, `compressible-steady`, `unsteady-separated`, and 3D scale-resolving CFD.
- Apple Developer ID notarization & Windows EV code signing (v1.0 documents standard unsigned-binary run steps).
- Native Linux arm64 / macOS x64 acceptance and WinGet / Scoop / DEB / RPM package feeds (v1.0 ships GitHub Releases archives + `install.sh` / `install.ps1` first, then Homebrew tap & AUR).
- Windows VSPAERO supervised nested-exit verification (#388) and formal 5-student classroom acceptance trials (#426).

---

## Target Platforms for v1.0

| Platform | v1.0 Delivery | Verification |
|---|---|---|
| **Linux x64** | `.tar.gz` archive + `install.sh` | Full test suite, compiled TUI/CLI/MCP PTY smoke, native installer smoke |
| **macOS arm64** | `.tar.gz` archive + `install.sh` | Native `macos-latest` build + compiled CLI/TUI/MCP smoke |
| **Windows x64** | `.zip` archive + `install.ps1` | Native `windows-latest` build + compiled CLI/MCP smoke |

---

## Closable Checklist to v1.0.0

### Stage 1 — Land Ready Work & Clean House
- [x] Land PR #445 (XFOIL process-tree kill, cancellation, cache accuracy, dependency fixes).
- [x] Land PR #446 (structured C-grid mesh generator replacing Gmsh BL mesh + Dec 2026 audit patches).
- [x] Clean up stale local worktrees (`.worktrees/release-salvage`, `.worktrees/full-release`, `.worktrees/cfd-cgrid`) and close 77 already-merged GitHub issues.
- [x] Untrack root scratch files (`polar_figures.png`, `test-sixel.ts`) and stop embedding 16 MB of qualification `.msh.gz` fixtures in the release binary.

### Stage 2 — Make Every Shipped Surface Honest & Immediately Useful
- [x] Add `potentialFoam` flow-field initialization to owned OpenFOAM C-grid solves so medium/fine runs avoid uniform-start transients.
- [x] Unlock owned `low-speed-steady` OpenFOAM and SU2 runs in **Experimental / Diagnostic** mode when the solver is detected/operational, preserving honest `support: "diagnostic-only"`, wall `y⁺`, and convergence verdicts across TUI, CLI, and MCP.
- [x] Make `aerotui doctor` fast and scannable by default (concise summary + install hints, `--all` for the full 46-dependency matrix, `--json` unchanged).
- [x] Fix remaining short-window layout collisions in Design, Vault, and Git tabs (#345).
- [x] Label vertical thickness exaggeration explicitly on airfoil previews and add optional true 1:1 scale (#346).
- [x] Sync [README.md](../../README.md) with actual capabilities (compiled binary includes full TUI, current scale, clear 2-minute quickstart, honest Stable vs Beta matrix).

### Stage 3 — Working Release Pipeline & Public-Ready Security
- [x] Decouple [.github/workflows/release.yml](../../.github/workflows/release.yml) from the unconfigured `cfd-qualification.yml` gate while CFD is Beta.
- [x] Upgrade [.github/workflows/release.yml](../../.github/workflows/release.yml) to build native Linux (x64, arm64), macOS (arm64, x64), and Windows (x64) binaries + `SHA256SUMS` + native Linux installer with per-OS verification.
- [x] Triage the `gitleaks` false positive (`HelpOverlay.tsx:91`) in [audit-2026-09.md](../security/audit-2026-09.md) and confirm `bun audit` exits 0.
- [ ] Move untrusted `pull_request` CI off the self-hosted runner to `ubuntu-latest` before changing repository visibility from `PRIVATE` to `PUBLIC` (owner-authorized step).

### Stage 4 — Cut v1.0.0 (Owner-Authorized)
- [ ] Final full test suite, typecheck, lint, asset check, and compiled binary smoke pass on `main`.
- [ ] Owner reviews and approves flipping repository visibility to `PUBLIC` and setting repo description/topics/security settings.
- [ ] Tag `v1.0.0`, verify all release assets and installers against the published GitHub Release.
