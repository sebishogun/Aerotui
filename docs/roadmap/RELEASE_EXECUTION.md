# Full release execution record

This records implementation evidence against [the full release roadmap](RELEASE_ROADMAP.md).
An individual passing check does not accept its whole milestone.

## 2026-09-06 — Restore the owned OpenFOAM mesh path (R3)

Implementation checkout: `.worktrees/full-release`, branch `feat/full-release`,
starting at `143edfef`. Optional tool checks use temporary directories and leave
the user's AeroTUI data and shell configuration untouched.

### Change and evidence

The real capability test first reproduced the reported `checkMesh` failure:
maximum non-orthogonality 88.65256712 degrees and skewness 17.78925421.
The Gmsh template now recombines boundary-layer cells and the renderer inserts
fans at convex profile turns of at least 30 degrees. This preserves the existing
quality thresholds. The same capability case then reached solver startup with
maximum non-orthogonality 32.47692933 degrees and skewness 0.6086484579.

The coarse, medium and fine reference fixtures were regenerated using Gmsh
4.15.2. A second invocation reproduced all compressed SHA-256 hashes. They now
contain mixed hexahedral/prismatic cells, with 7,226, 22,018 and 74,582 volume
cells respectively. Real Foundation 13 `gmshToFoam` and `checkMesh` accepted all
three meshes and preserved their cell counts.

Failures now preserve `invalid-mesh` and available quality metrics through the
owned capability report. An installed solver with an invalid generated mesh is
still reported as detected; it is not a missing-installation claim.

Verification on Linux x64, Bun 1.3.14, Gmsh 4.15.2 and OpenFOAM Foundation 13:

- CFD unit/integration selection: **244 pass, 0 fail** across 27 solver-free files.
- Opt-in live regression: **4 pass, 0 fail** in 34.33 seconds: capability case and
  three canonical mesh conversions.
- Typecheck, lint and bundled support-manifest consistency check pass.
- Canonical regeneration repeated with identical compressed hashes.
- Independent code review found no remaining important issues and independently
  passed 42 affected tests. Review was limited to this mesh fix; it is not a
  numerical evidence review or a release approval.

Reproduction commands (run from the checkout root):

```bash
timeout 120s bun test --isolate --only-failures --timeout 30000 src/__tests__/integrations/cfd
timeout 180s env AEROTUI_RUN_OPENFOAM_INTEGRATION=1 bun test --only-failures --timeout 120000 src/__tests__/integration/openfoam-owned-capability.integration.test.ts
timeout 240s bun run cfd:generate-meshes --gmsh-version 4.15.2
timeout 120s bun run typecheck
timeout 120s bun run lint
timeout 45s bun run support:check
```

The complete suite was started before these changes and overlapped template
edits: 2,874 pass, 4 skip, 26 fail. Its CFD failures are superseded by the settled
244-test selection above; that complete run is not a clean baseline. A separate
Git snapshot timeout test failed to create its subprocess PID marker under load;
the owning file passed alone (18 tests). Investigate and obtain a settled full
suite result before accepting R7.

### Remaining gates

R3 remains in progress. A one-iteration capability case proves model loading and
startup. The next work is a complete owned reference solve with finite force,
surface and field outputs, followed by convergence, near-wall resolution,
mesh/refinement, reference accuracy, repeatability and independent evidence
review. SU2 needs its own installation and qualification. Other OpenFOAM
families need separate live evidence. The support manifest remains empty.

All installer, public CFD workflow, rendering, native distribution, security,
classroom acceptance and publication gates in R0–R12 remain active unless the
roadmap explicitly records their acceptance.

## 2026-09-06 — Correct real solver discovery and completion handling

A settled full suite at mesh-fix commit `34c99cbc` completed with **2,899 pass,
8 skip and 1 fail** across 248 files (429.41 seconds). The sole failure was the
new live test missing from the tracked security inventory. It is now listed as
pending; this does not claim that the security audit has been completed. The
earlier Git snapshot timing failure did not recur in this settled run.

The first owned Foundation 13 reference solve reached 2,000 iterations and exited
successfully, but the adapter classified its normal SIGFPE-trapping startup
banner as divergence. A regression reproduced that failure. The adapter now
excludes only the complete known banner and still rejects actual exceptions,
NaN residuals and divergence messages, including a fault after the banner.
The [Foundation implementation](https://cpp.openfoam.org/v13/sigFpe_8C_source.html)
confirms the message enables the handler rather than reporting a fault.

The repeated coarse reference run returned completed, diagnostic-only and
unconverged, with finite force coefficients and nonempty surface/volume VTK
artifacts. It failed the declared turbulence-residual criterion. Further
inspection identified fixed body-axis force directions despite rotated inflow,
reference-area inconsistency with the thin extrusion, and absent y-plus evidence.
These are active scientific/reporting corrections; none are accepted limitations
of the intended qualified release.

The official SU2 8.5.0 Linux OpenMP archive was downloaded into a temporary
directory and verified against the release API's SHA-256 digest:
`aadc800cd9df34deff99d4725f5897f620c9f2979f62ab235313311bf501f09b`.
Source: [official SU2 release](https://github.com/su2code/SU2/releases/tag/v8.5.0).
The archive contains a second ZIP; both layers were inspected before extraction.
The binary rejects `--version` with exit 109 and reports its version through
`--help`. Both discovery and the live harness now use the working command.

The generated SU2 smoke reached its successful exit, but the adapter rejected
NaN values in the mesh-orthogonality diagnostic as solver divergence. Investigate
the source of that metric and the correct failure classification; do not discard
invalid mesh evidence merely to make the smoke pass.

Verification after these lifecycle/discovery changes: **306 pass, 0 fail** across
the CFD and documentation selection; typecheck and lint pass. Independent review
passed 46 affected tests and found no remaining important issues within the
banner, version-probe and inventory changes.

## Other feasibility findings (not accepted milestones)

- R0 historical branches: the current tree already has the student contribution
  guide/status matrix, Ctrl+F overlay with focus guards and capture scenario, and
  Kitty cell-size placement. The May dependency versions/migration proposal are
  superseded by the current pinned runtime and dependency/security baseline.
  No old branch needs a wholesale merge; retain them as historical references.
- R8: a temporary `Bun.build` experiment using the installed OpenTUI Solid build
  plugin compiled the existing CLI/TUI entry into a Linux x64 executable. In an
  empty working directory, with isolated AeroTUI data and no tools on `PATH`,
  `--help`/`--version` worked and a 120×40 PTY rendered all eight tabs and exited
  with code 0 after `q`. This is startup feasibility only: the production build,
  owned runtime assets, other workflows, terminal rendering review and other
  native targets still need implementation and validation.
