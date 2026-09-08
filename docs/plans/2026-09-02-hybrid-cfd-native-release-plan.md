# Hybrid CFD Native Release Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a solver-neutral, evidence-gated OpenFOAM/SU2 airfoil CFD workflow and ship the existing TUI, CLI, and MCP server as one immutable platform-native `aerotui` executable through verified release channels.

**Architecture:** Put immutable requests, common results, backend capabilities, selection, lifecycle, mesh metadata, and qualification evidence under `src/integrations/cfd/`; keep OpenFOAM and SU2 as peer adapters and preserve the existing OpenFOAM command shape through an explicit compatibility path. Use deterministic Gmsh meshes and checked-in evidence to decide support, then make the TUI, CLI, MCP, generic engine registry, native asset runtime, and release tooling consume those same contracts. No backend/preset/version is selectable merely because its executable exists.

**Tech Stack:** Bun 1.3.14, TypeScript, Bun test, SolidJS, OpenTUI, OpenFOAM, SU2, Gmsh, GitHub Actions, Python 3, POSIX shell, PowerShell, Syft SPDX SBOMs, cosign, nfpm, Homebrew, WinGet, Scoop, and AUR packaging.

---

## Execution Rules

- Work only in `/home/sebishogun/Work/Development/Aerotui/.worktrees/hybrid-cfd-plan` on `docs/hybrid-cfd-plan`, or create a fresh implementation worktree from its committed plan before changing code.
- Read `docs/plans/2026-09-02-hybrid-cfd-native-release-design.md` before Task 1. It is the approved product and scientific contract; this plan supplies the implementation order.
- Invoke `@superpowers/test-driven-development` before every implementation task. Invoke `@superpowers:systematic-debugging` for every unexpected test, solver, mesh, or packaging result.
- Invoke `@opentui` before Tasks 28, 29, 32, and 33. Preserve the existing OpenTUI/SolidJS patterns rather than introducing a second UI state model.
- Invoke `@superpowers:requesting-code-review` after each phase and `@superpowers:verification-before-completion` before Task 38 reports completion.
- Every test, build, benchmark, solver, mesh, package, Docker, workflow-watch, and PTY command has an explicit outer `timeout`. Bun tests also pass `--timeout`. Run each command once; never use watch mode or an unbounded retry loop.
- Keep pull-request tests solver-free. Real OpenFOAM, SU2, Gmsh, PTY, signing, and package-manager checks run only in bounded manual/scheduled jobs or controlled local environments.
- Do not access a user's real AeroTUI state. Tests and qualification commands set `AEROTUI_HOME` to an owner-private temporary directory and retain only declared evidence outputs.
- Do not modify `weights/`. Do not edit generated `docs/learn/`; edit `src/learn/content/` and run the existing generator.
- Do not make an ordinary `analyze --engine auto` request escalate into CFD. Do not silently change backend or fidelity after preparation starts. Do not run comparison backends concurrently.
- Keep the repository private. Do not publish a release or package, push package-feed changes, change repository visibility, or relax a signing/credential gate without explicit owner authorization.
- Commit only the files listed for the current task. Before every commit inspect `git status --short`, the full task diff, and `git log --oneline -10`; do not stage unrelated worktree changes.

## Recorded Baseline

The following results explain the first tasks. They are diagnostic evidence, not qualification fixtures:

- The retained generated NACA 0012 OpenFOAM case at Re 6,000,000 and nominal alpha 0 used `zTrail = 0.00126` and ended at CL `-0.077403475503`, CD `0.0095164566124`, and CM `0.021636344642`.
- The bundled tutorial geometry with `zTrail = 0` ended at CL `0.00004322392237`, CD `0.0090805220556`, and CM `0.0000015920464974`.
- Changing only the generated case's projection anchor to `zTrail = 0` ended at CL `-0.00073565851362`, CD `0.0094771127366`, and CM `-0.0000072351497879`. This isolates the first-maximum-x trailing-edge anchor as the alpha-zero asymmetry cause.
- All three OpenFOAM processes reached their configured 2,000 iterations, but final force values still drifted and final p/Uz/k residuals were too large. Process completion is not convergence.
- The retained Foundation 13 tutorial uses `hePsiThermo`, `perfectGas`, an energy equation, and `forceCoeffsCompressible` at 50 m/s and 298 K. The current comments that call it exact Mach-zero incompressible RANS are false.
- A temporary official SU2 8.5.0 NACA 0012/Re 6,000,000/alpha 0 case ended at CL `-0.000002` and CD `0.008360`; its log10 pressure residual was about `-9.17`, short of its configured `-10` target. Its supplied mesh and wall treatment do not establish parity with the current OpenFOAM case.

Never copy `/tmp/opencode/aerotui-*` or `~/.aerotui/openfoam/runs/*` into the repository. Task 12 creates licensed, reproducible fixtures from declared sources.

## Target Module Layout

```text
src/integrations/cfd/
  types.ts                   immutable request/result/provenance types
  errors.ts                  stable failure categories
  convergence.ts             steady and unsteady convergence evaluators
  backend.ts                 backend and prepared-case contracts
  registry.ts                backend registration and stable preferences
  orchestrator.ts            validation, selection, execution, comparison
  geometry.ts                coordinate normalization and identity
  process.ts                 CFD process result/error translation
  backends/openfoam.ts       OpenFOAM adapter
  backends/su2.ts            SU2 adapter
  openfoam/                  owned templates, probes, and parsers
  su2/                       discovery, config, parser, and artifacts
  mesh/                      Gmsh renderer, runner, converters, metrics
  qualification/             schemas, evaluator, support manifest, evidence
  assets/                    templates and canonical qualification meshes
```

The common coefficient and residual histories use structure-of-arrays typed buffers. Parsers map headers once and fill columns in one pass; they do not allocate a map or object per solver row.

## Phase 1: Make The Existing OpenFOAM Result Truthful

### Task 1: Separate Completion, Convergence, And Finite Output

**Files:**
- Create: `src/integrations/cfd/convergence.ts`
- Create: `src/integrations/openfoam/parser.ts`
- Create: `src/__tests__/integrations/cfd/convergence.test.ts`
- Modify: `src/integrations/openfoam/service.ts:141-154,941-975,1010-1107,1178-1223`
- Modify: `src/__tests__/integrations/cfd-run.test.ts`

**Step 1: Write failing convergence and parser tests**

Define the first common convergence vocabulary and prove all three distinctions:

```ts
import { describe, expect, test } from "bun:test";
import { evaluateSteadyConvergence } from "../../../integrations/cfd/convergence";
import { parseForceCoeffText } from "../../../integrations/openfoam/parser";

const policy = {
	minimumSamples: 3,
	windowSamples: 3,
	residualLimits: { p: 1e-5, U: 1e-5 },
	maximumWindowSpan: { CL: 1e-3, CD: 1e-4, CM: 1e-3 },
} as const;

describe("steady CFD convergence", () => {
	test("a completed process with drifting forces is unconverged", () => {
		const result = evaluateSteadyConvergence({
			completed: true,
			residuals: { p: 1e-7, U: 1e-7 },
			CL: new Float64Array([0.1, 0.2, 0.3]),
			CD: new Float64Array([0.010, 0.011, 0.012]),
			CM: new Float64Array([0, 0, 0]),
		}, policy);
		expect(result.state).toBe("unconverged");
		expect(result.reasons).toContain("CL rolling-window span exceeded 0.001");
	});

	test("missing residual evidence is indeterminate, never converged", () => {
		const result = evaluateSteadyConvergence({
			completed: true,
			residuals: {},
			CL: new Float64Array([0.1, 0.1, 0.1]),
			CD: new Float64Array([0.01, 0.01, 0.01]),
			CM: new Float64Array([0, 0, 0]),
		}, policy);
		expect(result.state).toBe("indeterminate");
	});

	test("rejects Infinity rather than returning a coefficient", () => {
		expect(() => parseForceCoeffText("1 0.0 Infinity 0.1 0 0\n")).toThrow(/non-finite/);
	});
});
```

Add a tutorial-polar regression to `cfd-run.test.ts`: a `FoamResult` with `completed: true` and `convergence.state: "unconverged"` must be omitted from the polar and listed in `failedAlphas`.

**Step 2: Run the focused tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/convergence.test.ts \
  src/__tests__/integrations/cfd-run.test.ts
```

Expected: FAIL because there is no evaluator, `parseForceCoeffText` accepts Infinity, and completed points are currently relabelled converged.

**Step 3: Implement the smallest truthful result path**

Use these stable states:

```ts
export type CfdConvergenceState = "converged" | "unconverged" | "periodic" | "indeterminate";

export interface CfdConvergenceEvidence {
	readonly state: CfdConvergenceState;
	readonly residuals: Readonly<Record<string, number>>;
	readonly forceWindowSamples: number;
	readonly windowSpan: Readonly<{ CL: number; CD: number; CM: number }>;
	readonly reasons: readonly string[];
}
```

`evaluateSteadyConvergence` must:

- return `indeterminate` when mandatory residuals or force samples are absent;
- return `unconverged` when the process did not complete or any declared criterion fails;
- compare absolute max-minus-min spans, because relative CL error is undefined near zero;
- return `converged` only when every declared residual and rolling-force criterion passes; and
- reject a non-finite criterion input rather than comparing it.

Move the pure force parser into `openfoam/parser.ts`, re-export it from `service.ts` for current callers, require every accepted numeric column to satisfy `Number.isFinite`, and throw `malformed output: non-finite force coefficient` if a data-looking row is non-finite. Add `convergence: CfdConvergenceEvidence` to `FoamResult`; capture final required residuals from streamed OpenFOAM log lines and evaluate the configured policy after parsing force coefficients. A tutorial polar point enters `points` only when `completed` is true and `convergence.state === "converged"`.

Do not tune tolerances in this task. Give the tutorial diagnostic path an explicit policy constant and report failed criteria; Task 18 introduces preset-owned candidate values, and Tasks 19-23 can promote only values backed by passing evidence.

**Step 4: Run focused and existing CFD tests**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/convergence.test.ts \
  src/__tests__/integrations/cfd-run.test.ts \
  src/__tests__/integrations/cfd-controls.test.ts \
  src/__tests__/integrations/cfd-presets.test.ts
```

Expected: PASS. Existing fake results declare convergence explicitly; no completed-only result becomes converged.

**Step 5: Commit**

```bash
git add src/integrations/cfd/convergence.ts src/integrations/openfoam/parser.ts src/integrations/openfoam/service.ts src/__tests__/integrations/cfd/convergence.test.ts src/__tests__/integrations/cfd-run.test.ts
git commit -m "fix(cfd): separate completion from convergence"
```

### Task 2: Center The OpenFOAM Trailing-Edge Projection Anchor

**Files:**
- Create: `src/__tests__/integrations/openfoam-projection.test.ts`
- Create: `src/__tests__/integration/openfoam-alpha-zero.integration.test.ts`
- Modify: `src/integrations/openfoam/service.ts:846-874,1154-1176`
- Reference: `src/core/airfoil.ts`

**Step 1: Write the failing projection regression**

```ts
import { describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import { airfoilProjectionAnchors } from "../../integrations/openfoam/service";

describe("OpenFOAM projection anchors", () => {
	test("centers a finite-thickness symmetric trailing edge", () => {
		const coordinates = generateNACA4("0012").coordinates!;
		const anchors = airfoilProjectionAnchors(coordinates.x, coordinates.y);
		expect(anchors.xTrail).toBeCloseTo(1, 12);
		expect(anchors.zTrail).toBeCloseTo(0, 12);
	});

	test("uses the midpoint of all tied aft-most points", () => {
		const anchors = airfoilProjectionAnchors(
			[1, 0.5, 0, 0.5, 1],
			[0.02, 0.1, 0, -0.1, -0.01],
		);
		expect(anchors.zTrail).toBeCloseTo(0.005, 12);
	});
});
```

The env-gated integration test generates NACA 0012 coordinates, uses a temporary `AEROTUI_HOME`, runs Re 6,000,000/alpha 0 for a bounded 2,000 iterations, and checks `Math.abs(result.Cl) < 0.01`. It records convergence state but does not require convergence; this test isolates geometry symmetry, not preset qualification.

**Step 2: Run the unit regression and verify RED**

Run:

```bash
timeout 60s bun test --timeout 30000 src/__tests__/integrations/openfoam-projection.test.ts
```

Expected: FAIL because the current first maximum-x point has `zTrail = 0.00126` for generated NACA 0012.

**Step 3: Average tied trailing-edge coordinates**

Export `airfoilProjectionAnchors`. Find `xTrail` once, then average the y values whose x coordinate is within `max(chord * 1e-10, Number.EPSILON * 32)` of `xTrail`. Keep the existing leading, upper, and lower anchors. Do not force every trailing edge to y=0; a cambered or translated profile uses its actual aft centerline.

Use this helper for every generated-airfoil `zTrail` edit. Preserve normalized coordinates and the existing OBJ orientation.

**Step 4: Run unit tests and one optional real diagnostic**

Run the solver-free gate:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/openfoam-projection.test.ts \
  src/__tests__/integrations/cfd-airfoil-validation.test.ts \
  src/__tests__/integrations/cfd-run.test.ts
```

Expected: PASS.

On a controlled OpenFOAM runner only, run once:

```bash
timeout 2700s env AEROTUI_RUN_OPENFOAM_INTEGRATION=1 \
  AEROTUI_HOME=/tmp/opencode/aerotui-openfoam-alpha-zero \
  bun test --timeout 2400000 src/__tests__/integration/openfoam-alpha-zero.integration.test.ts
```

Expected: PASS with absolute CL below `0.01`; the test output must not call the case qualified or converged unless Task 1 criteria pass.

**Step 5: Commit**

```bash
git add src/integrations/openfoam/service.ts src/__tests__/integrations/openfoam-projection.test.ts src/__tests__/integration/openfoam-alpha-zero.integration.test.ts
git commit -m "fix(openfoam): center trailing-edge projection"
```

### Task 3: Declare The OpenFOAM Tutorial Physical Contract

**Files:**
- Create: `src/integrations/cfd/openfoam/physical-contract.ts`
- Create: `src/__tests__/integrations/cfd/openfoam-physical-contract.test.ts`
- Modify: `src/integrations/openfoam/service.ts:1-20,58-116,172-183,782-975`
- Modify: `src/mcp/catalog.ts:216-226`

**Step 1: Write the failing physical-contract test**

```ts
import { describe, expect, test } from "bun:test";
import {
	OPENFOAM_TUTORIAL_CONTRACT,
	deriveOpenFOAMTutorialConditions,
} from "../../../integrations/cfd/openfoam/physical-contract";

describe("OpenFOAM tutorial physical contract", () => {
	test("reports the actual low-Mach compressible formulation", () => {
		expect(OPENFOAM_TUTORIAL_CONTRACT.formulation).toBe("compressible-low-mach");
		expect(OPENFOAM_TUTORIAL_CONTRACT.thermo).toBe("perfect-gas");
		const result = deriveOpenFOAMTutorialConditions(50, 298);
		expect(result.actualMach).toBeGreaterThan(0.13);
		expect(result.actualMach).toBeLessThan(0.16);
	});

	test("keeps Mach zero only as the tutorial request sentinel", () => {
		expect(OPENFOAM_TUTORIAL_CONTRACT.requestMach).toBe("zero-sentinel");
		expect(OPENFOAM_TUTORIAL_CONTRACT.qualification).toBe("diagnostic-only");
	});
});
```

**Step 2: Run the test and verify RED**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/integrations/cfd/openfoam-physical-contract.test.ts`

