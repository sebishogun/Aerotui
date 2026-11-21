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

## 2026-09-06 — Restore live visual QA and fix the first screenshot findings (R6/R7)

Reused the existing `scripts/e2e/readme-shots.sh` harness rather than the older
helpers with obsolete tab numbers and compositor commands. Its new `--layout`
mode captures all eight tabs plus CFD editing, the final CFD condition, Help,
the CFD guide and Command Mode at **160×50, 120×40, 100×30 and 80×24**.
It checks Kitty's actual cell grid after compositor resizing and asserts the
active tab, an empty private Vault, a visible alpha edit, persistence after
switching tabs and keyboard access to the final condition. It retains PNGs,
terminal text, dimensions, starting commit, staged/unstaged change summaries,
Git status and stderr in a unique ignored output directory. Failures retain a
last screenshot. README publication is a separate mode. Usage and the status
of historical helpers are documented in `scripts/e2e/README.md`.

The owner requested tickets before improvements and real screenshots after UI
changes. The following fixes were driven by those captures:

| Ticket | Confirmed problem | Implemented correction |
|---|---|---|
| [#338](https://github.com/sebishogun/Aerotui/issues/338) | Old scripts capture the wrong tabs and lack reliable isolation/assertions | Maintained layout mode, current navigation, owned cleanup and retained evidence |
| [#341](https://github.com/sebishogun/Aerotui/issues/341) | Active arrow stays on Airfoils; destinations disappear in narrow headers | Reactive indicator and compact labels showing all eight destinations |
| [#342](https://github.com/sebishogun/Aerotui/issues/342) | CFD labels/values collide and controls become unreachable | Stacked, scrollable conditions; selection follows keyboard navigation; scrollbar has its own space |
| [#343](https://github.com/sebishogun/Aerotui/issues/343) | Status mode/location/hints overlap | Protected mode/location widths, compact hints and bounded optional content/messages |
| [#344](https://github.com/sebishogun/Aerotui/issues/344) | Command title is overwritten by its shortcut legend | Separate title and shorter compact-window legend |
| [#347](https://github.com/sebishogun/Aerotui/issues/347) | An explicit empty Vault unexpectedly acquires the repository's 119 stored polars | Legacy migration only applies to the actual default vault, matching explicit-path intent |

The Vault issue copied the repository's tracked legacy data into the private
capture directory; it did not modify the source data. Child-process regressions
verify explicit argument/environment targets stay empty, default migration
still works, and the original legacy marker remains unchanged.

Before captures include `scripts/e2e/out/layout-20260906T014257Z-ouM1/`
(CFD collisions and the 100×30 footer failure) and
`layout-20260906T014810Z-zZPm/` (command title collision).
The final **52-capture run completed successfully** in
`scripts/e2e/out/layout-20260906T020509Z-z2AX/`. Actual PNG inspection confirmed
the scoped fixes, including the previously obscured `Re 6M` preset text and the
last CFD control at 80×24. Earlier complete runs retain useful before/after
states. The desktop returned to workspace 1; no capture window remained.

Verification: **122 targeted tests passed** across ten UI/harness/documentation
files before the final scrollbar assertion; the strengthened CFD regression
then passed all four sizes and the final harness contract passed all 30 tests.
Typecheck, lint, shell syntax and whitespace checks pass. Independent review
found two harness issues (a stale assertion and staged-change provenance), both
corrected, and independently passed the 38 vault/harness tests afterward.

The settled full suite at `61a09de7` then completed with **2,921 pass, 8 skip,
0 fail** across 251 files (409.48 seconds). This includes the strengthened
scrollbar and harness assertions. Log: `/tmp/aerotui-release-suite-61a09de7.log`.

This accepts the scoped fixes, not R6/R7 as complete. Screenshots also exposed
remaining short-window collisions in Analysis, Design, VSP, Vault, Chat, Git,
Help and the guide, tracked in
[#345](https://github.com/sebishogun/Aerotui/issues/345). Unlabelled geometric
thickness exaggeration is tracked in
[#346](https://github.com/sebishogun/Aerotui/issues/346). Native release-binary
captures, supported terminal protocols/themes, mouse interaction, loaded
results and the complete student workflow remain required. Solver/reference
corrections are tracked separately in
[#339](https://github.com/sebishogun/Aerotui/issues/339) and
[#340](https://github.com/sebishogun/Aerotui/issues/340). No qualified solver
support or full production readiness is claimed.

### SU2 mesh diagnostic investigation (#340)

The unchanged official SU2 8.5.0 binary was observed under GDB while running
the owned coarse mesh. Its mesh-quality routine passes `1.0000000000000002`
to `acos`, outside the mathematical domain. The source at pinned commit
`12eb826f049ef7f67df974dfcb44cf36ee07c0f8` computes a normalized dot product
without clamping roundoff before `acos` in `ComputeMeshQualityStatistics`.
An observational run counted **2,932 out-of-domain calls**, all finite with
maximum excess **2.2204460492503131e-16**. The process completed 200 iterations
and exited normally. Neither arguments nor binary were modified.

This establishes an upstream mesh-metric roundoff defect, not residual
divergence. Correct diagnostic classification and valid mesh-quality evidence
are still required; the adapter and qualification thresholds have not been
relaxed. Evidence: `/tmp/aerotui-su2-acos-count.log` and retained case
`/tmp/aerotui-su2-quality-EsERhm/runs/su2-live-Kp0rxU`.

## 2026-09-06 — Correct owned CFD reference dimensions and axes (#339)

The owned low-speed v2 contracts now scale geometry and every dimensional mesh
length by physical chord, use physical span times chord as the default reference
area, and configure/record the wind axes for the requested angle. Explicit SI
reference overrides remain literal; conflicting chord aliases and non-finite or
non-positive derived lengths/areas are rejected. SU2's emitted angle and velocity
use the same bounded periodic input, and its already projected coefficients are
not rotated again. Generated span is measured and checked against the request;
results preserve span, physical chord and nominal first-cell height. The legacy
tutorial retains its own unit-area convention. Old result contracts are retained.
The detailed dimensions and signs are recorded in the hybrid CFD design.

The new analytic regressions first reproduced wrong default areas, chord handling
and nonzero-angle force projection, then passed after correction. Additional
regressions caught an incorrect mesh span and SU2 angle/velocity disagreement.
**263 CFD tests pass**, including unchanged canonical unit-chord script hashes;
typecheck, lint, support-manifest consistency and the documentation tests pass.
Independent final review passed **78 affected tests** and found no remaining
important issue in the scoped implementation. Numerical qualification is separate.

Two actual Foundation 13 runs used the pinned NASA sharp NACA 0012 geometry,
coarse mesh, Re 6M, Mach 0.15, alpha 10 degrees and 2,000 iterations:

| Physical chord | Measured span | Reference area | Nominal first-cell height | Cells | CL | CD | CM |
|---|---|---|---|---|---|---|---|
| 1 m | 0.1 m | 0.1 m² | 0.0005 m | 7,226 | 1.0035907457 | 0.024793741383 | 0.005657348279 |
| 0.5 m | 0.05 m | 0.025 m² | 0.00025 m | 7,226 | 1.0035907457 | 0.024793741383 | 0.005657348279 |

Both completed normally with distinct mesh hashes and finite surface/volume
artifacts. They remain **diagnostic-only and unconverged**: nuTilda residual
`0.001299794243` exceeds `1e-5`, and y-plus evidence is absent. No tolerance was
relaxed. Retained cases and command logs are under
`/tmp/aerotui-owned-reference-v2-c1.w5MrcW` and
`/tmp/aerotui-owned-reference-v2-c05.G59xMs`; reproduction helper:
`/tmp/aerotui-owned-reference-v2.ts`. These precede numerical qualification.

A further opt-in live regression using the app's own finite-thickness generated
NACA 0012 revealed a separate pre-solver mesh failure: maximum non-orthogonality
74.63929426 degrees exceeds the unchanged 70-degree gate. It is tracked in
[#348](https://github.com/sebishogun/Aerotui/issues/348). The failing cell is behind
the trailing edge at the boundary-layer fan exit. Keep this regression and fix
the mesh; canonical reference success does not establish student-workflow success.

## 2026-09-06 — Resolve generated-airfoil fan exits (#348)

The generated finite-thickness NACA 0012 failed on one face just behind the
trailing edge, where a sparsely divided boundary-layer fan meets the outer mesh.
A temporary fan-resolution experiment isolated that cause. The final rule uses
Gmsh's documented global angular density, `ceil(pi * growth / (growth - 1))`,
yielding 16/19/25 elements per pi radians for coarse/medium/fine. The derivation
bounds outer fan arc length relative to the final radial layer thickness for
ordinary two-edge corners. It is a meshing heuristic; every generated mesh must
still pass the unchanged measured quality gates.

Independent source inspection caught ambiguous wording in Gmsh's per-point size
option, so the implementation uses the explicitly documented global
[`Mesh.BoundaryLayerFanElements`](https://gmsh.info/doc/texinfo/gmsh.html#index-Mesh_002eBoundaryLayerFanElements).
The Gmsh 4.15.2 source is pinned at `657c8e915f60405e6cad0c8ec7faf812bfff1a60`;
its normal-fan implementation converts density to angular intervals. Growth and
derived density are checked before template rendering.

Actual Foundation 13 checks on the public `generateNACA4("0012")` profile:

| Mesh | Cells | Maximum non-orthogonality | Maximum skewness |
|---|---|---|---|
| Coarse before | 9,179 | 74.63929426° — rejected | 0.8041633028 |
| Coarse corrected | 9,403 | 66.02479652° | 0.6288166806 |
| Medium corrected | 26,898 | 41.63264301° | 0.5260334788 |
| Fine corrected | 82,906 | 43.14147857° | 0.5880116866 |

The permanent opt-in live regression now validates all three generated mesh
levels and compares finite partial solves at 1 m and 0.5 m chord. Its final
strengthened form passed. The five-test live suite passed before that extension,
including the actual capability case and three canonical mesh conversions.
Commands use private data, deadlines and cleanup. This proves mesh/startup and
dimensional consistency, not convergence or reference accuracy.

The canonical sharp-profile fixtures were regenerated twice with identical
compressed hashes and updated template/script provenance. Their cell counts
are now 7,580 / 23,402 / 76,748; no geometry/reference input or quality limit
changed. **322 CFD/documentation tests pass**; typecheck and lint pass. The
qualification dry-run regression pins the new mesh hashes.
Independent final implementation review passed 44 affected tests and all three
fixture checksums, with no remaining important findings. This review is scoped
to the mesh fix and does not accept numerical qualification.

The settled full suite at `935e162f` completed with **2,937 pass, 9 skip,
0 fail** across 252 files (439.48 seconds). The extra skipped test is the
opt-in live generated-NACA regression, which was separately enabled and passed.
Log: `/tmp/aerotui-release-suite-after-fans.log`.

Retained reproduction: `/tmp/aerotui-owned-naca-mesh-repro.ts`, with measured
case summaries under the directories named by
`/tmp/aerotui-naca-fan-density-{coarse,medium,fine}.path`. The original failed
mesh is under `/tmp/aerotui-naca-mesh-coarse.EzEJkZ`.
`/tmp/aerotui-naca-fan-comparison.png` was inspected to check the local mesh
change; TUI screenshot evidence remains the separate R6 record above.

Follow-up inspection recovered actual Foundation y-plus data from the retained
reference case's `postProcessing/yPlus/0/yPlus.dat`: final min/max/mean are
11.9198 / 174.4953 / 59.5511. The adapter misses the file when console logging
is absent. SU2's compact-restart default also strips required Cp/y-plus columns
from surface CSV. These output corrections are tracked in
[#349](https://github.com/sebishogun/Aerotui/issues/349). A temporary unchanged
SU2 8.5.0 run with `WRT_RESTART_COMPACT= NO` produced both columns.

SU2 also stopped the earlier 200-iteration request at iteration 104 because its
default monitoring covered pressure alone. Explicitly including all velocity
components and SA continued the controlled repeat to iteration 199. Alignment
of solver stopping and the declared residual/force policy is tracked in
[#350](https://github.com/sebishogun/Aerotui/issues/350). Evidence is retained in
`/tmp/aerotui-su2-output-contract-zpvvqtjm`. Neither this output experiment nor
the recovered high y-plus values establish numerical qualification.

## 2026-09-06 — Preserve measured wall and surface output (#349)

Owned OpenFOAM results now read the actual `postProcessing/yPlus/0/yPlus.dat`
file, independently of console logging. The last airfoil-wall measurement must
match the final force sample. Missing, stale, duplicate, unordered, negative,
non-finite or inconsistent measurements fail with a typed output error. The
reader bounds bytes/lines, verifies case containment and the opened regular
file, and retains the byte count and SHA-256 with the measurement artifact.
A named-pipe regression reproduced a blocked open; nonblocking open now rejects
that file type before reading. Ephemeral cases preserve the measurements but
return no removed artifact paths. The tutorial adapter is unchanged.

SU2 explicitly requests primitive output fields and disables compact restart
filtering, which otherwise also removes Cp/y-plus from surface CSV in 8.5.0.
The golden config and a permanent opt-in output regression cover that behavior.
The output test uses the generated mesh and emitted config with the unmodified
solver; it checks the actual surface parser independently of the full adapter's
still-open mesh-statistic diagnostic issue (#340).

Validation: **346 CFD/documentation tests pass**, including the final missing-file
and named-pipe regressions. Typecheck, lint and support-manifest consistency pass.
Independent review passed 67 affected tests with no remaining important findings
in the scoped output fix. All **five real Foundation 13 integration tests pass**
with measured y-plus and artifact checks (73.48 seconds), and the **pinned SU2
8.5.0 output regression passes** (12.61 seconds). Logs:
`/tmp/aerotui-yplus-live.log`, `/tmp/aerotui-su2-surface-live.log`,
`/tmp/aerotui-yplus-final-targeted.log`. No TUI layout changed in this fix.

The recovered values are evidence, not acceptance. Wall-resolution gating and
new near-wall meshes remain tracked in #351; solver stopping policy remains
#350. The support manifest remains unqualified pending the numerical studies.

## 2026-09-06 — Make small-window Help readable and keyboard accessible (#345)

Help's footer now has room for both its divider and text, and cannot shrink
onto the outer border. Navigation titles use their measured wrapped height.
PgUp/PgDn scrolls the keybinding list; changing section returns it to the top.
The visible footer and help data document those controls. This is the first
scoped #345 fix; Analysis, Design, VSP, Vault, Chat, Git and Guide still need
separate layout work.

The new rendered regression failed before the fix and now passes at 80x24,
100x30, 120x40 and 160x50. **56 Help/harness tests pass**, as do typecheck,
lint and documentation checks. Independent review repeated those 56 tests
and inspected the 80x24 before/after behavior, with no important findings.

The maintained real-terminal harness now takes **56 captures**, adding a
paged Help screenshot at each size. It drives PgDn to the bottom and verifies
that changing section returns to the top. The complete run passed at
`scripts/e2e/out/layout-20260906T095059Z-agUy/`; actual Help PNGs at all four
sizes and the small/large paged views were inspected. The footer is inside
its border, the active section remains visible, and lower bindings are
reachable. Desktop workspace 6 was restored. Earlier before images are in
`layout-20260906T020509Z-z2AX/`. A prior interrupted-session launch at
`layout-20260906T032119Z-uHqV/` never opened its window and is incomplete,
not passing evidence. No product or threshold change is inferred from screenshots.

## 2026-09-06 — Apply complete SU2 convergence evidence (#350, #352)

The owned steady config now monitors pressure, all velocity components and SA,
uses the requested iteration budget, and applies the exact resolved force-window
and residual policy to final output. SU2's native relative Cauchy calculation is
not equivalent to that absolute force span, so `CONV_STARTITER=ITER` prevents
premature native stopping. Requests can tighten the matched-model minimum but
cannot remove required residuals or weaken its sample counts/tolerances.
Unknown residual names are rejected before meshing. Provenance records the
resolved policy; timeouts and cancellation remain independent.

Review caught two further scientific acceptance gaps, both reproduced and fixed:
velocity acceptance must use the worst of X/Y/Z, and history must contain every
iteration independently of screen/field output cadence. The complete ordered
0..ITER-1 history is checked before qualification. Duplicate, unordered, missing
or prematurely terminated output cannot qualify. The returned histories retain
a bounded dense tail; reducing that display bound does not reduce validation.
A regression demonstrates an oscillation hidden between every-25th samples and
requires it to remain unconverged using the full history.

Actual SU2 output also exposed #352: the `ITER` group expands to time, outer and
inner iteration axes, which the parser correctly rejected as ambiguous. The
owned steady config now requests `INNER_ITER` explicitly. Parser ambiguity
checks were preserved.

**361 CFD/documentation tests pass**, along with typecheck, lint and support
manifest consistency. Independent final review passed 56 affected tests after
both findings were fixed. The final pinned SU2 8.5.0 live regression on Bun
1.3.14 passed with screen/field cadence 25, **200 history rows and final iteration
199**, retaining actual surface Cp/y-plus. It confirms that pressure reached
the former threshold while velocity remained above it and the solver continued.
Log: `/tmp/aerotui-su2-every-iteration-live.log` (20.95 seconds).

These changes do not accept SU2's mesh-statistic NaN (#340) or wall-resolution
and numerical qualification (#351). Its full adapter integration still requires
#340; the separately exercised output/history contract is now verified.

## 2026-09-06 — Settled full-suite baseline after Help and SU2 fixes

On unchanged commit `4ee7a991`, the complete isolated Bun 1.3.14 suite passed:
**2,980 pass, 10 skip, 0 fail**, 2,990 tests across 253 files in 413.10 seconds.
Log: `/tmp/aerotui-release-suite-4ee7a991.log`. The skipped opt-in integrations
are not certified by this suite; separately documented real solver runs remain
their evidence. This is the baseline before the #353/#354 OpenFOAM changes.

## 2026-09-06 — Complete OpenFOAM convergence and final field evidence (#353, #354)

The two owned backends now share convergence-policy resolution. OpenFOAM uses
the resolved request/model minimum in final acceptance and provenance; unknown
residual fields are rejected before meshing. Native residual-only stopping is
disabled in both Foundation and OpenCFD templates so it cannot bypass the force
window or requested budget. Every solved iteration must appear exactly once in
order. Sparse, missing, duplicate, reordered and prematurely terminated histories
remain diagnostic-only. Plot bounds do not reduce acceptance evidence.

Real Foundation output exposed an initial time-zero row absent from the mocks.
It remains in plots but is excluded from solved-iteration counts. Tests cover
99 solved samples plus the initial condition, ensuring that does not satisfy a
100-sample minimum. The final log time must match the forces; larger pressure/SA
initial residuals cannot be overwritten by later corrector solves. The legacy
tutorial parser remains separate.

Every-iteration scalar wall output is separated from full-field writes. Foundation
uses its documented empty `objects` list; OpenCFD uses `writeFields false`.
The final `writeObjects` snapshot includes p, U, nuTilda, nut, phi and yPlus,
and `foamToVTK` selects the requested final iteration explicitly. Foundation
uses time names in exported filenames. This fixes both unscheduled y-plus field
directories and stale exports when the budget is not a field-cadence multiple.
Source references: [Foundation 13 yPlus](https://cpp.openfoam.org/v13/classFoam_1_1functionObjects_1_1yPlus.html),
[OpenCFD 2312 yPlus](https://api.openfoam.com/2312/classFoam_1_1functionObjects_1_1yPlus.html),
[OpenCFD writeObjects](https://api.openfoam.com/2312/writeObjects_8H_source.html).

**380 CFD/documentation tests pass**, along with typecheck, lint and support
manifest consistency. New regressions failed before the fixes. Independent #353
review passed 109 affected tests. #354 review found OpenFOAM's single-value time
selector can select a nearby snapshot when the requested time is absent. The
fix preflights all six final fields as nonempty bounded regular files and uses
the equal-bound `N:N` range. Missing/empty field regressions require failure
before converter launch. An actual Foundation `foamListTimes` experiment selected
200 for `-time 203`, and nothing for `-time 203:203`, with only earlier snapshots
available: `/tmp/aerotui-openfoam-time-selection.json`. Final independent review
passed 63 affected tests with no remaining important findings.

All five Foundation tests passed after the convergence change (74.73 seconds).
The strengthened final-field run then passed both physical chord cases with
cadence 25 and budget 203; the final exact-range rerun passed in **45.73 seconds**:
time-zero plus all 203 solved force
rows, final scalar wall measurement, real surface/volume VTK at 203, final p/U/
nuTilda/yPlus fields, and only initial conditions, two periodic snapshots and one
final snapshot retained. The intermediate first attempt expected no time-zero
row and failed; it is not passing evidence. Logs:
`/tmp/aerotui-openfoam-convergence-live-final.log`,
`/tmp/aerotui-openfoam-exact-fields-live.log`,
`/tmp/aerotui-openfoam-exact-fields-regressions.log`.
The other four live capability/canonical tests passed after the field-template
change in 33.74 seconds: `/tmp/aerotui-openfoam-final-fields-capability.log`.

OpenCFD template/source checks are not a live OpenCFD pass. The support manifest
remains unqualified, #351 near-wall acceptance and numerical studies remain open,
and #340 still blocks the complete SU2 adapter. No TUI layout changed here.

## 2026-09-06 — Resolve the installer design and track false verification (#355)

The handover's three design alternatives are compared in
[the unified installation design and plan](../plans/2026-09-06-unified-dependency-installation.md).
The selected approach is a declarative dependency/feature catalog with specialist
probe and route adapters behind a shared asynchronous report, planner and executor.
The document inventories all current engines, viewers, AI CLIs/providers, Git
helpers and selected-route build requirements, and sets the concrete migration,
consent, verification, repair and real-terminal acceptance sequence. R1's design
comparison is complete; implementation remains pending.

Source inspection confirmed #355: the current post-install path calls every
requested identifier absent from the report's missing list installed, even when
the report never probed that identifier. A mapped/unknown request and several
OpenVSP build prerequisites can therefore report false success. Fixing this
requires positive observations from the shared inventory. The issue was filed
before implementation; no installer behavior changed in this documentation step.

## 2026-09-06 — Positive presence guard and unified report contracts (#355, #356)

The legacy installer now requires a positive observation from its fresh report
before including a dependency in `installed`. Both an unknown identifier and
the mapped but unprobed GLM library reproduced false success before this fix.
Controlled no-op installation tests now leave those dependencies unverified;
the existing refresh test also confirms an installed OpenVSP API is observed
after cache invalidation. This is an immediate presence guard, not the final
operational verification or build-library adapter migration.

The new static catalog covers **46 dependency identities and 27 features**,
including AI CLIs/providers, CFD utilities, managed bridges and selected-route
build prerequisites. Pure immutable reports distinguish detection, activation,
compatibility, operation and scientific qualification. Missing observations stay
unchecked; operational status requires consistent passing functional evidence.
Managed bridge readiness does not require a separate system Python. OpenFOAM's
field converter is required only for the field-export feature.

The injected asynchronous collector bounds concurrency and deadlines, prioritizes
selected requirements, preserves cancellation and errors as inconclusive, and
records scan completion independently of core readiness. Review reproduced a
timeout releasing its worker slot before cleanup and optional inventory starving
selected features. Both have regression tests and are fixed: cancellation keeps
the slot through a two-second cleanup grace, and unfinished cleanup stops further
work while naming unsettled adapters. A real owned shell that ignores TERM is
reaped through the process-tree runner's KILL escalation before collection returns.

**105 dependency/documentation tests pass**, plus typecheck and lint. Logs:
`/tmp/aerotui-dependency-contracts-final-tests.log`,
`/tmp/aerotui-dependency-collector-review-red.log`,
`/tmp/aerotui-dependency-collector-owned-process.log`,
`/tmp/aerotui-dependency-contracts-types.log`,
`/tmp/aerotui-dependency-contracts-lint.log`.
The six new source/test files are added to the security inventory as pending.
Independent follow-up review passed 28 collector/report tests, reproduced maximum
concurrency of one with zero active probes at return, and found no remaining
important issues in the cleanup, priority and completion-metadata changes.
No TUI layout changed in this step. These contracts are not yet connected to
host adapters or adopted by CLI/MCP/TUI; R1/R2 and both tickets remain open.

## 2026-09-06 — Bounded shared PATH evidence (#357)

Host-adapter inspection found the shared async PATH finder discarded the cause
of lookup failures, read stdout without draining/capping stderr, lacked caller
cancellation and terminated only its direct child. Windows `where` output could
also join multiple matches into one invalid path; that regression failed before
the change. Issue #357 tracks this prerequisite to full host reporting.

The finder now uses the existing owned process-tree runner, a five-second default
deadline, caller cancellation and a 64 KiB combined output bound. Structured
evidence distinguishes a conclusive PATH absence from failed, interrupted or
invalid lookup output. The compatibility API selects the first absolute path and
continues returning null when no path can be established. Existing asynchronous
Docker, AI CLI, OpenVSP and dependency callers use the bounded implementation;
managed-location discovery and operational readiness remain specialist adapters.

**82 affected tests pass across 11 files**, plus typecheck and lint. Real fixtures
exercise runtime PATH changes, stderr flooding and cancellation of a finder with
an owned child. A live host check found Git, Python and CMake and correctly
reported a deliberately absent command in ten milliseconds. Logs:
`/tmp/aerotui-path-evidence-green.log`,
`/tmp/aerotui-path-evidence-callers.log`,
`/tmp/aerotui-path-evidence-live.json`,
`/tmp/aerotui-path-evidence-types.log`,
`/tmp/aerotui-path-evidence-lint.log`.
The two changed files remain pending in the security inventory. No TUI layout
changed; the maintained screenshot acceptance remains required for UI changes.

Review then reproduced two inherited process-runner defects and opened #358:
a redirected descendant ignoring TERM could survive its leader's early exit,
and the output cap applied separately to stdout and stderr. Both new regressions
failed before correction. Termination now retains settlement and escalation
until group termination has been issued; an exited leader cannot cancel that
cleanup. POSIX cleanup ends early only when its group no longer exists. The
referenced escalation timer keeps cleanup alive after leader exit, and Windows
settlement waits for its taskkill operation. Captured streams share one byte
budget. A real split-stream PATH fixture also confirms excess output cannot
produce positive discovery evidence.

After these changes, **448 tests pass across 37 PATH, process, collector,
installer, CFD and documentation files**, plus typecheck and lint. Logs:
`/tmp/aerotui-runner-boundaries-red.log`,
`/tmp/aerotui-runner-boundaries-regressions.log`,
`/tmp/aerotui-runner-boundaries-types.log`,
`/tmp/aerotui-runner-boundaries-lint.log`.
The intermediate full suite at `/tmp/aerotui-release-after-deps.log` was stopped
before runner changes and is not final passing evidence. No failures had been
recorded when it was stopped. The latest settled full-suite baseline remains
`4ee7a991` until a complete run on the final source passes.

Independent review confirmed both original reproductions are fixed, including
an isolated Bun process with no extra event-loop keepalive. It then exposed a
late event overwriting the deferred terminal result. The runner now retains the
first result throughout cleanup; the failing regression is retained at
`/tmp/aerotui-runner-deferred-result-red.log`. All three strengthened variants
(late error, duplicate close, and both) passed separately after the broad run:
`/tmp/aerotui-runner-deferred-result-green.log`. Final scoped review confirmed
all three and reported no remaining findings. Windows cleanup was not live tested.

## 2026-09-06 — Settled dependency/process baseline and real-terminal follow-up

The complete isolated suite on `e6ae7199` passed with **3,056 pass, 10 skip,
0 fail**, 3,066 tests across 256 files in **443.92 seconds**. Typecheck and lint
also passed on that commit. Logs: `/tmp/aerotui-release-suite-e6ae7199.log`,
`/tmp/aerotui-release-e6ae7199-types.log`,
`/tmp/aerotui-release-e6ae7199-lint.log`. Opt-in solver skips remain separate
from the previously recorded live solver evidence.

The maintained real-terminal harness completed **56 captures** across 160×50,
120×40, 100×30 and 80×24, including all eight tabs, CFD editing and scrolling,
Help paging, the guide and commands. Evidence:
`scripts/e2e/out/layout-20260906T113645Z-24Cb/`. Twelve PNGs were inspected across
all four sizes: 160×50 VSP/Analysis, 120×40 CFD, 100×30 Analysis, and 80×24 VSP,
CFD editing, paged Help, Analysis, Design, Chat, Git and commands. Corrected CFD
controls, Help footer and command overlay remain intact. The known compact
layout collisions (#345) and geometric exaggeration (#346) remain visible.
The desktop returned to workspace 6.

This capture also identified two concrete follow-ups, filed before fixing:
#359 covers VSP actions advertising GUI launch when the GUI is absent and
mixing GUI/API availability; #360 covers an EIO from background restoration
after the terminal closes. The latter appears in `app-stderr.log`, so completed
captures do not constitute a clean-shutdown pass. Both findings are retained
alongside the screenshots; they are not concealed by the successful harness exit.

## 2026-09-06 — Closed-terminal restoration (#360)

Shutdown now awaits a bounded terminal reset and preserves the first requested
exit status even if restoration throws or rejects. The reset writes the existing
escape sequence once and handles both write-callback failures and asynchronous
stream errors, including delayed stream destruction. A stalled write cannot
hold the coordinator open beyond 250 ms; its error guard remains until completion
or closure. No layout or keybinding changes are included.

The first coordinator-only correction passed its tests but still emitted EIO in
the real-terminal rerun (`scripts/e2e/out/layout-20260906T114424Z-vh2D/`). That
failed acceptance led to the stream handling correction. The next maintained
run completed all **56 captures**, with only the Bun startup banner in app stderr:
`scripts/e2e/out/layout-20260906T115020Z-zeYT/`. Inspected PNGs: 160×50 Airfoils,
120×40 CFD, 100×30 paged Help and 80×24 commands. Existing compact-layout and
geometry issues remain tracked separately.

Independent review then reproduced a delayed-destruction error; its failing
regression was added before correction. On the final source, **103 targeted
tests pass across six files**, plus typecheck and lint. Review confirmed 21
focused tests and a clean isolated closed-PTY exit with status 129 and no EIO,
with no remaining findings in this scope. Logs:
`/tmp/aerotui-terminal-close-red.log`,
`/tmp/aerotui-terminal-delayed-error-red.log`,
`/tmp/aerotui-terminal-close-regressions.log`,
`/tmp/aerotui-terminal-close-types.log`,
`/tmp/aerotui-terminal-close-lint.log`,
`/tmp/aerotui-terminal-close-final-layout.log`.
The full-suite baseline above predates this scoped change; it is not claimed
as a full-suite run of this source. The new test remains pending in the security
inventory. The fix is local, pending integration.


## 2026-09-06 — Truthful VSP setup and compact status (#359)

The VSP landing screen distinguishes Python API, desktop GUI, VSPAERO and
vspscript evidence. A script binary no longer counts as the desktop GUI.
Creation and installer actions follow the available components; loading,
missing and failed checks have distinct guidance. Status details scroll while
view/action keys remain visible, and view-switch keys are consumed once.
Removed vspscript paths and failed refreshes no longer retain successful state.
Help and keybinding documentation describe the current actions.

The scoped VSP acceptance run passed **149 tests across nine files**. A later
full suite exposed a stale source assertion expecting the old inline resolver;
it now follows the async setup helper, with the behavioral responsiveness tests
retained. The subsequent combined CFD/VSP acceptance passed **380 tests across
34 files**, plus typecheck and lint. Logs:
`/tmp/aerotui-vsp-setup-acceptance-final.log`,
`/tmp/aerotui-cfd-cache-review-final-affected.log`,
`/tmp/aerotui-cfd-cache-review-final-types.log`,
`/tmp/aerotui-cfd-cache-review-final-lint.log`.

The final maintained terminal run completed **60 captures** at 160×50, 120×40,
100×30 and 80×24, including VSP paging, opening installer and geometry choices,
returning to status, CFD editing/scrolling and all eight tabs. Evidence:
`scripts/e2e/out/layout-20260906T125602Z-umWh/`. Eight PNGs inspected: VSP at
160×50/100×30/80×24, 80×24 VSP details, 120×40 CFD, and 80×24 CFD editing,
last setting and commands. Status/actions/footer remain legible and setup
claims match this host (Python API available, desktop GUI absent). App stderr
contains only the Bun startup banner. Independent scoped VSP review reported
no remaining findings.

Failed intermediate navigation captures remain recorded: `layout-20260906T120833Z-5LMJ`
returned too quickly after Esc; `layout-20260906T121636Z-qFbW` exposed a wrapped
Create header, tracked under #345; `layout-20260906T122130Z-js5u` unexpectedly
landed on Model at 100×30. That last failure did not reproduce in the final
matrix, and its cause has not been established. The completed capture does not
qualify the compact Create/installer/populated Results screens. Their existing
layout work remains #345; automatic display probing/preferences remain #361.

The full suite on the intermediate combined source was **3,102 pass, 10 skip,
4 fail**, 3,116 tests/259 files in 171.99 seconds. Besides the corrected VSP
assertion, three XFOIL failures reproduce with a long temporary path and pass
with a short one, now tracked separately. This is not a full-suite pass.
Log: `/tmp/aerotui-cfd-cache-full-suite.log`.


## 2026-09-06 — Fast CFD setup detection with invalidation (#362)

Routine OpenFOAM detection no longer generates a Gmsh mesh or executes a solver
capability case. It collects installation facts asynchronously and persists a
bounded, private cache for five minutes. Hits revalidate the selected activation
script, executable/search paths, shipped/user/versioned/site configuration,
lookup helper and relevant environment. Installation attempts invalidate before
execution and again after completion, including failure or partial changes.
An explicit recheck invalidates immediately. Concurrent readers share a check;
a persistent epoch rejects evidence from before another process's invalidation.
Only installation facts are persisted, never a solver or numerical verdict.

A miss performs two bounded environment inspections and requires matching facts
and an unchanged configuration fingerprint across the second inspection. This
prevents pairing facts read before an edit with metadata read afterward.
Malformed/expired records, removed/replaced tools, relative activation paths,
runtime changes and in-flight setup changes have regressions. Explicit owned
and tutorial capability reports also include the shared environment/epoch in
their cache identity. Public run preparation, CLI/router checks, field setup and
ParaView launch now use asynchronous detection; ParaView checks have a live
heartbeat regression and contain launch failures.

Measured on this Foundation 13 host, isolated app data, unchanged binaries:

| Measurement | Time |
|---|---:|
| Old routine detection (included capability solve) | 11,938.37 ms |
| Stable uncached detection after correction | 4,412.02 ms |
| Fresh process reusing the persisted record | 4.37 ms |
| Subsequent check in the same process | 0.88 ms |

The old raw baseline log was overwritten during the first comparison; the
original tool output's timings are retained explicitly as an observation in
`/tmp/aerotui-cfd-load-before-observation.json`. Final logs:
`/tmp/aerotui-cfd-load-stable-cold.log`,
`/tmp/aerotui-cfd-load-stable-repeat.log`. These measure discovery after module
import, not whole-app startup, UI rendering or solver execution. Custom shell
configuration outside the tracked standard settings is bounded by expiry or an
explicit recheck. Cache I/O failure falls back to fresh inspection.

The final affected suite passed **380 tests across 34 files**, plus typecheck
and lint. Independent final review passed **24 detection/probe tests** and found
no remaining scoped issues. Regressions were first observed failing, including
configuration edits during inspection and runtime changes to capability evidence.
Logs: `/tmp/aerotui-cfd-config-during-inspection-{red,green}.log`,
`/tmp/aerotui-cfd-capability-context-{red,green}.log`,
`/tmp/aerotui-cfd-cache-review-final-{affected,types,lint}.log`.

The actual Foundation capability/alpha-zero integration tests passed **6 tests
across two files in 122.54 seconds** on the async caller changes, before the final
cache stability/context refinements (`/tmp/aerotui-cfd-cache-final-live.log`).
The real TUI capture and inspected PNGs in the preceding VSP entry also exercised
CFD detection/editing. No solver qualification is inferred from these checks:
#340 (SU2), #351 (near-wall/numerical qualification), unified installer adoption,
other native platforms and student workflows remain open. The intermediate
full-suite failure above is retained; XFOIL long-path failures are #364.


## 2026-09-06 — CFD guidance states the diagnostic scope (#363)

The CFD empty state, quick Guide, Learn manual/theory and linked panel/tool
guides now describe the current diagnostic steady-RANS workflow and evidence
needed to trust a result. Unqualified superiority and reliable stall claims
have been removed; the Foundation foamRun tutorial and its requested-Mach
restriction are stated accurately. Generated Learn Markdown/index is refreshed.
The documentation generator also changed unrelated diagram PNGs because of the
local rendering environment; those generated-only changes were discarded.

Documentation/Learn/CFD layout checks passed **139 tests across nine files**;
a later combined run including XFOIL passed **184 across twelve files**.
Typecheck and lint pass. Logs: `/tmp/aerotui-cfd-guidance-tests.log`,
`/tmp/aerotui-xfoil-guidance-affected.log`,
`/tmp/aerotui-xfoil-long-types.log`, `/tmp/aerotui-xfoil-long-lint.log`.

Real-terminal capture `layout-20260906T130847Z-OI0M` completed 60 images and
revealed that the separate quick Guide still contained the old claim. After
correcting it, `scripts/e2e/out/layout-20260906T131350Z-xF71/` completed another
**60 captures**, all eight tabs/four sizes, CFD editing/scrolling and Guide
open/close. Inspected final PNGs: 80×24 CFD editing and Guide, 120×40 CFD.
The changed guidance and compact Guide title are visible without the former
header overlap. App stderr contains only the Bun startup banner.

That review originally reported missing leading glyphs under #365. This was
a visual-review error: the later pixel audit below finds identical, complete
title/footer pixels in the alleged broken and working captures. The successful
harness and corrected guidance do not certify complete visual release readiness.
Scientific qualification remains open.


## 2026-09-06 — XFOIL long and spaced paths (#364)

The three XFOIL failures found by the long-path full suite reproduce independently:
the same live file passes **9 tests** with a short temporary path, while a long
path produces **6 pass/3 fail** (empty Cp, empty boundary layer, unconverged
coordinate analysis). A new regression with a long path containing spaces also
failed with zero Cp samples before correction. Logs:
`/tmp/aerotui-xfoil-cache-followup-{short,long}.log`,
`/tmp/aerotui-xfoil-long-temp-{red,green}.log`.

Batch execution now uses a private working directory and short relative names
for LOAD/CPWR/DUMP/SAVE. Input copying, output transfer and directory cleanup are
asynchronous. Relative source/executable paths are resolved before changing the
child directory, and the PTY launcher quotes executable paths. The existing
result parsers and temporary-file ownership/cleanup remain in place.

The combined affected run passed **184 tests across 12 files**. Typecheck and
lint pass after correcting a path-resolver name shadowing the Promise resolver.
Independent review passed **57 tests across four files** and additionally
verified relative LOAD paths, executable paths with spaces/apostrophes,
byte-identical SAVE output and cleanup after a missing-input failure. No
remaining scoped findings. Logs: `/tmp/aerotui-xfoil-guidance-affected.log`,
`/tmp/aerotui-xfoil-long-types.log`, `/tmp/aerotui-xfoil-long-lint.log`.

The full suite in the original long temporary directory passed **3,110 tests,
10 skips, 0 failures**, 3,120 tests across 259 files in **180.24 seconds**
(`/tmp/aerotui-release-cache-xfoil-suite.log`). The small resolver-alias correction
landed while this run was in progress, so a repeat on the settled committed
source is still required. No additional desktop UI change is included here.
Windows/macOS native execution is not certified by this Linux run.


## 2026-09-06 — Settled cache/XFOIL baseline and repeated visual check

The complete isolated suite on **`becbca18`** passed **3,110 tests, 10 skips,
0 failures**, 3,120 tests across 259 files in **170.81 seconds**. This repeat
used the same long temporary directory as the original XFOIL failure and began
after the resolver correction was committed. Log:
`/tmp/aerotui-release-cache-xfoil-final-suite.log`; source record:
`/tmp/aerotui-release-cache-xfoil-final.sha`. Typecheck and lint on the same
runtime source passed as recorded above. This supersedes the intermediate
suite as the current complete-suite baseline, while retaining all earlier
failed evidence. Opt-in CFD skips remain separate from real solver acceptance.

A further maintained run completed **60 captures** with only the Bun startup
banner in stderr: `scripts/e2e/out/layout-20260906T132137Z-DRhF/`.
Inspected 80×24 CFD editing, last setting and Guide PNGs. Browser title/footer
characters are complete in this repeat, and the revised guidance remains
readable. The later pixel audit below disproves the earlier #365 report. The VSP navigation failure recorded
above also did not recur in this run. No support tuple is numerically qualified;
#340, #351, #356, #361 and the remaining release roadmap gates remain open.

## 2026-09-06 — Explicit asynchronous VSP launch and private launchers (#361/#366)

Confirmed that opening VSP with only its Python API available still ran display
inspection and wrote global OpenVSP preferences. The tab now only checks
capabilities. All GUI launch callers await bounded asynchronous preparation and
handle spawn failure. Display inspection permits cancellation and finite
fallbacks; optional window resizing selects the launched PID's window. Preference
read/write helpers are asynchronous and remain explicit operations.

Inspection also found generated launch scripts persisted unrelated inherited
environment variables in a world-readable executable and used unsafe shell
quoting (#366, filed before remediation). Generation now persists only display
overrides and explicitly supplied entries, quotes literal values/paths, preserves
arguments, and resolves the display number in the execution session. Installation
creates missing parent directories and atomically writes a mode-0700 launcher;
failed replacement preserves existing data and removes owned temporary files.
Only synthetic environment values were used in reproduction.

Regression evidence: `/tmp/aerotui-vsp-display-launch-red.log` records four
original failures; `/tmp/aerotui-vsp-mount-display-red.log` records the unwanted
preference action; `/tmp/aerotui-vsp-display-edges-red.log` records the stale
display number. Affected acceptance passed 59 tests in five files in 14.49 seconds
(`/tmp/aerotui-vsp-display-launch-acceptance.log`). Typecheck and lint passed
(`/tmp/aerotui-vsp-display-final-{types,lint}.log`). Independent review found a
test portability issue: Linux `xrandr` expectations were enabled on macOS. Those
checks now run only on Linux; a separate pre-aborted launch check covers POSIX
platforms. Native macOS/Windows GUI execution is not certified by these fixtures.

The maintained real-terminal run completed 60 captures at all four sizes:
`scripts/e2e/out/layout-20260906T133756Z-GGt3/`, log
`/tmp/aerotui-vsp-display-layout.log`. Inspected the 160×50 VSP, 80×24 VSP status
and scrolled details, 80×24 CFD editing and 80×24 Chat PNGs. VSP status/actions
and scrolling remain readable. The original claim that missing glyphs recurred
(#365) was disproved by the later pixel audit below. Compact Chat still has
overlapping content (#345). Thus this is
launch-change regression evidence, not complete visual release acceptance.

After the portability correction, the complete isolated suite passed **3,122
tests, 10 skips, 0 failures**, 3,132 tests in 260 files in **179.81 seconds**
(`/tmp/aerotui-vsp-launch-final-suite.log`). The run started after the final code
and test edits. Independent follow-up review passed all 11 launcher fixtures
and a simulated Darwin pre-aborted launch, with no remaining scoped findings.
Settled typecheck/lint logs: `/tmp/aerotui-vsp-launch-settled-{types,lint}.log`.

## 2026-09-06 — First real host adapters behind the shared report (#356)

Added explicit detection/verification mode to the collector and connected a host
report service to actual PATH tools, container clients and NeuralFoil. Routine
checks only inspect presence; explicit checks own bounded processes and preserve
cancellation/output-limit evidence as inconclusive. Git hashes the known empty
object without writing a repository; Python executes a structured version check;
NeuralFoil performs one finite sample analysis with positive drag. Version banners
and container runtime responses cannot become feature-operation success.

While aligning this with the real NeuralFoil bridge, confirmed its system-Python
fallback when the managed environment is absent. The report now follows that
same interpreter selection and inherited import environment. Routine system
fallback detection remains package-unchecked; explicit verification checks the
model. Cold NeuralFoil verification has the bridge's 20-second startup allowance.

The initial mode regression failed with undefined modes
(`/tmp/aerotui-dependency-mode-red.log`); eleven host contract checks failed
before the adapter implementation (`/tmp/aerotui-dependency-host-red.log`). Two
fallback regressions failed before the selection correction
(`/tmp/aerotui-dependency-host-fallback-red.log`). Final affected acceptance passed
**100 tests in six files, zero failures, 10.99 seconds**
(`/tmp/aerotui-dependency-host-final-affected.log`), including report/catalog,
collector cancellation, real shell fixtures, PATH and security-inventory checks.
New source/test files remain pending in the security inventory (686 entries).

The initial live host run detected Git, Python, managed NeuralFoil, CMake, Docker
and Podman in 10.80 ms and completed explicit checks in 946.45 ms. Git, Python
3.11.14 and NeuralFoil 0.3.2 passed functional checks. CMake 4.4.3 remained version
evidence; Docker 29.7.2 and Podman 6.1.1 responded but container execution remained
unverified (`/tmp/aerotui-dependency-host-live.log`). This is six-tool detection,
not whole-app startup or CFD qualification. A repeat after interpreter-mode
alignment is retained at `/tmp/aerotui-dependency-host-final-live.log`.

This slice does not yet adopt the new service in CLI/MCP/TUI. CFD, OpenVSP,
other scientific tools, fonts, provider services and libraries remain explicitly
unchecked in the new report pending specialist integration. They must use the
same activated environments as the actual features. The next work is those
adapters and surface parity, then reviewed install/activation/recovery plans.
The full suite on preceding `e172550e` remains 3,122 pass / 10 skip / 0 fail;
the affected checks above are the evidence for this subsequent adapter slice.

Independent review reproduced three additional environment-evidence failures:
isolated Python execution hid inherited `PYTHONHOME` errors; the Git check
rejected a working SHA-256 repository selected by `GIT_DIR`; and fresh NeuralFoil
lookup could disagree with the bridge's cached interpreter. All three new
regressions failed before their fixes
(`/tmp/aerotui-dependency-host-review-red.log`). Python now uses normal inherited
execution, Git accepts the known SHA-1/SHA-256 empty-blob hashes, and asynchronous
NeuralFoil inspection refreshes the shared bridge selection with an invalidation
generation. Combined checks after those corrections passed **145 tests in twelve
files** in 21.12 seconds (`/tmp/aerotui-dependency-host-reviewed-acceptance.log`).

Follow-up review exposed an invalidation during the model check itself. Two new
regressions failed (`/tmp/aerotui-dependency-host-generation-red.log`); the adapter
now carries the selection generation and executable file identity through the
check and rejects stale evidence after execution. All **23 host-adapter tests**
passed after that correction (`/tmp/aerotui-dependency-host-generation-green.log`).
Typecheck/lint logs are `/tmp/aerotui-dependency-host-settled-{types,lint}.log`.
The prior live repeat measured 15.48 ms detection and 730.16 ms verification,
with the same truthful six-tool states as before
(`/tmp/aerotui-dependency-host-reviewed-live.log`). No installation, container
execution or model download was performed by those checks.

Settled acceptance after the invalidation correction passed **147 tests in twelve
files, zero failures, 21.40 seconds**
(`/tmp/aerotui-dependency-host-settled-acceptance.log`). Typecheck/lint passed;
independent final review passed all 23 host tests with no remaining important
findings in scope. The settled live repeat completed six-tool detection in
23.08 ms and explicit verification in 709.85 ms, preserving the same readiness
states (`/tmp/aerotui-dependency-host-settled-live.log`). No UI change is included
in this adapter slice; the prior real-terminal evidence and remaining #345
visual defects continue to apply.

## 2026-09-06 — CFD evidence, cancellation and cache consistency (#356/#362/#367/#368)

The shared host report now handles OpenFOAM, its conversion/mesh utilities,
Gmsh, SU2 and ParaView. Cheap detection uses cached activated facts or bounded
PATH inspection. Explicit OpenFOAM solver and mesh-tool checks share a private
numerical case; Gmsh performs actual mesh generation and validation. Help/version
checks for SU2, ParaView and foamToVTK remain detection evidence. Scientific
qualification is independently resolved from the support manifest, whose zero
qualified entries remain unchanged. CLI/MCP/TUI adoption of this report is still
pending, and the public CFD workflow still needs its planned backend migration.

The facts cache now supports independent reader cancellation. Cancelling one
caller preserves work owned by another; cancelling the last waits for the owned
process to stop. Invalidating installation facts cancels in-flight stale work.
Regressions include a real sleeping process whose PID is gone before the final
cancelled reader returns, cancellation sharing and rejecting a stale result.
The helper also preserves an undefined promise rejection as a rejection.
Initial cancellation regressions: `/tmp/aerotui-cfd-cache-cancel-red.log`.

Filed #367 before tightening the owned OpenFOAM probe: solver exit zero alone
previously established model readiness. It now reads bounded, regular coefficient
output, requires the requested iteration 1 and finite coefficients, and rejects
missing, initial-only, wrong-iteration, nonfinite, duplicate and oversized output.
The private case directory is created and removed asynchronously. Seven original
regressions failed (`/tmp/aerotui-owned-probe-numerical-red.log`); 77 affected
checks passed after the change (`/tmp/aerotui-owned-probe-numerical-green.log`).
Independent review also exercised symlink/FIFO output and cancellation and found
no remaining important issue in that scope. This proves a finite step, not
convergence, accuracy or wall-resolution acceptance.

Filed #368 before correcting SU2's cache identity. Deterministic regressions
showed that a report cached only by executable/version could return Linux/x64
support to a Darwin/arm64 query or retain qualification after support evidence
changed (`/tmp/aerotui-su2-support-cache-red.log`). Reports now resolve current
support before reusing the platform/architecture/support-keyed bounded cache.

The first live seven-tool report measured 4,472.09 ms cold detection, 9,325.91 ms
explicit verification and 7.52 ms repeated detection
(`/tmp/aerotui-dependency-cfd-live.log`). Foundation 13 and its conversion/mesh
utilities passed the owned numerical case; Gmsh passed mesh generation. ParaView
6.1.1 and foamToVTK responded but remained detected; SU2 was absent from the normal
PATH. This does not erase the separate retained SU2 fixture or its #340 blocker.
No installation or interactive viewing was performed. These are report timings,
not whole-app startup measurements.

All six real Foundation 13 integration tests passed in 126.85 seconds
(`/tmp/aerotui-dependency-cfd-live-integration.log`), covering alpha-zero symmetry,
physical-chord similarity, generated and canonical mesh validation, complete
histories, final field exports and the new finite owned-probe evidence. These
checks do not establish scientific qualification or native OpenCFD support.

Initial combined acceptance passed 188 tests in eleven files in 13.11 seconds
(`/tmp/aerotui-dependency-cfd-acceptance.log`). Review then found setup/environment
changes during the final asynchronous fingerprint check. Both regressions failed
(`/tmp/aerotui-dependency-cfd-review-red.log`); before/after setup tokens and final
synchronous environment checks now reject those stale results. All 22 CFD adapter
checks passed after correction (`/tmp/aerotui-dependency-cfd-review-green.log`).
Independent final review passed 30 CFD/SU2 checks with no remaining important
findings in scope. New files remain pending in the 690-entry security inventory.

The maintained terminal script completed all 60 captures at four sizes:
`scripts/e2e/out/layout-20260906T144304Z-eXQJ/`, log
`/tmp/aerotui-cfd-report-layout.log`. Inspected the 120×40 CFD, 80×24 CFD editing
and last setting, 80×24 VSP details and 80×24 Chat PNGs. CFD controls and VSP
scrolling were readable. The later pixel audit below disproves the earlier
missing-glyph report (#365). Compact Chat overlap still reproduces
(#345). This is interaction and rendering regression evidence, not full student
or visual release acceptance.

Settled source passed the complete isolated suite: **3,184 pass, 10 skip,
0 failures**, 3,194 tests in 263 files in **184.71 seconds**
(`/tmp/aerotui-dependency-cfd-final-suite.log`). Typecheck and lint also passed
(`/tmp/aerotui-dependency-cfd-settled-{types,lint}.log`). No source edits followed
that suite. Both worktrees were rechecked: primary `main` remains `143edfef`, and
all implementation is in `feat/full-release`; nothing has been published.

A report repeat concurrent with the full suite completed but returned the three
owned OpenFOAM checks as inconclusive
(`/tmp/aerotui-dependency-cfd-settled-live.log`). That generic result alone does
not identify which interruption/identity guard fired. An isolated observed repeat
on the settled source passed in **9,452.98 ms**
(`/tmp/aerotui-dependency-cfd-observed.log`): all owned processes succeeded without
timeout, cancellation, output overflow or spawn failure; setup and file identities
remained stable. Foundation/mesh utilities and Gmsh were operational, while viewer
and converter checks remained detected. The concurrent repeat's subsequent
seven-tool detection took **9.01 ms**. These measurements do not certify performance
under arbitrary system load; interrupted verification remains inconclusive.

## 2026-09-06 — Numerical XFOIL/CalculiX setup checks and executable refresh (#356/#369)

The host report now selects XFOIL and CalculiX without running calculations in
detect mode. Explicit verification owns a headless viscous NACA 0012 point or an
elastic unit cube, requires successful exit and validates the requested finite
numerical output. Wrong-case, missing, duplicate, nonfinite and incomplete data
fail. Cancellation, timeout and excessive output remain inconclusive and wait
for owned process cleanup. Output files are private, regular and bounded to
64 KiB; process output is bounded to 256 KiB with a 15-second deadline.
The shared process runner now accepts bounded stdin and an isolated child
environment. These checks prove their small setup cases, not model qualification.

Filed #369 before correcting executable selection. The batch wrapper previously
ignored `XFOIL_PATH`; long-lived default wrappers and pools could retain an older
selection. Default jobs now resolve against current setup. Persistent sessions
also compare executable file/environment identity and replace their process
when either changes. Explicit binary options keep their explicit selection.
CalculiX's actual solve uses the same asynchronous selection as its verifier.

Initial numerical adapter tests failed before dispatch was implemented
(`/tmp/aerotui-scientific-adapters-red.log`). Real XFOIL 6.99 exposed a valid
nine-column polar variant with transition-index columns. A new regression failed
before accepting that exact optional header while retaining strict numerical and
duplicate-row rejection (`/tmp/aerotui-xfoil-polar-layout-red.log`). The first
default-refresh selection run had four failing regressions; the corrected batch,
pool and persistent paths passed (`/tmp/aerotui-xfoil-refresh-{red,green}.log`).

Review reproduced pending starts surviving shutdown, a missing PATH utility
hiding a standard installation, and CalculiX falling back to Bun's startup PATH.
The pending start now has shared ownership and cancellation; shutdown completes
its protocol wait without overwriting it with QUIT, terminates the process tree,
and waits for cleanup. Standard-path inspection follows inconclusive PATH
inspection. An isolated regression changes runtime PATH after Bun starts and
verifies the actual CalculiX invocation. Review independently passed **117 tests**
and exercised cancellation during replacement, restart and a TERM-resistant
descendant. No important findings remain in this scope.

Wrapper construction now performs no probe, so the live integration gate was
updated to await the shared selector. With an intentionally missing selection,
optional testing gives **1 pass, 9 skips, 0 failures**; `REQUIRE_XFOIL=1` gives the
expected failing availability contract with nine skipped calculations
(`/tmp/aerotui-xfoil-{optional,required}-gate.log`). On the installed binary, the
final live XFOIL suite passed **10 tests in 4.28 seconds**
(`/tmp/aerotui-scientific-final-xfoil-live.log`).

Real host-report detection took **8.59 ms**, and explicit verification took
**50.63 ms**. XFOIL 6.99 and CalculiX 2.23 passed their owned numerical cases
(`/tmp/aerotui-scientific-reviewed-live.log`). Two real persistent XFOIL solves,
separated by shutdown/restart, both converged at alpha 2 degrees and Re 1,000,000
with CL 0.2142, CD 0.0058 and CM 0.003, in 544.57/529.33 ms
(`/tmp/aerotui-scientific-session-live.log`). These are operation timings on this
Linux x64 host; they do not measure TUI startup or other native platforms.

The complete isolated suite passed **3,219 tests, 10 skipped, 0 failures** across
265 files in **185.56 seconds** (`/tmp/aerotui-scientific-full-suite.log`). Only the
live-test availability gate and documentation changed afterward; the gate was
then checked in the missing/required/installed states above. Final typecheck and
lint passed (`/tmp/aerotui-scientific-settled-{types,lint}.log`). Four new files are
pending in the **694-entry** security inventory; this does not complete its audit.

The maintained terminal harness completed **60 captures** in
`scripts/e2e/out/layout-20260906T153213Z-q3Oj/`
(`/tmp/aerotui-scientific-layout.log`). Inspected the 120×40 CFD, 80×24 CFD editing
and last setting, 80×24 VSP details and 80×24 Chat PNGs. CFD controls remained
readable. Compact Chat still overlaps (#345). The original claim that the VSP
label lost glyphs (#365) was a visual-review error, disproved by the later pixel
audit below. No UI source changes are in this slice.

Filed **#370** for the separate public CalculiX solve: it can read an older or
partial FRD after nonzero exit, has unbounded captured logs and lacks owned
cancellation. That workflow still needs fresh-result and completeness checks;
the private elastic-cube verifier does not establish its acceptance. OpenVSP and
remaining specialist adapters, public report adoption, install/activation plans,
CFD qualification, visual corrections, native targets and student acceptance
remain release gates. The primary checkout remains `main` at `143edfef`; all
implementation remains local to `feat/full-release` with no publication.

## 2026-09-06 — Reject stale and incomplete public CalculiX results (#370)

Starting from `74ec149b`, nine regressions reproduced public-solve false success:
nonzero exit with an older result, zero exit without a new result, nonzero exit
with newly written output, missing displacement/stress, truncated files,
nonfinite fields, mismatched final times and reuse of the fixed result path
(`/tmp/aerotui-calculix-fresh-red.log`). The solve now creates a private directory
per run and requires successful process completion plus a bounded, regular,
complete final FRD. Earlier result files and the source mesh remain unchanged.
Concurrent solves retain separate accepted paths.

Input and result I/O is asynchronous and bounded. Relative includes are expanded
against the source deck's lookup directory before the child uses its private
working directory. Each accepted run retains its standalone `solve.inp`, bounded
`solve.log` and validated `result.frd`; failed/cancelled runs remove their owned
directory. The fourth optional `AbortSignal` reaches executable selection and
the shared process-tree runner, and cancellation waits for cleanup. Tests cover
cancel before/during launch, timeout, excessive logs, result symlinks/FIFOs and
oversized files, concurrent runs, relative includes and include cycles.

The strict ASCII reader follows the official FRD record layout. It requires
closed blocks and final marker, consistent geometry/connectivity/counts,
complete displacement/stress on the result nodes at static step 1/time 1, known
component layouts and finite raw/derived values. Both short/long ASCII layouts
and Fortran D exponents have portable regressions. The legacy partial-field
parser now leaves absent quantities as NaN instead of fabricated zero; two tests
failed before this correction (`/tmp/aerotui-calculix-partial-red.log`). Invalid
load, distribution, constraint-fraction and material options also failed four
regressions before validation (`/tmp/aerotui-calculix-settings-red.log`).

The affected analysis/export/history/rendering/audit selection passed **106 tests
in seven files** in 9.32 seconds (`/tmp/aerotui-calculix-affected.log`). Two retained
portable format tests passed afterward (`/tmp/aerotui-calculix-format-green.log`).
Independent review passed 58 affected tests, then 32 following the partial-field
correction, exercised both format variants and found no important issue in the
scoped #370 change. Three new source/test files remain pending in the **697-entry**
security inventory; its release gate remains open.

The opt-in real public solve test passed in 665 ms
(`/tmp/aerotui-calculix-shell-live.log`): a two-element S8 shell produced complete
finite output, doubled displacement/stress when its elastic load doubled, and
preserved the first result and original input. This is an operation and linearity
check, not structural reference validation.

A real isolated CLI run created an 8-metre wing with three ribs and a spar,
meshed it and solved the nominal 120 kg × 2.5 g case. It completed in **12.41 s**
with exit zero and no stderr (`/tmp/aerotui-fea-public-acceptance.log`). The CLI
reported **65,119 result nodes, 8,046 rendered elements**, nominal load 2,943 N,
peak von Mises 5.84064 MPa and displacement 5.47676 mm. Its reported safety factor
47.2551 is output from that generated model, not a qualified design claim.
The isolated artifacts remain under `/tmp/aerotui-fea-acceptance-zCFshd/`.

Rendered and inspected the accepted field maps through `buildResultMesh`, the
same span orientation used by the TUI, and the repository's raster/PNG renderer:
`/tmp/aerotui-calculix-{vonMises,displacement}.png`, metrics in
`/tmp/aerotui-calculix-result-render.log`. Both show coherent wing geometry and
finite fields. These standalone plots do not prove populated TUI interaction.

The maintained real-terminal harness completed **60 captures** at four sizes in
`scripts/e2e/out/layout-20260906T160644Z-uGM3/`
(`/tmp/aerotui-calculix-layout.log`). Inspected 120×40 CFD and 80×24 CFD editing,
VSP details and Chat. CFD remained readable. Compact Chat still overlaps (#345).
The original missing-VSP-glyph claim (#365) was disproved by the pixel audit below.
The app stderr contains only its launch banner. No UI source changes are in this
slice; these captures do not close the remaining visual or student acceptance.

Filed **#371** from a separate coarse-mesh observation: a one-element fixture
assigned its nonzero elliptical load entirely to clamped nodes, producing a
complete all-zero solution for nominal 10/20 N loads
(`/tmp/aerotui-calculix-public-live.log`). Root selection, load transfer, mesh
refinement/reference accuracy and the interpretation of student safety factors
remain open. The two-panel fixture and complete CLI success do not accept those
physical-modeling gates.

Final full isolated suite: **3,251 pass, 11 skips, 0 failures**, 3,262 tests in
267 files in **201.18 seconds** (`/tmp/aerotui-calculix-full-suite.log`). It includes
both portable format regressions. Typecheck and lint passed
(`/tmp/aerotui-calculix-accepted-{types,lint}.log`). No production source edits
followed this suite. Verification is on Linux x64 with Bun 1.3.14 and CalculiX
2.23; the other native targets remain unaccepted. The primary checkout is still
`main` at `143edfef`; implementation remains local to `feat/full-release`.
After trimming trailing padding from three fixture parameter headers, all
30 controlled/portable CalculiX tests passed again
(`/tmp/aerotui-calculix-fixture-final.log`); numeric field widths are unchanged.


## 2026-09-06 — Pixel audit corrects the missing-glyph report (#365)

No rendering defect is demonstrated by the retained evidence. Earlier small-PNG
reviews incorrectly reported missing leading characters. Reading the original
pixels shows the complete `Ope` glyphs, and the relevant regions are identical
between the alleged broken and working captures. No renderer source was changed.

The RGB pixel audit compares half-open rectangles in the original 684×484 PNGs:

- CFD title `(38,116)–(134,135)`: SHA-256
  `ed65af0c8bf7ed00162e0db6ac5f6510c26d6920f1bfec43c9bae9f6e4719a7e`.
- CFD footer `(38,349)–(226,402)`: SHA-256
  `961b9c075c9efb19b856ff58116c50f07736be252efaf782de3c59cbb418db19`.
- VSP title `(38,116)–(134,135)`: SHA-256
  `abefa7a419269782fe1881d5d1c2cad062e44e316361e9b735283e29f9d048fa`.

The CFD regions match exactly across `layout-20260906T131350Z-xF71`,
`132137Z-DRhF`, `133756Z-GGt3`, `144304Z-eXQJ`, `160644Z-uGM3` and the new
`162427Z-x7XW` diagnostic. The VSP title matches across `144304Z-eXQJ`,
`153213Z-q3Oj` and `160644Z-uGM3`. These are suffixes of directories under
`scripts/e2e/out/layout-20260906T…/`. Every comparison has zero changed pixels.

The new diagnostic reused the maintained harness's private session, owned-window
capture, resize and cleanup functions. It drove all eight tabs through four
terminal sizes, edited CFD alpha at 80×24 and captured an immediate and delayed
PNG, paired ANSI/text and raw terminal bytes. Artifacts:
`scripts/e2e/out/layout-20260906T162427Z-x7XW/`; pixel report `pixel-audit.json`;
log `/tmp/aerotui-glyph-diagnostic.log`. The diagnostic exited successfully and
closed its owned terminal. Its two screenshots are diagnostic evidence, not a
complete matrix. The temporary driver is `/tmp/aerotui-glyph-diagnostic.sh`.

#365 is a false positive, not an intermittent product defect or a code fix.
Historical statements above are corrected accordingly. Subsequent visual reviews
must inspect the PNG and verify suspicious small glyphs against actual pixels
before claiming a rendering defect. Compact Chat's overlapping text is separately
visible in both PNG and terminal output, and remains under #345.


## 2026-09-06 — Chat first-run layout and supported setup instructions (#345/#372)

The 80×24 Chat setup painted wrapped instructions onto adjacent rows in both
PNG and terminal text. The first-run guide now has a scrolling body with
non-shrinking text and a fixed PgUp/PgDn hint. Paging works with Main focused;
without a provider, engaging Main does not claim an editor that is not present,
and one Escape leaves setup even in Vim mode. The compact header separates the
backend label and only shows the Vim/insert toggle when a composer exists.

Browser now pages the whole agent/provider guide when engaged. j/k brings the
selected row into view, Tab changes section and resets scroll, and action hints
stay visible. Labels, versions and detail fields wrap independently. A live
screenshot exposed the old outer scrollbox's column direction placing its
vertical scrollbar below the viewport; keeping the framework's outer row
layout recovers the available height. The decorative agent-description border
also painted outside its clipped viewport in rendered checks; it is removed.

Independent review caught clipped model/effort values in horizontal rows. Each
field now uses one wrapping text node. The tests stitch only viewport rows
actually displayed while paging, proving a long model name remains complete
across page boundaries rather than requiring all of it to fit on one page.
Review also required keeping concrete setup steps in the guide. Filed #372 when
source inspection showed that its old Google/OpenAI direct-provider guidance
did not match the implemented provider factory. The guide now uses the supported
provider display names, local server commands, and Anthropic's actual
environment-key/startup requirement. It distinguishes an agent's own model
access from direct AeroTUI providers. Official command references are recorded
in `docs/architecture/tui-design.md`; no model download or paid request was made.

Initial rendered failures are retained in `/tmp/aerotui-chat-setup-red.log`.
The viewport-height regression failed before removing the outer column direction
(`/tmp/aerotui-chat-scroll-height-red.log`). Provider/model follow-up failures
are in `/tmp/aerotui-chat-guide-model-red.log`; the final six setup/browser
checks pass in `/tmp/aerotui-chat-guide-model-final.log`. A test initially left
Help open and blocked subsequent test input; its teardown now closes that
specific overlay. The final viewport-row assertions account for ordinary
word wrapping and overlapping page boundaries without accepting clipped text.

The maintained capture plan now has 72 PNGs: three extra Chat views at each
size cover paged Main, the agent guide's end and the provider list. If a local
provider is already connected, the log records setup as unavailable instead of
claiming it was exercised. The plan/prerequisite fixtures pass 30 tests.
Four Chat goldens deliberately update the compact header; existing streaming,
scroll-follow, search/help overlays and input controls remain regression checks.
Independent final review passed 60 targeted tests across five files and found
both scoped findings resolved.

The intermediate full run recorded 3,255 pass / 11 skip / 2 failures
(`/tmp/aerotui-chat-layout-full-suite.log`): the inventory saw the new test before
it was added to the Git index, and the newly added viewport check caught the old
scroll direction. Both conditions were corrected before the final run. The new
test remains **pending** in the 698-entry security inventory (674 pending,
18 fixed, six reviewed clean); this is not security-audit completion.

Final complete isolated suite: **3,257 pass, 11 skipped, 0 failures**, 3,268 tests
across 268 files in **195.18 seconds**
(`/tmp/aerotui-chat-layout-final-full-suite.log`). Final typecheck and lint pass
(`/tmp/aerotui-chat-layout-settled-{types,lint}.log`). All running verification
processes and capture sessions were collected with exit code zero.

Before: `scripts/e2e/out/layout-20260906T160644Z-uGM3/80x24-chat.{png,txt}`.
The intermediate 72-image run `layout-20260906T163657Z-KQzG` exposed the wasted
browser viewport, corrected before final acceptance. The final maintained
72-image run is `scripts/e2e/out/layout-20260906T164500Z-Nxi8/`, log
`/tmp/aerotui-chat-layout-final-visual.log`. All four sizes exercised setup to its
supported cloud credential instructions, Browser guide paging and provider
section switching, as well as the existing eight-tab/CFD/Help scenarios.

A desktop calendar popup obscured that run's 160×50 Chat image; it is **excluded**
from visual acceptance. A second isolated run of the same maintained functions,
restricted to 160×50, completed 18 captures in `layout-20260906T164735Z-9X9z`
(`/tmp/aerotui-chat-large-recapture.log`, temporary driver
`/tmp/aerotui-chat-large-recapture.sh`). Its unobscured Chat setup/details PNGs
replace the affected large-screen evidence. No desktop configuration was changed.

Inspected the final Chat PNGs at all four sizes, the 80×24 paged setup, agent
fields and provider list, the large agent detail views, and 80×24 CFD editing and
Help. Setup steps, full model fields, footer hints and focus indicators are
readable; the browser viewport uses its available height. App stderr in both
final runs contains only the launch banner. These checks accept this first-run
layout slice, not populated chat/editor/workspace layouts, actual model-provider
requests, student trials or the remaining #345 tabs. CFD scientific qualification,
unified installer completion, structural modeling (#371), native targets and
publication gates remain open. Nothing was pushed, merged or published.

### 2026-09-06 — Per-run wall-resolution acceptance (#351)

Both matched SA backends previously decided runtime support from process
completion, convergence and the capability manifest without using their measured
y-plus output. SU2 also skipped that measurement when optional surface export
was disabled. The result constructor now derives immutable `wallResolution`
evidence, with the declared maximum y+ limit and a reason for each failure.
Both owned presets share the limit **1**. Missing model policy/measurements,
inconsistent owned model metadata or excessive y+ prevent qualified runtime
support independently of convergence. Invalid numerical metadata is rejected.
JSON serialization and the orchestrator recompute the check from the measurement;
an incoming pass cannot override it. Passing wall resolution cannot upgrade an
unqualified backend capability.

SU2 always requests the canonical steady surface CSV and retains its measured
bytes' hash. If optional surface export is off, a retained case exposes that raw
measurement as a `su2-wall-y-plus` log artifact. Numbered or ambiguous surface
alternatives are rejected instead of selecting a possibly earlier snapshot.
OpenFOAM continues to require the final-time `airfoil-wall` measurement file.

The qualification transaction previously assessed the declared y-plus limit
only on `mesh-medium`. It now requires every completed mesh, repeat and
perturbation run to supply a measurement within the declared limit. Failed
wall measurements remain in raw output and prevent study qualification.
Wall acceptance is separate from observation validity: valid coefficients,
convergence, mesh trends, repeats and perturbation measurements stay available
even when y+ fails. The near-wall artifact records every positive run's
measurement/pass state and the declared limit, and its aggregate pass requires
all those runs. Independent review caught an initial implementation that falsely
invalidated convergence and coefficient criteria on wall-only failures; it was
corrected, with all **18 runner tests** passing and explicit checks against those
false failure codes (`/tmp/aerotui-wall-qualification-reviewed.log`).
The qualification CLI uses the same shared limit as the runtime presets.

Regression evidence: `/tmp/aerotui-wall-resolution-red.log` reproduced 23
missing-check/output-policy failures. The direct contracts, owned OpenFOAM,
SU2 adapter/config and orchestrator checks pass **135 tests**
(`/tmp/aerotui-wall-resolution-targeted.log`). Qualification-runner checks pass
**18 tests**, including missing/excessive measurements outside the medium mesh
(`/tmp/aerotui-wall-qualification-green.log`); the initial failing cases are in
`/tmp/aerotui-wall-qualification-red.log`.

Real Foundation 13 acceptance passes **5 tests in 80.05 seconds**
(`/tmp/aerotui-wall-resolution-openfoam-live.log`). At Re 6 million, Mach 0.15,
alpha 5 degrees and 203 iterations, the coarse mesh gives maximum y+
**125.08760993** at both physical chord 1 m and 0.5 m. Both results explicitly
fail wall acceptance and remain diagnostic-only. This is evidence for the gate
and dimensional similarity, not converged reference accuracy.

Official SU2 8.5.0 output-contract acceptance passes **1 selected test in 21.66
seconds** (`/tmp/aerotui-wall-resolution-su2-live.log`). With optional surface
export disabled, the generated case still writes complete 200-iteration history
and finite wall measurements: maximum y+ **49.86889051145352**. This isolated
file-output test does not bypass or resolve the full adapter's upstream
mesh-statistic NaN blocker (#340).

The physical model IDs and first-cell mesh settings are unchanged. New solver
evidence must still be generated and reviewed before any support promotion.
Measured wall refinement, unchanged mesh-quality checks, reference accuracy,
GCI, clean repeats and perturbations for both backends remain open under #351.
The new wall-resolution source is pending in the security inventory: 699 paths,
675 pending, 18 fixed and six reviewed clean. No TUI component changed in this
slice; the preceding inspected 72-capture matrix and unobscured large Chat
recapture remain the visual baseline.

Final verification after the review correction: **3,293 pass, 11 skipped,
0 failures**, 3,304 tests across 268 files in **196.01 seconds**
(`/tmp/aerotui-wall-resolution-final-full-suite.log`). The earlier full run also
passed before that correction (`/tmp/aerotui-wall-resolution-full-suite.log`,
203.58 seconds). Final typecheck and lint pass in
`/tmp/aerotui-wall-resolution-reviewed-{types,lint}.log`; the support manifest
check passes and its qualified tuple list remains empty
(`/tmp/aerotui-wall-resolution-support.log`). Independent review confirmed the
runner correction and found no remaining important scoped findings. All launched
verification processes settled successfully. No release qualification, merge,
push or publication is claimed by this acceptance-gating change.

### 2026-09-06 — Controlled wall study and truthful solver diagnostics (#351/#374/#375/#376)

Ran the pinned corrected-formula NACA 0012 geometry at Re 6 million, Mach 0.15,
alpha 10 degrees, chord 1 m and 2,500 iterations with real Foundation 13. The
geometry digest is
`4d9c8f32fc2993e9da0368b174ee73dd19082decd08090214e415dc188e14ade`.
Experiments used a detached checkout of `e34d9c95`; no experimental mesh or
numerical setting has been adopted into the release source.

The release coarse mesh has 7,580 cells and maximum y+ 174.2724. Reducing only
first-cell height from 5e-4 to 2e-6 chord produced seven zero-volume trailing-edge
prisms. Setting Gmsh geometry tolerance to 1e-12 removed those cells in the
controlled case, but unchanged checkMesh checks rejected aspect ratio 5,912.26.
Reducing surface size to 0.0025 still failed at aspect ratio 1,133.42. At surface
size 0.00125 the fresh native capability probe and actual case mesh passed:
88,106 cells, maximum aspect ratio 593.6270, skewness 0.5902 and
non-orthogonality 46.8488 degrees. No quality thresholds were relaxed.

| Completed run | Maximum y+ | Final nuTilda residual | Last-100 CL span | CL / CD | Elapsed |
|---|---:|---:|---:|---|---:|
| Release coarse mesh | 174.2724 | 0.00123215 | 0.00000258 | 0.99496672 / 0.02419938 | 31.68 s |
| Refined wall mesh | 0.8271 | 0.00104094 | 0.00162859 | 1.00091978 / 0.02384127 | 241.80 s |
| Same mesh, SA limitedLinear 1 | 0.8261 | 0.00030283 | 0.00268796 | 0.99828112 / 0.02391041 | 247.58 s |

All three runs remain unconverged and diagnostic-only. Both refined cases pass
wall resolution, but their turbulence residual exceeds 1e-5 and lift span
exceeds 0.001. The limited-advection trial reduces the turbulence residual and
negative clipping magnitude, but worsens lift stability and still clips
nuTilda in 2,356 iterations. It does not resolve #376. Reference accuracy,
farfield adequacy, mesh independence, repeats, perturbations and both-backend
qualification remain open under #351. Intermediate mesh-inspection runs that
reused baseline capability evidence explicitly record that fact; every actual
mesh still faced positive-volume and checkMesh gates. Both completed refined
solver candidates passed a fresh native capability probe.

Raw cases, inputs, command arguments, stdout/stderr, results, driver and final
experimental source patch are preserved outside `/tmp` in the local archive
`.worktrees/release-evidence/wall-study-20260906.tar.gz` (relative to the primary
checkout), SHA-256
`32d3797596c8a62e2a833e9eac55fbe645ad7bd68655e7571dd99732ad6408a0`.
The original study root is `/tmp/aerotui-wall-study-7v_d39ri`. This local archive
is diagnostic evidence, not a committed support qualification artifact.

Two diagnostic defects were ticketed before correction. Foundation 13 prints
`Time = 2500s`; converting that entire string to Number suppressed iteration
progress and falsely reported residual/force-time mismatch (#374). The parser
now accepts a numeric time with an optional seconds suffix while retaining
integer/final-time checks and rejecting unknown units or trailing garbage.
Regressions cover split output chunks, bare/seconds/scientific forms, stale and
malformed values. Real Foundation acceptance passes five tests in 79.53 seconds
(`/tmp/aerotui-foundation-time-live.log`), including absence of the false mismatch.

On an aspect-ratio failure, mesh diagnostics previously displayed only the
healthy skewness and non-orthogonality values (#375). They now preserve up to
eight failed checkMesh criteria, each bounded to 240 characters with terminal
controls stripped. Existing acceptance limits and the invalid-mesh error code
remain intact. Tests reproduce the actual failure and oversized/control-bearing
output. Issue #373 was disproved by inspecting the already-populated result
metrics and closed as not planned; no product change was made for it.

Both scoped fixes received independent review with no remaining important
findings. Final full verification passes **3,305 tests, 11 skipped, no failures**,
3,316 tests across 268 files in 204.20 seconds
(`/tmp/aerotui-cfd-diagnostics-full.log`). Typecheck and lint pass in
`/tmp/aerotui-cfd-diagnostics-types.log` and
`/tmp/aerotui-cfd-diagnostics-final-lint.log`. All launched solver/test processes
settled. No TUI component changed; the previously inspected terminal capture
matrix remains the visual baseline. No support promotion, push, merge or
publication is claimed.

### 2026-09-06 — Compiled startup, actual terminal checks and build repair (#377)

Measured startup by driving the real app in Kitty with an isolated app home.
The standard `bun run build` succeeded, but its executable displayed
`getNextContextId cannot be used under non-hydrating context` instead of the TUI.
The previous temporary plugin-build experiment had demonstrated feasibility;
the production build still omitted that plugin. Filed #377 before implementing
the repair. The new isolated PTY smoke reproduced the same failure immediately
(`/tmp/aerotui-compiled-smoke-red.log`); a successful `--version` had missed it.

`scripts/build.ts` now supplies the installed OpenTUI Solid build plugin to
`Bun.build`, applying both the universal-renderer transform and reactive Solid
runtime. Package, shell, CI and five-target release build commands share that
builder. Caller bunfig autoload stays disabled. The builder validates its target
and output arguments; the local default and explicit Linux x64 target are tested.
The other four targets still require their own native acceptance.

CI and release verification now run `scripts/ci/smoke-compiled-tui.py`: an actual
120×40 POSIX PTY, fresh home and empty working directory, no tools on PATH, and
a deliberately failing caller bunfig preload that must remain unloaded. It
requires the initial Airfoils frame, restored NACA 2412, CFD and Help navigation,
and exit 0 on quit. Review found that a TERM-resistant child could outlive its
exited leader and a reported pass. Cleanup now checks the owned process group
independently, escalates after bounded grace, reaps the leader and reports pass
afterward. Signals during cleanup record the requested exit code and defer
unwinding until cleanup finishes. The maintained Linux regression
`scripts/ci/test-smoke-cleanup.py` covers normal exit, startup failure, smoke
termination and termination during the cleanup grace period. All four leave the owned descendant absent; failures/cancellation
cannot print a pass. Red/green evidence is in
`/tmp/aerotui-smoke-cleanup-{red,signal-red,final}.log`.

Measured on Linux x64, AMD Ryzen AI Max+ 395, Bun 1.3.14, OpenTUI 0.5.9, Kitty:

| Real terminal observation | Development command | Corrected executable |
|---|---:|---:|
| Exec to first Airfoils frame | 1,639.42 ms | 274.95 ms |
| Exec to restored airfoil | 1,691.28 ms | 326.76 ms |
| First CFD tab frame after key | 65.65 ms | 67.30 ms |
| First uncached CFD detection after key | 4,474.43 ms | 4,616.94 ms |
| Return to CFD with status available | 27.21 ms | 64.24 ms |

These are individual observations with 25 ms polling sleeps plus Kitty remote
control overhead, not universal performance bounds. The app remains interactive
during uncached asynchronous discovery. Earlier persisted discovery measured
4.37 ms in a fresh process and invalidates on setup/install changes (#362).
The separate reviewed PTY smoke measured 254.52 ms to first frame; independent
review measured 277.75 ms. Discovery, startup and solver execution are distinct.
The timing drivers and logs are also preserved outside `/tmp` under the primary
checkout's `.worktrees/release-evidence/startup-20260906/`.

The maintained visual harness now supports `--layout-compiled`, using the fixed
local executable and recording its SHA-256. It completed all **72 captures** at
160×50, 120×40, 100×30 and 80×24 in
`scripts/e2e/out/layout-20260906T175953Z-XhzC/`, log
`/tmp/aerotui-compiled-full-layout.log`. Executable SHA-256:
`4f4c4093a7b7096745aee79176aa7d2e9b35adfb572179210a96a3eaeacd8b43`.
Inspected the 120×40 Airfoils, Analysis, Design, VSP status, Vault and Git views,
160×50 Chat details, and 80×24 CFD editing, paged Chat setup and Help. The
additional timed run `layout-20260906T175815Z-JVQi` supplied inspected 120×40
CFD editing and Help PNGs. Controls, focus, navigation and render transforms work;
existing compact-layout and exaggerated-geometry findings (#345/#346) remain.
This matrix drives navigation and settings, not solver or populated-workflow
qualification. The failed original compiled run is not accepted evidence.

Full suite after the build repair: **3,305 pass, 11 skipped, no failures**,
3,316 tests across 268 files in **194.40 seconds**
(`/tmp/aerotui-build-final-full.log`). After the harness/cleanup refinements,
all **68 affected build/release/harness/security-inventory tests** pass
(`/tmp/aerotui-build-reviewed-affected.log`), as do the four real child-process
regressions and actual compiled-app smoke. Final typecheck, lint, shell syntax
and Python compilation checks pass. Three new scripts remain pending in the
security ledger: 702 paths, 678 pending, 18 fixed and six reviewed clean.
Independent final review reran all four cleanup regressions and its separate
cancellation reproducer, found no remaining important scoped findings, and
accepted the build/smoke change. All launched verification processes settled.
This fixes host executable startup; owned asset packaging, native target matrix,
CFD qualification, unified installation, student trials and publication gates
remain open. No push, merge or publication has occurred.

### 2026-09-06 — Standalone owned assets and catalogue upgrades (#378/#379)

The initial source/compiled probe reproduced missing Learn image bytes and UIUC
source-directory availability in a standalone executable. A separate fresh CLI
search failed with `no such table: airfoils`. Both were ticketed before fixes.
The new sorted catalog declares **1,811 files**, with static file imports,
SHA-256, size, group and explicit mode. `assets:generate` emits the catalog and
`assets:check` rejects drift; the production builder runs the check first.

Learn reads embedded PNG bytes. UIUC initialization reads the embedded .dat
catalogue (1,647 valid records), and a separate content revision backfills older
schema-v2 installations once. Existing IDs, student edits, tags and imports are
preserved. Asset/SQLite failures leave the revision unmarked for retry. Review
found and corrected an intervening-write race: IDs are rechecked inside the
synchronous batch transaction after asynchronous asset reads. CLI search/list
now await initialization themselves.

External Python resources and the official Linux OpenVSP installer helper
materialize lazily beneath the private version/group/content directory. Files
are size/hash verified, written exclusively to staging, synced and atomically
published with explicit permissions. Concurrent users of the same store share
in-flight preparation; later use revalidates corrupt files. Traversal, device
names, symlinks within runtime storage, hardlinks and unsafe permissions are
rejected. Review corrected an overly strict ancestor check: the selected data
prefix is canonicalized, permitting symlinked home/temp aliases while preserving
the private boundary. Native Windows ACL and macOS acceptance still remain.

The first combined production executable caught a Bun 1.3.14 loader collision:
the same CFD file imported as both `file` and JSON/text could get the wrong
representation. The initial full suite also exposed the corresponding template
failures (92 failures); neither run is accepted as release evidence. The
generator now additionally emits 22 small frozen text strings from the exact
source bytes for synchronous CFD rendering and manifest parsing, avoiding a
second loader for the same path without adding synchronous filesystem reads.
All file assets remain embedded. The compiled regression now loads actual
support, Gmsh and both OpenFOAM consumers, verifies every asset, and requires
identical development/compiled template digests. Independent review additionally
verified every generated text digest against its source. Bun's documented
[loader behavior](https://bun.com/docs/bundler/loaders) informed the investigation;
the collision and correction were reproduced locally.

Verification after the loader correction:

- Full suite: **3,332 pass, 11 skipped, no failures**, 3,343 tests across 272 files
  in 204.03 seconds (`/tmp/aerotui-runtime-final-full.log`).
- CFD/asset selection: **386 pass**, 30 files
  (`/tmp/aerotui-runtime-cfd-green.log`). The final strengthened combined
  executable/fixture check passes **11 tests**
  (`/tmp/aerotui-runtime-cfd-compiled-final.log`).
- Real Foundation acceptance: **five pass in 79.40 seconds**
  (`/tmp/aerotui-runtime-foundation-live.log`). Coarse maximum y+ remains
  125.0876 and is correctly rejected against the limit of 1; this is behavioral
  acceptance, not scientific qualification.
- Production build and actual isolated PTY startup/CFD/Help/quit pass. Final
  first frame is 409.73 ms and restored NACA 2412 is 477.24 ms on this host
  (`/tmp/aerotui-runtime-pty-final.log`), individual observations rather than
  universal bounds. Executable SHA-256:
  `43ff92636894abe5b4880bdd3e67cbf4f58ab4de24ae5da9fa1c652df1f58919`.
- The actual binary finds A18 in a fresh database from `student folder é`.
  A separately compiled real socket-helper probe uses NeuralFoil 0.3.2, prepares
  both Python files and passes a Bash syntax check of the materialized installer.
  With AeroTUI's positive-lower-weight convention, the symmetric sample returns
  CL = −0.5680, 0, +0.5680 at −5/0/+5 degrees, positive CD and confidence above
  0.955. Evidence: `/tmp/aerotui-runtime-live-od3j97s_/corrected-live.stdout`.
  This checks bridge execution and symmetry, not general model accuracy. An
  earlier probe supplied the wrong weight convention and is not accepted for
  numerical evidence. No OpenVSP installation was performed.
- Typecheck, lint, asset drift, shell syntax and independent scoped review pass.
  Nine new paths remain pending security review: **711 inventory paths,
  687 pending, 18 fixed and six reviewed clean**.

The maintained visual matrix now also opens the Learn reader, its NASA image
and force-balance equation and runs the compiled app outside the source CWD.
Its intended matrix is 84 captures. The run
`scripts/e2e/out/layout-20260906T184509Z-NDzd/` completed the original tab/CFD/
Help/command interactions at all four grids and Learn at the three larger grids,
then failed at 80×24: fixed sidebars squeeze the reading pane to a few columns.
The 160×50 image/equation PNGs also show a new caption above the old picture.
Inspected those PNGs, the 160×50 reader, 100×30 reader, 80×24 failure and 120×40
CFD editing/VSP status. Filed **#380** for stale images, asynchronous selection
identity and compact reader/viewer controls; this visual gate is **not passed**.
The prior startup-failure capture is retained separately and excluded.

The real optional socket probe also completes analysis in 478 ms but waits
20.043 seconds to exit. Its startup deadline is never cleared and can kill an
already-ready owned server later. Filed **#381**; the default stdin/stdout bridge
is separate. These two follow-ups remain open, alongside CFD scientific
qualification, public owned-backend/unified-installer adoption, complete native
TUI/CLI/MCP paths, remaining student workflows and publication gates. Nothing
has been pushed, merged or published.

### 2026-09-06 — Concurrent runtime publication follow-up (#378)

The asset checkpoint is local commit `441abd22`. A final affected-test repeat
then exposed an intermittent first-use race: two independent stores can replace
the same helper with identical verified bytes between `lstat` and `open`. The
original inode equality check treated that valid publication as corruption;
an in-flight stat can also observe the replaced inode with zero links. The
failure is retained in `/tmp/aerotui-runtime-final-affected.log` and a controlled
replacement reproducer in `/tmp/aerotui-runtime-publication-red.log`.

Verification now checks the opened handle's type, ownership, links, mode,
size and content digest, then requires the current pathname to refer to that
verified regular file. Replaced/unlinked paths retry at most three times. Review
caught a portability gap in the first correction: when `O_NOFOLLOW` is absent,
valid target bytes alone would accept a replacement symlink. The final pathname
check rejects it; the original reviewer reproducer now fails safely. Tests inject
identical files, executable files, hardlinks and symlinks between stat and open,
both with and without no-follow enforcement. The symlink target deliberately has
the expected private mode and digest, so rejection proves the pathname boundary.
The interception uses platform-generated separators.

Final affected selection: **87 pass**, six files
(`/tmp/aerotui-runtime-publication-reviewed.log`), followed by **24 core tests**
with the strengthened same-mode symlink fixture
(`/tmp/aerotui-runtime-nofollow-final.log`). **60 repeated independent-store
materializations pass** (`/tmp/aerotui-runtime-publication-reviewed-repeat.log`).
The intervening full run passed **3,336 tests, 11 skipped, no failures** in
231.87 seconds (`/tmp/aerotui-runtime-publication-full.log`); the final pathname
guard was subsequently verified by the affected selection and independent
review, not a claimed second full-suite run. Independent final review passes
32 affected tests and the original no-follow reproducer, with no important
remaining scoped findings. Typecheck, lint and the rebuilt compiled PTY smoke
pass. Final executable SHA-256:
`fe30ce0b893c22b78ec6097693bdbc749dd9a3be3e4f44618e8cdd8ec0814fd9`.
No UI code changed in this follow-up; #380 and #381 remain the next corrections.

The final executable exposed a false failure in the PTY smoke itself (#382):
OpenTUI retained the status bar's `[` and emitted only `cfd]`. The raw transcript
contained the new CFD title and controls, but no newly written `[cfd]` token.
The smoke now requires `OpenFOAM CFD` in output after the navigation key; all
other startup, Help, exit and cleanup checks remain. The fixture deliberately
emits the partial status token. The old check times out
(`/tmp/aerotui-smoke-retained-bracket-red.log`); the corrected check passes all
four cleanup/cancellation cases with descendants absent
(`/tmp/aerotui-smoke-retained-bracket-green.log`) and the actual compiled app
(`/tmp/aerotui-runtime-content-marker-pty.log`). Independent review confirms
both. This remains a bounded smoke, not a complete terminal emulator or a
replacement for the real Kitty screenshot harness. Fresh-home startup
observations vary in this session (409.73–845.32 ms); the earlier 275 ms result
was the pre-asset binary. Consistent startup latency remains a performance gate.

Selected logs and the real-helper probe are preserved outside `/tmp` beneath
the primary checkout's `.worktrees/release-evidence/runtime-assets-20260906/`,
with checksums. Failed checks are retained alongside the accepted evidence.

### 2026-09-06 — Learn image selection and compact reading (#380)

Learn now tracks the selected figure and decoded image during the painter's
1×1 dependency probe, before returning its tiny buffer. Asynchronous decoding
belongs to the current selection/viewer lifetime, so earlier results cannot
replace a newer or reopened figure. The reader uses a responsive navigation
rail and one scrollable content/source pane, with prose capped at 88 columns.
Captions wrap above separate figure controls. Unfocused blocks explicitly have
no border; the unwanted cyan outlines are gone.

Review found two related navigation gaps and both were reproduced before
correction: moving from paged sources to another section retained scrollTop 93,
and the compact Cambridge text diagram could not page to its stagnation-point
line. Section changes now start at the heading. Text diagrams have PgUp/PgDn
routing and a visible hint, and cycling resets their scroll position.

Validation:
- Initial six viewer/layout regressions failed on the old behavior. Real painter
  tests inflate Kitty transmissions to pixels, so a new caption alone cannot
  satisfy the selection check. Tests cover procedural/image/equation cycling,
  late decoding, close/reopen, resize and readable controls/sources at 80×24,
  100×30, 120×40 and 160×50. Note-editor regressions remain green.
- Full checkpoint: **3,347 pass, 11 skipped, no failures**, 273 files, 246.81 s
  (`/tmp/aerotui-learn-full.log`). The two review corrections came afterward;
  their final affected selection passes **107 tests in nine files**
  (`/tmp/aerotui-learn-final-affected.log`). Independent final review passes
  **28 focused tests**, including both original reproductions, with no remaining
  important scoped findings. Typecheck, lint and the final build pass.
- Inspected actual compiled Learn screenshots on the user's current workspace
  (6): reader, NASA image, matching equation, 80×24 reader and sources, next-section
  heading after paging, and the paged Cambridge text fallback. Evidence is in
  `scripts/e2e/out/learn-focused-20260906/`. The last two checks use final binary
  SHA-256 `1d2929a222978c738b759e7eda93d0873c74f621293f26ebd95c6d73476f1e83`;
  preceding captures use the build before those two navigation corrections.
  One obscured fallback PNG is explicitly excluded; the focused recapture shows
  the app and its final text line. The review app remains open on workspace 6.
- The initially attempted full matrix stopped on an unexpected Design tab while
  expecting Analysis, before reaching Learn. That run is retained at
  `scripts/e2e/out/layout-20260906T192435Z-PfyX/` and is **not a visual pass**.
  It was not rerun. The user corrected the testing scope: **only affected UI
  views, on the current workspace; no visual runs for changes that do not affect
  the UI**. This supersedes the earlier routine full-matrix practice and is now
  recorded in the roadmap and E2E guide.

One new test path brings the security inventory to **712 paths: 688 pending,
18 fixed and six reviewed clean**; this scoped UI review does not close the
security gate. Logs, the focused driver and PNGs are preserved under the primary
checkout's `.worktrees/release-evidence/learn-20260906/`. #381's optional socket
startup timer remains the next correction. CFD qualification, unified installer
adoption, native platform acceptance and student trials remain release gates.
Nothing has been pushed, merged or published.

### 2026-09-06 — Optional NeuralFoil socket startup lifecycle (#381)

The socket client's startup deadline survived successful or failed startup.
The earlier compiled probe finished its analysis in 478 ms but kept the command
alive for 20.043 seconds. A separate before-fix observation found the working
socket present at 19 seconds and removed at 20.25 seconds. Merely checking that
the child PID existed was insufficient: Python could still be shutting down.

Startup now clears its deadline on every outcome, shares concurrent starts,
cancels pending startup on stop and rejects late connections from an older
lifetime. Failure cleans up the owned child, including a post-READY connection
failure; a failed reconnect retires the previous owned process before replacing
its handle. An existing external server is still reused without taking process
ownership. The default stdin/stdout bridge and CFD detection cache are separate.

Validation and scope:

- Regression tests first reproduced the lingering process, post-READY orphan,
  overlapping starts, ineffective cancellation and reconnect orphan. The final
  affected suite passes **39 tests across five files**, including the existing
  default-bridge startup/shutdown and import-side-effect checks. Typecheck and
  lint pass. Independent scoped review found no remaining important issues.
- A separately compiled helper uses real NeuralFoil 0.3.2 from an isolated home
  and a working directory containing spaces and `é`. Its first analysis took
  451 ms. After a deliberate 20.2-second wait, the socket retained its inode and
  a second symmetric analysis returned CL=0. External samples confirmed the
  socket remained present on both sides of the old deadline.
- The same compiled helper without that wait exited successfully in **0.766 s**
  (initial analysis 706 ms). Both owned Python children exited. These are local
  bridge checks, not whole-app startup or numerical qualification benchmarks.
- No UI changed, so no desktop operation, screenshot or full visual matrix was
  run. No full-suite rerun was needed for this scoped backend correction.

Evidence is retained in the primary checkout's
`.worktrees/release-evidence/neuralfoil-socket-20260906/`; the helper source,
build and timing logs, regression logs and hashes distinguish before/after
artifacts. No new repository paths were added to the security inventory.
CFD qualification, unified installer adoption, generated native MCP launch
paths, platform acceptance and student trials remain release work. Nothing has
been pushed, merged or published.

### 2026-09-06 — MCP setup for standalone installations (#383)

Generated standard/private MCP configuration, OpenCode configuration, serialized
agent context and the setup probe all assumed Bun and a source checkout. The
compiled regression first reproduced `bun run src/mcp/server.ts` in generated
context, while the source check showed dependence on Bun being on PATH.

All four consumers now use one launch resolver. Executable builds register the
absolute running executable with `--mcp`. Source development uses its actual Bun
executable and an absolute `src/cli/mcp-server.ts` entry, which explicitly starts
the server. Both build routes set the compiled mode at build time; caller
environment and executable naming do not select it. Config preservation,
backups, canonical vault settings and explicit-only setup remain intact. The
guide explains rerunning setup after moving an installed executable.

The final affected suite passes **19 tests across five files**, including
compiled/source configuration and real MCP exchanges, existing probe lifecycle,
build wiring, eager catalog and lazy routing. Typecheck and lint pass. The new
regression compiles the real configuration and MCP modules, deletes its fixture
entry source, generates all config forms and performs initialization, tools/list
and coordinate export using the generated command. Both that command and the
source-context command work with an empty PATH from `student setup é` outside
the checkout. Independent scoped review found no remaining important issues.

Separately, both ordinary build commands produced release executables in
`student install é`. With an empty PATH and isolated AeroTUI data locations,
`aerotui --mcp` and `aerotui-mcp --mcp` each initialized, listed all 59 tools and
exported NACA 0012 coordinates. Initialization took approximately 217 ms and
119 ms respectively; these are MCP measurements, not TUI startup results. Stdout
carried the protocol, stderr only server startup messages, and both children
were reaped. Main binary SHA-256:
`5bb55de530591cc15e1f58db4ec21cb65c4b80d0270fc090b89892c347dca116`.
Standalone MCP SHA-256:
`7aef0e770f604e7eaf971024955129ce400935814b57f9225d827a0da3a33da1`.

Local evidence is retained in the primary checkout's
`.worktrees/release-evidence/native-mcp-20260906/`. An initial evidence-driver
hash call incorrectly passed an ArrayBuffer to Node's hash API; it cleaned up
its server, was corrected to use Uint8Array, and the recorded final probe
passed. This was a driver error, not an application failure.

No UI changed or visual test ran; the user's open desktop app was untouched.
No new inventory paths were added. The other native platforms, CFD numerical
qualification, unified installer adoption, security audit and complete student
workflows remain release gates. Nothing has been pushed, merged or published.

### 2026-09-06 — Public environment reports and MCP cancellation (#356/#384)

CLI doctor text/JSON and eager/lazy MCP `env_doctor` now use the same bounded
46-dependency report. Default core readiness no longer requires optional XFOIL
or Python, and NeuralFoil is present in JSON. Named features limit inspection to
those requirements. Detection and explicit functional verification have separate
options; interrupted or unfinished collection cannot pass the CLI gate. CLI
SIGINT/SIGTERM forwards cancellation, waits for owned cleanup and exits 130/143.
The API guide documents the schema migration and Setup Learn content/documents
explain feature verification. TUI setup/report adoption remains open.

The pinned MCP SDK ignores falsy cancellation IDs and its stdio transport does
not close on stdin EOF. Raw requests reproduced verification continuing for ID
`0`, the empty-string ID and client EOF in both eager and lazy modes (#384).
The stdio boundary now maps incoming requests to unique positive SDK IDs and
restores original IDs in responses. The SDK owns request validation and abort
controllers; unknown cancellation IDs cannot target internal requests, and
cancelled late responses are suppressed. Client EOF closes the protocol, while
pending writes and delayed output errors retain cleanup ownership. Doctor
passes the SDK signal to owned probes. This does not certify signal propagation
for every other long-running MCP tool.

Review also reproduced reused-ID/backpressure cleanup, delayed EPIPE after EOF,
and cancelled schema-validation cleanup defects. Regression tests failed before
the final transport implementation and now pass, alongside cancellation in one
input chunk, bidirectional IDs, numeric/string distinctions and progress-token
preservation. The final affected suite passes **56 tests across six files**.
The shared dependency/CLI contract, MCP documentation parity, generated Learn
docs and security-inventory checks pass **166 tests across eleven other files**.
Typecheck, lint and whitespace checks pass. Independent scoped review reports
no remaining important findings and passes 40 focused tests. No full source
suite or visual test was run for this backend/documentation slice.

Ordinary Linux x64 compiled executables were exercised outside the checkout
from a path containing spaces and `é`, with isolated AeroTUI data locations.
Real NeuralFoil 0.3.2 produced finite sample output. Foundation 13 and Gmsh passed
their owned capability checks. CLI and MCP reports match after removing check
timestamps; OpenFOAM remains **diagnostic-only**, with no qualified support entry.
Both the pre-final and final transport builds passed real MCP exchanges. The
final build's eager NeuralFoil check took 899 ms and lazy OpenFOAM check took
15.06 seconds; both owned MCP servers were reaped. These measurements are
functional verification, not TUI startup or scientific accuracy benchmarks.

Cold full CLI detection exposed #385: the first scan took 6.67 seconds and its
OpenFOAM probes exceeded their five-second deadline before filling the cache.
The second run took 5.17 seconds and completed detection. After successful
verification, a full scan with cached facts took 455 ms. The cold inspection
budget mismatch remains tracked; cancelled checks are inconclusive, and no
stale/missing conclusion was cached to make these timings look better.

Evidence is retained in the primary checkout's
`.worktrees/release-evidence/public-doctor-20260906/`, including reports, commands,
regressions, review reproductions and build hashes. CLI acceptance used binary
SHA-256 `9c0614865f5d259725655165b5c822a1ce3aef1d89d4d4640734cd45689ff6db`.
Final transport MCP acceptance used SHA-256
`094f2af76e5f65265d129c3fa5fb90a0235f0715018ff3ee488f8309c03e32d9`.
Two new source/test paths bring the security inventory to **714 entries:
690 pending, 18 fixed and six reviewed-clean**.

The user's desktop and open TUI were untouched. Remaining specialist adapters,
TUI setup adoption, install/activation/recovery plans, CFD scientific
qualification, native platform acceptance, the security audit and student
trials remain release gates. Nothing has been pushed, merged or published.

### 2026-09-06 — Cold discovery can populate its cache (#385)

The public doctor probe's five-second detection deadline interrupted legitimate
cold OpenFOAM inspection, which deliberately reads activation twice across the
configuration fingerprint. A controlled activation taking 2.7 seconds per read
reproduced the failure at 5.02 seconds. Host probes now allow up to 20 seconds,
within the unchanged 20-second detection report deadline. Verification defaults,
explicit overrides, low-level command limits and cancellation are unchanged.
This is a maximum budget, not an imposed delay or a cached operational verdict.

The regression now completes cold detection and verifies a fresh process reads
the saved facts without executing activation again. A separate 100 ms deadline
still cancels discovery without publishing a cache. **80 tests across four
files pass**, including existing cache invalidation for configuration, binaries,
installation attempts and cancelled readers, plus public CLI/MCP doctor
behavior. Typecheck and lint pass. Independent scoped review found no important
issues and passed 60 focused tests.

An ordinary Linux x64 compiled binary outside the source checkout, in
`student install é` with fresh isolated AeroTUI state, completed real Foundation
13 detection and published its cache in **5.77 seconds**. Its second process
completed the full doctor scan in **503 ms** and retained byte-identical cache
contents. Binary SHA-256:
`6ea50a168fec5db6fd66b29d899595dcb094a033f47c6d8d0f62c86315efac3f`.
Evidence is retained in the primary checkout's
`.worktrees/release-evidence/doctor-cold-20260906/`.

These measurements describe dependency discovery, not application startup or
scientific qualification. The remaining release gates are unchanged. No new
inventory paths were added, no UI or desktop was touched, no visual/full source
suite ran, and nothing has been pushed, merged or published.

## 2026-09-06 — VSPAERO result integrity and affected-screen acceptance (#386, #389, part of #345)

The generated bridge previously converted non-finite or missing aerodynamic
values to zero, fabricated force components and marked every completed row as
converged. It now requires complete finite core coefficients matched to the
requested conditions, cross-checks history against polar data, and retains
optional unavailable values as null. Wake/residual evidence is preserved with
unverified convergence; no numerical threshold has been invented. L/D uses
actual total drag when present and stays unavailable when undefined.

Each invocation has a private run directory. Python failure rejects any result
file. Review additionally reproduced the real OpenVSP 3.46 API returning a
wrapper and complete fresh coefficients after its nested solver exited 7.
Private POSIX supervisors now check the actual solver/postprocessor exit
records before accepting output. The real-API controlled-failure reproduction
now rejects with `vspaero exited unsuccessfully: 7`. A real three-point live
integration passes with supervised execution (1 test, 9 assertions, 5.39 s).

Only explicitly owned solves use a detached process tree. CLI terminal signals,
MCP request cancellation, TUI shutdown and both session queues retain ownership
until cleanup completes. Review caught and fixed a cancellation race during
final directory removal. An actual compiled CLI SIGINT exercise outside the
checkout stopped a TERM-resistant solver in 1.52 s, exited 130, kept the shared
session and left no invocation artifacts. Cancelled queued operations do not
start later or release the active operation's lock.

The only desktop acceptance was the affected VSP Analyze/Results view, opened
on the user's current workspace (6). The first 80x24 screenshot exposed a plot
overlay extending outside its host and compressed controls. The plot now clears
when the panel is too narrow; controls/results scroll without compressed rows,
short numeric labels preserve every digit, and PageUp/PageDown reach all data.
Free h/l panel navigation also changed the selected solve condition; #389 now
gates edits/runs on engagement. Actual 160x40 → 80x24 → 160x40 driving verified
all three result points, unavailable efficiency, unverified convergence, paging
in both panels and unchanged sweep settings. Captured PNGs were inspected.
One capture attempt sent raw Escape and l within the terminal's Alt-key interval;
the driver now separates keys before checking navigation. That was a driver
issue, not evidence of a remaining navigation regression.

Validation was scoped to these changes:

- 156 affected tests across 11 files passed before the final compact-layout
  delta; the later three-file integrity/layout/queue selection passed 68 tests
  with the Windows-specific assertion skipped on Linux.
- Final VSP UI selection: 29 pass; help/layout: 26 pass; inventory: 22 pass.
  Typecheck and lint pass. No full visual matrix or full test suite was rerun.
- Independent cancellation review passed 71 tests plus 10 queue tests and the
  real nested-failure/compiled-interrupt reproductions. Independent UI review
  passed 47 maintained tests and 3 additional rendered checks. No important
  findings remain within this scope.

Ordinary compiled Linux x64 binary SHA-256:
`7d0c0d3fc5cdb65659caf3499fca5cd05e5ece30a9ad2d1ae50bda09db79b6b8`.
Logs, before/failure/final captures, reproduction drivers and manifest are in the
primary checkout's `.worktrees/release-evidence/vspaero-integrity-20260906/`.
The updated review TUI remains open on the current workspace.

Windows deliberately rejects VSPAERO analysis until its native exit-verification
route exists (#388). Advertised method, CG and wake-setting fidelity remains
open in #387. Scientific qualification, CFD/student installer acceptance and
other release gates remain open. The audit now has 717 paths: 693 pending,
18 fixed and 6 reviewed clean. This batch was committed locally; no push,
merge or publication occurred.

## 2026-09-06 — Apply and verify the actual VSPAERO configuration (#387)

The previous implementation accepted method/CG/wake fields without applying
them, inherited incompatible saved settings and replaced unspecified reference
dimensions with placeholders when any manual reference was supplied. The new
contract validates/copies requests before discovery, explicitly configures both
geometry preparation and steady sweep, and checks executed geometry sets,
actual emitted solver input and supervised CPU arguments. Missing/ignored API
inputs, conflicting wake aliases, invalid conditions and unusable references
fail explicitly. Tiny or oversized references are rejected before geometry.

Partial reference overrides retain actual wing dimensions. `effectiveConfig`
records actual values, OpenVSP version, reference wing/overrides/chord basis and
the complete hashed solver deck, including inherited controls, disks and other
numerical settings. MCP accepts CG, wake and CPU fields and renders verified
values. Numerical convergence remains unverified; input limits are not a
qualified aerodynamic envelope. There were no TUI changes or visual tests.

OpenVSP 3.46.0 real-solver acceptance covered origin and shifted CG, thick panel
geometry with a partial reference override and non-default wake/CPU settings,
and a model saved/reloaded with eleven conflicting settings. A +0.5 x-reference
shift changed CMy by +0.110610631904 while preserving CL and drag, agreeing with
the force/moment transport identity. The conflicting saved model reproduced
the original coefficients after the explicit settings were applied. An initial
ad hoc fixture used analysis-input name `PropBladesMode` as a stored parameter
name; it was corrected to the API's actual `m_PropBladesMode` and rerun. The
maintained test verifies the conflicting values in a fresh process before solving.

Validation for this scope:

- Controlled generated-bridge integrity: 49 pass, 1 Windows-only skip.
  Three additional reference preflight tests first failed, then passed.
- Maintained real integration: 2 pass, 38 assertions, 21.84 s; configuration
  acceptance is enabled with `REQUIRE_VSP=1`.
- MCP catalog/eager contract and security inventory: 37 pass; current-state
  documentation parity: 36 pass. Typecheck and lint pass. Independent review
  found no remaining important issue in this scope.
- Ordinary compiled Linux executable outside the checkout, in a path containing
  spaces and Unicode: eager MCP panel and lazy MCP vortex-lattice requests each
  applied non-default CG, wake, CPU and reference values. Both retained deck
  digests verified, and both owned MCP processes were reaped. Solves took about
  3.9 s each. No desktop acceptance was run for this backend change.

Binary SHA-256:
`4503b95a2b3e6a6b9ae6dd9941449a483bc11880c0f3999f2da2693c0ee9325c`.
Logs, real coefficient/configuration evidence, MCP responses and drivers are in
the primary checkout's `.worktrees/release-evidence/vspaero-config-20260906/`.
The audit has 718 paths: 694 pending, 18 fixed and 6 reviewed clean. Numerical
qualification, Windows supervision (#388), student installer acceptance and the
remaining full-release gates stay open. Work remains local, without push,
merge or publication.

## 2026-09-07 — Shared OpenVSP runtime and operational doctor checks (#356)

OpenVSP Python geometry and VSPAERO now participate in the shared CLI/MCP
dependency report. Detection imports only version, package and actual solver
directory metadata; it does not create geometry or solve a case. Explicit
verification creates an owned wing, saves it, clears memory and verifies the
reloaded span. Solver verification uses the same effective-config, supervised
exit and strict result validators as the actual integration, with a nonzero
alpha and positive lift/drag. Neither check touches the student session model.
The API version is not mislabeled as the selected solver executable's version.

The actual bridge now uses the same runtime facts. Its former independent,
indefinite status cache could retain interpreter A after doctor selected B.
Shared metadata has a 30-second memory lifetime, independent reader cancellation,
and guards for interpreter/package/native-module/solver identities, persistent
Python search roots and path configuration, environment and refresh/install
generation. Operational results are not cached. Interpreter lookup/version
processes accept cancellation, including the fallback path.

Review reproduced three cache races: replacing the module during import,
inserting a new package earlier on the import path, and changing the environment
during final file checks. Maintained regressions first failed, then passed after
stable pre/post-import evidence and final context checks were added. Coverage
also includes earlier namespace directories becoming packages. All private
checks suppress bytecode writes before imports, preventing first verification
from invalidating itself by creating `__pycache__`. That case also failed before
the correction. Missing packages, broken imports/operations, unsuccessful exits,
interruption and changed setups remain distinct; raw diagnostics are not reported.

Acceptance for this scope:

- 171 affected tests pass across seven files; one Windows-only test is skipped.
  This includes all 18 new report/cache/error/cancellation regressions, prior
  VSPAERO integrity and bridge ownership tests, documentation and inventory.
- Maintained live integration passes three tests / 46 assertions in 26.24 s,
  including preservation of the student's session. After the final cache fixes,
  the ordinary compiled executable outside the checkout verifies the real
  OpenVSP 3.46.0 geometry/solver through CLI and both MCP modes. The reports match
  after timestamps are removed; both owned MCP servers are reaped.
- Final compiled verification took 4.06 s through CLI, 4.05 s through eager MCP
  and 3.90 s through lazy MCP. Compiled MCP detection measured **211.78 ms cold
  and 5.47 ms warm** within one server. These are dependency-check timings,
  not application startup. Typecheck/lint pass; independent review accepts the
  final scoped change with no remaining important finding.

The compiled Linux x64 binary SHA-256 is
`89c4c95d5603e8856739032ff61fd71f509dcde31fcdf72486766520267feb95`.
Evidence is retained in the primary checkout's
`.worktrees/release-evidence/openvsp-report-20260907/`. This batch changed no TUI
files and used no visual tests or desktop actions.

The security inventory now has 721 paths: 697 pending, 18 fixed and six reviewed
clean. R1/R2 remain open: desktop OpenVSP/vspscript, fonts/libraries/providers,
TUI/setup and post-install report adoption, concrete installation/activation and
repair plans still need work. Windows solver supervision (#388), numerical
qualification and the broader release gates remain open. Work was committed
locally; nothing was pushed, merged or published.

## 2026-09-07 — Correct SU2 mesh-statistic failure classification (#340)

The adapter now rejects non-finite values in SU2's three named mesh-quality
table rows as `malformed-output`, with `details.stage = "mesh-quality"` and
the affected metric. It tells the caller that mesh quality is unverified.
This fixes the false solver-divergence diagnosis without accepting the run.
Only complete numeric metric rows are classified this way; residual NaNs,
explicit divergence and floating-point exceptions still report divergence,
and cancellation/deadline/process-ownership failures retain precedence. Raw
stdout/stderr and failed-case artifacts remain available.

The exact official 8.5.0 table reproduces the old wrong error in a regression
before the implementation change. The final adapter/history/convergence checks
pass **55 tests**, including all three metric names, both streams, NaN/Infinity/
overflow, real-divergence precedence and finite mesh rows with invalid solution
data. Typecheck/lint pass. Independent review found no important scoped issue.

A fresh generated coarse NACA 0012 case ran unchanged official SU2 8.5.0 with
two threads for all 200 iterations and exited zero. The adapter correctly
rejected its `-nan` orthogonality measurements. Strict parsers read 200 finite
history rows and 402 surface samples, but **no neutral result was accepted**.
The measured maximum y-plus was **49.8682**, also outside the owned SA wall
resolution limit of 1. Finite output and process completion are not convergence,
wall-resolution or physical qualification evidence.

An independent retained-case audit verified all 12,292 coordinates exactly,
9,403 oriented cells (2,588 hexahedra and 6,815 prisms), four named boundary
markers and complete exterior-face coverage. Every cell had positive signed
volume; the minimum was **2.22467e-9 m³**, total **59.9917803 m³**. Prism node
ordering was compared using the documented Gmsh-to-VTK permutation
`0,2,1,3,5,4` from pinned [Gmsh 4.15.2 MPrism.h](https://github.com/live-clones/gmsh/blob/gmsh_4_15_2/src/geo/MPrism.h#L236).
This is evidence for this case, not a general conversion-verification gate or
a replacement for SU2's invalid orthogonality statistic.

The official archive SHA-256 remains
`aadc800cd9df34deff99d4725f5897f620c9f2979f62ab235313311bf501f09b`;
its unchanged `SU2_CFD` SHA-256 is
`0b8b343f41a4c441ab9900a597de6d3b56eca688157e3fdfef9d0f1f1ba01b17`.
Fresh case, raw output, acceptance JSON, topology script, pinned source excerpt,
test logs and implementation patch are retained under the primary checkout's
`.worktrees/release-evidence/su2-diagnostics-20260907/`.

[#340](https://github.com/sebishogun/Aerotui/issues/340) remains open: a valid,
reproducible mesh-metric route and successful generated-case acceptance still
need implementation. Wall resolution, convergence and full numerical
qualification remain separate R3 blockers. No UI changed or visual tests ran.
The security inventory has no new paths (721 total, 697 pending). This fix is
local; it does not qualify a solver or complete the release.

## 2026-09-07 — Validate the SU2 mesh-metric source correction (#340)

The pinned SU2 8.5.0 source now has a versioned downstream correction and
reproduction recipe in `scripts/cfd/su2-mesh-quality/`. The candidate allows
only bounded floating-point roundoff before `acos`, rejecting non-finite or
materially invalid input and zero-length/non-finite edges. It preserves the
original zero-area/volume checks and the solver's physical/numerical settings.
The installed official solver was not modified or activated differently.

The original source build reproduced NaN orthogonality on a rigidly rotated,
positive-volume box. Its regression failed 236 of 1,128 assertions; a separate
sheared-box control passed. The corrected build passes both tests and all
1,128 assertions, including the sheared box's analytic area-weighted central
angle. Three isolated negative cases reject zero-length edges, NaN normals and
infinite normals with the expected guard diagnostic. Their baseline runs reach
an explicit assertion failure, so validation checks the diagnostic, not exit
code 1 alone. Independent review accepted the correction and controls.

Both source builds ran the same retained 9,403-cell generated airfoil case for
200 iterations with identical compiler/options and two OpenMP threads. Their
history, surface and restart files are **byte-identical**, independently checked
by the reviewer. Baseline orthogonality is NaN; the corrected table reports
**58.1193–90 degrees**. A separate one-iteration mesh-field export verifies all
12,292 point values: orthogonality **58.11927–90**, face-area ratio
**1.085636–464.8869**, sub-volume ratio **1–388.3249**, all finite. This uses
SU2's legacy ASCII `flow.vtk` output; it is mesh evidence, not a converged solve.

The maintained AeroTUI SU2 integration tests both pass with the candidate
selected only in the child environment: **two tests / 17 assertions / 73.51 s**.
This includes the full owned adapter and the actual output/convergence-budget
contract. The capability remains diagnostic-only. The coarse mesh's measured
maximum y-plus remains about 49.87, above the SA limit of 1; wall resolution,
convergence and physical qualification are still incomplete.

Build provenance is pinned in `sources.json`: SU2 commit
`12eb826f049ef7f67df974dfcb44cf36ee07c0f8`, source archive and Meson/MEL/Eigen
archive hashes, source/test patch hashes, GCC 16.2.1, Python 3.11.14, Ninja
1.13.2, OpenMP and baseline x86-64 instructions. The native build disables
MPI/CGNS/TecIO/AD. Its host shared libraries and other operating systems have
not been accepted for redistribution. An initial sibling build-directory
attempt failed on upstream relative include paths; the documented source-local
build succeeds. Final zero-fuzz patch replay exactly matches the compiled
source and tests.

The baseline solver SHA-256 is
`9ce36cc5622759a958391c1c76fb147925300c3d63a5539287dc4591c48145d7`;
the corrected solver SHA-256 is
`41bc360a9364d5ceae079233c30d8142027fcd3b4594d5dae478c8e7f145b83a`.
Source archives, both binaries, raw outputs, field data, test/build logs,
comparison hashes and recipe are retained in the primary checkout's
`.worktrees/release-evidence/su2-metric-build-20260907/`.

The build exposed a concrete qualification gap: the manifest matches displayed
version/platform/preset but not the executing artifact/runtime. The original
and corrected binaries both report 8.5.0. New
[#390](https://github.com/sebishogun/Aerotui/issues/390) requires actual build and
runtime identity before any positive support entry is added. There are still
no qualified entries. #340 remains open until the corrected candidate has a
managed release artifact/activation route; this local source validation does
not complete R2/R3/R8.

The security ledger now includes source patches and build-input JSON files:
**724 paths, 700 pending, 18 fixed, six reviewed clean**. All 22 inventory tests,
typecheck and lint pass. No UI changed and no visual tests ran. Work remains
local; no release or upstream change was pushed, merged or published.


## 2026-09-07 — Require actual build identity in qualification evidence (#390)

The first regression reproduced version-only acceptance: removing runtime
identity from otherwise passing evidence returned no failure. The evaluator now
requires a canonical content identity and retained, checksummed capture metadata
for each of the 14 positive mesh/repeat/perturbation runs. Every observed identity
must match the declared build. Raw traces are bounded and copied before later
runs can mutate them. Failed studies retain available diagnostics and captures;
negative-path simulations do not invent an observed solver identity.

Manifest v2 includes the runtime digest in its tuple ID. Same-version builds
remain distinct, and failures/revocations remove the named build. A later legacy
record without identity conservatively blocks earlier builds of that version.
Legacy evidence remains readable but cannot qualify. Unknown, malformed or
unmatched installation identity stays diagnostic-only; asynchronous selection
changes are rejected. The manifest revision uses canonical schema field order.
The bundled manifest and 1,811-asset catalog were regenerated and checked;
there are still no qualified support entries.

Independent review reproduced two additional edge cases. Node Buffer.slice()
shares storage, so capture snapshots now use an unconditional Uint8Array copy.
Lexical timestamp comparison could ignore a later revocation when timestamp
precision differed; selection now compares parsed instants. Maintained tests
failed first and then passed for Buffer/Uint8Array snapshots, both timestamp
precisions, both candidate orders and both legacy/current revocations. The
reviewer accepted the corrected contract batch with no remaining important
findings within that scope.

Final selected checks: **421 pass, zero fail, 4,139 assertions across 31 files**
in 7.52 seconds, covering the CFD integration unit suites and security inventory.
Typecheck, lint, support consistency, asset consistency and diff whitespace
checks pass. The inventory now contains **726 paths: 702 pending, 18 fixed,
six reviewed clean**. No solver equations, mesh settings or TUI layout changed;
no native solver study or visual test was rerun for this contract change.

This is partial implementation of #390, not live runtime verification. No native
collector supplies an accepted identity yet; production probes remain
diagnostic-only. Capture method names and artifact hashes are structural data,
not proof of complete observation. The remaining work is described in
[CFD runtime qualification](../architecture/cfd-runtime-qualification.md): observe
the actual activated solve and loaded modules, validate/hash the mapped
artifacts, package the collector, and bind eligibility to current setup and
file/environment generations. Warm hash caching must preserve invalidation and
per-run checks. #390 stays open, alongside the managed corrected SU2 artifact
route (#340) and scientific qualification gates.

Logs, red/green regressions and the committed patch are retained in the primary
checkout's `.worktrees/release-evidence/cfd-runtime-contract-20260907/`.
This batch remains local; it was not pushed, merged or published.

## 2026-09-07 — Remove unsafe observer file ownership (#390)

Review of the first uncommitted runtime observer reproduced a file-descriptor
collision: a solver that closed/reused the observer's trace descriptor exited
successfully while nine audit records were appended to its application output.
The rejected implementation was removed, including its in-process file hashing.
Its source patch and failing reproducer are retained separately; it was never
activated in the normal AeroTUI workflow.

The replacement is an opt-in Linux x64 diagnostic transport. The no-libc observer
holds no file descriptors and sends bounded callback-local memory through a
harmless tagged syscall. A Python ptrace supervisor owns trace writing, sequence
numbers, actual process termination and cleanup. It closes inherited parent
handles before exec, requires a loader handshake and finalization, rejects short
memory reads, and preserves real signal delivery. Review caught Python's ignored
SIGPIPE disposition and a missing parent object-count limit; both now have native
regressions. The parent and parser enforce the same object lifecycle/size bounds.

This batch deliberately supports one process and thread. Fork/vfork/clone/clone3
are rejected before execution, including CLONE_UNTRACED. Re-exec and job-control
stops fail explicitly. The only suppressed SIGSTOP belongs to startup. Parent
death protection and ptrace EXITKILL are tested by killing only the supervisor
both before attachment and after application startup, then reaping its solver.
The trace parser always returns `executionVerified: false`.

Validation on the host Linux x64/glibc installation:

- **71 pass, 0 fail, 1,872 assertions** across the native transport, parser and
  security-inventory selections (2.10 seconds). This includes PIE/non-PIE and an
  unusual load address, late/finalizer library loads, descriptor reuse, partial
  reads, missing observer loading, output limits, signal dispositions,
  cancellation, rejected child creation and supervisor death.
- Independent review passed **49 tests, 150 assertions** and accepted this
  restricted transport after rechecking both reported defects. This is not
  security-audit closure, scientific review or full collector acceptance.
- Typecheck, lint, Python syntax parsing and diff whitespace checks pass.
- The corrected SU2 8.5.0 artifact from the previous batch ran the same 9,403-cell
  case directly and under the final observed profile, with one iteration and one
  thread. Both commands succeeded. The 634-byte history, 188,282-byte surface CSV
  and 1,967,400-byte binary restart are byte-identical; 18 loader notifications
  passed the strict parser. This checks output preservation only.
- The native experiment's first comparison used incorrect surface/restart
  filenames. The retained outputs were checked under their configured names;
  no solve was repeated for that harness naming correction. After the parent
  lifecycle/count correction, one final observed run was compared with the
  retained direct outputs, preserving its exact supervisor source and result.
- A first development test launch exposed Python's descriptor-range close loop
  on this build; the child now enumerates its actual descriptors instead. The
  failed owned test tree was stopped before the corrected selection was run.
- No UI changes or visual tests. Normal startup/detection/solve paths do not
  invoke this diagnostic tool.

The support manifest still has zero qualified entries. #390 remains open for
original mmap-FD and interpreter identity, callback/mapping association, thread
and process-tree supervision, normalized runtime identity, currentness/cache
invalidation and native packaging. On this Btrfs host, `/proc/PID/maps` and
pathname `stat` device identities differ for system libraries; accepting inode
alone would be unsafe across subvolumes. A newly opened pathname is not proof of
which object was mapped. Future collection must retain the actual backing file
objects outside the solver's descriptor table. The managed interpreter route and
corrected SU2 installation remain separate unfinished work.

The inventory contains 731 paths: 707 pending, 18 fixed, 6 reviewed-clean. These
five new paths remain pending security review. Evidence is retained in the
primary checkout's `.worktrees/release-evidence/runtime-transport-20260907/`;
the rejected prototype is in the adjacent
`runtime-observer-rejected-20260907/` directory.

## 2026-09-07 — Retain original library backing files (#390)

The opt-in diagnostic supervisor now has a `--runtime-files` mode. At each
userspace mmap entry it retains the original regular ELF backing file in the
parent, reads bounded headers and hashes through positional reads. Successful
kernel results commit the file observation and mapping. This preserves the
solver's file positions and avoids relying on a reopened library pathname or
inode-only comparisons on Btrfs. The memory-only C observer is unchanged.

The ledger tracks mapping additions, removals, anonymous replacements, supported
remaps and actual program-break results. Loader callbacks are associated only
when the dynamic section and every file-backed PT_LOAD extent still map the
held file at the correct offsets. File metadata is checked around hashing and
mapping, during association and after process exit. File, ELF-header, region
and trace limits fail explicitly; all held descriptors belong to the parent.

Independent review reproduced two stale-association defects in the first
implementation: SHM_REMAP replaced an occupied mapping, and raw brk shrinkage
removed heap mappings without munmap. The final supervisor rejects the shared
memory route and tracks successful/unchanged brk results. Both saved reproducers
now exit 125 without an OBJECT_FILE association or COMPLETE record. io_uring
operations are also rejected because kernel workers can change a shared FD
table while userspace is stopped. Huge pages, legacy mapping operations and
moving an observed ELF mapping remain explicitly outside this temporary profile;
these restrictions do not claim all such operations were reproduced as defects.

Validation on this Linux x64 host:

- **113 passed, 0 failed, 2,015 assertions** across native transport, both
  diagnostic parsers and security-inventory checks (3.46 seconds). Tests cover
  PIE/non-PIE and an unusual ELF base, descriptor reuse and unchanged offsets,
  late/finalizer loads, changed/replaced backing files, overwritten load segments,
  removed dynamic mappings, heap shrinkage and unsupported mapping routes.
- Independent final selection: **91 passed, 0 failed, 288 assertions**. Review
  accepted this diagnostic batch after rerunning the saved native reproductions.
- Typecheck, lint (619 files), Python syntax parsing and diff checks pass.
- The corrected SU2 8.5.0 binary ran the retained 9,403-cell case once under the
  final mapped-file supervisor, with one iteration and one thread. Its history,
  surface CSV and binary restart match the previously retained direct outputs
  byte for byte. The parser retains six ELF hashes (observer plus five libraries),
  five loader/file associations and 18 notifications. The initial executable
  and interpreter remain explicitly unverified. This is output-preservation
  evidence, not scientific qualification.
- A separate held-interpreter launch experiment passes PIE, non-PIE and
  base-0x600000 fixtures. It changes only PT_INTERP to `/proc/self/fd/198`, executes
  the prepared ELF through a held descriptor and keeps interpreter FD 198
  close-on-exec. Native main confirms that FD is closed and dlopen still works.
  The exact transformation and source/prepared/interpreter hashes are retained.
  This experiment is not yet integrated; managed layout and initial mapping
  verification remain necessary.
- No UI changes or visual tests. Production startup, detection and solve paths
  do not invoke this development tool.

Both diagnostic parsers still return `executionVerified: false`; the support
manifest still has zero qualified entries. Initial executable/interpreter
identity, thread/process-tree coverage, normalized identity, currentness/cache
invalidation and native packaging remain #390 work. Managed corrected SU2
activation and the complete scientific studies remain separate release gates.

The security inventory contains 734 paths: 710 pending, 18 fixed and 6
reviewed-clean. The three new implementation/test paths remain pending security
review. Raw native fixtures, failed/corrected review reproductions, SU2 input and
output evidence, the held-interpreter experiment, validation logs and the patch
are retained in the primary checkout's
`.worktrees/release-evidence/runtime-mapped-files-20260907/`.

## 2026-09-07 — Verify held initial executable and interpreter (#390)

The native held-interpreter experiment is now integrated as an optional
`--launch-dir` profile in the diagnostic supervisor. It prepares a private ELF
copy with only the bounded PT_INTERP bytes changed to `/proc/self/fd/198` and
retains the source, prepared executable and selected interpreter in the parent.
The exact transformation and all three content hashes are retained. Writable
preparation handles close before execution; both child launch handles are
close-on-exec. The kernel opens the interpreter before closing those handles.

At the initial owned EXEC stop, before userspace runs, the parent compares the
actual `/proc/PID/exe` object with its prepared handle. It checks the complete
file-backed program-header table, AT_PHENT/AT_PHNUM/AT_ENTRY, and derives load bias
correctly for PIE, non-PIE and nonzero-base executables. Exact initial PT_LOAD
ranges and offsets seed the existing mapping ledger. A one-page parent mapping
supplies the held file's kernel maps tuple as an additional consistency check;
that tuple never selects files or unrelated VMAs across Btrfs subvolumes.
Initial executable/interpreter callbacks must then match their held file,
expected base and current complete file-backed load ranges.

Mapped trace v2 retains the launch declaration and two INITIAL_OBJECT records.
It requires the exact interpreter transformation, consistent initial references
and unchanged terminal checks for all retained files. The result still reports
`executionVerified: false`; v1 remains readable with its explicit initial-object
uncertainty. Normal application startup, detection and solves do not invoke this
development profile.

Validation:

- **143 passed, 0 failed, 2,137 assertions** across native transport, both
  parsers and security-inventory checks (4.74 seconds). All three executable
  variants retain the expected hashes and demonstrate PT_INTERP-only changes,
  the prepared `/proc/self/exe`, closed descriptors before main, and working
  dlopen. Negative cases cover missing/duplicate/short/overlapping/unterminated/
  relative PT_INTERP, changed source contents, a different actual executable,
  preexisting output preservation and held supervisor death before attachment
  and during execution. Existing notification/mapping regressions also pass.
- Review reproduced a valid 3,495-byte interpreter path that launched but
  exceeded the parser's old per-line bound. LAUNCH now has a separate bounded
  allowance for its two hex fields. The saved native trace parses after the
  correction; a maintained 4,096-byte boundary test failed before the fix and
  passes after it. Other record limits and the total trace bound remain enforced.
- Independent review accepted the implementation after the correction, with
  **73 native/parser tests** at its earlier reviewed state and **38 parser tests**
  on the final correction. This is scoped implementation review, not scientific
  or release security-audit acceptance.
- Typecheck, lint (619 files), Python syntax parsing and whitespace checks pass.
- One final held launch of the corrected SU2 8.5.0 binary ran the retained
  9,403-cell case with one iteration and one thread. History, surface CSV and
  binary restart match the retained direct outputs byte for byte. Its trace
  retains nine ELF hashes, both initial object associations, five library
  associations and 18 notifications. The source hash is
  `41bc360a9364d5ceae079233c30d8142027fcd3b4594d5dae478c8e7f145b83a`;
  the prepared copy is
  `3be4f2bf52cc1a55158b54eea2d0e6521b9f2d885e307c2c58a134795d924f17`.
  This checks output preservation and launch identity, not CFD convergence or
  scientific qualification.
- No UI changes or visual tests.

This profile deliberately relocates the executable. argv[0], `/proc/self/exe`,
`$ORIGIN` and executable-relative lookup can change; the final installer must
provide and qualify its managed layout. Thread/process-tree coverage, normalized
runtime identity, production qualification integration, per-solve currentness,
setup/cache invalidation and accepted native packaging remain #390 work. The
support manifest still has zero qualified entries. Corrected SU2 activation and
the complete scientific studies remain separate release gates.

The security inventory now contains 735 paths: 711 pending, 18 fixed and 6
reviewed-clean. The new held-launch implementation remains pending security
review. Source, native fixtures, the long-interpreter review reproducer, final
SU2 profile/prepared executable and outputs, logs and commit patch are retained
in the primary checkout's
`.worktrees/release-evidence/runtime-held-launch-20260907/`.

## 2026-09-07 — Capture a shared CFD thread group (#390)

The optional diagnostic `--threads` profile now supervises a single Linux x64
thread group with the held executable/interpreter launch. A parent-owned pipe
gates exec until SEIZE/EXITKILL attachment. Both orders of actual clone/newborn
events are supported; every child must share VM, files and signal handlers and
belong to the owned group. Limits are 256 active threads and 4,096 births, with
no TID reuse. Processes, nonsharing clones, descriptor-table unshare, re-exec,
job-control stops and the existing unsupported mapping routes remain rejected.

Mapping entries, mutable clone arguments and loader notifications stop all peer
threads before inspection. Only the operation owner resumes until its syscall
result; interrupted peer events stay queued. Retention uses that stopped TID's
descriptor path, which remains available after the leader calls pthread_exit.
The bounded threaded parser validates actual owners, thread lifecycles and
immediate raw OPEN/association adjacency before projecting the mapped v2 stream.
It still returns `executionVerified: false`.

Review/native regressions found and corrected three concrete defects: bootstrap
pipe descriptor 198 could collide with the held interpreter, leader FD paths
disappear before worker FD paths, and projecting away thread lifecycle records
could mask a changed OPEN association owner or an intervening record. Concurrent
descriptor replacement review also checks retained file contents against the
actual mapped bytes; all 20 controlled mappings matched.

The first real two-thread SU2 comparison exposed another error after the solver
printed Exit Success: normal exit_group invalidated a peer's previously reported
ptrace stop. The collector returned 125, and that failed trace/profile is retained.
A deterministic native regression also reproduced successful syscall inspection
returning NONE at the newer exit stop. The correction retains the thread in an
awaiting-exit state until fresh kernel exit evidence arrives, removes stale queued
stops, and rejects later ordinary activity. A mapping owner exiting without its
syscall result still fails capture; pending results are never fabricated.

Validation on this Linux x64 host:

- The settled affected selection passes **160 tests, 0 failures, 2,321 assertions**
  across five native/parser/security-inventory files (12.24 seconds).
- Independent review accepted the shutdown correction using the original native
  stale-stop reproducer. Its focused run found a test-only startup race: if the
  supervisor dies before the child installs its parent-death signal, the child
  can safely refuse exec with exit 126. The fixture now accepts that outcome
  only before attachment, with empty output and all tasks gone; active shutdown
  still requires SIGKILL. Three focused cases, including deliberately delayed
  child startup, pass with 12 assertions. Review accepted this final correction.
- Native coverage includes concurrent dlopen/mmap, reordered newborn stops,
  descriptor collision, leader-first exit, interrupted read resumption, handled
  signals, unjoined worker shutdown, the forced stale-stop race, unsupported
  process/descriptor operations, cancellation and supervisor death.
- Typecheck, lint (621 files), Python syntax parsing and whitespace checks pass.
- One fresh corrected observed SU2 run reuses the retained successful two-thread
  direct baseline. Both use the corrected 8.5.0 executable, the 9,403-cell case
  and one iteration. The final trace parses with two threads, nine ELF hashes,
  two initial objects and 18 notifications. History, surface CSV and binary
  restart match the direct outputs byte for byte. The failed first capture is
  preserved separately. This accepts output preservation, not CFD convergence.
- No UI changes or visual tests. Normal startup, dependency detection and solve
  paths do not invoke this development tool.

The security inventory contains 738 paths: 714 pending, 18 fixed and six
reviewed-clean. The new collector, parser and native test remain pending security
review. Raw fixtures, review reproductions, failed/corrected SU2 captures, source
profiles and validation logs are retained in the primary checkout's
`.worktrees/release-evidence/runtime-threads-20260907/`.

No full release gate is newly accepted by this batch. Process-tree coverage,
normalized runtime identity, production qualification integration, currentness,
setup/cache invalidation and accepted managed packaging remain #390 work.
Corrected SU2 installation/activation and the complete scientific studies remain
separate gates; the support manifest still contains zero qualified entries.

## 2026-09-07 — Verify and persist an existing SU2 pair (#391)

The headless `setup su2` route now previews explicit SU2/Gmsh executables without
running them or creating state. The plan binds file metadata and SHA-256 hashes,
the existing selection revision, destination, opaque environment digest and the
owned operation's versions, geometry/configuration digests and deadline. Applying
that exact digest checks SU2 8.5.0 and Gmsh 4.15.2, generates a private NACA 0012
mesh and requires one solver history row at iteration zero, finite coefficients
and residuals, and usable surface measurements before atomic activation.

The selected pair is authoritative in discovery, the shared doctor report and
backend preparation/execution. A unique activation revision invalidates cached
capabilities; changed or unavailable selected files are explicit failures without
PATH substitution. Routine selection inspects metadata without repeating the
case. Named doctor verification shares one owned case between SU2 and Gmsh with
independent reader cancellation. Feature-scoped Gmsh observations cannot make
OpenFOAM ready. The saved operational receipt remains historical evidence and
does not assert current loaded-runtime identity or scientific qualification.

Private directories/files, bounded file reads, a cross-process lock and final
plan validation protect publication. Failure or cancellation before rename
preserves the previous selection; cancellation or cleanup failure after rename
cannot misreport an applied setup. Verification uses its own case store and
retains activation diagnostics without pruning student cases.

Review reproduced and corrected five activation defects: a redirected private
directory/lock path, executable replacement during final pathname inspection,
replacement while staging the record, cleanup masking successful publication,
and selection changes during the last asynchronous support lookup. The later
shared-doctor review found two more: a selection change during final file reads,
and internal command deadlines being reported as broken tools. Regression tests
cover these failures. Independent review accepted the final corrections, including
actual subscription-based cancellation testing; no solver jobs ran in review.

Validation on this Linux x64 host:

- **213 tests passed, 0 failed, 2,736 assertions** across 12 affected setup,
  discovery/backend, report/collector, CLI/MCP, lock and inventory files (27.59s).
- Typecheck and lint (627 files) pass. The production build succeeds with all
  1,811 runtime assets. One test mock needed an overloaded filesystem signature
  correction; the original failed typecheck and regression logs are retained.
- The initial compiled activation/failure test passed with 16 assertions. After
  adding explicit doctor verification and settling review corrections, a rebuilt
  executable passed the expanded native fixture with **21 assertions** (2.73s).
  It uses copied executables under paths with spaces and an isolated AeroTUI data
  directory. Separate CLI processes preview, activate, detect and verify the
  corrected pair; an uncorrected SU2 replacement fails on non-finite orthogonality
  and leaves the accepted record byte-for-byte unchanged.
- Doctor reports the selected pair operational after the real case, with
  scientific support still `diagnostic-only`. These one-step checks do not accept
  convergence, wall resolution, reference accuracy or the full scientific study.
- No UI changes or visual tests.

The security inventory contains 744 paths: 720 pending, 18 fixed and six
reviewed-clean. The new setup implementation remains pending release security
audit. Initial/final compiled applications, native cases and command records,
review reproducers, source patch, validation logs and hashes are retained in the
primary checkout's `.worktrees/release-evidence/su2-activation-20260907/`.

This completes the existing-installation CLI slice of R1/R2, not either full
gate. Managed corrected artifacts/downloads (#340), TUI setup adoption, remaining
native targets, production runtime-identity qualification (#390), the scientific
studies, student acceptance and the other roadmap gates remain open. The bundled
support manifest still has zero qualified entries.

## 2026-09-07 — Bring shared inspection and existing SU2 setup into the TUI (#392)

`:setup [feature]` and its `:doctor` alias now open the shared dependency report.
Students can select any of the 27 features, refresh routine detection, or
explicitly request functional verification. SU2 setup edits existing executable
paths, previews the read-only #391 plan and requires a separate `a` action to
verify and save it. Path editing invalidates the plan. Cancel and application
shutdown join owned work; a closed session cannot update a reopened screen.
Historical activation success remains distinct from fresh detection and CFD
qualification. Other installation routes and the public CFD tab remain separate.

Review reproduced and corrected two UI defects: an active tutorial could paint
over setup, and failed activation left a review screen without a usable Apply
action. Setup now temporarily hides the tutorial and restores its step on close;
failed activation returns to editable paths and requires fresh review. Actual
desktop inspection also moved path inputs immediately below their labels instead
of leaving a large gap above them. Independent review accepted these corrections
with the maintained tests and its original reproductions.

Validation on Linux x64, Bun 1.3.14:

- **146 tests passed, 0 failed, 2,287 assertions** across nine affected TUI,
  session, shutdown, help and inventory files (4.48s). The scoped review-fix
  selection passed 12 tests and 68 assertions. Typecheck and lint (632 files)
  pass; the production build includes all 1,811 runtime assets.
- The isolated compiled app ran on the user's current workspace 1. Relevant
  120x40 and 80x24 PNGs were captured and inspected: summary, path editing,
  exact-plan review, applied selection, explicit verification, failed replacement,
  successful retry, cancellation and the end of the feature picker. Keyboard
  navigation reached both ends of all 27 features and inspected core readiness.
  The full tab/size matrix was not repeated.
- Real corrected SU2 8.5.0/Gmsh 4.15.2 activation and explicit verification
  passed with executable paths containing spaces. Uncorrected SU2 failed on
  non-finite orthogonality and preserved the active record byte for byte; retry
  with corrected SU2 succeeded. Cancelling an intentionally slow candidate took
  0.493 seconds, left no live owned process or child, and preserved the selection.
- The initial capture helper found the window before Kitty's remote socket was
  available. Startup now waits for both; the original failure was retained and
  that same window resumed without starting a duplicate. Initial typecheck/lint
  failures and their corrections are retained with the accepted checks.
- An additional desktop tutorial/setup composition check uncovered a pre-existing
  tutorial picker that blocks its own Enter/navigation and overflows at 80x24.
  It is tracked in #393; that desktop composition check remains pending its fix.
  The setup/tutorial composition itself passes the rendered regression test.

The security inventory contains 750 paths: 726 pending, 18 fixed and six
reviewed-clean. New source, tests and the focused capture helper remain pending
security audit. Compiled applications, private selections/cases, original and
corrected screenshots with terminal grids/text, review reproductions and logs
are retained in the primary checkout's
`.worktrees/release-evidence/setup-tui-20260907/` with verified hashes.

This completes the shared TUI report and existing SU2 route slice. R1/R2 still
need remaining specialist adapters, feature prompts/installer consumers, managed
routes and platform acceptance. No CFD configuration is scientifically qualified;
the broader workflow, native distribution, security and student gates remain open.

## 2026-09-07 — Restore the tutorial picker and compact course navigation (#393)

Driving `t` in the compiled app reproduced a pre-existing keyboard deadlock:
the picker rejected every key because its overlay guard included itself. Its
course list also painted below the border and over the status line at 80x24.
The picker now uses the registered `tutorial-list` scope, consumes selection and
close keys, and keeps courses in a measured scroll viewport with fixed actions.
Students can browse locked courses and read named prerequisites; Enter starts
only an unlocked course. Titles and prerequisite text wrap within the viewport.

Review reproduced two further integration defects: global Escape closed the
picker before its handler could prevent the active tutorial seeing that same
Escape, and terminal resizing could leave the selected course offscreen. Global
Escape now consumes the key before closing the picker. Reveal work listens to
actual viewport/content resize events and defers scroll writes until layout has
settled. An intermediate attempt replaced ScrollBox's own size callbacks and
broke scrollbar calculation; that failed check is retained. The accepted event
listeners preserve internal bookkeeping and are removed on component cleanup.

Validation on Linux x64, Bun 1.3.14:

- The four new regressions failed before implementation and then passed with
  145 assertions. The initial affected selection passed **120 tests, 0 failed,
  2,556 assertions** across six TUI/tutorial/inventory files (2.67s).
- After the review corrections, **38 tests passed, 0 failed, 350 assertions**
  across the changed picker, setup composition and global-interrupt files (2.69s).
  Independent review reran both original reproductions successfully and accepted
  the scoped fix; its maintained picker/setup selection passed 12 tests with
  206 assertions. Typecheck and lint (633 files) pass; the rebuilt production
  app includes all 1,811 runtime assets.
- The real compiled app on current workspace 1 passed compact/standard course
  browsing, locked-course rejection, first-step preservation and setup above an
  active tutorial with same-step restoration. This completes the desktop
  composition check left pending in #392. Relevant PNGs were inspected.
- The rebuilt review correction was driven through shrink/expand/shrink while
  the final course was selected, then reopening/closing the picker over tutorial
  step two. The selected title, prerequisite and footer stayed reachable, and
  Escape preserved the active step. Only these changed states were captured
  again; no full visual matrix or solver operation was run for this picker fix.
  The focused helper's expansion request for 120x40 stopped at an actual 120x39
  grid and reported failure. That log/grid/capture is retained; the same owned
  app then completed the final shrink and Escape checks. This is not recorded
  as a passing 120x40 resize. The earlier standard-size check did reach 120x40.

The security inventory contains 751 paths: 727 pending, 18 fixed and six
reviewed-clean. The new test remains pending security audit. Initial/reviewed
binaries, before/after desktop captures with grids/text, original failing review
reproductions, validation logs and source patch are retained with verified hashes
in the primary checkout's
`.worktrees/release-evidence/tutorial-picker-20260907/`.

This closes the scoped picker defects locally. The broader R6/R11 student
workflow and classroom acceptance, other native targets and all scientific
qualification gates remain open. No support-manifest qualification was added.

## 2026-09-07 — Isolate the SA advection-gradient convergence defect (#376/#351)

The refined wall-study mesh already passed mesh quality and measured y+ but
stalled in SA residual and lift stability. A predeclared controlled study changed
only SA's advection reconstruction to a separately named cell-limited gradient.
Foundation's default gradient, including that used by SA cross-diffusion,
velocity advection, diffusion, relaxation and every acceptance limit stayed
unchanged. This differs from the earlier unsuccessful limitedLinear trial.

Both fresh runs used the same 88,106-cell experimental mesh, corrected TMR
NACA 0012 geometry, Re 6 million, Mach 0.15, alpha 10 degrees, one-metre chord,
0.1-metre span and 2,500 iterations. The runtime was Foundation 13 on Linux x64.
Both checkMesh and foamRun exited zero within their recorded deadlines. Input
hash comparisons found only `system/fvSchemes` changed in the limiter run.
The fresh baseline matched the prior study's force and y+ files byte for byte.

| Evidence | Fresh original scheme | Limited advection gradient |
|---|---:|---:|
| Final p residual | 5.02756e-6 | 2.86441e-6 |
| Final U residual | 1.53745e-6 | 8.79313e-7 |
| Final SA residual (limit 1e-5) | 0.00104094 | 9.62458e-7 |
| Last 100 lift span (limit 0.001) | 0.00162859 | 0.000938181 |
| Last 100 drag span (limit 0.0001) | 0.0000335487 | 0.0000187688 |
| Last 100 moment span (limit 0.001) | 0.000193871 | 0.000113065 |
| Maximum wall y+ (limit 1) | 0.827064 | 0.827848 |
| CL / CD / CM | 1.00091978 / 0.02384127 / 0.00694524 | 1.00273857 / 0.02379087 / 0.00674522 |
| Last reported negative SA clipping iteration | 2500 | 1628 |
| Solver wall time | 274.85 s | 251.51 s |

The refined candidate passes the declared residual, final force-window and wall
limits. It still clips negative SA values during early iterations, and passing
these checks does not establish aerodynamic accuracy. Farfield extent, mesh
refinement/GCI, reference comparisons, repeats and perturbations remain open.
Binary and activation hashes identify the tested inputs but do not constitute
verified execution/library identity under #390.

The owned numerical preset is now `low-speed-steady-v3`, with numerical model
`steady-simple-second-order-limited-sa-advection-v1`; the physical v2 contract
and all gates remain intact. OpenCFD retains its existing limited default
gradient and diffusion settings and gains an explicit SA advection lookup.
Its template and generated assets pass source/unit review; no live OpenCFD
acceptance is claimed. Experimental mesh settings remain outside the presets.

The actual application backend then generated and ran its normal 7,580-cell
coarse mesh at the same flow conditions. It completed in 30.02 seconds but
correctly reported **unconverged, diagnostic-only, wall-resolution failed**:
SA residual 0.000140006 and maximum y+ 173.941. Force coefficients were
CL 0.99581135, CD 0.02410039 and CM 0.00776268. Late clipping persists. This
limits the fix's acceptance to the refined candidate and leaves #376/#351 open.

Validation:

- The regression failed against preset v2. The next run caught an incorrect
  assumption about OpenCFD's existing default gradient; the correction preserves
  that default. The corrected focused selection passed 61 tests with 347
  assertions. The affected selection passed **158 tests, 0 failures, 780
  assertions** across eight case/probe/adapter/contract/wall/convergence/
  qualification/asset files. These overlapping selections are not additive.
- Independent study review checked all 2,500 residual sets and 2,501 force/y+
  rows against retained outputs and confirmed the isolated gradient lookup.
  Scoped production review found no important defect; its overlapping affected
  selection passed 97 tests and the 1,811-entry asset check. Neither review
  establishes scientific qualification.
- The selected live application integration passed **1 test, 65 assertions,
  0 failures, 4 other tests filtered out** in 48.24 seconds. It solved generated
  coarse meshes at chords 1 and 0.5 through iteration 203, checked final field
  exports and matching dimensionless results, and prepared medium/fine meshes.
  Both coarse results correctly fail the y+ limit (maximum 124.9642).
- Final typecheck, lint (633 files), asset and support-manifest checks pass.
  The Linux x64 production binary builds with all 1,811 runtime assets.
- The first study summarizer rejected Foundation's seconds-suffixed time line
  after the solver had successfully finished. Parsing was corrected against the
  retained output; the solver was not rerun for this harness failure. The
  original failure and subsequent summaries are retained. The convergence plot
  was visually inspected. No TUI code changed and no TUI visual test was run.

Study plans, input hashes, complete cases and native output, scripts, original
test failures, accepted validation logs, reviewed binary, source patch and
convergence plots are retained with verified hashes in the primary checkout's
`.worktrees/release-evidence/sa-advection-20260907/`. The security inventory is
unchanged: 751 paths, 727 pending, 18 fixed and six reviewed clean. The support
manifest still contains zero qualified entries; the full-release gates remain
open. This work is local and unmerged.

## 2026-09-07 — Preserve unknown reference uncertainty (#394)

Inspecting the pinned experimental reference during the accuracy study exposed
a provenance defect: the qualification CLI called the observed Ladson grit-series
half-range experimental uncertainty and copied the lift half-range into CM.
The source explicitly says formal uncertainty bounds are unavailable. Independent
review confirmed that an otherwise passing synthetic evidence record containing
these invented bounds could qualify under the previous evaluator.

Reference bounds now allow an explicit null for each coefficient; numeric error,
tolerance and repeatability fields remain finite and nonnegative. The CLI records
three null bounds, preserves the source rationale and observed CL/CD half-ranges
separately, and creates no uncertainty assessment. Its existing candidate
tolerances (0.02/0.002/0.02) retain their values and no longer depend on the
observed spread.

Qualification additionally requires `review.referenceUncertainty`: explicit
approval, the published-bounds or acceptance-rationale basis, an explanation,
a checksum-linked artifact, and the exact bounds and coefficient tolerances
reviewed. A published-bounds assessment cannot contain a missing coefficient.
Unknown bounds can qualify only with an explicit acceptance rationale and all
other gates passing. Missing, altered or unapproved assessments fail; the
overall independent review and revocation requirements still apply. Legacy
numeric evidence remains parseable, so later revocations continue suppressing
older qualifications. No actual scientific assessment has been fabricated.

Validation:

- The two initial regressions failed against the previous implementation.
  The corrected focused schema/evaluator/runner selection passed 45 tests.
- The final affected selection passed **54 tests, 0 failures, 499 assertions**
  across qualification, runner, canonical fixtures and workflow tests. Coverage
  includes actual canonical CLI loading and command dry-run, unknown/partial
  bounds, strict numeric fields, review and artifact failures, changed bounds
  and tolerances, legacy revocation and runtime support rejection. A completed
  synthetic transaction retains successful numerical observations and raw logs
  while emitting a failed qualification and empty support candidate.
- The runtime-identity consumer selection also passes. Final typecheck, lint
  (633 files), asset/support checks and the Linux x64 production build pass.
  The asset catalog still contains 1,811 entries.
- Independent source review accepted the scoped provenance correction. Its
  initial run found a new test omitted the optional support-manifest input
  needed to request candidate output; the test now supplies it, and its focused
  rerun passes. Initial implementation/test-setup failures remain in the logs.
  No TUI code or visual test was involved.

Evidence is retained with verified hashes in the primary checkout's
`.worktrees/release-evidence/reference-uncertainty-20260907/`. No new inventory
paths were added (751 total, 727 pending, 18 fixed, six reviewed clean).
This closes the local provenance defect; it does not qualify a CFD configuration
or complete the remaining full-release gates.

## 2026-09-07 — Separate geometry, outer-domain and mesh-sizing errors (#351/#376)

The numerical v3 refined case converges but has excessive drag. The pinned TMR
page and Ladson data were fetched and matched their existing SHA-256 records.
Linear interpolation of each grit series separately to alpha 10 degrees gives
CL 1.05861/1.06723/1.06264 and CD 0.0119104/0.0116609/0.0114950. These diagnostic
comparisons do not establish formal uncertainty or reviewed acceptance limits.
The data refer to tripped experimental airfoils; the owned case uses the modified
TMR geometry and fully turbulent SA. Model-form and reference choices remain
part of the scientific review.

Post-processing the retained v3 snapshot split CD 0.02379087 into pressure drag
0.01808987 and viscous drag 0.00570087. Independent integration of exported wall
pressure/shear reproduces native force components within 0.001 N. The plotted
surface distributions show oscillations at the polygonal geometry corners.
The first custom post-processing dictionary omitted its required header; that
failed command is retained. Adding the header allowed post-processing the same
snapshot, with no solver rerun.

Predeclared native trials used Foundation 13, Gmsh 4.15.2, Re 6 million, Mach
0.15, alpha 10 degrees, chord 1 m, span 0.1 m, unchanged v3 numerics and all
existing mesh/convergence/wall thresholds. Surface spacing is 0.00125 chord and
first-cell height 2e-6 chord. All solves ran sequentially in private cases.

| Trial | Cells | Iterations | CL | CD | Maximum y+ | Residual / force-window / wall gates |
|---|---:|---:|---:|---:|---:|---|
| Prior 10/20/10-chord domain, 65 points/side | 88,106 | 2,500 | 1.002739 | 0.023791 | 0.82785 | pass / pass / pass |
| Same sizing/domain, 257 formula points/side | 95,210 | 2,500 | 1.018399 | 0.022407 | 0.72778 | pass / pass / pass |
| 50/100/50-chord domain, 65 points/side | 81,812 | 2,500 | 1.041797 | 0.018257 | 0.84882 | pass / fail / pass |
| 500/1000/500-chord domain, graded exterior | 159,554 | 2,500 | 1.037230 | 0.015323 | 0.85263 | pass / fail / pass |
| Same graded case continued from its checkpoint | 159,554 | 4,500 | 1.056948 | 0.014239 | 0.86011 | pass / pass / pass |

Domain extents are upstream/downstream/vertical. In the ungraded trials, outer
boundary cell size scales with the domain, retaining the boundary count;
near-wall controls stay fixed. The graded background field changes the actual
boundary discretization (the combined candidate has 150 farfield faces).
The first ungraded 500-chord mesh was rejected before solving: non-orthogonality
75.8686 exceeds 70 at two faces near the lower leading-edge layer exit. Exported
problem-face coordinates locate them around x=-0.014, z=-0.03. The accepted
graded trial adds a Gmsh distance field with exterior size
`surfaceSize + 0.05 * distance`, using 40 samples per curve. Its maximum
non-orthogonality is 50.3376 and skewness 0.62557. Because external sizing also
changes, this comparison is not a pure farfield-isolation or GCI study.

The 500-chord solve completed 2,500 iterations in 520.34 seconds but failed force
stability. A predeclared continuation copied the exact retained mesh and final
fields and ran 2,000 additional iterations in 397.92 seconds. It did not restart
from uniform flow. Final residuals are p 9.917e-9, U 1.885e-9 and SA 2.736e-7;
last-100 spans are CL 0.00003318, CD 0.000001926 and CM 0.000003005. Negative SA
clipping still occurs through iteration 4,500, so #376 remains open. Although
converged, CD still exceeds the three experimental interpolants by
0.002329–0.002744, above the unchanged candidate threshold of 0.002.

A combined 257-points/side, graded 500-chord candidate is prepared: 165,920 cells,
non-orthogonality 58.9366, skewness 0.60527. It passes mesh checks; this record
does not claim its planned fresh 4,500-iteration solve has completed. The next
step is its accuracy comparison, followed by a coherent refinement family,
reference/pressure assessment, repeatability and perturbations.

Complete plans, native cases/logs, input and binary hashes, pinned source pages,
post-processing outputs, interpolation calculations, inspected surface and
comparison plots, and reproducible study scripts are retained with verified
hashes in the primary checkout's
`.worktrees/release-evidence/cfd-accuracy-20260907/`. This archive captures the
combined candidate before its solve. No mesh preset or template was changed by
this study, and no CFD tuple is scientifically qualified. No TUI changes or
visual tests were involved.

## 2026-09-07 — Bound grid error on each selectable mesh (#395)

The previous qualification calculator marked every decreasing monotonic
three-grid difference with positive observed order as passed, regardless of
estimated error. A regression transaction held the medium-grid reference match
and other checks constant, while CD 0.0107 / 0.0105 / 0.01031 produced a fine-grid
relative GCI above 40%. The old implementation nevertheless qualified it.

The equal-ratio Richardson calculation now retains absolute CL/CD/CM error
estimates on coarse, medium and fine meshes, with factor of safety 1.25. All
three selectable levels must fit the existing predeclared coefficient budgets.
The evaluator independently requires the complete assessment and exact budget
match, so an old pass boolean cannot bypass the new check. Undefined order or
GCI remains null; a zero fine-grid coefficient can still be assessed using
absolute error. Missing, constant, oscillating or invalid studies fail without
inventing an order or a zero uncertainty. No reference, mesh, residual, force
or wall limit changed.

The method reproduces the published NASA NPARC example and checks the coarse
mesh budget even when finer meshes fit. It assumes systematic equal-ratio
refinement; this fix does not prove that an arbitrary family meets that
assumption. The passing synthetic runner sequence was tightened because its
previous coarse lift/drag errors exceeded the budgets that are now enforced.
The synthetic JSON fixture gains a complete assessment. No native evidence or
support entry was manufactured.

Validation: 68 affected tests pass with 576 assertions across calculator,
transaction, schema/evaluator, canonical fixtures, runtime identity, workflow
and manifest consumers. The excessive-error transaction retains raw successful
observations while emitting failed qualification and an empty support candidate.
The original regression failure is retained. An initial new test used the wrong
raw-result path; the test now uses the actual numbered case directory. Typecheck
also caught a union-tuple spread in a test, corrected to explicit arguments.
Final typecheck, lint (633 files), support check and the Linux x64 production
build pass; its asset check covers 1,811 files. No TUI code or visual test was
involved. Evidence is retained with verified hashes in the primary checkout's
`.worktrees/release-evidence/grid-uncertainty-20260907/`.

This corrects the local qualification gate. Zero CFD tuples are qualified;
native mesh-family acceptance, runtime collection and the other release gates
remain open. No inventory paths were added.

## 2026-09-07 — Combined geometry/domain candidate reaches diagnostic accuracy (#351/#376)

The prepared combined case used 257 formula points per side, the graded
500/1000/500-chord domain and 165,920 cells, preserving numerical v3, physical
conditions and all mesh/residual/force/wall limits. Its original fresh solve
hit the predeclared 1,200-second deadline during iteration 4,476: exit -15,
`timedOut: true`, elapsed 1,200.03 seconds, last complete force row 4,475.
The failed run remains intact and has no successful completion summary.

After confirming the process had terminated, a separate continuation copied
the completed 4,400 checkpoint and ran 100 iterations to the original 4,500
target. It completed with exit zero in 23.62 seconds. All original input hashes
and 18 copied snapshot hashes were verified; the mesh remains byte-identical.
Only start-from/start-time and final-field cadence changed. The continuation
has its own plan, native command, logs and result. Each force and wall history
contains 4,476 rows (0–4,475) in the original segment and 101 rows (4,400–4,500)
in the continuation.
Their overlapping iterations are recorded, not presented as a fresh 4,500-step
completion within the original deadline.

| Final measurement | Value |
|---|---:|
| CL / CD / CM | 1.0751317 / 0.01228737 / 0.00611773 |
| Initial residual p / U / SA | 2.443e-8 / 6.037e-9 / 2.077e-8 |
| Last-100 span CL / CD / CM | 0.00010180 / 0.000005900 / 0.00001037 |
| Maximum y+ | 0.75845 |
| Pressure CD / viscous CD | 0.00608187 / 0.00620550 |

Residual, force-window and wall checks pass. Original negative-SA clipping
last occurred at iteration 2,310 (minimum -4.438e-8); there are no clipping
messages in the continuation. Against the three separately interpolated
experimental grit series, CL errors are 0.016524 / 0.007899 / 0.012490 and CD
errors are 0.000377 / 0.000626 / 0.000792. All fit the unchanged diagnostic
thresholds of 0.02 and 0.002. This is not a moment-reference comparison,
uncertainty assessment or qualification.

Post-processing private copies of the completed small-domain/fine-geometry,
large-domain/coarse-geometry and combined snapshots separates pressure and
viscous forces. Integrated exported wall fields reproduce native forces within
0.001 N; native post-processed CL/CD reproduce solver coefficients within 1e-7.
The small-domain/fine-geometry split is CD 0.01615711 + 0.00624973; the
large-domain/coarse-geometry split is 0.00866866 + 0.00557045. Most of the domain
improvement is in pressure drag, and the inspected plots show substantially
smoother surface distributions with the finer geometry. The first continuation
post-processing attempt incorrectly required a time-zero directory; its error
is retained. The corrected tool reads the completed snapshot directly. No
additional solves were required for post-processing.

The next work is a systematic mesh family with fixed geometry/domain,
grid-error budgets on each proposed selectable level, pressure-reference
assessment, repeatability and perturbations. Normal mesh defaults and the
empty support manifest remain unchanged. This candidate supplies one useful
diagnostic point; zero CFD configurations are scientifically qualified.

Complete native cases, failed and successful logs, checkpoint hashes, pinned
reference files, calculations and inspected plots are retained separately from
the earlier pre-solve archive in the primary checkout's
`.worktrees/release-evidence/cfd-combined-20260907/`. No TUI code changed and no
TUI visual tests ran.

## 2026-09-07 — Prepare a systematic refinement family and start the medium solve (#351)

The improved combined candidate supplies the provisional coarse level. A new
predeclared diagnostic family holds the 513-point geometry, 500/1000/500-chord
domain, 0.1 m span, 0.03-chord layer thickness and nine solver/initial-field
files fixed. It scales surface, farfield and first-normal spacing and the
exterior size slope by 1 / factor, with factors 1, sqrt(2) and 2. The quantity
`boundaryLayerGrowth - 1` scales the same way, refining the approximate normal
size law at fixed physical distance; fan angular density is recomputed from
that growth. These are private experimental controls, not the normal presets.

| Provisional level | Cells | Wall / farfield faces | First-cell height / chord | Growth | Max non-orthogonality | Max skewness |
|---|---:|---:|---:|---:|---:|---:|
| Coarse, prior combined mesh | 165,920 | 1,852 / 150 | 2e-6 | 1.25 | 58.9366 | 0.60527 |
| Medium | 317,311 | 2,532 / 211 | 1.4142e-6 | 1.17678 | 66.2974 | 0.58447 |
| Fine | 620,809 | 3,498 / 299 | 1e-6 | 1.125 | 54.7507 | 0.55002 |

Gmsh 4.15.2 generation and the owned native OpenFOAM conversion/checkMesh gates
pass for both new meshes, with no Gmsh stderr. Geometry/domain text hashes match
after excluding only the declared sizing controls. The nine solver input
hashes match across both levels and the original case. Effective two-dimensional
cell-count ratios are 1.38291 and 1.39874, a 1.14% difference; these observations
are retained separately from the nominal sqrt(2) metric ratio. Applying an
equal-ratio approximation requires assessment after converged results; counts
alone do not prove a valid Richardson study.

The medium fresh solve has started at the original 4,500-iteration target, with
a predeclared 3,600-second deadline. The fine solve is prepared and will run
sequentially afterward with a 7,200-second deadline. The earlier coarse result
is preliminary grid-study evidence from its explicitly documented checkpoint
continuation, not a fresh repeat or completed qualification. No new coefficient
result is claimed by this preparation record.

Plans, source identities, preparation commands/logs, both complete prepared
cases, geometry and solver hash checks, and reproduction tools were archived
before solver launch in the primary checkout's
`.worktrees/release-evidence/cfd-refinement-prepared-20260907/`. No application
source or TUI changed; no application test suite or TUI visual run was repeated.
Production mesh defaults and the empty support manifest remain unchanged.

## 2026-09-07 — Make CLI coefficient diagnostics explicit (#396)

The public `cfd verify` command previously printed “PASS — matches reference”
after only checking broad coefficient ranges. It also accepted non-finite CM
when the preset had no moment range, and converted empty numeric arguments to
zero. The real CLI regression reproduced these failures before the change.

The command retains its existing forms and JSON range/pass fields, adds the
explicit `coefficient-range` assessment and `not-assessed` qualification state,
and records supplied inputs and unassessed moments. Text explains the limited
scope. Missing, empty, malformed or non-finite supplied coefficients are rejected;
unknown CM is represented as null in the input record. Failing diagnostics set
the exit code while allowing output to drain. Preset listing and CLI help use
the same diagnostic wording. Reference ranges and solver behavior are unchanged.

Validation: 56 affected CLI dispatch, registry and preset tests pass with 485
assertions. Typecheck, lint (633 files) and the production Linux x64 build pass;
the build verifies 1,811 runtime assets. Five compiled checks outside the source
directory cover text, JSON with an unassessed moment, failed ranges, invalid CM
and JSON file output. Source regression logs and compiled transcripts are retained
in `.worktrees/release-evidence/cfd-cli-diagnostic-20260907/` in the primary checkout.
No new inventory paths or TUI changes were introduced.

This is one R5/Task 26 correction. The shared backend/preset/compare command
migration and equivalent TUI/MCP result presentation are still open. The native
medium refinement solve continues independently; this CLI change adds no new
scientific qualification evidence.

## 2026-09-07 — Adopt shared CFD CLI selection, comparison and result contracts (#397)

`cfd run` now uses an extracted shared-command handler. Explicit backend/preset
choices reach owned orchestration; omitting both retains the labelled OpenFOAM
tutorial diagnostic. `cfd compare` validates both qualified participants before
sequential execution. This corrects the core comparison path's previous allowance
for diagnostic-only participants. Explicit selections preserve their rejection
reason and never fall back after failure.

Process completion, convergence, scientific support and wall acceptance are
reported separately, with coefficients, transitions, runtime, mesh size and
provenance. The common JSON projection provides metadata and history counts
without materializing long history arrays or embedding volume data. Unknown
transitions, L/D and runtime retain null semantics. A wall-evidence downgrade or
unconverged owned result exits nonzero. Terminal signals remain scoped through
cleanup, suppress interrupted result publication and return 130/143. Human
progress is bounded; machine-readable output remains separate.

The shared product catalog includes all five planned fidelities and detected
backend states. Routine listing uses cached detection and runs no solver case.
Qualification observations now name their actual preset; unscoped evidence cannot
enable another fidelity. Inspection of the compiled listing found that matching
Gmsh detection was unnecessarily scoped only to SU2. The probe now shares the
presence observation when both requested selections resolve to the same path,
while differing paths remain inconclusive and operation evidence stays scoped.

Physical-configuration checks also caught the tutorial Mach-0 convention being
used as the owned default. Owned commands now default to Mach 0.15; tutorial
commands retain Mach 0 and explicit values are preserved. Both real native-case
configuration builders accept the owned defaults. All four completion generators
derive backend/preset/mesh/engine values from shared constants. Bash and Fish
completion interactions and Zsh syntax pass on the host; native PowerShell
execution remains platform acceptance work.

Validation: 238 affected tests pass with 1,227 assertions across 11 files. The
source suite skips the opt-in compiled test; that test is exercised separately
against the production Linux x64 executable. Typecheck, lint (636 files) and the
production build pass, including the 1,811-file asset check. CI now invokes the
compiled CFD command contract outside the source checkout after building. Initial
regressions for comparison qualification, default Mach and shared Gmsh detection
are retained. The old five-second listing test timeout was shorter than the
shared 20-second cold-detection deadline; its harness now allows that deadline.
Production detection limits were not increased.

The [CLI guide](../guides/cfd-cli.md) documents defaults, unsupported states,
compatibility and the new JSON envelopes. Three new source/test paths are added
as pending security-review inventory entries. Evidence and compiled transcripts
are retained under `.worktrees/release-evidence/cfd-cli-20260907/` in the primary
checkout. No TUI source changed or visual test ran. Generic engine routing,
TUI/MCP migration, native platform acceptance and scientific qualification remain
open; this CLI integration does not enable any unqualified support entry.

## 2026-09-07 — Medium refinement completes and fine solve starts (#351)

The fresh 317,311-cell medium case completed its planned 4,500 iterations with
native exit zero in 2,330.45 seconds, inside the predeclared 3,600-second deadline.
The owned process handle is terminal and the solver PID is gone. A separate audit
verified all 16 immutable input files, all 4,500 ordered logged iterations, and
4,501 ordered force and wall rows (including initialization at zero). Every
wall row has finite, nonnegative, correctly ordered measurements.

| Final measurement | Value |
|---|---:|
| CL / CD / CM | 1.07426036 / 0.0124746647 / 0.0062088522 |
| Initial residual p / U / SA | 5.838e-8 / 1.284e-8 / 3.437e-8 |
| Last-100 span CL / CD / CM | 0.00019915 / 0.000010165 / 0.000020544 |
| Maximum y+ | 0.53192970 |

Residual, force-window and wall checks pass without changing limits. Negative-SA
clipping occurred 1,682 times during startup, last at iteration 1,995 with minimum
-1.036e-7; no later clipping was observed. The worst recorded minimum was
-0.00055438. These observations remain in the raw evidence.

Reinterpolating the checksum-pinned experimental force file gives CL errors of
0.015653 / 0.007028 / 0.011619 and CD errors of 0.000564 / 0.000814 / 0.000980
for the separate 80/120/180-grit series. All fit the unchanged diagnostic limits
of 0.02 and 0.002. Absolute changes from the provisional coarse endpoint are
0.00087134 / 0.00018729 / 0.000091120 for CL/CD/CM. Two completed levels do not
establish grid error or an observed order, and the coarse checkpoint-continuation
caveat remains explicit. Moment-reference and formal uncertainty assessment are
still unavailable.

After confirming medium termination and passing numerical gates, the previously
prepared 620,809-cell fine case started a fresh 4,500-iteration solve with its
original 7,200-second deadline. Its live process identity was checked directly;
it has no final verdict yet. The family remains diagnostic-only, and production
mesh presets and the support manifest are unchanged.

The medium case, commands, complete histories, immutable-input checks, independent
audit, pinned reference source and reproduction scripts are archived in the
primary checkout's `.worktrees/release-evidence/cfd-refinement-medium-20260907/`
with 79 verified file hashes before documentation patches. This archive is
separate from the prepared-before-solve family evidence. No TUI code or visual
test was involved.


## 2026-09-07 — Shared MCP CFD tools and bounded result resources (#398)

MCP now exposes backend/preset selection through the canonical tool catalog and
shared orchestrator. Omitted selection retains the tutorial diagnostic and its
Mach-zero sentinel; owned defaults match the CLI (Mach 0.15, medium mesh, unit
chord, 2,000 iterations). Geometry inputs must name exactly one airfoil or VSP
component. Unsupported tuples retain typed errors before solving. Cancellation
reaches both VSP extraction/session waiting and the CFD request, and late results
are not returned. Completion, convergence, wall evidence and support remain
separate. No qualification entry was enabled.

`cfd_list_presets` uses cached detection and the shared product catalog, with
reference diagnostics listed separately. `cfd_verify` now explicitly labels its
broad coefficient-range scope and unknown moment checks. `cfd_run` returns a
schema-versioned summary and an opaque ID for resources in both eager and lazy
modes. Persisted metadata is capped at 16 KiB; each owned record at 512 KiB and
1,000 retained samples per history (adaptively reduced for wide histories).
Responses are capped at 64 KiB excluding the JSON-RPC envelope. JSON/CSV history
pages preserve separate sample columns; artifacts contain metadata/export paths,
never volume file contents. Record directories currently persist until removed;
solver artifact files retain their independent case lifetime.

Adversarial tests cover invalid IDs, traversal, symlink/hardlink redirection,
cross-case copied JSON, invalid/oversized records, ragged columns, history bounds,
cancellation and unavailable/diagnostic-only support. Actual protocol tests
caught two SDK behaviours hidden by direct helper tests: optional query variables
were matched as mandatory, and dot segments were normalized before validation.
The read dispatcher now validates the original URI and retains the SDK's standard
resource templates/listing, with explicit delegation to legacy eager resources.
Both regressions remain covered through production-server clients. The existing
VSP race fixture was stale after the earlier runtime-inspector migration; it now
answers the owned JSON probe with its fake interpreter's real file identity and
continues to exercise delayed bridge serialization.

Validation: **223 tests pass, 2,556 assertions across 17 files**, covering all MCP
and current-state docs, shared CFD request/orchestration contracts and environment
MCP lifecycle integration. Typecheck, lint (642 files) and the Linux x64 executable
build pass; its 1,811 runtime assets validate. The compiled production MCP checks
run outside the repository in both modes: **2 tests / 41 assertions pass**, with
32 unrelated tests filtered out. CI now runs those compiled checks after building.
Protocol resource fixtures use synthetic solver results; they establish transport
and persistence behaviour, not scientific qualification. A final review added
bounded schema-error replies for corrupted records: 89 affected tests / 524
assertions pass after that correction; the final compiled protocol check passes
2 tests / 45 assertions. Final typecheck, lint and executable build also pass.

A separate actual compiled MCP tutorial run uses the public defaults (NACA 0012,
alpha 5, Re 1e6, 2,000 iterations). Foundation 13 exits zero after 60.194 seconds;
CL 0.49789820422, CD 0.01480280396, CM -0.016480683936. Its pressure residual
4.024894967e-5 exceeds 1e-5, while U and all force spans pass. The response
correctly carries completed/unconverged, diagnostic-only and `isError`, with a
persisted result ID and readable resources. This default tutorial shortfall is
tracked under #399; it is not the owned SA study and it is not qualified. All
three native resources were read back in a fresh process of the final compiled
binary, with exact coefficient/status/support agreement. The retained root is
`/tmp/aerotui-mcp-cfd-native-AIcrq9`; its case, histories and result record are
archived. The initial native capture script had an SDK import-path error before
launch; the corrected script performed the single solve. A separate read-only
capture preserves resource responses without overwriting the run summary.

Evidence: primary checkout `.worktrees/release-evidence/mcp-cfd-20260907/` retains
source snapshots, regression/final logs, binary identity and a checksummed patch.
Six new source/test paths enter the security inventory as pending; the ledger now
has 760 paths (736 pending, 18 fixed, 6 reviewed-clean). Pending review is not a
confirmed vulnerability. No TUI component/layout changed; no visual matrix ran.

Remaining Task 27 dependency: generic `analyze_airfoil`/`generate_polar` SU2 enums
must follow Task 25's actual core routing, which is still pending. TUI adoption,
managed installs/platform acceptance, runtime qualification identity, the complete
scientific matrix and student acceptance remain open. The fine refinement solve
was directly confirmed alive during this work (PID 3037009, matching process
start identity); no replacement was launched and no final result is claimed.

## 2026-09-07 — Preserve tutorial diagnostics and investigate default convergence (#399/#400)

The tutorial parser now preserves the worst initial residual across correctors
and captures p, U, h/e, k, omega and nuTilda when those equations are present.
A bounded dense history includes the final solved iteration and excludes empty
postprocessing time markers. Convergence cannot use a residual snapshot from a
different iteration than the final force row. The shared adapter applies the
request's sampling limits and exposes residual columns rather than fabricating
a single final sample. Raw stdout/stderr are written asynchronously to exclusive
private case files and exposed as artifact metadata. The existing combined
16 MiB subprocess-output limit is unchanged; raw streams are not retained inline
in the returned result. Cancellation retains precedence over log-write failures,
and pre-existing log symlinks cannot overwrite their targets.

A fresh compiled MCP run outside the repository uses the unchanged default
NACA 0012 / alpha 5 / Re 1e6 / 2,000-iteration Foundation 13 tutorial. It exits
zero after 53.138 seconds and reproduces the earlier CL/CD/CM values exactly:
0.49789820422 / 0.01480280396 / -0.016480683936. The common result contains
2,001 force samples and all 2,000 residual samples; persisted MCP tails match
the raw files exactly. The retained stdout is 1,749,621 bytes and stderr is empty.
Final residuals include p 4.024894967e-5, U 4.053860381e-6,
h 1.879601827e-5, k 1.56302619e-4 and omega 1.37402826e-6.
Completed/unconverged, diagnostic-only and MCP `isError` remain the correct
response. The policy still assesses p/U and force stability; model-aware
assessment of all solved equations remains an explicit open part of #400.

The native run preceded the final force/residual iteration-alignment guard.
After that guard, a separate replay feeds these retained native output bytes
through the final public source parser/result/log path: exact coefficients,
2,000 residual samples, 2,001 force samples and raw log bytes all match. This
is replay evidence, not another native solve or an identical-binary claim.

Seven private diagnostic continuations investigate #399 without altering
production defaults or tolerances. The original 2,000-step checkpoint continues
to 5,000 with a predeclared 180-second deadline. Six 500-step trials from that
checkpoint compare unchanged controls with tighter absolute/relative pressure
or grouped U/k/omega/h linear solves, each with a predeclared 90-second deadline.
Every process exits zero inside its deadline. Pressure still fluctuates around
1e-5: only 11/100 final-window samples pass all modelled residual limits in the
5,000-step continuation; the short trials achieve 17, 17, 20, 20, 2 and 2 of 100.
A final residual below the limit therefore does not establish stable acceptance.
These trials do not justify increasing the advertised iteration default or
adopting their numerical changes.

The first continuation's original broad input-hash verdict remains failed:
only `2000/Ma` changed. A subsequent audit identifies it as derived output from
the existing MachNo function and verifies every primary field/control unchanged.
This interpretation does not erase the original failed hash check. Later trials
exclude that derived file in advance and pass all declared input hashes.

Validation: the broader affected selection passes **212 tests / 1,024 assertions
across nine files**. After the final alignment guard, all **53 affected tests /
387 assertions across three files** pass. Final typecheck, lint (642 files) and
Linux x64 build pass, including all 1,811 runtime assets. A separate numerical
audit checks every retained native history sample, stored MCP tails, repeat
coefficients, experimental iteration ranges and original input hashes. The
primary checkout's `.worktrees/release-evidence/tutorial-diagnostics-20260907/`
retains source, native case, experiment cases, plans, failure and final logs,
audit/replay scripts and binary identities with a verified checksum manifest.

No TUI source changed and no visual test ran. These changes improve diagnostic
evidence; #399's reliable default completion and #400's complete convergence
policy remain open. The owned fine SA refinement process is separate and was
confirmed live by PID/start identity at iteration 3,991 during this work. Its
final numerical verdict and all scientific qualification gates remain pending.

## 2026-09-07 — Assess all tutorial equations over a complete residual window (#400)

Tutorial convergence now requires p/U/h for its sensible-enthalpy contract,
k/omega for SST and kOmega, or nuTilda for Spalart–Allmaras. Laminar runs require
no turbulence equation. Each required initial residual must remain at or below
1e-5 for the final 100 consecutive iterations, ending at the final force row.
The existing p/U and force-span limits are preserved. The added SST/energy limits
match the installed Foundation 13 tutorial's residualControl entries; the SA
diagnostic uses the same declared turbulence-residual threshold. These are
diagnostic criteria, not qualification of the selectable tutorial models.
Solver stopping controls, iteration defaults and numerical settings are unchanged.

Short histories, gaps, stale endpoints and missing model equations remain
indeterminate unless another criterion has already failed. Invalid residuals
cannot disappear behind later finite correctors. Unknown models have no implicit
policy. Legacy shared requests naming only p/U still receive all mandatory model
checks, and cannot customize or weaken the fixed tutorial criteria.

The common result and persisted MCP summary expose optional residual-window
sample counts, endpoints, maxima and limits, including incomplete assessments.
A replay of the retained 2,000-step native tutorial through the public source
run/parser/result path produces identical coefficients and final residuals.
Independent raw-log calculation agrees exactly with both the persisted summary
and all convergence metadata read by the compiled MCP server. Final-window maxima
are p 5.719336737e-5, U 4.85563157e-6, h 2.341246859e-5,
k 1.943305262e-4 and omega 1.726789867e-6. The response correctly identifies
pressure, energy and turbulence failures. All three compiled resources are
readable; no new solver was launched for this reporting-only validation.

Validation: **578 tests pass / 2,893 assertions across 35 files**, covering the
shared CFD suite, tutorial lifecycle, model/window failures and MCP resources.
Typecheck, lint (643 files) and the Linux x64 build pass; all 1,811 runtime assets
validate. The first new resource test used the wrong helper return shape and was
corrected; a replay harness initially passed presentation-only fields to the
strict store and now removes those fields. Both original failure logs are retained.
Evidence is in the primary checkout's
`.worktrees/release-evidence/tutorial-convergence-20260907/`, including raw native
output, replay/readback, audits, scripts, source snapshots and binary identity.
The new pure tutorial assessment module enters the security inventory as pending:
761 paths, 737 pending, 18 fixed and 6 reviewed-clean. This is not audit completion.

The local implementation and verification of #400's history/model assessment are
complete. #399's default numerical completion/recovery and all qualification gates
remain open. No TUI source changed and no visual test ran.

After adding the new source path to Git and correcting its inventory sort order,
the current-state documentation/security selection passes **58 tests / 2,151
assertions** at implementation commit `606c40d7`. The earlier inventory failures
and corrected run are retained in the archive, now containing 59 verified files.

## 2026-09-07 — Fine refinement fails convergence; separate continuation planned (#351/#376)

The original fresh 620,809-cell fine solve is terminal: native exit zero after
5,763.119 seconds, inside its original 7,200-second deadline. The process handle
is closed and the original PID/start identity is absent. All immutable inputs
match their recorded hashes. Independent checks verify 4,500 ordered solver
iterations and 4,501 finite, ordered force and wall rows.

| Final measurement | Value | Declared assessment |
|---|---:|---|
| CL / CD / CM | 0.9223774882 / 0.0192050619 / 0.0207210247 | Diagnostic reference CL/CD checks fail |
| Initial residual p / U / SA | 9.9851e-6 / 1.7624e-6 / 8.1305e-5 | SA fails 1e-5 |
| Last-100 span CL / CD / CM | 0.0160624083 / 0.0004203172 / 0.0012357899 | All three force-span checks fail |
| Maximum y+ | 0.3497326882 | Passes the unchanged limit of 1 |

The exact force file fails each separate 80/120/180-grit CL/CD diagnostic against
the pinned reference data. These comparisons are diagnostic only; the unconverged
endpoint cannot establish mesh error, observed order or scientific accuracy.
No GCI/qualification acceptance is computed from this family.

Raw-log comparison verifies 4,468 negative-SA clipping events, including every
iteration of the final 100. The final clipped minimum is -3.71429351e-5; the worst
was -0.003432822358. Medium clipping ended at iteration 1,995. Fine CL changes
from 0.616224 at 3,500 to 0.824879 at 4,000 and 0.922377 at 4,500; the flow is
still evolving. This observation does not identify the cause of the delayed or
failed convergence, nor establish that more iterations will fix it.

After confirming the original process terminal, a separate private case copies
its exact 4,500 checkpoint and unchanged mesh/numerical settings. Only startTime
and endTime change, for a declared continuation from 4,500 to 9,000 and a new
7,200-second deadline. The plan preserves all acceptance limits and the original
fresh failure. Original and separately retained restart-field hashes match;
static controls/mesh are hashed. The unchanged purgeWrite=2 may remove the active
starting checkpoint, so the plan explicitly retains and audits its original and
private snapshot instead of treating expected pruning as immutable-input success.
Existing mesh validation is reused only for byte-identical mesh files.

The continuation is live with matching PID/start identity (PID 3471957), with
no final verdict. Its root is
`/tmp/aerotui-cfd-refinement-study-5bzjwkhw/fine-continue4500-to9000`.
It is an explicit diagnostic continuation, not a fresh repeat or replacement for
the failed 4,500-step evidence. No production preset, solver tolerance or support
entry changed. This study remains separate from the legacy SST tutorial issues.

The original fine case, full histories, audits, reference source, commands and
continuation plan/restart snapshot are retained in the primary checkout's
`.worktrees/release-evidence/cfd-refinement-fine-20260907/` with 94 verified file
hashes before this documentation patch. Numerical qualification remains open.


## 2026-09-07 — Automatic analysis stays out of CFD; Settings controls repaired (#401/#402)

Ordinary automatic analysis now selects only NeuralFoil, XFOIL, or Analytical at
any batch size. The previous routing policy allowed `autoEngine = "openfoam"`
for single points and small batches. Four failing regression tests reproduced
this at dispatch, cached-result readback, the command palette, and session
restoration. The shared registry now declares eligible automatic targets;
config/session restoration normalizes old or invalid targets to NeuralFoil,
the store and command palette reject new CFD auto targets, and the analysis
service cannot return an old CFD cache entry for an automatic request. Explicit
OpenFOAM selection is preserved. Fast-engine result caching remains enabled.

This completes only #401's automatic-selection safeguard. Adding SU2 to generic
engine routing, moving generic OpenFOAM compatibility calls onto the shared
orchestrator, qualification-aware CFD result caching, and generic MCP enum/result
migration are still pending. No SU2 generic engine is advertised yet. Architecture
and development documentation now describe the implemented compiled TUI/CLI/MCP
build correctly instead of calling the binary headless-only.

The real mounted Settings overlay exposed #402: its numeric editor nested a text
renderable inside text, raising a renderer error, and the scroll root's column
layout stacked its scrollbar beneath the viewport, hiding controls. The old test
harness mounted the closed overlay and therefore checked handlers without drawing
it. The harness now mirrors App's conditional mount. The editor uses an inline
span; the scroll content owns its column layout; compact dimensions, concise
engine rows, the Auto target above the list, and the restored Chat/Editor section
label keep the controls usable at 120x40 and 80x24.

Validation: **303 tests across 15 files** pass (3,253 assertions in the combined
scoped runs, followed by the strengthened numeric-edit check), including real
keyboard rendering at both sizes, zero-subprocess automatic point/polar routing,
legacy cache/config/session cases, CLI dispatch and the existing OpenFOAM lifecycle
selection. Typecheck, lint (643 files), and the Linux x64 compiled build pass;
all 1,811 runtime assets validate. Intermediate regression/render/type errors and
the corrected logs are retained. No numerical solver was restarted for these
routing/UI changes.

The user placed the capture window on workspace 1 and requested reopening it;
the current owned Kitty window remains there (PID 301149, class
`aerotui-focused-5na4qs0z`). The updated binary is
`/tmp/aerotui-auto-routing-reviewed`, SHA-256
`12240fe8705c957413ecac6c98ef1baa1e73b9a9fa08fc5467206ae3b52a2dfb`.
Focused before/after screenshots were inspected at 120x40 and 80x24, plus the
numeric editor at 80x24. Driving verifies all explicit engine choices, Auto cycling,
numeric edit/Escape behavior, rejection of `:set autoengine openfoam`, and applying
the Analytical auto target. Earlier capture attempts stopped when the workspace
changed; no unrelated-tab visual matrix ran. Evidence is retained in the primary
checkout's `.worktrees/release-evidence/auto-routing-settings-20260907/`.

The existing fine-mesh continuation retains its original process identity and
unchanged deadline/inputs; the last observation in this implementation pass was
iteration 5,326 with no terminal verdict. The original fresh fine solve remains a
failed convergence study. Zero CFD configurations are qualified; release-wide
numerical, installer/platform, security and student acceptance gates remain open.

## 2026-09-07 — Shared CFD coefficient routing and truthful consumers (#401, #345)

Explicit SU2 section analysis now enters the shared low-speed steady pipeline,
requires 0 < Mach ≤ 0.3 and a qualified runtime/conditions tuple, and never falls
back to another engine. Generic OpenFOAM point/polar requests now enter the
shared tutorial diagnostic route. Core types, engine registry, config, CLI and
the ordinary Analysis/Settings controls include SU2. Generic MCP SU2 schemas and
bounded multi-point response design remain Task 27 work; they are not claimed
complete by this change. The dedicated CFD tab still needs its planned migration.

CFD bypasses the rounded ordinary-result cache and rechecks current support.
All alpha/Re/Mach sweep conditions are validated before the first solve; each
point keeps a separate common result ID. Unknown transition positions and the
inapplicable polar Ncrit are NaN internally and null in JSON. Non-default trips,
Ncrit and inviscid CFD requests reject before probing. Completed unconverged
points remain diagnostic data, with separate process/convergence/support states.
Failure and unfinished-point accounting cannot become a completed polar.

CLI analyze/polar/Re/Mach/batch/comparison routes return failure status for
unconverged or incomplete CFD, retain diagnostic evidence, and cannot rank failed
coefficients as best L/D. Stall and CLI figure export reject incomplete CFD sweeps.
The core characteristics and TUI performance/comparison panels also reject failed
CFD evidence while leaving raw data available. Generic OpenFOAM MCP handlers
preserve metadata, resource access and error status in eager and lazy modes.
Cancellation reaches generic point, polar and TUI batch execution, waits for
cleanup, stops later work and suppresses stale publication after input changes.

The added engine row exposed #345's existing compact Analysis collision. At
short heights, the panel shows the current engine and Ctrl+S picker shortcut so
flow settings remain reachable. Its empty-state instructions no longer shrink
into adjacent rows. Fully turbulent CFD displays Ncrit as inapplicable. Scoped
before/after screenshots were inspected at 80x24 and 120x40 in workspace 1; the
six-choice Settings picker remains usable. Other tabs under #345 remain open.

Visual startup also revealed that App's airfoil-preview effect could launch a
remembered explicit CFD engine. It now waits for an explicit Analyze/Generate
request. A compiled PTY before/after regression with the same saved SU2/NACA 2412
session proves the old automatic attempt, the corrected idle startup, preserved
manual Analyze behavior, and clean exit. This behavior check required no further
visual matrix. The user closed the owned desktop window after its focused checks;
the final binary remains `/tmp/aerotui-shared-routing-final`.

Validation: **449 tests / 3,374 assertions across 30 files** passed for routing,
physics inputs, cache, lifecycle, CLI, MCP and settings. The additional rendered
Analysis checks passed **39 tests / 153 assertions across 3 files**, including
raw diagnostic data without performance claims. Documentation/security/compiled
CLI checks passed **63 tests / 2,213 assertions across 3 files**, with the compiled
binary supplied (no skipped binary check). Typecheck, lint (649 files) and Linux
x64 compilation pass; 1,811 runtime assets validate. Intermediate fixture launch,
documentation-parity and bounded-history assertion failures are retained with the
corrected runs. These scoped counts overlap and are not a new full-suite claim.

One native request through the compiled generic `analyze -e openfoam` route ran
2,000 tutorial iterations in **86.064 seconds**, returning CLI exit **1**:
CL **0.49789820422**, CD **0.01480280396**, CM **-0.016480683936**. These exactly match
the earlier native tutorial. It correctly reports completed/unconverged,
diagnostic-only, with pressure/energy/k failures over the final 100-iteration
window. Result ID `607eb13f4dc74cdf9a73d45ab4b85cb7` is readable through compiled
MCP in both modes: coefficient and verdict readback match exactly. The bounded
store retains the last **1,000** samples per history and records total counts of
**2,001 coefficient / 2,000 residual** samples; the retained native case/raw logs
provide the full run. No numerical defaults changed, and that solver was not
restarted for the subsequent UI-only repairs.

Evidence is retained in the primary checkout at
`.worktrees/release-evidence/shared-cfd-routing-20260907/`, including source,
patches, compiled binaries, native case/result/logs, protocol readback, focused
screenshots and the startup regression. The security inventory remains in progress:
**767 paths, 743 pending, 18 fixed, 6 reviewed-clean**. The new entries are pending,
not claimed audited. The separate fine continuation was still the same live
foamRun process (PID 3471957), last observed at iteration 7,381 / native clock
5,600 seconds, with its original deadline and inputs unchanged. Zero CFD setups
are qualified; installer/platform, numerical, full CFD TUI, security and student
acceptance gates remain open.

## 2026-09-07 — Generic SU2 MCP and bounded coefficient responses (#401 / Task 27)

The three generic coefficient schemas now derive all six choices from the core
engine registry. SU2 remains explicit, requires `0 < Mach <= 0.3` and actual
qualification, and never falls back. Ordinary Auto behavior is unchanged.
CFD polar/batch requests allow at most 64 total alpha/Re points; the default
41-point polar fits. Empty/invalid/custom or oversized requests reject before
execution. A batch now checks support for all Reynolds/alpha conditions before
its first solve, including a later unsupported condition.

All generic CFD formats enforce the existing 64 KiB payload bound. Multi-point
metadata retains every completed result ID, process/convergence/support states,
reason count and summary URI. Full reasons and provenance remain readable from
the individual bounded resources. Long failure messages are shortened with an
explicit `errorTruncated` marker. The partial-batch regression caught and fixed
another misleading-maxima path: even if some points converge, an incomplete CFD
sweep reports null performance maxima while retaining its completed evidence.

Validation: **237 tests / 4,468 assertions / 18 files** pass, covering all MCP
checks plus affected analysis/CLI and current documentation/security contracts.
This is a scoped count, not a full-suite claim. Actual SDK clients test both
routing modes, qualified-fixture SU2 success, unsupported/invalid conditions
before any execution, all 64 unique result IDs and readable full diagnostics,
verbose Unicode/control-character errors, partial failures, and cancellation
through cleanup. Initial test-fixture and expected red runs remain retained.
A final protocol check also passes all 20 tests / 164 assertions after correcting
the partial-batch completed-point count; the final documentation check passes
58 tests / 2,167 assertions. These counts overlap. Typecheck, lint (650 files),
and the Linux x64 build pass with 1,811 runtime assets.

The compiled executable advertises SU2 for all three tools in eager/lazy modes
and rejects invalid Mach, oversized sweeps and the actual unqualified SU2 setup.
It reads back the already-retained native OpenFOAM result
`607eb13f4dc74cdf9a73d45ab4b85cb7` without changing its coefficients, failed
convergence verdict or history counts. No new solver run or visual test was
needed; this change does not modify UI rendering. Evidence is archived at
`.worktrees/release-evidence/mcp-coefficient-routing-20260907/`.

Task 27's local implementation is complete. Dedicated CFD TUI migration remains
Task 28/29; zero CFD configurations are qualified. The separate fine continuation
retains its original inputs and deadline. The security inventory is still in
progress: 768 paths, 744 pending, 18 fixed and 6 reviewed-clean. Full numerical,
installer/platform, security and student acceptance gates remain open.

## 2026-09-07 — Fine continuation timeout and a fresh settling check (#351/#376)

The original continuation's fixed 7,200-second deadline expired; foamRun PID
3471957 was terminated and reaped (exit -15, timedOut true, 7,200.119 seconds).
It started iteration 8,782 and last completed 8,781, short of the planned 9,000.
The runner recorded its terminal result and input audit, then correctly refused
to generate the accepted completed-run summary. Its assertion is retained in
the log. The original fresh 4,500-step convergence failure is unchanged.

A separately labelled timeout-checkpoint diagnostic finds sustained settling:
CL 1.0744227575, CD 0.012516576197, CM 0.0061852787149. The last 100 force spans
are CL 0.0001857926, CD 0.000009111794 and CM 0.0000197037327, below the original
limits. Final pressure/U/SA residuals are 6.64e-8 / 1.21e-8 / 4.66e-8; their
100-iteration maxima also pass 1e-5. Maximum y+ is 0.3753994 (limit 1).
The last negative-SA clipping event was iteration 4,877. Compared with the fresh
medium result, CL differs by 0.0001623961 and CD by 0.000041911452. This is useful
checkpoint evidence, not a completed study, GCI acceptance or qualification.
All 16 immutable inputs and original/snapshot restart fields still match.

The terminal case, logs, plans, original fine and medium summaries and diagnostic
script/report are retained at
`.worktrees/release-evidence/fine-continuation-timeout-20260907/`:
65 regular files verified by SHA-256. The failed continuation was not resumed.

A new experiment starts from the original iteration-zero fields on the identical
fine mesh, with an explicitly planned 9,000-step endpoint. Its question is whether
a fresh solve reproduces the settled state and reaches normal completion.
Mesh, model, schemes, relaxation and acceptance limits are unchanged. The slower
observed continuation rate predicts about 15,137 seconds for 9,000 iterations;
the new fixed 18,000-second budget adds about 19% margin. This budget belongs to
the new experiment and does not alter either earlier run or its verdict.

The fresh run is `/tmp/aerotui-cfd-refinement-study-5bzjwkhw/fine-fresh9000`,
foamRun PID 3803659, unified exec handle 92220. Its plan, runner, solver identity,
input hashes and immutable initial case are archived before completion at
`.worktrees/release-evidence/fine-fresh9000-plan-20260907/`. Observe the exact
PID/start identity and `foamRun.result.json`; do not relaunch the command when an
observation times out. This solve is still running and has no accepted outcome.
Zero CFD configurations are qualified; fresh repeats, reference/grid assessment,
negative cases and the other release gates remain open.

## 2026-09-07 — Neutral CFD controls foundation and immutable geometry (#403/#404)

The new controls store captures geometry/settings before asynchronous setup
checks, records the actual shared-orchestrator request ID, owns cancellation
until cleanup finishes, and rejects stale progress/results after input or
installation changes. It retains common typed results and sequential comparison
IDs. Importing the store performs no solver work. #403 tracks connecting this
foundation to the dedicated tab; Tasks 28/29 are not complete.

Ownership tests exposed #404: freezing a geometry object still allowed mutation
of its typed-array buffers without changing its digest. Canonical coordinates
are now private with defensive copies. Canonicalization and Gmsh rendering read
each column once; generated geometry and digest bytes remain identical. Direct
element, fill, buffer and DataView mutations cannot alter the hashed snapshot.
This does not change mesh or solver numerics or the running native case.

The affected CFD/store/analysis/MCP selection passes **530 tests, 0 failures,
2,632 assertions across 30 files** in 11.95 seconds. Typecheck and lint pass.
The standalone Linux x64 build passes with 1,811 runtime assets; the security
inventory checks pass 22 tests / 1,812 assertions. This is scoped validation,
not full-suite or release acceptance. No rendered UI
changed in this checkpoint, so no additional visual run was performed.
The security inventory now contains 770 paths: 746 pending, 18 fixed and six
reviewed-clean. The two new source/test paths remain pending audit.

The fresh 9,000-step fine-grid solve remains active under its unchanged inputs
and deadline. Zero CFD configurations are qualified. Dedicated-tab integration,
full numerical, installer/platform, security and student gates remain open.

## 2026-09-07 — Preserve polar ownership in the neutral CFD migration (#403)

The shared orchestrator now supports sequential polar sweeps. It snapshots and
validates every angle before preparing a case, chooses one backend for the whole
sweep, and awaits each result-persistence callback before the next solve. A
solver failure stops the sequence without an implicit retry. Subsequent points
recheck the selected backend's capability report: changes to executable paths,
version, setup revision or support evidence stop before another case is prepared.
This uses the existing cached probes; it does not qualify new runtime identities
or close #390. The explicitly selected tutorial retains its unit-area contract.

The neutral controls store retains compact polar points with common result IDs,
convergence/support metadata and unavailable transition/Ncrit values. It keeps
only the current full result/history for viewing. Manual cancellation waits for
cleanup and preserves completed points; geometry/settings changes invalidate
ownership so late callbacks cannot republish old results. A fully completed but
unconverged polar remains diagnostic and fails acceptance.

Verification: **548 pass, 0 fail, 2,721 assertions across 30 affected files**
(25.43 seconds), including 18 new sweep/ownership cases. Typecheck and lint pass.
One new test initially used iterable spread on an ArrayLike declaration; it now
uses Array.from, and its owning test file passes again. The standalone Linux x64
build passes with 1,811 runtime assets. These are solver-free checks, not native
sweep or release acceptance. No rendered UI changed and no new screenshot run
was performed. The running fine-grid solve was not restarted or modified.

Tasks 28/29 remain open: connect the tab/viewer/global cancellation to the neutral
store, render truthful controls/results/comparison, preserve useful field views
and settings, and perform focused interaction/screenshot acceptance in workspace
1. Evidence is retained at
`.worktrees/release-evidence/cfd-neutral-sweep-20260907/`. The inventory remains
770 paths, 746 pending, 18 fixed and six reviewed-clean. Zero CFD configurations
are qualified; the other full-release gates remain open.


## 2026-09-07 — Dedicated CFD tab, native TUI evidence and compact actions (#403/#406)

The dedicated tab now uses the neutral controls store for backend/fidelity choices,
immutable inputs, point/polar/comparison, progress, cancellation and shutdown.
Controls render before asynchronous setup finishes, and closing setup refreshes
cached support. The tab no longer suspends its renderer to stream solver stdout.
OpenFOAM field views, glyphs/streamlines, external cases, alpha distribution and
Vault saves are retained. SU2 field artifacts can open in ParaView without an
OpenFOAM installation. Unsupported and unconverged results show their separate
verdicts, bounded history tails and provenance rather than a success claim.

Real compiled TUI interaction in workspace 1 completed two fresh NACA 2412
tutorial solves at alpha 5°, Re 1e6 and 2,000 iterations. Both returned exactly
CL 0.70205599299, CD 0.015915140396 and CM -0.072544300479, with identical geometry,
mesh and convergence evidence. Runtime was 44.109 and 49.856 seconds. Both are
completed/unconverged, diagnostic-only: pressure, energy and k residual windows
still fail. This does not close #399 or qualify a configuration. Separate Escape
cancellation removed the owned bash/foamRun children while leaving the TUI usable.
The saved Vault JSON retains the result ID, diagnostic/unconverged metadata and
unavailable transition/Ncrit values; GUI reload was not part of this checkpoint.

Focused screenshots exposed and fixed header/progress overlap, duplicated failure
text, a history tail wider than its measured panel, numeric fallback text under
field graphics, and compact action hints compressed into adjacent rows (#406).
Final result/field/flow screenshots were inspected at 120×40. The 80×24 action
regression failed before the fix and passed afterward; its corrected compiled
screenshot was inspected. No further native solve was needed for that layout fix.
A capture taken during field loading is labelled as intermediate evidence.

Validation before the final compact fix: 685 pass / 0 fail / 5,086 assertions in
39 affected files, plus 31 supporting UI tests. After the compact fix, 18 affected
layout/interaction tests pass / 119 assertions. Final typecheck, lint and standalone
Linux x64 build pass (1,811 runtime assets). The isolated compiled PTY passes
normal quit and explicit unsupported CFD/Ctrl-C paths with terminal modes restored.
Inventory/build-contract checks pass 26 tests, with one compiled-CLI integration
case skipped. These are scoped checks, not full-suite or release acceptance.
The security inventory is 777 paths: 753 pending, 18 fixed, six reviewed-clean.

Evidence is retained under `.worktrees/release-evidence/cfd-dedicated-tab-20260907/`:
source patch, binary hashes, logs, exact owned process records, native cases/results,
Vault data and screenshots with measured grids. #405 tracks the remaining loss of
a completed first backend when the next comparison backend fails or is cancelled.
Tasks 28/29 and full release gates remain open. The unchanged fresh fine-grid
9,000-step study was observed at iteration 4,029 with its exact solver identity
live and all 16 immutable input hashes matching; it has no accepted outcome yet.


## 2026-09-07 — Preserve partial TUI backend comparisons (#405)

The shared comparison orchestrator now awaits an optional per-run observer before
preparing the next backend. The TUI persists and publishes each completed run as
it arrives. A later failure or manual cancellation retains its result ID and
shows an incomplete comparison with the reason; missing results have no deltas.
Manual cancellation lets an already completed solve finish persistence. Geometry,
settings, installation changes and shutdown abort stale persistence and suppress
late publication. All-backend preflight, one immutable request and sequential
execution remain covered, including observer/storage failure and no implicit retry.

Validation: 127 tests pass, zero failures, 604 assertions across five affected
orchestrator/store/rendered/CLI/MCP files. Typecheck, lint and the production
standalone Linux x64 build pass. Focused 120×40 failure and 80×24 cancellation
screenshots were inspected in workspace 1 using the actual tab/store with clearly
labelled simulated backend dependencies. The owned fixture exited after Ctrl-C.
No native solve or unrelated visual screen was rerun for this change.

The first visual-fixture build omitted the production UPNG bootstrap import; the
fixture was corrected without changing production code. Its initial isolated PTY
quit check waited without draining output and timed out, then killed/reaped its
owned process. The actual GUI fixture quit exited normally. These harness records
are retained and do not substitute for the separate production PTY exit checks.
Evidence is retained at `.worktrees/release-evidence/cfd-partial-comparison-20260907/`.
#405 is implemented locally; CLI partial-failure output and the remaining
numerical, installer/platform, security and student release gates remain open.


## 2026-09-07 — Retain interrupted CLI comparison evidence (#407)

CLI comparisons now use the shared per-backend observer and persist results to
the common CFD store before the next backend starts. Successful responses include
result IDs. A later backend or persistence failure returns previously saved
results in an explicitly incomplete text/JSON response, with a bounded failure
reason and no missing-result deltas. SIGINT/SIGTERM retain completed evidence,
wait for an in-progress save and solver cleanup, and keep exit codes 130/143.
A failure before any result was saved retains the existing error-only behavior.
Single-point command output and numerical contracts are unchanged.

126 targeted CLI/orchestrator/resource/signal tests pass, zero failures, 536
assertions across four files. They include first-result persistence ordering,
second-backend failure, both signals during/after saving, first/second storage
failure and reading the actual shared store IDs. The first selection accidentally
omitted the terminal-abort file; the final four-file acceptance includes it.
Typecheck initially found a possibly undefined comparison access; the guarded
access is corrected, and final typecheck/lint pass. The standalone Linux x64 build
passes with 1,811 runtime assets. Five compiled CLI/build-contract tests pass,
including running the executable outside the checkout (51 assertions, no skips).
No TUI code changed in this checkpoint and no additional screenshot run occurred.

Evidence: `.worktrees/release-evidence/cfd-cli-partial-comparison-20260907/`.
The security inventory remains 777 paths (753 pending, 18 fixed, six clean).
At 13:17:53 UTC the fresh fine-grid study remained live at iteration 5,271 of
9,000, with exact foamRun PID/start identity and all 16 immutable inputs matching.
Its existing deadline is unchanged and there is still no terminal outcome.
Zero CFD configurations are qualified. Full numerical, installer/platform,
security and student acceptance gates remain open.


## 2026-09-07 — Truthful VSPScript completion and owned setup verification (#408)

The local native OpenVSP 3.46.0 script executable confirmed that the old fallback
could report failure as success. A valid generated-style `void main()` returned
144; an API-error script returned zero while reporting two API errors. OpenVSP's
ScriptMgr reads the script return value, so guessing from “created” was unsound.
The original raw scripts, exit codes and output are retained as baseline evidence.

Generated scripts now use `int main()` and explicitly return zero only after an
API-error check. The bridge requires a normal zero exit plus exactly one valid
completion record with zero errors. It accepts OpenVSP Print's surrounding spaces
and rejects duplicate/malformed result and wing metadata records. Names and all
model/export paths are escaped. Unsupported export formats and invalid numeric
geometry are rejected. Native testing also exposed the old wing parameter lookup:
section dimensions now use the wing's XSec_1 group with explicit span/root/tip
chord drivers, an omitted tip chord defaults to root chord, and geometry updates
before saving.

Standalone selection remains lazy. Construction spawns no command; rendering
reads a snapshot. Each refresh/run rechecks PATH or its explicit constructor path,
so a same-PATH installation, removal, changed PATH or replacement cannot preserve
lifetime-cached absence/success. Concurrent uncancelled lookups share work;
independently cancellable readers do not share a kill signal. A review regression
covers cancellation of one reader while another finishes. Execution uses bounded
argv process-group ownership, cancellation, output limits and asynchronous
exclusive private script writes/removal. Interrupted or changed runtime evidence
cannot establish operation.

CLI/MCP/TUI shared reports now have the standalone `vspscript` specialist adapter.
Detection does not execute the selected program. Explicit verification writes a
private wing, clears the model, reloads it and checks count/type, span and both
chords. It checks the fresh output file and removes its private directory; it does
not access the student session or reuse Python API evidence for this binary.

Validation, on Bun 1.3.14 / Linux x64:

- Final five-file integration selection: **96 pass, zero fail, 282 assertions**
  (`/tmp/aerotui-vspscript-final-tests.log`). Native cases explicitly selected
  `/home/sebishogun/.local/vspscript`; save/reload, quoted-path STL export, invalid
  API calls and script compilation failures were exercised. Separate retained
  native runs created a wing, fuselage and all three demos with explicit zero
  completion and no API errors. Fixtures cover missing/duplicate/malformed
  records, missing artifacts, replacement, cancellation, timeout and output limits.
- Shared report/collector/catalog, process-tree, CLI/MCP adoption and current
  documentation selection: 123 pass and one stale CFD-source assertion initially.
  That assertion still read the former monolithic tab. It now follows the current
  controls component; the final documentation file passes **36 tests / 362
  assertions**. The other six files passed **88 tests**. No UI implementation
  changed for this correction.
- Older Python lifetime fixtures expected a version banner instead of the current
  structured runtime-inspection protocol. The fixture now models that protocol;
  its actual private-file/timeout/airfoil cleanup assertions pass in the final
  96-test selection. Initial failure logs are retained.
- Final typecheck, repository lint and standalone Linux x64 build pass (1,811
  runtime assets). `/tmp/aerotui-vspscript-final doctor --feature vspscript --verify
  --json` was executed outside the repository with isolated app/temp data and the
  native installation added only to that child's PATH. It returned operational,
  exit zero, in 0.190 seconds, with no temporary files remaining. This is one
  feature's setup verification, not a full startup benchmark or release acceptance.

Evidence is archived under
`.worktrees/release-evidence/vspscript-verification-20260907/`, including initial
failures, native scripts/models, compiler/test logs, compiled doctor JSON and
native/compiled binary hashes. No new inventory paths were added; the security
ledger remains 777 entries (753 pending, 18 fixed, six reviewed-clean).

The visual-test guide now requires immediate owned-window closure on success and
failure, exit verification, and no reopening windows closed by the user
(`869b14e9`). No TUI window or screenshot was needed for this work. The existing
fine-fresh9000 CFD process remains the same owned process: PID 3803659 was live at
13:50:49 UTC at Time 6929, with all 16 inputs unchanged and no terminal result.
It was not restarted or altered.

#408 is implemented locally, pending integration acceptance. R1/R2 still require
desktop OpenVSP, fonts/libraries/providers, remaining prompts/installer consumers
and reviewed native install/activation routes. CFD qualification, supported native
platforms, security review, full student acceptance and publication gates remain
open; this does not claim full release readiness.


## 2026-09-07 — Verify actual OpenFOAM field export (#409)

Explicit `doctor --feature openfoam-fields --verify` now runs the owned one-step
model and exports its final surface and volume pressure/velocity fields. The
converter shares that case with solver/conversion/mesh checks in the report.
Model-only cached proof cannot satisfy a field check. Changed installation or
execution identity and interrupted work cannot establish readiness; cancelling
the last reader waits for cleanup. A completed model remains operational if only
its field export fails.

Setup and production share export arguments, final-snapshot checks and artifact
lookup. The bounded setup reader checks legacy ASCII structure, connectivity,
cell types, tuple/component counts and every numeric value before accepting p/U.
Missing, duplicate, symlinked, wrong-time and malformed files fail. Foundation's
`-useTimeName` output uses the solver time; OpenCFD v2312's selected-time output
index starts at zero. Its explicit TimeValue is checked during setup verification.
The OpenCFD naming/metadata behavior was inspected in the official tagged source;
its fixtures pass, but native OpenCFD acceptance remains outstanding. This data
check does not prove correct rendering or interactive viewer behavior.

Validation on Bun 1.3.14, Linux x64:

- Final 11-file selection: **298 pass, zero fail, 3,078 assertions**. This includes
  field parsing/discovery, model/field failure separation, cancellation/cleanup,
  shared cache use, backend compatibility, report/collector, CLI/MCP adoption and
  documentation/security inventory checks. Initial fixture and test-module
  failures were corrected; their logs remain in the evidence archive.
- Final typecheck, repository lint and standalone build pass (1,811 assets).
- Real Foundation 13 exported the private final snapshot successfully: surface
  172 points / 86 elements; volume 8,454 points / 6,895 elements; finite p/U.
  Native commands, outputs and the exported case are retained for inspection.
- The compiled executable ran outside the repository with isolated app/temp data,
  real HOME and the selected Foundation 13 activation. `doctor --feature
  openfoam-fields --verify --json` returned ready, completed and exit zero in
  **17.002 seconds**, using normal report deadlines. All five required components
  were operational. The private case was removed. OpenMPI left nine empty
  directories in the isolated TMPDIR; these were recorded and removed afterward.
  This explicit functional check is not a routine startup benchmark or scientific
  qualification. Binary SHA-256:
  `84f294eda90c0702cc53ae4cd4fd7aa09dd6edac972a8e9c9466074601ed86b5`.

Evidence: `.worktrees/release-evidence/openfoam-field-verification-20260907/`.
The two new source/test paths are pending security review: **779 inventory entries,
755 pending, 18 fixed, six reviewed-clean**. No UI implementation changed; no TUI
was opened and no screenshots were taken. The desktop/process check confirmed no
owned test window remained; the workspace-1 terminal titled Aerotui is Codex.

#409 is implemented locally, pending integration/native-platform acceptance.
OpenFOAM install/activation routes, full field-viewer acceptance and scientific
qualification remain separate release gates.


## 2026-09-07 — Fresh fine-grid solve completes at 9,000 (#351/#376)

The existing fine-fresh9000 process completed normally with native exit zero in
11,772.905 seconds, inside its predeclared 18,000-second deadline. It was neither
restarted nor extended. The solver PID is gone. The separate final audit verified
all 16 immutable input hashes, all 9,000 ordered logged iterations, 9,001 ordered
finite force rows, 9,001 ordered finite/nonnegative wall rows and the complete
9000 field snapshot. The original 4,500-step failure and timed-out continuation
remain unchanged diagnostic failures.

| Final measurement | Value |
|---|---:|
| CL / CD / CM | 1.0747707739 / 0.012499629505 / 0.0061483437895 |
| Initial residual p / U / SA | 5.169e-8 / 9.525e-9 / 3.687e-8 |
| Last-100 span CL / CD / CM | 0.00014675 / 0.000007136 / 0.000015578 |
| Maximum y+ | 0.37545904 |

All existing residual/force-window/wall limits pass. Negative-SA clipping was
observed 4,642 times, last at iteration 4,877; its worst minimum was -0.00343282.
No clipping message occurs in the final window. The raw history is retained.

The independent audit rechecked the pinned Ladson force-file SHA-256 and
interpolated each grit series separately. Absolute CL errors are
0.016163 / 0.007538 / 0.012129 and CD errors are
0.00058919 / 0.00083874 / 0.00100465. All fit the unchanged diagnostic limits
0.02 / 0.002. This does not establish a moment reference or formal uncertainty.

Medium-to-fine CL/CD/CM changes are +0.0005104125 / +0.00002496476 /
-0.00006050844. Lift and moment reverse direction across the three levels;
ordinary monotonic Richardson extrapolation is not established. The coarse
endpoint's documented continuation and different solve budgets also remain
explicit. Grid uncertainty, pressure/moment reference assessment, repeated fresh
runs and perturbation qualification are still open. Zero configurations are
qualified, and production presets/the support manifest remain unchanged.

The complete closed fine case, commands, raw outputs, plan, immutable-input
hashes, audit/reproduction script, pinned reference sources, medium/coarse
summaries and prior failure records are archived in
`.worktrees/release-evidence/cfd-refinement-fine9000-20260907/` with checksums.
No UI changed, no TUI window was opened and no visual test ran.


## 2026-09-07 — Persist verified OpenFOAM selection and handle case paths (#410/#411)

The CLI can now preview and apply an existing Foundation 13 installation using
`setup openfoam --bashrc ... [--executable ...] [--gmsh ...]`. Preview reads the
selected file identities without executing them or creating setup state. Applying
the reviewed digest verifies the actual activation and tools, meshes a private
airfoil, solves one step and validates the final surface/volume p/U export before
atomically recording the selection. Changes during review or verification make
the plan stale. Failed or cancelled verification preserves the previous selection.

Doctor, the production backend and legacy asynchronous detection share the
selection ahead of environment/autodiscovery, including its selected Gmsh. Missing
or changed selected files require repair instead of silently substituting another
installation. Successful selection changes invalidate installation and capability
caches; selection revision also participates in persistent cache identity across
independent processes. Historical setup receipts do not establish current
operational readiness or scientific qualification. Shared private-file helpers
retain the existing SU2 setup behavior.

A real compiled run with spaces in app/temp paths exposed OpenFOAM's native
`fileName::stripInvalid` abort in gmshToFoam (#411). Quoted argv alone does not fix
this. Shared owned probes and backend commands now use a private compatible case
alias, a safe physical working directory and explicit `-case`, removing the alias
after success, failure or cancellation. The failed native run is retained beside
the corrected acceptance evidence. Legacy tutorial execution and its separate
VTK-conversion shell path still need this handling; #411 remains open.

Validation on Bun 1.3.14, Linux x64:

- Final 13-file acceptance selection: **310 pass, zero fail, 3,474 assertions**.
  Covers setup/selection, stale and competing updates, cancellation, path aliases,
  cache invalidation, existing SU2 behavior, backend/report/CLI/MCP adoption and
  documentation/security inventory checks. Typecheck, repository lint and
  standalone build pass (1,811 assets).
- The final compiled executable ran outside the checkout with spaces in cwd,
  AEROTUI_HOME and TMPDIR, preserving real HOME. Read-only preview took **0.164 s**
  and created no data directory; verified activation took **13.690 s**.
- Separate-process routine field-feature detection took **4.671 s cold** and
  **0.164 s warm**. Both correctly returned detected, not operational. Explicit
  field verification took **11.582 s** with normal deadlines, returning ready and
  all five components operational. These are CLI timings, not total TUI startup.
- An incompatible Gmsh replacement failed verification in **2.367 s** and left
  the previous selection byte-for-byte intact. SIGTERM during a separate slow
  candidate check returned **143** in **2.362 s**, preserved the selection and
  left its exact child PID/start identity gone.
- No owned case, command alias or temporary file remained. OpenMPI left 17 empty
  directories in the isolated TMPDIR; these were recorded and removed afterward.
  Final binary SHA-256:
  `085ffd0bf43013d69e09b6e817b1047f9198151200cfa3d7370f3921311dd92d`.

Evidence: `.worktrees/release-evidence/openfoam-selection-20260907/`, including
initial acceptance, the native path failure, corrected positive/negative/cancel
checks, commands, output, receipts, source changes and checksums. Four new source
paths remain pending security review: **783 inventory entries, 759 pending,
18 fixed, six reviewed-clean**. No TUI implementation changed, no visual test ran
and no test window was opened. A desktop/process audit found no owned TUI app;
the workspace-1 terminal titled Aerotui is this Codex session.

#410's existing Linux x64/Foundation 13/Gmsh 4.15.2 CLI route is implemented
locally. The TUI installation-selection form, other native families/platforms and
download/container/source routes remain open. #356's shared report/selection
adoption advances without completing all installer consumers. No configuration
is scientifically qualified and no release was published.


## 2026-09-07 — Complete tutorial and VTK case-path handling (#411)

The shared compatible-path helper now also owns tutorial capability cases,
tutorial execution and legacy `foam` VTK conversion. OpenFOAM runs with a safe
physical working directory and explicit case alias, while shell file operations
and retained results continue to use the original case. The tutorial's relative
foamDictionary inputs are explicitly resolved through that alias. Template and
generated-geometry copies now escape apostrophes correctly. Failed activation
stops execution instead of continuing with unrelated tools from PATH.

The first real compiled check caught a third affected entry point: the preliminary
tutorial capability probe still used a direct `cd` and failed before the requested
solve. That terminal failure is retained. The probe now uses the shared helper;
its real-shell regression verifies compatible cwd/argv and case/alias cleanup.
No live solve was restarted: the failed CLI was confirmed exited before the
corrected binary was tested.

Validation on Bun 1.3.14, Linux x64/Foundation 13:

- Final 11-file selection: **209 pass, zero fail, 3,077 assertions**. Includes
  generated/bundled geometry, spaces/apostrophes/Unicode, guarded caller-owned
  directories, activation failure, actual child cancellation, VTK timeout,
  retention, shared owned-command/backend behavior and security inventory.
  Typecheck, repository lint and standalone build pass (1,811 assets).
- The corrected compiled CLI ran outside the checkout with quoted/Unicode cwd,
  AEROTUI_HOME and TMPDIR, real HOME and a copied private accepted installation
  selection. `OPENFOAM_BASHRC` deliberately pointed elsewhere. `cfd run "NACA
  0012" -a 0 -r 6000000 --iterations 100 --json` completed its native solve in
  **22.318 seconds total**, with no timeout. Its public status remains
  **unconverged**, exit **1**, with residual/window reasons retained. This short
  path-compatibility diagnostic is not an accuracy or convergence acceptance.
- The same compiled binary inspected/exported that retained case using `foam
  <case> --json --vtk-timeout 120` in **2.769 seconds**, exit **0**. Four VTK files
  were produced. A separate bounded data audit checked complete geometry,
  connectivity, tuple counts and finite p/U in the final 100 surface and volume:
  **340 points / 170 elements** and **32,960 points / 16,200 elements**.
- No command alias or recorded CLI process remains. The final case and fields
  are retained as evidence; temporary geometry is removed. Eight empty OpenMPI
  directories from final acceptance and six from the failed preliminary probe
  were recorded and removed from their isolated temporary roots. No TUI window
  was opened and no visual test ran.
- Final binary SHA-256:
  `e5dec11a56b35af9175d3d414e629225ea9de84f79b49df0c4a73b4948918bfa`.

Evidence: `.worktrees/release-evidence/openfoam-legacy-paths-20260907/`, including
the initial terminal failure, final case/fields, exact native commands and
drivers, tests, data audit, source snapshots and checksums. The additional test
path remains pending security review: **784 entries, 760 pending, 18 fixed,
six reviewed-clean**.

#411 is implemented locally for the tested existing Foundation 13 route; other
native families/platforms and integration acceptance remain open. #410's TUI
installation-selection form remains next. #399's tutorial convergence and the
owned-model scientific qualification gates are unchanged. No configuration is
qualified and nothing was pushed or released.


## 2026-09-07 — Select and verify OpenFOAM from the TUI (#410)

`:setup openfoam` and `:setup openfoam-fields` now use the same existing-install
selection service as the CLI. The setup session fills detected or saved paths,
including paths needing repair, and owns all asynchronous work through cancellation
and shutdown. Students can edit the activation script, optional foamRun build and
Gmsh, review every tool/hash and the owned model/final-field check, then explicitly
verify and save. Failure/cancellation returns to editing and preserves the previous
selection. After publication, detection refreshes the same selected feature;
historical operation success and scientific qualification remain separate.

Tab/Shift+Tab moves between the three fields. Editing the activation script clears
the previous installation's optional solver override, so selecting a new setup
does not accidentally retain the old build. The common SU2 flow remains covered.
The obsolete note claiming the CFD tab only runs OpenFOAM was removed. A compact
review regression exposed characters clipped beside the scrollbar; reserved
content space now keeps long paths/hashes fully readable with fixed actions.

Validation on Bun 1.3.14, Linux x64/Foundation 13/Gmsh 4.15.2:

- The ten-file acceptance selection passes **164 tests, zero failures, 2,727
  assertions**, covering setup session/overlay, Help/command behavior, existing
  OpenFOAM/SU2 setup and documentation/security inventory. After the final input
  refinement, the focused setup selection passes **23 tests, zero failures, 179
  assertions**. Typecheck, repository lint and final compiled build pass (1,811
  assets). No full-suite claim is made.
- One compiled desktop session drove the real feature setup in **workspace 1**:
  three fields at 80×24, complete review/scrolling at 80×24 and 120×40, explicit
  apply and progress, saved selection, incompatible Gmsh replacement, and actual
  slow-child cancellation. A blank solver field found Foundation 13's build.
  Apply through the following report/screenshot took **18.805 seconds**; this
  includes the explicit native operation and UI driving, not routine startup.
  The receipt contains finite final p/U: surface 172 points/86 elements, volume
  8,454 points/6,895 elements. Failed replacement and cancellation preserved the
  active record byte-for-byte; cancelled child PID **1148937** is gone.
- After the final activation-edit refinement, a separate short compiled 80×24
  interaction checked initial solver population, automatic clearing on activation
  edits, preservation of Gmsh and successful read-only preview. It ran no solver
  job and published no selection; the prior native setup workflow was not repeated.
- All **nine saved screenshots were inspected after their windows closed**. The
  compact captures are unobstructed. Three wider captures are partly covered by
  existing desktop vspscript crash notifications: coredump timestamps **14:45** and
  **14:52**, before the test's **16:47** start and the earlier #408 fix. No new
  vspscript crash was recorded. The diagnosis read metadata only; no core was
  extracted and no notification setting was changed. Full wider review contents
  are also retained as text and covered by rendered layout tests.
- Both desktop drivers close on success/failure, record exact process identities
  and verify **zero remaining test processes/windows**. The original workspace
  is restored. Private setup cases/command aliases are gone. Test TMPDIR cleanup
  records removed native-addon/theme cache files and directories before removal;
  the accepted selection, command receipts and captures are retained.

The full native setup session used binary SHA-256
`aad30211642fc3d4810facc2a3939f3fa43e0b9e6b3cd0c534d98ff4754b07fe`.
The final input behavior/build uses
`609e16dfc9e9b177271fe83ad108e7efca7a3aa0fad878f52fbd7c205d56f3ec`.
Evidence: `.worktrees/release-evidence/openfoam-tui-20260907/`, with both drivers,
source snapshots/patch, logs, setup receipts, measured grids, images, the old-crash
timeline and verified checksums. One new fixture is pending security review:
**785 entries, 761 pending, 18 fixed, six reviewed-clean**.

#410's existing Foundation 13 CLI and TUI selection flows are implemented locally;
integration, other native families/platforms and install routes remain open.
The desktop log exposed Kitty keyboard/mode-2027 negotiation warnings, now tracked
under **#412 / R8** for correction. Scientific qualification, other release gates
and publication remain unfinished; zero CFD configurations are qualified.

## 2026-09-07 — Terminal negotiation candidate and input regression (#412/#413)

The previous cleanup check confirmed no AeroTUI desktop test process/window was
running. No desktop window was opened in this work; no CFD solve or unrelated
visual matrix was repeated.

#412 is traced to the installed OpenTUI **0.5.9** native code: it enables
modifyOtherKeys before receiving the Kitty keyboard response, and sends mode
2027 on every capability callback based on the width algorithm rather than a
positive mode-support response. The current 0.5.10/0.5.11 terminal changes do not
correct those paths. A pinned native patch now lives in
`patches/opentui/0.5.9-terminal-negotiation.patch`, with upstream license,
provenance and reproducible commands in its README.

The candidate waits for the standard primary-DA keyboard-query fence, including
with graphics disabled, and chooses Kitty before the existing legacy fallback.
It tracks the initial mode-2027 report independently from Unicode widths, enables
only a reported mutable off state, and restores only the mode it changed across
quit/suspend. It adds no startup sleep, does not filter output/stderr, and leaves
native width algorithms unchanged. The exact source patch applies without fuzz
and matches the source used by the tests and native library build.

Validation and practical limits:

- Five regressions fail against the original native source; the candidate passes
  **8/8 selected native tests** (seven additions plus the upstream root test).
  The existing terminal selection passes **109/109**. Zig 0.16.0 builds the Linux
  x64 glibc-2.17 library in ReleaseFast mode.
- The reusable `scripts/ci/smoke-terminal-protocol.py` drives a real native
  renderer/input widget through a PTY. **Seven capability profiles pass**:
  Kitty, mutable Unicode off/on, permanent Unicode on/off, legacy fallback and
  no replies. The checks cover actual emitted modes, Unicode paste/precomposed
  editing, wide-character cursor movement, modifier keys, quit and termios.
  Every profile's owned process group is gone. The original library fails the
  same Kitty acceptance with four unsupported Unicode-mode enables.
- External cancellation after the input is confirmed ready returns **143** from
  both driver and native probe, restores termios and leaves its exact process
  group gone. Startup cancellation is also retained. The driver has bounded
  output/deadlines and cleanup on success, failure and cancellation.
- A separate full Linux x64 AeroTUI candidate embeds the patched library through
  a temporary build plugin, without modifying installed packages. The normal
  compiled PTY smoke passes startup, CFD tab navigation (no solve), Help and
  quit with terminal mode restored. One-run Airfoils/NACA-2412 milestones were
  **524/592 ms**; the sub-500-ms startup target is still unproven/unmet here.
- The keyboard test exposed **#413**, an existing separate input defect: typing
  `é界e\u0301`, then Backspace/Left/`X`/Ctrl+E/`!`, leaves `éX界!\u0301` instead of
  `éX界!`. It reproduces against both original/candidate libraries. The explicit
  `--typed-combining` reproduction is preserved and still fails; passing ordinary
  profiles use whole-grapheme bracketed paste or precomposed text. No claim is
  made that decomposed typing works.

The normal development and release build paths **do not yet apply this patch**.
#412 remains open for reproducible native dependency packaging, automatic launch/
build integration and remaining platform acceptance. #413 also remains open.
No release-readiness gate is closed by storing a candidate patch.

Candidate library SHA-256:
`dd3a6e6900e7311483acbc61794af02828094b443b4e6a9c882740c53afb8191`.
Patch SHA-256:
`c6ba9f4011790506ced6cfd51b36916bc9c45c987201aea469e10680bcde6a70`.
Evidence is archived under
`.worktrees/release-evidence/terminal-negotiation-20260907/`, including before/
after failures and passes, compiled candidate, source archive, driver/fixture,
input and cleanup records. The native patch and both new probe files are pending
security review: **788 entries, 764 pending, 18 fixed, six reviewed-clean**.
The security inventory now includes dependency patches outside `scripts/`.
Scientific qualification, the other full-release gates and publication remain
unfinished; zero CFD configurations are qualified.

## 2026-09-07 — Combining-input candidate and focused compiled UI acceptance (#413)

#413 is traced to the native edit buffer's chunk boundaries. A letter and a
separately typed combining mark could occupy different chunks, so display-column
insertion/deletion left a mark behind or changed mark order. A second pinned
OpenTUI 0.5.9 patch, `patches/opentui/0.5.9-combining-input.patch`, now detects
when the new bytes continue the preceding grapheme under the active width policy.
It rebuilds that grapheme with the new input and publishes the replacement rope
root after construction. Original UTF-8 bytes and persistent undo roots are
preserved; the whole line is not copied or Unicode-normalized.

Five regressions fail against the original editor. The corrected source passes
**8/8 focused tests**, **88/88 editor/history tests**, and **108/108 editor-view
tests**. Coverage includes separate accent events, multiple marks, loaded text
from another memory buffer, Backspace/Delete and cursor movement, undo/redo and
branched edits, multiline insertion, emoji continuation and the no-ZWJ policy.
Three hundred edits on a 128-KiB line retain **194,404 additional arena bytes**
in the observed run; the test enforces a 4-MiB bound against whole-line history
copies. The original and combined patches apply without fuzz to the pinned source
and match the files used to build the candidate library.

The combined #412/#413 ReleaseFast Linux x64 glibc-2.17 library passes **14 native
PTY typing/profile combinations**: seven capability profiles with the text sent
in one write, then seven with each codepoint sent separately. The corrected final
text is `éX界!`; all normal exits restore termios and leave their process groups
gone. The updated driver's `--typed-combining --split-input` path still reproduces
the defect against the unchanged installed library. These failures remain in the
evidence; they are not accepted passes.

Because the correction changes visible editing behavior, one actual compiled
candidate was driven in Kitty on **workspace 1**, at **80×24**. The OpenFOAM setup
activation field was cleared, the Unicode characters entered separately, and
Backspace/Left/Ctrl+E sent through Kitty's actual key-event encoder. The final
`/tmp/éX界!` field was captured once and visually inspected **after closure**.
The screenshot shows correct text/cursor placement with no orphan accent. The
real Kitty terminal log is empty: neither of #412's earlier protocol warnings
appears. No setup was applied, no solver ran and no other visual matrix was
repeated. The owned window and all **six recorded processes** were confirmed gone;
two temporary runtime cache files were recorded and removed afterward. The driver
records ownership immediately after terminal launch, including startup failure.

The combined native library SHA-256 is
`50923ffebb6c49499086da03be504f6bd22d090a22059588bcaaff647f4fa1b4`.
The input patch SHA-256 is
`930ea651ce2ca9920e51fdf6278126d6635781dd4b91e0dd8566cc3dff9eb51e`.
Evidence: `.worktrees/release-evidence/combining-input-20260907/`, including the
source/patch provenance, before/after logs, both PTY packet layouts, original
failure, compiled candidate, one screenshot/text/grid, empty Kitty log and owned
cleanup records. The new patch is pending security review: **789 entries, 765
pending, 18 fixed, six reviewed-clean**.

**Delivery remains incomplete.** Ordinary dependency installation, development
launches and builds still use the shipped library; both fixes currently live in
reviewable native patches and explicitly compiled candidates. The current library
is hardlinked across this worktree, main and Bun's cache, so packaging must detach
or override the artifact rather than overwrite it in place. Neither installed
library nor the main checkout was modified. The native preparation path must
verify matching JS/native/source/patch/compiler/target identities, prepare required
SDKs, handle both Linux libc variants, and gate the remaining native platforms.
#412/#413 stay open until those default paths and artifacts are accepted. The
other release gates and scientific qualification remain unfinished; zero CFD
configurations are qualified.


## 2026-09-07 — Deliver the native corrections through ordinary installs/builds (#412/#413/#414)

The two native behavior corrections now reach ordinary development and compiled
build paths. OpenTUI core/Solid are pinned to 0.5.9 in the manifest and lockfile.
The root `postinstall` builds/installs the host libraries; `native:prepare` repairs
an installation whose lifecycle scripts were disabled. `scripts/build.ts` prepares
each target independently, substitutes the verified library imports, checks that
every expected variant was bundled, and records/checks the embedded bytes in an
`<executable>.native.json` sidecar. The old registry-native fetcher delegates to
this path. Linux builds include both glibc and musl variants.

Preparation pins/verifies source, patch bytes, compiler archive and target,
retains verified patch snapshots during downloads, and verifies cache manifests,
adapters and library digests before reuse. Source/compiler archives have download
size limits, SHA-256 checks and deadlines. Commands own process groups and clean
up on cancellation. A held recipe lock causes an explicit retry error rather
than unsafe lock stealing; abrupt OS/process termination still needs inspected
stale-lock recovery. The cache identity includes the complete recorded inputs,
SDK tree identity where applicable and preparation-code digest. Installation uses
a new file plus atomic rename to detach Bun's shared hardlinks.

A packaging improvement was tracked as **#414** and implemented with a third,
small native build patch (`0.5.9-release-strip.patch`): packaged native modules omit
debug information. Before this change, debug paths made identical native inputs
produce different hashes and each Linux x64 library was 26,310,512 bytes. The final
library is **6,022,696 bytes**. All **five available native variants**—Linux x64 and
ARM64, each glibc/musl, plus Windows x64—match byte-for-byte between two independent
native builds in different temporary locations on this Linux host. This does not
prove full executable reproducibility or native execution on Windows/ARM64.

Acceptance on the final implementation:

- `bun install --frozen-lockfile` invokes the real hook successfully. A subsequent
  verified warm install takes **322 ms** in the observed run; launch itself does
  no native download/compilation/cache scan. The original main-worktree library
  still hashes to `50737d6e…98b7`; this worktree has its own inode and the corrected
  library `f23b3367…1066`. Main remains clean.
- The normal build produces Linux x64, Linux ARM64 and Windows x64 executables;
  their complete embedded native bytes and sidecar executable digests verify.
  Linux x64 is **129,005,696 bytes**, versus **169,408,640 bytes** for the preceding
  input-fix candidate. Each build verifies the unchanged **1,811** runtime assets.
- The final installed/stripped Linux x64 library passes **all seven** real native
  PTY capability/input profiles with separately delivered Unicode codepoints,
  correct editing, correct protocol ownership and restored termios. All seven
  owned process groups are gone.
- The final ordinary compiled TUI PTY smoke passes first-screen/tab/Help/quit and
  restores terminal mode. First Airfoils marker: **386.92 ms**; NACA 2412:
  **454.42 ms**. Earlier runs ranged up to 503.51 ms for the first marker, so this
  does not close the startup performance matrix. No desktop window or screenshot
  was needed for these packaging-only changes.
- Packaging/build/release contracts: **17 pass, 1 conditional skip** across three
  files (87 assertions); the real compiled CLI contract separately passes all
  **5 tests** (52 assertions). Coverage includes hardlink preservation, rejected
  symlinks, failed-copy preservation, patch snapshot verification, corrupt cache/
  download recovery, exact embedded bytes and owned descendant cancellation.
- Explicit script typechecking/lint, repository typechecking/lint, workflow
  actionlint, and documentation/security checks pass. The latter are **58 tests**,
  2,214 assertions. Earlier test-harness and typecheck failures are retained with
  their corrected final runs in the evidence directory; they are not claimed as
  passing runs.

CI/nightly containers now install archive prerequisites; CI/release add the
focused native protocol check. macOS preparation is verified to fail clearly
without an Apple SDK and cannot substitute an unpatched prebuilt library. The
current Linux release container still needs a provisioned SDK or a Mac build job.
No workflow was dispatched, no artifacts were published, and no issue was closed.

Evidence: `.worktrees/release-evidence/native-packaging-20260907/` (native/compiled
artifacts and manifests, pinned archives/patches, reproducibility comparison,
installation/build/test logs and PTY cleanup records). #412/#413/#414 remain open
for remaining platform execution/delivery, macOS and full artifact reproducibility.
R8/R10 are not complete. Scientific CFD qualification is unchanged (zero qualified
configurations); security review, student trials and the other release gates remain.
The security inventory now has **793 paths: 769 pending, 18 fixed, 6 reviewed-clean**.


## 2026-09-07 — Frozen rebuilds reproduce release executables; cleanup CI fixture repaired (#414/#415)

The three currently buildable unsigned executables reproduce **byte-for-byte**
from source commit `48d85bd8801c50ef82a2000cc4e6b50f00c65861` after two independent
`git archive` exports and fresh `bun install --frozen-lockfile` runs. One source
path contains spaces and Unicode. Each install has a separate native preparation
cache and rebuilds the corrected/stripped native libraries. HOME and Bun's normal
verified package cache are preserved. Both installs resolve 238 packages. All
builds check the unchanged 1,811 runtime assets.

Each target has the same hash in both fresh builds and in the existing candidate:

| Target | Bytes | SHA-256 |
| --- | ---: | --- |
| Linux x64 | 129,005,696 | `3cafcdf5b6d7b24d419f0bf92697edfdd811c7c7c88069160d2d2be702372c4b` |
| Linux ARM64 | 127,379,600 | `5c8d1b43d9214067c80f69d6e4c1b581a63164a892c9f30ed8eca8384ffc3929` |
| Windows x64 | 126,924,288 | `4cb4acf9a1b45909a382afdf48f064c10c4ccaa6b436f82ae9693db240f8d959` |

`scripts/ci/check-build-reproducibility.py` maintains this check. It records the
Git/source archive, pinned Bun executable/version, lockfile and build outcomes;
checks actual ELF/PE/Mach-O architecture and exact embedded native bytes; compares
both rebuilds; and can bind the actual upload candidates to those results.
The release workflow now requires **all five** targets and that candidate binding
before publication. CI runs the verifier's regression tests. The complete rebuild
experiment took **527.394 seconds** of recorded command time, removed its temporary
source/install directories and left all **11 owned command groups** gone.

The normal-build experiment used a retained initial driver snapshot. Subsequent
refinements make cleanup failure invalidate a passing report and expose the
candidate-binding CLI options. Those refinements are checked by regression tests
and the current verifier against the real candidate files. A deliberate candidate
alteration with a matching updated sidecar digest is rejected as non-reproducible;
the original candidate copy is restored afterward. The production binary and main
checkout are untouched by that negative check. The current driver was also
cancelled during a live native Zig compilation: exit **143**, report `cancelled`,
working directories removed, and all **eight** recorded process identities gone.

A required existing CI check exposed a separate defect, tracked as **#415**:
`test-smoke-cleanup.py` timed out because its fake TUI emitted the old CFD screen
marker, and normal quit failed to restore the original terminal attributes. The
fixture now emits `Backend: Auto` after navigation and restores its saved termios
on normal quit. Its deliberately persistent, SIGTERM-ignoring descendant remains
part of the regression. All **four** paths pass with the intended exits:
normal **0**, startup failure **1**, external termination **143**, and termination
during cleanup **143**. Every owned descendant is absent afterward. Production UI
code did not change, so no desktop visual test or screenshot was performed.

Validation: **8 Python verifier regressions** pass (integrity, architecture,
missing/duplicate native variants, exact embedded bytes, symlinks, timeout cleanup,
cleanup-failure status and changed upload candidates); release/build contracts
have **9 pass, 1 conditional skip**, 60 assertions. Python compilation, repository
typecheck/lint and workflow actionlint pass. Documentation/security checks are
recorded in the evidence archive. The security inventory has **795 paths:
771 pending, 18 fixed, 6 reviewed-clean**; no security gate is closed.

GitHub's registered runner inventory currently contains only the online Linux x64
`aerotui-omarchy` runner. macOS SDK provisioning, native Windows/ARM64/macOS execution,
signing/notarization, deterministic archives, SBOM/provenance and the other R8/R10
gates remain open. #414 remains open for that remaining scope; #415 is fixed
locally pending integration/CI delivery. No workflow was dispatched or artifact
published. Scientific CFD qualification and student acceptance are unchanged.

Evidence: `.worktrees/release-evidence/executable-reproducibility-20260907/`.

## 2026-09-07 — Assess saved CFD pressure and moment; start geometry control (#351/#394/#416)

The completed coarse/medium/fine cases now have a scoped
[surface and moment assessment](../architecture/cfd-surface-assessment.md).
Six native commands post-processed private snapshot copies; no solver rerun was
needed. Independent wall integration matches pressure/viscous forces and moments
within the predeclared 0.001 N/Nm limits. Native CL/CD/CM reproduce the original
solves within 1e-7. Original files remain unchanged; all six owned groups were
verified absent before inspecting the generated scientific plot.

At the same 22 covered Gregory alpha-10 stations, Cp RMSE is
0.139752 / 0.124712 / 0.124211 for coarse/medium/fine. Leading/trailing endpoints
are explicitly excluded rather than extrapolated. Ten analytic and negative
controls validate the calculation. The digitized upper-only experiment is
Re 2.88 million; unknown uncertainty and the different Reynolds number remain
explicit. The separate CFL3D comparison supplies no experimental acceptance.

The inspected unsmoothed pressure and shear curves retain leading-edge ripples
across the three meshes. New issue #416 tracks geometry representation and
surface convergence. The shared 257-point polygonal contour is a hypothesis for
the residual ripples, not a proven sole cause. Mesh refinement and force
convergence alone do not close this issue.

The original Ladson report, NASA TM 4074, was retrieved with SHA-256
`8e466706cbdf54b3c778ea2b089c4f52d87686bf7f6b1bd10d224b42c2d06902`.
Rendered tables IX/XI/XIII (printed pages 19/21/23) now supply a manually checked
quarter-chord pressure-moment comparison. At alpha 10, linear interpolations are
0.00506154 / 0.00478614 / 0.00480191. The fine pressure CM is 0.00587016; its
separate viscous CM is 0.00027819. The report defines CM by pressure integration,
so comparing against the total CFD moment would mix definitions. Its alpha-zero
repeatability statement is not an alpha-10 uncertainty bound. Re 5.95-million
series, the table IX 80-W label ambiguity and the PDF/TMR CL transcription
difference are retained. Independent scientific review remains required.

A predeclared #416 control increases formula sampling from 257 to 1,025 points
per side while keeping the medium target mesh-size law, wall spacing, layer
growth, fan density, physical domain and all generated solver inputs fixed.
The native mesh has 359,493 cells, maximum skewness 0.552347 and maximum
non-orthogonality 64.473886 degrees; unchanged quality gates pass. All generated
physical/model/solver files compare byte-identically with the baseline. Actual
wall/volume cell counts can change with the new geometry discretization, which
must be accounted for in interpretation.

Its fresh 4,500-iteration solve is running with an explicit 10,800-second deadline
in `/tmp/aerotui-cfd-geometry-416-lcmaqzpn/geometry1025-medium`. The owned solver is
PID 2007967, with its recorded `/proc` start identity in `running.json`; the tool
session is 38597. Poll this same live run, retaining either its completion or its
failure. It is not another fine9000 run. Existing residual, force-window and y+
limits remain fixed; there is no support promotion or new uncertainty claim.

Evidence is retained in
`.worktrees/release-evidence/cfd-surface-assessment-20260907/`; the separate
geometry-control preparation is retained alongside it as
`cfd-geometry416-plan-20260907/`. The archives verify 138 and 51 file checksums
respectively. Documentation/security checks pass (58 tests, 2,214 assertions);
`git diff --check` passes. No TUI changed or opened. Full CFD qualification,
other native platforms and student acceptance remain incomplete.

## 2026-09-07 — Fix native worker cleanup and repair CFD cancellation coverage (#417/#418)

The full isolated suite ran against unchanged commit `5206db09`, preserving HOME
and using private app/temp directories. It reached the explicit 900-second
outer deadline after 3,623 passing tests and five failures. The failures were
obsolete source assertions requiring an OpenFOAM-only condition after the CLI
had adopted the shared CFD guard. This is an incomplete suite result, not a
full pass. Its group and all processes with its private environment markers
were verified gone; logs and the terminal timeout record are retained.

#418 replaces those five assertions with actual CLI dispatch coverage of
compare, stall, batch analyze, batch polar, snapshots save and figures. Both
OpenFOAM and SU2 are interrupted with both SIGINT and SIGTERM: 24 cases. The
controlled backend records its identity and sees abort; exactly one item starts,
exit codes are 130/143, the interruption report appears once, and cancelled
figures/results are not published. OpenFOAM selection comes from the environment
and explicit SU2 selection overrides it. Existing listener/loop/save checks
remain. The first external probe used invalid nonzero Mach for the OpenFOAM
tutorial and correctly failed before execution; the corrected fixture uses each
route's valid Mach setting. Those diagnostic failures are retained.

A separate native helper review reproduced #417: successful and failed parent
commands left a SIGTERM-ignoring worker alive. The original timeout/cancel
branches also returned before process-group cleanup settled. All four regression
cases fail before the fix. The corrected helper terminates and drains its owned
POSIX group on every parent exit, bounded to two seconds, before returning to
staging/lock cleanup. It preserves the command result and reports cleanup failure
if settlement fails. Five lifecycle tests cover those four cases, an unrelated
process, spawn failure and pre-aborted invocation. Each probe cleans its own
resources even when a regression assertion fails.

The combined focused selection passes 73 tests / 418 assertions. Final lifecycle
and documentation/security checks pass; the documentation selection has 58 tests
and 2,214 assertions. Typecheck and repository/explicit native-script lint pass.
The new test paths are added to the security inventory (797 paths, 773 pending,
18 fixed, six reviewed clean). The native helper remains pending for its other
security boundaries; POSIX cleanup does not establish native Windows acceptance.

An actual ordinary Linux build rebuilt both native libc variants using the new
helper and checked all 1,811 runtime assets. There are no remaining build staging
directories or recipe locks. The complete executable SHA-256 is unchanged:
`3cafcdf5b6d7b24d419f0bf92697edfdd811c7c7c88069160d2d2be702372c4b`.
Native glibc/musl hashes remain `f23b3367cc029fc3e498bc8f6bf370bba1de6ca72e34fad90a4dbfffecdc1066`
and `558f1f24b3583f40aec694813ddf3dde334fde87033f2015641d2c0e76336f91`.
The primary checkout's original library is unchanged. Native behavior/output
bytes did not change, so no additional TUI screenshot or terminal-render test
was needed. No desktop window opened.

Evidence: `.worktrees/release-evidence/native-command-lifecycle-20260907/`.
A complete corrected full-suite run with a larger explicit budget remains
required. The original #416 geometry-control solver is still running under its
recorded identity, without any restart or changes to its case.

## 2026-09-07 — Retain completed denser-geometry failure and inspect saved fields (#416)

The original #416 solver (PID 2007967, recorded start identity; session 38597)
completed all 4,500 fresh iterations in 2,611.71 seconds, exit zero, within the
fixed 10,800-second deadline. All 16 inputs remain unchanged and all 4,501 force
and wall rows are finite and ordered. Its process group and private-environment
descendants are gone. The run was neither restarted nor extended.

The control's 359,493 cells and 3,296 wall faces compare with 317,311 / 2,532 for
the original medium mesh. Direct Gmsh wall reconstruction confirms smaller
formula-representation error: maximum midpoint normal projection error falls
from 9.43128e-6 to 6.89792e-7 chord, and arc-length-weighted leading-edge
midpoint tangent-angle RMS falls from 0.668173° to 0.021594°. These are sampled
geometric metrics, not continuous distance bounds. The target size law and
physical/model/solver files are unchanged, but the actual mesh changes too.

The endpoint passes residual and y+ checks but fails all three last-100 force
spans: CL 0.00454297 > 0.001; CD 0.000350357 > 0.0001; CM 0.00149543 > 0.001.
Its CL/CD/CM are 1.05506546 / 0.01310706 / 0.00899635. The inspected history
shows remaining drift and growing small oscillations. This is retained as a
failed convergence result, with no changes to acceptance limits.

Two native post-process commands on a private saved-field copy pass independent
pressure/shear force/moment reconstruction and reproduce those coefficients.
Their groups exited before plot inspection. The unsmoothed Cp snapshot has no
local extrema in x/c 0.003–0.02, versus 26 for the prior medium and fine cases.
Yet covered-station Gregory RMSE worsens to 0.143240 (chord-weighted 0.0507744).
The same 22 of 24 stations are covered without extrapolation. Unconverged flow,
changed actual mesh and reference Reynolds-number/uncertainty limits prevent an
accuracy or geometry-fix verdict. No qualification support was promoted.

Evidence: `.worktrees/release-evidence/cfd-geometry416-result-20260907/`, with
the completed case, input invariants, full histories, geometry/post-processing
audits, sources, scripts and inspected PNG/SVG plots. The
[surface assessment](../architecture/cfd-surface-assessment.md) records methods
and remaining work. No TUI changed or opened. The next CFD study must isolate
the convergence problem under recorded solver controls on the fixed mesh before
a fresh converged geometry/refinement comparison can establish improvement.

The result archive verifies 148 file checksums. Documentation/security checks
pass (58 tests, 2,214 assertions); `git diff --check` passes. The source worktree
stayed frozen through the separate full-suite run at `cb8239e7`; its completed
result and single cache-test failure are handled separately below.

## 2026-09-07 — Complete isolated suite and separate cache timing from child startup (#419)

The corrected full suite ran to completion at clean, unchanged `cb8239e7`:
4,003 passes, 105 skips, one failure, 255,650 assertions across 301 files.
The driver recorded exit 1 after 1,016.21 seconds, below its 1,800-second
deadline; both initial/final source commits match and final source status is
clean. Its owned group and all processes with private environment markers are
gone. This is complete failed-suite evidence, not a full pass; optional skipped
integrations still require separate native acceptance.

The sole failure is `host discovery lets cold activation fill its cache beyond
five seconds`. The spawned reader exited 143 under the test's three-second
guard. The same unmodified test passes alone in 6.28 seconds, including two
2.7-second cold activations. The failure does not establish a production cache
defect, and the exact cause of the full run's child delay is not proven.

#419 separates the deadlines the test had conflated. The child now requests a
1.5-second dependency-report deadline after imports, shorter than even one
fixture activation. Its overall process lifetime is bounded to ten seconds by
the shared process-tree runner. Assertions require completed/detected evidence,
exactly the original two activations, and no solver execution. A cache miss
cannot pass merely because the outer process receives more time.

An external controlled 3.1-second delay before the report reproduces the old
guard failure (exit 143) and passes with the repaired test. A separate negative
control removes the disk cache after the cold report; the repaired child then
returns `timed-out`, correctly failing its completed-report assertion. These
controls demonstrate test deadline scope, not the cause of the original delay.
All controlled process groups exited and their diagnostic failures are retained.

The maintained detection file passes all 24 tests / 80 assertions. Typecheck,
repository lint (669 files), documentation/security checks (58 tests / 2,214
assertions) and `git diff --check` pass. This change affects only test code and
release documentation; no runtime build, native behavior or TUI changes, so no
desktop window or screenshot was needed. Evidence is retained under
`.worktrees/release-evidence/cache-reader-deadline-20260907/`. A new complete
suite on the repaired clean source remains required before claiming a full pass.

## 2026-09-07 — Full suite passes; required native CFD tests now fail missing prerequisites (#419/#420/#421)

The full isolated suite completed at clean, unchanged `c6f5c83d`: **4,004 pass,
105 skip, zero fail**, 255,654 assertions across 301 files. The driver recorded
exit zero after 945.25 seconds within the 1,800-second deadline, with matching
initial/final source commits and clean final status. The group and every process
with its private environment markers are gone. This verifies #419's complete
suite acceptance. The optional skips are not live integration passes.

Review of those live gates reproduced #420: explicitly enabled Gmsh and SU2
tests still exited zero with no passing tests when required executables were
missing, wrong-version or failed their version probes. Eight bounded child
runs confirmed all six enabled failures were silently skipped, while the two
disabled controls correctly skipped. The repair throws an actionable prerequisite
error when enabled; opt-out behavior remains unchanged. Eleven actual test-runner
subprocess regressions cover both tools, SU2's Gmsh prerequisite, absent tools,
version mismatches, failed probes and opt-out. Nine fail before the repair and
all eleven pass afterward. No fake executable reaches meshing or solving.

A real positive run using corrected SU2 8.5.0 and Gmsh 4.15.2 passed both SU2
smoke cases, including all 200 iterations and required surface/y+ output when
surface export is disabled. It exposed #421 in the old Gmsh assertion: the
current boundary-layer mesh is mixed, not prism-only. The repaired native test
counts **2,588 hexahedra + 6,815 prisms = 9,403 volume cells**, verifies one
0.1-chord spanwise layer, positive volume and all four markers, then regenerates
the mesh and requires the same digest:
`b6388dc2c953e634270651b7d7ebce12c5792fd5f2c5c4a3f0052b7d078f2ad4`.
Both generation calls share a 30-second abort budget inside the longer test
deadline. Explicit evidence retention preserves the two meshes after owned
commands finish; routine runs remove them.

Final maintained prerequisite/Gmsh checks pass **12 tests / 81 assertions**;
the two SU2 cases are deliberately disabled in that selection because their
unchanged positive candidate already passed the separate real run. Normalizing
only relative import paths binds that candidate to the final SU2 test source.
Typecheck, lint (670 files), documentation/security checks (58 tests / 2,214
assertions) and diff checks pass. The new regression file is pending in the
security inventory: 798 paths, 774 pending, 18 fixed and six reviewed clean.
This does not complete the security audit or certify either CFD backend.

Evidence: `.worktrees/release-evidence/full-suite-419-20260907/` and
`cfd-live-prerequisites-20260907/`. The complete suite binds the stated earlier
commit; the later test-only changes have the focused and real checks above.
No application/runtime source, native build or UI changed, so no desktop
window, screenshot or repeat visual test was needed. All completed native and
test process groups and private-environment descendants are gone.

## 2026-09-07 — Isolate equation-relaxation sensitivity on the fixed geometry-control mesh (#416)

The predeclared pair used independent copies of the same failed iteration-4,500
checkpoint. Both continued exactly 1,500 iterations to 6,000, with native
2,700-second deadlines and monitored 64 MiB log limits. The only difference
between cases is `fvSolution`: U/nuTilda equation relaxation 0.7 versus 0.5;
pressure relaxation remains 0.3. Mesh, initial fields, model, schemes and linear
tolerances are identical. Common output controls retain the initial checkpoint
and final fields. All 23 inputs per case were checked unchanged after execution.
The original case remains untouched and no remeshing occurred.

Both native commands finished with exit zero, in 831.60 / 687.18 seconds. They
ran concurrently; these are durations, not a controlled speed comparison. Each
has 1,501 finite ordered force/y+ rows and all six requested final fields. No SA
clipping occurs. Recorded solver groups (2348360 / 2348359, their start identities
retained) and all private-environment descendants are gone; the unsmoothed
history plot was inspected afterward. No desktop window opened.

The 0.7 control still fails: final-100 maximum pressure residual 2.26000e-5 and
CL/CD/CM spans 0.0185295 / 0.00217257 / 0.0104376. The 0.5 variant passes the
unchanged final-100 limits: maximum p/U/nuTilda residuals 1.50741e-7 / 3.23484e-8 /
8.84863e-8; force spans 0.000416076 / 0.0000221647 / 0.0000412015; max y+ 0.533216.
Its endpoint CL/CD/CM are 1.06693773 / 0.01266679 / 0.00714961.

The 0.5 history still drifts over a longer interval: its final-1,000 spans are
0.00565847 / 0.000320039 / 0.000562683. These are additional diagnostic
measurements, not a retroactive threshold change. The short-window pass does
not prove small iterative error, experimental accuracy or fresh-run repeatability.
It identifies candidate controls for a fresh uniform-initialization solve with a
predeclared longer stability window. Both equation factors changed together;
their individual effects are not isolated.

Evidence: `.worktrees/release-evidence/cfd-relax416-plan-20260907/` (65 verified
preparation files) and `cfd-relax416-result-20260907/` (completed cases, fields,
histories, input checks, assessment, source and reproduction scripts). The
[surface assessment](../architecture/cfd-surface-assessment.md) records methods
and limits. No production solver template, support entry or qualification result
was promoted. All wider scientific and release requirements remain open.

## 2026-09-07 — Student exercise chooser and corrected CFD lesson (#422/#423)

The first-run chooser now offers basic section analysis, CFD, aircraft/structures
and optional AI assistance. Every path has an offline preview and lesson;
optional setup selects one relevant backend, operation or provider through the
existing Setup flow. The basic workspace explicitly selects NACA 2412,
Reynolds number 1,000,000, Mach 0 and the built-in analytical engine, with a
-5 to 10 degree polar. No optional installation is needed for that example.

Dismissal persists in the existing session file. Legacy sessions retain their
saved tab and engine; an unfinished first-run chooser remains pending.
`:start` / `:exercises` reopens it. The shared overlay registry owns its keys and
clears graphics beneath it; Setup has higher priority. Escape navigates back
without exiting an underlying tutorial. Automatic preview waits for dismissal
and closed overlays; agent-help prefetch waits for Chat.

The linked CFD lesson previously described an OpenFOAM-only GPU workflow,
claimed ParaView parity and gave interchangeable OpenFOAM installation advice.
Its in-app content and generated Markdown now match the two-backend controls,
feature setup, default CPU rendering, OpenFOAM in-terminal field scope and SU2
artifact access. Completion, convergence, support, units and uncertainty are
separate concepts. These documentation changes do not qualify any CFD method.

Scoped verification:

- Chooser/session/store/tutorial/Setup selection: **91 pass, 899 assertions**.
  Additional pointer, command, Help and interrupt coverage: **63 pass,
  612 assertions**. These selections overlap; they are not 154 distinct tests.
- Learn and documentation/security checks: **135 pass, 3,446 assertions**.
  The initial Learn check caught UK spelling in a citation; corrected and rerun.
- Typecheck and lint pass. The Linux native build uses both verified native
  library variants and the 1,811-entry runtime asset catalog.
- The maintained compiled PTY smoke explicitly handles the fresh chooser and
  checks persisted analytical exploration. Its four owned-child cleanup modes
  pass after updating the fixture to the new first-run contract. The initial
  stale fixture timeout is retained in the evidence.
- A separate native restart restores an exact copy of the desktop-saved session,
  reopens Analysis without the chooser, then proves `:start` can reopen it.
- Six real Kitty screenshots cover the changed chooser, preview and backend
  selection at 80×24, the corrected offline lesson at 120×40, basic instructions
  at 80×24 and the resulting **16-point analytical polar** at 120×40.
  All four chooser options, wrapped descriptions and fixed actions are readable.
  The first capture script stopped on a title wrapped over two lines; cleanup
  closed that window. Only the three remaining states were then captured.
  Both windows were closed and all eight recorded process identities were gone
  **before** screenshot inspection. Terminal logs are empty.

Two 120×40 captures contain existing vspscript crash notifications over part of
the upper right. `coredumpctl` lists only the earlier 14:45:11 and 14:52:14 BST
crashes; the captures started at 21:52 and 21:54 BST. No new crash is attributed
to this check. The changed lesson body and central polar table are readable;
these captures do not accept obscured controls or the full Learn/Analysis layout.
No unrelated notification was dismissed and no further visual matrix was run.

Evidence is retained at
`.worktrees/release-evidence/student-exercises-422-20260907/`, including both
capture outcomes, cleanup identities, scoped checks, corrected documentation,
source patch and the Linux binary. Binary SHA-256:
`9c9c195fd2b0745b83cf93ec35e9994fac7ea64b8c3c5a8c221862c56ccfd60e`.
The security inventory is **801 paths: 777 pending, 18 fixed, 6 reviewed-clean**.
These local changes leave managed installation/repair, classroom acceptance,
all-tab rendering, native platform acceptance and scientific qualification open.

## 2026-09-07 — Complete student-build suite and limit visual evidence metadata (#422/#424)

The complete isolated suite on clean `ddd9ee879dc9fdd1027a2b5fa0688d4118b80a49`
finished: **4,027 pass, 105 skip, zero failures**, 256,108 assertions, 4,132 tests
across 303 files. Bun reported 992.88 seconds; the bounded driver recorded
994.74 seconds, exit zero, unchanged source and no remaining owned process
group. Explicitly disabled native/optional tests remain skips; this result does
not certify those environments. Evidence is retained in
`.worktrees/release-evidence/full-suite-422-20260907/`.

The focused screenshot helper previously saved the complete terminal remote
listing, including inherited environment and command metadata. #424 narrows
the saved JSON to OS-window/tab IDs and terminal ID, PID, columns, lines and
alternate-screen state. Two regressions drive the actual screenshot-save path
with fake terminal responses: private sentinel values are excluded at every
level and separate terminal grids remain identifiable. The original helper
fails the privacy control; the corrected helper passes both. No real terminal
or desktop screenshot was opened for this metadata-only change. Earlier #422
archives already use the same restricted projection; raw local captures were
not published. The wider security audit remains open.

## 2026-09-07 — Native Linux installation and prepared student acceptance (#425/#426)

A clean non-root Debian bookworm container reproduced the top-level bootstrap's
Bun requirement after accepting its prompt. This route still expects source
and installs unrelated optional dependencies. #425 adds a separate native Linux
installer: explicit version selection or a locally pinned artifact, read-only
plan, per-user destination, SHA-256/ELF target/bounded native-version checks,
private staging, atomic activation, repeat installation, repair, verified
rollback and uninstall with student data preserved. Each release stores its own
previous pointer; the executable and rollback state switch together. Foreign
entries and destination symlinks are refused. Downloads and local copies are
bounded; cancellation settles the owned transfer process. No shell profiles or
optional solvers are changed. The legacy bootstrap is labelled as development
setup and links to the native guide.

The release workflow now tests the installer against its built Linux executable
and produces/verifies `SHA256SUMS` for the five raw binaries and installer before
its existing upload step. CI also runs the installer controls, real compiled
installation smoke and private screenshot-metadata controls. No workflow was
dispatched, nor any release/tag/push performed. Versioned archives, the canonical
manifest, SBOM/signing/provenance, live release-download acceptance and package
channels remain R10 gates. The raw-binary installer does not extract archives.

Verification:

- **18 black-box controls pass**: synthetic version upgrades, rollback, preserved
  data, hash/target/version failures, repeat installation, repair of changed bytes
  or missing permissions/link, foreign paths, locks, partial downloads, duplicate
  checksums and real transfer-process interruption. Only candidate-version
  execution and the transfer command are mocked; filesystem/hash/activation work
  is real. The initial absent-implementation failures and a subsequently repaired
  over-broad timeout fixture are retained.
- **Real Debian x64 acceptance passes in 6.38 seconds** using image digest
  `96e378d7e6531ac9a15ad505478fcc2e69f371b10f5cdf87857c4b8188404716`,
  non-root UID 65534, no network, no Bun/source/solvers, read-only mounts and a
  private executable tmpfs. It installs, replaces with different native bytes,
  repeats, rolls back, rejects a corrupt checksum, repairs changed bytes and
  uninstalls while preserving saved student data. The installed executable also
  initializes/searches the embedded catalogue outside the checkout. Both real
  builds report **0.7.2**: this is byte replacement/rollback evidence, not a
  published-version data migration test. The container is absent afterward.
- Current binary SHA-256:
  `9c9c195fd2b0745b83cf93ec35e9994fac7ea64b8c3c5a8c221862c56ccfd60e`;
  previous development binary:
  `609e16dfc9e9b177271fe83ad108e7efca7a3aa0fad878f52fbd7c205d56f3ec`.
  Initial container acceptance correctly refused execution on Docker's default
  `noexec` tmpfs; the corrected harness explicitly allows execution. That failed
  run and its mount diagnosis are retained, not counted as an installer pass.
- **77 release/workflow/installer/docs tests pass**, 2,388 assertions in five
  files; ShellCheck 0.9.0 reports no warning/error for both shell scripts; lint
  and shell syntax checks pass. The source suite at `ddd9ee87` was already
  complete before these installer-only changes; it was not restarted.

Evidence is retained in
`.worktrees/release-evidence/native-installer-425-20260907/`. Linux ARM64 selection
exists but was not executed natively; other Linux families, macOS and Windows
remain unaccepted. Full optional-dependency install/repair is still separate.
No TUI changed or desktop window opened for this work.

The [student protocol](../guides/student-release-acceptance.md) and blank results
sheet are prepared under #426. They define candidate/platform/qualification
readiness, independent task cards, timing/intervention records, data/export
evidence, the deliberately unconverged-result interpretation task and the
roadmap's proposed four-of-five/all-five targets. No participants were recruited
and no trials took place. The positive CFD exercise remains not run until a
reviewed qualified tuple exists; this preparation does not close R11.

## 2026-09-07 — Fresh CFD endpoint fails long-window force stability (#416)

The already-running fresh equation-0.5 study finished at exactly 9,000 iterations
in 5,125.58 seconds; exit zero, no deadline/output-limit/interruption event and
owned group absent. All 16 original inputs are unchanged, all 9,001 force/wall
rows are ordered and finite, and six final fields exist. Its predeclared
8,001–9,000 window passes residual and wall-y+ checks but fails all three force
spans: CL 0.0163229, CD 0.000297707, CM 0.00209082 against 0.001 / 0.0001 / 0.001.
Even the retained original last-100 CL span fails. There is no final-window SA
clipping; the last clipping event was at 6,073. The original run was not extended
or restarted, and no qualification entry was promoted.

The final CL/CD/CM are 1.03696031 / 0.01339713 / 0.01136167. Two bounded native
post-processes (2.72/2.42 seconds) ran only on copied final fields. Independent
wall pressure/shear integration passes the existing 0.001 N/Nm limits and
reproduces native coefficients within 1e-7; the original fields remain unchanged.
Pressure CM is 0.011098546 and viscous CM 0.000263126. All three native groups
were checked absent before inspecting the force-history and surface plots.

The unsmoothed fresh upper Cp has no strict leading-edge extrema in x/c
0.003–0.02, but the same 22 Gregory stations give RMSE 0.155004 and weighted
RMSE 0.0634659. Smoother pressure has not established improved accuracy or
convergence. The reference Reynolds-number/uncertainty caveats, and independent
review of the manually recovered pressure-moment reference, remain open.
Detailed measurements and the resulting initialization hypothesis are recorded
in [the surface assessment](../architecture/cfd-surface-assessment.md).

Completed source, fields, histories, commands, failures, assessment scripts and
inspected PNG/SVG plots are retained in
`.worktrees/release-evidence/cfd-fresh05-result-20260907/`. No TUI changed or
desktop window opened. The next initializer diagnostic is a separate experiment;
it does not change this failed verdict or the production solver configuration.

## 2026-09-07 — Reject unsuitable potential-flow starting fields (#416)

The initialization hypothesis received four bounded native checks on private
copies. Two exited zero but produced the wrong freestream; a third rejected its
initial flux balance, and the fourth's explicit velocity-potential boundary
restored mean through-flow but failed its declared maximum farfield velocity
error (1.3924%, limit 1%). Its relative outer mass-flux imbalance passes at
3.58e-17 versus 1e-8. A further bounded cell-centre post-process locates a
4,584.70 m/s peak immediately beside the trailing edge. No candidate was used
for a new RANS solve; no threshold, production template or support entry changed.

The first prototype's field reader assumed ASCII although the case writes
binary output. Its existing native output was retained and assessed with a
checked Linux float64/int32 reader. Nine binary-reader/farfield controls pass.
A later multiline boundary-parser correction likewise reuses the completed
output. Native execution and semantic acceptance are recorded separately;
neither the successful exits nor finite arrays are counted as valid RANS
initialization. All owned groups are absent, and no desktop window was opened.

The [surface assessment](../architecture/cfd-surface-assessment.md) records the
boundary reasoning, restoration checks and limitations. Complete diagnostics
are retained in
`.worktrees/release-evidence/cfd-potential-initialization-20260907/`. The original
fresh 9,000 endpoint remains failed and unchanged. Release artifact work can
continue independently while the CFD convergence gate remains open.

## 2026-09-07 — Fresh long-window CFD study launched (#416)

A fresh run starts from the original uniform fields on the exact denser-geometry
359,493-cell mesh, using equation relaxation 0.5 and pressure relaxation 0.3.
No continuation checkpoint is copied. Before launch, the plan declared a fixed
9,000-iteration endpoint, 10,800-second native deadline, 64 MiB log limit, and a
1,000-sample acceptance window (iterations 8,001–9,000 inclusive). Residuals,
force spans and maximum wall y+ use that same window. The original final-100
report remains separate; failure is retained without automatic extension.

The assessor's nine controls cover window boundaries, missing fields/iterations,
non-finite/negative residuals and duplicate history times. Prelaunch evidence:
`.worktrees/release-evidence/cfd-fresh05-plan-20260907/` (**33 verified files**).
The plan was posted before launch in #416, comment `5575423764`. The owned solver
PID is 2533104, start ticks 46541699, with the durable run record under
`/tmp/aerotui-cfd-fresh05-zaxp3cj0/geometry1025-fresh9000-eq05/`.

The run is still active at this entry; there is no terminal result or acceptance
claim. It opens no desktop window. Numerical convergence alone cannot replace
surface/moment assessment, reference uncertainty, mesh/geometry error or an
independent scientific review. **Zero CFD configurations are qualified.**

## 2026-09-08 — Deterministic archive candidates and native Linux acceptance (#425)

`eb6ede87bf30f0ccec72dac717e7a6bec8b3cb77` adds the local archive builder,
strict target/asset manifest contract, bounded archive/file readers and public
verification commands. `661d5c400b6e568295425c385e7e43f402a05a3a` additionally
rejects `.incomplete` candidates at the public verification boundary, including
an interrupted output that already has metadata. The marker regression failed
before the fix and passes afterward. The initial archive/manifest tests failed
because the modules did not exist; the final three-file selection passes
**41 tests / 116 assertions**.

Two real builds on clean `eb6ede87`, using one checkout and dependency tree but
separate output paths, completed in **14.223 s / 14.702 s**. Archives, candidate
manifests, assembly provenance and SHA256SUMS match byte for byte. This is archive
reproducibility evidence, not a replacement for independent frozen source builds.
The source remained unchanged throughout the native comparison.

- Linux archive: `aerotui-0.7.2-linux-x64.tar.gz`, **52,933,746 bytes**,
  SHA-256 `4e243848fd79cf11dd36441beb2df2d70d8cb18c3d2de6fa04d30d3a7330b869`.
- Archived executable: **129,013,888 bytes**, SHA-256
  `9f656946c9cdafe7aebd3e8940553dfaf1673d25152a2b7e34a36b7fb878e341`.
- Both builders execute the extracted matching-host executable's `--version`;
  a separate native verifier also passes (**4.528 s**). It reports `AeroTUI v0.7.2`.
- Clean Debian bookworm x64, image digest
  `96e378d7e6531ac9a15ad505478fcc2e69f371b10f5cdf87857c4b8188404716`,
  UID 65534, no network/Bun/source checkout, read-only root and private executable
  tmpfs: checksum, tar extraction, native version and NACA 2412 catalogue search
  pass in **1.962 s**. The owned process group and container are gone.
- The Debian harness initially expected Docker's missing-object wording and
  falsely failed its final cleanup assertion. Exact container inspection returned
  `No such container`, confirming removal. The original and corrected receipts
  are retained; the native test was not repeated.
- Independent Python tarfile/zipfile readers recover exact synthetic payloads
  for all five archive targets, validate entry metadata and compare identical
  output across different paths and UTC/Pacific-Kiritimati time zones. This is
  format interoperability, not native macOS/Windows/ARM execution.
- Required-release and required-signing checks reject the host candidate. The
  corrected verifier subsequently rechecks the existing archive read-only and
  rejects an incomplete candidate through the actual CLI.

The implementation's focused checks plus security inventory and current-state
docs passed; typecheck and lint (675 files) pass. No UI code changed and no desktop
window was opened. The inventory now contains **812 paths / 788 pending / 18 fixed /
6 reviewed-clean**. The candidate emits no final `release-manifest.json`: pinned
SPDX generation, trusted native receipt collection, signatures/notarization,
other native targets and package/installer integration remain open. No assets,
tags or workflows were published/dispatched. Evidence is retained in
`.worktrees/release-evidence/archive-candidates-425-20260908/`.

## 2026-09-08 — Investigate stable TypeScript 7 migration (#427)

The user requested a compiler-upgrade task and compatibility investigation.
[Issue #427](https://github.com/sebishogun/Aerotui/issues/427) tracks the migration;
[the investigation](../plans/2026-09-08-typescript-7-investigation.md) records the
verified latest stable version (7.0.2), exact source snapshot, diagnostics,
performance, dependency-resolution checks and remaining risks.

On isolated source `661d5c40`, native TypeScript 7 rejects the existing `baseUrl`
and six non-relative path substitutions. Removing `baseUrl` and prefixing those
substitutions with `./` produces zero errors without application source changes.
Three sequential checks per compiler yield medians **7.285 s (5.9.3) / 1.198 s
(7.0.2)**, a **6.083×** speedup. Maximum child-process RSS medians are 929,892 /
862,872 KiB; this does not measure aggregate process-tree memory. The initial
harness found GNU time missing before launching a compiler, retained that failure,
and reused the snapshot with a fresh Python timing wrapper per check.

A second private export with its own dependency installation confirms that the
old frozen lockfile rejects the version change, a regenerated lockfile installs
7.0.2, the repeated frozen install passes, and `bun run typecheck` passes.
Lifecycle scripts were disabled, so native OpenTUI preparation/build and CI
acceptance are not claimed. The root and bun-ffi-structs TypeScript-5 peer ranges
remain to resolve even though Bun permits the installation. Direct probes confirm
the legacy compiler API is absent in 7.0.2; an ignore-disabled scan found no current
external consumers in source/scripts/installed dependency JS/TS.

The actual release compiler, package metadata and tsconfig remain unchanged at
5.9.3. This improvement targets checking/editor tooling; Bun still builds the
application executable. Evidence is retained in
`.worktrees/release-evidence/typescript-427-20260908/`. The issue remains open for
migration implementation, peer compatibility, normal lifecycle/CI/native build
and editor/platform acceptance. No TUI visual test was needed or run.

## 2026-09-08 — Capture compiled dependency evidence and generate SPDX (#428)

A pinned Syft 1.51.0 scan of the accepted Linux candidate executable finds zero
software dependency packages. The generic SPDX version check therefore cannot
establish bundled component coverage. [#428](https://github.com/sebishogun/Aerotui/issues/428)
tracks the defect under #425 / R9 / R10 / hybrid Task 34.

`scripts/build.ts --build-inputs PATH` now records contributing Bun metafile
inputs, selected package metadata and verified embedded OpenTUI libraries. The
collector rejects foreign/symlink paths and changed source/package/binary bytes.
The native probe records **2,412 contributing inputs, 18 package instances and
two native libraries**. The executable SHA-256 remains
`9f656946c9cdafe7aebd3e8940553dfaf1673d25152a2b7e34a36b7fb878e341`.
This probe used instrumented `c56cac2e`, before the subsequent direct Ajv
development-dependency declaration; it is not a clean final-source rebuild.

`scripts/release/generate-sbom.ts` verifies a pinned Linux x64 Syft executable,
catalogs only selected manifests plus the binary, adds Bun and embedded OpenTUI
identities, and normalizes timestamps/order against the archive/source context.
It records tool/config/input/SBOM digests and explicitly leaves native transitive
coverage unreviewed. The official SPDX 2.3 schema is vendored unchanged with
attribution; its SHA-256 is
`239208b7ac287b3cf5d9a9af23f9d69863971102a5e1587a27a398b43490b89b`.
Ajv 8.20.0 is now a direct development dependency, with no resolved package-version
changes; a frozen lockfile-only check passes with lifecycle scripts disabled.

The first scan exposed an overly strict parser that rejected legitimate
relationship comments. That failure is retained and a regression check covers
the correction. Two subsequent native scans complete and produce identical
normalized documents/provenance despite differing raw timestamps and namespaces.
Independent validation then rejects a nonstandard top-level `documentComment`
field. The corrected `comment` field and mandatory official-schema validation
pass using those retained raw scans, without repeating native execution. The
intermediate invalid documents remain in the evidence archive as failures.

Final documents contain **22 packages and 19 file records**, **58,603 bytes**,
SHA-256 `5da435011754760a10be9735efa902428b8c980059c9bcb094fed7268ba6dc85`.
The packages are the 18 compiled package identities, AeroTUI, Bun and two
libraries; the files are the executable and 18 build-input manifests. A final
check against the current normalizer reproduces both retained valid documents
byte for byte. It does not repeat Syft or assert that subsequently edited source
files still match the earlier inventory. The prototype archive/source context
uses the earlier `eb6ede87` candidate whose executable digest matches exactly.

The focused release, build-contract, security-inventory and documentation
selection passes **117 tests / 1 skip / 0 failures / 2,399 assertions** across
eight files. The skip is the opt-in compiled CFD smoke; no new CFD acceptance is
claimed. Type checking and lint (677 files) pass. The security inventory contains
**817 paths / 793 pending / 18 fixed / 6 reviewed-clean**. All owned native
groups have exited; no TUI was opened. Evidence, including scanner pins, input
graph, failures, raw/final scans and checks, is retained under
`.worktrees/release-evidence/compiled-sbom-428-20260908/`.

The module is not yet connected to `release:build`, which still emits null SBOM
fields. Next: acquire the pinned tool through maintained release tooling, wire
inventory/SPDX/provenance assets into assembly and checksums, validate their
bindings at the public verifier, and review native transitive dependencies and
compiler external-import records. The retained output graph has no output
imports, while input records include builtins and imports from `design-helpers`;
their flags alone are not proof of missing runtime dependencies. SPDX format
validation does not close license, supply-chain or native coverage review.
No release manifest, signature, tag, upload or workflow dispatch was produced.

## 2026-09-08 — Integrate SPDX into real archive candidates (#425 / #428)

`fce81de86697d2700e9db1b88e62a21af510d9b0` connects the compiled-input inventory,
SPDX generator and scanner provenance to `release:build`. The builder acquires a
pinned Syft 1.51.0 tool automatically or consumes a supplied pinned executable/
archive. Acquisition verifies immutable archive and executable sizes/hashes,
allows bounded HTTPS GitHub redirects, and reads only the expected executable
member into memory. It writes no archive-supplied paths to disk.

Scanner pins now cover Linux x64/ARM64, macOS x64/ARM64 and Windows x64. All five
archives match the retained official release digests and checksum list; the new
TAR/ZIP member reader produces executable bytes matching independent Python
extraction. This is archive acceptance; only Linux x64 scanner execution has
been exercised. Other native-host acceptance remains open.

Inventory schema 2 records each embedded native library's size/offset/digest.
The public verifier checks those byte slices, required native targets and OpenTUI
package versions, official SPDX schema, application/source/target/epoch identity,
package/file coverage, relationships and exact scanner/config/input provenance.
`SHA256SUMS` must cover precisely the manifest and its assets. The new SPDX report
still declares compiled-input scope, and native dependency review remains a
release blocker; invented reviewed/verified states do not remove it.

Two actual builds from the clean commit, with unchanged source throughout:

- Candidate A: automatic pinned scanner download, **18.474 s**.
- Candidate B: retained pinned scanner archive, **17.150 s**.
- Both builders execute the extracted native executable's `--version`.
- All six distributable files match byte for byte across output directories.
- Separate public verification with native `--version` passes in **4.465 s**.
- Required-release/signing gates reject the incomplete host candidate.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| Linux x64 archive | 52,933,776 | `4436f08dfb8698d4164bcadd35399cffaf2312300853f134b4d463ad2049808c` |
| Build-input inventory | 484,867 | `af9d89d2508bfeb01c94c42c6be9f10f85063d99e4fe9ef6f7da442597dfac20` |
| SPDX report | 58,603 | `edea75cb2a92924448e083bf592b317aeadf91df4be124dc1d27c26e5b054c68` |
| Provenance | 1,265 | `80f71fa69faa3831ee5e88127cb11be6e97d680d85aab78b88cc819413231bae` |
| Candidate manifest | 2,129 | `379c8a04a286c0888d059a8534f8b66a920ac55779d16e6e86a5dc780178fd19` |
| SHA256SUMS | 501 | `482f9738520dff098efa38d7b0061532fc3cef40caeb1e009cb232f5c9066d22` |

The archived executable is **129,013,888 bytes**, SHA-256
`39b42f714f652bc1a9f0033b41d85b1dc779cae75290366ecb443603cc927908`.
The inventory records 2,412 contributing files, 18 package instances and two
embedded libraries. SPDX contains 22 packages and 19 file records. The executable
hash differs from the earlier prototype, which predates the direct Ajv metadata
declaration; the new receipt applies to the new clean commit's bytes.

Clean Debian bookworm x64 (the previously pinned image digest), UID 65534, no
network/Bun/source checkout, read-only root and private executable tmpfs passes
archive checksum/extraction, native version and NACA 2412 catalogue search in
**3.713 s**. Its owned container and process group are gone. This is CLI/package
acceptance, not a student trial or new scientific CFD qualification.

Five separate malformed candidate directories fail through the actual public
CLI: absent inventory, an SPDX-version-only document with its asset hash updated,
forged reviewed native coverage with its provenance hash updated, an omitted
checksum entry, and an `.incomplete` marker despite complete metadata. No native
execution was requested for these rejection checks; every owned group is gone.

Focused validation passes **135 tests / 1 opt-in compiled-CFD skip / 0 failures /
2,430 assertions** in nine files. Typecheck and lint (678 files) pass. The security
inventory now contains **820 paths / 796 pending / 18 fixed / 6 reviewed-clean**.
Evidence is retained in
`.worktrees/release-evidence/sbom-integration-428-20260908/`. No TUI was opened,
and no tag, push, upload or workflow dispatch occurred.

This closes the local builder/generator/verifier integration gap. Task 34 and the
full release remain open: reviewed native transitive dependencies/licenses,
compiler external-import interpretation, independent final-source rebuilds,
trusted native receipts for all five targets and canonical final aggregation
are still required. Signing/notarization and Task 35's manifest/archive installers
and package channels also remain. The original scientific, security and student
gates are unchanged; this shared-checkout comparison does not replace them.


## 2026-09-08 — Main Linux installer consumes verified release archives (#425)

`scripts/install.sh` now installs the selected canonical release archive instead
of building a source checkout or provisioning optional solvers. The standalone
script needs standard Linux utilities; it adds no Bun, Python or jq prerequisite.
It accepts an explicit version and optional local candidate manifest/archive.
Remote installation requires a five-target full release manifest at the exact
versioned GitHub URL; no release endpoint was published or exercised live.

An inline bounded JSON parser rejects duplicate fields/targets, unknown schema
fields, malformed JSON, mismatched identities and mutable/non-HTTPS asset URLs.
It preserves the canonical manifest evidence relationships but does not treat
signature metadata as verified trust or clear the native dependency review gate.
Archive and executable size/digest checks precede activation. Only a canonical
single-file USTAR payload is copied to an installer-owned path; header, filename,
mode, timestamp, padding, extra members, corruption and expansion limits are
checked before the executable can run. No archive member path is extracted.

The raw installer runtime layout is retained, including atomic current-pointer
activation, upgrade, repeat installation, repair, rollback and data-preserving
uninstall. Synthetic controls verify a raw-to-archive upgrade and rollback. Native
version checks use bounded output/time and private application/XDG storage while
preserving the actual HOME. README and the native Linux guide describe this route;
CI now includes the archive controls alongside the existing raw controls.

Validation on the final installer bytes:

- **20 archive black-box controls pass**: lifecycle, raw migration, hostile JSON,
  escaped keys, path traversal/link headers, corrupt gzip, extra members/padding,
  expansion bounds, executable size/digest/target/version, epoch and block
  boundaries, literal destination paths, input symlinks, locks, exact mocked
  downloads and interruption cleanup. Version execution and ARM64 host identity
  are explicitly synthetic in these controls.
- **18 existing raw installer controls pass**.
- Focused installation/build/workflow controls: **24 pass, 1 opt-in compiled
  smoke skip, 0 fail, 198 assertions**. Documentation/security controls:
  **58 pass, 0 fail, 2,226 assertions**.
- Typecheck passes; Biome checks **678 files** without fixes; ShellCheck error
  checks pass for the installer and native archive smoke driver. The private
  ShellCheck 0.11.0 tool was verified against its official GitHub release asset
  digest before execution; no system package or configuration was changed.
- Actual clean Debian bookworm Linux x64 acceptance: **9.268 s**, non-root
  UID 65534, no network/Bun/source checkout/optional solvers, read-only container
  root, private executable temporary storage. Two real development archive
  candidates (both version 0.7.2, different bytes) pass install, replacement,
  rollback, repeat installation, corrupted archive rejection, repair and
  uninstall. The installed current binary returns its exact version and
  initializes/searches the bundled NACA 2412 catalogue. Student data sentinel
  remains. The owned process group and container are confirmed gone.

Current executable SHA-256:
`39b42f714f652bc1a9f0033b41d85b1dc779cae75290366ecb443603cc927908`;
previous executable:
`9f656946c9cdafe7aebd3e8940553dfaf1673d25152a2b7e34a36b7fb878e341`.
The archives/manifests are the already preserved #428 integration and #425 archive
candidates; this installer-only work did not rebuild the application or change UI.
No TUI or desktop window was opened.

Task 35 and #425 remain open: macOS portability, PowerShell, generated
Homebrew/WinGet/Scoop/AUR/DEB/RPM definitions, all other native installer platform
acceptance, live immutable public assets and signature trust are still required.
Published-version database migration, actual student trials and scientific CFD
qualification are separate incomplete gates. Security inventory is now **822
paths: 798 pending, 18 fixed, 6 reviewed-clean**; new scripts are not marked audited.
Evidence and helper/source snapshots are preserved under
`.worktrees/release-evidence/archive-installer-425-20260908/`.


## 2026-09-08 — Generated package channels and native DEB/RPM acceptance (#425 / #429)

Task 35 now has maintained Homebrew, WinGet, Scoop, AUR and nFPM templates,
`packages:render`, and a checksum-pinned `packages:build` command. All six channel
inputs select the same immutable version/architecture/archive bytes from the
canonical manifest. The renderer requires a complete five-target manifest,
normalizes target ordering, writes only a new output tree and records manifest,
license, artifact and tool pins. It makes no publication or native acceptance claim.

The local Linux x64 nFPM builder supports selecting Linux x64/ARM64 payloads. It
verifies the existing candidate assets/checksums, compiled inventory/SPDX and
provenance bindings, then stages only the verified archive executable. The exact
nFPM 2.47.0 executable is verified and copied privately before execution; it
receives no signing credentials. DEB/RPM metadata pins timestamps, file modes
and root ownership. Output checksums cover both packages and provenance. Staging
is removed; failed/cancelled assembly retains an incomplete marker. There is no
source rebuild, app self-update hook or optional solver installation in a package.

Schema tests use unmodified WinGet 1.12.0 and Scoop JSON schemas from pinned
upstream commits. Their source hashes and licenses are retained, and Git attributes
preserve the upstream CRLF license bytes. Homebrew targets a project tap. AUR
pins the project license, checks the extracted binary hash and disables stripping
and debug splitting. New templates and future PowerShell scripts are explicitly
inside the security audit inventory scope.

Native package acceptance found **#429**: RPM removed the program/license but left
`/usr/share/doc/aerotui` because the package did not own that application directory.
The strengthened uninstall check failed before the template fix. The final nFPM
metadata owns that directory, without claiming system parent directories; both
Debian and Fedora now verify the app directory is gone after removal. #429 remains
open for integration review, with the reproducer and fix evidence recorded.

Validation:

- **95 tests pass, 0 fail, 2,398 assertions across 5 files**, including 10 package
  tests, canonical manifest controls, shell installer and documentation/security
  checks. WinGet/Scoop schema validation also rejects an invalid architecture.
- Three actual public CLI negative controls reject mutable manifest URLs, existing
  output directories and a tampered same-sized packager before creating output.
- Typecheck and Biome pass (**679 files**); ShellCheck passes for the main installer,
  container acceptance helper and generated AUR recipe. Generated Homebrew Ruby
  syntax and `makepkg --printsrcinfo` pass. These are not Homebrew/AUR native installs.
- Final current-candidate package builds A/B take **13.504 / 13.334 s** and produce
  identical DEB/RPM/provenance. A retained previous executable is also packaged in
  **12.833 s**. This reuses verified archives and one tool/checkout; it is package
  reproducibility evidence, not an independent application source rebuild.
- **Debian bookworm x64: 5.672 s**; **Fedora 44 x64 / RPM 6.0.2: 4.915 s**. Real
  package managers install previous/current bytes, reinstall, restore retained
  package bytes and remove the package. Both verify exact binary bytes/version,
  root ownership/mode, a non-root NACA 2412 bundled catalogue search, preserved
  student data and complete app-owned documentation removal. Both inputs are
  actual development binaries with version 0.7.2; published-version database
  migrations are not established. All owned process groups and containers are gone.

The Debian test uses the pinned bookworm image. Fedora uses the pinned Fedora 44
base plus its official signed util-linux package for the test user-switch helper;
the resulting local image identity and package-install trace are retained.
Actual acceptance runs disable networking. Initial test-helper failures (cleanup
as the wrong owner, output redirection permissions, missing setpriv and Fedora’s
0555 /usr/bin requiring the normal root DAC override capability) are retained as
failures and were corrected. They are not counted as accepted runs. Non-root app
checks and cleanup execute as the owner of the temporary student data.

Final current package identities:

| File | Bytes | SHA-256 |
|---|---:|---|
| `aerotui-0.7.2-linux-x64.deb` | 54,320,114 | `1427df87169806da955d8769c984fb0563239daee0eb7e3da57898c2f32ce8c1` |
| `aerotui-0.7.2-linux-x64.rpm` | 54,066,401 | `5f3a70c1769a54fea13b939279b46ef17a17a40b57a7b115ced47a0532d025b6` |

Both contain executable SHA-256
`39b42f714f652bc1a9f0033b41d85b1dc779cae75290366ecb443603cc927908`.
The previous executable is
`9f656946c9cdafe7aebd3e8940553dfaf1673d25152a2b7e34a36b7fb878e341`.
The corrected RPM adds directory ownership; executable bytes stay unchanged.
The initial RPM reproducer is retained alongside final package outputs and logs
under `.worktrees/release-evidence/package-channels-425-20260908/`.

Task 35 / #425 remains open for macOS and PowerShell standalone installers,
Homebrew/WinGet/Scoop/AUR and ARM64 native acceptance, complete native dependency
and third-party license review, signing/notarization, public immutable assets
and feed/publisher approval. CFD has zero qualified tuples; actual student trials
and the other full release gates remain open. Audit inventory is **838 paths:
814 pending, 18 fixed, 6 reviewed-clean**. No UI source changed, no TUI opened,
no workflow dispatched and nothing pushed or published.


## 2026-09-08 — macOS shell installer portability and descendant cleanup (#425 / #430)

The standalone archive installer now implements Linux and macOS x64/ARM64
selection. macOS uses BSD file metadata, `shasum`, thin Mach-O CPU/executable
checks and atomic current-link replacement. It retains the canonical manifest,
archive/header/hash validation and existing upgrade/repair/rollback/uninstall
layout. Native Mac acceptance is still required; no Mac binary is certified here.
Apple documents the required non-following target-link rename in
[`mv -h`](https://raw.githubusercontent.com/apple-oss-distributions/file_cmds/main/mv/mv.1)
and the metadata formats in
[`stat`](https://raw.githubusercontent.com/apple-oss-distributions/file_cmds/main/stat/stat.1).

The macOS path bounds work with Bash 3.2 job control and an in-process deadline,
without GNU timeout or a background watchdog. Both platform paths settle the
owned process group before forgetting its identity, including when its leader
has already exited. Cleanup escalates from TERM to KILL and reports a group that
does not settle.

**#430** records a confirmed pre-existing defect: against the installer from
`ad6c09a1`, a transfer helper that starts a child and exits 22 leaves that child
running. The maintained control fails with `Transfer child remains after its
parent exited`; test cleanup kills and waits for its own child. The corrected
installer passes on Linux and through the macOS command adapters. This is a
process-lifetime regression, not an observed failure of ordinary curl itself.
The issue remains open for integration review.

Validation:

- Linux archive controls: **21 pass**; existing raw Linux installer controls:
  **18 pass**. The final descendant cleanup control also passes separately.
- Mac command-contract controls on the Linux host: **21 pass / 1 skip**, plus
  the added malformed Mach-O control passes separately. Final actual **Bash
  3.2.57** container run: **22 pass / 1 skip**, **32.997 s**. Controls include
  synthetic version upgrades, rollback, repeated install, repair, data-preserving
  uninstall, x64/ARM64 selection, malformed manifests/archives, invalid Mach-O,
  interrupted transfers, surviving descendants and a TERM-resistant native probe.
  Legacy raw Linux migration is skipped only in the Mac subclass.
- The Bash 3.2 image uses Docker Official Images base digest
  `3a13e5da38baa575985778cd09ce8ac736d4b4dafc91a430e71271f6e5311b89`,
  with official Alpine Python/coreutils test dependencies. An initial adapter
  failure caused by Alpine's `/bin` utility paths is retained; the test image
  supplies the expected `/usr/bin` links. Final tests run non-root, with no
  network, read-only root and private executable temporary storage. The retained
  Dockerfile and helper reproduce this Linux shell-compatibility check.
- **Actual Debian bookworm Linux x64: 8.510 s**, with the exact final installer
  source. Two retained real development archives pass installation, replacement,
  rollback, repeat installation, corrupt archive rejection, repair and uninstall.
  The installed current binary returns its exact version, initializes/searches
  NACA 2412 and preserves saved student data. No Bun, checkout, optional solver
  or network is available inside the acceptance container. Both binaries report
  0.7.2; published-version database migration remains untested.
- Affected Bun checks: **34 pass / 1 skip / 0 fail**, **2,003 assertions** in
  three files. The skipped compiled CFD control requires a supplied binary;
  this installer change does not rebuild or claim new CFD qualification.
  ShellCheck and Bash syntax checks pass. The CI workflow now includes the Mac
  command-contract controls; no workflow was dispatched.

The macOS adapters mock host identity, BSD commands and synthetic executable
probes. Actual Bash 3.2 on Linux does not validate APFS, Mac execution, Gatekeeper,
quarantine, signing/notarization or native process behavior. Intel/Apple Silicon
acceptance, PowerShell, remaining package channels/platforms, trusted complete
release assets and publication remain Task 35 requirements. Native dependency
and security review, zero scientifically qualified CFD tuples and actual student
trials remain open. Security inventory is **839 paths: 815 pending, 18 fixed,
6 reviewed-clean**; the new test is pending review.

All owned test groups and containers are gone. No TUI or desktop window opened.
Evidence, source snapshots, the failing reproducer and final receipts are retained
under `.worktrees/release-evidence/macos-installer-425-20260908/`.


## 2026-09-08 — Standalone PowerShell installer implementation (#425)

Task 35 now has `scripts/install.ps1`, generated from a maintained PowerShell
wrapper and six C# 5 helper files. The generated script has no sidecar/Bun/source
build requirement. It targets native Windows x64, PowerShell 5.1/.NET Framework
4.8 and PowerShell 7, using local NTFS storage. `IsWow64Process2` checks the native
OS architecture so x64 emulation on ARM64 does not silently become an accepted
target. The API requires Windows 10 version 1709 or newer; the executable's final
Windows version matrix still requires native acceptance.

The implementation provides an operation preview/confirmation, per-user private
ACLs, exact manifest/target selection, bounded HTTPS transfers, verified ZIP
payload staging, a bounded native version probe, regular-file atomic replacement,
repeat install, repair, retained-release repair, one previous executable for
rollback and data-preserving uninstall. It edits no PATH, profiles, execution
policy, registry or Windows features and installs no optional solvers. The
[Windows installer guide](../guides/native-windows-installation.md) records commands,
layout and the outstanding native acceptance checklist.

The JSON parser rejects decoded duplicate keys, unknown fields, invalid numbers,
wrong evidence relationships and mutable URLs. ZIP verification binds the complete
canonical member/header/central/trailer metadata and exact sizes, checks RFC 1951
stream boundaries independently of .NET inflater read-ahead, and then checks
CRC/SHA-256 and PE x64 executable identity. Paths from archive members are never
extracted. Stored/fixed/dynamic deflate encodings pass; hidden streams, trailing
bytes and over-expansion fail. Official archive generation retains its existing
deterministic level-9 compression contract.

The Windows probe starts suspended, assigns a kill-on-close job, then resumes.
Only stdin/stdout/stderr handles are inherited. Output/time limits and job
settlement cover a parent that exits before its descendants. These Win32 API
paths are implemented but **not natively executed by this evidence**. The
PowerShell/.NET boundary initially converted `$null` to an empty output path;
the public positive verification control reproduced that failure. Optional
output and backup semantics now live inside typed helpers, with bounded local
file reads/copies. A helper-source digest in the generated namespace prevents a
new script from silently reusing old helper types in an existing PowerShell session.

Validation:

- Public `-VerifyOnly` controls: **11 passing groups**, covering valid candidate
  and full manifests, escaped keys, epoch limits, wrong targets/claims, duplicate
  keys, unsafe ZIPs, CRC/hashes, deflate encodings/bounds, PE architecture/DLL
  rejection, linked inputs, conflicting options and non-Windows install refusal.
  The initial null-path failure is retained; passing results supersede it.
- The same controls pass in the maintained pinned-tool helper, which validates
  PowerShell 7.4.19's release archive before extraction/execution, accepts only
  an exact-pin cached archive, and removes private tool/application data afterwards.
  A clean container based on the CI Bun image plus official Debian Python/CA
  packages passes actual download/cache population, version check, generated
  source check and all controls: **31.561 s overall / 26.921 s controls**. The
  helper uses private XDG/AeroTUI/temp paths and preserves real HOME. Its owned
  groups and container are confirmed gone. This is **Linux PowerShell CI evidence**.
- All six helpers compile as **C# 5 against official .NET Framework 4.8 reference
  assemblies** with warnings treated as errors. NuGet package
  `Microsoft.NETFramework.ReferenceAssemblies.net48` 1.0.3 was verified against
  the catalog's SHA-512 before use. This proves API/language compatibility,
  not execution under Windows PowerShell 5.1 or correctness of Win32 ABI behavior.
- The public verifier accepts a ZIP made from the retained actual Windows x64
  executable compiled from `48d85bd8`, after checking its existing durable digest.
  Executable: **126,924,288 bytes**, SHA-256
  `4cb4acf9a1b45909a382afdf48f064c10c4ccaa6b436f82ae9693db240f8d959`.
  ZIP: **53,615,193 bytes**, SHA-256
  `d69efb31f659c7aa47601d7f0e3ecb835ba75566f0d5a6ab346a66f9df0bc520`.
  The first real-byte verification took **4.202 s**. A final-script receipt is
  retained as well. The command explicitly reports `nativeExecution: false`;
  the new local candidate has no native/signing/SPDX/provenance claim.
- Affected Bun checks: **34 pass / 1 skip / 0 fail**, **2,003 assertions** across
  three files. The compiled CFD check is skipped without a supplied binary.
  Biome checks **679 files** without changes, and the generated script matches
  maintained sources. No UI source changed or TUI/desktop window opened.

CI now invokes the maintained Windows-artifact helper in a labelled Linux step.
Its dedicated Docker archive cache avoids repeated tool downloads; every reused
archive must still match the current pin. No workflow was dispatched. A current
runner inventory reports only one online Linux runner, with no Windows/Mac runner.

**Still open under #425 / Task 35:** actual Windows PowerShell 5.1 and 7 lifecycle,
NTFS replacement/ACL/link/lock behavior, cancellation/job descendants, installed
catalogue search, published-version migrations, native Mac/ARM64 and remaining
package-channel acceptance. Signing, native dependency/license review, trusted
full release assets and publication are separate incomplete gates. CFD still has
zero scientifically qualified tuples and actual student trials remain incomplete.
Security inventory is **850 paths: 826 pending, 18 fixed, 6 reviewed-clean**;
C# and installer template sources are now explicitly in audit scope.

Source snapshots, tool pins, the real Windows verification ZIP, compile and CI
receipts are preserved under
`.worktrees/release-evidence/windows-installer-425-20260908/`.

## 2026-09-08 — Locate CFD drift and audit sharp-edge wall distance (#416 / #431)

Resumed from durable evidence after the reboot. The main checkout and release
worktree were clean; Foundation 13 executable/activation hashes matched the
retained identities. No old process or temporary case was resumed.

The saved 8,900/9,000 fields show the strongest velocity/turbulence differences
in the upper trailing-edge boundary layer and wake. Maximum velocity change is
0.00551512 U∞, compared with 0.0000567657 U∞ beyond 20 chords. This is spatial
localization from two unconverged steady snapshots, not evidence of a physical
unsteady mode or a causal explanation. Raw sample scatter plots were inspected.
The [surface assessment](../architecture/cfd-surface-assessment.md) records the
methods, geometry, exact values and remaining limitations.

Independent point-to-segment calculation on all 359,493 cell centres and all
3,296 actual wall segments found a **125.105902%** native wall-distance
overestimate immediately behind the sharp trailing edge. All wall-owner cells
agree within 8e-11 relative error. New issue **#431** tracks this discrepancy and
its unresolved relationship to #416. The native source uses meshWave with two
wall-face correction layers by default.

A private candidate changed to a complete wall-face correction wave, keeping
mesh, flow fields and physics unchanged. The diagnostic maximum relative-error
limit **1e-4** was declared before the candidate ran. It removes the original
extreme but still has a **1.166509%** maximum error elsewhere, so the candidate
fails. Neither production template nor support manifest changed. No new RANS
run or qualified tuple was produced.

The repository now contains `scripts/cfd/check-wall-distance.py` and
`test-wall-distance.py`. The checker verifies binary format/dimensions, cell
counts, closed extruded wall geometry, complete mesh identity, positive finite
distances and unchanged inputs. It computes exact projection including segment
endpoints, saves failed results, refuses output overwrites and never launches a
solver. Its Linux DP/Int32/x-z-extrusion scope is explicit; it is not a generic
3D mesh validator. Thirteen control groups pass. The maintained checker reproduces
both actual native failures in **28.803 / 35.297 seconds**, with expected exit 1,
complete assessments and owned process groups gone.

Retained failures include an initial native export that exited zero without
constructing the demand-driven distance field, and the maintained reader's first
rejection of a legitimate `polyMesh/sets` directory. The export now explicitly
constructs `wallDist`; mesh identity checks now include nested files and empty
directories, with a new regression control. The two successful native exports
finished in **3.855 / 4.153 seconds**, including any dynamic compilation, with
all owned groups gone. Original CFD case hashes remain unchanged.

The roadmap's stale request to run a fresh 9,000-iteration study is corrected:
that run completed and failed its force window. The next work is a distance
calculation that passes the independent check, followed by paired solver
sensitivity and fresh convergence; simply extending the failed run or loosening
its limits would not establish acceptance. No UI changed, TUI opened or native
solver left running. Security inventory now has **852 paths: 828 pending,
18 fixed, 6 reviewed-clean**. This is numerical diagnostic progress, not a
completed release gate.

Evidence, source copies and receipts are retained under
`.worktrees/release-evidence/cfd-wall-distance-431-20260908/`.

## 2026-09-08 — Direct wall-distance correction and paired RANS sensitivity (#431)

The previous goal turn committed the independent checker and changed the next
investigation through measured evidence. This turn implements and tests a native
serial distance correction, then measures its effect on the unresolved #416
force drift. No production solver template or support entry is promoted.

Tightening Foundation's full wall-distance wave propagation threshold from
1e-2 to 1e-10 reduces the maximum relative distance error to **0.00143030119**,
but still fails the unchanged **1e-4** criterion. The source and native logging
confirm the selected thresholds; that rejected case is retained.

New `scripts/cfd/wall-distance/nearestWall.C` registers `aerotuiNearestWall`, a
serial diagnostic `patchDistMethod` using the actual nearest point on selected
wall faces. It fails on missing walls/searches or invalid distances, and refuses
parallel execution because distributed wall search is not yet implemented. The
same Foundation 13 headers/libraries are used for its bounded private build;
`AEROTUI_CFD_PLUGIN_DIR` supplies an explicit output directory without writing
user OpenFOAM library locations. The maintained sources exactly match the
compiled and tested library. Production activation and installer integration
remain separate unfinished work.

The native field on all **359,493 cells / 3,296 wall faces** passes the maintained
independent checker: maximum relative error **7.93736862e-11** against the same
1e-4 criterion. Build/export/check durations were **7.013 / 45.429 / 37.259 s**.
The compiler emitted existing overloaded-virtual warnings from Foundation
headers; no warnings-as-errors or other-platform claim is made. A more permissive
tree duplication setting took 105.782 s, and a conservative radius-seeding
candidate took 47.118 s. Both preserved the field bit for bit but supplied no
observed improvement, so neither is adopted. These are individual observed
native durations, not controlled speed benchmarks. Startup cost remains open.

A fixed paired study copied the original unconverged 9,000 snapshot into two
new cases and ran each for **300** steps. Both loaded the same library, and only
`system/fvSchemes` differed between the copies: native meshWave or direct nearest
face. Initial state, mesh, model, physical inputs, relaxation and numerical
schemes/tolerances were equal. Each native command had a 900 s deadline and
64 MiB log cap. Both finished with exit zero, no interruption/timeout/output-limit
event, **301 ordered finite force/y+ rows**, finite final flow fields and
**23 unchanged input files**. No SA clipping occurred. Original case hashes
remain unchanged; every owned solver group was gone before assessment/plot review.

Control/nearest durations were **156.060 / 172.795 s**. Nearest minus control
endpoint CL/CD/CM are **-3.772e-7 / -5.7549e-8 / +1.78511e-7**. Both still fail
the existing final-100 CL-span limit: **0.0018473572 / 0.0018472126** versus
0.001. Residuals, CD/CM spans and y+ pass their same short-window diagnostics.
The unchanged long-window fresh-convergence requirement remains unmet. Raw plots
were inspected and show the same continued lift rise/moment fall. This test does
not support the wall-distance discrepancy as the dominant cause of that drift;
it does not prove negligible influence on every mesh or fresh initialization.

The next numerical work is iteration-control sensitivity followed by fresh
convergence, retaining accurate wall-distance checks. Broader geometry/normals,
parallel search, native ABI/distribution and production activation for this method
remain open. No new aerodynamic tuple is qualified. No UI changed or TUI opened.
Thirteen independent-checker control groups and **22 security inventory tests /
1,862 assertions** pass; the affected TypeScript file passes Biome. Security
inventory now covers **855 paths: 831 pending, 18 fixed, 6 reviewed-clean**,
including the native source and Make inputs.

The source, native library identities, rejected candidates, paired plan/cases,
raw histories, assessments and scientific plots are retained under
`.worktrees/release-evidence/cfd-nearest-wall-431-20260908/`. An early checker call
rejected a still-missing field while the first export ran; the original native
handle was drained and its completed output assessed, without restarting it.
The [surface assessment](../architecture/cfd-surface-assessment.md) and
[method README](../../scripts/cfd/wall-distance/README.md) describe reproduction,
results and scope. #431 remains open for numerical and integration acceptance.

## 2026-09-08 — SIMPLEC sensitivity rules out the tested acceleration settings (#416)

The previous turn made progress through implementation commit `d5eebd5a`, the
passing independent nearest-wall audit and completed paired RANS evidence. This
turn checks the next convergence hypothesis against the same original 9,000
snapshot. The archived nearest-wall control is reused after verifying all 307
checksum-listed evidence files. No unchanged control is rerun.

Installed Foundation 13 pressure-correction source and its official steady
tutorial establish the `consistent yes` branch and case-sensitive equation-0.9
settings. Two new cases declare 300 steps, 900-second owned deadlines and 64 MiB
log caps before launch. Only coupling/relaxation controls change numerically;
the private library copy has identical bytes. Both native commands exit zero,
with 301 ordered finite force/y+ rows, finite requested final fields and all
23 inputs unchanged. Their durations are **199.751 / 225.202 seconds**, with
owned groups gone before assessment and raw-plot inspection.

SIMPLEC alone, retaining pressure/U/SA relaxation 0.3/0.5/0.5, leaves lift drift
essentially unchanged: final-100 CL span **0.00184740** versus the archived
control's 0.00184721, both failing 0.001. Setting relaxation to 1/0.9/0.9 produces
strong oscillations: CL/CD/CM spans **0.04187834 / 0.00543312 / 0.02432806**,
all failing. Required residuals also fail, and **150 SA clipping events** occur,
including the final iteration. Successful process exit is not convergence.

After assessing both candidates, a separately declared 300-step follow-up keeps
SA relaxation 0.5 while using pressure/U factors 1/0.9. It develops catastrophic
divergence and exits with **SIGFPE at 9,286**, after **281.525 seconds**. Only
286 force/y+ rows through 9,285 survive; final 9,300 fields are missing. Last
written coefficients reach order 1e31 and 17 SA clipping events occur. Its owned
group is gone and all 23 inputs remain unchanged. The intended operator-stop
check found it already terminal, so no signal was sent and no run was restarted.

Native stderr and the system core agree on `GAMGSolver::scale` in the pressure
solve, after the recorded blow-up. The crash skill's read-only GDB examination
confirms the single-thread stack; missing debug information prevents naming the
exact arithmetic operation. No OOM record appears in the checked kernel-journal
interval. The extracted private core copy was deleted, leaving system storage
unchanged. No user case or TUI was lost; this was an isolated numerical candidate.

The failed-follow-up assessment preserves missing-result status, partial raw
histories, input identity and process settlement. Its full history uses a clearly
labelled signed logarithmic scale, with a separate initial-200-step linear panel.
Both scientific plots were inspected; no UI changed or TUI opened. Production
code and acceptance limits are unchanged, so no unrelated UI/build tests were
rerun. Security inventory counts are unchanged at 855 paths / 831 pending.

The next investigation is local pseudo-time stepping and nonlinear stability,
through a new bounded comparison before any fresh run. None of the tested
acceleration settings is adopted, and zero CFD tuples are qualified. The
[surface assessment](../architecture/cfd-surface-assessment.md) and roadmap record
these conclusions. Source, plans, patches, cases, histories, assessments, plots
and crash diagnosis are retained under
`.worktrees/release-evidence/cfd-simplec-416-20260908/`; #416 remains open.

## 2026-09-08 — Local pseudo-time stepping and return-to-steady checks (#416)

The preceding turn made progress through commit `58f8cd21`, rejecting the tested
SIMPLEC acceleration settings and retaining a diagnosed native divergence. This
turn checks local Euler/PIMPLE on the same original 9,000 snapshot and verified
nearest-wall library. The 307-file archived baseline is verified and reused;
its original 300-step run is not repeated.

The new pair changes the time/coupling method while preserving physical/model
inputs, mesh, spatial schemes and linear tolerances. Both use one outer/two
pressure correctors, one non-orthogonal correction, no consistent branch or
explicit relaxation, local-step smoothing 0.1 and maximum timestep 1 second.
Only Courant limit differs, **0.5 / 1**. Each declares 300 steps, 900 seconds and
64 MiB logs before launch. The runner additionally stops on printed non-finite
or magnitude-over-100 force coefficients and sets its inherited core limit to
zero. These resource controls do not replace or loosen acceptance criteria.
An offline check of the actual sentinel pattern catches the preceding diverged
run at 9,267, before its 9,286 exception, and rejects neither new native history;
this is not a live termination-control acceptance test.

Both native cases complete with exit zero in **287.440 / 531.231 seconds**.
Each has 301 ordered finite force/y+ rows, finite requested final flow fields,
positive local timesteps on all 359,493 cells, 300 logged timestep ranges,
23 unchanged inputs and no clipping, deadline, interruption or output-cap event.
Their final-100 CL/CD/CM spans are **0.000290057 / 0.000108849 / 0.000114390**
and **0.002463915 / 0.000607283 / 0.001718737**. Courant 0.5 fails CD stability;
Courant 1 fails all three spans and has persistent rapid force oscillation.
Residual/y+ diagnostics pass, but the pseudo-time terms change residual meaning.
Final minimum/median/maximum local timesteps are **1.21534e-8 / 1.65055e-5 /
0.161255 s** and **2.43050e-8 / 3.29752e-5 / 0.322515 s**. A small update from
such timesteps cannot independently prove a steady fixed point.

A conditional follow-up plan was saved before the pair completed, then prepared
only after both outputs were assessed. Three new copies start from the baseline
and LTS 9,300 snapshots and apply exactly **20 original steady SIMPLE sweeps**,
with 180-second deadlines. They finish in **58.193 / 55.789 / 54.939 seconds**,
with 21 finite ordered force/y+ rows each, finite final fields, no clipping and
all 23 / 24 / 24 inputs unchanged. Their original restart snapshots are intact.
The extra input in each LTS copy is its saved reciprocal-timestep field.

The first steady sweep changes CD by **-2.556e-8 / +0.000163490 /
+0.000229960**. Both LTS changes exceed the existing 0.0001 span criterion in
one sweep. First pressure residuals are **4.22634e-7 / 0.001502208 / 0.001569947**;
after 20 sweeps the LTS values remain **3.14497e-5 / 2.99149e-5**, above 1e-5.
The raw plots show substantially larger rebound/oscillation than the baseline.
This is a steady-operator consistency diagnostic, not an exact independent
nonlinear residual calculation or a completed long-window convergence study.

All five native groups and both assessment groups are gone before completion.
Both scientific figures were inspected. No UI or production code changed, so
no unrelated visual/build tests were run. Security inventory remains 855 paths /
831 pending. Neither local-time method is promoted, and no fresh run is justified
by these results alone. Zero CFD tuples are qualified.

The next CFD investigation is pressure/flux consistency and spatial operators on
the actual mesh. The queued TypeScript migration still needs its peer contracts,
native FFI/build/lifecycle and CI checks; this turn only reread that investigation
and dependency metadata, and did not change the compiler. The surface assessment
and roadmap record the numerical findings. Plans, patches, native source, copied
cases, histories, local timesteps, assessments and plots are retained under
`.worktrees/release-evidence/cfd-lts-416-20260908/`; #416 remains open.

## 2026-09-08 — Migrate local developer/CI checking to TypeScript 7 (#427)

The release worktree now pins TypeScript **7.0.2**, removes `baseUrl`, and makes
all six path substitutions explicitly relative. Strictness and project coverage
are unchanged. AeroTUI's obsolete compiler peer was removed; a Bun package patch
extends `bun-ffi-structs@0.3.1` to `^5 || ^7.0.2` after strict declaration and
independent ABI checks. Its runtime code is unchanged. Lockfile review confirms
only compiler/platform package entries changed, alongside patch/root metadata.

Normal local installation, frozen installation, full typechecking and lint pass.
The maintained FFI test checks inferred/invalid inputs, C layout bytes and actual
OpenTUI native styled text/highlight operations without a renderer. The dependency
also passes an isolated strict declaration check with `skipLibCheck: false`.
Security inventory checks pass (22 tests), as do build-input/SBOM checks (14).
The patch and test enter the security ledger as pending: **857 paths, 833 pending,
18 fixed, 6 reviewed-clean**; the audit gate remains incomplete.

A fresh staged source copy in the project's Bun 1.3.14 CI image passes normal
frozen lifecycle installation with checksum-verified native cache reuse. Under a
**two-CPU / 2 GiB / no-extra-swap** limit, complete TS 7 checking passes with both
default workers (2.519 s) and one checker (2.619 s), each checking 1,517 files.
These single runs are acceptance evidence, not a new speedup benchmark. A TS 5
comparison run through Bun reached its 120-second deadline and was settled;
there is no completed constrained legacy timing result.

FFI/native packaging passes 11 tests. The final Bun/Solid build, build-input
inventory, binary version, compiled CLI (5 tests) and production MCP (2 tests)
pass. An initial extra inventory check correctly rejected the harness cache
outside the source root; the corrected build placed the private copied cache
inside the source copy. Failed setup/deadline receipts remain in the evidence.
The 128,059,520-byte accepted Linux x64 binary has SHA-256
`5b886814fe6b5944716661741215f1647adb2e81746779db32ce1555746c72d3`;
ELF identity, sidecar hash and embedded native library bytes verify. Its actual
2,412-input / 18-package build graph contains no compiler package.

Contributor instructions explain native editor activation and the legacy API
boundary. Native Windows/macOS/ARM64 compiler installation and actual editor
acceptance remain open. No UI source changed, no TUI opened, and all owned
containers/process groups are closed. Main remains untouched. Issue #427 stays
open pending integration and remaining acceptance; CFD qualification and all
other incomplete release gates remain unchanged.

Evidence: `.worktrees/release-evidence/typescript-427-migration-20260908/`.
See the [migration investigation](../plans/2026-09-08-typescript-7-investigation.md)
for the measured limits, individual results and rollback instructions.

## 2026-09-08 — Localize saved-state defects and trailing-edge mesh grading (#416 / #432)

The preceding turn made progress through TypeScript 7 migration commit `01e31932`.
This turn returns to the CFD blocker with direct saved-state diagnostics instead
of repeating the earlier acceleration experiments. The 246-file LTS archive is
checksum-verified, and private copies of baseline/LTS fields at 9,300 and 9,320
are evaluated with the installed Foundation 13 spatial/transport operators.

All six evaluations finish in 2.958–3.578 seconds without solving, relaxing or
advancing fields. Original/private input hashes remain unchanged. The diagnostic
exports unrelaxed steady momentum residuals using stored turbulent viscosity,
its diagonal, corrected-face and interpolated-velocity flux divergence, pressure
gradients, and a separate viscosity-validation effect. Native integrated
continuity closes against boundary flux; manufactured constant-vector flux
closes locally below 3.5e-15 relative. These diagnostics do not replace the
existing convergence, reference or force criteria.

Near the body (243,726 cells), the baseline maximum normalized local continuity
and diagonal-scaled momentum defects are 0.000634858 and 0.0000495653. The LTS
0.5/1 snapshots reach 0.205215/0.367478 and 0.0148666/0.237445 respectively, and
remain worse after their previously completed 20 steady sweeps. The archive
also records percentiles, volume-weighted metrics and locations. Model validation
can recompute saved viscosity substantially in the LTS states; its effect is
separated from the primary stored-state balance.

An affine `x + 2z` field identifies near-body Gauss-linear gradient relative
p95/max errors of **0.134228 / 1.171866**. LeastSquares gives
**2.53576e-12 / 0.000172589**, but its far-field maximum remains 0.223444.
Independent polygon-face calculations reproduce native gradients on seven
selected cells within 1.31e-10 relative; exact face values recover the expected
gradient within 8.1e-11. The largest errors are at the outer trailing-edge
layer/fan junction. Adjacent volume jumps reach **321.71×** in the selected
upper-junction cell and about 33.52× in the lower-junction group. This concrete
mesh defect is tracked in new [issue #432](https://github.com/sebishogun/Aerotui/issues/432).

A predeclared single sensitivity test changes only `grad(p)` to leastSquares
from the original archived 9,000 restart; all other numerical/physical inputs
are preserved and the old unchanged baseline is reused. The native run diverges
and its original force sentinel stops it after **199.200 seconds**. There are
206 finite force rows through 9,205; final CL/CD/CM are
-117.686960 / -40.336397 / 86.084831, with 145 SA clipping events starting at
9,027. SIGTERM and complete group cleanup are recorded, all 23 inputs are
unchanged, and no final 9,300 snapshot exists. This candidate is rejected.

The user asked whether this was becoming an attempt to find universal defaults.
The intended release requirement is reliable, explicit supported student
workflows and reference examples, not settings that work on every model. Further
solver-setting sweeps are not the next action. The focused next work is repairing
the identified mesh transition while preserving measured geometry accuracy,
then validating that correction and the supported workflow.

No production code, mesh preset, support entry or qualification claim changes.
No TUI opened. Three scientific figures were inspected; all native/assessment
groups are closed. The security inventory remains 857 paths / 833 pending.
Evidence, native diagnostic source/binary, cases, failed prototype/compile
receipts, fields, independent calculations and plots are retained under
`.worktrees/release-evidence/cfd-balance-416-20260908/`. The
[surface assessment](../architecture/cfd-surface-assessment.md) and release roadmap
record results and remaining acceptance. No unrelated UI/build tests were run.

## Generated-mesh preview requested and tracked (#433) — 2026-09-08

Code inspection confirms that the retained OpenFOAM field viewer provides
coloured surface/flow fields, rotation, velocity glyphs and streamlines. It does
not expose computational cell edges or a mesh-only preview before a solve.
Existing scene rasterisation can support the new view, but its display triangles
must not be confused with original CFD cell topology. Searches of existing
mesh-preview/viewer issues found no dedicated implementation ticket; #403 retains
the field viewer and does not cover this requested workflow.

Created [#433](https://github.com/sebishogun/Aerotui/issues/433) and added it to R5.
Acceptance covers the selected geometry and real generated mesh, pre-solve and
failed-quality inspection, zoom/pan and wall-layer close-ups, available measured
quality, common OpenFOAM/SU2 mesh data, responsive bounded loading, identity-based
caching/invalidation, terminal fallback and focused UI acceptance. Section meshes
from VSP must be labelled as sections. No UI was changed or opened for this
inspection; implementation remains outstanding.

## Trailing-edge vertex-only repair rejected (#432) — 2026-09-08

One private mesh candidate removes 350 redundant geometry vertices within a
1e-7 chord bound. It passes the existing native mesh checks, but a direct
adjacency/reconstruction audit rejects it: the outer junction volume ratio
improves from 1,513.52 to 14.3190, while the whole-mesh maximum worsens to
7,366.48 at the inner wall/fan join. Both predeclared focused improvement screens
fail. Actual polygon-edge plots were inspected; no solver run or UI test followed.
The exact input reproduction and unchanged solver/geometry hashes are verified.

The production generator, mesh identities and qualification remain unchanged.
The topology repair must address both fan joins, accompanied by grading checks;
repeating vertex-only coarsening is not the next action. Detailed results are in
the [surface assessment](../architecture/cfd-surface-assessment.md), with durable
evidence under `.worktrees/release-evidence/cfd-mesh432-vertex-20260908/`. All owned
native and assessment processes are closed.

## Mesh topology checks and preview data reader (#432/#433) — 2026-09-08

Gmsh 4.15.2 source exposes a tail construction (`FanPointsSizesList=-3`). On the
previously measured simplified geometry it passes native mesh checks (351,409
cells, non-orthogonality 45.7832°, skewness 0.599552). The inner join improves to
1.17694 maximum adjacent-volume ratio and 0.046086 affine error, but the short
tail ends abruptly near x/c=1.027: maximum ratio 1,127.17 and affine error 1.31341.
This moves the defect and is rejected without a solver run.

An embedded wake with increasing normal spacing fails Gmsh's closed-loop check;
the original 3D path stops at its output cap. The same failure in a separate 2D
mesh shows it is not solely an extrusion defect. A finite one-layer endpoint cap
instead fails edge recovery (264 native errors). Those candidates
and their unexecuted private extrusion prototype remain evidence, not production
fixes. The generator, canonical meshes, solver settings and qualification stay
unchanged. All owned native processes are closed. Further topology repair is
still required under #432.

Work then moved to the requested mesh preview. `readGmshPlanarMesh` now shares
the existing MSH parser and retains real polygon cells/edges, physical boundary
markers, centroids, volumes and per-cell neighbouring-volume ratios. Readable
failed-quality meshes remain inspectable with their failure, while the normal
solver path still rejects those metrics. Structural errors and unsupported
cells fail explicitly; node/cell budgets and finite-centroid guards are tested.
No renderer triangulation is presented as computational topology.

Three native cases reproduce OpenFOAM maximum volume ratios within 2.6e-11
relative, with exact physical marker counts. Initial parses take 1.55–2.44 s;
a later native verification takes 1.30–1.52 s per mesh. These synchronous backend
measurements require asynchronous loading and mesh-identity caching before TUI
adoption. The mesh preview architecture records the remaining pre-solve action,
cache/cancellation, viewport, fallback and focused visual acceptance work.

Affected mesh/canonical/security tests, full TypeScript checking and focused
Biome checks pass. No UI changed or opened. The two new source/test paths are
pending in the security inventory: **859 paths / 835 pending / 18 fixed /
6 reviewed-clean**. This is a data-layer implementation, not a completed visible
preview or a qualified CFD release.

Evidence and process receipts for this checkpoint are retained under
`.worktrees/release-evidence/cfd-mesh-preview433-topology432-20260908/`.
Final affected test run: **57 pass, 0 fail**.

## Mesh preview loading, caching and cancellation (#433) — 2026-09-08

`MeshPreviewLoader` now runs bounded file reading, hashing, topology parsing and
array copies off the UI thread. The caller receives independent transferred
arrays. At most two meshes / 128 MiB are retained, keyed by viewer ownership,
geometry/settings/setup context and actual file digest. Same-size replacements,
restored mtimes, stale artifact digests and replacement during parsing are
checked. Failed-quality data remains inspectable; invalid or cancelled reads do
not become new cache entries. Viewer invalidation and disposal acknowledge cache
release, with separate ownership for concurrent viewers.

A native lifecycle check rejected the first terminate/recreate design: Bun
1.3.14 retains three Linux event-loop descriptors after each terminated worker,
also reproduced without AeroTUI. The implementation instead uses one lazy
application worker with shared atomic cancellation and parser checkpoints.
Twelve viewer load/dispose cycles retain a constant 18 descriptors after startup,
with no mesh file open; the idle unreferenced worker permits application exit.
A failed/unresponsive worker is not repeatedly respawned. No external process
or TUI window is left running by this check.

The final 359,493-cell / 623,883-edge native check takes **1.589 s cold / 80 ms
cached**, with a maximum main-thread heartbeat gap of 16.1 ms. Cancellation
requested at 250 ms is acknowledged around 252 ms. An atomic file replacement
during parsing is rejected; the next request recovers without a stale cache hit.
These backend measurements do not qualify viewport interaction or startup.

The production build embeds the extra worker entrypoint with explicit naming.
A dedicated headless compiled entrypoint loads the real parser outside the
checkout with no Bun on PATH. The full Linux x64 application build passes and
records the worker in its build-input graph; compiled CLI acceptance is run
separately. Native Windows/macOS worker acceptance remains open.

Affected mesh/canonical/build/security checks: **76 pass, 1 optional compiled
check skipped, 0 fail**; the separate compiled CLI run is **5 pass, 0 fail** and
includes that check against the built application. The final build-input graph,
source hashes and embedded native bytes verify together. Full TypeScript and
focused Biome checks pass. Four new
paths remain pending in the security inventory: **863 paths / 839 pending /
18 fixed / 6 reviewed-clean**.

The pre-solve preparation action, actual mesh renderer, geometry overlay,
zoom/pan/close-ups, viewer invalidation wiring and focused UI acceptance remain
open under #433. No UI changed or opened. Evidence for this checkpoint is under
`.worktrees/release-evidence/cfd-mesh-preview433-loading-20260908/`.

## Pre-solve mesh preparation and interactive view (#433) — 2026-09-08

The CFD tab now generates the selected airfoil mesh with **m**, reopens the
retained mesh without another Gmsh run, and regenerates with **Shift+M**. This
low-speed section preview uses the common mesher without launching a solver or
requiring a qualified solver tuple. It retains readable failed-quality meshes
with their failure, reports missing measurements as unavailable, and preserves
the geometry/chord/preset/Gmsh/mesh identity. Tutorial mode explicitly retains
its separate bundled-mesh contract.

The new view overlays the selected model on real computational edges at physical
scale, with zoom/pan, model/domain fitting, leading/trailing-edge views, relative
neighbour-volume colouring and a highlighted grading-jump cell. Pixel and
coloured braille drawing share projection and clipping. Labelled subpixel
culling preserves physical boundary and selected-cell edges. The help overlay
documents these controls.

Input/setup changes invalidate the retained preview and cancel stale work;
disposal waits for owned cleanup. Interaction checks found and fixed destroyed
renderables on reopening, including switching back to field viewing. They also
found that Solid merges selected-airfoil objects: tracking only object identity
missed profile changes. The CFD tab now tracks coordinate/Kulfan content, so
switching airfoils and editing a same-named profile invalidate the preview.

Native preparation generated **26,894 cells in 543 ms** at 2.5 m chord; all 283
wall vertices match the selected model within 8.1e-17 m. The separate retained
359,493-cell performance fixture draws warmed overview frames in 70–75 ms and
leading-edge close-ups in 23–27 ms at 580×580 pixels. The initial overview takes
115 ms. Terminal encoding/presentation is not included in these measurements.

Validation: **86 affected tests pass**, including 80×24/120×40 navigation,
reopening, remeshing, geometry/setup invalidation, cancellation and field-view
remounting. **22 security inventory checks pass**; the new files are still
pending review (**868 paths / 844 pending / 18 fixed / 6 reviewed-clean**).
TypeScript, focused Biome, the full Linux x64 build and source/binary/native
build-input verification pass.

**Visual acceptance remains pending.** The actual workspace-1 desktop attempt
stopped when the active workspace changed, before screenshots were captured.
The harness closed its owned window and processes and removed the temporary
preview directory. It did not reopen the window. The user was offered a short
retry or leaving capture pending while using the desktop.

#433 remains open for focused screenshots, native cross-platform presentation
and exact retained-preview reuse in solver case preparation. Current solver
runs regenerate through the common mesher. No CFD tuple became qualified; this
checkpoint does not change the release gates or implement universal presets.
Evidence is retained under
`.worktrees/release-evidence/cfd-mesh-preview433-view-20260908/`.

## Reuse the inspected mesh in solver preparation (#433) — 2026-09-08

Point, polar and comparison actions now forward the retained preview identity
through the shared orchestrator to OpenFOAM and SU2. Each backend copies the
inspected bytes into its own case instead of invoking Gmsh meshing again. Reuse
checks geometry digest, physical chord, preset, script digest, Gmsh selection /
version and the actual file content digest. Different Gmsh selections reject an
entire comparison before its first preparation. The tutorial rejects this
selected-airfoil artifact and retains its bundled mesh. Normal qualification
and backend support gates remain in force.

Copying uses bounded chunked I/O, regular-file checks, before/after file and
path identities, and a fresh destination that cannot overwrite another file.
Cancelled or changed copies remove their partial destination. The copied file
passes the normal structural/span/quality inspection and backend conversion;
failed-quality previews cannot use reuse to bypass those checks. Converted
metadata retains the original inspected mesh digest.

The store holds preview files while a solver consumer is active. Input/setup
invalidation removes the displayed preview immediately, cancels work and defers
file removal until the consumer settles. Disposal then awaits deferred cleanup.
Tests cover this ownership through points, polars and comparisons, as well as
unchanged repeat runs, asynchronous source mutation, changed file contents with
restored mtime, cancellation and refused overwrites.

A native NACA 0012 medium mesh at 2.5 m chord generated **26,894 cells once**.
Separate SU2/OpenFOAM cases received byte-identical copies with the same source
digest. Both native conversions passed, including OpenFOAM `checkMesh` (maximum
skewness 0.5260, non-orthogonality 41.624°). Copying and inspection took **51 ms /
34 ms**. All seven native commands exited successfully. No solver was launched;
preview and case directories were removed, and process ownership receipts show
the command group is gone.

**253 affected checks pass, 0 fail** across 11 files, including 22 security
inventory checks. TypeScript, focused Biome, the full Linux x64 build and
source/binary/native build-input verification pass. Both new files remain
pending security review: **870 paths / 846 pending / 18 fixed / 6 reviewed-clean**.
No TUI window was opened for this backend change; the prior focused screenshot
retry remains pending desktop availability.

#433 stays open for visual/native cross-platform acceptance, viewing saved
result meshes with their own geometry, and integration/review. No new solver
qualification or universal preset claim is made. Evidence is under
`.worktrees/release-evidence/cfd-mesh-preview433-reuse-20260908/`.

## Bound malformed mesh declarations and records (#434) — 2026-09-08

The mesh-loading review found two unchecked allocation paths in the shared
MSH reader: solver inspection allocated from a declared node count without the
preview's ceiling, and record parsing expanded numeric/metadata arrays before
validating line shape. Small test-first fixtures reproduce the gaps (**1 pass /
6 fail**) without exhausting host memory. The fix rejects impossible node counts
before allocation/hooks, applies the existing two-million preview ceiling to
shared inspection, and limits records to 16,384 characters before expansion.
Scientific notation, ordinary spacing and LF/CRLF input remain supported.

**186 affected checks pass, 0 fail** across nine files, including the real
background worker's rejection/recovery/cache path, both backend preparations,
retained-mesh reuse and 22 security inventory checks. TypeScript and focused
Biome pass. Before/after parsing of the retained **359,493-cell / 77,490,557-byte**
native mesh returns identical inspection fields and digest; its longest record
is 70 characters. This was a read-only compatibility check, with no meshing,
solver jobs, TUI window or screenshots. The final owned command groups are gone.

The finding is recorded as SEC-2026-007. All mesh paths remain pending full
review; the inventory now has **871 paths / 847 pending / 18 fixed / 6 reviewed-clean**.
#434 stays open for integration/review. #433 still needs the focused screenshot
acceptance and other previously recorded follow-ups; no release gate is closed
by this parser fix. Evidence is under
`.worktrees/release-evidence/cfd-mesh-parser434-bounds-20260908/`.

## Mesh ownership review and final cleanup (#435) — 2026-09-08

Two test-first regressions found that preview preparation could leave its owned
directory behind if final worker cleanup failed, or return an artifact when
cancellation arrived during that cleanup. The helper now finishes disposal
inside its file-cleanup guard and rechecks cancellation before transferring the
artifact/release handle. Both failure paths remove unpublished files; successful
previews remain reusable. The tests use controlled disposal failure/delay after
real private parsing, not an actual worker crash. Baseline: **4 pass / 2 fail**.

The filesystem review also verifies private preview directories and mode-0600
copies on Linux, refusal of source/destination symlinks, and preservation of
source bytes and unrelated links. Full source inspection and caller tracing are
recorded for six paths in the [ownership review](../security/mesh-file-ownership-2026-09.md).
Inventory is **871 paths / 841 pending / 18 fixed / 12 reviewed-clean**. Parser,
worker, loader, preparation and store files still need their wider reviews.

Final verification: **230 pass, 0 fail**, 3,118 assertions across 11 affected
files, including worker loading, solver preparations, case ownership, store
lifetimes and 22 security inventory checks. TypeScript and focused Biome pass.
All owned command groups have exited. No TUI window, screenshots, native solver
or meshing job was started, and no user application state was used.

#435 remains open for integration/review; no release gate or #433 screenshot
acceptance is closed by this checkpoint. Evidence is retained under
`.worktrees/release-evidence/cfd-mesh-ownership435-20260908/`.

## Large-mesh memory acceptance and reclamation (#436) — 2026-09-08

The existing 359,493-cell native mesh and a deterministic valid million-cell
prism fixture pass cold/warm loading, three context replacements, invalidation,
cancellation, recovery and disposal under verified two-CPU / 2 GiB / zero-swap
cgroups. The synthetic fixture contains 1,003,002 nodes and 3,003,000 elements
in 147,346,523 bytes; it is a capacity test, not an aerodynamic case. Neither
process records a memory-limit hit or OOM. Actual topology and file digests are
preserved throughout.

Idle follow-up corrected the initial memory interpretation: the baseline's
immediate ~1.5 GiB RSS falls to ~302 MiB within one second automatically. A
scoped worker collection on large-read/cache release reduces comparable idle
RSS to ~222 MiB at one and five seconds, with 4.5 ms disposal. Collection runs
on the worker, outside the warm-load path; live cache owners and transferred
caller arrays remain intact. No main-thread collection is added to AeroTUI.

Final source measurements: native **1.393 s cold / 66.5 ms warm**, peak 809.7 MiB;
million-cell **2.931 s / 143.0 ms**, peak 1,747.6 MiB. Cancellation acknowledges
about 1.0 / 1.4 ms after its 250 ms request; largest heartbeat gaps are 13.5 /
20.9 ms. The compiled worker loads the same capacity fixture outside the checkout
with no Bun on PATH, and reaches 130.5 MiB RSS after five idle seconds. Compiled
and source startup footprints differ, so only the source runs establish the
before/after comparison. Full-TUI and native-solver memory are not measured here.

**244 affected checks pass, 0 fail**, with 3,244 assertions across 12 files.
TypeScript and focused Biome pass. The full source audit remains open:
**871 paths / 841 pending / 18 fixed / 12 reviewed-clean**. No TUI window,
screenshots, native meshing or solver job was started. The synthetic mesh is
removed after verification; owned processes and transient scopes have exited.
Scripts, exact results and receipts are retained under
`.worktrees/release-evidence/cfd-mesh-memory436-20260908/`.

#436 remains open for integration/review and native platform acceptance. No
claim is made that this closes adversarial parsing, full-TUI, student trial or
CFD qualification gates.

## Mesh viewer status and tail-cap diagnosis (#433/#432) — 2026-09-08

Checked both worktrees: `main` remains at `143edfef`, while the release worktree
through `a0e57f90` includes the requested mesh viewer, asynchronous loading and
caching, exact inspected-mesh reuse, cleanup fixes and large-mesh resource checks.
#433 already tracks the feature; its status now distinguishes the local
implementation from pending integration, desktop/platform and student acceptance.
The current generator/viewer handles 2D low-speed airfoil sections. Saved-case
mesh/geometry provenance and other preview generators remain incomplete.

Read-only inspection of the rejected native tail mesh identifies the direction
of its worst size jump: cell 157351 is a long thin quadrilateral, and neighbouring
triangle 347448 is 1,127.17 times smaller. Their common in-plane edge is 1.664 µm;
the quadrilateral's equivalent normal width is 735 µm and the triangle altitude
is 1.304 µm. All five largest jumps have the same large-quad/small-triangle
direction. Refining the exterior triangles alone is therefore not a credible
repair. The next topology candidate must grade the tail cells themselves or
replace the transition, preserving the existing geometry and quality screens.

An actual polygon-edge plot was inspected; seven native mesh/field inputs match
the previous archive's SHA-256 entries. The bounded diagnostic process exited
successfully and its group is gone. No mesher, solver or TUI was started and no
production code changed, so no UI regression run was needed. Exact coordinates,
script, plot, conclusion and receipts are retained under
`.worktrees/release-evidence/cfd-mesh432-cap-inspection-20260908/`. #432 and CFD
qualification remain open; this establishes the defect's geometry, not a fix.

## Uniform tail-coordinate grading rejected (#432) — 2026-09-08

Tested one fixed cubic map of the retained tail mesh's final 0.018 chord. It
shortens streamwise intervals to the scale of the existing cap triangles while
preserving all airfoil/farfield nodes, y/z coordinates and connectivity. The
351,409-cell candidate changes 5,628 nodes; all 11 original geometry/mesh/solver
inputs match their retained hashes before and after the check.

The original worst pair's volume ratio improves from **1,127.17 to 1.91706**.
However, applying the same shortening to taller outer rows creates 42 faces above
70° non-orthogonality (maximum **89.499583°**) and 18 excessive-aspect-ratio cells.
The production conversion gate rejects it. The maximum affine reconstruction
error worsens from **1.313410 to 62.972966** near (1.031339,-0.027338); the original
cap triangle itself still exceeds the 0.2 screen. Inner-region screens pass, but
the outer junction and tail-end screens fail. Wall geometry measurements are
unchanged. No candidate is promoted and no CFD solver runs.

A direct face-normal/cell-centre calculation matches the native worst angle
within 5.9e-10°. Actual computational-edge plots were inspected and show where
the uniform shortening compresses outer rows and neighbouring triangles. This
rules out repeating the same coordinate map; the next transition must account
for varying normal cell heights as well as streamwise spacing.

Five bounded stages use verified two-CPU / 2 GiB / zero-swap scopes. The native
conversion failure is retained alongside the successful static affine and
geometry diagnostics. All owned process groups and scopes have exited. No TUI
or UI regression test was needed. Scripts, frozen plan, candidate mesh/fields,
logs, plot, hashes and receipts are retained in
`.worktrees/release-evidence/cfd-mesh432-tail-grade-20260908/`. Production code,
solver defaults and qualification remain unchanged; #432 remains open.

## Replacement wake-block prototype and full roadmap status — 2026-09-08

#432 now has a conforming replacement-wake prototype that preserves all 153,700
original body wall-layer cells and 3,074 airfoil edges. It adds a 20,000-cell
gradual wake and remeshes the exterior, producing 385,632 cells. Construction
takes 11.471 s; native conversion/checking takes 20.789 s and passes, with maximum
non-orthogonality 45.332657° and skewness 0.510064. Whole-mesh adjacent-volume ratio
improves from 1,127.17 to 23.81. No production generator or solver default changes.

The stricter reconstruction screens still fail: four inner wake quads exceed
0.2 error, while the original outer-junction and new-cap maxima lie in triangles.
The largest remaining size jump is at the body-layer/exterior interface; the
whole-mesh affine maximum is 1.056815 near the leading edge. The unchanged
criteria and full region/type breakdown are in the surface assessment. No CFD
solve follows this incomplete result.

The real preview parser reproduces native grading and centres on this new mesh.
Model, trailing-edge, cap and worst-cell polygon-edge plots were inspected.
The seven bounded stages finish under verified two-CPU / 2 GiB / zero-swap limits;
owned groups/scopes are closed. Evidence is retained under
`.worktrees/release-evidence/cfd-mesh432-wake-block-20260908/`. No TUI opened.

The owner's full status request also prompted a roadmap reconciliation. Its
milestone table now distinguishes local implementation from remaining acceptance,
and R7 records the latest historical full-suite result (4,027 pass, 105 optional
skips at `ddd9ee87`). Current source still has zero qualified CFD entries and
871 security inventory paths / 841 pending / 18 fixed / 12 reviewed-clean.
#426 still records zero student trials. Native Windows/macOS/ARM acceptance,
remaining installation routes, all-tab/upgrade/soak checks, supply-chain/signing
work and final integration remain open. This is a development candidate, not a
completed release candidate; publication remains a separate authorized gate.

## Integrated development merge and CI repairs (#438/#440/#441) — 2026-09-11

PR #437 merged into main at `c02c6c1fc7195e07e9d1b36c968d6fdde6ee0a22`
on September 8 at the owner's wrap-up deadline. Its latest CI run
[34288565655](https://github.com/sebishogun/Aerotui/actions/runs/34288565655)
passed frozen installation, audit, terminal protocol, typecheck and lint, then
reported 13 failures before cancellation. The complete suite and subsequent
installer/build stages did not pass. #440 retains that integration blocker;
the historical 4,027-test success used an older revision and a 60-second test
timeout. It is not evidence of current default-timeout CI acceptance.

After reboot, work resumed from the integrated commit on
`fix/integrated-ci-440` in `.worktrees/full-release`. Three controlled comparisons
use the actual affected components and production implementations:

- Browser fixtures repeatedly seeded the full UIUC catalogue inside each
  five-second interaction test. A timeout allowed the next reset to close the
  database while the prior asynchronous seed still used it (`Statement has
  finalized` in CI). Each browser file now seeds its own real catalogue once in
  a bounded 60-second setup hook, preserves per-action store/renderer resets,
  waits for setup to settle before closing, restores the previous directory
  setting and removes only its owned database directory. A controlled six-second
  asset read makes the old resize test time out; the new test passes and leaves
  no owned database directory. Interaction deadlines are unchanged.
- The progressing-body fixture used 41 delayed chunks. Extending each 20 ms
  callback to 200 ms still respects the 500 ms idle window but makes the old
  fixture exceed its five-second hard deadline. The replacement produces chunks
  for one elapsed second and then sends the real JSON response. The same control
  fails before (5.01 s test) and passes after (1.01 s), while still asserting total
  duration exceeds the idle window. Production hard/idle timeouts are unchanged.
- The abort-tree fixture waited 60 ms before cancellation, which could precede
  installation of its descendant's TERM trap. It now waits for a ready marker
  written after the trap, aborts the real provider, waits for the kill marker,
  and drains/removes its owned resources in `finally`. Injecting 200 ms startup
  delay reproduces the old failure and passes the corrected opencode test.
  These controls establish fixture sensitivity; they do not claim a production
  cancellation or streaming implementation defect.

The latest native nightly
[34575292908](https://github.com/sebishogun/Aerotui/actions/runs/34575292908)
also failed postinstall cleanup in both jobs after native compilation succeeded.
Unlike normal CI, both nightly containers omitted Docker init. Using the actual
native command runner with a shell/sleep descendant reproduces its cleanup error
without init (exit 1, 2.67 s) and succeeds with init (exit 0, 1.05 s). #441 adds
`options: --init` to both jobs and asserts it in the existing workflow contract;
native group-cleanup enforcement stays intact. Both controlled containers were
removed. Full native nightly acceptance remains required.

Focused validation: **55 pass, 0 fail** across the six browser/AI/workflow files
in an isolated Bun 1.3.14 container (two CPUs, 4 GiB, no swap, 16.28 s).
The security contract additionally caught stale expected overrides after #438's
already-merged XML/ZIP dependency fixes. Updating the explicit version and lock
markers produces **22 pass, 0 fail**. Typecheck, lint and whitespace checks pass.
The new fixture is tracked as pending in the security inventory:
**872 paths / 842 pending / 18 fixed / 12 reviewed-clean**.

Scripts, before/after logs, receipts and source diff are retained under
`.worktrees/release-evidence/integrated-ci440-20260911/`. All focused containers
exited and were removed. No production UI or solver code changed and no TUI
window or screenshot run was started. The next gate is one complete CI run on
this candidate, including installer/build stages; #440, #441 and the remaining
release milestones stay open until their respective acceptance completes.

### Full-process timing follow-up on the integrated candidate (#440)

PR [#442](https://github.com/sebishogun/Aerotui/pull/442) tests commit `fe54f136`
in [CI 34591610363](https://github.com/sebishogun/Aerotui/actions/runs/34591610363).
Fresh installation, audit, terminal input, typecheck and lint pass. The original
browser, progressing chat and established process-tree checks pass in the full
run. The complete suite finishes with **4,152 pass, 116 optional skips and
13 fail** across 316 files in 1,273.92 s. Later checks expose long UI journeys
exceeding the default five-second test deadline and further timing-sensitive
subprocess/AI failures. Installer/build stages are skipped after this failure.

The mesh-preview journey timeout also lets its unfinished continuation interfere
with the next terminal-size case. Three complete journeys (mesh interactions,
all four exercise paths, and Help navigation in both directions) now have explicit
30-second integration deadlines. Their individual OpenTUI flushes retain their
bounded frame waits and every action/assertion remains. A controlled 300 ms delay
per settle reproduces all three old timeouts and passes each revised journey;
the complete three files pass **32 tests, 0 failures**, in 11.63 s.

At the same four-CPU / 16 GiB / zero-swap limits, the later five failing
subprocess/AI files pass **54 tests, 0 failures**, in 16.74 s together in a fresh
process, without further changes to those files. The long-lived full-run Bun
process reaches 11,431,920 KiB resident memory; cgroup memory-limit and OOM event
counters remain zero and no extra test child is present at that observation.
This is consistent with accumulated test-process state affecting timer scheduling;
it does not prove a production application timing defect or a specific GC bug.

The follow-up CI command runs all eight built-in Bun shards sequentially, starting
a fresh process for each group and collecting failure status across every group.
Global five-second test deadlines and coverage remain enabled; coverage directories
are separate per shard. The complete test step has a 30-minute ceiling. No tests
are filtered, skipped, retried or removed by this change. Workflow contracts,
typecheck, lint and whitespace checks pass; full sharded CI acceptance is pending.
The original run's container is removed by Actions. Logs, controlled comparisons,
resource observations and source diff are retained under
`.worktrees/release-evidence/integrated-ci440-followup-20260911/`.
The real XFOIL/NeuralFoil nightly run
[34592141088](https://github.com/sebishogun/Aerotui/actions/runs/34592141088)
is separately testing the native init fix at `fe54f136`; its acceptance is pending.

### Wake-spacing diagnostic after reboot (#432)

One fixed logarithmic normal-height law improves the inner trailing-edge affine
screen from 0.226779 to 0.046174, with adjacent-volume ratio 1.177527. The whole
380,434-cell candidate is rejected: its remeshed exterior has four faces above
70 degrees (maximum 78.440401), and outer reconstruction/gradation screens still
fail. The unchanged body cells and physical boundary retain their geometry.
Actual polygon inspection locates all four failed faces between exterior
triangles near the leading edge; the production preview parser independently
reproduces the native maximum.

Construction and native checking are followed only by static mesh diagnostics,
not a physical CFD solve. No production mesher, solver default, support tuple or
UI changes. All six bounded stages and owned groups/scopes exit; 85 checksummed
files retain the frozen plan, source hashes, failed conversion, metrics, plot and
cleanup in `.worktrees/release-evidence/cfd-mesh432-log-heights-20260911/`.
Issue #432 and the [surface assessment](../architecture/cfd-surface-assessment.md)
record the remaining body/wake-to-exterior join as the next repair.

### Real native jobs: engine checks pass; Python prerequisite repaired (#443)

Nightly run 34592141088 at `fe54f136` gets both jobs through native installation
with init enabled. Its managed NeuralFoil installation, default-engine bridge
analysis, script lint and completion job passes. All ten real XFOIL checks also
pass, including viscous/inviscid points, polar, Cp, boundary layer, hinge moment,
long paths and TUI engine selection. The XFOIL job as a whole reports **134 pass,
150 optional skips and 5 fail** in 24.74 s: its system package list lacks Python,
which the native process cleanup fixtures require. Four fail with executable
not found; the fifth cannot produce its Python child PID marker.

Issue #443 tracks the missing prerequisite and selective native reruns. The
XFOIL container now installs Python explicitly. Manual dispatch can choose all,
XFOIL or installers; scheduled and default manual runs still select both. The
affected native job can therefore be rechecked without repeating the passing
NeuralFoil installation. Acceptance of this follow-up is pending. Sharded CI
34593697669 at `971bd7c0` was cancelled during preparation to supersede it with
the complete prerequisite fix; it is not a test result or accepted gate.

### Complete sharded baseline and final contract correction (#440)

CI [34594243308](https://github.com/sebishogun/Aerotui/actions/runs/34594243308)
at `0b46cdc5` completes all eight shards: **4,164 pass, 116 optional skips and
one fail**, totaling 4,281 tests across the same 316 files. Reported shard times
sum to **482.50 s**, versus 1,273.92 s for the single-process baseline. Both test
stages use four CPUs / 16 GiB / zero swap. This compares test execution, not
application startup or total build time. The earlier timing failures do not recur.

The sole failure is a stale CLI build-contract regex requiring the test command
immediately after a one-line YAML `run:`. It now inspects the named Test step and
accepts the isolated command in its multiline shard loop. The complete owning
file passes four tests with one optional compiled-binary skip; typecheck, lint
and whitespace checks pass. Installer/build stages were not reached in the failed
CI run. The queued targeted XFOIL run 34594283128 was cancelled before execution
because it includes this same contract, and will be superseded with the fix.
Full current-head CI and targeted native acceptance remain required.

### Native acceptance and the remaining stdin fixture (#440/#441/#443)

CI [34595283853](https://github.com/sebishogun/Aerotui/actions/runs/34595283853)
at `d0c49444` completes all eight shards with **4,164 pass, 116 optional skips
and one fail**. The build-contract correction passes. The sole recurring
failure is the early-stdin-close fixture: the command is terminated at its
three-second timeout instead of receiving an input-write error. Installer and
compiled-binary stages remain unaccepted because the test stage fails.

A separate clean Bun 1.3.14 container reproduces this without the suite:
6/20 immediate-close attempts report stdin `finish`/`close` without an error and
therefore time out; the other 14 emit EPIPE and terminate immediately. Splitting
write and end does not fix it (16/20 timeouts), so that proposed production
change was rejected. A child that consumes one byte before closing instead
reports EPIPE in all 12 checks; explicitly waiting for a closed-reader marker
also does so in 12/12. This implicates ordering around early closure, not a
proven heap or GC cause. The fixture now consumes one byte before closing,
retaining the input-failure and no-timeout assertions without a timed sleep
handshake. Production runner behaviour and its timeout stay unchanged. Its
complete owning file passes **25 tests, zero failures** in 7.10 s; typecheck,
lint and whitespace checks pass. Probe scripts, event logs and candidate results
are retained in the integrated-ci440 evidence directories.

Targeted nightly [34595331298](https://github.com/sebishogun/Aerotui/actions/runs/34595331298)
at `d0c49444` **passes**: **188 pass, 101 optional skips, zero failures**, 289
tests across 28 files in 31.13 s. Native installation, all real XFOIL cases and
the Python process-lifecycle fixtures complete successfully with Docker init.
This job used four CPUs / 16 GiB / zero swap. Its installer sibling is deliberately
skipped by `target=xfoil`; the managed NeuralFoil installation and analysis job
already passed at `fe54f136` in run 34592141088. The remaining stdin fixture is
outside this job's selection and does not change its production source or
workflow. Full CI with the fixture correction remains required before PR #442
can leave draft. No desktop TUI or screenshots were opened for these changes.

### Full integration gate accepted and merged (#442)

CI [34596599362](https://github.com/sebishogun/Aerotui/actions/runs/34596599362)
at `ab4b51cb` **passes every stage**. The eight test processes report **4,165
pass, 116 optional skips and zero failures**, 4,281 tests across 316 files,
with reported test times totaling 494.49 s. Frozen install, dependency audit,
typecheck, lint, terminal-input protocol, reproducibility-verifier tests,
installer tests, PowerShell artifact checks on Linux, compilation and the final
binary stage all pass. Compiled checks include five CLI contracts, two actual
MCP server cases, PTY startup/cleanup and native installer smoke. The smoke's
candidate and previous executable are both version 0.7.2; actual prior-version
upgrade acceptance remains open.

PR #442 merges at **2026-09-11 12:13:42 UTC** as `cdc46bc4`. Its tree
`10b06acb3029e1699909154e7711bcb81b293eeb` matches the accepted candidate exactly;
the primary checkout is fast-forwarded. Issues #438, #439, #440, #441 and #443
close with this full gate and the separate real native evidence. The automatic
main-branch rerun [34597841560](https://github.com/sebishogun/Aerotui/actions/runs/34597841560)
also passes every stage, including 4,165 tests, 116 optional skips and zero
failures; its logs are retained in `integrated-ci440-main-20260911/`.

The source revisions, full logs, native acceptance, issue closure records,
resource limits and merge receipt are retained under
`.worktrees/release-evidence/integrated-ci440-accepted-20260911/` (23 checksummed
files). The CFD cache follow-up confirms setup/file identity and cross-process
invalidation, including failed installations; it is read-only and does not
promote a broader security-audit status. No desktop TUI opened. CFD mesh and
scientific qualification, native non-Linux acceptance, actual upgrades, the wider
source/supply-chain audit and student trials remain required.

### Outer mesh checkpoint and requested stop (#432)

The fixed quad-oriented exterior candidate preserves the previous logarithmic
body/wake block exactly and reduces total cells from 380,434 to 257,527. Native
conversion passes at 58.802886 degrees maximum non-orthogonality and 1.185466
skewness. All five focused grading ratios pass, but reconstruction still fails
in four regions: junction 0.278656, former tail end 0.275365, extended wake
0.656128 and new cap 0.581097 (unchanged limit 0.2). Inner reconstruction remains
0.046174. Whole-mesh ratio/error maxima are 27.388236 / 0.865254.

The [surface assessment](../architecture/cfd-surface-assessment.md) records the
boundary measurements, method, full results and actual inspected polygons. The
frozen candidate, native fields, scripts, hashes and cleanup receipts are retained
at `.worktrees/release-evidence/cfd-mesh432-quad-exterior-20260911/`. An initial
diagnostic selected a Python shim without NumPy; it exited cleanly, and explicit
`/usr/bin/python3` with the existing NumPy/Gmsh installation completed the work.
The subsequent numerical stages are bounded to two CPUs / 2 GiB / zero swap.

The owner asked to stop at a mergeable checkpoint. This completes the current
diagnostic and preserves its rejected verdict; no further candidate, physical
flow solve, production default change or desktop TUI is started. #432 and the
full release goal remain incomplete. Resume from the measured interface
reconstruction defect, not another solver-default or wake-law sweep.

## 2026-11-15 — Recover the full-release program and refresh release blockers

The owner requested continued full production/public-release readiness, including
recovery of the previously selected metrics and OpenTUI-guided interface bug
research. The existing R0–R12 scope remains unchanged; publication itself remains
a separate authorization.

### Prior agents and handoff

| Agent environment | Project-scoped evidence |
|---|---|
| Claude Code | Earlier Git commits, including `3284a95b` and `0436d613`, carry Claude co-author trailers; the local AeroTUI project memory retains feature/review and terminal-workflow notes. The earlier transcripts are not present in that project directory. |
| OpenCode | Local API lists parent session `ses_03b751e7effepnIxB7vuqEtZpV`, titled “Codebase bug sweep”, spanning August 2–September 3; stored model is OpenAI `gpt-5.6-sol`. Its project-scoped child records include DeepSeek V4 Flash exploration/review and CFD/release work. |
| Codex | Local project metadata identifies thread `01a0741d-cc69-79c1-a4e4-a2209725df9f`, September 6–11, model `gpt-6-astra`, and a second project thread. The final handoff records merged PR #444, passing CI, clean workspaces and stopped development—not release completion. |

The primary checkout starts at `730924ac`; the preserved release checkout starts
at `53da5bbc` on `fix/cfd-outer-join-432`. Both were clean and `git diff --stat main
fix/cfd-outer-join-432` was empty: the different checkpoint commits contain the same
tree, not missing production changes. Existing rejected mesh evidence remains in
`.worktrees/release-evidence/`. Resume #432 from the outer-interface reconstruction
defect recorded above.

### Previously selected readiness metrics

| Gate | Existing acceptance criterion / source |
|---|---|
| Product | All eight tabs plus Learn/help and Structures complete their R7 workflows; TUI/CLI/MCP retain equivalent inputs, engine identity, convergence, ownership, save/reopen/export and cancellation behavior. |
| Terminal | 80×24, 100×30, 120×40 and 160×50; keyboard/mouse/focus, repeated resize, overlays, long paths/Unicode, themes, Kitty/Sixel/text and CPU fallback. Interaction tests and inspected release-binary captures are separate requirements (R6). |
| Performance | Existing targets: startup <500 ms, NeuralFoil single <10 ms, 1,000-point batch <2 s, XFOIL single <100 ms, OpenVSP load <1 s, search <50 ms. R7 requires fresh measurements on named hardware; historical timings are not current acceptance. |
| Low-speed CFD | Matched SA maximum measured y+ ≤1; complete residual/force histories, independently reviewed reference accuracy/uncertainty, grid/geometry sensitivity, repeats, perturbations, negative cases and exact runtime identity. Current OpenFOAM v3 default uses 100-sample windows, p/U/SA limits 1e-5 and CL/CD/CM spans 1e-3/1e-4/1e-3; studies may predeclare stricter windows. Sources: `src/integrations/cfd/openfoam/presets.ts`, wall-resolution contract, R3. |
| Mesh investigation | The retained #432 interface reconstruction screen is ≤0.2, in addition to all native mesh/geometry/gradation gates. A passing generic mesh check alone does not accept the mesh or CFD tuple. |
| CFD scope | Both peer backends and every declared low-speed, transition, compressible and unsteady fidelity need their own supported route/evidence (R3/R4); diagnostic completion never substitutes for qualification. |
| Native / packages | Matching native Linux x64/arm64, macOS x64/arm64 and Windows x64 TUI/CLI/MCP/asset/installer tests, reproducible immutable archives, channel lifecycle, SBOM/provenance and required signing (R8/R10). |
| Reliability | Full isolated source suite with no failures/unhandled errors, explicit optional skips, live integration, actual prior-version data/config upgrades, failure recovery, bounded resources and candidate soak (R7). |
| Security / public CI | Complete inventory with no unexplained pending reviews, dependency/secret/license scans and independent boundary review; untrusted public PRs cannot execute on persistent self-hosted runners (R9/publication checklist). |
| Students | At least five previously untrained participants across advertised platforms; proposed target ≥4/5 complete basic and qualified CFD setup/run/export independently, all five correctly reject deliberately unconverged output. Protocol/sample confirmation and real observed trials remain required (R11/#426). |

These are gate conditions, not a percentage estimate. The 500 ms startup target
is not accepted from one PTY observation.

### Fresh evidence and implemented batch

Host: Linux x64, kernel `7.2.15-2-omarchy`, glibc 2.44, Bun 1.3.14.
Implementation plan: `docs/plans/2026-11-15-release-readiness-resumption.md`.

- Current remote native integration run **43703037877** passes on November 15.
  Qualification run **43710347856** fails before solving because both immutable
  qualification images and Gmsh hashes remain `UNREVIEWED`. This is missing reviewed
  environment configuration, not a fresh numerical solver result.
- Initial `timeout 180s bun audit`: **40 advisories (2 critical, 14 high,
  21 moderate, 3 low)**. These are scanner findings, not 40 demonstrated runtime
  exploits. Targeted upgrades select MCP SDK 1.32.2, Solid 1.9.19, Zod 4.6.7 and
  patched transitive packages. Remove obsolete brace/minimatch overrides rather
  than forcing their old API onto patched Glob 14's dependency graph.
  `bun audit` now reports **No vulnerabilities found**. OpenTUI 0.5.9, native input
  patches, Bun and the SheetJS tarball/integrity remain unchanged.
- Canonical parameter derivation now uses Zod 4's type/definition/description
  representation. Wrapper input types, enums, required/default metadata and
  once-only default-thunk evaluation retain their existing tests. Lazy tool
  argument records now supply an explicit string key schema. **824 tests pass**
  across 55 MCP/CFD/security files after the migration.
- Initial local lint reports **68 errors** from retained ignored evidence.
  A real Biome fixture fails before adding `.worktrees/**` to its ignore list;
  afterward it passes while a negative control still rejects invalid shipped
  `src/` code. The 23-test security document/contract file passes; candidate lint
  checks **695 files**, including when applied from the primary checkout.
  No retained evidence is edited or deleted.
- Initial terminal suite: **1,019 tests / 65 files, zero failures, 132.79 s**.
  Further interaction research finds that the compact CFD Results action list is
  mouse-scrollable but not keyboard-scrollable after engagement. The new regression
  fails with the actual clipped 80×24 frame; the fix routes existing scroll keys
  to the engaged Results scrollbox and retains Main/mesh and overlay ownership.
  **58 affected terminal/catalog tests pass** after the fix. No solver launches.
- Typecheck and lint pass. Frozen dependency installation and Linux x64 compilation
  pass. The executable is `/tmp/opencode/aerotui-readiness-20261115`.
  Compiled acceptance passes **five CLI tests**, **two real MCP server cases**, and
  the isolated PTY first-run/CFD/Help/Ctrl-C/terminal-restoration smoke. PTY first
  chooser output occurs at **497.20 ms** in this one run; that is not a startup
  distribution or cross-platform performance result.
- Generated catalog checks pass: **1,811 runtime assets** and current support
  manifest. Full eight-shard verification is still in progress at this checkpoint.

### Gates still open

There are still **zero qualified CFD tuples**, **842 pending security reviews**
among 872 inventory paths, and **zero recorded student trials**. Keep every
remaining R0–R12 requirement, including the retained #432 repair, managed install
routes, native non-host acceptance, actual upgrades, provenance/signing and soak.
Desktop-control tools are unavailable in this session; focused real-window
capture/resize inspection of the Results fix remains pending. Character-frame
regressions and a compiled PTY smoke do not replace that acceptance.

### Full-suite and installation follow-up

Shards 1, 3, 4, 5 and 6 pass with **670 / 348 / 488 / 579 / 420** tests and
**2 / 5 / 64 / 22 / 4** optional skips respectively. Shard 2 initially reports
585 passes, two optional skips and two failures: its nested native-prerequisite
fixtures expect skipped testcase labels in console output. The local Bun reporter
omits those labels even without `--only-failures`; a real JUnit control preserves
the exact named skip and verdict. The fixture now reads structured skip evidence.
All **11** prerequisite scenarios pass, retaining the nine required missing/
incompatible-tool failures and no-unexpected-solver-execution sentinel.
Corrected shard 2 and the remaining shards still need completion.

The actual candidate also passes native Linux install/repeat/checksum rejection/
repair/catalogue/uninstall checks with student data preserved in a private prefix.
Both installation inputs are the same 0.7.2 binary; this does **not** accept a
prior-version upgrade or distinct-binary rollback. Eight reproducibility-verifier
unit tests pass. Primary `main` remains clean; changes are local to the preserved
release worktree.

Completed raw logs, the failed controls, source diff, binary identity and checksum
index are retained in
`.worktrees/release-evidence/readiness-20261115-50zdb46l/`; later shard results are
being added after completion. A read-only review could not start because its
configured `opencode-go/deepseek-v4-flash` model is unavailable; no independent
review approval is recorded. GitHub's runner API currently lists one online
Linux X64 runner and no other registered matching native targets.

### Complete local source gate

All eight isolated shards now finish: **4,178 pass, 105 optional skips, zero
failures and no unhandled test errors**, 4,283 tests across all 316 files with
256,888 assertions. Their reported durations total **370.96 seconds**; this is
test time, not application performance. Each invocation has a 240-second process
deadline, the default per-test deadlines remain, and the existing 30-second
multi-action journey deadlines remain unchanged. Shard 2 runs once more after
its fixture correction; its failed baseline remains retained, not discarded.
No test is deleted, disabled or filtered out of the shard union.

| Shard | Pass | Optional skip | Fail |
|---|---:|---:|---:|
| 1 | 670 | 2 | 0 |
| 2, corrected prerequisite reporter | 587 | 2 | 0 |
| 3 | 348 | 5 | 0 |
| 4 | 488 | 64 | 0 |
| 5 | 579 | 22 | 0 |
| 6 | 420 | 4 | 0 |
| 7 | 509 | 1 | 0 |
| 8 | 577 | 5 | 0 |

Each uses `timeout 240s bun test --isolate --only-failures --shard N/8` with a
separate coverage directory. `suite-summary.json` and every complete shard log
are retained in the evidence directory above. Bounded typecheck, lint, generated
asset/support drift and dependency audit also pass. The native installer controls
pass 18 tests; archive controls pass 21; macOS command-contract controls run 23
tests with one optional skip. Those macOS controls are not native Mac acceptance.
The reproducibility verifier passes eight tests and focused-window metadata
controls pass two. All four smoke-process cleanup controls leave their owned
descendants absent, including expected startup/cancellation failures.

This accepts the local dependency/lint/schema/keyboard batch at the recorded
working-tree diff, not R3–R12. No remote push, merge, visibility change, release,
package publication, optional solver installation or user configuration change
occurs. The full-release goal remains open.

### #432 resumed: measured face errors and rejected structured transition

The read-only polygon/face audit reproduces the retained native Gauss gradient
to **2.242e-10** relative difference across 257,527 cells. It identifies 2,437
cells with affine error at least 0.2, including 2,064 not directly touching the
preserved block. This rules out repairing only the immediate join.

The owner approved one bounded structured-transition prototype, documented in
`docs/plans/2026-11-15-cfd-structured-transition-design.md`, committed separately
as **26368822**. Prior code repairs remain uncommitted; nothing is pushed/merged.
Its 64-ring geometry and enclosure pass, with all body/wake/wall geometry retained
and all 37,813 conservatively selected near-wake centres enclosed. Ten primitive
controls pass after their retained failing baselines.

The subsequent independent affine/gradation screen **rejects** the 402,436-cell
structured subset before far-exterior remeshing or native conversion. Junction
and tail-end maxima decrease to **0.026332 / 0.034578**; the preserved block has
zero cells at or above 0.2. However, extended-wake/cap maxima are **0.369671**
and volume ratio **12.837158**, above unchanged limits 0.2 / 10. There are 29
focused failures in three cap-adjacent edge columns, where straight continuation
turns roughly 42° per segment and expands a corner sector. The complete subset
still has 128 affine failures. Exact artificial outer values and absence of the
far exterior prevent treating this as complete mesh/native acceptance.

The face audit and structured prototype are retained at
`.worktrees/release-evidence/cfd-mesh432-face-audit-20261115-mlydmprd/` and
`cfd-mesh432-structured-transition-20261115-_hk8bc85/`, including all failed controls,
saved geometry, input hashes, per-stage resource logs and closed-owned-unit checks.
See the surface assessment for the complete metrics and residual locations.
No production mesher/default/support change or flow solve occurs.

Current native discovery finds Foundation **14**, not the retained study's
Foundation **13**. This is recorded with executable hashes, not silently treated
as the same runtime. A passing replacement mesh must receive matching native
quality/static controls and actual bounded flow tests; both solver backends'
full scientific qualification remains required. Flow solving is deferred only
for this rejected geometry, not removed from the release scope.

### Foundation 14 static control and selected redesign direction

An unchanged copy of the retained native manufactured-field diagnostic compiles
against installed Foundation 14 into a private executable. On a private,
byte-identical copy of the 257,527-cell rejected mesh, every internal cell centre,
volume, Gauss gradient and least-squares gradient matches the saved Foundation 13
array with **zero numerical difference**. A deliberately changed gradient is
rejected at 0.004472 relative difference against the fixed 1e-5 limit. Both
service groups exit; retained source/case files remain unchanged.

Evidence, exact source/runtime identities, comparison limits, build-helper
diagnostics and private outputs are retained at
`.worktrees/release-evidence/cfd-native14-static-control-20261115-_9pnjy_u/`.
This is one static compatibility control, not Foundation 14 flow acceptance,
the complete process-mmap identity contract or any qualified configuration.

The owner then selected design work on **multi-block + elliptic construction**
over another local arc-length adjustment. The concrete proposal is
`docs/plans/2026-11-15-cfd-multiblock-elliptic-design.md`; its four inner sections
are measured as 3,074 / 200 / 100 / 200 edges. It preserves the original block
and first collar ring, frees shared seam interiors and replaces the concentrated
corner directions with a smooth enclosing boundary and coupled elliptic solve.
The owner approved the concrete prototype; its design is committed locally as
**e513e535**. The implementation plan is
`docs/plans/2026-11-15-cfd-multiblock-elliptic-plan.md`.

The new frozen experiment directory is
`.worktrees/release-evidence/cfd-mesh432-elliptic-20261115-nfdy5auy/`.
Source hashes, four-section indices, circle radius, line-relaxation policy,
continuation/iteration limits and acceptance gates are recorded before kernel
implementation. Eight synthetic kernel controls currently fail as expected
because the kernel does not yet exist; the red baseline and exact CLI/raw-array
protocol are retained. No elliptic candidate, native acceptance or flow result
is claimed from this planning checkpoint.

### Four-block elliptic execution and independent review

The kernel and preparation are now implemented outside the production graph.
Fifteen kernel controls and five preparation controls pass. Independent
`performance-review` session `ses_e1ea2f5ebffeoLJm76jIx1SRfp` reviews the actual
code and rechecks the fixes to three medium findings; no cyclic-correction or
mixed-stencil algebra defect is found. Its two later diagnostic edge cases also
have red/green tests. This is a scoped diagnostic review, not full release approval.

The fixed full-size synthetic ABBA control produces byte-identical coordinate
outputs. Baseline/fixed two-sample medians for 100 iterations are
1.266616 / 1.041030 seconds. The one real retained-grid invocation then rejects
after **167 iterations**, at **29.931640625%** of boundary continuation. The
minimum permitted backtracking factor still produces a negative Jacobian in
one outermost lower-cap quad. All fixed/source/prepared coordinates remain
unchanged where required; owned execution terminates and its service is inactive.

The detailed surface assessment and
`cfd-mesh432-elliptic-20261115-nfdy5auy/rejection-assessment.json` retain the
residual, failing polygon and actual inspected plot. Boundary diagnostics
identify a nonconvex intermediate homotopy and rule out radial projection about
(0.5,0), or simply deferring relaxation, as valid shortcuts. No acceptance limit, physical
mesh/default/support tuple or solver setting is changed.

The approved experiment is complete **as a rejection**, not a mesh repair.
Positive initialization/boundary-path design remains before a subsequent
candidate. Full exterior/native mesh acceptance and actual bounded flow
qualification remain open; no physical solve follows this failed geometry.

### Read-only boundary feasibility after the elliptic rejection

`cfd-mesh432-boundary-investigation-20261115-ztono3tr` retains new geometry
analysis, not another candidate. The fixed first ring admits no visibility
centre: three edge constraints give an exact rational positive-weight
contradiction. However, the existing outer seed has a visibility centre near
(1.75656,0), and the prescribed circle target has the same positive angular
ordering about it. The old 92 reversed increments were measured about (0.5,0);
they do not prohibit using this different centre for outer-boundary motion.

The proposed two-stage path expands outward onto the same circle and then
redistributes nodes monotonically to the same exact target. Stage 1 inherits
the existing seed's complete focused-box enclosure by nesting. Stage 2 has
a conservative disk radius 1.396338879 versus the focused box's radius bound
1.123610253. Independent review in session `ses_e1ea2f5ebffeoLJm76jIx1SRfp`
recomputes the input identities, exact obstruction and bounds; it finds no
boundary-level mathematical defect requiring a topology redesign.

The investigation note specifies compatible angle lifts, stage scheduling,
incremental prediction, metric invalidation, shared budgets and required
negative controls for owner consideration. No new candidate or replacement
experiment is approved or executed. Original input/evidence hashes remain
unchanged; full interior, mesh, native, physical-flow and R0–R12 acceptance
remain open.

Ordinary native cases2/3/15/16 pass once: actual root127/127/126/127, original
errno2/13/22/2, reported4/4/4/0bytes. Frozen decoder accepts each prescribed
boundary; all have consuming wait/ECHILD/adopted0/three EOFs and unchanged pins.
Parent cross-checks11source/frozen pins,112evidence files and18artifact copies.
The unit is retired (80ms/46.6MiB/no swap). First contained STOP+ENOENT
old-source collision red is active; native behavior remains unrepaired.

First actual contained STOP+ENOENT red is retained once: helper0 after actual
root127, native/outer ECHILD, adopted0 and three EOFs. Release completes1ms
after STOP. Raw ready+settled(stop,127) without started is rejected by the
unchanged decoder at the exact root-status rule; owner1 is expected and kept.
Capture3.804ms; unit retired,11source/frozen pins/18artifacts unchanged. Parent
cross-checks raw bytes and replays stored receipts without a native repeat.
Independent evidence review and remaining held/malformed/drain/late controls
are next; no native behavioral repair has begun.

Independent review clears only the genuine finite case4 old-behavior red.
External-directory access was denied, then an85-file workspace evidence copy
enabled source/raw-record/runner inspection without a native repeat. Remaining
ten old-source cases are active in held, malformed/drain and late-cleanup
batches. Native main and all test inputs remain unchanged; repair is still
gated on the remaining results and evidence review.

All16 old-source cases now have retained outcomes:6preservation controls and
10defect reds, without repetition. Remaining held cases preserve STOP/timeout
and actual127/126; oversized-first exposes false started, split preserves4/1/
EOF and actual127, drain control exposes the final transport/drained:false
invalid tuple despite helper70. Late cleanup retains only cleanup-failed, then
actual retirement. All new cases have actual consuming waits/ECHILD/adopted0/
three EOFs/no errors/backstop. Parent raw audit matches11pins/18artifacts; all
three units retire. Full evidence and the minimal repair/control draft are
awaiting independent review before any native code edit.

### Owner-approved two-stage replacement result

The owner approves the proposed replacement, recorded in design commit954ab387
and `docs/plans/2026-11-15-cfd-two-stage-boundary-plan.md`. The user also requests
switching away from unavailable DeepSeek; the working `performance-review`
session `ses_e1ea2f5ebffeoLJm76jIx1SRfp` reviews this implementation and subsequent
fixes. No global agent/plugin configuration is rewritten. The broader dependency
review attempted through `general` still has no result from its unavailable
configured model; the scoped mesh review does not close that security gate.

New evidence `cfd-mesh432-two-stage-20261115-i0yjppde` preserves the original
positive seed and exact target. **17 boundary/shared-budget tests, 15 retained
kernel tests and six preparation tests pass**, with red baselines and reviewed
junction-failure/off-centre coverage. Nine independent boundary-only samples
pass after replacing accumulated angle sums with direct measured-angle lifting.
The failed comparison and original source/binary remain retained.

The one actual run rejects: **381 iterations, 24 accepted steps**, stopping in
stage1at **0.687652587890625**. It takes **3.734seconds /28MiB**; stage2 is never
entered. An outermost lower-cap quad at radial cell63/source edge3242 would fold
at the minimum permitted damping. Independent residual **2.5047572203e-4** fails
the unchanged <1e-9 criterion; fixed/source/prepared inputs stay unchanged.
The inspected actual polygon/grid plot and `grid-assessment.json` retain the
failure. The owned service is inactive.

This replacement experiment is complete **as a rejection**, not a mesh repair.
No fourth candidate or parameter retry is authorized by that execution; native
conversion and physical flow do not follow the rejected interior. The next
scientific design must address cap/interior deformation rather than treating a
valid outer boundary as sufficient. Full R0–R12 acceptance remains open.

## 2026-11-16 — cap diagnosis and completed security controls

### Read-only cap/interior assessment (#432)

Saved arrays from the seed and two rejected elliptic runs show the inherited
cap fan concentrates distortion at the outermost layer. The largest cap-adjacent
edge-length jump is **59.656** in the seed and **77.136** at the stopped two-stage
boundary, versus **2.058** at the unchanged final target. Ring63 has already
redistributed to **2.007**. The stage1 boundary retains its **24.9325° / 28.2427°**
cap gaps; stage2 redistribution never starts. These are edge/angle diagnostics,
not replacements for the volume-ratio or affine-error gates.

The four boundary-section labels still share one periodic **3,574×64**
tensor-product lattice; they do not create independently fitted corner patches.
The [architecture assessment](../plans/2026-11-16-cfd-cap-interior-assessment.md)
compares fresh cap/collar patches with injectivity-constrained interior mapping.
It does not prove either will work or approve a fourth candidate. No new mesh,
native conversion or physical-flow experiment is run.
Evidence: `cfd-mesh432-cap-architecture-20261115-gocydkri/cap-spacing.json`.

### Dependency review and two secret-scan triages (R9)

The working reviewer now completes the previously missing independent
dependency/MCP migration review, session `ses_e1e5c9dd8ffeq05zKWrNT2ZlNO`.
No newly introduced blocking production defect is confirmed in the six-file
diff against `954ab387`. Parent probes reproduce the pre-existing nullable/catch
metadata issue (absent from all current production schemas) and Glob 14's
unsupported Babel explicit-`root` configuration (not used by the owned
`resolvePath`-only transform). Fresh dependency audit has zero advisories; Biome
remains the only blocked lifecycle script. Native behavior and validation
CPU/allocation deltas are not accepted by that review.

Pinned, redacted Gitleaks covers **1,074 all-ref commits / ~177.19 MB**, and a
separate **3,138-file / 39,425,168-byte** candidate snapshot. Both exit **1**
with two candidates each. Exact-source triage disproves all four occurrences:
the static Help keybinding label or its ledger quotation, not credentials.
There are **zero untriaged candidates**, with no suppression/allowlist added.
The candidate manifest is point-in-time before subsequent ledger edits.

Four completely inspected Help/keyboard source/test paths move to
`reviewed-clean`: `HelpOverlay.tsx`, `useGuardedKeyboard.ts`,
`help-overlay.test.ts` and `help-overlay-layout.test.tsx` under their existing
source/test directories. The existing private-home headless controls pass
**26 tests / 174 assertions / zero failures**. The exact two JUnit file identities,
four source hashes, infrastructure failures and three inactive service states
are retained. No passing Help test or CFD experiment is repeated.

| Evidence under `.worktrees/release-evidence/` | Scope |
|---|---|
| `dependency-review-20261115-cvk319o7/` | Independent review, parent reachability probes, audit/trust logs and reviewed diff/hash identities |
| `secret-history-20261116-16fbkwh0/` | All-ref redacted scan, fingerprints and individual disproof |
| `secret-candidate-20261116-01zybkhq/` | Candidate snapshot/hash manifest, redacted scan and individual disproof |
| `help-security-audit-20261116-d3hplpih/` | Four-file review, headless controls, JUnit and cleanup receipts |

The [audit ledger](../security/audit-2026-09.md) retains exact scope and limits.
Inventory is now **872 paths / 838 pending / 18 fixed / 16 reviewed-clean**.
`appStore.ts` and broader TUI paths remain pending. Public self-hosted runner
safety, license/source audit, installations/upgrades/soak, five native targets,
real terminal acceptance, numerical qualification and student trials remain
open. No merge, push or publication is performed.

Integration verification: **59 documentation/inventory tests pass, zero fail,
2,274 assertions** in the private-home bounded service. All **36 evidence
checksums** across the six new evidence directories pass; 12 saved cap arrays
and ten reviewed source/test file identities remain unchanged. All 3,138 snapshot
files match their captured hashes; only the three declared ledger/inventory
paths differ afterward. `git diff --check` passes. Exact receipt and cleanup
details: `security-ledger-integration-20261116-zpagh7xb/`.

## 2026-11-16 — published-build replacement and Vault reopening

### Actual published input and native lifecycle (R2/R7/R10)

The official `v0.7.2` Linux x64 asset is available: release371082720,
asset515812261, **148,717,412 bytes**, API SHA-256
`3466aafc58be707ab87e64913507aebdde0e3c37d8817cad7fa9861d603c8abd`.
The bounded GitHub CLI download matches that size and digest before execution.
Its version/help probes pass under a private HOME, empty inherited environment,
two CPUs /2 GiB /no swap and process deadlines. The locally associated tag points
to `2b9c335b728f77ddeda1ea1b782e30f959b8c2bc`; the API digest establishes the
selected asset bytes, not an independently reproduced source-to-binary build.

The unchanged native-installer smoke now runs against those published bytes and
the current development executable
`d82083c37c5dade44184c9858c6f8c4d684fcc529411ec08f5abcdaf8aef7dfb`.
Real install/replacement, idempotency, rollback, catalogue search, checksum
rejection, repair and uninstall pass with the student-data sentinel preserved.
This is a **distinct-byte published-build replacement**, not a fabricated version
increment: both programs report0.7.2. Runtime is2.725seconds, peak526.6MiB in that
one bounded host run; neither number is a general performance guarantee.

### Published-format Vault data through real activation and rollback

The published binary's actual MCP handler creates a three-point synthetic polar
fixture, Unicode notes and tags in a private explicitly selected Vault path with
spaces/apostrophe/Greek characters. Synthetic points exercise serialization only;
the old handler's stored source label is not evidence of a real solver run.

The six generated Vault files, **33,532 bytes**, are copied and hashed before
the new executable opens them. The real installer then activates the development
candidate. Its actual MCP list/get/CSV export returns the same ID, metadata,
points and exact export content. Real installer rollback restores the published
binary hash; its MCP handlers reopen/list/export the same saved data. Uninstall
removes the managed binaries but preserves every Vault file. All **six files
remain byte-identical** throughout; export SHA-256 is
`edab479da3e56c2536ba1a197caf5a6e89cab5045e5b4a75b62c0dd95ed5d47d`.

The first protocol driver assumed lazy `execute_tool`, which the published
binary does not expose by default. Its failed response/driver are retained; no
save handler ran. The corrected driver discovers `tools/list` before dispatch:
both actual default catalogues here expose eager tools. No application source
change or handler bypass is used. All six activation/reopen/rollback/uninstall
steps then exit zero; each owned service is inactive.

Evidence: `.worktrees/release-evidence/published-upgrade-20261116-qwsvoh2g/`.
It retains the frozen protocol, asset metadata/download, hashes, startup and
lifecycle logs, original data backup, exact MCP transcripts, exports and cleanup.
No published binary is rebuilt or patched.

This accepts the **scoped explicit-Vault published-format reopening and raw
installer rollback** on the current Linux x64 host, not R7/R10 in full. Default
legacy-path migration, SQLite/config/chat/notes/saved-CFD migrations, clean
distro/archive/package routes, interruption/power-loss recovery, full TUI,
semantic-version increase, non-host native targets, signing and soak remain.
No actual student trial or scientific qualification is inferred.

### Cap architecture review: design direction, not a new experiment

Independent `performance-review` session `ses_e1e3f2223ffeu5njPcpbUER5vq` supports
developing fresh fitted cap/collar patches as the next **design specification**.
It does not prove all annular maps impossible or isolate the operator alone:
the seed, boundary path, predictor and fixed connectivity all participate.
Positive-corner backtracking supplies rejection, not objective descent or
convergence. A constrained optimizer also lacks an exact-target feasible start.

The [assessment](../plans/2026-11-16-cfd-cap-interior-assessment.md) now records the
required actual connectivity/count ledger, seam ownership, positive initialization,
global embedding and convergence/resource contracts before another approval.
Review: `cfd-cap-design-review-20261116-n0uy0wd5/review.md`. No fourth candidate,
parameter retry, replacement operator or flow run is approved or executed.

Batch verification: the updated documentation/inventory selection passes
**59 tests /2,274 assertions /zero failures**. **90 evidence checksums** pass
across the published-upgrade and cap-review directories, including the actual
downloaded binary, retained driver failure, six-file backup and MCP transcripts.
All12 owned services are inactive; installer inputs and both executable hashes
remain unchanged; `git diff --check` passes. Security inventory stays838 pending.

## 2026-11-16 — default-path, SQLite and config compatibility

The published and development executables above are reused without modification.
This extends the scoped0.7.2 published-build acceptance, not the semantic-version
or full R7/native matrix.

### Default Vault copy and destination preservation

In a new private HOME with **no AEROTUI_HOME/AEROTUI_VAULT/XDG overrides**, the
published CLI reads the legacy cwd Vault. The new CLI copies its six files to
`HOME/.aerotui/workspace`, lists the same record, and leaves the legacy files
unchanged. The new default MCP reader then retrieves and exports identical
metadata, points, notes, tags and CSV. All source/destination file hashes match.

Separate controls initialize an existing default workspace and an explicit
destination. Listing from the legacy cwd preserves each existing destination;
neither silently acquires the cwd data. Seven actual CLI/MCP processes exit
zero. This accepts the tested default-path CLI→MCP copy/read behavior, not a
TUI migration, arbitrary workspace merge or all saved-work recovery policy.

### Published SQLite and resolved configuration

Actual published `get_config` and `list_airfoils` handlers run with only a
private HOME/cwd/temp and an allowlisted environment. The published program
creates its real **schema2 SQLite database with31 airfoils**,212,992 bytes.
An original SQLite backup is retained.

After that process exits, controlled SQL fixtures add a custom airfoil and
edited catalogue entry, tags and coordinate BLOBs. These model student records;
they are not claimed as records created through the old UI. The published
reader sees33 rows. The current executable backfills **1,679 rows** while
preserving every fixture field, tag and coordinate-byte hash. After deliberate
deletion of another catalogue row, a second new process retains **1,678 rows**
without resurrecting it. The published reader then reopens the new state at
1,678 rows with the same fixtures. SQLite `quick_check` is`ok` at every stage;
original, fixture and final database backups are retained.

Both executables resolve exactly the same legacy-compatible TOML from
`HOME/.config/aerotui/config.toml`: analysis defaults, theme/palette, keybindings,
figure defaults and provider/model fields. The file remains byte-identical;
no credentials or provider request are used. These are resolved config values,
not visual/theme or actual key-dispatch acceptance. Schema version remains2:
this is catalogue-backfill/read compatibility, not a general structural
migration or arbitrary downgrade guarantee.

Evidence: `.worktrees/release-evidence/published-storage-20261116-agqt87h_/`.
All work stays in private storage under process/output/file/resource bounds.
The full default-path TUI journey, session/chat/notes/saved-CFD migrations,
other semantic versions/platforms, interrupted writes and soak remain open.
No production source change, user config/database change or publication occurs.

### Cap count ledger and next proposed diagnostic

The reviewer checks actual source-index conventions and identifies a six-window
partition: **3074/199/2/98/2/199 edges**, with seam anchors
3542/3042/3241/3243/3341/3343. Equal radial counts still give the original tensor
connectivity; this is not yet a transition topology. Original cells plus the
first collar consume177,274 cells, leaving **422,726** for replacement and
exterior. Counts give no parity obstruction, but provide no positive map.

The [partition assessment](../plans/2026-11-16-cfd-cap-patch-partition.md) proposes
a bounded, read-only diagnostic: signed turns, six existing-endpoint segments
against7,148 boundary edges,15 mutual pairs and resulting polygon feasibility.
It creates no mesh vertices/cells and runs no mesher, smoothing or flow. The
proposed diagnostic has **not been approved or executed**. A two-edge window
is bookkeeping, not a selected geometric support width; no wider search or
fourth candidate follows automatically.
Review evidence: `cfd-cap-partition-20261116-a7b4rbim/`.

Batch verification: **59 documentation/inventory tests /2,274 assertions /zero
failures**, **106 evidence checksums**,13 inactive owned services and unchanged
published/candidate executable hashes. Nine relevant production source files
remain unchanged; `git diff --check` passes. Security inventory remains838 pending.

## 2026-11-16 — exact analysis identity and transition readout repairs

Security-plan Task13 review identifies two wrong-result cache defects:
rounding merges distinct alpha/Re/Mach conditions, and model/fallback policy
changes reuse earlier results. The actual service Mach sweep reproduces
coefficients0.1001 relabelled as Mach0.1002. Four assertion failures precede
the exact-key correction; four more precede the policy correction.

Keys now preserve exact numeric requests and dispatch-relevant model/fallback
settings with actual defaults. Explicit and automatic analytical requests
still reuse results when only ignored settings differ. The latter control
first reproduces4calls rather than2. Scoped review and follow-up find no new
correctness blocker; added controls cover both explicit and auto→XFOIL
model×fallback intersections. Python model execution is not tested by these
stubs; allocation/latency deltas are unmeasured.

The CLI/BL-panel transition readout also reports9 instead of the full-surface
peak15 in a synthetic first-crossing case. A test-first correction preserves
the first crossing and scans the remaining surface. Model correlations,
integration and thresholds are unchanged.

The working independent reviewer reads all three routing/cache/service files;
the parent reads complete validation/stall/transition sources and tests.
Exactly five finite analysis test paths move to reviewed-clean. Production
paths remain pending their other boundaries. Current security inventory:
**872 paths /833 pending /18 fixed /21 reviewed-clean**.

Two additional retained, solver-free resource controls remain red:
1,001 explicit angles dispatch1,001 calls instead of rejecting before dispatch;
abort after the first of three points still dispatches all three. The MCP
Re-list product also lacks a total cap. SEC-2026-010 remains open. Running
XFOIL has no adapter signal/owned-tree cancellation acceptance; a router-only
signal addition would not close it. Geometry identity, returned-result
ownership, permanent bridge degradation, forced-transition forwarding and
finite arithmetic candidates also remain open.

Evidence and reproduction commands:

```bash
timeout 120s bun test --isolate --timeout 10000 src/__tests__/analysis/cache.test.ts src/__tests__/analysis/engine-selection.test.ts src/__tests__/analysis/transition.test.ts src/__tests__/analysis/validation.test.ts src/__tests__/analysis/stall-detection.test.ts src/__tests__/analysis/polar-characteristics.test.ts src/__tests__/core/polar.test.ts src/__tests__/core/sweep.test.ts
timeout 180s bun run typecheck
timeout 120s bun run lint
```

Evidence root:
`.worktrees/release-evidence/analysis-security-20261116-3jalq9lp/`.
Final bounded verification passes **186 analysis/core tests /478 assertions**
and **59 documentation/inventory tests /2,274 assertions**, zero failures;
typecheck, lint (695 files) and `git diff --check` also pass.
Initial invalid coverage flag and test-stub type error remain retained beside
corrected results. No native solver, mesh diagnostic or flow runs.
The existing compiled candidate/full-suite baseline predates these repairs;
it is not acceptance of the new source. No commit, push, merge or publication.
The six-cut mesh diagnostic still requires owner approval, and all remaining
R0–R12 gates retain their original scope.

## 2026-11-16 — bounded polar/batch admission and native lifecycle reproduction

Shared polar and alpha/Re-batch admission now rejects work above the existing
1,000-point ceiling before coordinate fitting or dispatch, rather than
truncating uniform requests or accepting unbounded explicit lists/products.
All accepted angles and Reynolds values are finite; Reynolds values positive.
Finite legacy nonpositive-step→single and descending positive-step→empty
behavior remains. Explicit duplicates count as work. CFD's64-point MCP
preflight and scientific qualification are unchanged.

Independent review finds two await-boundary bypasses after the initial guard:
an appended Re row produces **1,500 dispatches instead of1,000**, and caller
range mutation can turn admitted empty polars into later nonempty ones.
Bounded red regressions precede owned row/angle snapshots and private resolved
dispatch. The MCP refactor's moved between-row abort gate also fails first
(2calls instead of1), then is restored. No running-native or intra-polar
cancellation claim follows. Direct wrapper ASEQ/CSEQ admission remains open.

The real installed `script` transport is exercised once with finite fake
processes, not an installed solver. At700-ms timeout the caller has returned
and the job cwd is removed, while both solver fixture and worker remain alive
in a separate session/group. Owned fixture cleanup stops both. The independent
review concludes that the current shared group-kill runner alone cannot own
that PTY session. No wrapper/runner replacement or native supervisor is added.
The proposed [ownership design](../plans/2026-11-16-xfoil-pty-lifecycle-design.md)
awaits owner approval; its packaging/platform implications are not accepted.

MCP's ordinary batch now retains O(A×R) point data before metrics, bounded to
1,000 points and polar containers, rather than former O(A) point retention.
Allocation/GC impact is unmeasured. Angle snapshots are constant per request,
not repeated for each Reynolds row.

### Full-source recheck limits

The selected eight-shard union is **4,215 pass /105 optional skips /1 fail**
across316 files. It is **not an accepted clean full suite**. Shard4's Python
socket self-test exceeds Linux's108-byte AF_UNIX path limit under the long
evidence TMPDIR. Its owning file passes under short `/tmp/opencode`; the
failed shard remains retained rather than rewritten as green. No third shard4
retry is performed in this batch.

Initial shards1–4 inherited mise launchers into private homes; Python was
bootstrapped into private XDG data and tests hit startup deadlines. Initial
shard4's2-GiB test process hit its cgroup memory ceiling. Failed logs and
available JUnit remain. A single retry per affected shard uses fixed tool
paths and a4-GiB bounded test-process ceiling: shards1–3 pass; shard4 retains
the socket-path failure. Shards5–8 first run with short TMPDIR pass.
No source/test deadline, application memory contract or scientific threshold
is relaxed. A test-process ceiling is not application memory acceptance.

Evidence:
`.worktrees/release-evidence/analysis-cancellation-20261116-xvcvuj4d/`.
Final affected selection passes **270 tests /2,590 assertions** and the
documentation/inventory selection **59 tests /2,274 assertions**, zero failures.
Typecheck,695-file lint,1,811-asset consistency, support-manifest and whitespace
checks pass. The existing live XFOIL suite passes10 source cases; CFD runtime
and owned-mesh opt-ins remain skipped. Those physical-band checks are separate
from the single failed lifecycle probe and do not establish cancellation.
Prior54-checksum analysis evidence remains unchanged. Security inventory stays
**833 pending**; SEC-2026-010's remaining paths and SEC-2026-011 stay open.
The compiled candidate predates both analysis batches. New complete source,
binary, platform, native-cancellation and R0–R12 acceptance remains required.
No mesh diagnostic, new candidate mesh, CFD flow, commit or publication.

## 2026-11-16 — direct XFOIL admission and development-binary refresh

Direct alpha/CL sweeps used by the TUI now share the 1,000 nominal-point work
ceiling. Validation precedes command construction/temp input creation;
explicit lists are fully validated/copied, and uniform ranges snapshotted
before awaits. Existing signed commands, outward anchors and distinct
alpha-ceil/CL-floor accounting remain. Twenty-seven controls fail before
correction; **49 command/admission tests pass** afterward.

Review finds one initial-patch regression: a tiny admitted sweep expands
timeout recovery from one point to901 identical six-decimal zero angles.
That control fails before the native work bound is separated from the
baseline tiny-step reporting/recovery count. Final review disposes of the
scoped findings. Tiny-grid fidelity/rounding remains open, not equivalent
sampling acceptance; no precision change or silent deduplication is added.
Nominal-point limits exclude anchor revisits, retries and native iterations.

The bounded private-home analysis/core/MCP selection passes **502 tests /
3,244 assertions /0 failures**. Typecheck and695-file lint pass. No new native
lifecycle fixture, rejected mesh experiment or CFD flow is run.
SEC-2026-010 remains open for intra-polar/native cancellation; SEC-2026-011
still awaits its separate approved ownership design. Security inventory stays
**872 paths /833 pending /18 fixed /21 reviewed-clean**.

### Refreshed Linux x64 development bytes

| Item | Evidence |
|---|---|
| Executable | `/tmp/opencode/aerotui-analysis-20261116-ccs7qjme` |
| SHA-256 | `9aa48cc3c8d15d23eb531f643614ff8b1c4fb9ffe115eb397619e9b21f3b6457` |
| Size | 129,460,352 bytes |
| Build inputs | All2,487 recorded input hashes match current files; binary matches inventory |
| Build | Existing Solid/native transform,2.713s/1GiB peak/0swap; verified native cache |
| Existing compiled controls | 40 tests /158 assertions /0 failures, including5 CLI and2 eager/lazy production-MCP controls |
| Actual compiled admission | Eager/lazy oversized explicit and product rejection, ordinary2-point analytical data, and CL CLI rejection before the native marker;3 tests pass |
| PTY journey | Chooser→Airfoils→CFD→Help→quit, exit0, terminal mode restored |

The chooser first appears at462.92ms in one observation. This is not a
startup benchmark, four-size/resize/real-window acceptance, complete all-tab
journey, reproducibility claim, native-process cancellation or numerical
qualification. The old4178-test baseline executable is preserved unchanged.
Neither binary is installed, activated or published in this batch.

### Long-path socket reachability

The retained source-gate failure also has an optional production path:
in a private long TMPDIR the Python helper derives a157-byte pathname and
fails `prepare_server_socket(default_socket_path())` with `AF_UNIX path too
long`. The TypeScript optional socket client derives the identical default
and fails connection with process management disabled. No ML server starts.
The initial probe's invalid shutdown-export import and corrected run are
retained separately.

The normal `getNeuralFoil()` factory uses the subprocess bridge, not this
socket client. SEC-2026-012 records the optional-path availability defect;
there is no claim that ordinary analysis is disabled. Socket policy/fixture
repair is unfinished. The earlier full-source union remains **4,215 pass /
105 skip /1 fail**, not a clean gate. It is not rerun with a shorter path
and relabelled repaired.

Evidence:
`.worktrees/release-evidence/xfoil-admission-20261116-ccs7qjme/`.
All R0–R12 gates, five native targets, scientific qualification, unapproved
six-cut diagnostic/supervisor, security remainder, soak and student trials
retain their scope. No commit, push, merge or publication.

## 2026-11-16 — socket repair and clean complete source gate

The optional socket bridge now preserves fitting default paths and uses the
approved private short-directory fallback for overlong POSIX defaults.
TypeScript/Python namespace hashes agree for Unicode, trailing separators
and directory aliases. Exactly0700/current-UID/real-directory checks reject
unsafe objects without chmod/unlink. Explicit paths are validated before
stale-file handling and never relocated. Lazy path selection isolates ordinary
subprocess imports/startup and valid explicit paths from a blocked unused
fallback.

Red evidence precedes correction:10 initial failures,11 after expanded Python
controls, then review's3 special-mode mismatches and1 default-error traceback.
All reviewed findings are corrected. The actual default client/server exchange
uses fake ML modules, not learned-model analysis. The22-test owning file also
passes with an external long Unicode TMPDIR. Python fixtures no longer assume
an unbounded temp path fits AF_UNIX. Two embedded helper descriptors are
regenerated through the official asset generator; stale-asset failures remain
retained beside corrected results.

### Fresh source/build evidence

| Gate | Result |
|---|---|
| Complete source union | **4,274 pass /105 optional skips /0 fail**,4,379 tests /257,161 assertions |
| Exact scope | All316 test files, each in the eight-shard union; no retries or unhandled errors |
| Source identity | Six changed executable/test/generated files stay hash-identical throughout the suite/build |
| Reported test durations | Sum402.19s; not wall-clock startup/application performance |
| Socket/bridge controls | 40pass /120assertions |
| Long-external-TMPDIR owning file | 22pass /77assertions |
| New Linux executable | `/tmp/opencode/aerotui-socket-20261116-brt`,129,460,352bytes |
| SHA-256 | `65e802c85057a0ef360dcd84d0e8c9013a4b9c3e7b2e48ecb6326c138574eda2` |
| Build inputs | All2,487 current input hashes match; binary matches inventory |
| Compiled controls | 40pass /158assertions, including5 CLI and2 production eager/lazy MCP controls |
| Compiled PTY | Chooser/Airfoils/unsupported-CFD controls/Help/Ctrl-C, exit0; terminal mode restored |

Every shard uses a240-second process timeout, existing test deadlines and a
4-GiB/no-swap service, at most two shards concurrently. Global test TMPDIR is
short; dedicated long-path regressions plus the entire owning-file
long-TMPDIR run exercise the repaired production and fixture boundaries.
The earlier4,215/105/1 failed union is retained unchanged, not relabelled.

The new chooser appears at526.58ms in one observation, above the500-ms target.
This is not a startup benchmark or performance-gate acceptance. Startup/import
CPU/allocation/GC changes remain unmeasured. Functional PTY success is not
four-size/resize/real-window, all-tab, soak or classroom acceptance.

SEC-2026-012 is fixed locally for the tested boundary; SEC-2026-010 native/
intra-polar cancellation and SEC-2026-011 lifecycle remain unfinished.
Scientific qualification, other native platforms/signing, the security
remainder and student trials are not promoted by this clean source gate.
Inventory remains872paths/833pending/18fixed/21reviewed-clean; no whole-file
security disposition changes.

Evidence: `.worktrees/release-evidence/socket-path-20261116-brt_avyf/`.
Approved socket design alone is committed as26f0d0ba; production changes remain
uncommitted. Earlier development binaries/evidence are preserved. Nothing is
installed, activated or published.

### Execution direction

The owner requests autonomous engineering decisions without routine approval
questions. Continue bounded repair/design work under the full R0–R12 scope,
including the selected complete PTY ownership repair and boundary-only
diagnostic, without stopping for routine choices. Keep independent review,
resource bounds, scientific gates, user-work preservation and separate
publication authorization. Actual external platform/student evidence must
still be obtained rather than simulated as acceptance.

## 2026-11-16 — sealed socket evidence and isolated Greptile environment

The socket/source-refresh receipt now verifies **85 checksums**,13final
snapshots/11baseline copies, all2,487build inputs,exact316test-file union and
12inactive owned services. The sealed files and previous failed controls remain
in `socket-path-20261116-brt_avyf/`; this does not clear any remaining release
or scientific gate.

The separately requested Greptile environment is active and matches its saved
configuration. Build `a4706ea1-49d0-47be-bfbc-b8dab066efd9` is READY; all12setup
checks pass, including compiled TUI/CLI/MCP and terminal restoration. Instructions
were saved after success and read back;no rebuild is needed. The environment
uses only the five explicitly approved launcher variable names,private seeded
SQLite/Vault data,local integration fixtures,limited build downloads and offline
reviews. It has no configured build variables or secrets. No open PRs or
environment blockers were reported,so simulations were skipped.

The first setup build failed on **Ctrl-C while the first-run chooser is open**:
the global overlay guard returns before Ctrl-C handling and the chooser ignores
control-modified input. Navigating1/Enter into the analytical workspace before
Ctrl-C passes the environment smoke; this is not a product repair. Retain the
chooser shortcut issue for R5–R7. A transient status-marker probe also failed;
the stable `[analysis]` marker passes. No failed observation is relabelled.

Greptile evidence:`.worktrees/release-evidence/greptile-trex-20261116/`;
local setup plan:`docs/plans/2026-11-16-greptile-trex-setup-plan.md`.
No commit,push,PR,publication or remote repository write. Greptile built the
remote checkout,not the uncommitted local production repairs.

## 2026-11-16 — frozen six-cut boundary diagnostic

The selected boundary-only diagnostic completed **once**,after46passing
predicate/input/CLI controls and independent source review. Evidence:
`.worktrees/release-evidence/cfd-cap-cuts-20261116-tv_1oxn6/`;contract:
[`2026-11-16-cfd-cap-cut-diagnostic-plan.md`](../plans/2026-11-16-cfd-cap-cut-diagnostic-plan.md).
Failed controls remain retained,including the modify/restore memmap defect,
guarded malformed-NPY header allocation,uncertainty receipts and bounded plan
read. Assessed coordinates now come from hash-verified private snapshots.

All **42,888** cut/boundary comparisons and **15** mutual pairs pass,with owned
endpoint contacts only,annular departure and exact-midpoint containment.
The simple/disjoint/nested parent loops and disjoint interior cuts certify six
simple patch boundaries. The body patch has3074edges per arc/6150vertices and
an **empty visibility kernel**;the other five kernels have positive area.
Source interface column IDs do not weld ring1 and target endpoints.
The empty kernel excludes a common body-patch visibility centre,not pure-quad
meshes or smooth mappings. Strict kernels do not prove positive quads or quality.

The retained service exits0 in37.607s,CPU37.509s,peak`36.8M`,swap0B,under the
unchanged60s/2GiB/two-CPU/no-swap envelope. Stages:parent validation0.219677s,
cuts/turns0.012953s,conditional patch construction/turns/kernels37.259596s.
Kernel time was not measured separately. Parent broad phase evaluates38,320,428
matrix positions;7,148parent/1,746cut bounding survivors. These are individual
resource observations,not speedup or worst-case guarantees. The two fixed
synthetic observations retain identical1,043,991-byte semantic output.

The parent receipt audits8post-run input hashes,5frozen diagnostic/control/plan
hashes,the output's matching `planSha256`,46-control log,exit/resources and all
3owned services inactive. The1,619,840-byte report records `meshAccepted:false`.
Interpretation review finds no new certificate defect;no retained run is repeated.
Fresh documentation checks pass59tests/2,274assertions;`git diff --check` passes.
Receipt/source/document snapshots are sealed in the diagnostic evidence directory.

Next mesh work remains actual fitted all-quad connectivity,exceptional valences,
shared seam counts and a positive exact-target initializer accommodating the
non-star-shaped body. Fixed177,274cells leave422,726for replacement/exterior
under600,000;affine error<0.2 and adjacent-volume ratio<10 remain unchanged.
No fourth candidate,mesher,conversion,flow or search follows from this receipt.
Native cancellation ownership,other platforms/signing,security remainder,
soak and five student trials remain open. No commit,push,PR or publication.

## 2026-11-16 — reviewed native supervisor contract

The selected Linux owned-subreaper design now has a frozen
[`implementation contract`](../plans/2026-11-16-xfoil-supervisor-plan.md).
Independent read-only review identifies6initial,4follow-up and1shutdown-I/O
blocker;each is corrected in the contract before scoped design clearance.
The receipt retains the original draft,review history and14production/build
source identities in `xfoil-supervisor-design-20261116-bt84jeo7/`.
No native helper,solver or baseline lifecycle probe runs in this design batch.

The contract names private per-job ancestry ownership,pidfd reuse protection,
no-child cancellation,continued late-adoption reaping,8live-or-retained owner
slots,mandatory no-fallback failures,and a5s bounded application handoff.
It distinguishes live quarantine from lost ownership and requires pre-START
identity persistence rather than shutdown filesystem writes. CLI/TUI controllers
are currently CFD-only;their XFOIL paths and the CLI abort error policy are part
of the implementation,not already repaired. All5platform gates remain.
Fresh documentation checks pass59tests/2,274assertions;runtime acceptance
still requires the named native/protocol/endpoint/packaging/performance controls.

Separate fitted-mesh notes enumerate a local3-to1quad graph and exact normalized
embedding:8vertices/11edges/4quads,Euler1,disk charge4,minimum corner crosses
3/10,1/2,3/10,7/10. This is synthetic local construction only,not a retained
cap initializer or global transition graph. No fourth candidate/flow is run.

## 2026-11-16 — supervisor ABI prerequisite

The frozen supervisor contract's first implementation adds a pure bounded ABI1
receipt decoder and actual Bun1.3.14extra-pipe controls. It is not wired into
the XFOIL wrapper and supplies no native termination/reaping guarantee.
The corrected initial red is0pass/58fail before implementation;two callback
reentrancy reds and a real fixture-reader cleanup red are retained and fixed.
Affected checks pass **121tests/2,424assertions**,including60codec,2fixture and
59documentation checks;typecheck/lint698files/diff check pass.

The fixed10,000-transcript observations are2.856529µs coalesced and4.472849µs
byte-fragmented wall time per transcript;CPU4.6741/5.3136µs,process peak
88,055,808/90,189,824bytes. Allocation volume is unmeasured;these are not native
job timings,speedup/noise-floor or worst-case guarantees.
The second process high-water value includes the first mode's execution.
Scoped review follow-up closes both demonstrated codec/fixture findings,
not the native process-ownership repair.
The component receipt checks3source/test hashes,14unchanged production/build
references,9inactive owned services and147prior checksums. Final separate
reports total121tests/2,424assertions;the initial receipt assertion-split mismatch
is retained separately.

All3new source/test paths remain pending in the875-path security inventory:
836pending/18fixed/21reviewed-clean. The previous full source gate/binary evidence
is historical for its frozen inputs,not a fresh gate including these files.
Contract tasks2–6 and SEC010/011 remain open. Receipt/review checkpoint:
[`2026-11-16-xfoil-supervisor-execution.md`](../plans/2026-11-16-xfoil-supervisor-execution.md).
No installed solver,new mesh/flow,new executable,commit,push,PR or publication.

## 2026-11-16 — partial native supervisor bootstrap

The frozen supervisor contract advances to a static-musl C bootstrap fixture
and explicit pinned-Zig preparation. Initial14missing-feature reds are retained.
An automatic Bun extra-pipe lifecycle failure produces12pass/2fail;helper exit
does not reliably produce receipt EOF in those controls. The single earlier
pipe-capability probe was not coverage of this early-exit case.

A separately documented caller-owned Unix-channel correction retains ABI1 and
the receipt+helper-exit+actual-EOF proof. Its normal bootstrap selection passes
20controls/141assertions,including no-child STOP/EOF/timeout,root0/7/signal,
exec failure,final bytes and procfs disappearance. The27.95s batch includes two
C compilations;728.8M peak/zero swap is not a launch benchmark.

Read-only review leaves pending channel setup cancellation,full fixture failure
teardown,checked pre-exec error classification,live-job isolation and compiler
cancellation controls. Descendant registry/adoption/reaping/quarantine,caller
migration,embedding and all release/platform gates remain open.
The security inventory expands to882paths/843pending/18fixed/21clean;all7new
paths stay pending. Execution checkpoint:
[`2026-11-16-xfoil-supervisor-execution.md`](../plans/2026-11-16-xfoil-supervisor-execution.md).
No installed solver,application binary,mesh/flow,commit,push,PR or publication.

## 2026-11-16 — channel cancellation and all-five transport investigation

`xfoil-supervisor-channel-cancel-20261116-0as04ob1/` retains deterministic
late-callback cancellation,prepared-pair failure and pre-bind reds/greens.
Scoped review clears those preparation defects,not the native lifecycle.
The broader165-test selection fails164/1 twice on automatic stdout/stderr
lifetime under collection. Caller-owned Unix pairs now cover all5descriptors,
including pair5failure/cancellation controls;the original GC test passes.

Expanded selection: **174pass/1fail across175tests/7files**. Large835,596-byte
input half-close/exact echo/tails passes. The new pause-until-helper-exit control
loses8stdout bytes. A helper-free printf/Unix-stream probe reproduces paused
loss under Bun1.3.14;Node preserves/delivers the8bytes. This transport path is
not qualified. No EOF or byte-count gate is relaxed. Scoped review selects a
bounded continuous-capture adapter next;its implementation/consumer lifetime and
independent native stalled-descriptor acceptance remain open.
Details:`2026-11-16-xfoil-supervisor-execution.md`. AllR0–R12 gates remain;
SEC010/011,descendant ownership,caller migration and release readiness are open.

## 2026-11-16 — bounded continuous capture component

`sawnp98z` implements the selected private continuous reader path:one stdout
accumulator,bounded stderr ring,combined32MiB raw cap,UTF-8/BOM/CRLF handling,
separate counts/actual EOF/receipt/helper-exit checks and consume-once permission.
No duplicate full raw transcript. The raw-paused failure remains sealed in
`0as04ob1`,not a passing transport operation.

**206pass/0fail/0skip,2,894assertions/8files** after retained missing-module,
review,inventory and permission-bypass reds. Consumer permission is held through
an explicit event-loop turn after all native/EOF proofs;bypassing it fails both
native and pure controls. Capture references transfer once;native admission
credit integration remains open. Inventory884/845pending/18fixed/21clean.

Finite32MiB observations give materialized-stage cumulative process VmHWM
335097856bytes(ASCII/CRLF) and334147584bytes(invalidUTF-8);these are not allocation
volume,isolated conversion cost or an8-job application bound.
Native stalled-fd1/2/4,full fixture teardown,pre-exec126,compiler cancellation,
descendant ownership and production callers remain unfinished. No release gate
or scientific/platform/student acceptance is promoted.

## 2026-11-16 — first-run chooser Ctrl-C repair

`chooser-ctrl-c-20261116-u_d6epm_/` retains the four-file repair and5baseline
identities. App's general overlay return preceded its shared Ctrl-C route;
the chooser itself rejects control chords. The new top-owner-specific route
runs before that return and delegates to the unchanged interrupt/quit policy.
Higher Setup ownership,active-work interruption,focused Vim-editor pass-through
and plain-key isolation remain in force;`ExerciseChooser.tsx` is unchanged.

Valid pre-fix red:**14pass/4fail**,three phases plus missing App routing.
An earlier missing-`describe` import error is retained,not counted as the red.
Fresh parent selection:**220pass/0fail/0skip,3,383assertions/10files**;
typecheck and lint703files pass. The real source PTY matrix passes **12/12**:
choices/details/setup-preview at80×24,100×30,120×40,160×50,each exit0 with complete
termios restoration. Scoped four-file baseline review finds no concrete
regression;tests/PTY were parent-executed,not independently rerun by the reviewer.

All4security inventory dispositions remain pending;counts are unchanged.
No refreshed compiled binary,all-tab/resize/soak,startup benchmark,other-platform
or student acceptance follows. The Greptile checkout has not received these
uncommitted changes. No commit,push,PR,remote repository write or publication.

## 2026-11-16 — actual native pipe-full controls

`xfoil-supervisor-native-stall-20261116-neqs0ult/` retains native C-driver controls
independent of Bun's paused Socket behavior. Actual4096-byte pipe capacities and
queued fullness precede STOP;selected data stays unread until helper reaping,
then all3streams must independently reach actual EOF.

The initial3/0C result is historical:review finds fd4startup exit70 could falsely
pass without readiness. Its deterministic0/3red precedes the correction.
`receipts` now obtains actual READY before filling fd4;its test-only writer alias
closes before STOP/reap/EOF. START remains withheld. Exit70/missing terminal
receipt proves failed delivery,not settlement success. `receipts-prefilled`
preserves the original no-child failure control without responsiveness claims.

Fresh affected gate:**211pass/0fail/0skip,2,980assertions/8files**. Two external
C-source mutants reject missing fullness and helper-exit-without-EOF. Scoped
follow-up review has no concrete remaining finding;executions are parent's.
Production helper/build/capture/codec and frozen contract are unchanged.
SEC010/011,post-fork receipt blocking,full ownership/quarantine/admission/caller
integration,teardown/preexec126/compiler abort and all broader release gates stay
open. No new binary,mesh/flow,commit,push,PR or publication.

## 2026-11-16 — analytic fixed-boundary quad-lift investigation

`cfd-fixed-boundary-quad-design-20261116-7pnimlxi/` supports the next mesh design,
not another retained construction. The proposal preserves both frozen boundaries
through convex boundary buffers and alternating1/2seams;central triangle
midpoints are absorbed on free buffer edges,not by splitting fixed edges.
Its exact-arithmetic construction does not require a common visibility centre.

DeepSeek derives a universal16-corner affine positivity table. The parent exact
polynomial check verifies all16identities without sampling shapes;a deliberately
wrong coefficient is rejected. A separate abstract8-boundary-edge annulus checks
actual opposite incidence,degree/Euler counts and canonical midpoint sharing:
V60/E116/Q56. This is a synthetic combinatorial control,not retained connectivity.
The conditional7,148-edge model gives50,036replacement cells/46,462interior
vertices;fixed+replacement227,310would leave372,690for exterior and refinement.

Architectural review finds a missing coordinate-realization gate:permitted
`h=2^-60`can round an exact positive square offset onto its original vertex.
The exact counterexample is reproduced,and the design now requires represented/
exported-coordinate positivity/embedding checks with not-assessed failure,
without tuning or welding. Exact positivity is not a quality margin.

Actual robust triangulation/diagonal roster,coordinate-realization margin,
bounded implementation and quality-phase design remain open. No retained
geometry is evaluated,no new mesh or flow runs,and no mesh/native/scientific/
student/release gate is promoted. Existing600,000total/fixed177,274/remaining
422,726/affine<0.2/adjacent-volume<10and all native/wall/reference/flow gates stand.

## 2026-11-16 — synthetic triangulator parent-certificate checkpoint

`cfd-annulus-triangulator-synthetic-20261116-on1unrj5/` now contains the frozen
synthetic-only kernel plan and16small geometry/admission methods. The initial
missing-feature red is7methods/10assertion failures,0errors. The delegated
implementation remains exclusively worker-owned until its completion notification;
the parent has not inspected it or run those methods against the implementation.

Parent-owned independent certification has concrete red/green evidence. Review
finds two driver false-success paths:an unrelated internal edge reported as the
bridge,and a final audit batch crossing60s. Both reproduce as2/2failures before
correction. The repaired audit uses original-ID coordinates,positive triangles,
exact directed-boundary cancellation,duplicate/Euler/connectivity checks,global
embedding and independent canonical bridge selection. Its15certificate/driver
controls pass,including valid fixtures and specific negative failure messages.
Scoped follow-up review reports no concrete remaining parent-certificate finding;
the review is static,not an independent test execution.

A separate full-size **verifier preflight,not a triangulator execution**, supplies
a known generated strip roster:7,148vertices/7,148triangles/14,296unique edges,
204,375,616edge-pair matrix positions and3,499,660bounding candidates. It completes
in28.436886s with3,659,776Boolean scratch bytes and49,750,016process VmHWM bytes.
The service reports28.518s/28.442CPU-seconds/32.1Mpeak/0swap. Cumulative process
VmHWM is not allocation volume or a multi-job memory claim.

The next required milestone remains the **actual7,148-edge triangulator** passing
its frozen defaults and independent certificate after small controls and review.
No retained coordinates,offsets,quad lifting,quality optimization,new mesh or flow
run occur here. Full scientific/native/security/platform/student and R0–R12
acceptance remains open;no commit,push,PR,remote repository write or publication.

### Synthetic kernel: small geometry green,resource gate still red

The initial58,299-byte kernel arrives and passes all16small geometry/admission
methods in0.096s. SourceSHA`930e8246a54a9ec8733f1c2af393377b3b015ebffb578323b9300ad3676a9ac2`
is retained in`on1unrj5/kernel-initial/`.

Specification review finds admission/deadline/batch/work-accounting/scratch
defects. Four resource failures reproduce before correction:sequence conversion
before combined admission and deadline,1,274-row orientation batches,and
post-certificate deadline overrun returning a result. The first parent repairs
produce37pass/0fail/0error in0.113s across the then-existing tests.

The expanded resource gate subsequently reproduces four remaining defects:
162-row active bounds,an unmetered162-occurrence alive rescan,129certificate face
orientations without a deadline checkpoint,and6,144reported scratch bytes below
the7,552-byte simultaneous-array lower bound. Its latest result is8pass/4fail/
0error across12methods;the prior37-pass selection is not current acceptance.
The parent-repaired58,967-byte source is frozen withSHA
`ce7fa4f6297dac433a40b440902e5ddbda1b704e8f7cbb980963a19719af9410`.

The kernel worker now owns only the remaining bounded accounting/cache repairs;
parent retains all tests/driver/execution. Fresh all43methods,specification and
code/performance reviews precede the actual7,148-edge kernel run. That full-size
milestone remains unachieved. No retained construction or scientific gate change.

### Synthetic kernel:73 current small controls,full-size execution still pending

The second worker's76,092-byte kernel passes62controls,but specification review
still finds global copy/sort/fromiter turns and incorrect scratch lifetimes.
The parent adds10regressions;all10fail before correction. Repaired mechanisms
use charged128-record copy/initialization/roster turns,bounded duplicate masks
instead of global sort,strong workspace-root identity,complete temporary
accounting and release of every rejected bridge's candidates. No global-operation
exemption or numerical/resource threshold change is introduced.

Current82,608-byte sourceSHA
`cc44cbfb2b882da3cb8d6e6e8e1aebeb14e837bbb3a5d3235723b73cd8e3b156`
passes**73methods/0fail/0error in0.411s**. These cover geometry/resource,
kernel certificate negatives,independent parent audit and the full-case launch
gate. Specification re-review is in progress;code/performance review follows.

The full-size launch wrapper now pins reviewed driver/audit/predicate source,
checks default-counter metadata and archives stale acceptance before atomic
attempt publication. Its two reviewed false-success paths and a late publication
failure reproduce before correction. The kernel pin is intentionally unset
until review;the actual7,148-edge kernel still has not executed.

One frozen,pre-second-worker512-vertex profile is0.126660s with98,964scalar
predicates and maximum degree203. It identifies a scaling concern,not current
or full-size acceptance. The existing28.436886s/7,148-vertex verifier preflight
remains known-roster certification only. Retained mesh and all R0–R12 gates stay
open. No solver,commit,push,PR,remote repository write or publication occurs.

### Actual7,148-edge kernel attempts:construction reaches embedding;not accepted

Three pinned,reviewed actual synthetic runs execute under unchanged defaults:

| Source/attempt | Result | Service observations |
|---|---|---|
|`cc44cbfb…`/`5af39ed6…`|Scalar cap in vertex containment|9.259s/9.221CPU/23.3M/0swap|
|`21e4af04…`/`180b2920…`|Scalar cap in diagonal relations|6.722s/6.697CPU/23.7M/0swap|
|`2ba6419d…`/`98a707eb…`|Scalar cap in global embedding incident-fan|10.533s/10.491CPU/38.3M/0swap|

All exit1/`NotAssessed`;no accepted receipt or partial triangle result. These
are different failure stages,not comparable completed-runtime measurements.
The third run reaches the global embedding certificate after construction,
but neither complete kernel certification nor independent audit passes.
Full sources,entrypoint/input generator,failed IDs/logs/resources are preserved
under`on1unrj5/full-{initial,contains,diagonal}/`. Failure counter snapshots and
input byte hashes were not emitted;no stronger identity/counter claim is made.

Test-first bulk containment and diagonal dispatch repairs retain exact uncertain
fallback,canonical ownership and all gates. Focused code/performance reviews
permit each bounded follow-up. Containment controls3red→all79pass;diagonal
controls2red→all85pass/0fail/0error in0.480s. Current pre-fan source is88,503bytes,
SHA`2ba6419d1d12a42757d9271bc4f116726da4af271d5d802c5d2bf1e68c090608`.

The latest fan controls are4pass/2fail/0error;repair of that measured scalar loop
is delegated exclusively to the kernel worker. All91methods,focused review and
one unchanged full-size follow-up remain required. The launch pin is unset.
No600,000cell/fixed177,274/remaining422,726/affine<0.2/adjacent-volume<10or native/
wall/reference/flow gate changes;mesh and fullR0–R12 acceptance remain open.

### Incident repair:actual kernel completes;independent audit times out

The fan worker's change preserves each original incident pair and exact
collinear fallback. Parent translated-origin,root-ownership and dot-underflow
controls expose untracked scalar broadcast storage;broadcasting original
coordinate views fixes it. The intermediate94-method run is93pass/one error,
not acceptance. Final source`b94a429f1c7ca4c839acd7d7eb11d7a891e8aec4b039f4884f841a2e22ed21c0`
(91,085bytes)passes95methods/0fail/0error in0.561s. Focused correctness and
performance review permit one unchanged-input/default-bound full-size run.

Actual fourth attempt`37e114eb2afd4069b83e4f57a03ef9c0` **completes the kernel
and default-counter gate**,then fails the independent audit's original60s
deadline inside`audit_embedding`. Service71.963s/CPU71.815s/peak50.8M/0swap,exit1.
No accepted receipt or final report exists. Exact kernel timing/counters/input
hashes were not emitted by this failed attempt;source/input generator,failed
marker and traceback are preserved under`on1unrj5/full-fan/`.

The combined7,148-edge milestone remains unmet. The kernel is now held unchanged;
the selected next repair bulk-classifies the same independent-audit candidate
roster,retaining its scalar/exact uncertain-contact fallback and60sdeadline.
Eight new independent controls first give3pass/5fail/0error,including pure
Fraction parity,underflow/overflow,unowned/collinear contacts,nonzero dispatch
and final-turn deadline checks. Only`audit.py`is delegated.

All147historical checksum entries remain verifiable in`pre-audit-bulk/`,with
mutable latest-marker/wrapper bytes matched to their frozen snapshots. Parent
adds numeric-only running/failed kernel checkpoints:actual input byte hashes,
returned validated counters and elapsed time;no triangle array or acceptance
before independent certification. Those two new controls give10pass/2fail
before correction,and all12wrapper controls pass afterward. Wrapper review,
new auditor completion/review,all105methods and one unchanged full-size repeat
remain required. No retained mesh,scientific,native,security,platform or student
gate is completed by this progress.

### Actual full-size synthetic triangulator and independent certificate pass

Attempt`1d57e14f90334f7dabfa69146765be9d`is accepted **synthetic-only**:
7,148original vertices/7,148positive triangles,canonical bridge(0,3,574).
Kernel11.854242512s;independent complete audit13.474220218s. Service25.416s/
CPU25.345s/peak53.5M/0swap,exit0. Both original60sdeadlines and all work/exact/
containment bounds remain unchanged.

The independent audit checks204,375,616edge-pair matrix positions and
11,881,308bounding candidates. Kernel metadata reports421,250,523pair positions,
14,226ear attempts,55,597scalar and63,090exact predicates,all within frozen
limits. These counters are consistency-checked self-reports,not independently
measured work.8,379,278incident pairs use bulk dispatch;no zero-allocation,
hardware-SIMD or comparative-speedup claim is established.

Current identities:kernel`b94a429f…`(91,085bytes),independent audit`077f6990…`,
entrypoint`b8433522…`,triangle bytes`5daaf7c1…`. `on1unrj5/full-audit/`preserves
complete source identities,input byte hashes,driver/final receipts and accepted
attempt. All four input byte hashes reproduce without another kernel run.
The earlier four failed attempts remain preserved,not comparable timing baselines.

Fresh105methods pass/0fail/0error in0.604s. The historical driver late-fault
injector is updated to stop depending on scalar call count;a private mutant
removing only the final audit deadline gate is rejected. Independent code and
performance reviews clear the new auditor before actual execution. The auditor
imports no kernel and retains exact uncertain-contact fallback and original
face/coverage/incidence/connectivity/bridge checks.

Explicit NumPy workspace14,964,254bytes is not process/Python allocation volume.
Kernel-stage process VmHWM69,570,560bytes and service53.5Mpeak have different
accounting scopes. Auditor scratch fields are array-storage inventories,not
allocation peaks. This one case does not establish worst-case runtime.

Only the synthetic component milestone completes. Actual retained clearance/
miter/representation/export margins,diagonal roster,quad connectivity/valences,
positive initializer and bounded quality phase remain open before another
retained candidate. Mesh/scientific/native/security/platform/student/R0–R12
acceptance remains incomplete. No commit,push,PR,remote repository write or
publication occurs.

### Next fitted-cap gate:frozen read-only buffer-margin diagnostic

`2026-11-16-cfd-buffer-margin-plan.md`freezes exact clearance/miter bounds and
the existing single dyadic offset prescription. AABB lower bounds prune only
proven irrelevant pairs;exact surviving distances determine
`A=min(L²,D²)`. Auxiliary per-vertex rounding queries count collapse without
materializing offset coordinates,connectivity or a mesh. There is no tuning,
welding,triangulator,export/native conversion or solver.

Independent mathematical review clears the formula/pruning/ownership design and
requires explicit exact-oracle,rounding and resource controls. Parent expands
the missing-feature red from17to18to21methods,all21fail/0error before
implementation. This establishes no retained bounds or numerical result.

Evidence:`cfd-buffer-margin-20261116-dbkyj_po/`. The worker exclusively owns new
`margin.py`;parent owns tests/driver/review/source pins/one later bounded
read-only assessment. The frozen six-cut input loader/plan are copied unchanged.
No retained coordinate is loaded by this work yet. All completed synthetic and
prior evidence remains unchanged;the full release goal stays active/incomplete.

### Buffer implementation review and test-first repairs

The completed worker source is frozen before parent review. Its first combined
selection passes29methods in0.040s with three AABB overflow warnings.
Independent arithmetic,resource and parent-wrapper reviews then identify
implementation-only defects:unchecked rational ordering products,ambient NumPy
error handling,whole-cycle traversal,candidate backing omitted from scratch,
upward override ceilings,dyadic bit bounds,final deadline timing,and missing
gate formula/counter/witness/startup checks.

Parent retains four rounding faults,nine resource assertion failures,and twenty
gate assertion failures plus one injected startup error before repair.
A subsequent invalid circular test fixture is corrected separately;its
intersection is not a kernel defect. Both implementation-agent launches fail
before editing with`Model unavailable:opencode-go/deepseek-v4-flash`;parent
implements the repairs.

The expanded selection passes**47methods in0.255s,no errors or warnings**;
service457ms/CPU438ms/35.5Mpeak/0swap. Resource limits remain60s,4096bits,
32B²sharedwork,128Bexactpairs,B≤8192,2GiB/no swap. Scratch counts explicit
array backing,including bounded candidate-index owners,not Python/Fraction
allocations or process memory. No performance speedup claim follows.

The parent gate now independently checks the prescribed dyadic step/strict
inequality,production counters and canonical collapse witnesses,and rejects
startup/publication/receipt/source/input failures. Follow-up independent reviews
remain pending;the approval pin is unset. No retained coordinates,offset arrays,
triangulation,mesh,native conversion or solver are run by this checkpoint.
The accepted synthetic triangulator and every broader release gate are unchanged.

### Retained scalar buffer-margin diagnostic completed

Independent arithmetic/specification,resource/performance and parent-gate
follow-ups find no remaining concrete blocker for the scoped diagnostic.
The reviewed margin source`0c410361…`is pinned;final47methods pass0.272s.
The one actual attempt`fc79dc7a403c47a89c0833e8c7543141`returns
**`boundary-step-only`**,not initializer/mesh/scientific acceptance.

ExactA=L2=
`4263539488894643540793071769/20769187434139310514121985316880384`
(≈2.052819592684911e-7),S=2,h=2^-27. All7,148auxiliary per-vertex queries
have zero full binary64 collapses. The minimum edge is inner2913→2914,
original source-column IDs150296→150295. No offset coordinates are retained.

Diagnostic2.607719220s,wrapper2.700768777s;service2.762s/CPU2.732s/51Mpeak/
0swap. Metadata102266437pair-record positions,one exact distance call and
25332520maximum explicit array bytes remain within unchanged bounds.
The counters are not independent measurements;array backing is not process or
Python/Fraction allocation. An exhausted-exact-budget single-position tail
remains a nonblocking,unmeasured performance issue.

The parent receipt audit verifies attempt/completion/digest,source/coordinate
hashes,eight input identities,the exact selected edge length and h inequalities,
13archived parent+244accepted synthetic checksums and13inactive services.
It does not repeat the kernel's exhaustive separation/miter/collapse scans.
The result hashes to`a69cacb9…`;all exact bytes/receipts are in
`cfd-buffer-margin-20261116-dbkyj_po/`.

The next unfinished gate is represented/exported strict margin and the actual
retained triangulation/quad connectivity/valence/positive-initializer design,
followed by unchanged quality/resource requirements. No fourth retained mesh
candidate,triangulator,native conversion,solver or scientific support promotion
occurs. FullR0–R12 remains active/incomplete.

### Next fitted-cap component:canonical buffer constructor,synthetic only

`2026-11-16-cfd-buffer-representation-plan.md`freezes canonical identities,
direct exact recipes/single binary64 rounding,17-digit synthetic round-trip,
independent represented proof obligations and a shared60spipeline budget.
The design review requires exact recipe bit identity and explicit four-cycle
nesting;resource review adds input-bound conditional premise bytes,stage receipt
separation,pre-operation exact guards,sort accounting and peak-lifetime bounds.
These are implementation requirements,not new retained geometry evidence.

Evidence:`cfd-buffer-representation-20261116-rwz14hwy/`. Parent verifies all81
prior scalar-margin checksums before starting;that completed result remains
unchanged. Production conversion source invokes external Gmsh/native converters.
Both OpenFOAM templates request binary output withwritePrecision10;actual native
formatter/parser bit preservation is unmeasured,not inferred from that setting.

The synthetic constructor emits the specified11B/2canonical vertices and4Bquads
using88Bcoordinate+64Bconnectivity+16Bmacro-owner backing,plus a128-byte finite
workspace. Bdenotes combined boundary vertices. Input frozen prefixes share the
coordinate backing;Fraction/Python memory is outside this array metric.
Output is read-only **`constructed-unassessed`**,not a representation certificate.

Test-first receipts:12missing-API assertion failures;initial12methods pass0.043s;
review-driven expansion reproduces one assertion and three exception failures
for synthetic dyadic admission,exact allocation refusal and upward helper bit
limits. Repaired21methods pass0.043s;service208ms/CPU195ms/25Mpeak/0swap.
Independent constructor correctness follow-up clears its narrow scope;
resource/quality review remains pending here.

That review then reproduces a hash byte-bound mismatch and requires terminal
failed-budget disposal. Parent retains six assertion reds,then corrects hashing
to≤1024bytes/≤128rows and prevents failed-budget reuse. Added controls cover
allocation failures2–5,post-allocation expiry,intermediate exact-bit refusal,
recipe expiry and the final return deadline. Final28methods pass0.051s;
service212ms/CPU197ms/26.3Mpeak/0swap,no warnings.

Constructor`613fc141…`is now frozen after scoped correctness and targeted
resource clearance. Exact successful inventories168B+128bytes and33Brecord/
row work are tested;the constructor aliases original prefixes rather than
allocating another16Bsnapshot. Full-size fit remains unmeasured;largest
constructed small fixtureB=134. No zero-allocation,SIMD or speedup claim follows.

Independent checker,false-success/embedding controls,decimal/parser/pipeline
certification and a full-size synthetic measurement remain unfinished.
No retained coordinate is loaded,no retained constructor is run,and no fourth
mesh candidate,triangulator,quality optimizer,native converter or solver starts.
All full scientific/native/security/platform/installation/student gates remain.

### Independent synthetic buffer representation and decimal progress

Continuation of`cfd-buffer-representation-20261116-rwz14hwy/`retains51matching
constructor checkpoint bytes in`constructor-checkpoint-archive/`. Constructor
`613fc141…`and exact source`0c410361…`are unchanged.

New checker`9074d0f…`independently reconstructs exact recipes→binary64 bits and
canonical graph,strict turns,opposite incidence/boundary roster,conditional
macro-tube separation,actual bounded local contacts and four-cycle nesting.
It shares no constructor geometry helpers and ignores constructor-supplied
hashes. Typed/pinned synthetic premises bind its private original snapshots;
their clearanceAis still an external conditional precondition.

Review-driven reds reproduce caller-alias digest drift and final-report expiry,
then a weak-reference stale-z lifetime. Private represented snapshots and final
post-report deadline checks resolve them. Downstream contact/incidence/winding
controls run separately from early recipe rejection. Both scoped correctness
and resource follow-ups clear the checker. B=8valid geometry may exhaust the
unchanged32B²work cap;this is an explicit resource refusal,not relaxed admission.

New decimal`34f94875…`uses bounded canonical ASCII rows,private source and
encoded snapshots,bitwise round-trip/signed-zero/subnormal controls,and bounded
stream parsing. Review reds reproduce source aliasing and resource-versus-input
classification;repairs retain private88Bsource identity and treat insufficient
downward byte allowance as resource refusal. Final scoped correctness and
targeted resource follow-ups clear these repairs;cross-stage digest binding is
still a parent obligation.

Fresh combined evidence:`decimal-repaired.log`,**79pass/0fail/0error**,0.791s;
service906ms/CPU874ms/30.3Mpeak/0swap,no warnings. B=64literal integration
completes constructor,binary checker,decimal round-trip and parsed checker using
one sharedBudgetand matching coordinate/graph digests. This is not a completed
terminal receipt or a full-size run. No retained input is loaded.

Next:atomic stage/terminal receipt consumption and kill/partial-output controls,
parent-gate review,then the one frozen7,148-boundary synthetic pipeline under
unchanged limits. Retained realization,actual quad roster/initializer/quality,
mesh/native/scientific and all fullR0–R12acceptance remain incomplete.

### Receipt parent contract and bounded wire/I/O dependency

`2026-11-17-cfd-buffer-pipeline-receipts-plan.md`freezes the remaining worker/
parent state machine and trusted supervision requirements. Metadata validity
may only produce`receiptAccepted`;actual`pipelineAccepted`requires externally
pinned orchestration,an owned settled process/control group,matching request/
directory identity,actual exit0and an enforced bounded parent audit.
Publication expiry must fail even when completed-looking bytes already exist.
Kernel/scientific/resource limits are unchanged.

The168-entry prior representation checkpoint is verified/archived before work.
16pipeline API assertion reds are retained;worker/consumer/supervisor remain
unimplemented. The first necessary dependency,`receipt_gate.py`wire/I/O,has
10missing-API reds,then review-driven13assertion/1exception reds and3final
assertion reds. Fixes cover predecode structural limits,temporary/final
descriptor identity through fsync,SHA-allocation FD closure,streaming artifact
audit,stable chunk write/hash identity,ASCII encoding and charged zero-copy
short-write suffixes/key visits.

Final wire source`429aa9e3…`:24controls pass0.034s,service140ms/CPU122ms/
27.3Mpeak/0swap. This layer does not issue receipt/pipeline acceptance.
Actual kill/surviving-writer/blocked-audit tests and grouped source/metadata
reservation/cumulative counters remain required before full-size execution.
No retained geometry/native converter/solver or fourth mesh candidate runs.

### Receipt worker and metadata consumer: implemented, integrated fit refused

New evidence stage`cfd-buffer-pipeline-20261117-4u32wv20`preserves all382prior
wire-checkpoint entries and unchanged constructor/checker/decimal/wire sources.
Worker`3cdd9298…`and metadata consumer`d3cbf77a…`now exist;the earlier16missing-API
reds are historical,not the current failure class. Scoped correctness/resource
reviews close reproduced source-expectation,full-root backing,post-audit swap
and cumulative-accounting defects. Metadata validity still never implies
`pipelineAccepted`;trusted supervision remains unimplemented.

Actual no-descendant fixture SIGKILL after stage1produces-9/reaped/no terminal/
refusal. This is not empty-cgroup/writer-settlement acceptance.
Final-source B64probe refuses a128-record charge at131,025/131,072during the
parsed checker;source admission alone consumes33,802records. FailedBudgetis
terminal,returncode2. Initial failed probe and source identities are retained.

Fresh complete affected union:143tests,130pass/13assertion failures/0errors,
2.747s. All13integrated positive controls remain blocked by the work refusal;
positive producer guards prevent vacuous negative-control passes.
Separate19metadata/owner/late-expiry/SIGKILLcontrols pass0.230s.
No limit increase/reset,source-accounting exemption,larger substitute fixture
or full-size/retained/native/solver run. Integrated feasibility,terminal
success-path faults,trusted service settlement/audit and full R0–R12remain open.

### Integrated B64 work-budget repair without changing limits

`cfd-buffer-early-contact-20261117-_uzcqhu8`verifies all142prior pipeline
checkpoint entries. Checker`b05adeb7…`moves the existing strict AABBdisjoint
test before pair-queue insertion. Worker`55906d1c…`changes only that dependency
pin;constructor/exact/decimal/wire/consumer and the B64fixture/limits remain.

Queue11168→2592removes8576sort+8576scan charges per checker. Eight old/new
differential cases preserve exact predicate rosters/order,all representation/
graph hashes,certificate bounds and verdicts. Two assertion reds precede the
repair;83initial component and147initial complete affected controls pass.
All13previously blocked integrated positives now pass.

Actual B64worker work108319of131072/exact3840of8192/explicit peak5248624bytes;
all four stages/terminal complete. Both scoped reviews clear this code change.
More duplicate box tests/scalar allocation churn remain unmeasured;no runtime
speedup/zero-allocation/SIMD claim. Fixed pair backing did not shrink.

Six actual-process terminal expiry controls return2and refuse. The link/
directory-fsync/post-publication cases retain completed-looking terminal bytes.
These no-descendant fixtures are not trusted cgroup settlement. Parent
supervision,writer/audit controls,full-size and retained/scientific/native/
security/platform/install/soak/student acceptance remain unfinished.

### Owned synthetic supervision: source and adversarial controls

`cfd-buffer-supervisor-20261117-1c33ov1w` verifies all267 prior sealed entries;
the seven worker/consumer/component sources remain byte-identical. No goal
wrapper, commit, push, PR, remote write or solver/retained-mesh run is used.

New `owned_service.py`, `trusted_launcher.py`, `bounded_channel.py` and
`supervisor.py` implement fresh nonce/invocation-bound services, retained
MainPID pidfds/cgroup descriptors, a pre-geometry directory ownership barrier,
actual exit/elapsed/writer settlement, then a separately owned ≤5s auditor.
The auditor response is limited to4096 bytes during socket collection;
worker/auditor stdout/stderr are disabled. Both leases consume one absolute
parent deadline and its internal cleanup reserve. Metadata-only receipt
acceptance remains separate from supervised conditional pipeline acceptance;
`meshAccepted:false` remains mandatory.

Installed systemd262 removes the cgroup after normal MainPID exit even with
`RemainAfterExit=yes`. A distinct `kernel-unlinked-owned-cgroup` witness uses
the previously retained descriptor's device/inode, kernel unlink and dead
bound pidfd; it retains `populated:null`, not a fabricated events reading.
Path disappearance alone, wrong inode/path, changed manager cgroup association,
and unlink while MainPID lives refuse. Ordinary empty events retain their own
`events-populated-zero` witness.

Retained reds and independent source reviews drove repairs for losing-creator
adoption, policy-drift cleanup, exhausted cleanup reserve, early MainPID exit,
lagging manager status, forgotten surviving writers, wrong exit integers and
Boolean/integer aliases. Early capture failure still attempts proven owned
termination, but keeps unsupported settlement unresolved and private paths
retained. A post-exit writer observation is sticky even after later termination.

Complete affected controls: **216 pass, 0 fail, 32.588s** (149 unchanged prior
controls plus67 new). Test-service runtime32.746s, peak106.7M, swap0; this is
test-envelope evidence, not a worker allocation or speedup benchmark.
Actual service controls cover killed/nonzero workers with valid-looking
receipts, surviving writers, blocked/completed-looking/overflowing auditors,
wrong peers/invocations, request/source/input/directory swaps, shared-deadline
exhaustion and unresolved cleanup propagation.

Scoped source review clears the final candidate, not external launch or release
qualification. Reviewed11-source manifest SHA256:
`1f3752d7d2e1f0f1e133c6ab9256827b00a5ec2c2e49991f8298c7d181c45767`.
External pinned-bootstrap B64 qualification is the next gate. Full-size,
retained mesh/scientific/native/security/platform/install/soak/student and
R0–R12 acceptance remain unfinished.

Administrative cleanup rechecked288 explicitly retained unit/invocation IDs;
all288 are inactive after89 targeted failed-state resets. Every reset's actual
terminal properties were journalled first. No manager-wide reset or private
path deletion was performed.

Bootstrap follow-up adds original outer-deadline propagation through setup and
bounded recovery/publication. Recovery records the complete creation nonce,
invocation and captured process/cgroup identity before targeted termination or
explicit unresolved handoff. Actual cleanup-failure/live-writer and expired
execution-window controls pass. Final union: **220 pass, 0 fail, 34.110s**;
parent test service34.293s/101.6M/0swap. Docs:60pass/2,291assertions.

Final V3 manifest SHA256:
`ee3b0d3c6d6be520c7fdc297772e40fc792fa42676caa25fddf3d49ac6d7a591`.
Supervisor`8714ca3e…`, owner`b25cff18…`, channel`d8b0b3b…`,
launcher/auditor`dc5e6871…`; all seven worker/component pins remain unchanged.
An externally hash-checked verifier executes the exact reviewed bootstrap bytes,
which verify that external manifest and the exact supervisor bytes before launch.
Its monotonic deadline is anchored before the qualification service is created.

V3 B64 qualification `reviewed-b64-r4svn0n9` is conditional-pipeline accepted,
with `meshAccepted:false`. Request SHA:
`8187d552756ed5b64c0562123035ca07ba1106ffcae8b40be7e856ee3c1b2ec5`.
Supervisor384.946ms; actual worker254.617ms and auditor50.438ms, both exit0.
Both services retain the kernel-unlinked owned-cgroup witness, no observed
post-exit writers, confirmed cleanup and independent inactive-unit rechecks.
The actual canonical282-byte auditor response and its hash are retained.
Terminal snapshot before publication: work106841, exact3840,
maximum explicit backing5248624bytes; this is not a final-publication counter.

V2's earlier successful process chain lacked retained audit-response bytes;
it remains partial-retention evidence, not the final checkpoint.
No full-size/retained mesh/native/scientific or broader release gate is promoted.

Final supervision checkpoint: **3,686 sealed files**,
`SUPERVISION_CHECKPOINT_SHA256SUMS` SHA256
`77e64a2dc9b400c9c770c6398558ea24f90291c944726bd6b67d1f0719ce04b9`.
All267 prior entries and18 copied source/test/fixture files reverify. A final
owned-unit sweep rechecks401 explicitly retained unit/invocation IDs inactive;
40 additional targeted failed-state resets retain their pre-state journal.
Failed logs, prior manifests/sources, unsupported-capture outcomes and private
paths remain. The next unfinished component phase is the separately frozen/
reviewed7,148-boundary synthetic pipeline; retained admission stays disabled.

### Single frozen full-size synthetic pipeline

`cfd-buffer-full-synthetic-20261117-19rtnufc` rechecks all3,686 supervision
checkpoint entries and copies the eleven reviewed sources unchanged.
The independently reviewed literal is an inner clockwise square with432vertices
and outer counterclockwise square with6,716vertices: total7,148. Exacth=2^-27
and conditionalA=2^-20 are frozen before generation and execution. No retained
geometry or old rejected mesh construction is used.

The immutable SoA generator and independent axis/corner/directed-gap preflight
have12 controls. Input bytes are generated once through reviewed source
`d427d9d9…`, totaling114,368coordinate bytes. Input manifest SHA256:
`54af89004292cc0fcb2ca546e119756fdcc7d3414a0bbbc6c4bd5176e72b0c01`.
Request SHA256:
`bfb87d5366de5144cdd44cbfce2cdce695d838ee3bb20a2f42e179bd2584ecf9`;
attempt`12bb1592ac9240cc9efe82e62775cc74`.

A bootstrap preflight stray-file omission and publication-deadline gap are
reproduced before repair. Success-looking stored result bytes are now explicitly
provisional; original deadline checks after durable publication and actual zero
bootstrap/controller exit are mandatory. No full worker runs in those controls.
Final bounded union: **242pass/0fail,34.440s**, including the unchanged220 plus
12generator and10bootstrap controls. All frozen bytes and exact launch/controller
sources pass independent pre-execution review.

Exactly one actual full-size run executes under every unchanged limit:

| Observation | Actual |
| --- | ---: |
| Worker service elapsed/exit |14.420969s /0|
| Auditor service elapsed/exit |0.056863s /0|
| Completion including durable result publication |14.566641112s|
| Controller through manager completion |14.636722207s|
| Vertices/quads/edges/boundary edges/Euler |39,314 /28,592 /67,906 /21,444 /0|
| Artifact payload |3,492,611bytes|
| Terminal pre-publication work/limit |8,891,386 /1,635,004,928|
| Terminal exact contacts/limit |428,880 /914,944|
| Terminal maximum explicit backing/limit |20,958,809 /67,108,864bytes|

Both owned services have actual exit0, no observed post-exit writer, held
kernel-unlinked cgroup emptiness witnesses, confirmed cleanup and independent
inactive-unit rechecks. All14 output files, actual artifact/stage hashes/sizes,
binary/parsed agreement and every frozen original vertex byte—including signed
zeros—pass retained-evidence checks. The actual282-byte metadata auditor response
is retained, SHA256
`463ecc07dfe25f5d3e9f971565219866480229c7b8128aeb0df1d422917b4e5f`.

The terminal counters precede their own publication; they are not unretained
final counter values. Explicit backing is not Python allocator activity or
worker RSS. Parent-monitor peak17M is not worker peak. One observed run is not a
speedup, SIMD, zero-allocation or worst-case runtime claim.

Actual owned supervision grants conditional full-size synthetic pipeline
acceptance only. Independent actual-result review clears this component scope:
request/source/deadline linkage, actual worker/auditor status, both cleanup
records and all stage/terminal records are consistent. Digest checks remain
retained auditor/parent execution evidence; no commands ran in review.
Final evidence seal:1,924 entries in `FULL_SIZE_CHECKPOINT_SHA256SUMS`,
SHA256 `9dc937d21ab66297fd8e0cba069cc3a255c9f20e6484d3b594c9739463297929`.
All3,686 prerequisite entries and35 copied files reverify, as do the frozen
input and actual artifact/stage hashes. Four review snapshots are archived.
All158 explicitly recorded owned unit/invocation IDs are inactive;57 targeted
terminal failed-state resets retain their pre-state journal. No service restart,
manager-wide reset or private-path deletion. Docs60pass/2,291assertions and
`git diff --check` pass. The single full-size attempt must not be repeated.
`meshAccepted:false`; retained admission, central fitted graph/initializer,
quality/native/scientific/security/platform/install/soak/student and fullR0–R12
gates remain open. No commit, push, PR or remote write occurs.

### Next native checkpoint: checked child setup error reporting

Read-only investigation confirms setup `dup2`, writer relocation/CLOEXEC,
fallback `getrlimit` and signal-mask failures currently close the private pipe
without an errno record and exit126. Empty EOF can therefore emit `started`
and report ordinary exit126. The bounded plan reuses the existing ABI1 private
integer record; it does not classify every exit126 as bootstrap failure.

Plan: `docs/plans/2026-11-17-xfoil-preexec-reporting-plan.md`.
Thirteen relevant before files and pins are retained in
`xfoil-preexec-report-20261117-j8vwwxv0/before/`; the frozen native contract
digest remains unchanged. Native implementation/build/runtime controls have
not yet begun. Test-only compile-time fault identities, instrumented-old reds
and exact errno/write controls are required before closure. Production
migration, native ownership and SEC-2026-010/011 remain open.

The checked reporting repair is now implemented and independently reviewed:
setup126 uses the original error writer before relocation and fd3 afterward;
failed exec127 shares the captured-errno reporter. SIGPIPE suppression is confined
to that nonreturning path; normal executable signal semantics remain unchanged.
Gate125, first-stop precedence, wait-status ownership and the frozen ABI/decoder
are unchanged. No production migration or real XFOIL run occurs.

Seven retained old-source reds become explicit `exec`126 settlements with no
`started`, no execution marker/output, reaped1, actual helper exit0 and all EOF.
Five direct modes preserve original errno across EINTR/one-byte writes and cover
zero/partial refusal plus real readerless pipes for126/127. Removing suppression
in a disposable copied source yields signal13 in both cases.

Affected controls: **219pass/0fail/3,096assertions,8files,20.63s**.
Docs60pass/2,293assertions; TypeScript no-emit and `git diff --check` pass.
Three added test/fixture paths stay pending; inventory
887/848pending/18fixed/21reviewed-clean. Full descendants, failure teardown,
compiler abort, admission credits, STOP/error collisions, SEC-2026-010/011 and
native-platform release gates remain open.

Native reporting evidence is sealed in `xfoil-preexec-report-20261117-j8vwwxv0`:
57,292 entries including the retained private compiler cache, checkpoint SHA256
`e53a8540488fae5a2ce49b9220de5ca4265de4cab01a610e4e481639873df098`.
Before/after bytes, eight old and fifteen qualified static x64 artifacts,
SIGPIPE mutant and failed/success logs remain. Ten recorded test services are
inactive/MainPID0/no cgroup; no restart/reset. Actual compiler cancellation and
staging/lock settlement remain the next bounded native obligation.

## 2026-11-17 — compiler cancellation and committed Greptile reviews

Evidence: `xfoil-compiler-cancel-20261117-gr_pvr5h/` (not sealed). Actual pinned
Zig executable controls use private test caches, verified cached archives and
an observed SIGSTOP barrier; no substitute compiler or student-runtime change.
Retained reds reproduce lost cancellation reason, unproved-cleanup path deletion
and observer/cancellation first-cause ordering. Typed command/build cleanup
errors retain staging/lock when settlement proof is unavailable. Ordinary
proved cancellation preserves the identical reason object.

Compiler/runner checks: **19pass/148assertions/3files/27.24s**.
Packaging/docs: **69pass/2,330assertions**. TypeScript no-emit passed at that
checkpoint. Independent scoped review found no newly introduced compiler
cancellation regression. Denied signal delivery, filesystem-removal failures
and late-abort/publication races remain unqualified; the withheld group-empty
probe does not prove continued maintenance of a live escaped process group.
Compiler affected qualification/evidence closeout remains unfinished.

Two Greptile Plus static reviews returned confidence5 with no comments:
committed CI/integration changes from `c02c6c1f`, then committed dependency
overrides/XFOIL fallback fixtures from `096d9235`, both through
`26f0d0babd9fc2b951c35a5eeddbb60177c53f25`. The CLI excluded89/90 uncommitted
files, including the current native repairs. Neither review ran tests, builds
or solvers. Exact JSON, warnings and scopes:
`greptile-review-20261117-gvm3djif/`. Additional credits consumed were not measured.
Disposable fixture-only restrictions remain; no production service, variable/
secret addition, commit, push, PR, remote repository write or publication.

### Native descendant ownership: first integrated control

Evidence: `xfoil-descendant-owner-20261117-gb0g126p/` (not sealed). The reviewed
plan is `2026-11-17-xfoil-descendant-ownership-plan.md`; the frozen ABI contract
and decoder remain unchanged. Before bytes and root-only-red artifacts are
retained. Old helper: adopted separate-session worker receives no TERM and
expires on its own8s watchdog; timeout/root7/reaped2 follows.

Integrated C kernel uses fixed256-entry PID/fd/flag arrays, two transient handles
and a4KiB advancing scanner. Consuming waits discard all scan/token state before
another PID lookup; dormant borrowed identities retain escalation state.
Root identity is registered before gate release. Cleanup-failed publication
does not permit owner exit before ECHILD/root accounting and final drainage.

Initial actual adopted-worker control: **1pass/14assertions/1.03s**. TERM
acknowledgement, root7, reaped2, no watchdog expiry, actual helper exit/all EOF/
retired identities and unrelated sentinel survival are recorded. This does not
prove exactly one signal syscall or broader family/retained-owner acceptance.
Internal compile-time syscall-substituted scanner controls: **2tests pass**,
10 C controls, including split tokens, consuming reset, advancing-pass fairness,
signal-call counts, dormant escalation, failed borrowing, overflow and counter
saturation. They never fork/signal a real process and are not kernel-family
qualification. Independent source review found no concrete C finding but holds
acceptance for adversarial evidence/baseline comparison.

Bootstrap/pre-exec/channel regressions, family/quarantine/failure-driver controls,
real257/1025 limits, admission-credit lifetime, production migration and
SEC-2026-010/011 remain open. No retained mesh/scientific/native-platform/
installation/soak/student or full R0–R12 acceptance follows.

The complete current bootstrap/pre-exec/channel file passes **56tests,
506assertions,134.07s**, including actual full data/receipt pipe controls.
This precedes the later scheduler extraction and is not final-source acceptance.
Review found two vacuous internal assertions: manual scan scheduling and an
end-of-batch reset masking missing per-status reset. The real main-loop stopping
scheduler is now shared with the invariant control; substituted waits inspect
reset/identity retirement before the next consuming wait. Descriptor liveness,
reuse and root-alias closure are checked. Three disposable mutants fail their
specific assertions: reap-before-EOF, missing immediate reset, duplicate root
alias close. Matching source/result bytes and earlier failed fixture setup
attempts remain in evidence. No production algorithm change was required.

Initial double-fork and nested-subreaper cases finish1046/1027ms with root7,
reaped3 and no outer-driver adoption. Review then identified a watchdog-based
false-pass: eventual reaping alone could admit the old helper after8s. Positive
tests now require elapsed<5000ms and no worker-expiry marker. Both old-helper
family cases are retained as negatives:8043/8052ms, expiry marker present,
acceptance false despite exit/root7/reaped3. The separate abandoned-helper
negative is rejected after the outer subreaper adopts/reaps the escaped family.
Do not rerun these completed old-helper negatives as routine qualification.

A fixed test-only KILL-refusal build now exercises actual retained ownership:
one cleanup-failed/resource/reaped1/remainingDirect:null is delivered, helper
and live nested intermediate/worker remain through another1100ms, then an
independent release permits KILL/adoption/reaping. Total4236ms; actual helper
exit0, outer ECHILD/adopted0, all EOF and all recorded identities absent.
No second terminal receipt is emitted. This initial candidate passes1test/
11assertions; source/driver follow-up review, cadence and post-fork blocked/
broken receipt controls remain required. It is not final quarantine, admission
manager, shutdown, platform or security closure.

Receipt-fault follow-up adds two retained driver-mode assertion reds, then real
post-fork reader closure and actual4096-byte kernel-full receipts with control
EOF. Each case keeps both nested identities live until independent release;
helper exit70 follows retirement/outer ECHILD/adopted0/all data EOF. Reader
closure explicitly records receiptEof:false; the blocked pipe verifies/strips
known filler and records actual receipt EOF. Ready/started without terminal
remains decoder failure. The delivered cleanup-failed case traces the late
adoptee's single successful KILL with no TERM. Raw bounded traces are retained.
Current8-test/82-assertion batch passes50.49s before the next repair below.
Quarantine fresh-pass cadence is tested with a substituted clock, not measured
on the live kernel. Scoped review clears these controls, not full ownership.

The same review confirms a new kernel regression: normal-running adopted zombies
were not consumed while the root stayed live. An actual32-worker barrier retains
the red:4578ms/fallback release/progressfalse, despite later root7/reaped34/EOF.
The root and every factory/worker own independent8s alarms; the failure retires
without generic live-helper killing or evidence deletion.

Centralized running-phase reaping is restored. A running batch ends on first
stop and defers all stopping work to the next turn, preserving the shared
64-status budget and fresh-scan requirement. Actual repaired control:62ms,
32worker identities absent while root lives, then root7/reaped34/outer ECHILD/
adopted0/all EOF. Internal controls now cover16 cases, including root exit
mid-running batch,65 ready statuses over two turns, WNOWAIT/noncommitted status,
missing-root ECHILD refusal, malformed tokens and quarantine cadence.
Three selected tests pass47assertions/25.49s including compilation. Current
source/bootstrap/pre-exec affected regressions and independent running-reap
review are still pending. No release/security disposition is promoted.

The running-reap follow-up finds no C regression. A test-only helper-exit
false-pass is corrected by requiring helper0; an actual disposable mutant
emits the valid terminal then exits70 and is rejected. The current complete
bootstrap/pre-exec/channel file passes **56tests/506assertions/121.95s**.

Production-limit fixture APIs first retain two assertion reds. Fixed257 live,
TERM-resistant workers then trigger the unchanged256-slot resource gate:
1202ms/root7/reaped259, helper0, outer ECHILD/adopted0/allEOF and every worker
identity absent before8s expiry. The33 fixed cumulative waves use at most32
workers at once; the root reaps its own factories while the helper consumes
exactly1025 adopted worker statuses. Actual76ms/resource/root7/reaped1026
includes the root, not those33 factories. Each process owns an8s alarm.
Both run under TasksMax320 without raising limits; **2tests/2,576assertions**
pass15.52s including compilation. These elapsed observations are controls,
not comparative performance measurements.

Independent review clears the bounded resource/running-reap slices. Current
audit inventory895paths/856pending/18fixed/21reviewed-clean adds seven ownership
fixture/test paths without disposition promotion. Complete current native
affected checks, compiler/packaging/docs/TypeScript evidence closeout, general
procfs/pidfd/signal failures, production integration/admission/shutdown and all
native-platform/security/scientific/install/soak/student gates remain unfinished.

The first combined native affected unit
`aerotui-owner-affected-current-gb0g` times out124/180s in the old automatic-pipe
capability reader-failure fixture, before the native cases. It is failed evidence,
not a full affected pass. Two isolated diagnostic copies pass the second case
alone; the two-case sequence plus GC reproduces open fd3/fd4 wrappers after
SIGKILL and requires its1500ms rescue. Exact underlying Bun close behavior
remains unlocated; this matches the earlier unsupported automatic-wrapper path.

The capability fixture now follows the existing caller-owned all-five transport
amendment, with continuous4KiB readers, separate retirement, explicit parent
writer closure and bounded exit/reader/disposal waits. Child inherited sockets
are nonblocking: initial EAGAIN reds precede bounded readSync handling. Exact
positive bytes/EOF assertions remain. Prompt failure is independently timed:
child closes0.514ms and reaches removal17.284ms after the injected data failure.
A disposable mutation deferring rejection until EOF fails at4985.68ms, not an
accepted watchdog-driven completion. Native generic family-fixture teardown
is still a separate open obligation.

Final bounded native selection: **165pass/0fail/3,483assertions/9files/35.04s**;
service35.082s/506.9Mpeak/0swap. Current compiler/build/packaging/docs:
**88pass/0fail/2,478assertions/6files/31.16s**. TypeScript no-emit and diff checks
pass. Scoped review clears the demonstrated kernel/resource/finite-probe slices.
Final native logs retain worker identity/start records and signal traces; no
general allocation, speedup, platform, security or full release claim follows.

Bounded checkpoints are sealed and rehashed:
compiler135 entries (directories included), SHA256
`d8c651fa60661926791aa7717bbdd902f871b3c0556c9e7eb22e5cf99f826377`;
owner170,770 entries, SHA256
`b5a46fa744b37b198cfb84cce6e34f126a566584e294d8e8fe0a003aa01bab85`.
The owner audit matches40 source/contract inputs and18 static x64 artifacts/
manifests to exact recipe, source, hash and ELF identities without compiling.
Thirty-seven owner and seven compiler recorded services are inactive/MainPID0/
no cgroup, with no reset/restart. Before bytes, original reviewed compiler
candidate, all failed tests/timeout/diagnostics/mutants and raw final identity/
signal evidence remain. Future builds must use a fresh private HOME/TMPDIR.
General native discovery/pidfd/signal failures are the next unfinished controls;
the overall R0–R12 objective and all previously listed release gates remain.

## 2026-11-17 — fixed ownership primitive-failure qualification

Plan:`2026-11-17-xfoil-primitive-failure-plan.md`; fresh evidence:
`xfoil-primitive-faults-20261117-9duhfgx9/` (not yet sealed). Fourteen code/
contract inputs match the sealed bounded-owner packet before modification;
its private HOME/TMPDIR stay unused. The only production C addition is a
default-erased first-stop observer supplying the exact original timestamp.
The default helper stays byte-identical:39,720bytes, SHA256
`4d201cd56b5fb460267cd9ec60e23767a864751da5cbcaf2a6f5586195290ab1`.
ABI1, receipt decoder, resource limits and scientific gates are unchanged.

Six fixed compile-time controls exercise actual native ancestry/pidfds/waits:
persistent proc-open EACCES, proc-read EIO and non-root pidfd-open EACCES;
one-shot non-root ESRCH/EINTR; denied TERM with real KILL. Persistent faults
retain both live nested identities through cleanup-failed until independent
release, then retire with helper0/outer ECHILD/adopted0/allEOF. Transients require
same-PID lookup success after exactly one injection. TERM denial requires real
intermediate KILL1000≤delta<1500ms from the original stop and the late worker's
first successful KILL/no TERM within250ms. Deterministic unrelated-descriptor
reuse detects a stale scanner alias. No actual kernel permission loss is claimed.

Trace rows have contiguous sequence numbers, nondecreasing timestamps and one
last successful completion record; sticky trace refusal is reported only after
the real helper returns. Retained reds:6pass/9missing-API failures, missing-stop
observer3pass/1failure and valid-positive/backward-clock rejection. The corrected
cohort passes16tests/1,891assertions/18.83s.

All11 fixed mutants reject at their intended assertions, not compile/import/
watchdog failures: six disabled injections, missing scanner invalidation,
immediate KILL, renewed late grace, trace refusal after recovery and truncated
completion. The trace-refusal mutant completes ownership retirement before
wrapper exit71. Raw sources, manifests, consumer copies, driver observations
and failed workspaces remain. Independent source/evidence review grants scoped
clearance; complete affected/build/docs/TypeScript and sealing are still pending.
General fixture failure teardown, STOP/exec collisions, compiler denied signals/
filesystem/publication races, admission/storage lifetime, shutdown/production
migration and all platform/security/scientific/install/soak/student gates remain.

Current affected qualification passes **172tests/5,316assertions/10native
files/54.71s**, plus **91tests/2,498assertions/6build/packaging/docs files/26.35s**.
TypeScript no-emit and diff checks pass. The read-only audit matches44 current
inputs and24 static x64 artifacts/manifests; eleven recorded services are
inactive/MainPID0/no cgroup. Inventory898paths/859pending/18fixed/
21reviewed-clean adds three primitive fixture/test paths without promotion.

Primitive checkpoint sealed/rehashed with106,471 entries (directories included),
manifest SHA256
`7c9e4a945f9610656ef711f56c43c59786fc5d870f5c12b108a7319d150f218d`.
No sealed private HOME/TMPDIR is reused. The next shared-fixture teardown design
addresses the generic `runCase` live-helper SIGKILL/unconditional deletion path;
its implementation/acceptance has not begun. Broader release work continues
without creating another goal wrapper or publishing/committing changes.

## 2026-11-17 — generic native fixture failure teardown in progress

Fresh evidence:`xfoil-fixture-teardown-20261117-txxp6sbm`; fourteen code/contract
inputs match the sealed primitive checkpoint. Task1 extracts the generic
runner into a test-only module without changing its body:58tests/510assertions
pass; independent source normalization and review find no extraction regression.
The existing helper-SIGKILL/unconditional workspace deletion remains deliberately
unrepaired pending a safely contained behavioral red.

Two GPT-6.1 Sol subagent work streams handle extraction/driver implementation
and read-only design/source review. The selected test-only outer subreaper has
a fixed six-record handshake, two-reservation fixture scope,9s drain/10s backstop,
and independently outer-anchored8s descendant timers. This is not the production
eight-slot admission manager or a runtime migration.

Missing observer/timer/builder APIs retain reds before implementation.
Pre-START and serial receipt-consumer hooks plus existing native controls pass
62tests/528assertions. A timer control exposes Bun's process-relative `hrtime`;
the test-only native CLOCK_MONOTONIC binding fixes the origin without changing
timing gates. Seven timer/refusal controls pass32assertions. No-fork outer
parser/semantic controls now pass101internal cases plus2Bun tests/13assertions
after review rejects early outer return without ECHILD and a wrong budget
injection flag. These controls do not establish runtime containment.

The first real child-Bun attempt fails before the prepared/injected handshake
(protocolValid:false, outer ECHILD, zero adoption). It is failed setup evidence,
not the desired destructive-teardown red. Original sources/logs/workspaces
remain; setup diagnosis and the independently observed injection barrier are
unfinished. No teardown fix, current full native qualification or release/
security gate completion is claimed.

### Fixture-teardown continuation

- Actual old cleanup red: supervisor SIGKILL9, workspace deleted, two adopted
  descendants, outer ECHILD at8003ms. Eight matching sources/three artifacts
  retained. Delayed-start negative:1533ms observed delay, two adopted/reaped,
  ECHILD at8001ms, no external backstop.
- Real deadline control: owned until9101ms, ECHILD at9103ms/adopted0.
  Early-return mutant:9001ms; independent guard reaps its escape by9102ms.
- Replacement initially passes67tests/574assertions; outer cleanup/budget
  controls retire in3071/5517ms with no escape and failed evidence retained.
- Diagnostic conversion/output escape has three retained reds, then14tests/
  85assertions pass. Six strengthened live-family ordinary/null-prototype/
  throwing-toString controls pass3060–3062ms/5505–5508ms, including actual typed
  records, mandatory retirement promises and retained admission.
- Missing receipt and reader-error/EOF controls pass. Destroyed stdout remains
  a blocker: Bun synthesizes `end` after explicit destruction, and the current
  runner incorrectly admits it as EOF. Trace/source/log remain; fixture-only
  repair and remaining adversarial/affected qualification are unfinished.

The reader-loss repair now passes18controls/157assertions: explicit destruction
records end6/premature1, while a reader error followed by genuine EOF records
end7/error1. Natural EOF compatibility remains intact. Lease QA retains a
5000.464ms late-disposal credit-upgrade red; the clarified fixture policy keeps
published retained credit permanently. A second boundary red completes disposal
at5010.035ms before its delayed timer callback. The corrected actual-completion
accounting passes22controls/206assertions, including5010.019ms retained credit.

Four private-copy mutations on runner`86f3b66a…67187e6` reject with full valid
handshakes and actual outer ECHILD: helper-kill(8003ms/adopted2), failed-evidence
deletion(3061ms/adopted0), admission-drop(5351ms/adopted0) and diagnostic escape
(5515ms/adopted0). All identities absent; no external backstop. A zero-launch
preparation failure caused by a source-generation change remains separate
evidence. No compiler invocation or live source mutation was used.

Final handoff-source checkpoint candidate`6353dd97…582af17d`:221native tests/
5770assertions, two expected child-only skips,124.37s/795.8MiB/no swap;92build/
packaging/docs tests/2501assertions; TypeScript and diff checks pass. A bounded
child-end release now propagates existing reader failure while its gate remains
held (1.545ms) and refuses silent handoff stalls at5000.460ms. Holding actual
duplicate endpoints until after the preparation/failure budgets yields retained
transport failure at10004.204ms, not fabricated EOF; all ten wrappers close.

Three current-source mutants reject: failed-evidence deletion3066ms, admission
drop5509ms and diagnostic escape5506ms. Current helper-kill rejects lost/SIGKILL9
at3061ms but has adopted0 because the native helper retired its family just
before that injected kill. Its two-escape expectation is unmet, not rerun;
earlier two-escape evidence remains. Source/artifact/service audit and seal are
pending. Production migration, other native targets, scientific mesh admission,
full source/compiled acceptance, installation/soak and student trials stay open.

**Fixture checkpoint sealed:**123,590 entries, SHA256
`6b0fec6b659fe98ebd8e604c63685f5d37066b76a8e85db34acbcfd191186b53`
(`xfoil-fixture-teardown-20261117-txxp6sbm/FIXTURE_TEARDOWN_CHECKPOINT.jsonl`).
Full manifest verification passes;56source inputs/25static x64 artifacts match;
57owned services retired. Independent GPT-6.1 Sol source/evidence review clears
the scoped checkpoint. Sealed HOME/TMPDIR must not be reused. This backlink is
post-seal documentation only; code/test/helper pins remain unchanged.
Next: STOP/reported-exec-error collisions, remaining compiler edges, production
ownership/storage/shutdown integration. No full-release or SEC-2026-010/011
completion follows from this fixture checkpoint.

The next design-only slice is
`docs/plans/2026-11-18-xfoil-stop-exec-collision-plan.md`. Scoped review confirms
that refusing an ABI1-unrepresentable settlement with exit70 **after** native
retirement fits the existing contract; exit70 supplies no caller ownership
proof. Decoder/ABI/first-stop/root-status semantics stay frozen. Concrete
test-witness grammar and schedules are being specified before any new harness,
native main change, build or runtime experiment.

### STOP / exec-error collision — harness freeze and first API batch

Independent GPT-6.1 Sol follow-up review clears the pre-report TERM/expiry/
release-reader barrier and exact per-kind PID/start identities. Immediate STOP
must follow a complete report-ready witness; root release acknowledgment and
actual unchanged wait status are required. Wrong-subject RELEASE/EXEC_READ/
OUTPUT frames are explicit negative controls.

Source review rejects the proposed natural drain-expiry schedule: non-exit
relay discard prevents a blocked outer stderr pipe from retaining the finite
payload. Case12 instead uses a fixed test-only stderr EOF-unavailability hook,
with separate kernel EOF/injected EAGAIN witness, unchanged deadlines and no
backpressure/overflow qualification claim. That contract is reviewed and frozen.

Fresh private stage:`xfoil-stop-exec-collision-20261118-2p1xv3rf/`. Before code
changes,13required predecessor inputs match;57snapshots and the exact default
39,720-byte helper/manifest are preserved. Sealed predecessor HOME/TMPDIR remain
unused. Pure fixed-purpose builder/API reds are the first active task. No native
behavioral repair, harness run or passive-seam equivalence build has begun.

Fixed build API batch retains11passes/24missing-API reds, then passes35pure
tests/175assertions. Separate helper/owner purposes pin included main/fixture
hashes and fixed16 selectors; pre-abort preserves exact Error/null-prototype
reasons before input validation or I/O. Builder`c6a55ee3…a4f08e` and test/source
pins are retained in the fresh stage. Spec/quality review is active; native
compile/cache branches and collision behavior remain unqualified.

Typecheck's test-only TS2769 selector mismatch has a retained red and a literal
[name,selector]table correction;35tests/175assertions and fresh TypeScript pass.
Independent spec/quality and narrow correction reviews clear the API-only
batch (`API_SCOPE.json`). Passive-seam/source-normalization qualification is
active next; native collision behavior and compile/cache paths remain open.

Passive-hook batch:`main.c` now has four guarded hook definitions/call sites;
all other bytes normalize exactly to original`cf6e04a4…ca16c7d`. Missing-hook
red3pass/4fail precedes green7pass/16assertions. One cold default compile
(15.017s,847.2MiB) produces a byte-identical39,720-byte static ELF,
SHA256`4d201cd56b5fb460267cd9ec60e23767a864751da5cbcaf2a6f5586195290ab1`.
Passive source is`6f28d38f…a5b32e2`; independent spec/quality review clears
only that instrumentation/default-equivalence scope. Five build inputs match;
six recorded API/passive units are retired (`PASSIVE_SCOPE.json`).

The next task is the fixed helper wrapper and its explicitly approved no-fork
parser controls. The exact `exec-collision-self-test` entry exists only in the
two planned test binaries; it cannot change a compiled case or launch a native
job. Overridden-hook execution, the independent collision owner, actual
old-source collision reds and behavioral repair remain unqualified.

The helper task's initial setup attempt launches nothing: wrong derived stage
path, then version-only lookup selects Bun1.3.5. Its failed-setup log remains;
it is not a missing-source or collision red. Parent confirms the exact Mise
Bun1.3.14 executable and approved private stage, records unchanged inputs and
authorizes the original still-unlaunched unit IDs. Only a pending TS scaffold
exists so far; its binary-execution group must also exclude non-Linux/x64 hosts.

Corrected helper foundation: missing-source red0pass/8skip/1fail; four sequential
cold fixed-case builds (1/4/12/13)51.455s/843.4MiB; green9tests/205assertions.
Four no-fork parser self-tests each pass59checks;32invalid-argument invocations
leave empty working directories. Source/helper artifacts and7inputs match;
TypeScript passes. A final aggregation assertion misreads no-index diff exit1;
the retained failure is followed by a read-only whitespace audit (empty Git
outputs/no trailing whitespace/final newlines/tracked diff clean), not a test or
build retry. Source review is active. No live collision/native job has run;
the independent owner, remaining12variants and behavioral repair remain open.

Helper C source review clears the frozen instrumentation scope. TS integration
is held for an ordinary-test cache prerequisite regression: an exact disposable
7-input/empty-cache copy reproduces1pass/8ENOENT failures without binary
execution. A strict private request-file qualification mode is being added:
ordinary tests skip only the explicitly prepared controls; matching mode runs
all controls, while stale recipes/malformed requests must fail. No new
environment variable or native/production case selector is introduced.

Qualification-mode controls now produce ordinary1pass/8explicit skips with the
cache still empty; matched explicit mode9pass/205assertions; stale recipe7pass/
2intended failures; malformed request1intended failure before binary/cache work.
TS`27df110d…2203fa3` changes only the mode gate; C/main/builder are unchanged.
TypeScript and whitespace pass. Narrow review remains before owner work;
none of these component results is collision/retirement evidence.

Follow-up review resolves the ordinary-cache finding. A separate source-derived
race amends helper clearance for oversized cases9/10: native overflow stop can
send TERM before post-write/exit witnesses finish. Case8 is distinct (partial
classification occurs only at EOF). The next helper generation must arm the
same absolute expiry and ignore TERM before9/10 write any bytes, without FIFO
holding or release acknowledgment. Focused source-order reds/new artifacts are
being prepared; actual contained witness/status proof still awaits the owner.

New helper`71f7c8a7…a8795e9` extracts unchanged absolute-expiry/TERM setup and
selects it before9/10 wire output, without FIFO/hold/ack; case8 remains unchanged.
Source-order red1pass/2fail precedes green3pass/18assertions. Six sequential
artifacts(1/4/9/10/12/13)78.528s/754.8MiB/no swap match7inputs and static ELF/
recipe hashes. Explicit controls13pass/307assertions; ordinary cold1pass/
12qualification skips; stale/malformed controls reject. TypeScript/whitespace
pass. Follow-up review is active; no live protection/status/retirement proof.

The9/10 source/component correction is review-cleared. Independent-owner
foundation is now active with fixed C parser/self-test and explicit private
`owner-self-test` qualification mode; ordinary tests must remain cache-independent.
This batch cannot launch normal owner/helper jobs. Live containment and
old-source collision/provenance reds still precede any production behavioral fix.

Owner missing-source red:1pass/1expected failure/14qualification skips. The first
owner compile fails on duplicate`_GNU_SOURCE` against the existing builder flag;
owner`3fdb4e21…88dc05`/42,190bytes and TS`202f55fb…496d7` are preserved with
`OWNER_FOUNDATION_BLOCKED.json`. No owner binary or parser/native job ran.
Authorization permits only that redundant line's removal and one new GNU-suffixed
preparation unit, then planned no-fork controls if it succeeds. The original
failed unit retains its failure state with no PID/cgroup/tasks; failed cache
and lock are absent. Owner C is registered pending. Source review, live
containment and contained old-source collision reds remain open.

Authorized macro-only delta is20bytes; owner`dacf33d2…43267f` compiles once in
11.953s/643.5MiB to73,080-byte static x64 ELF`f3ceca63…d7714b`. Nine source
pins, recipe/key and saved/cached bytes match. Owner synthetic controls3,594/0;
ordinary cold2pass/14skips; explicit owner4pass/12skips; explicit helper14pass/
2skips/308assertions. Stale/malformed requests reject. Recorded TypeScript and
whitespace checks pass. Three owner units have no remaining resources; original
failed state/log/cache absence are retained. Full owner SPEC review is active;
QUALITY and live containment qualification remain pending. No normal jobs ran.

Full owner SPEC review is held: timeout transcripts can stop before entry+
timeout; OUTPUT relay bounds/drained consistency and cleanup flags are not
validated. Focused synthetic rejection controls and minimal owner-only validator
corrections are next. Preserve the current3594-check source/artifact generation;
normal jobs and QUALITY clearance remain blocked.

Owner-only correction retains tests-only RED3,605pass/10named failures, then
minimal validator GREEN3,615pass/0fail. Early deadline, relay bounds/drained
and cleanup-flag controls use the real owner parser/finalizer; runtime loop/TS
are unchanged. Owner`1aa3f50b…3eaf8e`, ELF77,016B`5d19f779…6ebdb8`;
9inputs and red/green ELF/recipe hashes match. Recorded cold-cache, explicit
owner/helper, stale/malformed branches and TypeScript/whitespace pass their
expected outcomes. Three units have no remaining resources. SPEC re-review
is active; QUALITY and normal collision jobs remain pending.

SPEC re-review clears the two owner-validator corrections. A fresh independent
QUALITY review now covers the entire current owner runtime/parser and TS, not
only that diff. No normal owner/helper job is authorized pending its result;
source/component clearance cannot substitute for live containment evidence.

Full QUALITY review holds on three owner defects: case11 need not receive a
final exec-EOF read after an already-terminal cleanup-failed path; release
deadline proof samples too early; SIGCHLD disposition/flags are inherited.
Owner-only correction/control design is under review. Normal jobs remain held;
no live qualification or production behavioral repair follows from SPEC clear.

Focused QUALITY correction design is cleared: case11-only optional exec-EOF
observation; release completion measured after FIFO writer closure, with the
cleanup baseline captured at receipt observation; explicit pre-fork SIGCHLD
reset. No-fork signal-disposition controls are counted separately from synthetic
parser checks. Source re-review and later live scheduling/child-wait gates
remain required; no normal jobs are authorized in this correction batch.

Owner QUALITY corrections retain RED15synthetic/2signal/4wiring failures, then
GREEN3,661synthetic+2real no-fork signal checks and4wiring tests/32assertions.
Owner`5e473567…82c50f`, static ELF83,064B`e0003699…4973d9`;9inputs,
red/green recipes/artifacts and identical focused controls match. Three units
have no remaining resources. Other8inputs/TS are unchanged; recorded cold-cache,
explicit owner/helper, stale/malformed, TypeScript and whitespace checks retain
expected outcomes. SPEC re-review is active before QUALITY re-review. These
controls establish neither live scheduling nor inherited-child wait/containment
proof; normal jobs and native behavioral repair remain held.

SPEC re-review clears the three QUALITY corrections at source/component scope.
Independent QUALITY re-review is now active. Actual scheduling, inherited
SIGCHLD child waits, containment and old-source behavioral reds remain pending.

Owner QUALITY re-review is clear at source/component scope; all five prior
SPEC/QUALITY findings are resolved there. Next: prepare the remaining ten fixed
helper variants in two sequential five-case batches, then the finite fixture,
and audit all16 helpers/current owner/fixture before timed native launch.
Preparation runs no binaries and changes no repository source. Live scheduling,
inherited-child waits, consuming waits/ECHILD, containment and behavioral reds
remain unqualified.

All16 collision helpers, reviewed owner and finite fixture are now prepared:
18static ELF/recipe/saved/cache identities match,9sources unchanged. New
preparations61.940s/61.399s/11.927s use no swap; three units retired.
One isolated clean-exit7 baseline passes: owner/helper0, actual root7, actual
outer ECHILD/adopted0/three EOFs, frozen decoder accepts ready/started/settled.
Caller capture2.357ms;49ms service/22.1MiB, no repeat or post-wait PID lookup.
Raw workspace/receipts/status and audit are retained. Ordinary cases2/3/15/16
are next; held collisions, live scheduling/signal controls and native repair
remain open.

Full old-matrix evidence review now clears its finite-fixture scope:
6preservation controls and10defect reds. The minimal refusal/state-control
design also clears for implementation review, not GREEN acceptance. Next is
the fixed no-fork state purpose and retained old-source component reds; native
main remains unchanged until that foundation's SPEC/QUALITY review. Explicit
exec requires complete unpoisoned provenance. Repaired matrix, caller identity,
mutations and controlled inheritance/scheduling remain pending.

State foundation: API RED25pass/7missing-API failures→GREEN32pass; ordinary
cold3pass/16skips, cache empty. State ELF47,224B`18028c76…7f088d` compiles,
then the preparation audit fails on unrelated shared-cache lock/staging names.
Parent artifact-specific audit matches11inputs/ELF/recipe/cache and its own lock
absence; three units retired. Original failure is retained. Only the first
remaining no-fork controls are authorized now—no recompile, failed-unit retry,
unrelated-cache cleanup or native main edit.

State foundation continuation retains18passes/8targeted old-source failures
(child70); clean/full-report positives and8invalid argv vectors pass. Permanent
TS4pass/1expected fail/14skips; stale-main/bad-hash and malformed requests reject.
TypeScript0/empty output; whitespace passes. Controls unit145ms/50MiB/no swap,
retired. Parent matches11current/9protected pins and raw outcomes; failed
preparation history unchanged. Foundation SPEC review is active before QUALITY;
no native repair or ownership qualification from synthetic controls.

Foundation SPEC clears with no concrete findings. Separate QUALITY review is
active for the full four-file fixture/build/test foundation. Native edits remain
gated; old-source18pass/8fail evidence does not establish a repaired GREEN.

Foundation QUALITY clears with no actionable findings. The minimal native
main repair is now active: truthful started enqueue, sticky malformed provenance,
final-reason refusal and existing protocol_exit completion. Unchanged state
controls must turn26checks GREEN; production ELF identity will be measured anew.
Repaired-source review precedes any repaired live matrix.

Minimal native repair implemented in main`d94d7064…43295bb`; unchanged state
controls go18pass/8fail→26pass/0fail. Recorded API32pass, ordinary3pass/16skip,
state TS5pass/14skip, invalid argv/negative guards and TypeScript retain expected
outcomes. New production static ELF39,992B(+272),`7ac7afc0…55d3e6`, unexecuted.
Parent matches13inputs/99retained files/full recipes/artifacts; three units
retired. Repaired-source SPEC review is active before QUALITY/live matrix.

Repaired-source SPEC clears with no deviations. Independent native QUALITY
review is active. Matching-generation helper/owner/fixture preparation and all
repaired live cases remain gated on that result.

Native QUALITY clears at source/component scope with no concrete findings.
Matching repaired-generation preparation is active:16fixed helpers, then owner/
fixture, with the already-measured state/default artifacts in a new20-artifact
index. Preparation runs no native jobs. Live matrix, mutations, caller identity
and controlled inheritance/scheduling remain pending.

Matching preparation complete:18cold builds+2prepared copies,20static artifacts/
full recipes/13pins match; five units retired, no swap. New index
`6dfd4824…c49df1`; old index unchanged. Parent audit clears the generation for
the planned repaired16-case matrix, now active in six sequential finite units.
Refusal acceptance requires ready-only/helper70 plus actual retirement facts,
not helper exit70 alone.

Repaired matrix retained16/16 expected outcomes once:10ready-only/helper70
refusals and6preserved valid transcripts/helper0, with actual root waits/
native+outer ECHILD/adopted0/three EOFs. Parent raw audit matches13pins/
20artifacts and six retired units; stored-byte decoder replay matches all16
without native repetition. Independent matrix evidence review is active.
Mutations, caller identity and controlled inheritance/scheduling remain open.

Independent review clears the repaired16-class finite-fixture matrix with no
concrete findings. Pure affected checks pass126tests/2,281assertions; unit
166ms/78MiB/no swap, retired, no native artifact/compiler execution.
Mutation and caller-cause-identity controls are now under parallel read-only
design investigation. No new execution is authorized yet; sealed escape/
helper-kill/adopted2 experiments are not repeated.

Mutation design proposes private exact-copy mirrors, six no-fork component
mutants and additive deterministic cause/timestamp controls. Review is pending;
production source/fixture generation and repaired matrix remain unchanged.
Premature-owner-exit runtime qualification stays open: source-wiring checks and
retained predecessor escapes cannot be relabelled as a fresh runtime mutant.

Caller design proposes a distinct fixed no-fork ready-only responder through
the unchanged fixture caller, testing exact first-cause identity plus retained
credit/evidence/admission after exit70 and parent-resource retirement. It does
not claim actual native STOP/exec timing or production cancellation integration.
Both mutation and caller designs are in independent review before execution.

Both bounded designs clear independent review. Six component mutants plus a
31-check private baseline are now authorized, with no repository source changes
or native jobs. Caller implementation will observe already-closed child lease
wrappers correctly; that work follows mutation review and is not executed yet.
Premature-exit runtime and controlled inheritance/scheduling remain open.

Mutation construction stopped before execution:29-name inventory wrongly
included four stop-reason strings. Parent confirms25actual check names and
authorizes a separate corrected generation with identical C/mutation bytes.
Generation1 remains preserved;0builds/units/native runs occurred. No mutation
acceptance or premature-exit runtime proof is claimed.

Mutation generation2 retains baseline31/31 GREEN and six targeted behavioral
reds: old settlement24/7, false started29/2, first cause26/5, renewed grace28/3,
unchecked started30/1, size-only exception30/1. Eight invalid argv pass; seven
units retired. Parent audit matches successor/transforms/artifacts/raw outcomes;
13repository pins,20artifacts,583references, git index and generation1 unchanged.
Independent implementation/evidence review is next before caller-builder edits.
Premature-exit runtime remains open; quiet-gate wiring is not a runtime kill.

Independent review clears all six private component mutation checks with no
concrete findings. Caller foundation is active: missing-API RED first, then the
fixed responder/build purpose and opt-in tests with pure checks only.
Compilation and valid caller jobs await separate foundation source review.
Premature-exit runtime, inheritance/scheduling and broader release gates remain
open; no production caller migration is included.

Caller API RED0pass/8expected missing-function failures retained. UnitA's
post-test aggregate rejects Bun's undefined no-signal field; builder unchanged,
no compilation/native invocation. Parent matches raw RED/13pins/106copies and
retired unit. Continuation authorizes only remaining source/pure work, with
signal-disposition correction in new runners; original failure is preserved
and RED is not repeated.

Caller four-file source implemented; pure checks not yet run. Mirror regex
misreads generated adapter text as an import. Parent syntax-aware scan resolves
the ten actual runtime files and authorizes corrected private construction only,
then first pure-GREEN UnitB. Source hashes fixed; both prior evidence failures
retained. No compiler/preparation/native execution has occurred.

Caller pure checks pass50tests/254assertions; cold1pass/3skips and four guards
reject as expected. UnitB retired. Typecheck stops at one optional-exit TS2769;
parent authorizes an explicit missing-exit guard and new-generation verification,
not a cast or weaker oracle. Failed typecheck retained; no native operations.

Corrected typecheck exits0/empty logs; cold1pass/3skips, four guard rejections
and whitespace pass. Parent matches four current pins/12historical pins/
106copies/20artifacts/git index; new pure unit retired. Caller foundation SPEC
clears with no findings; independent QUALITY is active. Responder preparation,
parser/deadline controls, actual caller identities and negatives remain pending.

Caller foundation QUALITY clears with no concrete findings at source/pure
scope. Single fixed-responder preparation is active; no runtime execution is
included. Parser/deadline/error controls and two caller identity jobs follow
prepared-artifact and harness audit under separate bounds.

Standalone responder prepared cold:8,400-byte static ELF`791f8228…e2ce2c`,
full recipe/cache/manifest match. Unit13.810s/853.1MiB/no swap, retired; parent
matches2,673protected files. No executable invocation. Finite control harness
construction is next, with parent audit before runtime controls.

Fixed15-control harness constructed but unexecuted. Parent flags unnecessary
environment enumeration for removal; independent pre-execution harness review
is active. No responder runtime, invalid argv or caller job has run.

Harness review holds only the environment guard. Parent removes it in a
separate preserved generation; all other gates/catalog/pins unchanged. The
fixed15controls are now authorized once in a35s/30s bounded unit. Stop on any
unexpected result; actual caller-identity jobs are not part of that unit.

Responder controls stop at13: first12 judged passing, then STOP-held-open exits70
at10.808ms with both sentinels instead of expiry73. Receipt EOF/close missing;
5s safety backstop, no signal. Last2controls and all caller jobs unlaunched.
Failed unit retired; raw evidence/source/artifact generation retained. Parent
audit matches13outcomes/20pins/2,673references. Descriptor-lifetime diagnosis
is read-only; no retry or C/Bun defect attribution yet.

Bun tag-source diagnosis invalidates persistent-pause/extra-pipe child-close
assumptions, but physical fd3/fd4 cause is unresolved. One single-case syscall
trace probe is under evidence-only construction; no transport/source change,
forced GC,15-case replay or new execution is authorized yet.

Single-probe source/command audit clears: exact original capture function,
20pins/2,870references/six installed tool hashes match. One new syscall-traced
held-STOP observation is authorized under20s/15s and8MiB cap. It is not a failed
unit retry or qualification; remaining controls/caller jobs stay blocked.

Traced held-STOP does not reproduce: STOP5→EAGAIN→expiry73 at3.008s, actual
receipt EOF/wait73; trace175,213B, unit retired. Parent confirms wrapper-close
before JS-exit is not pre-native-exit closure (kernel close follows native exit).
Original70/missing-EOF cause stays open. Owned-transport direct qualification
is proposed for review, using unchanged caller channels plus kernel lifetime
oracles; no new generation or caller execution authorized yet.

Independent review confirms the callback-order defect and clears owned-channel
design for construction only. New seven-direct-control source will use the
unchanged factory; kernel trace/cap/EOF/wait/resource gates remain mandatory.
Original extra-pipe cause remains open; no new execution or caller jobs yet.

Owned-channel seven-control draft constructed and syntax-scanned only.
Independent implementation review is active in`ses_e1238d444ffe6Gvm7hscO9CBpR`.
Parent matches packet/draft,20source pins/2,930references/six tool binaries and
prepared artifact/recipe; runtime prefix absent. No factory/native execution;
first-use authorization and complete runtime/kernel audits remain pending.

Owned-control implementation review clears SOURCE scope with no findings.
Seven fixed controls are authorized once under35s/30s and8MiB trace bounds,
with unchanged factory/caller/responder. No invalid-argv replay or caller jobs.
Local results stay unqualified until complete external kernel/resource audit.

Seven owned-channel controls match locally70/72/72/72/73/73/71; unit0,
6.167s/22.1MiB/no swap, retired. Trace994,828B retained. Kernel review holds:
positive stdout/stderr deliver34B each then close without zero-return reads.
JavaScript end is not kernel EOF proof. Parent matches20pins/2,930references/
21artifacts/six tools/index and rejects exactly those two missing observations.
Other endpoint/held-reader/receipt-EOF/wait/absent-fd4 facts clear within scope.
Read-only diagnosis continues; no retry or caller jobs authorized.

User approves the evidence-only EOF observer successor and continued release
execution. New witness plan retains the missing-zero regression, one read per
output with live identity checks, source/pure review before one positive-only
trace, then existing caller identities if accepted. No whole-seven replay or
routine approval stops; production/release acceptance criteria are unchanged.

EOF observer pure RED0/34→GREEN34/0,161assertions; source review clears.
One positive-only traced observation is authorized under20s/15s/8MiB bounds.
Owner now permits local commits, Greptile review of actual work and TREX setup.
No push/PR/merge/publication. Current evidence batch keeps its index generation;
coherent commits follow retirement rather than invalidating active pins.

Positive EOF observation now supplies both exact-socket count1 read0 witnesses.
Independent combined control review and parent audit clear old six negatives+
new positive; old missing-EOF trace and extra-pipe anomaly stay retained.
Two unchanged actual-caller identity tests are authorized once, without invalid
argv replay. Fresh commit checks:141tests/490assertions and TypeScript exit0.
TREX current metadata confirms active/config-matched/no rebuild; no open PRs,
so simulations remain skipped rather than creating a PR.

Actual caller identity batch passes2/0,114assertions, two filtered tests not
executed; no invalid-argv replay. Original/secondary identities and retained
credit/admission/workspace assertions pass after resource retirement.
Parent accepts raw results without rerunning despite the launcher's `(pass)`
parser mismatch; failed aggregate retained. Security commit gate finds one
misordered inventory row; lexical correction yields24pass/1,929assertions.
All pinned native batches are retired, permitting the authorized scoped commit.

Local checkpoint committed: `e1c8fabce529162ddd2788dc6c7b116eda6142a9`,
53 native-foundation files; parent `26f0d0ba`. No push. Unrelated dependency/UI/
inventory-disposition edits remain uncommitted and working-tree bytes preserved.
The retired evidence batch's index `9d20ef5d…1cab7` is archived as
`/tmp/opencode/aerotui-native-foundation-commit-20261118/index.before`;
the authorized new index generation is `1947ba7b…705103`.

One Greptile review of exactly this commit fails remotely after10.582s, exit1,
no findings: `d0c8a619-6aec-42c2-aa78-cf5a6f9fd7e1`. Read-only review-show
returns the same generic error, no additional IDs. No retry/resume is performed;
owner confirmation is required for a retry. TREX is active/config-matched, not
evidence that local repairs passed remote tests; no PR exists to simulate.
Four disposable caller negatives remain next, then remaining native gates and
production XFOIL ownership/admission/storage/shutdown integration. SEC-2026-010/
011, five-platform/full-workflow/install/soak/scientific/student gates stay open.

Caller-negative source generation1 is constructed but unexecuted. SPEC review
holds its assertion-only kill classifier: a setup error at test180 or exit71 at
test187 can masquerade as the intended regression. A separate generation with
bounded prerequisite observations and data-only judge reds is proposed. Existing
tests/decoder/native responder/transport stay frozen; no native job is launched.

Correction design clears source/pure work only: the private observer must latch
the actual outgoing rejection, track secondary values actually received by
`fail()`, and report exact native ingress plus injection/retirement prerequisites.
Generation2 construction includes synthetic judge RED/GREEN controls; native
runtime remains held for exact source reviews and separate authorization.

Next compiler gate has an identified source boundary:
`scripts/native-opentui.ts:63–78,110–115` invokes TERM/KILL from abort, timer and
observer callbacks outside `finish()`'s cleanup catch. Denied-signal controls must
exercise those callbacks before any repair; current compiler greens cover
successful signals and missing-probe proof only. No compiler is launched here.

Caller-negative generation2 source/pure checkpoint: old-judge RED0/2 expected
false-kill demonstrations, corrected judge GREEN12/0/193assertions. Source/pure
SPEC clears; parent audit matches212sealed files and143,621historical/gen1
paths, unchanged tests, observer/mutation diffs and both retired pure units.
Independent QUALITY review is active. Native runtime remains unlaunched.

Generation2 QUALITY clears source/pure scope. Parent's retained Bun1.3.14 log
inspection then identifies a presentation mismatch: decorated constructor names
and multiline received Error source/stacks are not accepted by the proposed
judge. Native launch stays held. One separate four-assertion pure Bun formatting
calibration is authorized; it imports no fixture or native integration code.

Pure formatting calibration completes0/4expected failures/4assertions. Parser
generation3 retains RED1/3expected failures and GREEN20/0/407assertions; parent
matches242sealed files,143,857protected paths and unchanged65mirror files.
SPEC holds its all-application-stack restriction: legitimate helper-exit Errors
can carry the retained Bun runtime frames. A minimal generation4 allowlist
correction and pure regression are authorized. No native negative is launched.

Generation4 pure RED2/1expected failure, GREEN25/0/413assertions; SPEC clears.
Parent matches245sealed files/144,101protected paths and unchanged65mirrors/
observer/four mutations/full artifact records. Both pure units are retired.
Final QUALITY review is active; native baseline/four-mutant execution is held.

Generation4 QUALITY holds an ignored-frame counterexample: unparenthesized
unknown stack frames bypass the diagnostic-parser allowlist. No native job has
run. Stop incremental parser changes for an architecture decision: prefer
structured observed caller values/provenance plus unchanged assertion anchors
over using Bun's pretty Error rendering as a value oracle. All prior source/
pure generations and failures remain retained; production/release gates stay open.

Owner chooses to retain both structured evidence and an evolving deterministic
parser as the non-LLM validation path. The judge itself has no LLM dependency.
Generation5 will replace selective stack extraction with complete supported-frame
parsing and strict unknown-frame rejection, retaining all structured proof
gates. Source/pure construction only; native execution remains unauthorized.

Generation5 complete-parser checkpoint: RED1/4expected ignored-frame failures,
GREEN36/0/522assertions. SPEC clears; parent matches248sealed files/
144,347protected paths and unchanged65mirrors/observer/four mutation diffs.
Both pure units retired. QUALITY review is active; native tests are unlaunched.

Generation5 QUALITY clears, and the authorized native caller batch starts once.
Observed baseline passes2/0/114assertions. Cause-overwrite fails at immutable
test187 with the expected native70/ready/sentinel/retirement/reference facts,
but the aggregate rejects it: a source excerpt contains the literal
`caller closure/retirement deadline`, mistaken for a live deadline error.
Bun bail output also omits numeric summaries. No mutation kill is accepted by
the parent yet; remaining three cases are unlaunched. Both attempted units
retire normally. All248sealed source files/144,347historical pins and index
match. Raw partial batch is retained under`caller-disposable-negatives-launch-v5/`
and`caller-disposable-negatives-executor-v5/`; no retry or correction.

Owner steers priority to a source-checkout "Python API: Not found" warning.
Read-only diagnosis finds the default OpenVSP resolver selects mise Python
3.11.17, which cannot discover openvsp/numpy/pandas. Existing NeuralFoil venv
points to removed mise3.11.14; its packages and the local OpenVSP files remain.
A new headless import/version-only diagnostic uses current3.11.17 with those
existing package paths and successfully imports OpenVSP3.46.0:267ms/105.1MiB,
no swap, normal exit0, retired unit. No model/solver operation, install,
environment repair or user configuration change is performed.
Evidence:`/tmp/opencode/aerotui-python-api-warning-20261118/`.

The latest native foundation commit changes no OpenVSP status/detection files.
The current VSP status layer also collapses interrupted/broken inspections into
"Not found", so the generic label cannot establish missing installation by itself.
Python environment/discovery repair is the immediate next issue; the stopped
caller batch and its pending parent/evidence review remain preserved.

### Python reconnect completed — actual source app-home context

Owner authorizes reconnecting the existing packages without installation or an
OpenVSP rebuild. The three existing NeuralFoil venv Python links now resolve
through mise's stable `3.11` alias (currently3.11.17); `pyvenv.cfg` home,
executable and version match. Original metadata and link targets are backed up.
Two path-only `.pth` files expose the existing local OpenVSP modules and app
packages. Current managed Python pip/setuptools retain priority over the reused
app packages. All17,152 pre-existing package files match their saved SHA256;
no downloads, package installation or package deletion.

Source `checkVSPAvailability()` changes from API:false to API:true,
OpenVSP3.46.0/VSPAERO:true (326ms/51.1MiB/no swap, retired). The restored app
venv imports NeuralFoil, OpenVSP3.46.0, NumPy2.4.6 and pandas3.0.4.
The first dependency report deliberately used a private `AEROTUI_HOME`, hiding
the actual managed venv; its NeuralFoil `not-checked` result is retained as
isolation-context evidence, not a broken-environment diagnosis.

A new actual-app-home source check, with no `AEROTUI_HOME` override, selects
`~/.aerotui/neuralfoil-venv/bin/python`, imports NeuralFoil successfully, and
reports all three dependencies detected. VSP status reports API:true,
VSPAERO:true/version3.46.0/error:null. Unit exits0 in1.038s/117MiB/no swap;
MainPID0, empty cgroup, tasks unset. No model or solver operation runs.
Evidence and backup:`/tmp/opencode/aerotui-python-reconnect-20261118/`,
including `actual-home/`. Existing running VSP views may require `r` to refresh.
No application source changes are needed for this environment repair.

Fixture-backed regression selection after reconnect:50pass/0fail/
154assertions across dependency host probing, OpenVSP probing and NeuralFoil
import side effects. One bounded unit,4.231s/306.5MiB/no swap, exit0,
MainPID0/empty cgroup/tasks unset. These use private fixture environments and
do not run the native supervisor or a scientific solver.
Raw evidence:`/tmp/opencode/aerotui-python-reconnect-20261118/regression/`.

### Caller judge continuation — retained result recovered without native replay

Independent retained-log review confirms the generation5 cause-overwrite
failure is the immutable test187 identity mismatch, with helper-exit secondary
reference provenance and the required native/ingress/closure facts. The stopped
judge misclassifies the numbered source183 deadline literal, then would reject
Bun bail's absent numeric summaries. Original rejected aggregate stays sealed.

New pure-only generation6 retains RED1pass/2expected failures and
GREEN47pass/0fail; SPEC holds malformed numeric-summary candidates that are
silently ignored. Generation6 remains sealed. Separate generation7 adds strict
candidate grammar/summary-region checking, retaining another RED1pass/
2expected failures and GREEN50pass/0fail. Prior522 assertions,120generation6
helper checks and187new checks are separate counters. Native invocations0.
Both generation7 pure units retire; GREEN149ms/13.8MiB/no swap.

Exact generation7 source/pure SPEC and independent QUALITY clear. Parent audit
matches144,347historical paths,248generation5 files,40generation6 files and
43generation7 source/archive files, with HEAD/index unchanged. A separate
authorized data-only successor evaluation accepts the retained baseline and
cause-overwrite targeted mutation kill. Cause-overwrite's absent reported
pass/fail/assertion/filtered counts remain null; derived markers are separate.
No baseline or completed mutant is rerun. Both structured observations and the
complete deterministic parser remain mandatory, with no LLM runtime dependency.

Source seal:`4c10284cbe3dea5bb4a50c6c7093f961b87d723753a728a7c4fcf87ed5728bbf`.
Evidence stage prefixes:`caller-negative-judge-source-v7/`,
`caller-negative-judge-parent-v7/`; matching in-repo review copies are retained.
The three remaining caller negatives are unlaunched. Their exact continuation
launcher/authorization and all broader native/production/R0–R12 gates remain.

### Three remaining caller negatives — first-use continuation completed

A separate sealed continuation selects only `exit70-proof`, `released-credit`
and `wrong-transcript`; baseline/cause-overwrite remain untouched. Eight bounded
source/JSON/AST checks pass; exact source/configuration SPEC and QUALITY clear.
Separate0600 authorization binds continuation/launcher/templates/GEN5 source/
GEN7 judge/retained result/preservation hashes. Every case has fresh private
directories/new unit IDs. Separate preflight logs persist before interpretation.

One authorized continuation completes all three planned mutation judgments:
exit70-proof test180, released-credit test229 and wrong-transcript test208.
Unit runtime/peak:66ms/20.3MiB,59ms/19.6MiB,61ms/20MiB; all normal exit1,
no timeout/resource failure and retired. Each preserves required actual
native70/ready-only/sentinels/closure observations. Numeric bail summaries remain
absent/null, not inferred. Parent executor6.551s/112.5MiB/no swap, normal exit0,
retired. No completed case or sealed failed experiment is repeated.

Parent post-audit matches144,347historical paths,62preservation pins,
248GEN5/43judge/12continuation files and current three unit retirement states.
HEAD/index unchanged. Source-bound maximum3 is not a traced native count.
Independent raw-result review remains active before narrow caller-control
acceptance; production integration and all broader native/R0–R12 gates stay open.

Evidence prefixes:`caller-negative-continuation-source-v7/`,
`caller-negative-continuation-launch-v7/`,
`caller-negative-continuation-preflight-v7/`,
`caller-negative-continuation-parent-v7/`.

Independent raw-result review now clears the narrow four-mutant caller-control
prerequisite, combining these three first-use results with retained baseline and
cause-overwrite evidence. Exact proof record:
`caller-negative-continuation-parent-v7/CALLER_MUTATION_QUALIFICATION.json`.
Structured prerequisites and deterministic parsing both remain mandatory;
original rejected evidence stays unchanged. No native descendant/kernel-EOF,
production, security, platform or full-release gate is promoted.

### Next bounded slice — partial channel-factory cleanup, source only

The next design targets the documented pre-lease cleanup gap, not a replay of
post-spawn disposal or sealed native controls. Current source can propagate a
secondary listener-close rejection before later resource waits while the fixture
owner releases preparation credit. This remains a source-backed hypothesis.

A new two-case no-helper diagnostic is constructed: ordinary cleanup baseline
and held-real-listener cleanup rejection, with test-owned final retirement before
the credit-lifetime assertion. It observes current error identities without
approving a new error API. All process-creation entry points are trapped before
caller import; production/caller/native/decoder/builder bytes remain unchanged.

Text/JSON and pinned Bun syntax/import scans pass in separate bounded retired
units. Exact source/safety SPEC clears; source seal
`9e1a4f0b746ff8a3f3eabbfe0c1e2c2cfa914da734eb52bee8731875753af7e7`
is preserved under `channel-partial-cleanup-20261118-v1/diagnostic-source-v1/`.
Pure deterministic result-judge tests, independent QUALITY and separate exact
runtime authorization are pending. Factory/helper invocation counts remain0;
no defect reproduction or cleanup qualification is claimed.

### Partial factory cleanup — single injected defect reproduced

The no-helper diagnostic now runs once under separately reviewed/pinned
controller v2. Baseline passes; the only fault failure is the frozen preparation
credit assertion at335, expected1/received0. Bun reports1pass/1fail/
75assertions. Captured fault state has a real listening server,0of2sockets
closed, exact secondary callback-error identity at factory/caller and active
reservation0. Admission is closed, but no record retains this preparation.
All seven child-creation counters stay0; no helper/compiler is selected.

Both real listener/socket sets are subsequently retired by test-owned saved
methods before assertions. This does not qualify factory cleanup. Unit49ms/
16.6MiB/no swap, normal exit1, MainPID0/empty cgroup/tasks unset. Parent
executor4.604s/163.1MiB/no swap, normal exit0 and retired. No timeout, setup,
unhandled-rejection or test-retirement failure. Both deterministic parsing and
structured gates accept only the expected RED; `safeCleanupQualified:false`.

Controller v1 is preserved/held after source-review findings. V2 adds bytecode
suppression and complete initial/final auditing, retaining six stubbed RED
failures then five GREEN methods. The25pure-judge methods remain unchanged.
Current diagnostic/judge/controller archive/input/index and144,347historical
path pins all match in fresh parent audit. No production/caller/native/decoder/
builder change, native experiment replay or evidence cleanup.

Evidence stage:`channel-partial-cleanup-20261118-v1/`, including
`runtime-evidence-v1/`, `preflight-v1/`, `parent-v1/`; matching review copy:
`.review/channel-partial-cleanup-runtime-v1/`. Independent raw-result review
is pending. Repair/error-representation design and partial-factory qualification
remain open; no production/security/platform/full-release gate is promoted.

Independent result QUALITY `ses_e1094339affem6CO7YjKoK60Jp` now accepts this
narrow defect reproduction. Record:
`channel-partial-cleanup-20261118-v1/parent-v1/DIAGNOSTIC_REPRODUCTION.json`.
The diagnostic is complete; partial-factory cleanup remains held for repair.

### Retained preparation repair — implementation and fresh regression cohort

Owner directs continued work through repair and remaining gates, without
milestone-completion stops. The repair now separates physical listener/socket
closure from failed cleanup operations. A typed partial owner carries exact
original/cleanup identities; the fixture publishes a distinct preparation
record, retains credit/admission and workspace, and invents no helper/PID proof.
Fixed1s preparation-retirement passes share concurrent requests and allow only
explicit retry of completed failed close requests.

Fresh no-helper cohort retains RED6pass/11expected failures/117assertions,
then GREEN17pass/0fail/580assertions in2.106s/21.8MiB/no swap with retirement.
It covers Error/null-prototype/throwing-toString/undefined/null setup identities,
opaque cleanup throws, live held listeners, bounded withheld callbacks,
concurrent failed/successful retirement passes, retained credit after physical
closure, independent destroy attempts and paused/nonconsuming five-pair success.
All child-creation exports are trapped before caller import. No helper/compiler
or solver executes; no sealed diagnostic/matrix/caller case is repeated.

Local TS7 initially identifies two test-only async Boolean narrowing issues;
erased type annotations correct those assertions with identical emitted JS.
The next bounded TypeScript check passes. Parent source/history audit records
only two declared current factory/caller deltas,144,345other historical paths and
all143core/native/artifact/index pins unchanged.

SPEC and independent QUALITY hold the first repair for an in-flight directory
removal race; SPEC also identifies the new preparation deadline affecting
successful full-lease disposal. Neither is waived by the17passes. Three fresh
race/compatibility regressions are being constructed before correction.
First repair source/raw evidence:
`.review/channel-preparation-owner-repair-v1/`. No preparation gate is promoted.

In parallel, inherited-SIGCHLD consuming-wait source qualification is being
prepared under `2026-11-18-inherited-sigchld-waits-plan.md`. It keeps exec-entry
inheritance distinct from live reset semantics, with a neutral outer launcher.
This is source preparation only, not a native build/runtime authorization.

### Retained preparation repair — scoped acceptance and collection isolation

Both disposal review blockers are corrected: successful leases keep their prior
physical-closure disposal lifetime; all partial retirement passes retain the
same in-flight directory-removal operation and its failure. Live directory
state distinguishes retained evidence from removal still in progress.
Corrected20-case SPEC and independent QUALITY are clear.

Late-accept coverage uses a real accepted socket with deferred delivery after
closing and parent destruction. The one-guard private mutant fails at the escaped
handler-error assertion; repaired source passes52assertions with actual closure,
no fallback or process calls, and permanently retained credit/evidence.
Late-accept source/result review is clear.

A subsequent collection check finds the three standalone cohorts' mocks and
TMPDIR validation were unconditional. Collection RED expects0/receives3 import
failures. An opt-in guard now precedes all mocks, SUT imports and validation;
collection GREEN passes1test/9assertions with all seven child-process function
references and filesystem `rm` unchanged. Its scoped review is clear.

Fresh guarded cohorts pass17/580,3/75 and1/52 tests/assertions—21functional
repair tests/707assertions total. Collection safety adds1/9; inventory parity
adds1/2. Local TypeScript-v7 passes. All bounded units retire; no swap, helper,
solver, native experiment replay, download, commit or publication.

Final scoped source/evidence audit:
`.review/channel-preparation-owner-repair-guarded/parent/GUARDED_AUDIT.json`.
It compares144,347historical paths with exactly the declared factory/caller
deltas;144,345others and native/artifact/index pins remain unchanged. The source
inventory has exactly four additional pending rows, not a completed security audit.
Prior failures and all pre-guard evidence remain immutable.

The preparation-resource slice is accepted; broader release gates are not.
Next: inherited-SIGCHLD combined judge, exact bindings and bounded controller.
The19-file source packet has source/safety SPEC and QUALITY clearance. Local
Zig0.16.0 archive55,478,392bytes and compiler ELF172,641,672bytes are identified
from retained bytes; two existing helper/fixture ELF pins match. No compiler
has executed and no inherited-wait case has run.

### Inherited-wait deterministic judge and unchanged-decoder replay

The pure combined judge now validates ordered bounded IWR1/IWA1/IWB1/IWC1/IWD1/
IWT1 data, exact integer masks, three retained recipe forms, independent raw
XEC consuming root status7/ECHILD, owner/helper waits and EOFs, exact fd4
whitelist and separately bound decoder replay. Trust is authenticated by the
parent outside captured data; the judge performs no process/file/service work.

Initial always-rejecting RED retains16methods/ten intended positive failures.
The first implementation run exposes two negative-test defects: the mutation
helper restores the report digest it was meant to corrupt. Corrected tests
preserve the corrupted controller and rebind only its decoder digest. A source
preflight rejects an incorrectly indented successor before test execution.
Review then identifies omitted Python keywords escaping the rejection contract;
six omission RED failures precede the defaults-only fix. Current GREEN is
17methods in1.996s/13.7MiB/no swap, retired, with scoped review clearance.
All failed generations are preserved in the judge v1/v2/v3 packets.

The unchanged-ABI1 decoder replay core retains22tests/50assertions; its scoped
review is clear. A standalone stdin wrapper retains9CLItests/58assertions,
including both signal modes, PID1/2147483647, bytewise chunks, full IWD1 key order,
canonical refusal cases and actual source/runner hashes. Its local TypeScript
check and scoped wrapper review pass. Private build-controller preparation is
ongoing under `2026-11-18-inherited-sigchld-execution.md`; preflight and actual
replay-process waits remain independent controller obligations.

No C compiler or inherited-wait native binary has run. These synthetic checks
qualify data handling, not actual consuming waits or public release readiness.

The one-build pure authority/command planner retains13methods passing after
four intended positive RED failures (1.086s/14.4MiB/no swap, retired), with scoped
review clearance. Six installed tool hashes/modes and CPU0/1 affinity are read
and retained. A short PrivateNetwork capability service executes only
`/usr/bin/true` and exits0; it is not a compiler or qualification run.

Post-unload inspection returns LoadState=not-found, empty InvocationID/cgroup
and default resource properties. Therefore the actual build executor must bind
live unit/driver identity behind a pre-compiler ready/GO barrier and later check
the captured kernel cgroup. Test-first executor construction is active; no actual
build authority, compiler invocation or inherited-wait case exists yet.

### Private-build executor and driver components

The corrected executor's first GREEN passes16methods. Review identifies a
collection request bound141000ms versus its earlier driver-response bound121100ms.
A successor retains two expected RED failures, then applies one minimum to
both request and validation:18methods pass in0.389s/14.7MiB/no swap, retired;
scoped review is clear.

The injected TS driver core passes98tests/757assertions after its96pass/
2positive-failure RED. Current test-source GREEN is49ms/37.6MiB/no swap;
local TypeScript passes. Test trap/matcher type failures and a rejected
emitted-JavaScript-equivalence check remain retained. Driver-core review is
pending; no real main, builder import, compiler or output ELF ran.

Real private filesystem helpers pass14methods and component review. Tests
include nofollow ancestry, exclusive copies/writes, source changes and uncertain
close ownership. Three close-fault REDs reproduce descriptor abandonment;
the successor closes independent descriptors once and retains primary causes.
The corrected attempt counter excludes earlier lifetimes of the same integer fd.
Evidence packaging records special-node metadata instead of opening named pipes;
the failed partial copy stays retained.

Next work is actual bounded process capture and real adapter/main wiring under
`2026-11-18-inherited-sigchld-execution.md`. No component acceptance grants build,
native execution, security or public-release acceptance.

The injected driver core's scoped review is now clear. Real service text/
procfs/cgroup primitives pass9methods with scoped review; they do not execute
systemd commands or establish a build service's retirement by themselves.
Real bootstrap staging passes9methods, but its dependency loader is held:
regular-file/nofollow/nonblocking and pre-hash byte bounds need a test-first
repair before integration.

The physical-driver18-test RED attempt encounters errno122/EDQUOT while retaining
output; its verdict is unavailable, not an accepted RED. The test unit exits1
with MainPID0. Partial files and all earlier evidence remain preserved. `/tmp`
is usrquota-enabled despite9.5GiB filesystem free; the worktree filesystem has
297GiB free. The failed attempt remains unaccepted. After quota relief and a
successful non-root 128 MiB allocation, the requested fresh run with unchanged
test sources produced the intended RED: **13 pass, 5 expected failures,
34 assertions**, exit 1 without timeout, MainPID 0 and empty ControlGroup.
Raw output and pins are retained in
`/tmp/opencode/aerotui-inherited-sigchld-driver-real-20261118/red-post-quota-v1/`.
Physical driver I/O is implemented as a separate successor. Its first candidate
exposed early disposal of the root directory handle during the asynchronous
walk. That failed run is retained. The corrected `green-v3` passes
**18 tests / 243 assertions**, exit 0, 1.101 s, with MainPID 0 and an empty
ControlGroup. Both RED attempts and the test sources were preserved. The
adapter-only TypeScript check passes; the wider check found three diagnostics
in unchanged test/fixture sources. There is no driver main or builder import;
shared clock, real parent wiring and native qualification remain open.

Review found missing root-inode binding during artifact reads and missing
READY/GO receipt revalidation. The v4 cohort adds three regressions that
fail on v3, then passes **21 tests / 248 assertions** with both checks in place.
Exit 0, 1.393 s, MainPID 0, empty ControlGroup. Targeted TypeScript checking
passes for the adapter and fixtures, and scoped follow-up review confirms both
fixes. The test evidence and source pins are in
`/tmp/opencode/aerotui-inherited-sigchld-driver-real-20261118/{red-v4,green-v4}/`.

The test-only bootstrap binds READY and GO on Linux `CLOCK_MONOTONIC`;
`green-2` passes both original handshake tests. Review held v1 because a
successful GO rename could still be reported as a refusal. V2 RED reproduces
that outcome for post-rename directory sync failure and a simulated parent
deadline crossing at the real rename. GREEN passes **4 tests in 0.881 s** and
targeted TypeScript exits 0. Both faults report committed GO, refuse a second
publication and retire the live inert service: stop and wrapper wait return 0,
and both cached kernel cgroup paths return ENOENT. Evidence:
`/tmp/opencode/aerotui-inherited-sigchld-bootstrap-20261118/{red-commit-v2,green-commit-v2}/`.
Scoped follow-up review found no material issue in the v2 changes. The parent
cutoff is not enforced by the child. Production parent wiring, build authority
and native qualification remain open.

Staging v2 rejects a FIFO without waiting for a writer and enforces a
65,536-byte dependency limit with at most one overflow byte read. The old
loader hit the FIFO watchdog, read 73,729 bytes after growth, and accepted a
same-byte replacement. The successor checks the opened file and its named
identity before verifying the existing content pin. **15 staging tests pass
in 0.037 s**; the three expected RED failures and all 26 sealed v1 files are
preserved. Scoped review found no remaining loader issue. Evidence:
`/tmp/opencode/aerotui-inherited-sigchld-stage-20261118/{red-dependency-v2,green-dependency-v2}/`.
No owner build or native qualification ran.

Bounded process capture passes **11 tests in 0.638 s** in a fresh user
service. The normal-output test forwards real syscalls and observes exactly
one zero-byte read on each pipe and one consuming `waitpid(child_pid,
WNOHANG)` with raw status 0. The initial RED and unchanged tests are
retained. Evidence:
`/tmp/opencode/aerotui-inherited-sigchld-capture-20261118/{red,green}/`.
Only benign Python children ran; this is not production-launch or
cached-kernel cgroup retirement evidence.

The inert parent adapter connects exclusive staging, bounded capture and
READY/GO. **3 tests pass in 3.578 s**: one fresh probe reaches the blocked
import before the shared 3 s monotonic cutoff, one rejects at the cutoff
without GO, and a wrong authority digest leaves no staging effects. Both
live cgroup paths return kernel ENOENT after the consuming wrapper wait
and EOF on both streams. Targeted TypeScript checking passes.
Evidence: `/tmp/opencode/aerotui-inherited-parent-inert-20261118/{red,green}/`.
No builder import, compiler invocation or native owner run follows.

Inert adapter v2 also applies the shared cutoff to child preflight and
post-GO recheck. Two retained deadline-crossing REDs verify the previous
gap. **5 tests pass in 9.946 s**, with both boundary delays refusing
before the import trap and all four cached cgroup queries returning
kernel ENOENT. This is a logical cutoff, not kernel I/O preemption.
Scoped follow-up review cleared the inert deadline behavior.
Reports are under
`/tmp/opencode/aerotui-inherited-parent-inert-20261118/green-child-cutoff-v2/`.

Inert adapter v3 exercises an injected sync error before and after GO
publication. Both v2-style REDs lack structured retirement proof. The
after-GO GREEN preserves the committed error and records stop exit 0, one
consuming wrapper wait with raw 0, both EOFs, and cached kernel ENOENT.
The before-GO GREEN hit `/tmp` user quota during staging, before launch.
The aggregate status could not be written; the attempt is not accepted.
No production build was enabled.

V4 separates capture descriptor retirement from logical closure and refuses
to verify cleanup if a close is uncertain. Disk-backed certificate tests
pass **2/2**, and unchanged capture regressions pass **11/11**. After quota
relief, the live before-GO check passed **1/1 in 0.318 s** on the original
tmpfs registry layout. It preserves the refusal with no GO, and verifies stop,
one consuming wrapper wait, both EOFs, resource retirement and cached kernel
ENOENT. The failed Btrfs-registry attempt and earlier EDQUOT attempt are
retained. The completed after-GO v3 case was not replayed. Live evidence:
`/tmp/opencode/aerotui-inherited-parent-inert-20261118/live-before-go-v4/`.
Production launch and native qualification remain open.

Production parent read-only preflight now measures the actual 20 input/tool
files and observes namespace, identity-registry and systemd unit absence.
The pinned compiler archive member is read and hashed as data only. **19
combined tests pass in 4.301 s** from hashed snapshots. The versioned planner
accepts the two exact retained no-final-LF source records without altering
raw digest binding (**14 tests**). The versioned executor checks staging
before publishing INTENT (**19 tests**). These tests confer no build
authority; combined timing, real effect-port integration and execution
qualification are still open.
Evidence: `$HOME/.cache/aerotui-parent-preflight-20261118/`.

Physical stage recheck binds eight nofollow readbacks to exclusive-copy
receipts and source identities. Same-byte replacement and prelaunch
output presence refuse; a failed recheck writes neither bootstrap
documents nor INTENT. The combined cohort passes **25 tests in 3.984 s**;
only fixture INTENT is published, with no launch.

Stage v3 carries the caller's absolute deadline through bootstrap writes
and INTENT. An early write that crosses the deadline leaves only the
observed partial documents and no INTENT. Expiry after INTENT returns a
refusal with its publication receipt. **27 combined tests pass in
4.018 s**; production launch remains disabled.

The parent and inert child now use a single `BOOTSTRAP.json` cutoff, bound
to both raw document digests and the Linux time namespace. Stage v4 writes
it before INTENT. Executor v5 retains the exact cutoff at launch (**23
tests**), without shortening the separate 120 s driver lifecycle.
Three fresh inert services covered on-time GO, expiry before GO and expiry
after the final recheck. Each had two observed EOFs, one consuming raw wait
status 0, retired capture resources and cached cgroup `ENOENT`. Builder
import, the authenticated production port and native qualification are
still open.

OpenVSP status now distinguishes a missing Python package, a failed import,
and an interrupted inspection. The setup view retains independently
discovered GUI and vspscript actions; the CLI reports the Python outcome
instead of treating it as absence. **65 focused tests / 259 assertions**
and package TypeScript passed. No package installation or OpenVSP rebuild
was involved.

The read-only parent authentication receipt now checks the external
authority digest, the exact derived plan, and the controller-pinned
planner. Its six fixture tests passed, including expiry during observation
and at receipt acceptance. It does not establish production approval or
independently enforce the full authentication budget. Two network observer
tests passed, including a real isolated namespace bound to the process's
PID and start tick. A separate sentinel-only service verified that
`ReadOnlyPaths` prevents writes on this host. The fixed build command
does not request that guard, so production cache isolation remains open.

The approved `IWBUILDPLAN2` successor now requests a read-only shared
cache and one writable private root. The guarded inert handoff measured
both mount views and a loopback-only network for the live READY PID
before GO. It reached the import refusal with no prepare call, two EOFs,
one consuming raw wait status 0, retired capture, and cached cgroup
`ENOENT`. The production effect port and exact native build remain open.
Evidence: `$HOME/.cache/aerotui-guard-20261118/`.

The guarded executor now accepts real authentication and preflight
receipts and can stage all eight pinned inputs up to exclusive INTENT,
using an owner-only persistent first-use registry. The Btrfs registry
tests cover name replacement, duplicate use and file-sync failure.
The full staging run stopped at the deliberately disabled launch effect.
No compiler was invoked.

Follow-up tests confirm that preflight rejects a replaced cache directory
even if the archive inode is unchanged. The inert executable entry sets
umask `077`, locks fetch out, and refuses invocation outside its fixed
path. Two entry tests and targeted TypeScript passed. Builder import and
production launch remain disabled.

The guarded staging port now authenticates through one pinned, bounded
worker. The full local cohort passed 20 tests, including a stalled-child
consuming wait and a complete stage through INTENT with launch disabled.
Evidence: `$HOME/.cache/aerotui-auth-stage-green.AnyLYR/`.

The successor closes the pre-exec authentication timeout gap. The sole child
owns pathname setup and same-descriptor interpreter verification and exec.
The full staging cohort passed **24 tests in 7.521 s**, including a stalled
interpreter read that refused before preflight or reservation, with both
EOFs and one consuming wait. The normal case still stopped at disabled
launch. Source review cleared this scope; production launch, retirement
and independent artifact checks remain open.
Evidence: `$HOME/.cache/aerotui-auth-supervised-stage.JVNxwn/`.

For #432, the [synthetic central assembly contract](../plans/2026-11-18-cfd-central-assembly-contract.md)
now identifies the pinned buffer and triangulator inputs, the inner/outer
ID mapping, reused free-edge midpoint ownership, and the independent
represented-coordinate checks. This is a source-only design checkpoint.
Retained admission is disabled and no geometry, conversion or solver ran.

The private native-build output observer and pinned executor artifact check
passed **12 local file-fixture tests**. They check the artifact/manifest pair,
lock and staging residue, and refuse replacement or incomplete observations.
They do not prove service retirement or shared-cache lifetime cleanliness.
Evidence: `$HOME/.cache/aerotui-artifact-cohort.CztDgA/`. Production launch
and publication remain disabled.

The bootstrap v6 gate returns READY bytes and inode metadata from one
stable read and permits capture pumping only up to the original cutoff.
Its 24 local tests include exact-cutoff refusal and same-byte READY
replacement before GO. The guarded staging port has not been repinned.
Evidence: `$HOME/.cache/aerotui-ready-receipt-final.amLSch/`.

Bootstrap v7 adds descriptor-bound GO receipts and refuses any retry after
an ambiguous rename result. The pinned executor consumed the READY and GO
receipts with fixture service observations. An independent inert-child
case used the real raw capture and observed both EOFs, one consuming wait,
and retired descriptors. **32 tests passed**; no service or builder ran.
The live path is held on this host because the fixed `/tmp/opencode`
anchor is root-owned and not writable by the test account. The fixture
used an isolated test anchor; the production contract is unchanged.
Evidence: `$HOME/.cache/aerotui-ready-capture-green.OscgZz/`.

The outer cleanup coordinator passed **13 tests**, including unchanged
executor abort/fallback sharing one stop, an interrupt before a capture
handle was returned, preservation of the first failure, and real EOF/wait
on a benign child. Synthetic scope records do not qualify live service
retirement. The actual stop/retirement backend, guarded entry, fixed-anchor
compatibility and lifetime cache evidence remain open. No service, builder
or native owner ran.
Evidence: `$HOME/.cache/aerotui-outer-clean-final.c7p0rx/`.

The launch-disabled guarded port binds the reviewed cleanup coordinator
and writes exclusive first-failure records. **9 tests passed** with fixture
staging and real file I/O. They preserve the primary failure, reject unsafe
replacement, and withhold a durable receipt when file or directory sync
fails. Live launch, stop and retirement remain unqualified; no host
permissions changed.
Evidence: `$HOME/.cache/aerotui-guarded-failure-bound.4sll9B/`.

The bounded stop/cached-retirement backend passed **20 fixture tests**.
The composed case uses real benign child captures and a real cached-path
kernel `ENOENT`, with synthetic manager replies. It does not qualify live
systemd retirement, enable guarded launch, or grant native authority.
Loaded manager replies missing the cached cgroup remain unproved under
the fixed executor contract. No service was stopped.
Evidence: `$HOME/.cache/aerotui-retirement-final.iVaia5/`.

The launch-disabled guarded retirement port now shares one cleanup
coordinator across executor abort and outer fallback. The 38-test local
cohort confirms one stop in the composed fixture, independent scope and
wrapper evidence, and retirement refusal on missing proof. It does not
enable a service launcher or qualify real systemd retirement.
Evidence: `$HOME/.cache/aerotui-guard-retire-composed.fXNm2I/`.

Authenticated inert launch-to-capture handoff: **47 local fixture tests
passed (9 new)**. The pinned executor reached deliberate `wait_ready`
refusal, with real wrapper EOF/wait and a durable first-failure record.
No systemd launch, builder, READY/GO, or live retirement was exercised.
Evidence: `$HOME/.cache/aerotui-inert-handoff.NIxLNO/`.

The [#432 bounded assembly checker](../plans/2026-11-18-cfd-central-assembly-contract.md)
passed **12 local tests**. One pre-certified B=64 square strip produced
480 vertices, 928 edges and 448 quads, with 64 original boundary edges on
both binary and decimal-parsed coordinates. Resource exhaustion returns no
partial output. An input-binding regression confirms that an authenticated
prefix cannot change when the caller replaces a dictionary entry after
admission. The receipt is synthetic-only (`meshAccepted:false`).
No retained admission, full-size rerun, conversion, or solver ran.
Evidence: `$HOME/.cache/aerotui-central-bound.eSeOPo/`.

#432 now also has a [pre-certified unequal-loop fixture](../plans/2026-11-18-cfd-central-assembly-contract.md#unequal-loop-fixture-increment).
The 16-inner/32-outer annulus passed the same bounded checker on binary and
decimal-parsed coordinates: **14 tests passed**, with 360 vertices, 696
edges, 336 quads, and 48 original boundary edges for the new fixture.
Both reversed stored loops keep their original wrap midpoint IDs and
opposing incidences; the signed-zero seam survives. Retained admission
remains disabled (`meshAccepted:false`).
Evidence: `$HOME/.cache/aerotui-unequal-check.bPgGiA/`.

The [#432 non-star synthetic fixture](../plans/2026-11-18-cfd-central-assembly-contract.md#non-star-fixture-increment)
passed the unchanged bounded checker: **17 tests passed**. Both C-shaped
cycles have provably empty visibility kernels. Binary and parsed assemblies
preserved the hole and open notch at independent coverage witnesses, with
360 vertices, 696 edges, 336 quads, and 48 original boundary edges.
Retained admission remains disabled (`meshAccepted:false`).
Evidence: `$HOME/.cache/aerotui-nonstar-check.IKuEFr/`.

The authenticated inert fixture advanced through the pinned READY read:
**57 tests passed**, including ten new cases. The executor accepted the
file receipt, then refused at `inspect_live`. Both wrapper EOFs and one
consuming wait were observed; no live service scope retired. READY
identity facts and the stop acknowledgement were synthetic. GO and builder
execution remain disabled.
Evidence: `$HOME/.cache/aerotui-inert-ready-final.j6JbV1/`.

The inert inspection fixture passed the pinned manager parser and
unchanged executor validators: **72 tests passed**, including 15 new
cases. The matching synthetic packet stopped at disabled `write_go`; all
scope, mount and network mismatches stopped at `inspect_live`. Neither
the pending nor final GO file was created, and no synthetic scope granted
service retirement. Evidence: `$HOME/.cache/aerotui-inert-inspect-final.yR2teq/`.

The [XFOIL wrapper/pool cancellation contract tests](../plans/2026-11-16-xfoil-supervisor-plan.md#task4--wrapperrouterservice-cancellation)
now reproduce two failures without a subprocess: the wrapper retries an
abort and the pool dispatches an already canceled queued job. The default
fixture control passes; the two cancellation tests are opt-in until the
production wiring exists. TypeScript and inventory coverage passed. The
exec trace saw only Bun. Evidence:
`$HOME/.cache/aerotui-xfoil-cancel-final-red.Qdvdzp/`.

XFOIL point wrapper and pool cancellation wiring passes all **6 fake-worker
tests** by default, plus **96 affected tests** (the six are included in
that total). Pre-abort never enters transport; after fake transport
settlement, abort retains its original reason without retrying; a
canceled queued job rejects without dispatch. TypeScript passed and the
exec traces show only Bun. No live STOP, descendant cleanup, or
release-gate closure is implied.
Evidence: `$HOME/.cache/aerotui-xfoil-cancel-green.miBNXj/`.

The [active ASEQ cancellation RED](../plans/2026-11-16-xfoil-supervisor-plan.md#active-aseq-cancellation-red)
reproduces a separate gap. After fake transport settlement, a
timeout-shaped abort reason causes two per-point runs and a fulfilled
polar. The six point/pool controls pass; only the new polar case fails
when opted in. No solver or native helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-polar-red.ESZdOK/`.

[XFOIL alpha-sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#alpha-sweep-signal-wiring)
passes **95 affected tests** and TypeScript. The fake transport cases
cover rejection with the exact reason after cleanup, no fallback on
abort, no late progress or polar, and no next point after cancellation.
Unaborted timeout recovery still passes. The exec trace contains only
Bun; live cleanup and downstream signal propagation remain unqualified.
Evidence: `$HOME/.cache/aerotui-xfoil-alpha-green.EPBI6h/`.

[XFOIL CL-sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#cl-sweep-signal-wiring)
passes **98 affected tests** and TypeScript. The three CSEQ cases cover
pre-abort, the identical reason after late successful transport settlement,
and preservation of a distinct transport failure. The trace records only
Bun; the evidence is wrapper-only, not live cleanup or endpoint acceptance.
Evidence: `$HOME/.cache/aerotui-xfoil-cl-green.zgAbIM/`.

The [CL-sweep convenience helper](../plans/2026-11-16-xfoil-supervisor-plan.md#cl-sweep-convenience-helper)
now forwards the request signal. The bounded regression changed from a
fulfilled polar to rejection with the identical reason after fake CSEQ
transport settlement and workspace removal. **99 affected tests** and
TypeScript passed. Endpoint cancellation and native cleanup remain open.
Evidence: `$HOME/.cache/aerotui-xfoil-cl-helper-green.e9pvLW/`.

The [CLI `clpolar` route](../plans/2026-11-16-xfoil-supervisor-plan.md#cli-cl-sweep-terminal-cancellation)
now forwards SIGINT/SIGTERM. Three real CLI invocations with a controlled
fake transport reported only after settlement and workspace removal,
exited 130/143, and wrote no result. The failure case reported the
transport diagnostic, not a clean interruption. **102 affected tests**
and TypeScript passed; live XFOIL cleanup remains unqualified.
Evidence: `$HOME/.cache/aerotui-clpolar-cli-green.VfG2Z9/`.

[MCP CL-sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-cl-sweep-request-cancellation)
now forwards the request signal in eager and lazy mode. Actual stdio
cancellation notifications reached the fake CSEQ transport, and both
wrappers rejected after workspace removal without a polar reply.
**101 affected tests** and TypeScript passed. Live cleanup remains open.
Evidence: `$HOME/.cache/aerotui-mcp-clpolar-green.h9503X/`.

[TUI CL-sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-cl-sweep-cancellation-and-replacement)
now forwards Ctrl+C to XFOIL and preserves loading and cancellation
ownership for one replacement waiting on the old transport. Fake-worker
cases confirm no late polar, no early replacement dispatch, and no
replacement after queued cancellation or transport failure. **187
affected tests** and TypeScript passed; no live solver ran.
Evidence: `$HOME/.cache/aerotui-tui-cl-final.6FZi01/`.

[TUI XFOIL alpha-sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-xfoil-alpha-sweep-cancellation)
now forwards Ctrl+C. The fake transport cases prove cancellation blocks
late progress, polar publication and per-point recovery. An unaborted
timeout still recovers both points. **190 affected tests** and TypeScript
passed; live solver stop and descendant cleanup remain unqualified.
Evidence: `$HOME/.cache/aerotui-tui-alpha-green.lSWdt6/`.

[MCP explicit XFOIL alpha-polar cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-explicit-xfoil-alpha-polar-cancellation)
now reaches the point transport in eager and lazy mode. Actual stdio
cancellation stopped after one fake attempt without a polar reply.
Router controls also exclude numerical retry and engine fallback after
abort. **137 affected tests** and TypeScript passed. No live solver ran.
Evidence: `$HOME/.cache/aerotui-mcp-xfoil-polar-final.pq5QsS/`.

[CLI explicit XFOIL alpha-polar cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#cli-explicit-xfoil-alpha-polar-cancellation)
now forwards SIGINT/SIGTERM through the router. Fake first-point
settlement preceded the diagnostic and exit 130/143; no retry, fallback,
later point, or export followed. **149 affected tests** and TypeScript
passed. Live cleanup remains unqualified.
Evidence: `$HOME/.cache/aerotui-cli-xfoil-alpha-green.P48PZZ/`.

[CLI explicit XFOIL point cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#cli-explicit-xfoil-point-cancellation)
now forwards SIGINT/SIGTERM through the router. The three fake-transport
cases waited for settlement before reporting and exit 130/143, without
retry, fallback, or result output. **152 affected tests** and TypeScript
passed. Live descendant cleanup remains unqualified.
Evidence: `$HOME/.cache/aerotui-cli-xfoil-analyze-green.WDTvyr/`.

[MCP explicit XFOIL point cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-explicit-xfoil-point-cancellation)
is covered in eager and lazy mode through actual stdio notifications.
Both canceled calls settled after one fake transport attempt with no
retry, fallback, or reply; uncanceled controls exercised retries and
fallback. **141 affected tests** and TypeScript passed. No live solver ran.
Evidence: `$HOME/.cache/aerotui-mcp-xfoil-point.oToHFe/`.

[TUI explicit XFOIL point cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-explicit-xfoil-point-cancellation)
now keeps the analysis busy until fake transport settlement. Ctrl+C
suppressed exit, retry, fallback, and late publication; a distinct error
kept its diagnostic. **195 affected tests** and TypeScript passed.
Live descendant cleanup remains unqualified.
Evidence: `$HOME/.cache/aerotui-tui-xfoil-point-final.0B5Xfp/`.

[CLI explicit XFOIL Reynolds and Mach sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#cli-explicit-xfoil-reynolds-and-mach-sweep-cancellation)
stops either sweep after the held first point settles. Six new
fake-transport cases produced no subsequent point, fallback, or result
output. **15 CLI signal tests** and TypeScript passed; no native solver ran.
Evidence: `$HOME/.cache/aerotui-cli-xfoil-parametric-final.mb3m8S/`.

[TUI explicit XFOIL Reynolds and Mach sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-explicit-xfoil-reynolds-and-mach-sweep-cancellation)
keeps the analysis slot busy through fake transport settlement. Ctrl+C
stopped both sweeps at one attempt without publishing a result; an
injected failure kept its diagnostic. **199 affected tests** and
TypeScript passed. Live cleanup remains unqualified.
Evidence: `$HOME/.cache/aerotui-tui-xfoil-parametric-green.jo4mOO/`.

[AnalysisService pre-abort with a warm XFOIL cache](../plans/2026-11-16-xfoil-supervisor-plan.md#analysisservice-explicit-xfoil-pre-abort-with-a-warm-cache)
now rejects with the original reason before cache lookup, without
dispatching transport or disturbing the valid warm entry. **171
affected tests** and TypeScript passed.
Evidence: `$HOME/.cache/aerotui-xfoil-cache-abort-green.V06mcD/`.

[AnalysisService abort before XFOIL cache insertion](../plans/2026-11-16-xfoil-supervisor-plan.md#analysisservice-explicit-xfoil-abort-before-cache-insertion)
now rejects with the original reason if cancellation arrives after
the routed result resolves, with no cache write or returned result.
**172 affected tests** and TypeScript passed; no live solver ran.
Evidence: `$HOME/.cache/aerotui-xfoil-cache-write-final.2bvcmS/`.

[AnalysisService cache cancellation with auto routed to XFOIL](../plans/2026-11-16-xfoil-supervisor-plan.md#analysisservice-cache-cancellation-with-auto-routed-to-xfoil)
now preserves the original abort reason before warm-cache lookup
and after router fulfillment, with no lookup or write respectively.
**174 affected tests** and TypeScript passed; no live solver ran.
Evidence: `$HOME/.cache/aerotui-auto-xfoil-cache-green.d3P98o/`.

[TUI viscous Auto-to-XFOIL quick analysis cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-viscous-auto-to-xfoil-quick-analysis-cancellation)
keeps the TUI open and busy through fake transport settlement.
Canceled requests stopped at one attempt and published no result;
a distinct error kept its diagnostic. **206 affected tests** and
TypeScript passed. No live solver ran.
Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-point-green.Gd1kP6/`.

[TUI Auto-to-XFOIL alpha sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-auto-to-xfoil-alpha-sweep-cancellation)
keeps the TUI open and busy until the first fake `ALFA` settles. Both
canceled cases stopped at one attempt and published no polar; a
distinct error kept its diagnostic. **209 affected tests** and
TypeScript passed. No live solver ran.
Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-alpha-green.8kxSEO/`.

[TUI Auto-to-XFOIL Reynolds sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-auto-to-xfoil-reynolds-sweep-cancellation)
keeps the TUI open and busy through settlement. Both canceled cases
stopped at the first fake point with no retry or polar. The uncanceled
control published both points. **212 affected tests** and TypeScript
passed; no live solver ran.
Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-re-green.Yf7ITl/`.

[TUI Auto-to-XFOIL Mach sweep cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-auto-to-xfoil-mach-sweep-cancellation)
keeps the TUI open and busy until the first fake point settles.
Both canceled cases stopped after one attempt without publishing
a polar. **215 affected tests** and TypeScript passed; no live solver ran.
Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-mach-green.n1Ou7Y/`.

[XFOIL ownership failure without caller cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-ownership-failure-without-caller-cancellation)
now reaches the caller unchanged without retry, fallback, later points,
or result publication in four fake-transport point and polar cases.
**190 affected tests** and TypeScript passed. Live ownership detection
and retirement were not exercised.
Evidence: `$HOME/.cache/aerotui-xfoil-ownership-green.3NFtE8/`.

[XFOIL supervisor protocol failure without caller cancellation](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-supervisor-protocol-failure-without-caller-cancellation)
now propagates unchanged in four fake-transport cases, with no retry,
fallback, later point, or result publication. **194 affected tests**
and TypeScript passed. No native supervisor ran.
Evidence: `$HOME/.cache/aerotui-xfoil-protocol-green.LG8XUx/`.

[XFOIL supervisor stream-capture transport failure](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-supervisor-stream-capture-transport-failure)
now propagates unchanged in four fake-transport cases, with no retry,
fallback, later point, or result publication. **198 affected tests**
and TypeScript passed. Live stream capture was not exercised.
Evidence: `$HOME/.cache/aerotui-xfoil-capture-green.HIqFEq/`.

[XFOIL supervisor output-limit failure](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-supervisor-output-limit-failure)
now propagates unchanged in four fake-transport cases, with no
retry, fallback, later points, or result publication. **202 affected
tests** and TypeScript passed. The live output cap was not exercised.
Evidence: `$HOME/.cache/aerotui-xfoil-output-limit-green.GRaIFy/`.

[XFOIL supervisor output-consumer failure](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-supervisor-output-consumer-failure)
now propagates unchanged in four fake-transport cases without retry,
fallback, later points, or result publication. **206 affected tests**
and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-xfoil-output-consumer-green.SeCT6n/`.

[XFOIL supervisor outcome without quiescence or drain proof](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-supervisor-outcome-without-quiescence-or-drain-proof)
now rejects unchanged in all eight fake-transport cases, with no
retry, fallback, later points, or result publication. **214 affected
tests** and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-xfoil-outcome-green.o0oGZH/`.

[XFOIL retained supervisor channel-preparation failure](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-retained-supervisor-channel-preparation-failure)
now propagates unchanged in four fake-transport cases with no retry,
fallback, result publication, or implicit retirement. **218 affected
tests** and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-xfoil-channel-prep-green.md3HsU/`.

[CLI XFOIL retained channel-preparation failure](../plans/2026-11-16-xfoil-supervisor-plan.md#cli-xfoil-retained-channel-preparation-failure)
is covered through real `analyze` and `polar` dispatch with fake
transport. All four cases reported the failure after settlement,
without retry, fallback, or result output. **19 CLI fixture tests**
and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-cli-channel-prep-final.xZ58IM/`.

[TUI XFOIL retained channel-preparation failure after Ctrl+C](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-xfoil-retained-channel-preparation-failure-after-ctrlc)
is covered for explicit and Auto-to-XFOIL points. Both stayed busy
until fake transport settlement and reported the failure without
publishing a result or attempting retirement. **8 point fixture tests**,
136 controls, and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-tui-channel-prep.XCoGhn/`.

[MCP XFOIL retained channel-preparation failure](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-xfoil-retained-channel-preparation-failure)
is covered for eager and lazy `analyze_airfoil`. Each call produced
one error reply after fake transport settlement, with one attempt
and no successful result, fallback, or retirement. **10 fixture
tests**, 75 controls, and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-mcp-channel-prep.TMmix3/`.

[MCP XFOIL alpha polar with a retained channel-preparation failure](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-xfoil-alpha-polar-with-a-retained-channel-preparation-failure)
is covered for eager and lazy `generate_polar`. Each call sent one
error reply after one fake point attempt, with no retry, fallback,
later point, or partial polar. **12 fixture tests**, 75 controls,
and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-mcp-polar-channel-prep.mfJHxd/`.

[MCP XFOIL CL polar with a retained channel-preparation failure](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-xfoil-cl-polar-with-a-retained-channel-preparation-failure)
is covered for eager and lazy `generate_cl_polar`. Both made one
`CSEQ` attempt and sent one error reply after settlement with no
retry, partial polar, or retirement call. **14 fixture tests**, 66
controls, and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-mcp-clpolar-channel-prep.YOdjpD/`.

[MCP XFOIL batch with a retained channel-preparation failure](../plans/2026-11-16-xfoil-supervisor-plan.md#mcp-xfoil-batch-with-a-retained-channel-preparation-failure)
is covered for eager and lazy `batch_analyze`. Both sent one error
reply after one fake attempt on the first Reynolds row, with no
retry, later row, partial result, or retirement. **16 fixture tests**,
75 controls, and TypeScript passed. No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-mcp-batch-channel-prep.Lvs3ne/`.

[XFOIL workspace and command-input retention on ownership failure](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-workspace-and-command-input-retention-on-ownership-failure)
keeps both input copies and staged Cp output intact without publishing
a result. Ordinary failure and caller cancellation still clean up
the fixture files. **229 affected tests** and TypeScript passed.
No live supervisor ran.
Evidence: `$HOME/.cache/aerotui-xfoil-retained-workspace-final.oZjegN/`.

[Launch-disabled XFOIL workspace completion gate](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-workspace-completion-gate)
requires successful quiescence and drain proof before publishing or
cleaning up staged files. Both incomplete-proof cases kept the existing
destination and staging intact. **232 affected tests** and TypeScript
passed. No native process ran and the legacy default is unchanged.
Evidence: `$HOME/.cache/aerotui-xfoil-workspace-proof-green.hWI1GP/`.

[Launch-disabled cleanup after a proved nonzero XFOIL exit](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-cleanup-after-a-proved-nonzero-xfoil-exit)
now removes staging without publishing output when solver exit 7 has
complete proof. Wrong byte counts and failed helper exit still retain
staging. **235 affected tests**, six capture controls, and TypeScript
passed. No native process ran.
Evidence: `$HOME/.cache/aerotui-xfoil-proved-exit-green.33mbyW/`.

[Launch-disabled cleanup after a proved XFOIL STOP](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-cleanup-after-a-proved-xfoil-stop)
now discards output and removes staging only after complete proof.
Caller STOP preserves the original abort reason; an earlier owner
STOP cannot be relabeled by a late abort. **239 affected tests**,
six capture controls, and TypeScript passed. No native process ran.
Evidence: `$HOME/.cache/aerotui-xfoil-proved-stop-green.1pBpZK/`.

[Launch-disabled cleanup after a proved XFOIL timeout](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-cleanup-after-a-proved-xfoil-timeout)
discards timeout output and removes staging after complete proof.
Missing quiescence, missing EOF, or mismatched byte counts retain
staging; mismatched counts block ASEQ recovery. A proved timeout
allows the existing recovery only after cleanup. **278 affected
tests** and TypeScript passed. No native supervisor ran.
Evidence: `$HOME/.cache/aerotui-xfoil-proved-timeout-green.vyKVzz/`.

[Launch-disabled shared XFOIL admission](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-shared-xfoil-admission)
blocks owned and legacy peer batches while an owner is retained. The
two-wrapper fixtures refused before retirement, while it was pending,
after acknowledgement, and after a rejected proof. A fresh peer ran
only after a successful explicit retry removed staging. **280
affected tests** and TypeScript passed. No native helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-shared-admission-green.QR666F/`
and `$HOME/.cache/aerotui-xfoil-shared-admission-trace.rOzrqB/`.

[Launch-disabled XFOIL ownership slots and queue rejection](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-ownership-slots-and-queue-rejection)
holds eight owned jobs and rejects the queued ninth and a fresh batch
on quarantine, without creating either workspace. A new batch starts
after explicit proved retirement. A separate fixture checks queued
cancellation and normal slot reuse. **282 affected tests** and
TypeScript passed; no native helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-owner-slots-green.q8jvy8/`
and `$HOME/.cache/aerotui-xfoil-owner-slots-trace.deUWII/`.

[Launch-disabled XFOIL 128-waiter queue boundary](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-128-waiter-queue-boundary)
rejects request 129 before workspace creation or transport entry while
all eight owners and 128 waiters are held. The focused trace shows
only eight workspace creations. **283 affected tests** and TypeScript
passed. No production code changed or native helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-waiter-cap-green.c8UeLf/`
and `$HOME/.cache/aerotui-xfoil-waiter-cap-trace.kEjJUa/`.

[Launch-disabled XFOIL peer STOP on quarantine](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-peer-stop-on-quarantine)
requests STOP once from each of seven peers. A waiting probe does
not enter a transport on acknowledgement, receipt, or helper exit
alone; it enters after complete settlement proof and cleanup.
**284 affected tests** and TypeScript passed. No native helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-peer-stop-green.Y1FXtC/`
and `$HOME/.cache/aerotui-xfoil-peer-stop-trace.kXh5Or/`.

[Launch-disabled XFOIL shutdown deadline](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-shutdown-deadline)
requests STOP for three injected owners. One proved STOP cleans up;
two unproved requests detach and invoke handoff together at one
controlled 5000 ms deadline. Staging and caller destinations survive
late completion. **285 affected tests** and TypeScript passed.
No native helper or CLI/TUI shutdown path ran.
Evidence: `$HOME/.cache/aerotui-xfoil-shutdown-green.U7B8OI/`
and `$HOME/.cache/aerotui-xfoil-shutdown-trace.n5k39a/`.

[Launch-disabled XFOIL prelaunch persistence during shutdown](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-prelaunch-persistence-during-shutdown)
finishes at the shared deadline while identity persistence is
pending. Persistence returning during shutdown or after handoff
cannot authorize START or publish output. The handed-off job keeps
its record and staging. **286 affected tests** and TypeScript passed;
no native helper or CLI/TUI shutdown path ran.
Evidence: `$HOME/.cache/aerotui-xfoil-prelaunch-green.OJTvp6/`
and `$HOME/.cache/aerotui-xfoil-prelaunch-trace.fRnDuF/`.

[CLI shutdown with stalled XFOIL prelaunch persistence](../plans/2026-11-16-xfoil-supervisor-plan.md#cli-shutdown-with-stalled-xfoil-prelaunch-persistence)
verified real `analyze` exits 130 and 143 after the shared five-second
deadline with a fake owner. Neither case issued START, published
output, or removed its job record and staging. **2 endpoint
fixtures**, **321 affected controls**, and TypeScript passed.
Evidence: `$HOME/.cache/aerotui-cli-xfoil-shutdown-green.9bfEyO/`.

[TUI shutdown with stalled XFOIL prelaunch persistence](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-shutdown-with-stalled-xfoil-prelaunch-persistence)
verified real Linux PTY termios restoration and alternate-screen exit
after the shared deadline. The fake owner did not START or publish;
its job record and staging survived natural exit 143. **1 PTY
endpoint fixture**, **343 affected controls**, and TypeScript passed.
Evidence: `$HOME/.cache/aerotui-tui-xfoil-shutdown-green.SYTrHk/`.

[TUI shutdown with a blocked XFOIL persistence syscall](../plans/2026-11-16-xfoil-supervisor-plan.md#tui-shutdown-with-a-blocked-xfoil-persistence-syscall)
verified natural exit 143 and Linux PTY restoration **5.035 s after
SIGTERM**, while an injected persistence worker's FIFO open was still
blocked. No START or publication; the job record and staging survived.
**2 PTY fixtures**, **343 affected tests**, and TypeScript passed.
Evidence: `$HOME/.cache/aerotui-tui-xfoil-persistence-io-green.wH9sxM/`.

[Launch-disabled durable private XFOIL job records](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-durable-private-xfoil-job-records)
checks file, workspace, and pre-spawn parent sync. The injected owner
starts only after complete proof; partial write or failed sync
requests STOP and preserves staging without returning output.
**6 record fixtures**, **343 affected tests**, and TypeScript passed.
No native XFOIL helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-job-record-green.dFFk4B/`.

[Launch-disabled XFOIL preparation adapter](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-preparation-adapter)
requires minimum sync before the injected launch and owner sync
before START. Failed minimum sync makes no launcher call; failed
owner sync requests STOP without START. **4 focused fixtures** and
TypeScript passed. Two broader runs had one timeout each. No native
helper ran. Evidence: `$HOME/.cache/aerotui-xfoil-preparation-green.xBNcmu/`.

[Isolated traces of the XFOIL preparation control timeouts](../plans/2026-11-16-xfoil-supervisor-plan.md#isolated-traces-of-the-xfoil-preparation-control-timeouts)
found both cases passing before and after the preparation change
with identical phase order. The broad-run timeouts did not recur;
their cause remains open, and neither broader run was reclassified.
Evidence: `$HOME/.cache/aerotui-xfoil-preparation-isolated.Lt0Pes/`.

[Traced affected cohort for the XFOIL preparation timeouts](../plans/2026-11-16-xfoil-supervisor-plan.md#traced-affected-cohort-for-the-xfoil-preparation-timeouts)
passed **349/349** with unchanged deadlines. The record case spent
285.482 ms in a successful parent-directory sync; neither prior
timeout recurred, and their cause remains unproved.
Evidence: `$HOME/.cache/aerotui-xfoil-preparation-traced-cohort.hPDob8/`.

[Launch-disabled READY binding before START](../plans/2026-11-16-xfoil-supervisor-plan.md#launch-disabled-xfoil-ready-binding-before-start)
requires a validated READY on the injected helper handle's receipt
stream. Missing, malformed, and same-PID foreign evidence requested
STOP without writing an owner record or issuing START. **7 focused
fixtures**, **381 affected tests**, and TypeScript passed. ABI1 is
unchanged; no native helper ran.
Evidence: `$HOME/.cache/aerotui-xfoil-ready-green.QEn2ZZ/`.

[Receipt close while the owner record is syncing](../plans/2026-11-16-xfoil-supervisor-plan.md#receipt-close-while-the-owner-record-is-syncing)
requested STOP once and rejected the operation before the held sync
completed. Late successful persistence did not issue START or remove the
records or generated input. **382 affected tests** and TypeScript passed;
the regression failed with close handling removed. No native helper ran.

[Shutdown while waiting for XFOIL READY](../plans/2026-11-16-xfoil-supervisor-plan.md#shutdown-while-waiting-for-xfoil-ready)
rejected late READY as authorization to write the owner record or issue
START. Staging stayed in place until the injected STOP was proved.
**383 affected tests** and TypeScript passed; removing the STOP guard made
the regression fail and publish an owner record in the scratch tree.

[XFOIL READY delivered after shutdown handoff](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-ready-delivered-after-shutdown-handoff)
did not write an owner record or issue START. The shutdown timer callback
handed off the unproved owner, and the minimum record and both input
copies remained unchanged after late READY. **384 affected tests** and
TypeScript passed. No native helper ran.

[XFOIL owner-record sync completing after shutdown handoff](../plans/2026-11-16-xfoil-supervisor-plan.md#xfoil-owner-record-sync-completing-after-shutdown-handoff)
held the final owner-record sync through the real five-second shutdown
deadline. Late successful sync neither attempted START nor removed staging;
an acknowledged retirement request without proof also retained staging.
**385 affected tests** and TypeScript passed. No native helper ran.

[Proved XFOIL retirement retry after shutdown](../plans/2026-11-16-xfoil-supervisor-plan.md#proved-xfoil-retirement-retry-after-shutdown)
removed staging only after the injected independent proof returned.
Shutdown still rejected new work before transport entry. The focused
fixture and TypeScript passed. The traced broader run hit the prior
job-record timeout (**384 passed, 1 failed**); the untraced rerun passed
**385/385** with unchanged fixture deadlines. Live retirement is unproved.

[Reproduced job-record timeout during minimum-file sync](../plans/2026-11-16-xfoil-supervisor-plan.md#reproduced-job-record-timeout-during-minimum-file-sync)
pinpointed the stall in this run: `fsync(.job.json.pending)` took
**1.344474 s** and was still in progress when the 1200 ms fixture
checkpoint expired. The phase-marked scratch cohort returned **380 passed,
5 failed** with unchanged deadlines. The cause of the sync latency and
the other timeouts remains open.

[Correlation of the other four XFOIL fixture deadlines](../plans/2026-11-16-xfoil-supervisor-plan.md#correlation-of-the-other-four-xfoil-fixture-deadlines):
two more were on sync paths whose measured `fsync` time exceeded the
1200 ms budget. The two cancellation deadlines had gaps between traced
calls during staging and retirement cleanup, with no measured syscall
accounting for those gaps. No rerun or deadline change.

[Isolated failed-helper retirement scheduling trace](../plans/2026-11-16-xfoil-supervisor-plan.md#isolated-failed-helper-retirement-scheduling-trace)
passed the one selected fixture with unchanged deadlines. The two
directory-enumeration calls took 17 µs and 8 µs; the earlier 1.072 s
cleanup gap did not recur. Its cause remains open, and the broader
cohort result is unchanged.

[Isolated no-drain staging and scheduling trace](../plans/2026-11-16-xfoil-supervisor-plan.md#isolated-no-drain-staging-and-scheduling-trace)
passed the selected fixture with unchanged deadlines. The seed-read
notification to copy open took 1.091 ms; the copy used a successful
261 µs `FICLONE`. The earlier 1.018 s gap did not recur, and its
cause remains open. No cohort rerun or native helper execution.

[Affected cohort with staging and retirement scheduling](../plans/2026-11-16-xfoil-supervisor-plan.md#affected-cohort-with-staging-and-retirement-scheduling)
passed **385/385** with unchanged deadlines and scratch-only phase
markers. The staging and retirement waits took 1.980 ms and 1.163 ms.
Neither earlier stall reproduced; their causes remain open. The prior
380/5 result and live qualification status are unchanged.

[SEC-2026-010/011 current-tree gate check](../security/audit-2026-09.md#2026-11-20--sec-2026-010011-current-tree-gate-check):
the first missing defensive regression is clean MCP `batch_analyze`
cancellation through eager and lazy stdio with a held injected point.
The existing batch stdio case covers only channel-preparation failure.
Production XFOIL still selects legacy transport; the owned adapter
has test-only callers. **41 existing controls passed**; neither gate closed.

[SEC-2026-010 MCP batch cancellation regression](../security/audit-2026-09.md#sec-2026-010-mcp-batch-cancellation-regression):
eager and lazy stdio wait for the held injected point to settle and stop
after one dispatch, with no fallback or result reply. **43 affected
tests** and TypeScript passed. Live settlement and both security gates
remain open.

[SEC-2026-011 Linux batch transport selection red](../security/audit-2026-09.md#sec-2026-011-linux-batch-transport-selection-red):
the opt-in, launch-disabled contract observed one intercepted legacy
call and a fulfilled result instead of a mandatory preparation error.
No subprocess was launched by the fixture. The default-mode lookup
control and TypeScript passed; production selection is unchanged.
