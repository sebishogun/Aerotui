# CFD from the command line

The CLI exposes OpenFOAM and SU2 through the same CFD request and result
contracts. **The bundled support manifest currently contains no scientifically
qualified configurations.** Explicit owned runs and comparisons therefore remain
unavailable until the selected solver runtime and requested fidelity have matching
qualification evidence. Installing a solver does not establish its accuracy.

## See the available workflows

```sh
aerotui cfd presets
aerotui cfd presets --json
```

The listing shows all five planned fidelities, each backend's detected installation
state, its qualification state and the reasons a choice is disabled. Unknown
versions remain unknown. Listing uses the shared cached dependency detection;
it does not run a solver capability case. A first scan can take several seconds.
Setup changes invalidate the cached installation evidence.

To select and verify an existing Foundation 13 installation, follow the
[OpenFOAM setup guide](openfoam-setup.md).

For an explicit operation check, use `aerotui doctor --feature openfoam --verify`
or `aerotui doctor --feature su2 --verify`. To also check fresh pressure and
velocity export, run `aerotui doctor --feature openfoam-fields --verify`. This
creates and removes a private one-step case and checks both surface and volume
files. It verifies that the tools work together; convergence, scientific accuracy
and interactive field viewing require separate checks. The [SU2 setup guide](su2-setup.md)
describes selecting and verifying an existing SU2/Gmsh pair.

## Select a backend and fidelity

These command forms become runnable when the selected combination is qualified:

```sh
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend auto --preset low-speed-steady
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend openfoam --preset low-speed-steady
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend su2 --preset low-speed-steady
aerotui cfd compare "NACA 0012" -a 5 -r 1000000 --preset low-speed-steady
```

`auto` selects a qualified backend for the requested fidelity. An explicitly
selected backend never falls back to another solver after failure. Comparison
requires both backends to qualify before either requested case is prepared, then
runs OpenFOAM followed by SU2. Omit `--backend` for a comparison.
Each backend result is saved to the shared CFD result store before the next
backend starts. Text and JSON include its result ID and artifact paths.

| Option | Meaning and default |
|---|---|
| `--preset` | `low-speed-steady`, `low-re-transition`, `compressible-steady`, `unsteady-separated`, `scale-resolving-3d`; defaults to `low-speed-steady` |
| `--backend` | `auto`, `openfoam`, `su2`; defaults to `auto` when a preset is supplied |
| `--mesh` | `coarse`, `medium`, `fine`; defaults to `medium` |
| `-a`, `--alpha` | Angle in degrees; defaults to 5 |
| `-r`, `--re` | Reynolds number; defaults to 1,000,000 |
| `-M`, `--mach` | Requested Mach number; defaults to 0.15 for owned runs/comparison, 0 for the tutorial |
| `--chord` | Physical chord in metres; defaults to 1 |
| `-i`, `--iterations` | Positive integer iteration limit; defaults to 2,000 |
| `--json` | Structured result on stdout, with progress suppressed |
| `-o`, `--output` | Write structured JSON to a file, including without `--json` |

Unsupported physical inputs are rejected. Explicit transition inputs (`--ncrit`,
`--xtr-top`, `--xtr-bot`) are passed to the shared request and must be supported
by its model; they are not silently ignored. `--engine` remains an option for
ordinary section-analysis commands; CFD selection uses `--backend`.

## Keep using the tutorial diagnostic

Omitting **both** `--backend` and `--preset` retains the OpenFOAM tutorial route:

```sh
aerotui cfd run "NACA 0012" -a 5 -r 1000000
```

The output explicitly identifies this as a tutorial diagnostic. It accepts Mach
0, its fixed medium mesh, unit chord and reference area, and at least 100
iterations. It has no transition model. This command remains useful for studying
the workflow, but its diagnostic result is not scientific qualification.