Expected: FAIL because no explicit physical contract exists and current comments call the case incompressible.

**Step 3: Add immutable physical metadata and correct wording**

Define:

```ts
export const OPENFOAM_TUTORIAL_CONTRACT = Object.freeze({
	id: "openfoam-foundation-aerofoil-tutorial-v1",
	formulation: "compressible-low-mach",
	thermo: "perfect-gas",
	energyEquation: true,
	requestMach: "zero-sentinel",
	freestreamTemperatureK: 298,
	gasConstantJPerKgK: 287,
	heatCapacityRatio: 1.4,
	qualification: "diagnostic-only",
} as const);
```

Compute actual Mach as `speed / sqrt(gamma * gasConstant * temperature)`. Include requested Mach, speed, temperature, actual Mach, density convention, viscosity, turbulence model, wall treatment, and template contract ID in the returned tutorial result metadata. Correct source comments and MCP text to say this tutorial case is a low-Mach compressible diagnostic whose public `Mach=0` is a request sentinel. Do not call it qualified and do not accept a nonzero request Mach yet.

**Step 4: Run contract and public-wording tests**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/openfoam-physical-contract.test.ts \
  src/__tests__/mcp/cfd-mach.test.ts \
  src/__tests__/mcp/catalog-derivation.test.ts
```

Expected: PASS; no maintained source describes the retained tutorial as exact incompressible Mach-zero physics.

**Step 5: Commit**

```bash
git add src/integrations/cfd/openfoam/physical-contract.ts src/integrations/openfoam/service.ts src/mcp/catalog.ts src/__tests__/integrations/cfd/openfoam-physical-contract.test.ts src/__tests__/mcp/cfd-mach.test.ts
git commit -m "fix(openfoam): expose the tutorial physics contract"
```

## Phase 2: Introduce Solver-Neutral Contracts

### Task 4: Add Immutable Requests, Common Results, And Stable Failures

**Files:**
- Create: `src/integrations/cfd/types.ts`
- Create: `src/integrations/cfd/errors.ts`
- Create: `src/__tests__/integrations/cfd/contracts.test.ts`

**Step 1: Write failing contract tests**

Test that request construction copies coordinate buffers, rejects non-finite inputs before calling a backend, gives the same geometry digest for equivalent canonical coordinates, stores unknown transition positions as `NaN`, and serializes them through a dedicated JSON projection as `null`.

```ts
const x = new Float64Array([1, 0, 1]);
const request = createCfdRequest({
	geometry: { name: "test", x, y: new Float64Array([0, 0, 0]) },
	alpha: 0,
	reynolds: 1e6,
	mach: 0,
	preset: "low-speed-steady",
	mesh: "medium",
	backend: "auto",
});
x[0] = 9;
expect(request.geometry.x[0]).toBe(1);
expect(toCfdJsonResult(result).topTransition).toBeNull();
```

Also assert the exact failure IDs listed below.

**Step 2: Run the test and verify RED**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/integrations/cfd/contracts.test.ts`

Expected: FAIL because the neutral request/result/error modules do not exist.

**Step 3: Implement the contracts**

Use these stable IDs:

```ts
export const CFD_BACKEND_IDS = ["openfoam", "su2"] as const;
export const CFD_BACKEND_PREFERENCES = ["auto", ...CFD_BACKEND_IDS] as const;
export const CFD_PRESET_IDS = [
	"low-speed-steady",
	"low-re-transition",
	"compressible-steady",
	"unsteady-separated",
	"scale-resolving-3d",
] as const;
export const CFD_FAILURE_CODES = [
	"missing-dependency",
	"unsupported-request",
	"invalid-geometry",
	"invalid-mesh",
	"launch-failure",
	"timeout",
	"cancellation",
	"divergence",
	"unconverged-completion",
	"malformed-output",
	"field-conversion-failure",
] as const;
```

`CfdRequest` contains copied coordinates, stable geometry identity, alpha/Re/Mach/chord/reference values, preset, mesh preset, backend preference, iteration or physical-time bound, convergence policy, output policy, optional transition inputs, retention policy, field-export policy, and `AbortSignal`. `CfdResult` contains separate process status, convergence evidence, support state, final coefficients, `NaN` transition values, structure-of-arrays coefficient/residual history, mesh/y-plus metadata, lazy artifact paths, and full provenance.

`CfdError` carries `code`, stable public `message`, optional `backend`, optional `cause`, and `retryable`. `toCfdJsonResult` converts only non-finite unknown optional values to `null`; mandatory non-finite coefficients throw `CfdError("malformed-output", ...)`.

Request construction performs one validation and copy. Do not clone coordinates again inside adapters.

**Step 4: Run contract tests and typecheck**

Run:

```bash
timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/contracts.test.ts
timeout 180s bun run typecheck
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/integrations/cfd/types.ts src/integrations/cfd/errors.ts src/__tests__/integrations/cfd/contracts.test.ts
git commit -m "feat(cfd): define neutral request and result contracts"
```

### Task 5: Consolidate Bounded Process-Tree Execution

**Files:**
- Modify: `src/integrations/process-runner.ts`
- Create: `src/integrations/cfd/process.ts`
- Modify: `src/__tests__/integrations/process-runner.test.ts`
- Create: `src/__tests__/integrations/cfd/process.test.ts`
- Modify: `src/integrations/openfoam/service.ts:601-744,941-975`

**Step 1: Write failing argv lifecycle tests**

Add cases for pre-abort, spawn error, normal exit, nonzero exit, timeout, abort during output, output limit, TERM-to-KILL escalation, signal reporting, and paths containing quotes or shell metacharacters. Assert that the spawner receives literal argv and `shell: false`, all listeners/timers are removed, and the result exposes `code`, `signal`, `timedOut`, `cancelled`, bounded `stdout`, and bounded `stderr` separately.

**Step 2: Run the focused tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/process-runner.test.ts \
  src/__tests__/integrations/cfd/process.test.ts
```

Expected: FAIL because the current public result loses exit/signal detail and OpenFOAM owns a duplicate runner.

**Step 3: Extend the shared runner and remove the duplicate**

Preserve existing `runCommandTree` and `runCommandTreeArgv` callers while adding the detailed fields. Add a CFD wrapper that maps lifecycle outcomes to `CfdError` without inspecting human-readable strings. Keep one detached process group, one bounded output buffer per stream, one settle path, and one TERM-to-KILL escalation timer.

OpenFOAM may still invoke `bash`, because activating `etc/bashrc` is shell syntax, but pass a fixed script and the bashrc/case paths as positional argv:

```ts
runCommandTreeArgv({
	args: ["bash", "-c", 'source "$1" >/dev/null 2>&1 || exit 127; shift; exec "$@"', "aerotui-openfoam", bashrc, command, ...commandArgs],
	// bounded lifecycle options
});
```

Never splice a request-derived path or value into shell text. Generated dictionaries and configs are owned files.

**Step 4: Run lifecycle and OpenFOAM regressions**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/process-runner.test.ts \
  src/__tests__/integrations/cfd/process.test.ts \
  src/__tests__/integrations/cfd-abort.test.ts \
  src/__tests__/integrations/cfd-vtk-timeout.test.ts
```

Expected: PASS with no child process left after each test.

**Step 5: Commit**

```bash
git add src/integrations/process-runner.ts src/integrations/cfd/process.ts src/integrations/openfoam/service.ts src/__tests__/integrations/process-runner.test.ts src/__tests__/integrations/cfd/process.test.ts
git commit -m "refactor(cfd): share bounded process lifecycle"
```

### Task 6: Add Backend Capabilities And A Stable Registry

**Files:**
- Create: `src/integrations/cfd/backend.ts`
- Create: `src/integrations/cfd/registry.ts`
- Create: `src/integrations/cfd/openfoam/probe.ts`
- Create: `src/__tests__/integrations/cfd/backend-registry.test.ts`
- Create: `src/__tests__/integrations/cfd/openfoam-probe.test.ts`
- Modify: `src/integrations/openfoam/service.ts:243-355`

**Step 1: Write failing capability tests**

Cover an absent executable, an installed but unqualified version, separate Foundation/OpenCFD identities, a failed model probe, cache reuse for the same real executable path/version, and invalidation when either changes. Assert that detection alone never yields `support: "qualified"`.

Use this backend shape in test doubles:

```ts
export interface CfdBackend {
	readonly id: CfdBackendId;
	readonly displayName: string;
	probe(signal?: AbortSignal): Promise<CfdCapabilityReport>;
	validate(request: CfdRequest, capability: CfdCapabilityReport): CfdValidation;
	prepare(request: CfdRequest, capability: CfdCapabilityReport, emit?: CfdEventSink): Promise<CfdPreparedCase>;
	execute(prepared: CfdPreparedCase, emit?: CfdEventSink): Promise<CfdResult>;
}
```

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/backend-registry.test.ts \
  src/__tests__/integrations/cfd/openfoam-probe.test.ts
```

Expected: FAIL because there is no neutral capability or backend registry.

**Step 3: Implement bounded execution-proven probes**

`CfdCapabilityReport` records detected/available status, backend and distribution family, version, executable paths, solver families, turbulence/transition models, mesh utilities, field converters, platform/architecture, qualification state, tested-version range, support-manifest revision, and exact unsupported reasons.

The registry has explicit `registerCfdBackend`, `getCfdBackend`, and `listCfdBackends` functions plus a frozen preference table per preset. Do not discover modules through filesystem scanning.

Refactor OpenFOAM detection into `openfoam/probe.ts`. Source known bashrc candidates through positional argv, identify Foundation versus OpenCFD, and run a bounded minimal capability probe rather than infer support from command names. Cache by canonical executable path, distribution family, and reported version. Keep `detectOpenFOAM()` wrappers for current UI callers until Task 28 migrates them.

**Step 4: Run capability and tutorial-status tests**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/backend-registry.test.ts \
  src/__tests__/integrations/cfd/openfoam-probe.test.ts \
  src/__tests__/integrations/cfd-controls.test.ts
```

Expected: PASS; fake probe cases need no real solver.

**Step 5: Commit**

```bash
git add src/integrations/cfd/backend.ts src/integrations/cfd/registry.ts src/integrations/cfd/openfoam/probe.ts src/integrations/openfoam/service.ts src/__tests__/integrations/cfd/backend-registry.test.ts src/__tests__/integrations/cfd/openfoam-probe.test.ts
git commit -m "feat(cfd): add backend capability registry"
```

### Task 7: Wrap OpenFOAM As A Neutral Backend Without Changing Commands

**Files:**
- Create: `src/integrations/cfd/backends/openfoam.ts`
- Create: `src/__tests__/integrations/cfd/openfoam-adapter.test.ts`
- Modify: `src/integrations/openfoam/service.ts`
- Modify: `src/__tests__/integrations/cfd-run.test.ts`
- Modify: `src/__tests__/integrations/cfd-retention.test.ts`

**Step 1: Write failing adapter tests**

Inject the tutorial case preparer/executor and assert:

- one immutable coordinate snapshot reaches preparation;
- request alpha/Re/Mach/reference values map exactly once;
- completion, convergence, and diagnostic support remain separate;
- absent transition positions become `NaN`, not zero;
- current case retention and caller-owned directory safety remain intact;
- all provenance fields required by `CfdResult` are present; and
- tutorial parser/errors map to stable `CfdError` codes.

**Step 2: Run adapter and tutorial tests and verify RED**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/openfoam-adapter.test.ts \
  src/__tests__/integrations/cfd-run.test.ts \
  src/__tests__/integrations/cfd-retention.test.ts
```

Expected: FAIL because OpenFOAM returns `FoamResult` directly and writes zero transition sentinels.

**Step 3: Implement the adapter and narrow tutorial seams**

Register an `openfoamBackend` whose preparation delegates to narrowly exported geometry/case functions and whose execution maps the tutorial result into `CfdResult`. Populate provenance with AeroTUI version/commit, OpenFOAM family/version/executable, physical contract, preset/schema version, config/geometry/mesh digests, conditions/reference values, platform, timestamps, command argv, exit status, and support-manifest revision. Never include the whole environment.

Keep `runAirfoilCFD` and `runAirfoilPolarCFD` as compatibility wrappers over the same extracted implementation while Tasks 25-27 migrate public callers. Do not leave two independent OpenFOAM solve paths.

**Step 4: Run adapter, retention, cancellation, and output tests**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/openfoam-adapter.test.ts \
  src/__tests__/integrations/cfd-run.test.ts \
  src/__tests__/integrations/cfd-retention.test.ts \
  src/__tests__/integrations/cfd-abort.test.ts \
  src/__tests__/integrations/cfd-vtk-timeout.test.ts
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/integrations/cfd/backends/openfoam.ts src/integrations/openfoam/service.ts src/__tests__/integrations/cfd/openfoam-adapter.test.ts src/__tests__/integrations/cfd-run.test.ts src/__tests__/integrations/cfd-retention.test.ts
git commit -m "refactor(cfd): adapt OpenFOAM to neutral results"
```

### Task 8: Implement Qualified Selection, No-Fallback Execution, And Sequential Comparison

**Files:**
- Create: `src/integrations/cfd/orchestrator.ts`
- Create: `src/__tests__/integrations/cfd/orchestrator.test.ts`

**Step 1: Write failing orchestration tests**

Use two fake backends and an event log. Cover:

- `auto` considers only installed, capable, qualified entries for explicit presets;
- the separate tutorial diagnostic entry prefers OpenFOAM and labels support diagnostic-only;
- explicit unavailable or unqualified backends return `unsupported-request` with their exact reason;
- both comparison validations finish before either preparation begins;
- OpenFOAM completes before SU2 starts in comparison;
- a validation failure starts neither backend;
- a preparation/execution failure does not invoke another backend; and
- a pre-aborted request prepares nothing.

```ts
expect(events).toEqual([
	"openfoam:validate",
	"su2:validate",
	"openfoam:prepare",
	"openfoam:execute",
	"su2:prepare",
	"su2:execute",
]);
```

**Step 2: Run the tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/orchestrator.test.ts`

Expected: FAIL because selection/comparison orchestration does not exist.

**Step 3: Implement one orchestration path**

Export `inspectCfdSupport`, `selectCfdBackend`, `runCfd`, `runOpenFoamTutorialCfd`, and `compareCfd`. Resolve geometry before request construction. Validate all comparison participants first, then run them in the registry's stable order with the same request object. Emit typed phases `validating`, `preparing-geometry`, `meshing`, `launching`, `iterating`, `postprocessing`, and `validating-result`.

Comparison output records coefficient deltas, convergence/support, runtime, cell count, reference error when applicable, and explicit model/mesh differences. It does not turn agreement into qualification.

**Step 4: Run orchestration and process tests**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/orchestrator.test.ts \
  src/__tests__/integrations/cfd/backend-registry.test.ts \
  src/__tests__/integrations/cfd/process.test.ts
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/integrations/cfd/orchestrator.ts src/__tests__/integrations/cfd/orchestrator.test.ts
git commit -m "feat(cfd): orchestrate qualified backend runs"
```

## Phase 3: Own Geometry, Meshes, And Qualification Data

