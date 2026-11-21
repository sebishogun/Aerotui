# AeroTUI Full Release Roadmap

- **Updated:** 2026-11-16
- **Baseline:** `185af141b452d71ddc4f8ba0cf5813befe376954`, package version `0.7.2`
- **Overall status:** Development; not ready for a stable student release
- **Purpose:** Coordinate all remaining release work, including work previously done in worktrees. This is a roadmap, not evidence that a milestone has passed or authorization to publish.

The release is ready when a student on a clean supported machine can install one
executable, open AeroTUI, enable the tools needed for a chosen exercise, complete
that exercise, understand the result's limitations, and save or export it without
developer assistance. Installation, numerical correctness, presentation,
recovery, documentation, and distribution must pass together.

## 1. Source of truth and worktree reconciliation

This is the active release roadmap. [ROADMAP.md](ROADMAP.md) preserves the older
development timeline; its completed checkboxes are historical and do not certify
the current release. The following documents supply detailed implementation and
acceptance requirements:

| Document | How it is used |
|---|---|
| [Hybrid CFD design](../plans/2026-09-02-hybrid-cfd-native-release-design.md) | Existing CFD scope, scientific boundaries, native targets, and distribution decisions |
| [Hybrid CFD implementation plan](../plans/2026-09-02-hybrid-cfd-native-release-plan.md) | Detailed tasks 1–38; task mapping appears below |
| [Dependency installation handover](../plans/2026-09-03-dependency-installation-handoff.md) | Approved installer constraints and unfinished design work |
| [Private readiness/security plan](../plans/2026-09-01-private-oss-readiness-security-plan.md) | Audit procedure, remediation and private readiness requirements |
| [Security ledger](../security/audit-2026-09.md) | Findings and actual audit status |
| [Publication checklist](../security/oss-publication-checklist.md) | Separate public-release and runner-safety gate |

### Implementation progress after the baseline

Work resumed on November 15 in the preserved `.worktrees/full-release` checkout.
Its starting tree matches main `730924ac`; the previous handoff and all three
agent histories are recovered. Fresh dependency scanning found 40 advisories;
targeted dependency changes now pass `bun audit`, with canonical MCP schema
adaptation for patched Zod 4. A reproduced compact CFD Results keyboard-scrolling
defect is corrected with regression coverage. The current batch passes focused
MCP/CFD/security and terminal tests, typecheck, lint, Linux compilation and compiled
CLI/MCP/PTY smokes. The full local sharded suite passes **4,178 tests, 105 optional
skips and zero failures** across all 316 files. No scientific or
native non-host gate is promoted. See the November 15 execution entry for selected
readiness metrics, evidence, and remaining public-release blockers.

November16 adds scoped published0.7.2-to-development-build Linux x64 replacement
and actual raw-installer rollback. The published binary creates a six-file Vault
fixture; the new candidate and restored published binary reopen/list/export it
with identical data and all six files unchanged. Both executables report0.7.2;
default-path, SQLite/config and other saved-work migrations, native non-host and
full R7/R10 acceptance remain open. Independent cap architecture review recommends
developing fitted cap/collar patches next, but supplies no approved fourth grid.
Security inventory is838 pending/18 fixed/16 reviewed-clean out of872 paths.
Exact scope and evidence are in the November16 execution entries.

Further November16 checks accept the scoped default-path CLI→MCP Vault copy
and destination-preservation behavior, actual published schema2 catalogue
backfill with controlled student records, repeat/old-reader compatibility,
and unchanged resolved TOML configuration. They do not complete all structural
migrations, TUI/config dispatch, other versions/platforms, recovery or soak.
The next proposed cap step is a finite boundary-cut diagnostic; no transition
graph or fourth candidate is approved.