The accepted Linux x64/Foundation 13 tutorial and `aerotui foam "case path"`
export also handle spaces, apostrophes and Unicode in app/case/temp directories
(#411). Native commands use temporary compatible aliases; retained case and field
paths continue to refer to the original directory.

## Read and save results

Text separates process completion, convergence and scientific support. A solver
can finish successfully while its lift history is still changing. Such an
unconverged result exits nonzero and retains the reported reasons and coefficients.
Owned results downgraded by wall-resolution checks also exit nonzero.

Results include CL/CD/CM, L/D, measured mesh size, wall acceptance, runtime,
reference scales and provenance. Unknown transition positions display as `n/a`
and become `null` in JSON; unavailable L/D and runtime also become null.
Text shows the actual model and requested/actual Mach separately.

The shared JSON envelope has `schemaVersion: 1`, `mode`, `airfoil`, `request` and
`result` (or `runs` and `deltas` for comparison). It replaces the legacy `cfd run`
analysis-engine envelope. It includes history sample counts and artifact paths;
it does not embed long histories or volume fields. `cfd presets --json` now returns
`presets` for the product catalog and `diagnostics` for the legacy coefficient cases.

Comparisons also include `status`, `cancelled`, `error` and a `resultId` on each
run. If a later backend or storage operation fails, previously saved results
remain in an `incomplete` response with the reason and an empty `deltas` array.
`completed` means both backend results were recorded; their process, convergence
and support verdicts still determine the successful exit status.

During a text run, progress goes to stderr. Ctrl-C cancels the owned process
tree and waits for cleanup, then exits 130; SIGTERM exits 143. A cancelled
single-point request does not publish a result. An interrupted comparison retains
already completed results, including a save that was in progress when interrupted,
and returns the incomplete response once that evidence and solver cleanup settle.
Existing `analyze`, `polar`, `foampolar` and VSP section
extraction command forms retain their current behavior.

## Check broad coefficient ranges

```sh
aerotui cfd verify naca0012-a10-re6e6 1.05 0.015
```

This is a broad coefficient-range diagnostic. It does not examine convergence,
mesh quality or reference uncertainty. A passing range check is labelled with
`qualification: "not-assessed"`; a supplied moment without a reference range is
reported as unassessed. Invalid numbers are rejected and out-of-range checks
exit 1. This command requires no solver installation.


## Explicit section-analysis engines

The generic coefficient commands also use the shared CFD pipeline:

```sh
aerotui analyze "NACA 0012" -e openfoam -a 5 -r 1000000 --json
aerotui analyze "NACA 0012" -e su2 -a 5 -r 1000000 -M 0.15 --json
aerotui polar "NACA 0012" -e su2 -r 1000000 -M 0.15 --alpha-start 0 --alpha-end 2 --alpha-step 1 --json
```

The SU2 examples require a qualified runtime/conditions tuple. None is currently
qualified; an unsupported setup returns its reason before running a solver.
SU2 coefficients use the low-speed steady preset and medium mesh, require
0 < Mach ≤ 0.3, and never fall back to OpenFOAM or an analytical estimate.
The generic OpenFOAM form keeps the tutorial diagnostic and requires Mach=0 as
its request sentinel. Use `cfd run --backend … --preset …` for other explicit
physical contracts.

Fully turbulent CFD does not apply Ncrit or forced transition. Ordinary defaults
(Ncrit=9, transition placeholders=1) are accepted but remain unapplied; custom
transition settings and inviscid CFD requests are rejected. Unknown transitions
appear as `n/a` in terminal output and `null` in JSON. Auto uses only NeuralFoil,
XFOIL or Analytical and never starts CFD. Restoring a saved CFD engine or selecting
an airfoil also waits for an explicit Analyze/Generate action.

Each point carries compact `cfd` metadata with its result ID, process status,
convergence, support and physical contract; bounded histories remain in the CFD
result store. A completed but unconverged solve retains diagnostic coefficients
and returns a nonzero CLI exit status. Polars retain completed diagnostic points,
report the actual converged count, failures and unfinished points, and do not use
unconverged data for characteristics or comparison rankings. Stall analysis and
figure export require a complete converged CFD sweep. Qualification is still
reported separately from convergence.

Ctrl+C waits for the active solver's cleanup. An interrupted polar retains only
previously completed points. Reynolds and Mach sweeps also preserve the exact
unfinished conditions and validate every requested condition before solving.