### Task 9: Canonicalize Geometry Once And Reject Invalid Profiles

**Files:**
- Create: `src/integrations/cfd/geometry.ts`
- Create: `src/__tests__/integrations/cfd/geometry.test.ts`
- Modify: `src/integrations/cfd/types.ts`
- Modify: `src/integrations/openfoam/service.ts:846-878,1110-1176`
- Modify: `src/__tests__/integrations/cfd-airfoil-validation.test.ts`

**Step 1: Write failing canonical-geometry tests**

Cover finite values, unequal arrays, too few points, zero chord/thickness, adjacent duplicates, duplicate runs, self-intersection, invalid trailing-edge closure, translated/scaled coordinates, reversed input order, and digest stability. Assert that equivalent normalized profiles produce byte-identical normalized coordinate buffers and the same SHA-256 geometry identity.

**Step 2: Run the geometry tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/geometry.test.ts \
  src/__tests__/integrations/cfd-airfoil-validation.test.ts
```

Expected: FAIL because current validation checks only length, finite values, chord, and thickness.

**Step 3: Implement one canonical normalization pass**

Pre-size output `Float64Array`s. Translate leading edge to x=0, scale chord to 1, choose a stable clockwise surface ordering starting at the upper trailing edge, remove only adjacent points inside the declared tolerance, close the loop exactly once, and calculate SHA-256 from canonical little-endian float bytes plus schema version. Use an index-based segment intersection check; do not allocate point objects in the O(n^2) loop.

Return structured `invalid-geometry` details. Have the tutorial OpenFOAM validator delegate to this function while preserving its existing human-readable prefix.

**Step 4: Run geometry, OpenFOAM, and type tests**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/geometry.test.ts \
  src/__tests__/integrations/cfd-airfoil-validation.test.ts \
  src/__tests__/integrations/openfoam-projection.test.ts \
  src/__tests__/integrations/cfd/contracts.test.ts
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/integrations/cfd/geometry.ts src/integrations/cfd/types.ts src/integrations/openfoam/service.ts src/__tests__/integrations/cfd/geometry.test.ts src/__tests__/integrations/cfd-airfoil-validation.test.ts
git commit -m "feat(cfd): canonicalize airfoil geometry"
```

### Task 10: Generate And Inspect Deterministic Gmsh Airfoil Meshes

**Files:**
- Create: `src/integrations/cfd/mesh/types.ts`
- Create: `src/integrations/cfd/mesh/gmsh-template.ts`
- Create: `src/integrations/cfd/mesh/gmsh.ts`
- Create: `src/integrations/cfd/mesh/inspect.ts`
- Create: `src/integrations/cfd/mesh/convert.ts`
- Create: `src/integrations/cfd/assets/templates/gmsh/airfoil-2d.geo.tmpl`
- Create: `src/__tests__/integrations/cfd/gmsh-mesh.test.ts`
- Create: `src/__tests__/integration/gmsh-live.integration.test.ts`
- Create: `src/__tests__/fixtures/cfd/gmsh/valid.msh`
- Create: `src/__tests__/fixtures/cfd/gmsh/invalid.msh`

**Step 1: Write failing renderer, runner, and inspection tests**

Assert that a fixed canonical profile and mesh preset render byte-identical `.geo` input, use physical names `farfield`, `airfoil-wall`, `front`, and `back`, pass paths through argv, record the Gmsh version and script digest, reject missing/duplicate markers, reject non-positive cells and declared skewness/non-orthogonality limits, and produce solver conversion metadata without changing the shared mesh identity.

**Step 2: Run the tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/gmsh-mesh.test.ts`

Expected: FAIL because the Gmsh mesh pipeline does not exist.

**Step 3: Implement deterministic rendering and conversion**

Define frozen coarse/medium/fine parameters, a farfield domain in chord units, boundary-layer first-cell height and growth ratio, one spanwise cell for 2D OpenFOAM extrusion, and stable numeric formatting. Write owned input files atomically in a case directory, run Gmsh through `runCommandTreeArgv`, parse the bounded `.msh` file once, and return `CfdMeshMetadata` containing topology, dimensions, marker counts, first-cell intent, cell count, quality metrics, generator/version, parameters, and SHA-256.

Generate SU2 format with Gmsh. Generate OpenFOAM format from the same `.msh` through a bounded `gmshToFoam` adapter followed by `checkMesh`. Never claim exact cell-for-cell parity when a converter changes topology; record both source and converted digests.

**Step 4: Run solver-free tests and one controlled Gmsh smoke**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/integrations/cfd/gmsh-mesh.test.ts
timeout 120s env AEROTUI_RUN_GMSH_INTEGRATION=1 \
  bun test --timeout 90000 src/__tests__/integration/gmsh-live.integration.test.ts
```

Expected: unit tests PASS everywhere; the live test PASSes where Gmsh 4.15.2 is installed and otherwise skips with one explicit reason.

**Step 5: Commit**

```bash
git add src/integrations/cfd/mesh src/integrations/cfd/assets/templates/gmsh src/__tests__/integrations/cfd/gmsh-mesh.test.ts src/__tests__/integration/gmsh-live.integration.test.ts src/__tests__/fixtures/cfd/gmsh
git commit -m "feat(cfd): add deterministic Gmsh meshes"
```

### Task 11: Define Machine-Checked Qualification And Support Manifests

**Files:**
- Create: `src/integrations/cfd/qualification/schema.ts`
- Create: `src/integrations/cfd/qualification/evaluate.ts`
- Create: `src/integrations/cfd/qualification/manifest.ts`
- Create: `src/integrations/cfd/qualification/support-manifest.json`
- Create: `scripts/cfd/generate-support-manifest.ts`
- Create: `src/__tests__/integrations/cfd/qualification.test.ts`
- Create: `src/__tests__/fixtures/cfd/qualification/passing.json`
- Create: `src/__tests__/fixtures/cfd/qualification/failing.json`
- Modify: `package.json`

**Step 1: Write failing qualification-gate tests**

Test schema rejection and one failure for every mandatory evidence class: missing reference/license, checksum mismatch, absent coarse/medium/fine family, no asymptotic/GCI trend, residual failure, force-window failure, fewer than three clean steady repeats, repeatability failure, absent Cp/near-wall evidence, missing platform/version, and missing negative-path result. Add preset-specific failures for transition location, compressible Cp/shock location, and unsteady timestep/startup/statistics/frequency evidence.

Assert that `support-manifest.json` cannot name a qualified tuple unless every linked evidence file passes the evaluator.

**Step 2: Run the gate tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/qualification.test.ts`

Expected: FAIL because qualification is currently broad coefficient ranges in `openfoam/cfd-presets.ts` rather than reproducible data.

**Step 3: Implement schemas and fail-closed evaluation**

Use versioned JSON records for reference source and redistribution terms, geometry, mesh family and refinement ratio, operating conditions, physical/numerical model, convergence policy, repeat runs, coefficients, surface evidence, near-wall evidence, perturbation sweeps, platform/backend versions, negative paths, and independent review. The evaluator returns every failed criterion in stable order.

`support-manifest.json` is generated from reviewed checked-in evidence and starts with no qualified backend/preset entries. It may list detected/tested tuples as `diagnostic-only`, plus `scale-resolving-3d` as disabled. Add `support:generate` and `support:check`; generation sorts stable tuple IDs, validates every linked hash, and omits any failed or revoked tuple. Runtime selection reads this manifest through typed validation; malformed, stale, missing, failed, or revoked evidence fails closed to unsupported. Never hand-edit a qualified row.

Keep the current `CFD_PRESETS` verification as a diagnostic utility while CLI/MCP/documentation callers migrate in Tasks 26, 27, and 37. Do not translate broad coefficient bands into qualification.

**Step 4: Run qualification and registry tests**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification.test.ts \
  src/__tests__/integrations/cfd/backend-registry.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts
timeout 120s bun run support:check
```

Expected: PASS; a fake passing fixture can be selected, while the production manifest remains diagnostic-only.

**Step 5: Commit**

```bash
git add package.json scripts/cfd/generate-support-manifest.ts src/integrations/cfd/qualification src/__tests__/integrations/cfd/qualification.test.ts src/__tests__/fixtures/cfd/qualification
git commit -m "feat(cfd): gate support on qualification evidence"
```

### Task 12: Add Licensed Canonical Mesh Families And Reference Metadata

**Files:**
- Create: `scripts/cfd/generate-canonical-meshes.ts`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/README.md`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/reference.json`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/mesh-family.json`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/coarse.msh.gz`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/medium.msh.gz`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/fine.msh.gz`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/SHA256SUMS`
- Create: `src/integrations/cfd/assets/qualification/naca0012-re6m-m015/LICENSE.txt`
- Create: `src/__tests__/integrations/cfd/canonical-fixtures.test.ts`
- Modify: `package.json`

**Step 1: Write the failing fixture-integrity test**

Assert that every declared reference has source URL, retrieval date, citation, operating conditions, uncertainty/acceptance rationale, and redistribution terms; every mesh exists, matches SHA-256, decompresses within a fixed size limit, has the declared physical markers/topology/cell count, and belongs to a geometric refinement family suitable for GCI. Assert deterministic regeneration from the checked-in geometry/template/parameters with Gmsh 4.15.2.

**Step 2: Run the fixture test and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/canonical-fixtures.test.ts`

Expected: FAIL because no canonical fixture family exists.

**Step 3: Generate the canonical family from an approved reference**

Use the NASA Turbulence Modeling Resource NACA 0012 validation definition at Reynolds 6,000,000 and Mach 0.15, or another independently reviewed source with equivalent published data and redistribution permission. Do not copy the temporary SU2 repository mesh. Record the exact source URLs and downloaded hashes before transforming data.

`generate-canonical-meshes.ts` takes no network dependency: it consumes checked-in geometry/reference inputs, renders coarse/medium/fine meshes through the Task 10 pipeline, writes deterministic gzip metadata, and prints hashes. Add `cfd:generate-meshes` to `package.json`. The three meshes preserve topology and use a declared constant refinement ratio. If the source's license does not permit redistribution, check in only source metadata and a reproducible downloader with immutable hash; do not weaken the fixture test or release gate.

**Step 4: Regenerate once and verify byte identity**

Run:

```bash
timeout 600s bun run cfd:generate-meshes --gmsh-version 4.15.2
timeout 30s sha256sum src/integrations/cfd/assets/qualification/naca0012-re6m-m015/{coarse,medium,fine}.msh.gz > /tmp/opencode/aerotui-mesh-hashes-a
timeout 600s bun run cfd:generate-meshes --gmsh-version 4.15.2
timeout 30s sha256sum src/integrations/cfd/assets/qualification/naca0012-re6m-m015/{coarse,medium,fine}.msh.gz > /tmp/opencode/aerotui-mesh-hashes-b
timeout 30s cmp /tmp/opencode/aerotui-mesh-hashes-a /tmp/opencode/aerotui-mesh-hashes-b
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/canonical-fixtures.test.ts \
  src/__tests__/integrations/cfd/qualification.test.ts
```

Expected: generator exits 0, tests PASS, and both generated hash lists are identical. If redistribution is blocked, stop for owner/legal-source selection rather than committing unlicensed bytes.

**Step 5: Commit**

```bash
git add package.json scripts/cfd/generate-canonical-meshes.ts src/integrations/cfd/assets/qualification/naca0012-re6m-m015 src/__tests__/integrations/cfd/canonical-fixtures.test.ts
git commit -m "test(cfd): add canonical qualification meshes"
```

## Phase 4: Add The SU2 Diagnostic Backend

### Task 13: Detect SU2 And Render A Typed Configuration

**Files:**
- Create: `src/integrations/cfd/su2/discovery.ts`
- Create: `src/integrations/cfd/su2/config.ts`
- Create: `src/integrations/cfd/su2/presets.ts`
- Create: `src/__tests__/integrations/cfd/su2-discovery.test.ts`
- Create: `src/__tests__/integrations/cfd/su2-config.test.ts`
- Create: `src/__tests__/fixtures/cfd/su2/low-speed-steady.cfg`

**Step 1: Write failing discovery and golden-config tests**

Inject executable lookup and the argv runner. Cover missing `SU2_CFD`, malformed version output, SU2 8.5.0 discovery, cache invalidation after path/version change, pre-abort, and a version that is installed but not represented by qualification evidence. Assert discovery uses `SU2_CFD --version` with `shell: false`.

For config rendering, compare the complete bytes for a fixed low-speed request against `low-speed-steady.cfg`. Assert stable key order, finite formatting, matching reference area/chord/origin, marker names, restart/output names, convergence controls, and no untyped user dictionary injection.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/su2-discovery.test.ts \
  src/__tests__/integrations/cfd/su2-config.test.ts
```

Expected: FAIL because SU2 discovery and config rendering do not exist.

**Step 3: Implement bounded discovery and typed presets**

Use `Bun.which("SU2_CFD")` behind an injectable lookup, canonicalize the returned path, and probe it through `runCommandTreeArgv` with a 10-second timeout and 64 KiB output cap. Cache by canonical path and parsed semantic version. Detection reports availability; qualification still comes only from the support manifest.

Model SU2 keys as typed preset-owned values, not `Record<string, unknown>`. The initial `low-speed-steady-v1` diagnostic uses `INC_RANS`, Spalart-Allmaras, the shared Gmsh mesh markers, second-order spatial numerics, fixed reference quantities, CSV history/surface output, and explicit iteration/convergence bounds. Render one `KEY= VALUE` line in a frozen order and end with one newline. Reject unsupported request fields before writing a case.

**Step 4: Run SU2 pure tests and typecheck**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/su2-discovery.test.ts \
  src/__tests__/integrations/cfd/su2-config.test.ts
timeout 180s bun run typecheck
```

Expected: PASS without SU2 installed.

**Step 5: Commit**

```bash
git add src/integrations/cfd/su2 src/__tests__/integrations/cfd/su2-discovery.test.ts src/__tests__/integrations/cfd/su2-config.test.ts src/__tests__/fixtures/cfd/su2/low-speed-steady.cfg
git commit -m "feat(su2): add discovery and typed configs"
```

### Task 14: Parse SU2 History Into Structure-Of-Arrays Buffers

**Files:**
- Create: `src/integrations/cfd/su2/history-parser.ts`
- Create: `src/__tests__/integrations/cfd/su2-history-parser.test.ts`
- Create: `src/__tests__/fixtures/cfd/su2/history.csv`
- Create: `scripts/benchmarks/su2-history-parser.ts`
- Modify: `package.json`

**Step 1: Write failing parser tests**

Cover quoted/unquoted headers, CRLF, accepted aliases for iteration, CL, CD, CM, and required residuals, extra columns, a partial final line, missing columns, no rows, NaN, Infinity, exponent syntax, malformed numeric cells, and a configured byte/row limit. Assert final coefficients all come from the same final valid row and the returned arrays have exactly `count` live entries.

```ts
const history = parseSu2History(new TextEncoder().encode(csv));
expect(history.count).toBe(2);
expect(Array.from(history.CL)).toEqual([0.1, 0.2]);
expect(history.final).toEqual({ iteration: 20, CL: 0.2, CD: 0.01, CM: -0.02 });
```