PR [#437](https://github.com/sebishogun/Aerotui/pull/437) merged the development
work into `main` at `c02c6c1f`. The owner requested wrap-up before the full CI run
completed; that run had failures and was cancelled. This was a development merge,
not release acceptance. PR [#442](https://github.com/sebishogun/Aerotui/pull/442)
then repaired the integration fixtures and nightly prerequisites, merging as
`cdc46bc4` after the full gate passed. Its tree exactly matches tested candidate
`ab4b51cb`. Work now continues on `fix/cfd-outer-join-432` in
`.worktrees/full-release`. The reconciliation below records the earlier baseline.

Full CI [34596599362](https://github.com/sebishogun/Aerotui/actions/runs/34596599362)
passes **4,165 tests, 116 optional skips and zero failures**, followed by the
installer, compilation and compiled CLI/MCP/PTY/native-installer smoke stages.
The tests retain all 316 files in eight sequential processes; production timeouts
and UI behaviour are unchanged. The real XFOIL/native-lifecycle job passes
188 tests, 101 optional skips and zero failures, and the separate managed
NeuralFoil installation and default-engine analysis job passes. Issues #438,
#439, #440, #441 and #443 are closed with their scoped evidence. Windows installer
artifact checks ran under PowerShell on Linux; they do not establish native
Windows acceptance, real prior-version upgrades or classroom readiness.
Scientific qualification still has zero accepted tuples; see the
[execution record](RELEASE_EXECUTION.md) for the evidence and remaining gates.

The following paragraphs preserve earlier implementation milestones; historical
suite results do not certify the current integrated candidate.

The owned OpenFOAM capability case now passes with recombined boundary-layer
cells and explicit fans at convex corners. All three regenerated canonical
meshes pass real Foundation 13 conversion and mesh validation without changing
the quality limits. This unblocks solver investigation; no support tuple has
been scientifically qualified. See the [execution record](RELEASE_EXECUTION.md)
for verification and remaining work.

Subsequent work verified complete solver histories and measured wall output,
fixed compact Help/navigation layouts with real-terminal screenshots, and passed
the complete suite at `4ee7a991` (2,980 pass, 10 skip, no failures). Owned
OpenFOAM now checks complete iteration evidence and exports verified final
snapshots, with real Foundation 13 coverage. These are implementation milestones;
near-wall mesh qualification, numerical qualification, unified installation, remaining
student workflows and the native release matrix are still open.

Recent local release work adds truthful VSP setup actions, persistent OpenFOAM
installation detection with installation/configuration invalidation, and
corrected CFD student guidance. Cached detection measured about 4 ms in a fresh
process; this is not a whole-app startup measurement. The long-path XFOIL failure
found by broad testing is corrected locally. The latest full terminal matrix
completed 72 captures, with a separate unobscured 160×50 Chat recapture recorded
in the execution log. Pixel comparison disproved the reported missing
glyphs (#365): the alleged broken and working title/footer regions are identical.
Chat first-run setup and agent/provider details now wrap and page by keyboard;
the guide names supported providers and their actual setup steps (#345/#372).
Populated Chat views and the other compact layouts still need acceptance.

Per-run wall-resolution acceptance now uses the measured final maximum y+
against the matched SA contract limit of 1, independently of convergence.
SU2 collects this evidence even with optional surface export disabled. Every
positive qualification-study run must pass the declared wall limit. Live coarse
Foundation 13 runs still exceed it (maximum y+ about 125.09), so mesh refinement,
reference accuracy, repeats and qualification remain open under #351.
Detailed tests and limitations are in the execution record.

A controlled Foundation 13 wall-refinement study produces a mesh with maximum
y+ about 0.827 and all existing mesh checks passing. The original scheme and
the initial limitedLinear advection trial fail turbulence-residual and
lift-stability criteria (#376). A subsequent isolated advection-gradient limiter
passes those criteria on this refined mesh: SA residual 9.62e-7, final lift span
0.000938 and maximum y+ 0.828. A fresh original-scheme run reproduces the earlier
failure with byte-identical force and wall histories. Numerical preset v3 adopts
the named gradient limiter while preserving the physical contract and all gates;
the experimental mesh settings have not been adopted. The normal coarse mesh
still fails residual and wall limits. Reference accuracy and qualification remain
open; this is a scoped convergence improvement.
The study exposed two local diagnostic fixes: Foundation's seconds-suffixed
iteration output now drives progress correctly (#374), and failed mesh checks
report the actual failed criterion (#375). The complete suite passes 3,305 tests,
with 11 skipped and no failures; scientific qualification remains open.

The standard executable build now uses the OpenTUI Solid build plugin (#377).
Previously it compiled successfully but failed to render the application. The
corrected Linux x64 binary opens in about 275 ms on the measured host, compared
with about 1.64 seconds for `bun run dev`. CI now opens the compiled TUI in an
isolated PTY and drives CFD/Help/quit. The maintained visual harness also has
`--layout-compiled`; its first full run completed all 72 captures. Native tests
on the other four targets remain R8 gates.

Owned runtime packaging now includes 1,811 declared files: UIUC data, Learn
images/equations, Python/socket helpers, the official OpenVSP installer helper,
CFD templates, canonical meshes and the support manifest (#378). Generation and
drift checks pin the files and private materialization verifies hashes and modes.
Fresh CLI search initializes the catalogue (#379); older databases backfill
missing entries without overwriting student edits. The combined compiled probe
verifies every asset and byte-identical Gmsh/Foundation/OpenCFD rendering outside
the source directory. Full suite: 3,332 pass, 11 skipped; live Foundation checks:
five pass. Real screenshots found stale Learn images and a squeezed compact
reader (#380); a real optional socket-helper probe found an uncleared startup
timer (#381). Learn display and navigation are now corrected locally with
focused interaction tests and inspected current-workspace screenshots. The
optional socket startup lifecycle is corrected locally (#381): 39 affected
tests pass, and a compiled real NeuralFoil probe retains its ready connection
beyond 20 seconds and exits in 0.77 seconds without the deliberate wait.
These measurements concern the optional bridge, not whole-app startup.
Generated MCP launch paths now use the installed executable (#383); source and
compiled launch tests pass without Bun on PATH, and both normal Linux x64
binaries complete real MCP initialization and coordinate export. Native platform
acceptance and complete student workflows remain open. Concurrent helper
publication now handles valid replacements and rejects symlinks even without
OS no-follow support; 60 repeated first-use checks pass. The PTY smoke's partial
status-bar false failure is fixed (#382). Consistent startup latency with the
full catalogue still needs acceptance; fresh-home observations varied from
about 410 to 845 ms in this session.

VSP tab entry no longer changes desktop preferences. Explicit GUI launches use
bounded asynchronous display checks, and generated launchers preserve literal
arguments without copying unrelated environment values (#361/#366). Native GUI
acceptance and the remaining compact layout defects still need completion.

The shared dependency report now has host and CFD adapters: PATH tools,
container-client/runtime evidence, NeuralFoil and activated OpenFOAM detection
and explicit verification, plus Gmsh mesh checks and SU2/ParaView version evidence.
OpenFOAM's owned readiness case requires finite numerical output (#367), and
SU2 support caching follows the current platform and manifest evidence (#368).
XFOIL and CalculiX now have private numerical verification checks as well.
Default XFOIL analysis follows executable changes between jobs, including
persistent-process replacement (#369). The public CalculiX solve now isolates
runs and requires successful exit with complete finite final results (#370).
Real shell and full VSP/mesh/solve checks pass; load transfer, root selection and
structural reference acceptance remain open under #371. OpenVSP and remaining
specialist dependency integration, TUI adoption and concrete install/activation
plans are still open under #356. CLI text/JSON and eager/lazy MCP doctor now
consume the shared bounded report, including NeuralFoil and explicit feature
verification. Cancellation reaches owned probes, including request ID zero,
empty-string IDs and client stdin closure (#384). Real compiled CLI/MCP checks
pass for NeuralFoil and the diagnostic OpenFOAM/Gmsh capability case. Cold
OpenFOAM detection now has sufficient time within the existing total report
deadline to populate its cache (#385). The corrected compiled first scan took
5.77 seconds; the next process reused unchanged cached facts and its full scan
took 503 ms. These are doctor timings, not TUI startup measurements. Presence, responding
runtimes, functional success and scientific qualification remain separate states.

### What was checked on 2026-09-06

- `git worktree list --porcelain` reports only the primary checkout on `main`.
- The repository's `.worktrees` and `.claude/worktrees` directories are empty;
  `.git/worktrees` is absent. No additional AeroTUI checkout was found in the
  searched development directories and common local agent worktree locations.
- The main reflog explicitly records `merge docs/hybrid-cfd-plan: Fast-forward`
  at `0af585e5`, followed by handover commit `185af141`. The former worktree's
  CFD contracts, orchestration, meshes, SU2 diagnostic backend, qualification
  runner and owned OpenFOAM templates are therefore already in this baseline.
- `worktree-agent-a34db7dcf04c3e432` is an ancestor of main. Other retained
  branches were checked with ancestry and `git cherry`, rather than assuming
  every branch with a different name contains missing work. There are no stashes.
- Two old branches have patches without exact equivalents: `chore/upgrade-all-deps`
  (three May commits) and `feat/docs-and-global-search` (two June commits).
  Global search already exists in main, and dependency versions have changed
  since May. Review their remaining intent before any selective port; do not
  merge their old dependency changes wholesale.
- Main is 23 commits ahead of the **locally recorded** `origin/main`. No remote
  fetch or push was performed for this roadmap; remote state is not certified.

This reconciliation does not claim to recover deleted, uncommitted work or to
inspect another machine. If another checkout is identified, inspect its status,
instructions, commit ancestry and diff, then update this section before
reimplementing overlapping work. Preserve unrelated work and do not prune or
delete branches as part of release planning.

## 2. Verified baseline and open blockers

This table records the initial inspection. Subsequent fixes and current evidence
are recorded in the progress section above and [release execution record](RELEASE_EXECUTION.md).

| Area | Evidence at this baseline | Release implication |
|---|---|---|
| Shared CFD infrastructure | Requests, results, lifecycle, geometry, mesh conversion, support gating and both backend adapters exist | Reuse this work; integration and live qualification remain |
| OpenFOAM installation | Foundation 13 activation at `/opt/OpenFOAM/OpenFOAM-13/etc/bashrc`; Gmsh, conversion tools and ParaView detected | Reinstalling OpenFOAM is not the current fix |
| Owned OpenFOAM case | Live probe fails mesh validation before solver launch: maximum non-orthogonality 88.65256712°, 1,237 severe faces, maximum skewness 17.78925421, 21 highly skew faces | Repair and prove the mesh before qualification |
| SU2 | Diagnostic adapter exists; the earlier design records an external reference sanity run | Locate/reproduce the installation; that historic run is not qualification of the generated AeroTUI case |
| Qualified support | Bundled support manifest has zero entries; generation check passes | No backend/preset/platform tuple is currently certified by that manifest |
| Qualification CI | Image and Gmsh digest inputs are `UNREVIEWED` | Scheduled qualification and dependent stable publication cannot pass as configured |
| Installers | Separate existing installers and package helpers; shared report omits CFD tools, Gmsh, ParaView and CalculiX | Unified installation/activation/verification remains unfinished |
| Public CFD surfaces | TUI and current public commands still use the older OpenFOAM tutorial workflow | New contracts and qualified selection have not been adopted end to end |
| CFD layout | Headless component renders at 80×24 and 120×40 show overlapping labels/values; small footer becomes garbled | Add direct CFD layout coverage and real-terminal review |
| Visual scripts | Two CFD checks still send tab key `8`; current CFD key is `5` | Repair navigation and assert the active tab before accepting screenshots |
| Native distribution | Current documented binary is a headless CLI; TUI needs the source/Bun path | Finish the single native TUI/CLI/MCP executable and platform smoke tests |
| Security gate | Ledger says in progress; inventory has 641 pending, 18 fixed and 6 reviewed-clean rows | Complete and reconcile the audit; pending rows are not confirmed vulnerabilities |
| Verification | Typecheck, lint and support check pass; 321 focused tests passed across CFD/dependency/release and rendering selections | Useful subsystem evidence, not a full-suite or native-platform pass |
| MCP verification | CFD Mach test's server initialization timed out in the combined run and when rerun alone with a 60-second timeout | Diagnose and close the test/startup issue; cause is unconfirmed |

The task history broadly reaches hybrid Task 18, but Task 18's live case is
blocked. Counting commits or completed scaffolding is not a percentage estimate
of release readiness. No full scientific qualification, full-suite pass, native
target matrix or fresh student acceptance run was established by this review.

## 3. Full release scope

The earlier suggestion of a low-speed-only first release is a possible staging
choice, not a change to the approved full CFD design. This roadmap includes the
full design. Internal candidates can prove low-speed CFD first; the stable
release must meet the declared support matrix below or explicitly revise its
scope before making release claims.

### Application and scientific scope

- All eight tabs have a defined, tested stable workflow: Airfoils, Analysis,
  Design, VSP, CFD, Vault, Chat and Git. Optional dependencies remain optional;
  their absence must leave a usable explanation and setup route.
- Section analysis includes analytical estimates, NeuralFoil and XFOIL, with
  truthful engine identity, limits, convergence and unknown-value handling.
- CFD includes OpenFOAM and SU2 as peer backends, steady low-speed RANS,
  low-Re transition where qualified, steady compressible RANS, unsteady
  separated-flow RANS, histories, surface data and optional volume export.
- Each selectable CFD combination requires its own evidence. A model unavailable
  on one backend stays visible and disabled with an exact reason. Every declared
  fidelity needs at least one qualified supported route; universal parity across
  all distributions is not assumed. Low-speed backend comparison requires both
  independently qualified backends and sequential execution.
- VSP covers geometry, VSPAERO and section transfer to 2D CFD. Structures cover
  the documented OpenVSP/CalculiX workflow with clear preparation/solve states.
- Scale-resolving 3D CFD remains disabled until a validated 3D mesh workflow
  exists. DNS remains out of scope. Experimental WebGPU is not required for the
  stable renderer; the CPU/text fallbacks must work.
- Chat requires a defined stable provider/tool workflow and actionable missing
  backend states. It must not require an AI account to use the engineering app.

### Platform and distribution scope

| Native application target | Required proof | Optional tools |
|---|---|---|
| Linux x64 | Matching native runner and clean installation | Verify routes for supported distro/package-manager families |
| Linux arm64 | Matching native runner, not just cross-compilation | Verify architecture-specific binaries or report unavailable routes |
| macOS x64 | Native smoke, signing and notarization requirements | Native packages/binaries first; verified container alternatives where needed |
| macOS arm64 | Same, on Apple Silicon | No assumption that x64 solver packages run natively |
| Windows x64 | Native startup, console restoration, installer and path tests | Native tools where available, Docker for Linux-only tools; do not provision/manage WSL2 |

Record exact OS releases, libc/CPU requirements, terminal versions and container
architectures during R0/R2/R8. These targets are application goals, not a claim
that every optional solver already has a valid route on every target. Existing
user-managed WSL use is separate from the native Windows support claim.

Distribution includes versioned direct archives, shell and PowerShell installers,
Homebrew, WinGet, Scoop, AUR binary packaging, DEB and RPM. All channels consume
the same immutable per-target application artifacts. Do not bundle optional
solvers or require students to build AeroTUI. Resolve stale npm/library metadata
explicitly; publishing an npm library is not a prerequisite of this native design.

## 4. Milestones, dependencies and tracking

Every milestone needs a named implementation owner and reviewer when scheduled.
Use `not started`, `in progress`, `blocked`, or `accepted`; an accepted milestone
links its exact tested commit, artifacts and review. No milestone below is
accepted merely because its implementation files exist.

| ID | Milestone | Current status | Depends on | Existing plan mapping |
|---|---|---|---|---|
| R0 | Reconcile work and freeze release contracts | Development integrated through #437; scope/upgrade contracts and ownership remain | — | All plans and handover |
| R1 | One dependency inventory and installation design | Shared report and CLI/MCP/TUI setup adoption implemented; remaining specialist adapters, feature prompts and installer consumers pending | R0 | Installer handover; hybrid Task 30 |
| R2 | Verified install, activation and repair routes | SU2/Gmsh and Foundation 13 selection/verification pass on Linux x64; real managed NeuralFoil installation/analysis and XFOIL checks pass; remaining managed routes and native targets remain | R1 | Installer handover |
| R3 | Working meshes and qualified low-speed CFD | Zero qualified tuples; revised wake spacing passes its inner screen, but body/wake-to-exterior joins still fail quality/reconstruction; reference/grid/repeat acceptance remains | R0; usable solver environments | Hybrid Tasks 9–20 |
| R4 | Qualify remaining declared CFD fidelities | Not qualified | R3 | Hybrid Tasks 21–24 |
| R5 | One CFD workflow across TUI, CLI and MCP | Shared workflow, mesh preview and exact mesh reuse merged; full acceptance, saved-case mesh view and mesh-viewer desktop checks remain | R1, R3; R4 for full matrix | Hybrid Tasks 25–30 |
| R6 | Student workflow and correct rendering | First-run exercises and scoped layout fixes have local interaction/capture evidence; full journeys and terminal/platform acceptance remain | R1, R5 contracts | Hybrid Tasks 28–29 plus product work |
| R7 | Whole-application reliability and persistence | Full integrated CI and compiled smoke pass at #442; all-tab live, actual prior-version upgrade and soak acceptance remain | R0; final R2/R5/R6 integration | Hybrid Task 38 plus all-tab coverage |
| R8 | Native executable and owned runtime assets | Linux executable/assets and TS7 migration verified locally; matching native Windows/macOS/ARM and editor acceptance remain | R0 | Hybrid Tasks 31–33 |
| R9 | Close security and supply-chain audit | 872 inventoried paths: 842 pending, 18 fixed, 12 reviewed-clean; scans, licenses/transitive inventory and final reviews remain | Starts after R0; final review after code freeze | Security Tasks 6–17 and publication checklist |
| R10 | Reproducible release artifacts and channels | Linux archive/installer lifecycle and package generation implemented; other native channels, full provenance, signing and release gates remain | R8, R9; fresh qualification for final gate | Hybrid Tasks 34–36 |
| R11 | Docs, classroom acceptance and release candidate | Guides and trial protocol prepared; zero student trials, final documentation and candidate soak remain | R2–R10 | Hybrid Tasks 37–38 |
| R12 | Authorized publication and maintenance | Not started | R11 and owner release authorization | Publication checklist |

The critical scientific sequence is **R0 → R3 → R4 → R5 → R11**.
Installation is **R0 → R1 → R2 → R11**. Native packaging is
**R0 → R8 → R10 → R11**. Begin R8's native-startup feasibility work and R9's
audit early. UI design and tests can develop against the shared contracts while
real solver evidence is collected. That permits independent work without
labeling unqualified cases supported.

## 5. Detailed work and exit criteria

### R0 — Reconcile work and freeze release contracts

- [ ] Record disposition of any newly located worktree and the two unmatched
  historical branches; preserve existing fixes rather than restarting them.
- [ ] Establish the release integration baseline and revalidate the remote
  relationship before a later authorized push.
- [ ] Name the exact application platforms, solver/version/platform support
  targets, stable Chat behavior and package-channel owners.
- [ ] Define the supported data/config upgrade path from `0.7.2`; choose the
  eventual release version after scope is agreed, without bumping it now.
- [ ] Assign an owner, reviewer and evidence location to every milestone.

**Exit:** One release scope and integration baseline, no unexplained overlapping
work, and a testable feature/platform contract. Old worktree paths in detailed
plans are historical; use a valid fresh checkout when implementation resumes.

### R1 — One dependency inventory and installation design

Selected design: a declarative catalog with integration-specific probe,
install and verification adapters behind one planner/executor. The comparison,
complete inventory, evidence model and delivery sequence are recorded in the
[unified installation design and plan](../plans/2026-09-06-unified-dependency-installation.md).
The catalog, immutable report/collector, host/CFD/scientific adapters and CLI/MCP
adoption are implemented under #356; TUI setup adopts the report under #392.
OpenVSP Python geometry and VSPAERO now
share runtime evidence with the actual bridge and have private operational
checks. Standalone VSPScript now verifies an owned wing save/reload through its
actual executable (#408). OpenFOAM field setup now verifies fresh surface and
volume pressure/velocity export using the owned model case (#409); native
Foundation 13 validation is recorded in the execution ledger. Desktop OpenVSP,
fonts, libraries and provider adapters,
feature prompts and remaining installer consumers/routes remain pending.

- [x] Compare that design with independent installers behind a common interface
  and a package-manager-only abstraction; record the chosen design and plan.
- [x] Inventory NeuralFoil/Python, XFOIL/fonts, OpenVSP/Python API/VSPAERO/vspscript,
  OpenFOAM, SU2, Gmsh, ParaView, CalculiX, Docker/Podman, supported AI providers
  and CLIs, Git and actual Git-tab helpers. Include build tools only for routes
  that need them.
- [x] Adopt one asynchronous, bounded report in CLI and MCP doctor, including
  NeuralFoil in text and JSON and explicit feature/verification/deadline options.
- [x] Adopt the shared feature report in TUI setup with explicit verification,
  keyboard feature selection and cancellation/shutdown ownership (#392).
- [ ] Adopt that report in feature prompts and remaining post-install verification;
  complete specialist adapters. The cold inspection budget is corrected (#385).
- [ ] Model separate states: missing, detected, activation required, incompatible,
  broken, operational and scientifically qualified. Describe affected features
  and the next useful action; do not turn a mesh failure into “install OpenFOAM”.
- [ ] Search explicit configuration, app-managed locations and relevant managed
  Python/conda environments before PATH-only absence claims. Do not execute
  arbitrary binaries from untrusted search locations.
- [ ] Represent install plans as structured argv/download/privilege/destination
  steps. Show route, size, estimated work and activation changes before consent.

**Exit:** Inventory/report parity tests cover every integration and unsupported
platform; planning performs no installation; opening tabs never installs tools.

### R2 — Verified install, activation and repair routes

- [x] Add the existing Foundation 13 CLI selection route with read-only preview,
  owned model/field verification, atomic activation and failed-update preservation
  (#410). Doctor/backend/legacy async detection share the selected tools and
  invalidate cached facts across processes. Native acceptance covers Linux x64,
  Foundation 13 and Gmsh 4.15.2; other install/platform routes remain open.
  See the [OpenFOAM setup guide](../guides/openfoam-setup.md).

- [x] Adopt the same OpenFOAM route in TUI setup and field setup (#410), with
  editable activation/solver/Gmsh paths, complete plan review, explicit apply and
  failed/cancelled-update preservation. Session shutdown owns cleanup. Scoped
  layout tests and one real compiled workspace-1 session cover both compact and
  larger layouts; temporary windows/processes are verified closed afterward.

- [x] Extend compatible case paths to tutorial capability checks, tutorial solves
  and legacy VTK export (#411). Compiled Linux x64/Foundation 13 acceptance covers
  spaces, apostrophes and Unicode in app/case/temp paths; the 100-step diagnostic
  remains correctly unconverged. Other native family/platform acceptance remains
  part of the installation matrix.

- [x] Implement the existing SU2/Gmsh CLI route with read-only exact-plan preview,
  a private real solver check, atomic selection, failed-update preservation and
  shared doctor/backend resolution (#391). Native acceptance is Linux x64,
  SU2 8.5.0 and Gmsh 4.15.2; this does not close managed distribution,
  other native targets or scientific qualification. See the
  [setup guide](../guides/su2-setup.md).
- [x] Adopt the same existing SU2 route in TUI setup with exact-plan review,
  failed-replacement preservation, retry and cancellation. Real compiled app
  checks and relevant compact/standard screenshots pass on Linux x64 (#392).
- [ ] Implement native package or official binary first, Docker next, source
  build last. Offer only routes whose exact architecture and version are tested.
- [ ] Pin compatible downloaded artifacts/images and verify hashes; preserve
  package-manager signature checks. Record installed versions when repository
  packages cannot be immutably pinned, then apply compatibility checks.
- [ ] Add safe extraction, download interruption handling, disk-space checks,
  private staging, atomic promotion and rollback of app-owned installations.
  Do not “roll back” by removing pre-existing system packages.
- [ ] Activate tools through AeroTUI configuration and child environments.
  Preserve shell profiles and unrelated installs. Resolve current install-guide
  conflicts around shell-profile edits and Windows WSL provisioning.
- [ ] Verify actual operations after installation: imports, executable versions,
  required subtools, a bounded capability smoke and a usable viewer launch path.
  A zero package-manager exit code alone is insufficient.
- [ ] Support cancel, retry, repair, re-detect, an already-installed route and an
  unsupported-route explanation. Cancel the full process tree and release locks.
- [ ] For containers, verify daemon readiness, image architecture, mounts, file
  ownership, paths with spaces, resource limits, cancellation and result export.
- [ ] Test fresh install, repeated install, interrupted update, denied elevation,
  unavailable network, corrupt downloads, low disk space and version mismatch.
  Separate application uninstall from optional explicit user-data removal.

**Exit:** Each advertised feature/platform route completes install → activate →
smoke → report-ready in a clean environment, with tested recovery and no shell
editing. General setup and feature-specific setup use the same plans.

### R3 — Working meshes and qualified low-speed CFD

The fresh 620,809-cell fine study completed all 9,000 iterations with exit zero
inside its fixed five-hour budget. All 16 inputs remained unchanged. Residual,
force-stability, wall-resolution and the three diagnostic lift/drag reference
checks pass (#351/#376). The original 4,500-step convergence failure and the
separate continuation's deadline failure remain retained. Medium-to-fine changes
in CL/CD/CM are +0.00051041 / +0.000024965 / -0.000060508. CL and CM reverse
direction across the three levels, so ordinary monotonic extrapolation is not
established. The coarse result also retains its documented continuation caveat.
The subsequent [surface assessment](../architecture/cfd-surface-assessment.md)
reproduces native force/moment components from exported fields on all three
levels and compares pressure against the pinned experiment. Persistent
leading-edge ripples are tracked in #416. The denser-geometry control completed
4,500 fresh iterations but failed all three force-stability limits. Its wall
geometry error and pressure ripples decrease, while the unconverged pressure
station RMSE worsens. Actual wall and volume mesh counts also change, so it
establishes neither converged geometry sensitivity nor an accuracy improvement.
The paired fixed-mesh continuation with equation relaxation 0.5 suppresses the
growing oscillation and passes the final-100 criteria; the unchanged 0.7 control
fails. The subsequent fresh 0.5 run completed all 9,000 iterations but failed
all three predeclared final-1,000 force-stability limits; low residuals did not
establish convergence. Potential-flow initializers were also rejected. Saved
field comparisons now locate the strongest velocity/turbulence drift near the
upper trailing edge and wake. An independent wall-distance audit found a
125.106% localized distance overestimate (#431). Mesh-wide wall-face correction
removes that extreme but still fails the separately declared distance criterion
with a 1.1665% maximum error. A serial nearest-face diagnostic now passes the
independent distance check, with maximum relative error below 8e-11 on this mesh.
Its paired 300-step RANS test changes endpoint coefficients by less than 4e-7;
both runs still fail lift stability. This result does not establish wall distance
as the dominant cause of the drift. The method is maintained investigation code;
production activation, native packaging and broader geometry/parallel acceptance
remain open. The subsequent SIMPLEC-only comparison leaves lift drift essentially
unchanged. Joint pressure/U/SA relaxation 1/0.9/0.9 develops force oscillations
and clipping; retaining SA 0.5 with U 0.9 diverges and exits with SIGFPE. All
failed evidence is retained, with original inputs unchanged and native groups
gone. Subsequent local Euler/PIMPLE cases at Courant 0.5 and 1 complete without
clipping but fail force stability; Courant 1 has persistent force oscillation.
Returning their snapshots to the original steady operator changes CD by more
than 0.0001 in one sweep, and pressure residuals still fail after 20 sweeps.
No tested acceleration setting justifies a fresh run. Direct saved-state balance
checks confirm larger local defects in the LTS states. Manufactured and independent
face checks identify severe affine-gradient error and adjacent cell-volume jumps
up to 321.71 at the outer trailing-edge layer/fan junction (#432). A pressure-only
least-squares switch diverges and is stopped by its existing sentinel; it is not
promoted. Repair the specifically located mesh transition while preserving measured
geometry accuracy, then repeat spatial and complete CFD acceptance. No runtime is qualified.
Original Ladson moment
tables supply a pressure-only comparison, with unknown uncertainty and source
discrepancies retained. Reviewed grid/geometry uncertainty, pressure/moment
acceptance, fresh repeats and perturbations remain required. No production mesh
preset or support entry is promoted.

- [x] Reproduce the owned OpenFOAM probe failure with retained diagnostic output.
  Fix the generated mesh's near-wall/trailing-edge/topology quality; keep mesh
  quality requirements intact rather than weakening checks to pass.
- [ ] Repair the newly identified sharp-edge layer/fan grading defect (#432).
  The vertex-only candidate passes generic mesh checks but worsens the inner
  fan join and is rejected. Repair both joins/topology and validate adjacency
  grading before further solver acceptance; see the surface assessment.
  The native tail's downstream defect joins long thin quadrilaterals to triangles
  up to 1,127 times smaller. Address tail spacing/transition topology; simply
  refining those exterior triangles cannot repair this size jump.
  A uniform streamwise coordinate map fixes that selected ratio but distorts
  taller outer rows (89.50° non-orthogonality) and is rejected. The next transition
  must accommodate both streamwise and normal spacing, with the full mesh checked.
  A replacement 385,632-cell wake-block prototype now preserves every body wall
  cell and passes native mesh quality. The whole-mesh volume ratio drops to
  23.81, but inner-wake and quad/triangle reconstruction screens still fail.
  It is diagnostic evidence, not a production generator or qualified CFD tuple.
  Passing the original mesh-quality gate did not establish affine reconstruction
  accuracy on the denser-geometry control. Preserve surface accuracy, explicitly
  version changed identities, and repeat the intended mesh family and CFD checks.
- [x] Preserve actionable mesh failure details through probe/report errors; the
  current generic model-probe failure hides the useful cause.
- [ ] Cover symmetric and cambered profiles, supported trailing edges, angle and
  force-axis conventions, invalid geometry and coarse/medium/fine meshes.
- [x] Pass a bounded live Foundation 13 owned case, including model load, solver
  start, finite outputs and verified final surface/volume artifacts. Other
  OpenFOAM families remain unaccepted and need separate live validation.
- [x] Enforce the matched SA wall-resolution limit on every result and every
  positive qualification-study run, preserving convergence and coefficient
  evidence separately. Missing/excessive measured y+ cannot qualify (#351).
- [x] Locate and verify an existing corrected SU2/Gmsh pair through the shared
  CLI/TUI setup route (#391/#392), and pass the AeroTUI-generated diagnostic
  case. Managed distribution, wall resolution and scientific qualification
  remain open; keep external reference sanity results separate.
- [x] Correct SU2's non-finite mesh-statistic error classification (#340),
  preserving rejection and actual solver-divergence/interruption precedence.
  The fresh retained case has verified topology and markers.
- [x] Validate the versioned SU2 source correction (#340): finite per-point mesh
  metrics, rotated/sheared controls, invalid-geometry rejection, identical
  solver outputs and passing host-native AeroTUI integration. The managed
  artifact/activation route, wall resolution and qualification remain open.
- [x] Require content identity and retained per-run capture evidence in the
  qualification contract (#390); separate same-version builds in manifest v2
  and reject unknown identity. This does not establish live runtime collection.
- [ ] Complete native runtime collection and bind current qualification
  eligibility to it (#390), including replacements and setup/cache invalidation.
  An opt-in Linux collector preserves solver output,
  owns process cleanup and hashes original userspace mmap backing files. Its
  optional held launch verifies the initial executable/interpreter and records
  the exact managed transformation. The optional shared-thread-group profile
  now captures real two-thread SU2 shutdown with byte-identical outputs, including
  a corrected stale ptrace-stop race. Process-tree coverage, normalized execution
  identity, accepted managed layouts and normal application integration remain
  open; all native probes remain diagnostic-only.
- [ ] Pin reviewed qualification environments and replace `UNREVIEWED` inputs.
  Retain raw logs, mesh metrics, solver settings, hashes and summaries.
- [x] Preserve unknown reference uncertainty and observed experimental spread
  separately (#394). Require an approved, checksum-linked assessment of the
  exact bounds and tolerances; legacy unreviewed records cannot qualify.
- [x] Bound estimated grid error on every selectable mesh (#395) using the exact
  coefficient budgets. Keep unknown assessments explicit and reject legacy
  evidence without them; a monotonic trend alone cannot qualify a family.
- [x] Isolate and version the SA advection-gradient correction (#376), with a
  fresh unchanged baseline and refined-mesh residual/force/wall acceptance.
  Normal coarse meshes still fail residual and wall limits; mesh-family adoption,
  reference accuracy and other OpenFOAM families remain unaccepted.
- [ ] Qualify each backend independently against reference data: symmetry,
  forces/moments, pressure/surface evidence, residual and force convergence,
  near-wall resolution, mesh refinement/GCI where applicable, repeatability,
  perturbations and negative cases. Predeclare tolerances and reference provenance.
- [ ] Compare backends sequentially using matched geometry and reference
  quantities. Agreement between two solvers does not replace reference evidence.
- [ ] Independently review passing evidence, generate supported entries and
  prove that a newer failing qualification blocks the affected release claim.

**Exit:** Low-speed supported tuples have reviewed, reproducible evidence and a
working installed-to-exported-result path. Diagnostic cases remain distinct.

### R4 — Qualify the remaining declared CFD fidelities

- [ ] Low-Re transition: implement only available compatible models; validate
  transition/surface data and treatment of unknown transition positions.
- [ ] Compressible steady flow: validate Mach, thermodynamics, boundary
  conditions, reference scales, convergence and suitable benchmark cases.
- [ ] Unsteady separated flow: validate time integration, transient removal,
  sampling windows, statistics, timestep refinement and mesh sensitivity.
- [ ] Persist timestep, turbulence/transition model, discretization and sampling
  provenance so results can be interpreted and reproduced.
- [ ] Show unsupported backend/fidelity combinations with exact disabled reasons;
  maintain the explicit 3D scale-resolving and DNS boundaries.

**Exit:** Every declared fidelity has a reviewed supported route and every
selectable combination resolves to passing evidence. Removing a planned fidelity
from the release is an explicit scope decision, not an unmarked skipped gate.

### R5 — One CFD workflow across TUI, CLI and MCP

- [ ] Add an interactive preview of the actual generated mesh over the selected
  geometry before solving ([#433](https://github.com/sebishogun/Aerotui/issues/433)).
  Include authentic cell edges, zoom/pan, wall-layer and trailing-edge close-ups,
  available measured quality, mesh-identity caching/invalidation, and useful
  terminal fallbacks. Existing OpenFOAM field rendering does not satisfy this.
  Validate changed UI with focused workspace-1 interaction/screenshots and close
  the owned window afterward.
  The shared real-cell/edge reader is implemented and checked against three
  native meshes. Cancellable worker loading and content-identity caching are now
  implemented (359,493 cells: 1.589 s cold / 80 ms warm on this host), with a
  compiled parser check and bounded worker resources. Pre-solve preparation,
  model overlay, zoom/pan/edge close-ups, relative grading colours, braille and
  geometry/settings/setup invalidation are now implemented locally. The 86
  affected tests, TypeScript and Linux build pass. Focused screenshots remain
  pending: the first desktop attempt stopped on a workspace change and closed
  its owned window/processes. Exact preview-to-solver artifact reuse is now
  wired through points, sweeps and comparisons; both native conversions and
  OpenFOAM `checkMesh` pass on the same 26,894-cell preview without remeshing.
  The reuse checkpoint passes 253 affected checks. Retained-result mesh viewing
  and native cross-platform viewport acceptance remain open. See the
  [mesh preview architecture](../architecture/cfd-mesh-preview.md).
  #436 checks valid native and million-cell inputs under an isolated two-CPU /
  2 GiB loader cap, including cancellation and the compiled worker. Large-read
  cleanup now reduces idle worker memory while retaining cache/array ownership.
  This is parsing acceptance on Linux, not full-TUI memory or CFD qualification.

The CLI now adopts shared backend/preset selection, sequential comparison and
bounded result summaries (#397 / Task 26). Its compatibility coefficient check
retains the explicit diagnostic scope fixed under #396. Routine preset listing
uses cached dependency detection and scoped qualification evidence, while explicit
execution rechecks support. MCP now uses the shared selection and result contracts,
forwards cancellation through VSP extraction and CFD cleanup, and exposes bounded
summary/history/artifact resources in eager and lazy modes (#398). Source and
compiled protocol checks pass, including original-URI validation and preserved
legacy resources. Generic section-engine routing now has a local shared CFD implementation: explicit
SU2 requires a qualified steady tuple, and OpenFOAM retains its tutorial diagnostic.
Point and sweep consumers preserve completion/convergence/support and cancellation.
Task 27 now also exposes generic SU2 schemas and bounds multi-point replies to
64 KiB, with a 64-point request limit and complete result-ID retention. All batch
conditions are checked before any solve. The dedicated CFD tab now uses the shared
controls and run ownership, preserves field viewing and Vault evidence, and
renders separate completion/convergence/support verdicts. Focused native TUI
solve, cancellation and screenshot checks pass locally (#403/#406). The TUI retains
completed result IDs on later comparison failure or cancellation (#405). CLI
comparisons now also persist each result before the next backend, retain partial
text/JSON output and preserve signal-specific exit codes (#407).
Zero installed CFD configurations are qualified; these
command forms do not override the scientific gates. See the [CLI guide](../guides/cfd-cli.md).

A real compiled MCP tutorial run completed and published readable result resources,
but its default 2,000 iterations left pressure above the declared convergence
limit (#399). A fresh native repeat reproduces its coefficients exactly and now
retains all 2,000 residual samples, including energy and turbulence equations,
plus raw solver logs (#400). The response correctly reports completed/unconverged.
Continuation and tighter linear-solver trials have not established stable pressure
acceptance; defaults and numerical controls remain unchanged. Model-aware
convergence now assesses every required tutorial equation over 100 consecutive
final iterations, preserving missing evidence and rejecting lucky final dips (#400).
Native-output replay and compiled MCP readback agree on the new failure reasons.
A reliable student completion/recovery path remains open under #399.
This tutorial is separate from the owned SA refinement family.

- [ ] Migrate state, generic engine types, commands and MCP handlers to the
  neutral request/result/support contracts. Preserve documented compatibility
  commands through an explicitly described tutorial diagnostic path.
- [ ] Derive backend/fidelity choices, versions, disabled reasons and defaults
  from the shared report and support manifest. Never silently switch backend,
  fidelity or requested physical conditions.
- [x] Keep ordinary automatic section analysis from escalating into CFD (#401):
  ordinary engines only in routing, config/session restoration, settings and
  cache readback. Explicit SU2/shared-result routing is implemented locally;
  generic MCP SU2 and dedicated CFD-tab adoption are also implemented locally;
  partial-comparison and full release acceptance remain open.
- [ ] Show separate completion, convergence and qualification verdicts, including
  residual/force failure reasons and result provenance before accuracy claims.
- [ ] Replace hardcoded model titles and “CFD done” success summaries where they
  conceal the actual model or unconverged state. A broad coefficient range check
  must not read like full scientific validation.
- [ ] Implement bounded progress/log/resource access, sequential comparison,
  cancellation, partial-run handling and case retention/export contracts.
- [ ] Ensure input changes invalidate stale results and cancel obsolete work;
  tab changes, overlays and concurrent MCP access cannot publish another run's
  results into the current view.
- [ ] Diagnose the reproducible MCP initialization timeout, capture child stderr,
  verify protocol startup in both modes, and fix the owning lifecycle or harness
  issue without hiding it with repeated timeout increases.

**Exit:** Equivalent TUI/CLI/MCP requests have equivalent validation, solver,
results and provenance; invalid requests launch no solve; terminal/protocol
state is restored after all exit paths.

### R6 — Student workflow and correct rendering

- [x] Restore tutorial picker keyboard ownership, keep every course/prerequisite
  reachable inside compact layouts, and preserve the active course on picker
  close (#393). Setup/tutorial composition is also verified (#392). These scoped
  checks do not accept the remaining all-tab or classroom workflow.
- [x] Implement a first-run exercise chooser with basic section analysis, CFD,
  aircraft/structures and optional AI paths, offline previews/lessons, scoped
  setup choices, persisted dismissal and `:start` reopening (#422, local).
  The basic example uses the built-in analytical engine without downloads.
- [ ] Accept each chosen exercise's complete installation/repair route (R2)
  and student workflow. Install only what that exercise needs; learning and
  example inspection must remain available before optional setup.
- [ ] Keep airfoil, Reynolds number, angle, relevant Mach/speed, backend and
  fidelity understandable in the CFD workflow; remove the dependency on changing
  Reynolds number in another tab. Explain linked quantities and units.
- [ ] Provide qualified presets and put numerical tuning under Advanced while
  keeping both backend and fidelity visible. Changing a preset must visibly
  change the actual conditions, not merely its label.
- [ ] Keep stage, elapsed time, useful progress and Cancel visible during work;
  put raw solver logs behind a details action. Indeterminate progress must not
  be presented as a fabricated percentage or promised completion time.
- [ ] Provide result interpretation, a clear quality verdict, reference context,
  save/export actions and a recoverable next step after failure.
- [ ] Fix 80×24 and 120×40 overlaps through real responsive layout: scroll or
  reflow advanced controls and collapse secondary panels when necessary. At
  smaller sizes show a useful minimum-size state. Keep key actions reachable.
- [ ] Verify 80×24, 100×30, 120×40 and 160×50; resize repeatedly during loading,
  results, editing and overlays. Test keyboard-only navigation, mouse interaction,
  focus ownership, wrapped help, long paths, Unicode and supported themes.
- [ ] Check field aspect ratio, airfoil alignment, legends/units, colour scale,
  pressure/velocity labels, clipping, glyph density, streamlines, export and
  redraw after rotation/resize. Never display a misleading synthetic field as
  a solver result.
- [ ] Exercise Kitty, Sixel and text/ASCII fallback; ensure fallback output is
  useful and does not show a misleading “graphics unavailable” message over an
  active graphic. CPU rendering must suffice on systems without WebGPU.
- [ ] Repair visual scripts to derive/assert current navigation. Add direct CFD
  layout/interaction tests plus reviewed real-terminal captures from release
  binaries; a non-empty image or encoder test does not prove good appearance.

**Exit:** A beginner completes setup → example → result → explanation → export
without hidden controls or corrupted layout on the supported terminal matrix.

### R7 — Whole-application reliability, data and performance

| Workflow | Required end-to-end acceptance |
|---|---|
| Airfoils | Search, generate/import, inspect and select; bad/empty coordinates fail clearly |
| Analysis | Single point, polar, Cp/BL, comparison and export; actual engine and nonconvergence are explicit |
| Design | Modify, undo/redo, snapshots and inverse workflow; edits invalidate stale analyses |
| VSP | Create/load, edit, save, VSPAERO and section transfer; fresh subprocess calls preserve session state through serialization |
| Structures | Materials/loads, mesh, CalculiX solve, result display and export; edits invalidate stale results and units remain correct |
| CFD | Qualified examples, custom geometry, cancellation, comparison, field export and reopen |
| Vault | Save/list/load/update notes/export, restart and recover; CLI/MCP/TUI see the same data |
| Chat | Configure a supported provider, message/stream/cancel, preserve history and safely handle tool actions; no provider is an actionable state |
| Git | Open a repository, inspect status/diffs, documented edit/stage workflows and helper absence; no accidental destructive action |
| Learn/help | Offline exercises, equations/diagrams, notes and contextual help; instructions match actual controls |

- [ ] Prove config, SQLite, workspace and saved-result migrations from supported
  earlier versions; backup/recovery, interrupted writes and downgrade limitations
  are explicit. Upgrades preserve student work and do not overwrite foreign data.
- [ ] Exercise read-only paths, Unicode/spaces, missing dependencies, process
  crashes, cancellation, rapid tab/input changes and repeated launch/quit.
- [ ] Bound memory/output/disk retention, classify errors and preserve useful
  diagnostics without leaking credentials or corrupting terminal output.
- [ ] Run the full isolated test suite and appropriate live integration jobs;
  required solver jobs fail if their dependencies are missing rather than skip.
  The 2026-09-07 baseline reached its 15-minute deadline after 3,623 passing tests
  and five obsolete OpenFOAM-only call-site assertions. #418 replaces those
  assertions with actual CLI dispatch/interruption checks for both CFD backends;
  the complete run at `cb8239e7` finished with 4,003 passes, 105 skips and one
  failure in a spawned warm-cache reader's three-second test guard. #419 gives
  the cache lookup its own stricter 1.5-second report deadline after imports,
  with a separate bounded process lifetime and tree cleanup. All 24 detection
  tests pass; delayed-start and missing-cache controls confirm the distinction.
  The complete run at clean `c6f5c83d` now passes: 4,004 tests, 105 optional
  skips, zero failures, 255,654 assertions. Subsequent #420/#421 focused checks
  make explicitly enabled Gmsh/SU2 prerequisites fail instead of skip and verify
  the real mixed boundary-layer mesh and its repeat digest. Real SU2 smoke
  routes also pass. These diagnostic checks do not replace qualification or
  the remaining native jobs; the optional skips remain explicit.
  The later complete run at `ddd9ee87` passes 4,027 tests with 105 optional skips
  and no failures. That remains historical full-suite evidence: subsequent
  packaging, compiler and mesh changes have focused checks and still need a
  fresh final-candidate full run.
- [ ] Measure startup/time-to-interaction, search, resize, representative solver
  work, parsing and large-data export on named hardware. Revalidate the targets
  in the historical roadmap; do not carry old “achieved” timings into a new claim.

**Exit:** All documented stable workflows pass on their declared platforms,
student data survives upgrades, and no unresolved release-blocking lifecycle,
data-loss or correctness defect remains.

### R8 — Native executable and owned runtime assets

- [ ] Migrate developer/CI checking to stable TypeScript 7 (#427). The isolated
  [investigation](../plans/2026-09-08-typescript-7-investigation.md) passes 7.0.2
  after removing `baseUrl` and making path substitutions relative, with a local
  median improvement from 7.29 s to 1.20 s. The release worktree now pins 7.0.2,
  resolves the compiler peer declarations, and passes fresh Linux frozen/lifecycle
  installation, full checking at two CPUs / 2 GiB, FFI, Bun/Solid build and compiled
  CLI/MCP acceptance. Native Windows/macOS/ARM64 installation and actual editor
  acceptance remain; contributor migration instructions are available.
- [ ] Complete stripped native artifact acceptance/reproducibility (#414).
  Linux x64/ARM64 and Windows x64 raw executables now reproduce across fresh
  frozen installs of one commit, with the upload candidates checked against both
  rebuilds. macOS, native platform execution and signed/archive proof remain.

- [ ] Deliver supported terminal keyboard/Unicode negotiation (#412). A pinned
  native candidate passes 109 terminal tests, seven PTY capability profiles and
  a Linux TUI smoke. Automatic dependency/build integration now includes both
  corrections and passes local Linux acceptance; remaining target acceptance is
  still pending. See `patches/opentui/README.md`.
- [ ] Deliver the decomposed-character input correction (#413). The native
  candidate passes focused/editor/history/view tests, 14 PTY typing/profile
  combinations and one real compiled Kitty input check. Ordinary install/build
  paths now include the correction with verified caching and embedded-library
  digests. Remaining native target acceptance and macOS SDK provisioning are pending.
- [ ] Prove native OpenTUI/Solid startup early on the host, then all five targets;
  resolve the JSX/preload/native-addon boundary before committing to packaging.
- [ ] Inventory and embed or safely materialize owned assets: Python bridges,
  templates, meshes, database/learning resources, fonts/images as applicable and
  every other runtime file currently located via the source tree.
- [x] Add deterministic asset generation and drift checks (`assets:generate`, `assets:check`).
- [x] Route generated MCP configuration, agent context and validation through the
  running executable in compiled builds (#383). Source and compiled launch
  acceptance passes on Linux x64; the remaining native targets are still gated.
- [ ] Validate materialization on every native target: private
  cache paths, hashes, permissions, symlink rejection, concurrent materialization
  and cleanup without changing caller CWD. Linux tests pass, including a symlinked
  data-prefix shape; that does not substitute for native macOS/Windows acceptance.
- [ ] One `aerotui` opens the TUI with no command and preserves CLI/MCP modes.
  Test stdin/stdout separation, signals, terminal restoration, version/help and
  machine-readable doctor output.
- [ ] Run outside the repository, with no Bun or source checkout installed,
  without optional solvers, then with selected integrations. Test extraction or
  installation into paths containing spaces and non-ASCII characters.
- [ ] Build and smoke on matching native runners for Linux x64/arm64, macOS
  x64/arm64 and Windows x64; cross-compilation alone does not close this gate.

**Exit:** Every declared target passes release-binary TUI/CLI/MCP and asset
smokes in a clean environment, with recorded minimum platform requirements.

### R9 — Close security and supply-chain audit

- [ ] Reconcile the inventory with the final source tree; audit new
  installer, mesh, solver, native-runtime and release code as it lands.
  The scoped [#434](https://github.com/sebishogun/Aerotui/issues/434) fix bounds
  mesh records before expansion and validates node declarations before allocation.
  Parser-wide review and the remaining audit inventory are still pending.
  The [mesh file ownership review](../security/mesh-file-ownership-2026-09.md)
  closes six scoped source reviews and records the #435 unpublished-preview
  cleanup fix; worker/parser resource and native platform checks remain open.
- [ ] Finish each pending review with evidence and disposition. Revalidate
  historical fixes; triage scanner candidates without equating every match to
  a vulnerability. Resolve reachable confirmed defects before gate closure.
- [ ] Cover subprocess arguments and generated scripts, downloaded archives,
  case/storage paths, local IPC, imported data, resource bounds, terminal escape
  injection, provider secrets and optional AI/tool permissions.
- [ ] Run bounded dependency and redacted history/working-tree secret scans with
  pinned tool identities; record the exact revision and triage results.
  The #428 compiled-input inventory and pinned Syft normalizer are integrated
  into archive assembly, provenance, checksums and public verification;
  the executable-only scan misses bundled packages. Native transitive inventory,
  compiler external-import interpretation and license review remain open.
  Schema-valid SPDX alone does not close this
  gate; see [artifact inventory](../guides/release-artifact-assembly.md#compiled-dependency-inventory-428).
- [ ] Obtain the independent cross-cutting reviews required by the existing audit
  plan and close the private readiness ledger with no unexplained pending rows.
- [ ] Prepare the public CI transition before visibility changes: untrusted PRs
  on isolated ephemeral runners, no access to persistent self-hosted state or
  release credentials, pinned actions and least-privilege tokens.

**Exit:** Private readiness is accepted with current evidence; public CI and
publication controls are prepared and separately verified before public access.

### R10 — Reproducible release artifacts and package channels

- [ ] Build versioned archives from one clean candidate commit with deterministic
  inputs. Raw Linux x64/ARM64 and Windows x64 executable identity is proven by
  independent source exports/frozen installs of `48d85bd8`; the maintained checker
  also rejects changed upload candidates. Deterministic single-executable archive
  assembly, candidate metadata/checksums and bounded verification are implemented
  under #425; see [local artifact assembly](../guides/release-artifact-assembly.md).
  Two builds from `eb6ede87` produce identical Linux x64 archives/metadata; native
  archive extraction/version/catalogue acceptance passes in clean Debian. This
  uses one checkout/dependency tree and does not replace the independent frozen
  source build gate. #428 adds the actual compile input graph and a reproducible,
  schema-validated SPDX generator; the Linux prototype includes 18 contributing
  package identities, Bun, AeroTUI and two embedded OpenTUI libraries. The public
  builder now acquires the pinned scanner and emits inventory/SPDX/provenance
  assets with checksum and semantic binding checks. Five scanner archive formats
  pass extraction/digest checks; matching-host execution beyond Linux x64 remains.
  Two clean `fce81de8` Linux x64 candidate builds produce identical six-file asset
  sets; public/native verification and clean Debian version/catalogue acceptance
  pass. Five malformed candidate sets fail through the public CLI. These builds
  share dependencies and do not replace independent frozen source rebuilds.
  Complete native transitive coverage, the other targets,
  trusted native receipts and canonical full release manifest/build provenance.
  Keep signing/notarization metadata separate from reproducibility comparisons
  where those operations introduce nondeterministic data.
- [ ] Render shell/PowerShell installers and Homebrew/WinGet/Scoop/AUR/DEB/RPM
  definitions from that manifest. Binary packages consume released bytes and
  never rebuild from a mutable branch or bundle optional solvers.
  The main shell installer now consumes manifest-selected Linux/macOS archives without
  Bun/Python/jq, validates archive and executable bytes, and preserves the existing
  atomic activation/repair/rollback/uninstall lifecycle. Clean Debian Linux x64
  acceptance passes with two actual archived candidates and a preserved student
  data sentinel. macOS BSD commands, Mach-O targets and a Bash 3.2-compatible
  timeout/cleanup path are implemented; Linux command-contract controls pass on
  modern Bash and actual Bash 3.2.57. Those mocked Mac controls do not accept a
  native Mac. The standalone PowerShell installer is now generated from maintained
  C# 5/.NET 4.8-compatible helpers and a PowerShell 5.1 wrapper. Artifact controls
  pass in Linux PowerShell, including the retained actual Windows executable;
  Windows ACL, native execution, replacement/recovery and PowerShell 5.1 runtime
  acceptance remain open under #425 / Task 35. See the
  [Windows installer guide](../guides/native-windows-installation.md).
  All six package channels now render from one validated manifest; WinGet/Scoop
  official schemas and byte/version/architecture parity checks pass. The pinned
  nFPM builder validates candidate evidence and packages exact archived executable
  bytes into local DEB/RPM candidates. See the
  [package channel guide](../guides/package-channels.md) for controls and the
  remaining native channel, dependency/license and publication requirements.
- [ ] Verify hashes, archive paths, exact target selection, private temp cleanup,
  atomic replacement and repeated installs. Package-manager channels own their
  update lifecycle; no silent executable self-replacement. The raw-executable
  Linux installer now has scoped clean Debian x64 install/replacement/rollback/
  repair/uninstall evidence (#425). Canonical archive/header/hash controls and
  manifest validation pass for the archive installer. Live download acceptance
  and other native targets remain; see the
  [native installer guide](../guides/native-linux-installation.md).
- [ ] Prepare required signing/notarization identities, attestations and protected
  publisher environments. Fail stable publication when mandatory credentials,
  signatures, reviewed inputs or immutable public download URLs are absent.
- [ ] Gate releases on the candidate's native smokes, full checks and fresh
  qualification for every advertised CFD tuple; a newer failing evidence run
  must block stale-success publication.
- [ ] Test install, upgrade, uninstall-with-data-preserved and rollback from
  packaged artifacts. Document package-feed ownership, rollback/yank procedures
  and what requires reinstalling or requalifying optional dependencies.

**Exit:** The candidate's exact bytes and all package definitions verify locally
and on native runners; publication is a separate controlled final action.

### R11 — Documentation, classroom acceptance and release candidate

- [ ] Update README, setup, CLI/MCP APIs, architecture, support tables and help to
  the implemented behavior. Generate Learn pages from `src/learn/content/` and
  replace stale screenshots and unsupported accuracy/performance claims.
- [ ] Provide short guided exercises: first section polar, first qualified CFD
  example, interpreting a failed convergence verdict, wing-to-section analysis,
  saving/reopening work and producing a report figure/data export.
- [ ] Explain analytical/ML/panel/RANS/VSPAERO/FEA differences, 2D versus 3D,
  uncertainty and validation in language appropriate to students.
- [ ] Document hardware/storage/download expectations from measured examples,
  network requirements, offline use after setup, campus proxy behavior and
  restricted-computer alternatives that actually passed testing.
- [ ] Create an instructor setup guide with versioned exercises, references,
  expected outputs, bulk/preinstalled lab guidance and recovery instructions.
- [ ] Test the candidate with at least five previously untrained students,
  covering Windows, macOS and Linux where they are advertised. Use only the
  shipped guidance; record interventions, task times and misunderstood results.
  The [protocol and blank results sheet](../guides/student-release-acceptance.md)
  are prepared under #426; no trials or recruitment have taken place.
- [ ] Proposed acceptance target: at least four of five complete the basic
  exercise and CFD setup/run/export without developer intervention; all can
  identify a deliberately unconverged result as not established trustworthy
  output. Confirm protocol and sample before recruiting; do not treat this small
  sample as proof of universal usability.
- [ ] Run a release-candidate soak covering repeated launch, cancellation,
  interrupted installation, restart, upgrade and reopening saved work. Triage
  every report; close blockers and rerun the affected acceptance paths.

**Exit:** The exact candidate is understandable to new students, docs and assets
match it, and every earlier gate has durable evidence at the release revision.

### R12 — Authorized publication and maintenance

- [ ] Prepare release notes, platform/support matrix, immutable artifacts,
  checksums/signatures, known limitations and tested installation instructions.
- [ ] Complete the existing publication checklist, confirm repository/feed
  ownership and required credentials, and obtain final owner authorization before
  changing visibility, creating a public release or publishing packages.
- [ ] Verify anonymous access and package installs immediately after publication
  against the exact same artifacts; provide a rollback/yank path if a gate fails.
- [ ] Establish issue/diagnostic templates, a private security-reporting route,
  dependency/qualification monitoring and a named maintenance owner.
- [ ] Define patch support, supported solver-version changes and how regressed
  qualification is communicated. Test that future upgrades preserve student data.

**Exit:** Authorized artifacts are accessible through every advertised channel,
fresh installs work, and maintenance/incident responsibilities are assigned.

## 6. Evidence and test strategy

Maintain a release-candidate evidence index with: commit, application version,
platform/architecture, terminal, solver/tool versions and hashes, command,
start/end time, result, artifact location, reviewer and any accepted limitation.
Keep raw solver fields in controlled artifact storage rather than committing
machine-local run directories or relying on `/tmp` paths as durable proof.

| Layer | Required evidence |
|---|---|
| Fast source gate | Typecheck, lint, generated-doc/asset/support drift, focused tests for changed contracts |
| Full source gate | `bun test --isolate` with no failures or unhandled errors; expected optional skips identified |
| Installer gate | Planner safety tests and clean native/container install/repair/update cases for every advertised route |
| Scientific gate | Live reference, convergence, mesh/timestep, repeatability and negative-path evidence reviewed per supported tuple |
| Presentation gate | Real CFD component interaction/layout tests plus actual terminal captures and resize/cancel runs |
| Native gate | TUI/CLI/MCP and asset smoke on all five matching native targets, outside the source tree |
| Security gate | Reconciled inventory, reviewed findings, scans and required independent reviews |
| Package gate | Manifest/checksum/signature/SBOM consistency and clean package-channel installation/upgrade |
| Student gate | Observed exercises using the shipped candidate and documentation |

Current commands include `bun run typecheck`, `bun run lint`, `bun run
support:check`, `bun test --isolate`, `bun run docs:learn`, `bun run assets:check`
and `bun run cfd:qualify`.
The detailed hybrid plan also describes future `release:build`,
`release:verify` and `packages:render` commands; those are planned deliverables,
not commands known to exist at this baseline. Qualification is resource-heavy:
run it with explicit bounded environments and retain useful failures.

For UI fixes, drive only affected views on the user's current desktop workspace
and inspect the relevant screenshots. Do not run visual checks when the change
does not affect the UI. The full terminal matrix is reserved for work whose
scope requires it or an explicit request; it is not repeated after every fix.

Do not repeatedly broaden successful tests without a reason. New code, a failed
check, changed platform inputs or an unresolved concern justifies the next test.
A source-only green CI, successful binary compilation, a screenshot, or a solver
exit code is individually insufficient to authorize release.

## 7. Delivery sequence and sizing

Use milestones rather than inheriting the historical 12–17-week schedule.
There is no defensible committed release date until solver qualification, route
availability, native TUI startup and available review/platform capacity are known.

| Delivery wave | Work | Scheduling risk |
|---|---|---|
| 1: Establish foundations | R0; R1 design/report; R3 mesh repair; R8 native-startup proof; continue R9 | Medium; mesh/native failures may change implementation |
| 2: Working student candidate | R2 primary routes, R3 low-speed qualification, R5 integration, R6 responsive workflow | High; scientific validation and fresh-machine setup dominate |
| 3: Complete the declared scope | R4 remaining fidelities, R2 full platform routes, R7 all-tab acceptance, R8 full native matrix | Very high; model support and platform differences remain unproven |
| 4: Release candidate | Finish R9/R10; R11 docs, student trials, fixes and soak | High; requires external reviewers, students and signing/feed readiness |
| 5: Publish and maintain | R12 after authorization | Depends on owner/channel readiness and passing evidence |

Before scheduling each wave, break its checklists into bounded tasks and estimate
them with the assigned owners. Separate engineering effort from solver compute
time, downloads, reviewer turnaround and signing/package-feed lead time. Set a
calendar target only after Wave 1 removes the largest feasibility unknowns.

### Next implementation queue

VSPAERO result integrity, process ownership and focused compact analysis/results
layout corrections are implemented locally (#386/#389, part of #345). Effective
configuration fidelity (#387) now applies and verifies method, CG, wake, CPU
and complete reference settings, including conflicting saved-model coverage.
Numerical qualification and Windows nested-exit verification (#388) remain open
release gates; neither is implied by a successful Linux solve.

1. Complete the located mesh repair (#432): fix the remaining inner wake-growth
   and body/wake-to-triangle interfaces, keeping wall geometry and all quality
   screens intact. The new wake prototype passes native mesh quality but remains
   a diagnostic candidate. After mesh acceptance, complete low-speed reference,
   pressure/moment, grid/geometry uncertainty, repeat and perturbation checks
   (#348/#351/#395/#416), then qualify the declared remaining fidelities (R4).
   Preserve earlier convergence/reference evidence without treating it as a
   qualified tuple or a validated new mesh family.
2. Finish specialist probes, feature prompts and remaining installer consumers
   of the bounded report (#356), and complete managed install/repair plans.
   CLI/MCP/TUI adoption and existing SU2/Foundation selection work locally.
   Distribute the corrected SU2 artifact and bind support to verified runtime
   identity (#340/#390); finish clean installation/recovery for each advertised
   route instead of extrapolating Linux activation checks to other platforms.
3. Complete shared-workflow and student presentation acceptance (R5/R6): the
   CLI, generic engine, MCP and CFD tab are already implemented locally.
   Finish saved-case mesh/geometry viewing, the focused mesh-viewer desktop check
   (#433), the tutorial convergence/recovery path (#399), populated/compact
   layouts (#345), truthful geometric scale (#346) and full exercise journeys.
   Use relevant screenshots only after UI changes and close owned test windows.
4. Complete matching native Linux x64/ARM64, macOS x64/ARM64 and Windows x64
   binary/installer acceptance, including terminal/input patches (#412/#413),
   TypeScript 7/editor acceptance (#427), assets and GUI launches. Cross-builds,
   Linux PowerShell and mocked macOS command checks do not close native gates.
5. Finish the source/security and supply-chain reviews (R9), remaining artifact
   provenance/reproducibility and native package-channel checks (R10), and
   required signing/notarization preparation. Keep the pending source inventory
   distinct from confirmed findings; the current 842 pending paths are reviews
   still to perform, not 842 established vulnerabilities.
6. Run the final integrated full suite and live all-tab/data-upgrade checks,
   update the exact candidate's documentation, complete the classroom protocol
   with real students (#426), and finish the release-candidate soak (R7/R11).
   Integrate the accepted work and prepare publication/maintenance artifacts;
   publish only after the complete gate and final owner authorization (R12).

## 8. Stable release decision checklist

- [ ] Worktree/branch reconciliation and declared scope are recorded.
- [ ] Every advertised installation route installs, activates, verifies and repairs.
- [ ] Every selectable CFD tuple has current independently reviewed evidence.
- [ ] All declared CFD fidelities have supported routes or an explicit revised scope.
- [ ] TUI, CLI and MCP share truthful requests, results, support and cancellation.
- [ ] All stable tab workflows pass, including persistence and upgrade recovery.
- [ ] Required layouts and actual terminal rendering pass; beginners can reach all actions.
- [ ] All five native application targets pass outside the source tree without Bun.
- [ ] Full source/live checks pass and the MCP timeout is resolved.
- [ ] Security review is closed and public CI boundaries are ready.
- [ ] Artifacts, signatures, SBOMs, provenance and package definitions agree.
- [ ] Documentation and student/instructor exercises match the candidate.
- [ ] Student acceptance and candidate soak have passed; blockers are closed.
- [ ] Owner authorization, publication verification and rollback responsibilities are recorded.

Until these are evidenced, distribute only a clearly described development or
candidate build within its actual tested scope. Removing a `wip` label or choosing
a stable version number does not close any gate.
