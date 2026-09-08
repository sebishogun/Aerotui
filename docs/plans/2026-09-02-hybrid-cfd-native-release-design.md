# Hybrid CFD and Native Release Design

**Date:** 2026-09-02

## Goal

Extend AeroTUI from its current OpenFOAM-only CFD path into a qualified,
solver-neutral CFD workflow with OpenFOAM and SU2 backends. Make OpenFOAM easy
to select wherever the installed distribution supports the requested fidelity,
while exposing no backend/preset combination as supported until reference,
mesh, timestep, convergence, and repeatability evidence passes its gate.

Ship the same application as one platform-native `aerotui` executable that
launches the TUI with no command and preserves every existing CLI and MCP
command. Distribute immutable release bytes through direct archives,
installers, Homebrew, WinGet, Scoop, AUR, DEB, and RPM without bundling optional
external solvers.

## Product Boundary

This design adds a reproducible engineering workflow, not a claim that one CFD
solver is universally more accurate than another. SU2 and OpenFOAM solve many
of the same equations through different numerics, turbulence implementations,
meshes, and defaults. Cross-backend agreement is useful diagnostic evidence,
but each configuration must independently approach published experimental or
accepted numerical references.

The first supported scope is two-dimensional airfoil CFD:

- steady low-speed RANS;
- low-Reynolds-number transition where the installed backend has a qualified
  model;
- steady compressible RANS;
- unsteady separated-flow RANS; and
- coefficient histories, surface data, and optional volume-field export.

Scale-resolving three-dimensional DES/LES remains disabled until AeroTUI has a
validated 3D mesh workflow. DNS is out of scope. AeroTUI will not automatically
escalate a normal section-analysis request into slow CFD.

## Approved Decisions

- OpenFOAM and SU2 are peer CFD backends behind one orchestration layer.
- OpenFOAM remains the compatibility default for an unqualified existing
  low-speed `cfd run` request.
- The TUI always shows both fidelity and backend controls, detected versions,
  availability, and unsupported reasons before a run.
- Custom SU2 airfoil meshes use Gmsh. Bundled validated meshes cover canonical
  verification cases.
- Backend comparison runs sequentially so two large solves do not compete for
  CPU and memory.
- SU2 does not carry an "experimental" product label. A backend/preset pair is
  unavailable until its support gate passes.
- Unsupported installed capabilities remain visible and disabled with an exact
  reason rather than disappearing or silently falling back.
- Unknown transition positions are `NaN` internally, `n/a` in terminal output,
  and `null` in JSON.
- External solvers remain optional dependencies discovered by `aerotui doctor`.
- The released executable embeds Bun and the assets AeroTUI owns. End users do
  not need Bun, but still install OpenFOAM, SU2, OpenVSP, or other external
  solvers separately when they need those workflows.

## Current-State Findings

### Existing OpenFOAM Path

`src/integrations/openfoam/service.ts` currently owns request validation,
installation discovery, tutorial-case copying, case mutation, mesh commands,
solver launch, log streaming, cancellation, coefficient parsing, field export,
polar execution, and verification-facing metadata. That concentration makes it
the initial behavior source, but not the long-term orchestration boundary.

The service describes its case as steady incompressible RANS and accepts only
the Mach-zero sentinel. The retained OpenFOAM Foundation 13 case contradicts
that description:

- `constant/physicalProperties` uses `hePsiThermo`, `perfectGas`, temperature,
  and a compressible energy equation;
- the postprocessor is named `forceCoeffsCompressible`;
- freestream speed is fixed at 50 m/s and temperature at 298 K, which implies a
  physical Mach number near 0.14 rather than exact incompressible flow;
- Reynolds number is changed through dynamic viscosity while the public Mach
  input is rejected; and
- the case uses wall functions with final sampled y-plus roughly 14 to 40.

The first neutralization task must therefore characterize and correct the
physical case contract before preserving it as a supported low-speed preset.
The implementation must not merely rename the existing service.

At NACA 0012, Reynolds 6,000,000, nominal alpha zero, and the current 2,000-step
default, the retained case produced:

- CL = -0.0774035;
- CD = 0.00951646;
- CM = 0.0216363;
- final force coefficients still drifting;
- final velocity residuals around 4.8e-4 and 6.1e-4; and
- `completed: true`, currently surfaced as `converged: true`.