**Step 2: Run the parser tests and verify RED**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/integrations/cfd/su2-history-parser.test.ts`

Expected: FAIL because no SU2 parser exists.

**Step 3: Implement the one-pass parser**

Map the header once. Scan UTF-8 bytes by index and parse only required numeric cells with an ASCII finite-number helper; do not `split()` each row, allocate row maps, or retain row objects. Start each numeric column from a bounded file-size estimate and grow all `Float64Array` columns geometrically together. Return subarrays over the populated range, final values, and stable residual column IDs. A non-finite required cell throws `CfdError` with `malformed-output`.

The benchmark generates one million rows outside the timed region, parses the same bytes at least six interleaved baseline/candidate samples, reports the minimum throughput and median, and verifies the final row. Do not add a performance claim to docs until numbers are recorded.

**Step 4: Run correctness and benchmark gates**

Run:

```bash
timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/su2-history-parser.test.ts
timeout 180s bun run bench:su2-history -- --rows 1000000 --samples 6
```

Expected: tests PASS; benchmark completes with the expected final row and prints rows/s, MiB/s, and peak typed-buffer capacity. Treat an allocation or throughput regression discovered here as a Task 14 defect, not later cleanup.

**Step 5: Commit**

```bash
git add package.json src/integrations/cfd/su2/history-parser.ts src/__tests__/integrations/cfd/su2-history-parser.test.ts src/__tests__/fixtures/cfd/su2/history.csv scripts/benchmarks/su2-history-parser.ts
git commit -m "feat(su2): parse history into typed columns"
```

### Task 15: Share Safe Case Storage And Discover Result Artifacts

**Files:**
- Create: `src/integrations/cfd/case-store.ts`
- Create: `src/integrations/cfd/su2/artifacts.ts`
- Create: `src/__tests__/integrations/cfd/case-store.test.ts`
- Create: `src/__tests__/integrations/cfd/su2-artifacts.test.ts`
- Modify: `src/integrations/openfoam/service.ts:408-599,827-843,944-974`
- Modify: `src/__tests__/integrations/cfd-retention.test.ts`

**Step 1: Write failing ownership and artifact tests**

Prove collision-safe owner-private directories, atomic activity markers, live-PID protection, stale/malformed cleanup, count/age limits, no symlink following, caller-owned directory refusal, and marker cleanup after parsing on success/failure/cancel. For SU2, prove bounded discovery of `history.csv`, surface CSV, restart files, and VTU files; reject paths outside the owned case and ambiguous required files.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/case-store.test.ts \
  src/__tests__/integrations/cfd/su2-artifacts.test.ts \
  src/__tests__/integrations/cfd-retention.test.ts
```

Expected: FAIL because retention is OpenFOAM-specific and SU2 has no artifact contract.

**Step 3: Extract the case store and bounded artifact descriptors**

Move generic marker/retention behavior to `case-store.ts`, parameterized by backend ID and case prefix. Keep the current OpenFOAM tutorial root at `<dataDir>/openfoam/runs` so retained inspectable cases do not move during development. Put new explicit-preset OpenFOAM and SU2 cases under `<dataDir>/cfd/runs/<backend>/`; leave existing cases untouched and keep caller-owned directories outside pruning.

Artifact discovery uses `lstat`, canonical case roots, fixed names/globs, maximum file counts, and lazy descriptors `{ kind, path, bytes, sha256? }`. It never reads volume fields into the normal result or follows a symlink outside the case.

**Step 4: Run ownership, lifecycle, and artifact tests**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/case-store.test.ts \
  src/__tests__/integrations/cfd/su2-artifacts.test.ts \
  src/__tests__/integrations/cfd-retention.test.ts \
  src/__tests__/integrations/cfd-abort.test.ts
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/integrations/cfd/case-store.ts src/integrations/cfd/su2/artifacts.ts src/integrations/openfoam/service.ts src/__tests__/integrations/cfd/case-store.test.ts src/__tests__/integrations/cfd/su2-artifacts.test.ts src/__tests__/integrations/cfd-retention.test.ts
git commit -m "refactor(cfd): share safe case storage"
```

### Task 16: Execute SU2 Through The Neutral Backend Contract

**Files:**
- Create: `src/integrations/cfd/backends/su2.ts`
- Create: `src/integrations/cfd/su2/surface-parser.ts`
- Create: `src/__tests__/integrations/cfd/su2-adapter.test.ts`
- Create: `src/__tests__/integration/su2-live.integration.test.ts`
- Modify: `src/integrations/cfd/registry.ts`
- Modify: `src/integrations/cfd/orchestrator.ts`

**Step 1: Write failing adapter and failure-path tests**

With fake Gmsh and process runners, cover preparation, marker validation, config write, progress parsing, history/surface parsing, result/provenance conversion, field descriptors, normal completion, unconverged completion, nonzero exit with partial output, launch failure, timeout, cancellation, divergence text, malformed history, missing dependency, invalid mesh, and field-conversion loss. Assert cleanup completes before the promise settles and no failure invokes OpenFOAM.

**Step 2: Run the adapter tests and verify RED**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/su2-adapter.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts
```

Expected: FAIL because SU2 is not registered or executable.

**Step 3: Implement diagnostic SU2 preparation and execution**

`prepare` creates one owned case, writes the shared geometry/mesh and typed config, validates marker names, and returns immutable prepared-case metadata. `execute` calls `[SU2_CFD, configFilename]` with `cwd` set to the case, streams typed progress events, parses `history.csv` once, evaluates convergence from preset policy, discovers artifacts, and fills all common provenance. Map every failure through `CfdError`; a process reaching its iteration bound with failed criteria returns status `completed`, convergence `unconverged`, support `diagnostic-only`, and failure detail `unconverged-completion` without pretending the run failed to launch.

Register SU2, but leave it unselectable for normal explicit/auto requests while the production support manifest is diagnostic-only. Tests may inject a passing support manifest.

**Step 4: Run solver-free tests and one controlled SU2 smoke**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/su2-adapter.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts \
  src/__tests__/integrations/cfd/process.test.ts
timeout 1800s env AEROTUI_RUN_SU2_INTEGRATION=1 \
  AEROTUI_HOME=/tmp/opencode/aerotui-su2-live \
  bun test --timeout 1500000 src/__tests__/integration/su2-live.integration.test.ts
```

Expected: pure tests PASS; the live test PASSes with pinned SU2 8.5.0 or skips with a precise missing/version reason. The live coefficient is diagnostic until Phase 5 passes.

**Step 5: Commit**

```bash
git add src/integrations/cfd/backends/su2.ts src/integrations/cfd/su2/surface-parser.ts src/integrations/cfd/registry.ts src/integrations/cfd/orchestrator.ts src/__tests__/integrations/cfd/su2-adapter.test.ts src/__tests__/integration/su2-live.integration.test.ts
git commit -m "feat(su2): add diagnostic CFD backend"
```

## Phase 5: Build And Enforce Scientific Qualification

### Task 17: Add A Reproducible Qualification Runner And Scheduled Workflow

**Files:**
- Create: `src/integrations/cfd/qualification/runner.ts`
- Create: `scripts/cfd/qualify.ts`
- Create: `.github/workflows/cfd-qualification.yml`
- Create: `src/__tests__/integrations/cfd/qualification-runner.test.ts`
- Create: `src/__tests__/integration/cfd-qualification-workflow.test.ts`
- Modify: `package.json`

**Step 1: Write failing runner and workflow contract tests**

Assert a qualification job uses exactly the declared geometry, mesh digest, config digest, backend/version/platform tuple, clean case per repeat, and fixed run order. A partial run cannot update the support manifest. Evidence writes through an atomic staging directory and includes failed criteria. The workflow is manual/scheduled only, pins solver/Gmsh/container inputs immutably, has an outer job timeout, runs backends sequentially, uploads raw and summarized evidence, and has no pull-request trigger or publication permission.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification-runner.test.ts \
  src/__tests__/integration/cfd-qualification-workflow.test.ts
```

Expected: FAIL because there is no qualification runner or workflow.

**Step 3: Implement a deterministic evidence transaction**

Add `bun run cfd:qualify -- --case <id> --backend <id> --output <dir>`. It runs coarse/medium/fine, three clean medium repeats, declared alpha/Re/Mach perturbations, surface/y-plus extraction, and mandatory negative paths. It calculates GCI/repeat statistics, invokes the common evaluator, and writes `evidence.json`, bounded histories, surface data, logs, and `SHA256SUMS` only after all requested runs settle.

Pin real-solver workflow images by digest. If no reviewed immutable image exists for a backend, make that matrix entry fail closed with a setup message rather than use `latest`. On a scheduled regression, generate a candidate manifest that omits the failed tuple, fail the workflow, and upload the evidence plus manifest patch for an owner-reviewed revocation PR. The release workflow must require a fresh passing qualification run, so stale checked-in support cannot enter a later release. The qualification job never silently switches solver and never pushes directly to the default branch.

**Step 4: Run solver-free contracts and a dry run**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification-runner.test.ts \
  src/__tests__/integration/cfd-qualification-workflow.test.ts
timeout 60s bun run cfd:qualify -- --case naca0012-re6m-m015 --backend su2 --dry-run
```

Expected: PASS; dry-run prints the exact ordered commands/digests and starts no solver.

**Step 5: Commit**

```bash
git add package.json src/integrations/cfd/qualification/runner.ts scripts/cfd/qualify.ts .github/workflows/cfd-qualification.yml src/__tests__/integrations/cfd/qualification-runner.test.ts src/__tests__/integration/cfd-qualification-workflow.test.ts
git commit -m "test(cfd): automate qualification evidence"
```

### Task 18: Replace Tutorial Mutation With Owned Low-Speed Cases

**Files:**
- Create: `src/integrations/cfd/openfoam/presets.ts`
- Create: `src/integrations/cfd/openfoam/case.ts`
- Create: `src/integrations/cfd/assets/templates/openfoam/foundation/low-speed-steady-v1/`
- Create: `src/integrations/cfd/assets/templates/openfoam/opencfd/low-speed-steady-v1/`
- Create: `src/__tests__/integrations/cfd/openfoam-owned-case.test.ts`
- Modify: `src/integrations/cfd/backends/openfoam.ts`
- Modify: `src/integrations/cfd/su2/presets.ts`

**Step 1: Write failing owned-case golden tests**

Assert an explicit `low-speed-steady` request never reads `$FOAM_TUTORIALS`, both supported distribution families render complete owned dictionaries, reference directions/signs are identical to SU2, alpha 0 geometry and force setup are symmetric, and all physical/numerical choices are present in provenance. Assert omitted-preset commands still use the tutorial diagnostic route.

**Step 2: Run the tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/openfoam-owned-case.test.ts`

Expected: FAIL because explicit runs still mutate the installed Foundation tutorial.

**Step 3: Add the first owned matched-model preset**

Implement `low-speed-steady-v1` as constant-density incompressible RANS with Spalart-Allmaras, wall-resolved first-cell intent, second-order spatial numerics, and preset-owned residual/rolling-force criteria. Foundation uses its probed modular incompressible solver family; OpenCFD uses its probed equivalent. The SU2 preset uses `INC_RANS`, the same turbulence model, coordinate/reference convention, farfield domain, Gmsh source mesh, and convergence policy.

Templates contain no request string interpolation. Render typed scalar/vector values into owned files, then hash final bytes. A distribution/model probe failure makes that tuple unsupported. Keep the current low-Mach perfect-gas tutorial only under the explicit tutorial diagnostic path.

**Step 4: Run owned-case and adapter tests**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/openfoam-owned-case.test.ts \
  src/__tests__/integrations/cfd/openfoam-adapter.test.ts \
  src/__tests__/integrations/cfd/su2-config.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts
```

Expected: PASS without real solvers.

**Step 5: Commit**

```bash
git add src/integrations/cfd/openfoam src/integrations/cfd/assets/templates/openfoam src/integrations/cfd/backends/openfoam.ts src/integrations/cfd/su2/presets.ts src/__tests__/integrations/cfd/openfoam-owned-case.test.ts
git commit -m "feat(openfoam): own the low-speed case templates"
```

### Task 19: Qualify OpenFOAM Low-Speed Steady Independently

**Files:**
- Create: `src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/low-speed-steady/naca0012-re6m-m015/`
- Create: `docs/validation/cfd/openfoam-foundation-13-low-speed-steady.md`
- Modify: `src/integrations/cfd/qualification/support-manifest.json`
- Modify: `src/__tests__/integrations/cfd/qualification.test.ts`
- Modify if evidence requires a numerical correction: `src/integrations/cfd/openfoam/presets.ts`
- Modify if evidence requires a numerical correction: `src/integrations/cfd/assets/templates/openfoam/foundation/low-speed-steady-v1/`

**Step 1: Write the failing production-evidence expectation**

Add a test that requires the exact Foundation 13/Linux x64 tuple to have a support-manifest row backed by its evidence directory, validates every checksum, runs the evaluator, and accepts `qualified` only when the evidence passes and carries an independent review record.

**Step 2: Run the test and confirm the support gate remains closed**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/qualification.test.ts`

Expected: FAIL because the required evidence and qualified tuple do not exist yet. Do not add the support row to make this pass until Steps 3 and 4 are complete.

**Step 3: Run the bounded OpenFOAM evidence matrix**

On the controlled Foundation 13/Linux x64 runner, run once:

```bash
timeout 21600s env AEROTUI_HOME=/tmp/opencode/aerotui-of-qualification \
  bun run cfd:qualify -- \
  --case naca0012-re6m-m015 \
  --backend openfoam \
  --backend-version 13 \
  --distribution foundation \
  --clean-repeats 3 \
  --output src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/low-speed-steady/naca0012-re6m-m015
```

Expected: all three meshes complete; medium/fine outputs show the declared asymptotic trend; residual and CL/CD/CM rolling windows pass; all three clean medium repeats meet the declared repeatability bound; Cp and y-plus evidence passes; perturbation sweeps are finite and continuous; cancellation, timeout, malformed output, divergence, invalid mesh, missing dependency, and field-conversion tests return the exact stable failures.

If a criterion fails, keep the support row diagnostic-only. Invoke systematic debugging, state one physical or numerical hypothesis, make one bounded preset/template change with a failing regression or evidence comparison, and rerun only the affected matrix once. Do not tune against a coefficient while ignoring residual, surface, or mesh evidence. Task 19 is not complete until the evaluator passes or the owner explicitly narrows the intended support tuple.

**Step 4: Obtain independent evidence review and open the exact tuple**

Have a reviewer check the source reference, equations/models, mesh/GCI calculations, convergence windows, repeatability, Cp/y-plus evidence, and product wording. Record reviewer identity/reference and revision in `evidence.json`. Regenerate the manifest so it adds only `openfoam/foundation/13/linux-x64/low-speed-steady-v1`, then run:

```bash
timeout 120s bun run support:generate
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts \
  src/__tests__/integrations/cfd/openfoam-adapter.test.ts
```

Expected: PASS. Other OpenFOAM families, versions, platforms, and presets remain diagnostic-only or unsupported.

**Step 5: Commit passing evidence and the exact support row**

```bash
git add src/integrations/cfd/qualification/evidence/openfoam src/integrations/cfd/qualification/support-manifest.json src/integrations/cfd/openfoam/presets.ts src/integrations/cfd/assets/templates/openfoam/foundation/low-speed-steady-v1 docs/validation/cfd/openfoam-foundation-13-low-speed-steady.md src/__tests__/integrations/cfd/qualification.test.ts
git commit -m "test(cfd): qualify OpenFOAM low-speed steady"
```

