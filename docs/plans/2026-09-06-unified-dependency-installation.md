# Unified dependency installation: design and delivery plan

Status: selected for implementation under the ongoing full-release work.
Baseline: `09c324ad`, 2026-09-06. No unified installer is implemented by this
document. Tracking: release milestones R1/R2 and correctness issue #355.

This resolves the design comparison left in the
[installation handover](2026-09-03-dependency-installation-handoff.md).
Its constraints remain: native package/official binary first, container next,
source last; explicit product consent to a concrete plan; pinned compatible
artifacts; application-managed activation; no shell-profile edits or WSL
provisioning. This is a new implementation decision, not a claim that the
handover's unfinished design was previously approved.

## Design decision

| Approach | What it solves | Remaining problem |
|---|---|---|
| Declarative dependency catalog with probe/route adapters | One identity, feature map, report and plan for every surface; reuse specialist integrations | Requires typed contracts and migration adapters |
| Independent installers behind a common interface | Small initial refactor; preserves current tool-specific behavior | Identity, status, consent and platform decisions can still drift between tools |
| Package-manager-only abstraction | Consistent native package commands | Cannot verify managed Python bridges, activation scripts, local AI services, official archives or scientific qualification |

Use the catalog and adapters. Package managers are installation routes within
that design. Existing OpenVSP, NeuralFoil, CFD and AI code remains responsible
for specialist discovery and operational checks, adapted to the shared report.
The catalog itself is static data and has no probing or installation side effects.

## Confirmed gaps

The current `deps/checker.ts` report has eleven dependency identities. It omits
CFD/Gmsh/ParaView/CalculiX, NeuralFoil, the four AI CLIs and Git helpers. CLI
doctor calls its synchronous version, then prints NeuralFoil only after the
JSON early return. MCP doctor calls the asynchronous version without that extra
NeuralFoil or AI report. XFOIL is marked globally required even though the
application has an analytical engine and unrelated features.