Drag is inside the existing broad reference band, but lift fails the symmetric
airfoil band of -0.05 to 0.05. Process completion is not convergence. Geometry
and mesh symmetry, direction conventions, force setup, wall treatment, and
convergence logic are all open until isolated by tests.

### Initial SU2 Reference Sanity Run

An official SU2 8.5.0 binary and repository-pinned NACA 0012 test case were run
outside the repository at the same nominal Reynolds number and alpha. The run
produced CL = -0.000002 and CD = 0.008360, both inside the existing AeroTUI
reference bands. It stopped at the configured 2,500-iteration limit with a
pressure residual around 6.8e-10 in absolute form, log10 residual about -9.17,
short of the strict -10 target.

That case uses incompressible RANS, Spalart-Allmaras, a supplied 897 by 257 SU2
mesh, and near-wall resolution unlike the current AeroTUI OpenFOAM case. It is
a solver-installation and reference sanity check, not backend parity evidence
and not qualification of an AeroTUI-generated SU2 configuration.

## Solver-Neutral Architecture

Create `src/integrations/cfd/` as the only layer used by new TUI, CLI, MCP, and
generic analysis entry points. Backend modules may reuse narrowly extracted
OpenFOAM functions, but public callers do not branch on solver-specific result
shapes.

### Request Model

`CfdRequest` is an immutable snapshot containing:

- resolved airfoil coordinates and stable geometry identity;
- alpha, Reynolds number, Mach number, chord, and reference quantities;
- fidelity preset and mesh preset;
- backend preference: `auto`, `openfoam`, or `su2`;
- bounded solver iterations or physical time;
- convergence policy and output sampling policy;
- optional transition inputs supported by the selected preset;
- case-retention and field-export policies; and
- an `AbortSignal` for cancellation.

Resolve library names and component sections before constructing the request.
The backends receive the same coordinate snapshot and reference convention.
No backend may reload mutable UI or workspace state during a solve.

The owned low-speed **v2 physical contract** uses SI reference values. The
canonical snapshot remains dimensionless with unit chord; physical meshing
multiplies its coordinates and all dimensional preset lengths by the requested
chord in metres. The default reference area is measured section span times
chord (the current presets specify `span/chord = 0.1`), and the default moment
center is `(chord/4, 0, 0)` metres. An explicit area remains literal m². If both
`chord` and `reference.chord` are supplied they must agree. Nonrepresentable
derived lengths/areas are rejected. Gmsh output must have the expected span;
results retain that measured span, physical chord and nominal first-cell height.

At angle alpha, drag is `(cos(alpha), 0, sin(alpha))`, lift is
`(-sin(alpha), 0, cos(alpha))`, and positive pitch is about `(0, 1, 0)`.
OpenFOAM receives these axes in `forceCoeffs`; SU2 already reports wind-axis
forces and its parsed coefficients must not be rotated again. Both record the
actual axes in result provenance. Angles are reduced modulo 360 before solver
configuration and trigonometry; the requested alpha remains in provenance.

The physical contract IDs are `openfoam-inc-rans-sa-low-speed-steady-v2` and
`su2-inc-rans-sa-low-speed-steady-v2`. Existing results are not reinterpreted.
The template directories retain their original layout-version names. The
explicit legacy OpenFOAM tutorial keeps its separate fixed unit-area contract.
These dimensional corrections do not qualify either solver or relax any
convergence, near-wall, mesh-study or reference-accuracy gate.