### Task 20: Qualify SU2 Low-Speed Steady Then Compare Backends

**Files:**
- Create: `src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/low-speed-steady/naca0012-re6m-m015/`
- Create: `docs/validation/cfd/su2-8.5.0-low-speed-steady.md`
- Create: `docs/validation/cfd/openfoam-su2-low-speed-comparison.md`
- Create: `docs/validation/cfd/openfoam-su2-low-speed-comparison.json`
- Modify: `src/integrations/cfd/qualification/support-manifest.json`
- Modify if evidence requires a numerical correction: `src/integrations/cfd/su2/presets.ts`
- Modify: `src/__tests__/integrations/cfd/qualification.test.ts`
- Modify: `src/__tests__/integrations/cfd/orchestrator.test.ts`

**Step 1: Prove SU2 cannot be selected before its own evidence passes**

Add an exact SU2 evidence expectation and a comparison test where OpenFOAM is qualified but SU2 is diagnostic-only. The evidence expectation is RED until the SU2 tuple passes; separately, `compareCfd` must reject before starting OpenFOAM and name the SU2 support reason.

**Step 2: Run the focused tests and verify the closed gate**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts
```

Expected: the comparison guard passes, while the new production-evidence expectation fails because the SU2 tuple is not yet qualified. Do not add a premature support row.

**Step 3: Run the bounded SU2 evidence matrix independently**

Use the reviewed immutable SU2 8.5.0 binary/image, not the temporary `/tmp` installation:

```bash
timeout 21600s env AEROTUI_HOME=/tmp/opencode/aerotui-su2-qualification \
  bun run cfd:qualify -- \
  --case naca0012-re6m-m015 \
  --backend su2 \
  --backend-version 8.5.0 \
  --clean-repeats 3 \
  --output src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/low-speed-steady/naca0012-re6m-m015
```

Expected: the same evidence classes as Task 19 pass against the reference. The earlier CL/CD sanity result is not substituted for this run because it used an unmatched supplied mesh and missed its residual target. On failure, leave SU2 diagnostic-only and use the one-hypothesis bounded correction rule from Task 19.

**Step 4: Review, promote the exact tuple, and run sequential comparison**

After independent review, regenerate the manifest so it adds only `su2/8.5.0/linux-x64/low-speed-steady-v1`. Then run:

```bash
timeout 120s bun run support:generate
timeout 7200s env AEROTUI_HOME=/tmp/opencode/aerotui-cfd-comparison \
  bun run cfd:compare -- \
  --case naca0012-re6m-m015 \
  --backends openfoam,su2 \
  --mesh medium \
  --output docs/validation/cfd/openfoam-su2-low-speed-comparison.json
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts
```

Expected: OpenFOAM finishes before SU2 starts; both remain independently passing; the comparison records deltas plus mesh/model differences and makes no new qualification decision.

**Step 5: Commit evidence, review, and comparison**

```bash
git add src/integrations/cfd/qualification/evidence/su2 src/integrations/cfd/qualification/support-manifest.json src/integrations/cfd/su2/presets.ts docs/validation/cfd/su2-8.5.0-low-speed-steady.md docs/validation/cfd/openfoam-su2-low-speed-comparison.md docs/validation/cfd/openfoam-su2-low-speed-comparison.json src/__tests__/integrations/cfd/qualification.test.ts src/__tests__/integrations/cfd/orchestrator.test.ts
git commit -m "test(cfd): qualify SU2 low-speed steady"
```

### Task 21: Implement And Gate Low-Re Transition Presets

**Files:**
- Create: `src/integrations/cfd/assets/templates/openfoam/foundation/low-re-transition-v1/`
- Create: `src/integrations/cfd/assets/templates/openfoam/opencfd/low-re-transition-v1/`
- Modify: `src/integrations/cfd/openfoam/presets.ts`
- Modify: `src/integrations/cfd/su2/presets.ts`
- Create: `src/__tests__/integrations/cfd/transition-preset.test.ts`
- Create: `src/integrations/cfd/assets/qualification/low-re-transition-v1/`
- Create: `src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/low-re-transition/low-re-transition-v1/`
- Create: `src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/low-re-transition/low-re-transition-v1/`
- Create: `docs/validation/cfd/low-re-transition-v1.md`
- Modify only for passing tuples: `src/integrations/cfd/qualification/support-manifest.json`

**Step 1: Write failing transition capability and evidence tests**

Assert transition inputs are finite and preset-bounded, OpenFOAM enables `kOmegaSSTLM` only after an execution probe, SU2 enables only its probed typed transition model, unknown locations remain `NaN`, and no tuple qualifies without measured upper/lower transition location plus inlet turbulence/transition sensitivity.

**Step 2: Run the tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/transition-preset.test.ts`

Expected: FAIL because transition presets and model probes are absent.

**Step 3: Add diagnostic configurations and a reviewed airfoil reference**

Choose an independently reviewed low-Re airfoil dataset that includes geometry, coefficients, transition locations, inlet turbulence conditions, uncertainty, and redistribution permission. Record source and hashes before adding bytes. Render backend-specific transition controls from typed inputs and preserve every model difference in provenance. Keep each tuple diagnostic-only until its own evidence passes.

**Step 4: Run the complete transition gate per candidate tuple**

Run once per backend/version candidate:

```bash
timeout 28800s env AEROTUI_HOME=/tmp/opencode/aerotui-transition-qualification \
  bun run cfd:qualify -- --case low-re-transition-v1 --backend openfoam --backend-version 13 --distribution foundation --clean-repeats 3 --output src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/low-re-transition/low-re-transition-v1
timeout 28800s env AEROTUI_HOME=/tmp/opencode/aerotui-transition-qualification \
  bun run cfd:qualify -- --case low-re-transition-v1 --backend su2 --backend-version 8.5.0 --clean-repeats 3 --output src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/low-re-transition/low-re-transition-v1
```

Expected: mesh/GCI, convergence, repeatability, surface/near-wall, perturbation, negative-path, transition-location, and inlet-sensitivity criteria all pass before promotion. Keep failed evidence and its explanation in the validation report, but promote only exact passing tuples; an unsupported model/version remains visible with its probe failure.

**Step 5: Verify and commit**

Run:

```bash
timeout 120s bun run support:generate
timeout 180s bun test --timeout 60000 src/__tests__/integrations/cfd/transition-preset.test.ts src/__tests__/integrations/cfd/qualification.test.ts
```

Expected: PASS; the generated manifest contains only independently passing tuples and omits failed candidates. Then commit:

```bash
git add src/integrations/cfd/openfoam/presets.ts src/integrations/cfd/su2/presets.ts src/integrations/cfd/assets/templates/openfoam src/integrations/cfd/assets/qualification/low-re-transition-v1 src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/low-re-transition src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/low-re-transition src/integrations/cfd/qualification/support-manifest.json src/__tests__/integrations/cfd/transition-preset.test.ts docs/validation/cfd/low-re-transition-v1.md
git commit -m "feat(cfd): gate low-Re transition presets"
```

### Task 22: Implement And Gate Compressible Steady Presets

**Files:**
- Create: `src/integrations/cfd/assets/templates/openfoam/foundation/compressible-steady-v1/`
- Create: `src/integrations/cfd/assets/templates/openfoam/opencfd/compressible-steady-v1/`
- Modify: `src/integrations/cfd/openfoam/presets.ts`
- Modify: `src/integrations/cfd/su2/presets.ts`
- Create: `src/__tests__/integrations/cfd/compressible-preset.test.ts`
- Create: `src/integrations/cfd/assets/qualification/rae2822-case9/`
- Create: `src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/compressible-steady/rae2822-case9/`
- Create: `src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/compressible-steady/rae2822-case9/`
- Create: `docs/validation/cfd/compressible-steady-v1.md`
- Modify only for passing tuples: `src/integrations/cfd/qualification/support-manifest.json`

**Step 1: Write failing Mach, physics, and shock-evidence tests**

Assert the preset requires finite positive Mach in its qualified envelope, renders compressible equations and consistent thermodynamics/reference quantities, rejects the low-speed zero sentinel, and cannot qualify from coefficients alone. Require Cp distribution and shock-location errors across the declared Mach/alpha neighborhood.

**Step 2: Run the tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/compressible-preset.test.ts`

Expected: FAIL because nonzero-Mach CFD is currently rejected and no compressible preset contract exists.

**Step 3: Add typed backend configurations and the RAE 2822 Case 9 fixture**

Use an independently reviewed RAE 2822 Case 9 geometry/reference source with redistribution terms, exact operating conditions, surface-pressure data, and source hashes. Implement backend-specific steady compressible RANS templates with the same geometry/reference convention and record turbulence/numerical differences. Do not route this through the tutorial request sentinel.

**Step 4: Run and review each candidate's complete qualification matrix**

Run once per candidate:

```bash
timeout 28800s env AEROTUI_HOME=/tmp/opencode/aerotui-compressible-qualification \
  bun run cfd:qualify -- --case rae2822-case9 --backend openfoam --backend-version 13 --distribution foundation --clean-repeats 3 --output src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/compressible-steady/rae2822-case9
timeout 28800s env AEROTUI_HOME=/tmp/opencode/aerotui-compressible-qualification \
  bun run cfd:qualify -- --case rae2822-case9 --backend su2 --backend-version 8.5.0 --clean-repeats 3 --output src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/compressible-steady/rae2822-case9
```

Expected: common gates plus Cp/shock-location and Mach/alpha-neighborhood gates pass. Independently review before promoting an exact tuple. A failed candidate stays diagnostic-only.

**Step 5: Verify and commit**

Run:

```bash
timeout 120s bun run support:generate
timeout 180s bun test --timeout 60000 src/__tests__/integrations/cfd/compressible-preset.test.ts src/__tests__/integrations/cfd/qualification.test.ts
```

Expected: PASS; only reviewed source data and generated exact passing support rows are eligible to commit:

```bash
git add src/integrations/cfd/openfoam/presets.ts src/integrations/cfd/su2/presets.ts src/integrations/cfd/assets/templates/openfoam src/integrations/cfd/assets/qualification/rae2822-case9 src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/compressible-steady src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/compressible-steady src/integrations/cfd/qualification/support-manifest.json src/__tests__/integrations/cfd/compressible-preset.test.ts docs/validation/cfd/compressible-steady-v1.md
git commit -m "feat(cfd): gate compressible steady presets"
```

### Task 23: Implement And Gate Unsteady Separated-Flow Presets

**Files:**
- Create: `src/integrations/cfd/unsteady.ts`
- Create: `src/integrations/cfd/assets/templates/openfoam/foundation/unsteady-separated-v1/`
- Create: `src/integrations/cfd/assets/templates/openfoam/opencfd/unsteady-separated-v1/`
- Modify: `src/integrations/cfd/openfoam/presets.ts`
- Modify: `src/integrations/cfd/su2/presets.ts`
- Create: `src/__tests__/integrations/cfd/unsteady-preset.test.ts`
- Create: `src/integrations/cfd/assets/qualification/unsteady-separated-v1/`
- Create: `src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/unsteady-separated/unsteady-separated-v1/`
- Create: `src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/unsteady-separated/unsteady-separated-v1/`
- Create: `docs/validation/cfd/unsteady-separated-v1.md`
- Modify only for passing tuples: `src/integrations/cfd/qualification/support-manifest.json`

**Step 1: Write failing unsteady statistics tests**

Test startup-window discard, three timestep levels, rolling cycle detection, settled cycle-to-cycle means/amplitudes, frequency/Strouhal extraction, uncertainty on averaged coefficients, insufficient-duration rejection, and disagreement between an iteration bound and requested physical time. Use typed columns and index ranges; do not copy history windows.

**Step 2: Run the tests and verify RED**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/cfd/unsteady-preset.test.ts`

Expected: FAIL because only steady completion/convergence exists.

**Step 3: Add transient contracts and a reviewed separated-airfoil reference**

Choose an airfoil reference with time-resolved or statistically converged separated-flow data, geometry, operating conditions, frequency evidence where available, uncertainty, and redistribution permission. Add typed physical-time/timestep/startup/statistics policies and backend-specific transient solver configs. A completed transient process returns `periodic` only when every cycle/statistics criterion passes.

**Step 4: Run the three-timestep, repeat, and negative-path matrices**

Run once per candidate:

```bash
timeout 43200s env AEROTUI_HOME=/tmp/opencode/aerotui-unsteady-qualification \
  bun run cfd:qualify -- --case unsteady-separated-v1 --backend openfoam --backend-version 13 --distribution foundation --clean-repeats 3 --output src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/unsteady-separated/unsteady-separated-v1
timeout 43200s env AEROTUI_HOME=/tmp/opencode/aerotui-unsteady-qualification \
  bun run cfd:qualify -- --case unsteady-separated-v1 --backend su2 --backend-version 8.5.0 --clean-repeats 3 --output src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/unsteady-separated/unsteady-separated-v1
```

Expected: common gates plus timestep convergence, startup discard, settled statistics, repeat-window consistency, and frequency evidence pass. Promote each exact tuple only after independent review; otherwise retain diagnostic-only support.

**Step 5: Verify and commit**

Run:

```bash
timeout 120s bun run support:generate
timeout 180s bun test --timeout 60000 src/__tests__/integrations/cfd/unsteady-preset.test.ts src/__tests__/integrations/cfd/qualification.test.ts
```

Expected: PASS; only independently reviewed passing tuples appear in the generated manifest. Then commit:

```bash
git add src/integrations/cfd/unsteady.ts src/integrations/cfd/openfoam/presets.ts src/integrations/cfd/su2/presets.ts src/integrations/cfd/assets/templates/openfoam src/integrations/cfd/assets/qualification/unsteady-separated-v1 src/integrations/cfd/qualification/evidence/openfoam/foundation-13/linux-x64/unsteady-separated src/integrations/cfd/qualification/evidence/su2/8.5.0/linux-x64/unsteady-separated src/integrations/cfd/qualification/support-manifest.json src/__tests__/integrations/cfd/unsteady-preset.test.ts docs/validation/cfd/unsteady-separated-v1.md
git commit -m "feat(cfd): gate unsteady separated-flow presets"
```

### Task 24: Keep Scale-Resolving 3D Explicitly Disabled

**Files:**
- Create: `src/integrations/cfd/presets.ts`
- Create: `src/__tests__/integrations/cfd/preset-catalog.test.ts`
- Modify: `src/integrations/cfd/registry.ts`
- Modify: `src/integrations/cfd/qualification/support-manifest.json`

**Step 1: Write the failing disabled-preset contract**

Assert all five stable preset IDs are visible, `scale-resolving-3d` has no runnable backend, its reason says a qualified 3D mesh workflow is absent, and no raw `dns`, `les`, or `des` option can bypass the gate.