Post-install verification infers success from absence in the report's missing
list. An unknown or unprobed build dependency therefore appears installed
without positive evidence (#355). The current VSP dependency action also calls
the legacy installer without a plan/consent callback. Migration must replace
that path with the shared reviewable plan rather than relying on callbacks
that may be omitted.

## Dependency and feature catalog

Keep existing dependency names as stable identifiers where they already exist.
Display names, executable names and package names are separate fields. In
particular, OpenVSP the application and its Python API are distinct capabilities;
`hunk` the executable is supplied by the `hunkdiff` package.

| Feature | Catalog entries and evidence adapters |
|---|---|
| Core browsing/design/analytical analysis | No optional external-tool requirement |
| NeuralFoil analysis | Python; managed NeuralFoil environment and bounded import/analysis check |
| XFOIL analysis | XFOIL executable; X11/fonts when required by the selected platform route |
| VSP geometry/analysis | OpenVSP, `openvspPythonApi`, VSPAERO, vspscript; shared version/API compatibility probe |
| OpenFOAM CFD | OpenFOAM family and activation; foamRun/simpleFoam, conversion/checkMesh utilities; Gmsh |
| SU2 CFD | SU2 and Gmsh; pinned solver compatibility and bounded operational probe |
| CFD viewing/export | ParaView when launching that viewer; internal export does not require the viewer |
| Structural analysis | CalculiX (`ccx`) |
| Container routes | Docker or Podman, installed client separately from usable daemon/runtime |
| External AI CLIs | OpenCode, Claude Code, Crush and Pi; identities from the existing AI CLI registry |
| Local AI providers | Ollama, llama.cpp, LM Studio and vLLM; installation, service reachability and usable model evidence separately |
| Cloud providers | Anthropic and AeroTUI Cloud configuration/authentication state; no fictitious local package installation |
| Git workflows | Git; optional hunk reviewer |
| Selected OpenVSP build route | CMake, GCC/toolchain, SWIG, Python, FLTK, GLEW, GLM, Eigen, CMINPACK, libxml2, Mesa, libglvnd, Git and Make, matching current route requirements |
| Other route prerequisites | Register and verify the actual chosen route's prerequisites, such as Node/npm for an npm route or Python packaging tools for a managed environment |

Build tools and libraries are probed when a selected route needs them. Their
absence does not make a student's ordinary analysis environment unhealthy.
Libraries need package/library evidence rather than executable-name lookups.
An alternative requirement such as Docker OR Podman is explicit in the feature
graph, preventing both from being reported mandatory. Catalog parity tests
cover all current AI CLI/provider identifiers and package/build dependency groups.

## One report and positive evidence

Add typed catalog/report contracts under `src/integrations/deps/`, with a
schema-versioned report containing platform, selected feature requirements,
per-dependency observations, actionable reasons and observation timestamps.

An observation distinguishes `not-checked`, `missing`, `detected`,
`activation-required`, `incompatible`, `broken` and `operational`.
Version/path presence supports detection; operational status needs the named
feature's functional probe. A timeout or unreadable path is an inconclusive
check with a reason, not proof the program is absent. An unrecognized identity
is rejected or explicitly unverified; it never becomes installed by omission.

Scientific qualification is a separate dimension sourced from the existing
support manifest and per-run acceptance. A usable solver with a failed mesh or
unqualified model must not turn into an installation prompt. Local AI evidence
similarly separates a present program, a reachable service and a loaded model.
Cloud configuration checks expose presence/state only, never credentials.

All entry points call the same asynchronous report service. CLI text is a
format of that report, JSON serializes it, MCP returns it, and TUI setup consumes
it. A compatibility projection keeps existing callers working during migration,
but new behavior must not maintain another independently computed status list.
Default doctor describes core readiness plus optional feature status. Explicit
feature checks have a nonzero exit when that selected feature is unusable; the
change from global XFOIL-required behavior is documented and tested.

Probes have per-operation deadlines, a total deadline, output/body byte limits,
bounded concurrency and shared cancellation. Reuse the process-tree runner and
OpenVSP probe-generation invalidation. Cache keys include relevant configuration,
activation and executable identity, and explicit refresh/install invalidates
them. Reports preserve timed-out/cancelled observations rather than waiting
indefinitely. Cheap detection runs before any optional expensive capability case;
heavy probes are explicit setup/feature-verification actions with progress.
Opening a tab cannot install, start a service or download a model.

## Plan, consent, execution and recovery

The planner consumes selected features, fresh observations and platform facts.
It returns either a concrete route plan or a reason that no verified route is
available. Unknown operating systems/architectures remain unknown; they must not
silently become Linux/x64. A source build is not an automatic response to a
failed native install: changing the route requires a new displayed plan.

Each immutable plan includes route and dependency identities, exact argv steps,
artifact URLs/versions/hashes and sizes where known, destinations, privilege
requirements, prerequisite graph, estimated work, activation changes, verification
steps and recoverable effects. Package routes report the resolved package/version
policy supported by that manager; they do not pretend an unpinned moving package
is a verified immutable archive. Artifact pins remain data requiring review.

Execution requires consent for that exact plan. An omitted prompt is not
consent. CLI explicit execution flags and TUI approval produce the same plan
authorization; MCP planning and execution remain separate operations. Plan
changes, privileged route changes or newly required downloads invalidate the old
authorization. Do not send commands, secrets or shell-script fragments through
string interpolation; use the shared argv runner and validated data.

Managed archives are checksum-verified and extracted into private staging with
path/link/size limits. Verify there, then activate atomically with a rollback
record. Only managed previous versions are eligible for cleanup. Package-manager
failures report partial external effects; rollback must not remove user-installed
packages. Cancellation terminates the complete owned process tree and removes
only owned staging. Resuming/retrying rechecks current facts instead of replaying
stale steps. Failed verification never yields success, even after exit code zero.

Activation lives in AeroTUI configuration and child environments. Verify the
same executable, Python environment, working directory and activation used by
the feature itself; never require students to restart their shell to finish a
managed installation. Product progress distinguishes downloading, installing,
activating and verifying, with a clear retry or repair action.

## Delivery sequence and verification

1. **Catalog and report contracts.** Add catalog/types and completeness tests.
   Cover feature alternatives, route-only tools, unknown IDs and separate
   detection/operation/qualification evidence. Add new source/test files to the
   security inventory as pending. No installation behavior changes in this step.
2. **Async adapters and positive verification.** Adapt the eleven existing checks,
   then NeuralFoil, CFD, other engines, AI and Git. Inject bounded probe interfaces
   for deterministic tests. Fix #355 using explicit positive observations, with
   unknown/mixed and unprobed-build regressions. Do not silently mark unsupported
   probes passed. Real package installs are excluded from unit tests.
3. **CLI/MCP/feature parity.** Migrate CLI doctor first, removing synchronous
   calls and JSON-only omissions, then MCP and feature reports. Test equivalent
   structured results, feature-specific exit codes, deadlines and redaction.
   Update CLI registry/MCP catalog/docs if adding options or parameters.
4. **Planner and reviewed routes.** Add plan/route contracts and artifact catalog.
   Start with the current host's verified native routes; extend the explicit
   Linux-family, macOS and Windows matrix using actual evidence. Native first,
   Docker/Podman next, source last; no WSL management. Unavailable routes remain
   visibly unavailable. Test command boundaries, pins, traversal and plan changes.
5. **Executor/activation/repair.** Reuse existing owned process/download helpers,
   add exact-plan consent, cancellation, staging, verification and rollback.
   Exercise wrong hashes, interrupted installs, incompatible versions, repeat
   installs, read-only destinations and paths containing spaces. Verify build
   libraries through the relevant selected route.
6. **Student setup and on-demand prompts.** Replace the VSP legacy dependency
   action and adopt shared feature prompts. Show the student's exercise/tool
   choices before the detailed plan, preserving keyboard access to details.
   Drive the real TUI with the maintained screenshot harness at 80x24, 100x30,
   120x40 and 160x50 after each UI change. Cover approval/cancel, failure/retry,
   activation-required, operational and unqualified states; inspect actual PNGs.
7. **Clean-machine route acceptance.** Verify native app launch and each claimed
   install/repair route on its actual supported OS/architecture. Evidence must
   name exact app/runtime/tool versions, commands, results and screenshots.
   Carry unsupported routes and failed probes into the release gate explicitly.

R1 is complete only when the catalog/report are adopted consistently. R2 requires
actual verified install, activation and recovery routes. This plan does not
replace the remaining numerical qualification, UI, security or release-channel
gates in [the full release roadmap](../roadmap/RELEASE_ROADMAP.md).