The owned OpenFOAM numerical preset is now `low-speed-steady-v3`, with numerical
model `steady-simple-second-order-limited-sa-advection-v1`. SA advection uses a
separately named `limitedAdvectionGrad(nuTilda)` with `cellLimited Gauss linear 1`.
This limits the linear-upwind reconstruction without changing Foundation's
default gradient used by SA cross-diffusion. OpenCFD retains its existing limited
default gradient, velocity gradient and diffusion settings. Second order is the
nominal scheme order; limiting can reduce local order. The
[Foundation scheme guide](https://doc.cfd.direct/openfoam/user-guide-v13/fvschemes)
describes the gradient limiter and named gradient lookup. Physical contract v2,
mesh defaults and every acceptance threshold remain unchanged. The controlled
Foundation study passes convergence and wall checks on one experimental refined
mesh; normal coarse meshes still fail acceptance. OpenCFD native acceptance and
both backends' scientific qualification remain open.

### Backend Contract

Each `CfdBackend` provides:

- stable backend ID and display name;
- installation/version detection;
- an execution-proven capability report;
- request validation with structured unsupported reasons;
- case preparation;
- bounded process execution with process-group cancellation;
- progress and log events;
- result parsing into the common result type;
- optional surface and volume-field conversion; and
- complete solver/config/mesh provenance.

Capability probing must be safe, bounded, cached by executable path and version,
and invalidated when those inputs change. A command name or version range alone
does not prove a turbulence model or solver family is usable. Foundation and
OpenCFD OpenFOAM distributions require separate probes and qualified matrices.

### Fidelity Presets

The stable preset IDs and intended backend mappings are:

| Preset | OpenFOAM | SU2 | Initial status |
| --- | --- | --- | --- |
| `low-speed-steady` | Steady low-speed RANS | `INC_RANS` | Gated |
| `low-re-transition` | `kOmegaSSTLM` where available | Qualified transition RANS | Gated |
| `compressible-steady` | Steady compressible RANS family | Compressible RANS | Gated |
| `unsteady-separated` | Transient/PIMPLE family | Unsteady RANS | Gated |
| `scale-resolving-3d` | Future DES/LES candidate | Future DES/LES candidate | Disabled |

Product presets own validated numerical controls. The normal interface does not
expose every raw solver dictionary option. An advanced exported-case workflow
may let users continue outside AeroTUI, but such edits invalidate the preset's
qualified provenance.

### Mesh Strategy

Canonical qualification cases use immutable, checksummed meshes with recorded
topology, dimensions, boundary labels, first-cell height, cell count, and source
license. Their coarse, medium, and fine families must preserve topology and a
known refinement ratio suitable for Grid Convergence Index calculations.

Custom two-dimensional airfoils use a deterministic Gmsh pipeline that:

- normalizes coordinates and reference chord once;
- rejects self-intersection, non-finite points, duplicate runs, and invalid
  trailing-edge closure;
- creates named farfield, airfoil-wall, front, and back boundaries;
- emits a shared mesh description from which solver-specific files are made;
- records Gmsh version, script digest, parameters, and quality metrics; and
- validates minimum volume, skewness/non-orthogonality limits, boundary counts,
  and spanwise extrusion before launching a solver.

The initial implementation may retain the OpenFOAM tutorial mesh only as an
unqualified diagnostic fixture. A supported cross-backend comparison must use
matching geometry, domain, refinement intent, wall treatment, and reference
quantities wherever the file formats permit.

### OpenFOAM Backend

The OpenFOAM adapter starts by extracting process, parsing, and case-lifecycle
operations from the existing service without changing public behavior. It then
replaces tutorial mutation with owned templates per qualified preset.

Owned steady OpenFOAM cases apply the same resolved convergence-policy helper
as SU2: requested criteria can tighten the model minimum, but cannot remove
required residuals or weaken the sample counts and tolerances. Final acceptance
and model provenance record that resolved policy. Native residual-only stopping
is disabled; the solver uses the requested iteration budget, then AeroTUI checks
the exact residual and rolling force-window criteria. Complete ordered force
evidence from 1 through the final iteration is required. Foundation's optional
initial-condition row at time zero remains available for plotting but is excluded
from acceptance. Final residual time must match final force time; pressure and
SA corrector solves retain the worst initial residual in that outer iteration.

Force and scalar y-plus measurements are written every iteration independently
of field cadence. Foundation uses `objects ();` and OpenCFD uses
`writeFields false;` to suppress full y-plus field writes at that measurement
frequency. A separate `writeObjects` function writes the final solver fields
at the requested budget, including when it falls between periodic field writes.
Field conversion checks the complete final snapshot and uses the equal-bound
range `N:N`; OpenFOAM's single-value selector can choose a nearby time instead.
The two periodic field snapshots
retained by `purgeWrite` plus the final snapshot keep field storage bounded;
returned plot histories keep a dense tail without reducing validation evidence.

Both owned wall-resolved SA contracts declare maximum wall y+ **1**. Neutral
results derive separate immutable `wallResolution` evidence from the actual
measurement and declared model policy. Missing measurements/policy or excessive
y+ keep an otherwise converged, supported run `diagnostic-only`, with explicit
reasons. Malformed measurements fail output validation. Serialization and the
orchestrator recompute this evidence instead of trusting an incoming pass.
The qualification runner applies the same declared limit to every completed
mesh, repeat and perturbation run; passing only the medium mesh is insufficient.
Failed observations remain in the retained raw evidence. This acceptance check
does not establish reference accuracy or qualify the current coarse/medium/fine
mesh family; measured first-cell refinement and the full study remain open (#351).

The adapter must distinguish:

- process reached configured end condition;
- solver residual criteria reached;
- force/moment rolling-window criteria reached;
- transient startup discarded and periodic statistics settled; and
- validation evidence passed for this backend/version/preset combination.

OpenFOAM capability output records distribution family, version, executable
paths, supported solver families, supported turbulence/transition models, mesh
utilities, and field converters. `kOmegaSSTLM` is enabled only after a bounded
probe case succeeds for that distribution.

### SU2 Backend

The SU2 adapter treats `SU2_CFD` as an optional external executable. It owns:

- path/version discovery without shell interpolation;
- deterministic config rendering from a typed preset;
- mesh preparation and marker-name validation;
- stdout progress parsing;
- one-pass `history.csv` parsing;
- surface CSV and restart/VTU discovery;
- process-group cancellation and timeout escalation; and
- common result/provenance conversion.

The parser preallocates typed history arrays from a bounded size estimate when
possible and grows geometrically otherwise. It does not decode each row into a
map or retain duplicate row objects. Headers are mapped once, required columns
are validated once, and non-finite output fails closed.

The owned steady config requests `INNER_ITER` explicitly; SU2's broader `ITER`
group contains time, outer and inner iteration columns with different meanings.
Pressure, all three velocity components and SA are explicit monitored fields.
The resolved acceptance policy combines request criteria with the matched-model
minimum: requests may tighten residual/force limits or increase sample counts,
but may not remove SA or weaken the model minimum. Unknown residual fields are
rejected before meshing. Result provenance records the resolved policy.

Owned SU2 runs use the requested iteration budget, with zero-based final
iteration `ITER-1` and `CONV_STARTITER=ITER` to prevent native early stopping.
SU2's native Cauchy monitor averages relative consecutive coefficient changes;
it does not implement the declared absolute rolling-window force span. Final
acceptance checks the actual full history against the resolved policy, even
when the displayed history is sampled more sparsely. History is written every
iteration independently of screen/field export cadence, and the neutral velocity
criterion uses the worst of all three components. Successful exit with missing,
duplicate or unordered iterations or insufficient history remains unqualified.
Timeout and cancellation stay independent of this stopping policy.

`SURFACE_CSV` is always generated for final wall measurements, including when
optional surface export is disabled. The owned steady adapter accepts one
canonical `surface_flow.csv` and rejects ambiguous or numbered alternatives.
When case retention is enabled, the measured file is hashed and retained as a
`su2-wall-y-plus` log artifact if a public surface export was not requested.

SU2 is selectable only for backend/version/preset pairs represented in the
qualified support manifest. An installed but unqualified version is reported as
detected and unsupported, with the tested version range in the reason.

### Orchestration And Selection

`auto` selects only among installed, capable, qualified backends. For the
existing unqualified low-speed command shape, OpenFOAM remains first to preserve
compatibility. For an explicit fidelity preset, selection follows a stable
preference table recorded in code and shown to the user. There is no silent
fallback after case preparation or solver execution begins.

`run both` validates both backends before launching either, then executes them
sequentially from the same request snapshot. Comparison output includes:

- CL, CD, CM, and available transition positions;
- absolute and relative solver deltas;
- convergence state and final criteria;
- wall-clock runtime and mesh size;
- reference error where the request names a qualification case; and
- explicit differences in turbulence model or mesh when exact matching is not
  possible.

## Result And Provenance Model

The common result separates completion, convergence, and qualification:

- `status`: completed, cancelled, timed-out, diverged, or failed;
- `convergence`: converged, unconverged, periodic, or indeterminate;
- `support`: qualified, diagnostic-only, or unsupported;
- final CL, CD, CM, and optional transition positions;
- typed time/iteration, CL, CD, and CM histories;
- residual histories required by the preset;
- transient averaging window and cycle statistics;
- surface data metadata;
- lazy field-artifact paths;
- mesh metrics and y-plus summary; and
- full provenance.

Provenance includes AeroTUI version/commit, backend/version/executable, preset
and schema version, generated config digest, geometry digest, mesh digest and
generator, operating conditions, reference values, host platform, start/end
time, command arguments, exit status, and support-manifest revision. Environment
values that may contain secrets are never copied wholesale.

Stable failure categories are:

- missing dependency;
- unsupported request;
- invalid geometry;
- invalid mesh;
- launch failure;
- timeout;
- cancellation;
- divergence;
- unconverged completion;
- malformed output; and
- field-conversion failure.

All numeric inputs and parsed outputs must be finite. Paths and generated input
are passed through argument arrays or owned files, never interpolated into a
user-controlled shell command. Cancellation terminates the solver process group
with bounded TERM-to-KILL escalation and waits for cleanup before returning.

## Qualification Program

Qualification is data stored in the repository, not an informal comparison or
a broad coefficient range. Each supported backend/version/preset combination
has a manifest entry linking its fixtures, references, tolerances, and latest
evidence.

### Required Evidence Per Preset

Every preset requires:

1. A documented experimental or accepted numerical reference with source,
   geometry definition, operating conditions, uncertainty where available, and
   redistribution terms.
2. Coarse, medium, and fine meshes with Grid Convergence Index or an equivalent
   asymptotic-convergence assessment for key outputs. The implemented equal-ratio
   Richardson assessment (#395) retains absolute CL/CD/CM error estimates with
   a factor of safety of 1.25 on **each selectable mesh level**. Every estimate
   must fit the exact predeclared coefficient tolerance; a positive observed
   order or a reference match on the medium grid alone does not pass. The
   evaluator checks these budgets independently of the reported pass boolean.
   Relative fine-grid GCI is informational and is null when a coefficient is
   zero; indeterminate grid studies retain null order/GCI and fail. Legacy
   evidence without the absolute assessment remains readable but cannot qualify.
   This calculation assumes a systematic family with equal refinement ratios;
   it does not establish those assumptions for an arbitrary mesh family.
   Method: [NASA NPARC spatial convergence guidance](https://www.grc.nasa.gov/www/wind/valid/tutorial/spatconv.html).
3. Residual convergence plus a rolling CL/CD/CM stability window. Reaching an
   iteration limit alone fails the convergence gate.
4. At least three clean repeat runs for deterministic steady cases, or
   statistically consistent repeat windows for transient cases.
5. Surface-pressure or shock-location comparison where reference data exists,
   not coefficients alone.
6. Near-wall checks, including first-cell-height intent and y-plus distribution
   appropriate to the turbulence treatment.
7. Geometry perturbation and alpha/Reynolds/Mach sweeps around the reference
   point to catch brittle one-case tuning.
8. Supported operating-system, architecture, solver-version, and OpenFOAM
   distribution records.
9. Negative-path evidence for cancellation, timeout, malformed output,
   divergence, invalid meshes, missing dependencies, and field-conversion loss.

`unsteady-separated` additionally requires at least three timesteps, startup
discard rules, settled cycle-to-cycle behavior, frequency/Strouhal checks where
available, and uncertainty on averaged coefficients.

`low-re-transition` additionally requires transition-location evidence and
sensitivity to inlet turbulence/transition inputs. A coefficient match without
credible transition behavior does not pass.

`compressible-steady` additionally requires pressure-coefficient and shock
location checks across a Mach/alpha neighborhood.

Reference uncertainty uses a finite nonnegative bound or `null` for each of
CL/CD/CM. Unknown bounds remain unknown; source explanations and observed
experimental half-ranges are separate fields. The canonical Ladson reference
has no published formal bounds, so the qualification CLI records three nulls
and does not invent a moment bound from the lift series. Its diagnostic
coefficient thresholds are not experimental uncertainty.

Qualification requires an explicit `review.referenceUncertainty` assessment,
in addition to the existing overall independent approval. The assessment names
its basis (`published-bounds` or `acceptance-rationale`), explains the decision,
links a checksum-verified artifact, and binds the exact uncertainty values and
coefficient tolerances. Published-bounds assessments require all three bounds;
an acceptance rationale can explicitly justify unknown bounds. Missing,
unapproved or mismatched assessments cannot qualify. Legacy numeric evidence
remains readable, including revocations, but needs this assessment to qualify.
A checksum proves which assessment was retained; scientific justification
remains the reviewer's responsibility. No assessment is generated automatically.

### Support Gate

A backend/preset entry can change from diagnostic-only to qualified only when:

- every required fixture is reproducible from checked-in metadata;
- medium/fine solutions demonstrate the expected convergence trend;
- result errors are inside preset-specific tolerances justified by reference
  uncertainty and numerical uncertainty;
- repeatability is inside its declared bound;
- all mandatory failure-path tests pass;
- the exact solver versions/platforms are named; and
- an independent review approves the evidence and product wording.

A regression in a scheduled real-solver job removes that backend/version pair
from the generated support manifest until resolved. It does not silently select
a different solver for an explicit request.

## Public Interfaces

### Terminal UI

The CFD tab always displays:

- `Fidelity: <preset>`;
- `Backend: Auto | OpenFOAM | SU2`;
- detected versions and availability/support badges;
- estimated mesh/run scale;
- active convergence policy; and
- the exact unsupported reason before the run key is enabled.

Key `b` cycles compatible backend choices. `Shift+B` runs both compatible
backends sequentially and opens a comparison view. Existing focus, form-editing,
modal, and cancellation guards remain authoritative. The help overlay and
context hint row document both keys.

Progress distinguishes preparing geometry, meshing, launching, iterating,
postprocessing, and validating. Completion without convergence is rendered as
an unconverged result, not success-colored convergence.

### CLI

Existing commands remain valid. Additive forms are:

```text
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend auto --preset low-speed-steady
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend openfoam --preset low-speed-steady
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend su2 --preset low-speed-steady
aerotui cfd compare "NACA 0012" -a 5 -r 1000000 --preset low-speed-steady
aerotui analyze "NACA 0012" -a 5 -r 1000000 --engine su2
aerotui polar "NACA 0012" -r 1000000 --engine su2
```

The generic SU2 engine forms map only to qualified coefficient-compatible
steady presets. Rich CFD controls, histories, and fields remain under `cfd`.
Machine-readable output uses stable IDs and JSON `null` for unavailable numeric
fields. Terminal output uses `n/a`.

### MCP

`cfd_run` gains optional `backend` and `preset` parameters. Omitted values
preserve current behavior. Normal tool responses stay bounded and return final
coefficients, convergence/support state, concise provenance, and result IDs.
Long histories and field artifacts are retrieved through dedicated result or
export resources instead of being inlined into the tool response.

The MCP catalog schema remains the sole parameter source. All generated tool
registries and documentation parity tests must remain exact.

### Generic Engine Types

Add `su2` consistently to `EngineType`, `AeroResult.source`, `Polar.source`,
engine registry metadata, configuration validation, CLI completions, TUI
selectors, and relevant MCP enums. Do not add `auto` paths that turn ordinary
section analysis into CFD.

## Native Executable

### Entrypoint

`src/cli/index.ts` remains the compiled entrypoint. With no command it imports
and launches the Solid/OpenTUI application from `src/index.tsx`; with a command
it preserves CLI and MCP dispatch. The TUI uses its existing shutdown path and
does not call `process.exit` from component code.

Replace shell-only build logic with typed `scripts/build.ts` using `Bun.build`,
the `@opentui/solid/bun-plugin`, and:

```ts
compile: {
  target,
  outfile,
  autoloadBunfig: false,
}
```

Disabling caller bunfig autoload is a compatibility and supply-chain boundary.
The binary resolves user file arguments relative to the caller's current
working directory, not the materialized runtime-asset directory.

### Embedded And Materialized Assets

Embed resources owned by AeroTUI:

- target-specific OpenTUI native libraries;
- the UIUC database/source data needed by standalone search;
- Learn images and generated content inputs;
- NeuralFoil Python helper scripts;
- OpenVSP installer helper resources; and
- CFD templates, support manifests, and canonical validation meshes.

Data read directly by Bun may remain embedded. Resources executed or consumed
by external programs are materialized under a versioned
`~/.aerotui/runtime/<version>/` tree. Materialization uses owner-private
directories, digest verification, atomic rename, explicit executable bits only
where needed, and cleanup that never follows user-controlled symlinks.

The executable targets are Linux x64, Linux arm64, macOS x64, macOS arm64, and
Windows x64. Each target must load its packaged OpenTUI native addon and launch
the actual TUI in a PTY smoke test.

## Release And Distribution

Every release channel consumes the same immutable artifacts. The canonical
`release-manifest.json` records:

- AeroTUI version and source commit;
- platform and architecture;
- immutable download URL;
- byte size and SHA-256;
- signature/notarization metadata;
- SPDX SBOM URL/digest; and
- executable `--version` output verified from the artifact.

Release outputs include platform archives, checksums, signatures, SPDX SBOMs,
the manifest, and pinned-`nfpm` DEB/RPM packages. macOS artifacts are Developer
ID signed and notarized with the entitlements required by Bun's runtime. Windows
artifacts use Authenticode when publisher credentials exist. Credential absence
blocks public stable publication for the affected signed channel rather than
producing an artifact that looks signed.

Approved channels are:

- POSIX install script;
- PowerShell install script;
- Homebrew formula/tap;
- WinGet manifest;
- Scoop manifest;
- AUR `aerotui-bin`; and
- downloadable DEB and RPM packages.

Installers choose an exact manifest entry, verify SHA-256 before extraction or
installation, and never execute bytes selected from an untrusted redirect or
mutable latest URL. Homebrew, WinGet, Scoop, AUR, DEB, and RPM definitions pin
the same release version and checksums. Package managers own upgrades. AeroTUI
may report a newer version, but never silently self-replaces.

Publishing package feeds requires public immutable release URLs and the
appropriate signing/publisher credentials. These are explicit release gates,
not conditions weakened in local development.

## Documentation Model

Reader-facing documentation uses this method taxonomy:

- section analysis: analytical, NeuralFoil, and XFOIL;
- two-dimensional CFD: qualified OpenFOAM and SU2 presets;
- three-dimensional aerodynamics: OpenVSP/VSPAERO;
- structures: OpenVSP FEA preparation and CalculiX; and
- validation: reference cases, convergence studies, and solver comparison.

Documentation clearly distinguishes released capabilities from roadmap items.
Generated Learn pages are changed through `src/learn/content/`, never by editing
`docs/learn/` output directly. Examples show how to inspect convergence and
support state rather than presenting a coefficient alone as authoritative.

## Delivery Sequence

1. Correct the baseline contract: distinguish completion from convergence,
   diagnose the alpha-zero asymmetry, and make current OpenFOAM physics explicit.
2. Extract common request/result, capability, lifecycle, error, and process
   contracts while keeping existing OpenFOAM CLI behavior stable.
3. Add deterministic mesh metadata and canonical qualification fixtures.
4. Add SU2 discovery, config generation, parsing, cancellation, and diagnostic
   steady execution.
5. Qualify low-speed steady configurations independently, then enable supported
   backend selection and sequential comparison.
6. Add and qualify transition, compressible steady, and unsteady separated
   presets in that order.
7. Add the TUI, CLI, MCP, generic-engine, export, and documentation surfaces for
   each capability only as its support gate permits.
8. Build and test the single native TUI+CLI executable with embedded/materialized
   assets on all targets.
9. Produce immutable release metadata, signing, SBOMs, installers, and package
   definitions, then publish only when public URL and credential gates pass.

Each implementation change follows test-driven development and lands in a
small commit. Pure parser/config/capability tests run without solver installs in
normal CI. Bounded real-solver qualification jobs run on controlled images or
manual/scheduled runners with immutable solver versions and retained evidence.

## Acceptance Criteria

- No current command silently changes backend or fidelity.
- A process reaching its configured end is never sufficient to claim
  convergence.
- The current OpenFOAM alpha-zero failure is explained and fixed or the preset
  remains diagnostic-only.
- Every selectable backend/preset/version pair is present in a passing support
  manifest entry with reproducible reference evidence.
- OpenFOAM and SU2 receive the same resolved geometry and reference convention
  during comparison, with unavoidable model/mesh differences reported.
- Cancellation, timeout, malformed-output, divergence, and dependency-loss
  paths terminate safely and return stable failure categories.
- TUI backend/fidelity controls work on desktop and constrained terminal sizes,
  and terminal state is restored after normal quit, failure, and interruption.
- One native `aerotui` executable launches the TUI by default and preserves CLI
  and MCP behavior on all five targets.
- Every release artifact is reproducible from the source commit, represented in
  the release manifest, checksum-verified, accompanied by an SPDX SBOM, and
  signed where the channel requires it.
- Installation documentation names optional solver requirements and never
  implies that unqualified or unavailable CFD configurations are supported.