**Step 2: Run the test and verify RED**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/integrations/cfd/preset-catalog.test.ts`

Expected: FAIL because there is no shared product preset catalog.

**Step 3: Implement the frozen catalog**

Each entry provides stable ID, display name, dimensionality, steady/unsteady class, intended backends, estimated scale, required request fields, convergence summary, and default unsupported reason. `scale-resolving-3d` remains disabled in both code and the generated support manifest. DNS is absent from the catalog.

**Step 4: Run catalog, support, and orchestration tests**

Run:

```bash
timeout 120s bun run support:generate
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/preset-catalog.test.ts \
  src/__tests__/integrations/cfd/qualification.test.ts \
  src/__tests__/integrations/cfd/orchestrator.test.ts
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/integrations/cfd/presets.ts src/integrations/cfd/registry.ts src/integrations/cfd/qualification/support-manifest.json src/__tests__/integrations/cfd/preset-catalog.test.ts
git commit -m "feat(cfd): publish the gated preset catalog"
```

## Phase 6: Migrate Public CFD Surfaces

### Task 25: Add SU2 To Core Types Without Escalating Auto Analysis

**Local implementation acceptance (2026-09-07):** explicit SU2/shared OpenFOAM
coefficient routing, support-aware cache policy, physical-input validation,
point/sweep cancellation and consumer verdicts are implemented and tested.
Ordinary Auto and the TUI airfoil-preview effect never launch CFD. See the
[execution evidence](../roadmap/RELEASE_EXECUTION.md). This does not qualify a CFD
setup. At that commit, Task 27's generic MCP SU2 schemas/bounded sweep responses and
the dedicated CFD-tab migration remained open. Task 27 now has its own local
acceptance record below.

**Files:**
- Modify: `src/core/types.ts`
- Modify: `src/core/engines.ts`
- Modify: `src/config/loader.ts`
- Modify: `src/analysis/router.ts`
- Modify: `src/__tests__/analysis/engine-selection.test.ts`
- Create: `src/__tests__/analysis/cfd-engine-routing.test.ts`
- Modify: `src/__tests__/core/engines.test.ts`

**Step 1: Write failing type, registry, and routing tests**

Assert `su2` appears exactly once in `EngineType`, `AeroResult.source`, `Polar.source`, engine metadata, config validation, and explicit routing. An explicit `su2` point or polar request maps only to a qualified coefficient-compatible steady preset. An unavailable tuple returns its support reason. `auto` chooses only analytical/NeuralFoil/XFOIL under every condition and never calls either CFD backend.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/core/engines.test.ts \
  src/__tests__/analysis/engine-selection.test.ts \
  src/__tests__/analysis/cfd-engine-routing.test.ts
```

Expected: FAIL because `su2` is absent and routing branches directly on OpenFOAM.

**Step 3: Derive public engine choices from one registry**

Add `su2` additively to core source unions and registry metadata. Make config validation derive allowed explicit engines from `ENGINES`, with `auto` represented separately. Existing `analyze -e openfoam` and `polar -e openfoam` forms have no preset flag, so route them through `runOpenFoamTutorialCfd` and preserve their diagnostic behavior. Map explicit SU2 coefficient requests only to a qualified steady preset for the requested conditions. Project common results into `AeroResult`/`Polar`, set `converged` from the common convergence state, and use `NaN` for unknown transition positions internally. Keep `auto` selection unchanged and fast.

Do not expose rich CFD histories through `AeroResult`; they remain in the common CFD result store.

**Step 4: Run engine and existing analysis tests**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/core/engines.test.ts \
  src/__tests__/analysis/engine-selection.test.ts \
  src/__tests__/analysis/cfd-engine-routing.test.ts \
  src/__tests__/analysis/validation.test.ts
timeout 180s bun run typecheck
```

Expected: PASS; no auto test records a CFD call.

**Step 5: Commit**

```bash
git add src/core/types.ts src/core/engines.ts src/config/loader.ts src/analysis/router.ts src/__tests__/core/engines.test.ts src/__tests__/analysis/engine-selection.test.ts src/__tests__/analysis/cfd-engine-routing.test.ts
git commit -m "feat(cfd): expose qualified SU2 engine routing"
```

### Task 26: Add Backend, Preset, And Comparison CLI Commands

**Files:**
- Create: `src/cli/commands/cfd.ts`
- Create: `src/__tests__/cli/cfd-command.test.ts`
- Modify: `src/cli/index.ts:90-120,318-405,1128-1230`
- Modify: `src/cli/registry.ts:340-358`
- Modify: `src/cli/completions/bash.ts`
- Modify: `src/cli/completions/zsh.ts`
- Modify: `src/cli/completions/fish.ts`
- Modify: `src/cli/completions/powershell.ts`
- Modify: `src/__tests__/integration/cli-build-safety.test.ts`

**Step 1: Write failing command tests**

Extract a command handler with an injected orchestrator and output sink. Cover:

- omitted `--backend` and `--preset` invoke the OpenFOAM tutorial diagnostic path;
- explicit run accepts `auto|openfoam|su2` and stable preset IDs;
- `cfd compare` requests both qualified backends sequentially;
- unsupported choices print the exact reason and exit nonzero before execution;
- terminal output uses `n/a` for unknown transition positions;
- JSON uses stable IDs and `null`, never NaN/Infinity;
- cancellation listeners exist only for the active CFD command and are removed; and
- all four completion formats derive the same backend/preset/engine values.

**Step 2: Run the CLI tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/cli/cfd-command.test.ts \
  src/__tests__/integration/cli-build-safety.test.ts
```

Expected: FAIL because `cfd run` hard-codes OpenFOAM and there is no compare command.

**Step 3: Implement additive CLI forms**

Support exactly:

```text
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend auto --preset low-speed-steady
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend openfoam --preset low-speed-steady
aerotui cfd run "NACA 0012" -a 5 -r 1000000 --backend su2 --preset low-speed-steady
aerotui cfd compare "NACA 0012" -a 5 -r 1000000 --preset low-speed-steady
```

Keep existing `cfd presets`, `cfd verify`, `analyze`, `polar`, `foampolar`, and VSP extraction forms valid. Make `cfd presets` print the shared product catalog and detected support matrix; retain `cfd verify` as a clearly labelled broad-band diagnostic, not a qualification command. Print backend/version, support, process status, convergence state/reasons, CL/CD/CM, transitions, mesh size, runtime, and concise provenance. In JSON call the common JSON projection. Do not inline long histories or volume artifacts.

**Step 4: Run CLI, completion, and routing tests**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/cli/cfd-command.test.ts \
  src/__tests__/analysis/cfd-engine-routing.test.ts \
  src/__tests__/integration/cli-build-safety.test.ts
timeout 180s bun run typecheck
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/cli/commands/cfd.ts src/cli/index.ts src/cli/registry.ts src/cli/completions src/__tests__/cli/cfd-command.test.ts src/__tests__/integration/cli-build-safety.test.ts
git commit -m "feat(cli): add qualified CFD backend controls"
```

### Task 27: Migrate MCP CFD Tools And Add Bounded Result Resources

**Local implementation acceptance — 2026-09-07:** Shared `cfd_run`, product
listing and bounded result resources were implemented earlier. Generic
`analyze_airfoil`, `generate_polar` and `batch_analyze` now derive all six engine
choices from the core registry, including explicit qualification-gated SU2.
CFD requests accept at most 64 total points, validate all batch conditions before
execution, and preserve every completed result ID in replies under 64 KiB.
Long diagnostics remain in the individual result resources. Failed/partial
sweeps cannot yield successful performance maxima. All MCP plus focused routing,
CLI and documentation checks pass: 237 tests / 4,468 assertions / 18 files.
Compiled eager/lazy discovery, negative paths and existing native-result
readback pass. No UI changed or solver was rerun for this protocol-only change.
This completes local Task 27 implementation, not scientific qualification,
dedicated CFD-tab adoption or native release-platform acceptance.

**Files:**
- Create: `src/integrations/cfd/result-store.ts`
- Create: `src/mcp/cfd-resources.ts`
- Create: `src/__tests__/mcp/cfd-backends.test.ts`
- Create: `src/__tests__/mcp/cfd-resources.test.ts`
- Modify: `src/mcp/catalog.ts:216-273,440-462`
- Modify: `src/mcp/server.ts:1820-1920,3128-3262`
- Modify: `docs/api/mcp-server.md`
- Modify: `src/__tests__/mcp/cfd-mach.test.ts`
- Modify: `src/__tests__/mcp/catalog-derivation.test.ts`
- Modify: `src/__tests__/mcp/lazy-router.test.ts`

**Step 1: Write failing schema, handler, and resource tests**

Assert the catalog remains the only parameter source, `cfd_run` gains optional `backend` and `preset`, omitted values preserve tutorial diagnostic behavior, relevant generic engine enums include `su2`, unsupported tuples are MCP errors before execution, and normal responses remain under the declared byte limit. Test result IDs against traversal, unknown IDs, symlinks, oversized files, and cross-case access. Test summary, history, and artifact metadata resources in eager and lazy router modes.

**Step 2: Run MCP tests and verify RED**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/mcp/cfd-backends.test.ts \
  src/__tests__/mcp/cfd-resources.test.ts \
  src/__tests__/mcp/cfd-mach.test.ts \
  src/__tests__/mcp/catalog-derivation.test.ts \
  src/__tests__/mcp/lazy-router.test.ts
```

Expected: FAIL because MCP hard-codes `engine: "openfoam"` and has no CFD result resources.

**Step 3: Register neutral handlers and bounded resources**

Resolve airfoil/component geometry before constructing one request. Call the neutral orchestrator and return final coefficients, L/D, process/convergence/support state, concise provenance, unsupported reason, and opaque result ID. Migrate `cfd_list_presets` to the shared product catalog/support matrix and retain `cfd_verify` only as a labelled broad-band diagnostic. Persist only an owned bounded `result.json` plus artifact descriptors after a run settles.

Register resource templates for `cfd-result://<id>/summary`, `cfd-result://<id>/history`, and `cfd-result://<id>/artifacts`. Validate IDs against a fixed syntax and owned result root. History resources return bounded JSON/CSV typed-column projections; artifact resources return metadata and explicit export paths, not inline volume fields. Ensure lazy routing registers the same handlers/resources or returns a documented unsupported resource capability rather than silently omitting them.

**Step 4: Run all MCP and documentation parity tests**

Run:

```bash
timeout 300s bun test --timeout 60000 src/__tests__/mcp/
timeout 120s bun test --timeout 60000 src/__tests__/docs/current-state-docs.test.ts
```

Expected: PASS; documented tool count and schemas match the generated catalog.

**Step 5: Commit**

```bash
git add src/integrations/cfd/result-store.ts src/mcp/cfd-resources.ts src/mcp/catalog.ts src/mcp/server.ts docs/api/mcp-server.md src/__tests__/mcp/cfd-backends.test.ts src/__tests__/mcp/cfd-resources.test.ts src/__tests__/mcp/cfd-mach.test.ts src/__tests__/mcp/catalog-derivation.test.ts src/__tests__/mcp/lazy-router.test.ts
git commit -m "feat(mcp): expose qualified CFD backends"
```

### Task 28: Move CFD TUI State To Neutral Requests And Support Reports

