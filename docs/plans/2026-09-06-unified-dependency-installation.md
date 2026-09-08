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
   Drive the changed screens in the real TUI on the current desktop workspace,
   using the maintained focused-window helper. Check affected compact/standard
   layouts and approval/cancel, failure/retry, activation-required, operational
   and unqualified states; inspect actual PNGs. Reserve the complete size/tab
   matrix for release acceptance or changes that affect the whole layout.
7. **Clean-machine route acceptance.** Verify native app launch and each claimed
   install/repair route on its actual supported OS/architecture. Evidence must
   name exact app/runtime/tool versions, commands, results and screenshots.
   Carry unsupported routes and failed probes into the release gate explicitly.

R1 is complete only when the catalog/report are adopted consistently. R2 requires
actual verified install, activation and recovery routes. This plan does not
replace the remaining numerical qualification, UI, security or release-channel
gates in [the full release roadmap](../roadmap/RELEASE_ROADMAP.md).

## Implemented host adapter slice (#356)

`getHostDependencyReport()` now connects the collector to real host adapters.
This service is now adopted by CLI doctor, MCP and the TUI setup overlay (#392). It
records the actual process OS/architecture without guessing unsupported targets.
Collection defaults to `mode: "detect"`; explicit `mode: "verify"` requests
functional work. The report preserves the selected mode with collection status.

| Adapter | Detection | Explicit verification |
|---|---|---|
| Git | Runtime PATH evidence | Known SHA-1 or SHA-256 empty-object hash in a private temporary working directory, without repository writes |
| Python | `python3`/`python` PATH evidence | Normal inherited-environment execution and Python 3 major-version check |
| NeuralFoil | Managed interpreter presence; system fallback remains package-unchecked | Sample inference in the same managed-or-platform interpreter and inherited import environment as the subprocess bridge; finite coefficients and positive drag required |
| Docker/Podman | Client presence | Bounded runtime information; response is activation evidence, with actual container execution still unverified |
| AI CLIs | Paths from catalog/agent identities | Registry version arguments; version evidence does not establish model/authentication readiness |
| CMake/GCC/SWIG/Make/Node/npm/Bun/Hunk | PATH evidence; GCC requires C and C++ commands | Bounded version response; feature/build operation remains unverified |

Routine detection does not invoke the dependency executable or import its model.
PATH lookup uses the shared bounded resolver. Explicit command checks have a 5-second limit (20
seconds for cold NeuralFoil startup), a 32-KiB combined output limit and shared
cancellation with process-tree termination. The host service's verification
defaults allow 20 seconds per dependency and 60 seconds total; caller deadlines
can shorten these. Host detection also allows 20 seconds per dependency within
its unchanged 20-second total deadline: cold OpenFOAM activation is read twice
before cache publication and can exceed five seconds (#385). This is a maximum,
not a delay; valid cached facts return immediately after revalidation. Low-level
command limits and explicit cancellation still apply.
Unfinished cleanup is surfaced by the collector. Arbitrary tool banners,
connection details and stderr are not copied into observations.

NeuralFoil setup inspection refreshes the shared interpreter-selection cache
used by the bridge. A generation guard prevents an older inspection from
overwriting a concurrent refresh or install invalidation. Verification rechecks
that generation and the selected executable's file identity before publishing
evidence. A selected managed
interpreter that disappears during inspection is reported as broken instead of
silently checking a different Python executable.

The container response shape follows the official
[Docker info documentation](https://docs.docker.com/reference/cli/docker/system/info/)
and [Podman info documentation](https://docs.podman.io/en/latest/markdown/podman-info.1.html).
These checks do not start a runtime, pull an image or run a container.

OpenVSP Python geometry and VSPAERO now share runtime evidence and operational
checks with their integrations. Standalone VSPScript now shares executable
selection and verifies actual wing dimensions after private save/reload (#408).
Desktop OpenVSP, fonts, libraries and
provider adapters remain unfinished. Migrating feature prompts and remaining
installer consumers, and implementing reviewed install routes, remains necessary;
R1 and R2 are not complete.

### Public doctor adoption (#356)

CLI text/JSON and eager/lazy MCP doctor consume `getEnvironmentDependencyReport`.
The report always includes every catalog identity, including NeuralFoil. Named
features constrain probe work to their requirements; default core readiness is
independent of optional engines. Routine detection stays cheap; `--verify` /
`verify: true` explicitly requests functional checks. The API and CLI options,
schema migration and exit/cancellation behavior are documented in
[MCP environment diagnostics](../api/mcp-server.md#environment-diagnostics).

This migration removes the synchronous CLI checks and its JSON-only NeuralFoil
omission. Request cancellation and client EOF reach owned doctor probes in both
MCP modes (#384), including valid falsy request IDs. Real compiled CLI/MCP
checks pass for NeuralFoil and the OpenFOAM/Gmsh capability case; numerical
qualification remains separate. The cold OpenFOAM inspection budget mismatch
is corrected under #385; first activation can populate its cache within the
existing total deadline and subsequent processes reuse the persisted facts. The
later #391/#392 slices below add existing SU2 activation and TUI adoption;
unfinished adapters still do not receive positive evidence by omission.

## Implemented CFD adapter slice (#356/#362/#367/#368)

The host report dispatches seven CFD identities to specialist checks. OpenFOAM
uses the selected activation and persistent installation-facts cache; routine
detection runs no mesh or solver. Explicit solver, `gmshToFoam` and `checkMesh`
checks share one owned case per report. The case must complete mesh generation,
conversion and validation and produce finite coefficients at its requested first
iteration. A zero-exit wrapper without numerical output cannot pass (#367).

Gmsh explicit verification generates and validates a private airfoil mesh.
Explicit `openfoam-fields` verification now includes surface and volume export
from the owned model's final step (#409). The converter shares the model check
with the solver and mesh utilities, uses the production export arguments and
artifact lookup, and validates bounded legacy ASCII VTK geometry and finite
pressure/velocity arrays. Foundation time filenames and OpenCFD output indices
are handled separately; OpenCFD verification checks its embedded TimeValue.
A converter failure preserves a successful model operation, while interruption
or a changed installation cannot establish readiness. Model-only cached proof
cannot satisfy a later field check. This verifies data export; opening and
interacting with the field viewer needs separate acceptance.
SU2 help/version and ParaView version responses remain detection evidence;
they do not establish a SU2 solve or interactive viewing.
Named SU2 verification now uses the owned operation described below.
Tools discovered through OpenFOAM activation use that activation when checked.
Per-process limits stay bounded, and the report's 20-second per-dependency and
60-second total verification defaults still apply. No dependency is installed,
model downloaded, service started or viewer opened by these checks.

Shared readers have independent cancellation. Cancelling the last reader waits
for the owned work to clean up; installation invalidation cancels stale fact
inspection. Verification brackets executable/configuration inspection with setup
identity checks and rejects changes during its asynchronous final checks.
SU2 capability reports include the current OS, architecture and resolved support
evidence in their bounded cache identity (#368). Operational and scientifically
qualified states remain separate; the bundled manifest still has no qualified
entries. Live Foundation 13 and Gmsh results are recorded in
[RELEASE_EXECUTION.md](../roadmap/RELEASE_EXECUTION.md).

## Implemented existing SU2 selection route (#391)

`setup su2` previews the exact executable pair, file hashes, operation profile,
environment digest and destination without executing or creating state. Applying
the reviewed digest verifies versions and a private one-iteration NACA 0012 case
before atomically recording the selection. Stale plans, competing activation,
failure and cancellation before publication preserve the prior selection. Owned
diagnostics are retained. Selection files and lock paths require private storage;
shell profiles and system installations remain unchanged.

Doctor, discovery and backend preparation/execution use one selected-pair
resolver. Activation changes its revision, and file replacement invalidates the
selection. Default detection remains metadata-only. Explicit named SU2 doctor
verification shares one private case between both dependencies, preserves
independent reader cancellation and rejects setup changes before publishing
evidence. Interrupted checks remain inconclusive. Gmsh observations carry
`applicableFeatures` so this check cannot make OpenFOAM ready.

The compiled Linux x64 route is tested with corrected SU2 8.5.0 and Gmsh 4.15.2,
including a failed uncorrected replacement. The
[setup guide](../guides/su2-setup.md) documents review, activation and repair.
Managed artifacts/downloads (#340), remaining platforms and
scientific qualification are still separate release work. This operational
receipt is historical evidence, not proof of the currently loaded runtime or
scientific accuracy.

## Implemented TUI setup slice (#392)

`:setup [feature]` and `:doctor [feature]` open the same shared report in the TUI.
The feature picker covers all 27 catalog entries. Opening or refreshing performs
routine detection; `v` explicitly requests a functional check. SU2's `u` action
edits an existing executable pair, Enter previews its exact plan, and `a` verifies
and saves that reviewed selection through the #391 service. Failure returns to
editable paths; retry requires a fresh preview. Cancellation waits for owned
cleanup, and application shutdown joins outstanding setup work.

The real compiled Linux x64 TUI passed selection, explicit verification, failed
replacement, successful retry and process-tree cancellation under private paths
with spaces. Relevant 80x24 and 120x40 screenshots and keyboard evidence are
recorded in [the execution log](../roadmap/RELEASE_EXECUTION.md). Setup takes
precedence over an active tutorial and restores the same step when closed.

This adds shared inspection for every feature and the existing SU2 selection
route. Other installation choices still use their existing guide or tab;
feature prompts, the legacy VSP installer action, managed downloads, additional
platforms and the public CFD workflow remain release work. The CFD tab still
runs OpenFOAM. No scientifically qualified support entry is added.

## Implemented XFOIL and CalculiX adapter slice (#356/#369)

Routine detection selects an executable without running a calculation. Explicit
verification runs a headless NACA 0012 viscous point at alpha 2 degrees and
Reynolds number 1,000,000 for XFOIL, or a single elastic cube for CalculiX. Each
owns a private directory, requires a successful exit and checks bounded regular
output for the requested finite numerical result. Duplicate, incomplete and
wrong-case output fails. Neither check establishes scientific qualification.

The cube uses the documented [C3D8 element](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node26.html)
and [nodal displacement output](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node226.html).
Its unit axial load, area and length with elastic modulus 1000 and Poisson ratio
0.3 give expected axial displacement 0.001 and transverse contraction 0.0003.
Verification checks all four loaded-face nodes against that owned case.

Processes have a 15-second limit and a 256-KiB combined output limit; numerical
files are capped at 64 KiB. Cancellation terminates the owned process tree before
cleanup. Executable identity and environment are checked again before publishing
evidence. The shared runner accepts bounded stdin and a separate child environment
without changing the parent environment.

Default batch/pool XFOIL jobs reselect on execution. Persistent sessions replace
the old process when the executable or environment changes, and stop cancels a
pending start. Explicit binary options remain explicit selections. CalculiX's
public solve uses the same asynchronous executable selection as its verifier.
The public solve now isolates runs and validates complete final FRD evidence
(#370). Passing the private cube or that output check does not complete the
Structures release gate: physical load/root acceptance remains tracked in #371.


## Implemented existing OpenFOAM selection route (#410)

The CLI now previews a Foundation 13 activation script, required solver/helpers,
Gmsh, configuration and environment identities, owned operation and destination
without executing the selected programs or creating state. Shared private-file
and identity helpers preserve the existing SU2 route's safeguards.

Applying the exact plan verifies activation/tool identity, Gmsh 4.15.2, the owned
one-step model and finite final surface/volume p/U export. The selected state is
published atomically only after a fresh identity check. Failed replacement and
cancellation before publication preserve the previous selection. Diagnostics are
retained separately from the private case, which is removed.

OpenFOAM doctor, backend and async legacy service share that selection, including
its chosen Gmsh. Default backend discovery is asynchronous and uses the persistent
facts cache. The selection revision participates in cache identity independently
of the invalidation token, so another process cannot reuse old facts even if
best-effort cache-file deletion fails. A broken selected file cannot silently
fall back to environment/PATH discovery. Detection remains separate from fresh
operation and scientific qualification.

Native acceptance is Linux x64, Foundation 13 and Gmsh 4.15.2. The student TUI now
uses this route through `:setup openfoam` and `:setup openfoam-fields`: selected
paths are editable, every tool/hash and the model/field check can be reviewed,
and `a` explicitly verifies/saves. Failure/cancellation preserves the previous
selection and returns to editing. Session shutdown joins owned work, and refresh
uses the same selected feature's shared cached report. Scoped session/layout tests
and a real compiled workspace-1 session cover saving, failed replacement and
cancellation; the test window and its processes are closed afterward.
Other native families/platforms and managed installer routes remain open.
See [the setup guide](../guides/openfoam-setup.md) and
[release execution evidence](../roadmap/RELEASE_EXECUTION.md).