**2026-09-07 implementation checkpoint:** #403 tracks the migration. The neutral
controls store and actual-request observer pass ownership, cancellation, refresh
and comparison tests. #404 fixes mutable coordinate buffers behind geometry
hashes. The dedicated tab now uses this store for controls, point/polar/comparison,
global cancellation and shutdown, with retained field viewing and Vault saves.
The shared polar path validates the entire
angle list before solving, chooses one backend, persists points sequentially,
and stops on failure or changed setup/support. Manual cancellation preserves
completed points; input edits invalidate them. Focused compiled TUI evidence covers
two real tutorial runs, native cancellation, fields and 80×24/120×40 layouts.
Partial-comparison retention (#405) is now implemented: each backend is persisted
before the next begins, and manual cancellation/later failure retains the first ID.
Tasks 28 and 29 still require broader acceptance; the tutorial remains unconverged
and no runtime is qualified.

**Files:**
- Create: `src/tui/stores/cfdControlsStore.ts`
- Modify: `src/tui/stores/cfdViewerStore.ts`
- Create: `src/__tests__/tui/cfd-controls-store.test.ts`
- Modify: `src/__tests__/tui/cfd-viewer-store.test.ts`
- Modify: `src/tui/tabs/CfdTab.tsx`

**Step 1: Write failing store tests**

Test stable preset/backend cycle order, `auto` availability, exact disabled reasons, version refresh without stale state, one immutable request snapshot per run, run ownership, stale completion suppression, cancellation, comparison ownership, and result reset when geometry changes. `b` must do nothing while editing, a modal is open, or a run owns the tab.

**Step 2: Run store tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/tui/cfd-controls-store.test.ts \
  src/__tests__/tui/cfd-viewer-store.test.ts
```

Expected: FAIL because state is `FoamResult`-specific and has no backend/preset support report.

**Step 3: Implement one neutral store model**

Store fidelity preset, backend preference, capability/support reports, active immutable request, typed progress phase, active result/comparison, abort controller, and unsupported reason. Use Solid signals/stores already used by the project; do not mirror the same state in `CfdTab`. Probe asynchronously and publish only the latest refresh generation.

Retain lazy artifact paths and typed histories without converting them to per-row objects on each render. Derive visible plot rows only for the current viewport.

**Step 4: Run store and stale-state regressions**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/tui/cfd-controls-store.test.ts \
  src/__tests__/tui/cfd-viewer-store.test.ts \
  src/__tests__/tui/analysis-graphics-keys.test.tsx
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/tui/stores/cfdControlsStore.ts src/tui/stores/cfdViewerStore.ts src/tui/tabs/CfdTab.tsx src/__tests__/tui/cfd-controls-store.test.ts src/__tests__/tui/cfd-viewer-store.test.ts
git commit -m "refactor(tui): use neutral CFD run state"
```

### Task 29: Render Backend Controls, Progress, And Sequential Comparison

**2026-09-07 implementation checkpoint:** Backend/fidelity controls, truthful
result histories/verdicts, sequential comparison rows, retained OpenFOAM fields,
SU2 ParaView artifact selection and updated help are implemented locally (#403).
Visual inspection found and fixed overlapping compact action hints (#406).
`cfd-backends-verify.sh` accepts a compiled executable and exercises unsupported
requests, help, Ctrl-C shutdown and terminal restoration in an isolated PTY.
It does not launch native solvers or substitute for focused screenshots of UI
changes. #405 now preserves a first result if the second backend fails or is
cancelled, with inspected failure/cancellation layouts and stale-state tests.

**Files:**
- Create: `src/tui/components/cfd/CfdControls.tsx`
- Create: `src/tui/components/cfd/CfdComparison.tsx`
- Create: `src/tui/components/cfd/CfdResultSummary.tsx`
- Modify: `src/tui/tabs/CfdTab.tsx`
- Modify: `src/tui/components/HelpOverlay.tsx`
- Modify: `src/tui/components/StatusBar.tsx`
- Modify: `src/tui/analysis-graphics-keys.ts`
- Create: `src/__tests__/tui/cfd-tab-backends.test.tsx`
- Create: `src/__tests__/tui/cfd-comparison.test.tsx`
- Modify: `src/__tests__/tui/help-overlay.test.ts`
- Create: `scripts/e2e/cfd-backends-verify.sh`

**Step 1: Write failing interaction and constrained-layout tests**

Mount the tab at 80x24 and 120x40. Assert it always shows fidelity, backend, detected versions, availability/support badges, estimated scale, convergence policy, and unsupported reason. Test `b` cycle guards, `Shift+B` validation and sequential execution, Escape cancellation, phase progress, completed-but-unconverged styling, `n/a` transition text, model/mesh difference rows, help text, and context hints.

**Step 2: Run TUI tests and verify RED**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/tui/cfd-tab-backends.test.tsx \
  src/__tests__/tui/cfd-comparison.test.tsx \
  src/__tests__/tui/help-overlay.test.ts
```

Expected: FAIL because the tab is OpenFOAM-specific and no comparison view exists.

**Step 3: Implement the established TUI visual language**

Use existing boxes, typography, colors, focus rules, and responsive layout helpers. Keep controls visible even when unsupported; disable run and show the exact reason. Use `b` for backend cycling and `Shift+B` for both only in the CFD tab, respecting form/modal/running ownership. Render phases `preparing geometry`, `meshing`, `launching`, `iterating`, `postprocessing`, and `validating`. Never color an unconverged completion as success.

The comparison component presents one compact row per backend plus deltas, reference errors, runtime, mesh size, support/convergence, and model/mesh differences. Do not duplicate full histories in component state.

**Step 4: Run unit and PTY interaction gates**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/tui/cfd-tab-backends.test.tsx \
  src/__tests__/tui/cfd-comparison.test.tsx \
  src/__tests__/tui/cfd-controls-store.test.ts \
  src/__tests__/tui/help-overlay.test.ts
timeout 180s bash scripts/e2e/cfd-backends-verify.sh /absolute/path/to/compiled-aerotui
```

Expected: PASS; terminal state is restored after normal quit, unsupported run, failure, and interruption.

**Step 5: Commit**

```bash
git add src/tui/components/cfd src/tui/tabs/CfdTab.tsx src/tui/components/HelpOverlay.tsx src/tui/components/StatusBar.tsx src/tui/analysis-graphics-keys.ts src/__tests__/tui/cfd-tab-backends.test.tsx src/__tests__/tui/cfd-comparison.test.tsx src/__tests__/tui/help-overlay.test.ts scripts/e2e/cfd-backends-verify.sh
git commit -m "feat(tui): add CFD backend comparison controls"
```

### Task 30: Report Optional Solver Capabilities Through Doctor

**Files:**
- Modify: `src/integrations/deps/checker.ts`
- Modify: `src/cli/doctor.ts`
- Modify: `src/core/paths.ts`
- Modify: `src/mcp/server.ts`
- Create: `src/__tests__/integrations/cfd/doctor-capabilities.test.ts`
- Modify: `src/__tests__/integration/deps-openvsp-consistency.integration.test.ts`

**Step 1: Write failing doctor tests**

Inject OpenFOAM, SU2, and Gmsh probes. Assert each optional dependency reports detected path/version, capability, qualified presets, diagnostic/disabled presets, and exact reason without making the whole doctor command fail. Assert the MCP environment-doctor route imports only real exports and no synchronous probe blocks TUI rendering.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/doctor-capabilities.test.ts \
  src/__tests__/integration/deps-openvsp-consistency.integration.test.ts
```

Expected: FAIL because dependency reporting lacks SU2/Gmsh qualification detail and MCP imports missing `resolveCommandPath`.

**Step 3: Add optional capability reporting and fix the path contract**

Export or replace `resolveCommandPath` through one canonical argv-safe helper in `core/paths.ts`; remove the stale import mismatch. Add asynchronous CFD capability collection used by CLI/MCP and cache it by executable/version. Keep OpenFOAM, SU2, and Gmsh optional: missing tools produce actionable install text and unavailable features, not application failure.

**Step 4: Run doctor, MCP, and type gates**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/doctor-capabilities.test.ts \
  src/__tests__/integration/deps-openvsp-consistency.integration.test.ts \
  src/__tests__/mcp/cfd-backends.test.ts
timeout 60s env AEROTUI_HOME=/tmp/opencode/aerotui-doctor bun src/cli/index.ts doctor --json
timeout 180s bun run typecheck
```

Expected: PASS; JSON is finite and missing optional tools are represented explicitly.

**Step 5: Commit**

```bash
git add src/integrations/deps/checker.ts src/cli/doctor.ts src/core/paths.ts src/mcp/server.ts src/__tests__/integrations/cfd/doctor-capabilities.test.ts src/__tests__/integration/deps-openvsp-consistency.integration.test.ts
git commit -m "feat(doctor): report CFD backend capabilities"
```

## Phase 7: Build One Native TUI, CLI, And MCP Executable

### Task 31: Generate And Materialize Owned Runtime Assets

**Files:**
- Create: `src/core/runtime-assets.ts`
- Create: `scripts/generate-runtime-assets.ts`
- Create: `src/generated/runtime-assets.ts`
- Create: `src/__tests__/core/runtime-assets.test.ts`
- Create: `src/__tests__/integration/runtime-asset-catalog.test.ts`
- Modify: `src/data/sqlite/schema.ts`
- Modify: `src/learn/image-asset.ts`
- Modify: `src/analysis/neuralfoil/python-bridge.ts`
- Modify: `src/integrations/openvsp/installer.ts`
- Modify: `src/integrations/cfd/mesh/gmsh.ts`
- Modify: `src/integrations/cfd/openfoam/case.ts`
- Modify: `src/integrations/cfd/su2/config.ts`
- Modify: `.gitignore`
- Modify: `package.json`

**Step 1: Write failing catalog and materialization tests**

Require a sorted generated catalog for UIUC data, Learn images, NeuralFoil Python helpers, OpenVSP installer helpers, CFD templates, support manifests, and canonical meshes. Test owner-private mode, digest verification, atomic rename, concurrent first use, corrupt-existing-file replacement, explicit executable bits, parent/absolute path rejection, symlink refusal, version separation, and unchanged `process.cwd()`.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/core/runtime-assets.test.ts \
  src/__tests__/integration/runtime-asset-catalog.test.ts
```

Expected: FAIL because current consumers resolve source paths through CWD or `import.meta.dir`.

**Step 3: Generate embedded descriptors and secure materialization**

`generate-runtime-assets.ts` walks only declared repository-owned roots, sorts normalized relative paths, rejects symlinks and duplicates, computes SHA-256/mode/group, and emits static `with { type: "file" }` imports plus frozen descriptors in `src/generated/runtime-assets.ts`. Add `assets:generate` and an `assets:check` mode that exits nonzero on generated drift.

At runtime, Bun-readable resources may use their embedded file handles. External-program resources materialize lazily under `~/.aerotui/runtime/<version>/` through a same-filesystem private staging directory, digest verification, fsync where supported, and atomic rename. Never follow a user-created symlink and never mark data/mesh/image files executable. Resolve caller file arguments before asset preparation and never call `chdir`.

Refactor every listed consumer to request a catalog asset/group instead of deriving a source-tree path. Prewarm assets asynchronously before the TUI mounts so synchronous filesystem work does not occur in event handlers.

**Step 4: Regenerate and run asset/path tests**

Run:

```bash
timeout 180s bun run assets:generate
timeout 180s bun run assets:check
timeout 240s bun test --timeout 60000 \
  src/__tests__/core/runtime-assets.test.ts \
  src/__tests__/integration/runtime-asset-catalog.test.ts \
  src/__tests__/learn/ \
  src/__tests__/data/
```

Expected: PASS; a second generation produces no diff.

**Step 5: Commit**

```bash
git add package.json .gitignore scripts/generate-runtime-assets.ts src/generated/runtime-assets.ts src/core/runtime-assets.ts src/data/sqlite/schema.ts src/learn/image-asset.ts src/analysis/neuralfoil/python-bridge.ts src/integrations/openvsp/installer.ts src/integrations/cfd/mesh/gmsh.ts src/integrations/cfd/openfoam/case.ts src/integrations/cfd/su2/config.ts src/__tests__/core/runtime-assets.test.ts src/__tests__/integration/runtime-asset-catalog.test.ts
git commit -m "feat(runtime): embed and materialize owned assets"
```

### Task 32: Build One Executable That Launches The TUI By Default

**Files:**
- Create: `scripts/build.ts`
- Modify: `src/cli/index.ts:1-30,3050-end`
- Modify: `src/index.tsx`
- Modify: `package.json`
- Modify: `bunfig.toml`
- Delete: `scripts/build-binary.sh`
- Modify: `src/__tests__/integration/cli-build-safety.test.ts`
- Create: `src/__tests__/integration/native-entrypoint.test.ts`
- Modify: `.github/workflows/ci.yml`

**Step 1: Write failing source and compiled entrypoint contracts**

Assert command dispatch does not import/mount OpenTUI, no-command dispatch calls an injected `startTui`, shutdown returns through the existing renderer path without component-level `process.exit`, and build source contains `createSolidTransformPlugin`, target-specific `compile`, `outfile`, and `autoloadBunfig: false`. Replace the old test that requires a headless-only compiled binary.

**Step 2: Run entrypoint contracts and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integration/native-entrypoint.test.ts \
  src/__tests__/integration/cli-build-safety.test.ts
```

Expected: FAIL because no-command compiled mode currently refuses TUI startup and build scripts target a CLI-only artifact.

**Step 3: Implement typed Bun builds and lazy TUI startup**

Export `startTui(): Promise<void>` from `src/index.tsx`. In `src/cli/index.ts`, dispatch commands first; with no command, prepare runtime assets, dynamically import `startTui`, and await it. Preserve all CLI and MCP commands and the caller's CWD.

Build with:

```ts
const result = await Bun.build({
	entrypoints: ["src/cli/index.ts"],
	plugins: [createSolidTransformPlugin()],
	minify: true,
	compile: {
		target,
		outfile,
		autoloadBunfig: false,
	},
});
if (!result.success) throw new AggregateError(result.logs, "native build failed");
```

Accept only the five declared targets, choose `.exe` only for Windows, generate assets before build, and fail if the target OpenTUI native addon is absent. Make `bun run build` call `scripts/build.ts` for the host target and remove shell-only build logic. CI builds to `/tmp/opencode` or an ignored `dist/` directory.

**Step 4: Build the host executable and check command modes**

Run:

```bash
timeout 300s bun run build -- --target bun-linux-x64 --outfile /tmp/opencode/aerotui-native
timeout 30s /tmp/opencode/aerotui-native --version
timeout 30s /tmp/opencode/aerotui-native --help
timeout 60s env AEROTUI_HOME=/tmp/opencode/aerotui-native-doctor /tmp/opencode/aerotui-native doctor --json
timeout 180s bun test --timeout 60000 \
  src/__tests__/integration/native-entrypoint.test.ts \
  src/__tests__/integration/cli-build-safety.test.ts
```

Expected: build and tests PASS; command invocations return normally and do not initialize a renderer.

**Step 5: Commit**

```bash
git add scripts/build.ts src/cli/index.ts src/index.tsx package.json bunfig.toml src/__tests__/integration/cli-build-safety.test.ts src/__tests__/integration/native-entrypoint.test.ts .github/workflows/ci.yml
git rm scripts/build-binary.sh
git commit -m "build: unify TUI CLI and MCP executable"
```

### Task 33: Prove Native TUI Startup On All Five Targets

**Files:**
- Create: `scripts/e2e/native-smoke.ts`
- Create: `src/__tests__/integration/native-targets.test.ts`
- Modify: `scripts/ci/fetch-native-opentui.ts`
- Modify: `.github/workflows/release.yml`
- Modify: `.github/workflows/nightly-integration.yml`
- Modify: `src/__tests__/integration/release-contract.test.ts`

**Step 1: Write failing target and workflow tests**

Assert exact targets Linux x64/arm64, macOS x64/arm64, and Windows x64; target-native OpenTUI package/integrity selection; one artifact name per target; no host-addon leakage; and a native-runner smoke matrix that checks `--version`, CLI dispatch, no-command PTY startup, one tab render, quit, failure cleanup, and terminal restoration. Cross-compilation alone does not satisfy the PTY gate.

**Step 2: Run the contracts and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/integration/native-targets.test.ts \
  src/__tests__/integration/release-contract.test.ts
```

Expected: FAIL because the workflow and fetcher still reflect the old headless artifact contract.

**Step 3: Implement target-native addon and smoke matrices**

Make the fetcher verify npm SRI, archive paths, package/version/target identity, and cleanup for the requested OpenTUI addon. Build each target from the same source commit and generated asset catalog. `native-smoke.ts` launches through a PTY on POSIX and ConPTY-compatible harness on Windows, waits for a stable AeroTUI title/tab token, sends quit, and fails on timeout or un-restored terminal state.

Keep pull-request CI to the host build plus static target contracts. Run all five native PTY jobs manually, on tags, or nightly on matching runners. Each job has a bounded timeout and uploads logs only on failure.

**Step 4: Run host smoke and solver-free workflow tests**

Run:

```bash
timeout 300s bun run build -- --target bun-linux-x64 --outfile /tmp/opencode/aerotui-native-smoke
timeout 120s env AEROTUI_HOME=/tmp/opencode/aerotui-native-smoke-home \
  bun scripts/e2e/native-smoke.ts /tmp/opencode/aerotui-native-smoke
timeout 180s bun test --timeout 60000 \
  src/__tests__/integration/native-targets.test.ts \
  src/__tests__/integration/release-contract.test.ts \
  src/__tests__/integration/workflow-security.test.ts
```

Expected: PASS on Linux x64; workflow contracts require native evidence for every other target before stable release.

**Step 5: Commit**

```bash
git add scripts/e2e/native-smoke.ts scripts/ci/fetch-native-opentui.ts .github/workflows/release.yml .github/workflows/nightly-integration.yml src/__tests__/integration/native-targets.test.ts src/__tests__/integration/release-contract.test.ts
git commit -m "test(release): require native TUI smoke coverage"
```

## Phase 8: Produce Immutable Release Inputs Without Publishing

### Task 34: Build Deterministic Archives, Manifest, Checksums, And SBOMs

**Files:**
- Create: `scripts/release/build-artifacts.ts`
- Create: `scripts/release/manifest.ts`
- Create: `scripts/release/verify-artifacts.ts`
- Create: `scripts/release/generate-sbom.ts`
- Create: `src/__tests__/release/manifest.test.ts`
- Create: `src/__tests__/release/reproducibility.test.ts`
- Create: `src/__tests__/fixtures/release/release-manifest.json`
- Modify: `src/__tests__/integration/release-contract.test.ts`
- Modify: `package.json`

**Step 1: Write failing release-manifest and reproducibility tests**

Require one manifest row per target with version, source commit, platform/architecture, immutable versioned URL, archive name, byte size, SHA-256, signature/notarization state, SPDX SBOM URL/digest, and verified executable `--version` output. Reject duplicate targets, mutable/latest URLs, non-finite sizes, missing files, hash mismatch, target mismatch, and unsigned-required channels. Build the same fixture twice with different temp paths and assert byte identity.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/release/manifest.test.ts \
  src/__tests__/release/reproducibility.test.ts \
  src/__tests__/integration/release-contract.test.ts
```

Expected: FAIL because the canonical release manifest and deterministic artifact builder do not exist.

**Step 3: Implement immutable artifact assembly**

Create deterministic `.tar.gz` archives for Linux/macOS and `.zip` for Windows using sorted paths, fixed metadata/timestamps from `SOURCE_DATE_EPOCH`, and no owner-specific paths. Generate SHA-256 files and SPDX JSON SBOMs using a pinned Syft binary/container digest whose version and digest appear in build provenance. Generate `release-manifest.json` only after independently hashing outputs and executing each native artifact's `--version` on a matching runner.

Add optional detached signature metadata, but treat missing required signatures/notarization as a blocking manifest state rather than writing `signed: true`. `release:build` writes only to a supplied local directory; it never uploads.

**Step 4: Build local host artifacts twice and verify**

Run:

```bash
timeout 600s bun run release:build -- --targets bun-linux-x64 --output /tmp/opencode/aerotui-release-a --source-date-epoch 1788307200
timeout 600s bun run release:build -- --targets bun-linux-x64 --output /tmp/opencode/aerotui-release-b --source-date-epoch 1788307200
timeout 120s bun run release:verify -- --manifest /tmp/opencode/aerotui-release-a/release-manifest.json
timeout 180s bun test --timeout 60000 \
  src/__tests__/release/manifest.test.ts \
  src/__tests__/release/reproducibility.test.ts
```

Expected: PASS; matching host archives and SBOMs have identical hashes.

**Step 5: Commit**

```bash
git add package.json scripts/release src/__tests__/release src/__tests__/fixtures/release/release-manifest.json src/__tests__/integration/release-contract.test.ts
git commit -m "build(release): generate immutable artifact metadata"
```

### Task 35: Render Verified Installers And Package Definitions

**Files:**
- Modify: `scripts/install.sh`
- Create: `scripts/install.ps1`
- Create: `scripts/release/render-packages.ts`
- Create: `packaging/nfpm.yaml.tmpl`
- Create: `packaging/homebrew/aerotui.rb.tmpl`
- Create: `packaging/winget/AeroTUI.AeroTUI.yaml.tmpl`
- Create: `packaging/winget/AeroTUI.AeroTUI.installer.yaml.tmpl`
- Create: `packaging/winget/AeroTUI.AeroTUI.locale.en-US.yaml.tmpl`
- Create: `packaging/scoop/aerotui.json.tmpl`
- Create: `packaging/aur/PKGBUILD.tmpl`
- Create: `src/__tests__/integration/package-definitions.test.ts`
- Modify: `src/__tests__/integration/install-script-safety.test.ts`
- Modify: `package.json`

**Step 1: Write failing installer and package parity tests**

Test OS/architecture selection, exact versioned manifest entry, HTTPS-only immutable URL, checksum-before-extract/install, archive traversal rejection, private temp cleanup, atomic replacement, no sudo by default, and unchanged user shell files. Require Homebrew, WinGet, Scoop, AUR `aerotui-bin`, DEB, and RPM definitions to use the same version, artifact URL, and SHA-256 from one fixture manifest. Reject `latest`, branch URLs, source rebuilds in binary packages, and bundled solver dependencies.

**Step 2: Run the tests and verify RED**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integration/install-script-safety.test.ts \
  src/__tests__/integration/package-definitions.test.ts
```

Expected: FAIL because the current installer is Bun/source-oriented and package definitions do not exist.

**Step 3: Implement manifest-driven channel inputs**

Both installers fetch an explicitly versioned manifest or accept a local one for tests, select one exact target, download to a private temporary directory, verify SHA-256, preflight archive members, install one executable, and print optional solver guidance without installing solvers. PowerShell uses native cryptographic APIs and literal argv, not `Invoke-Expression`.

`render-packages.ts` consumes only a validated manifest and renders every package template plus pinned-nfpm DEB/RPM inputs. Package feeds own upgrades; AeroTUI may report updates but never self-replaces silently. Generated package definitions are release outputs, not hand-maintained copies.

**Step 4: Render against a local fixture and run safety tools**

Run:

```bash
timeout 180s bun run packages:render -- --manifest src/__tests__/fixtures/release/release-manifest.json --output /tmp/opencode/aerotui-packages
timeout 180s bun test --timeout 60000 \
  src/__tests__/integration/install-script-safety.test.ts \
  src/__tests__/integration/package-definitions.test.ts
timeout 60s shellcheck -S error scripts/install.sh
```

Expected: PASS; every rendered channel pins the fixture's exact immutable bytes.

**Step 5: Commit**

```bash
git add package.json scripts/install.sh scripts/install.ps1 scripts/release/render-packages.ts packaging src/__tests__/integration/install-script-safety.test.ts src/__tests__/integration/package-definitions.test.ts src/__tests__/fixtures/release
git commit -m "build(release): render verified package channels"
```

### Task 36: Gate Signing, Notarization, Attestation, And Publication Workflows

**Files:**
- Modify: `.github/workflows/release.yml`
- Modify: `.github/workflows/release-full.yml`
- Create: `src/__tests__/integration/release-publication-gates.test.ts`
- Modify: `src/__tests__/integration/workflow-security.test.ts`
- Modify: `src/__tests__/integration/release-contract.test.ts`
- Create: `docs/releasing.md`

**Step 1: Write failing workflow-gate tests**

Require pinned action/tool digests, least privilege, checkout credential isolation, environment-scoped secrets, macOS Developer ID signing/notarization, Windows Authenticode when configured, detached signatures/attestations, SPDX attachment, manifest verification before upload, and package publication only when fresh qualification, repository/public immutable URLs, native target smoke, signing, and publisher credentials all pass. A newer failed scheduled qualification run must block release and produce a candidate manifest without the regressed tuple. Assert no workflow changes repository visibility and no pull request can reach secrets or publishing.

**Step 2: Run workflow tests and verify RED**

Run:

```bash
timeout 180s bun test --timeout 60000 \
  src/__tests__/integration/release-publication-gates.test.ts \
  src/__tests__/integration/workflow-security.test.ts \
  src/__tests__/integration/release-contract.test.ts
```

Expected: FAIL because current workflows do not implement every native/signing/package gate.

**Step 3: Implement build, verify, and separately authorized publish jobs**

Build once per target, smoke on matching native runners, sign/notarize where required, generate SBOM/provenance, assemble the canonical manifest, verify every digest/signature, and only then upload immutable GitHub release assets. Package-feed jobs consume those uploaded bytes; they never rebuild.

Keep publishing behind an explicit workflow input plus protected environment approval. Fail stable publication when required credentials are absent. While the repository is private or immutable public URLs do not exist, the workflow may build and verify local artifacts but the publish jobs must remain skipped/blocked. Do not run this workflow during implementation.

Document required environments, credentials, issuer identities, tool pins, rollback/yank procedure, and the separate owner authorization needed for visibility and publication.

**Step 4: Run static workflow and local artifact gates only**

Run:

```bash
timeout 240s bun test --timeout 60000 \
  src/__tests__/integration/release-publication-gates.test.ts \
  src/__tests__/integration/workflow-security.test.ts \
  src/__tests__/integration/release-contract.test.ts \
  src/__tests__/integration/package-definitions.test.ts
timeout 120s bun run release:verify -- --manifest /tmp/opencode/aerotui-release-a/release-manifest.json
```

Expected: PASS. Do not dispatch, upload, sign with production identities, or publish packages.

**Step 5: Commit**

```bash
git add .github/workflows/release.yml .github/workflows/release-full.yml src/__tests__/integration/release-publication-gates.test.ts src/__tests__/integration/workflow-security.test.ts src/__tests__/integration/release-contract.test.ts docs/releasing.md
git commit -m "ci(release): gate signed package publication"
```

## Phase 9: Documentation And Final Gates

### Task 37: Update Maintained Documentation And Generated Learn Content

**Files:**
- Modify: `README.md`
- Modify: `docs/architecture/ARCHITECTURE.md`
- Modify: `docs/architecture/tui-design.md`
- Create: `docs/architecture/cfd-qualification.md`
- Create: `docs/api/cfd-api.md`
- Modify: `docs/api/mcp-server.md`
- Modify: `docs/roadmap/ROADMAP.md`
- Modify: `src/learn/content/cfd-manual.ts`
- Modify: `src/learn/content/setup.ts`
- Create: `src/learn/content/validation.ts`
- Modify: `src/learn/content/index.ts`
- Modify: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: `src/__tests__/learn/learn-docs.test.ts`
- Generated: `docs/learn/`

**Step 1: Write failing current-state and generated-doc tests**

Require the method taxonomy, separate completion/convergence/qualification language, OpenFOAM/SU2 capability matrix generated from the support manifest, optional solver installation, disabled reasons, convergence inspection examples, native no-command TUI startup, preserved CLI/MCP commands, supported platforms, immutable installer verification, and no claim that diagnostic/unavailable presets are supported. Reject stale phrases such as compiled headless-only CLI, OpenFOAM-only CFD, or completed equals converged.

**Step 2: Run documentation tests and verify RED**

Run:

```bash
timeout 120s bun test --timeout 60000 \
  src/__tests__/docs/current-state-docs.test.ts \
  src/__tests__/learn/learn-docs.test.ts
```

Expected: FAIL on current OpenFOAM-only and source-TUI wording.

**Step 3: Update source documentation and regenerate Learn output**

Use this taxonomy consistently:

- section analysis: analytical, NeuralFoil, and XFOIL;
- two-dimensional CFD: only support-manifest-qualified OpenFOAM/SU2 tuples;
- three-dimensional aerodynamics: OpenVSP/VSPAERO;
- structures: OpenVSP FEA preparation and CalculiX; and
- validation: reference cases, convergence studies, and solver comparison.

Examples show support inspection, convergence reasons, and provenance before coefficients. Generate capability tables from the support manifest so docs cannot label a missing tuple supported. Edit `src/learn/content/`, then run the existing Learn generator; never hand-edit generated pages.

**Step 4: Generate and verify docs**

Run:

```bash
timeout 180s bun run docs:learn
timeout 180s bun test --timeout 60000 \
  src/__tests__/docs/current-state-docs.test.ts \
  src/__tests__/learn/learn-docs.test.ts \
  src/__tests__/mcp/catalog-derivation.test.ts
```

Expected: PASS; the existing in-memory drift test matches the generated pages exactly.

**Step 5: Commit**

```bash
git add README.md docs/architecture docs/api docs/roadmap/ROADMAP.md src/learn/content docs/learn src/__tests__/docs/current-state-docs.test.ts src/__tests__/learn/learn-docs.test.ts
git commit -m "docs: explain qualified CFD and native releases"
```

### Task 38: Run Final Solver-Free, Native, And Evidence Gates

**Files:**
- Verify: every file changed by Tasks 1-37
- Modify only for discovered defects: the smallest owning source/test/document file

**Step 1: Inspect generated and qualification integrity**

Run:

```bash
timeout 180s bun run assets:check
timeout 120s bun run support:check
timeout 180s bun test --timeout 60000 src/__tests__/learn/learn-docs.test.ts
timeout 180s bun test --timeout 60000 \
  src/__tests__/integrations/cfd/qualification.test.ts \
  src/__tests__/integrations/cfd/canonical-fixtures.test.ts \
  src/__tests__/integration/release-contract.test.ts \
  src/__tests__/integration/package-definitions.test.ts
```

Expected: PASS; every qualified support row resolves to passing, checksummed, independently reviewed evidence.

**Step 2: Run focused subsystem suites**

Run:

```bash
timeout 360s bun test --timeout 60000 src/__tests__/integrations/cfd/ src/__tests__/integrations/cfd-*.test.ts src/__tests__/integrations/openfoam-projection.test.ts
timeout 360s bun test --timeout 60000 src/__tests__/analysis/ src/__tests__/core/ src/__tests__/cli/ src/__tests__/mcp/
timeout 360s bun test --timeout 60000 src/__tests__/tui/cfd-*.test.ts src/__tests__/tui/cfd-*.test.tsx src/__tests__/tui/help-overlay.test.ts
timeout 360s bun test --timeout 60000 src/__tests__/integration/
```

Expected: zero failures; real-solver tests skip unless their explicit environment flags are set.

**Step 3: Run static, benchmark, and full-suite gates once**

Run:

```bash
timeout 240s bun run typecheck
timeout 240s bun run lint
timeout 180s bun run bench:su2-history -- --rows 1000000 --samples 6
timeout 1200s bun test --isolate --timeout 60000 --only-failures
```

Expected: zero type/lint/test failures; parser benchmark verifies the expected final row and reports no regression from the Task 14 baseline. If the full suite hits the known signal-forwarding timeout shape, use systematic debugging and fix the owning test/process lifecycle; do not raise the timeout repeatedly or leave child processes running.

**Step 4: Build and smoke the host native artifact**

Run:

```bash
timeout 300s bun run build -- --target bun-linux-x64 --outfile /tmp/opencode/aerotui-final
timeout 30s /tmp/opencode/aerotui-final --version
timeout 60s env AEROTUI_HOME=/tmp/opencode/aerotui-final-doctor /tmp/opencode/aerotui-final doctor --json
timeout 120s env AEROTUI_HOME=/tmp/opencode/aerotui-final-home bun scripts/e2e/native-smoke.ts /tmp/opencode/aerotui-final
timeout 600s bun run release:build -- --targets bun-linux-x64 --output /tmp/opencode/aerotui-final-release --source-date-epoch 1788307200
timeout 120s bun run release:verify -- --manifest /tmp/opencode/aerotui-final-release/release-manifest.json
```

Expected: PASS. Evidence from matching native runners is still required for the other four targets before a stable release; local cross-compilation is not substituted for it.

**Step 5: Request final reviews**

Request separate reviews for:

- CFD contracts, lifecycle, parser, and no-fallback behavior;
- scientific references, mesh/GCI, convergence, repeatability, and support wording;
- OpenTUI controls, focus ownership, constrained layout, and terminal restoration; and
- native assets, installer/package integrity, workflow permissions, signing, and publication gates.

Resolve every confirmed issue test-first, then rerun the owning focused command once.

**Step 6: Inspect the complete branch without publishing**

Run:

```bash
git status --short --branch
git diff --check
git diff --stat 0db5af51a2623a8ab9a4200026a5452bbdb2e377..HEAD
git log --oneline --decorate -30
```

Expected: only intended changes, no whitespace errors, small task commits, no generated drift, no release uploads, and no visibility change. Do not push or dispatch publication workflows without explicit user authorization.

## Completion Criteria

- Process completion can never be interpreted as convergence without residual and force/statistical evidence.
- Generated symmetric trailing edges use their aft centerline; the alpha-zero OpenFOAM geometry regression remains covered.
- The OpenFOAM tutorial is labelled with its actual low-Mach perfect-gas physics and remains diagnostic-only.
- New public CFD callers use one immutable request/result/error/provenance contract and cannot silently switch backend or fidelity.
- Comparison validates both backends first and executes them sequentially from the same geometry/reference snapshot.
- Every selectable backend/preset/version/platform tuple links to passing reference, mesh/GCI, convergence, repeatability, near-wall/surface, perturbation, and negative-path evidence plus independent review.
- Installed but unqualified capabilities stay visible and disabled with an exact reason. `scale-resolving-3d` remains disabled and DNS remains out of scope.
- Unknown transition positions are `NaN` internally, `n/a` in terminal output, and `null` in JSON.
- `auto` section analysis never escalates to CFD; existing omitted-preset CFD commands keep the explicit OpenFOAM compatibility path.
- One native `aerotui` executable launches the TUI with no command and preserves CLI/MCP behavior on all five declared targets.
- Runtime assets are embedded or securely materialized without changing caller CWD, trusting symlinks, or depending on source-tree paths.
- Every release channel consumes the same immutable, checksummed, SBOM-described bytes. Required signing, public URL, native smoke, and publisher credentials fail closed.
- Implementation leaves the repository private and performs no publication without a separate owner-authorized action.
