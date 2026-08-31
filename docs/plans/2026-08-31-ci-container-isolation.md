# CI Container Isolation Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Run the self-hosted gate on Bun 1.3.14 with an init reaper, Python, and order-independent isolated tests.

**Architecture:** Pin the missing runtime guarantees in a source-level workflow contract, then remove process-global test module replacements through narrow component dependencies. Keep production defaults unchanged, make the OpenVSP installer fixture hermetic, and validate the final suite in the same slim container used by CI.

**Tech Stack:** GitHub Actions job containers, Docker, Bun 1.3.14, Bun test isolation, TypeScript, SolidJS, OpenTUI, shell fixtures.

---

### Task 1: Pin the CI runtime contract

**Files:**
- Modify: `src/__tests__/integration/cli-build-safety.test.ts`
- Modify: `.github/workflows/ci.yml`

**Step 1: Write the failing workflow contract**

Add a `self-hosted CI runtime contract` describe block:

```typescript
describe("self-hosted CI runtime contract", () => {
	test("pins Bun, reaps child processes, provides Python, and isolates test files", () => {
		expect(ciWorkflow).toContain("image: oven/bun:1.3.14");
		expect(ciWorkflow).toContain("options: --init");
		expect(ciWorkflow).toContain("git ca-certificates python3");
		expect(ciWorkflow).toContain("run: bun test --isolate");
		expect(ciWorkflow).not.toMatch(/apt-get install[^\n]*xfoil/);
	});
});
```

**Step 2: Run the contract and verify RED**

Run:

```bash
timeout 30s bun test --coverage-dir=/tmp/aerotui-ci-contract-coverage src/__tests__/integration/cli-build-safety.test.ts
```

Expected: FAIL because CI still uses Bun 1.3.5, has no init option or Python,
and runs the shared test process.

**Step 3: Apply the minimal workflow update**

Change the job container and existing steps to:

```yaml
container:
  image: oven/bun:1.3.14
  options: --init
  volumes:
    - aerotui-ci-bun-cache:/ci-bun-cache
```

Install Python in the existing dependency line:

```yaml
apt-get install -y -qq --no-install-recommends git ca-certificates python3
```

Run the test step with:

```yaml
run: bun test --isolate
```

Update the dependency-step label and comments to mention Python and process
reaping. Do not install XFOIL or OpenVSP tooling.

**Step 4: Run the contract and verify GREEN**

Run:

```bash
timeout 30s bun test --coverage-dir=/tmp/aerotui-ci-contract-coverage src/__tests__/integration/cli-build-safety.test.ts
```

Expected: PASS.

### Task 2: Make the OpenVSP install fixture hermetic

**Files:**
- Modify: `src/__tests__/integrations/openvsp/vsp-async-pipeline.test.ts`

**Step 1: Reproduce the missing-SWIG failure in the slim image**

Run:

```bash
timeout 120s docker run --rm --init \
  -v "$PWD:/app:ro" -w /app oven/bun:1.3.14 \
  bun test --coverage-reporter=lcov --coverage-dir=/tmp/aerotui-vsp-red \
  src/__tests__/integrations/openvsp/vsp-async-pipeline.test.ts
```

Expected: the fake full pipeline returns `false`, and the abort test can fail
before creating `git.pid`, because `swig` is absent from the fixture `PATH`.

**Step 2: Add one reusable fake executable**

Add:

```typescript
const FAKE_SWIG = `#!/bin/sh
exit 0
`;
```

Pass `swig: FAKE_SWIG` to the full-pipeline, abort, and failing-step fixture
maps. Do not install SWIG in CI.

**Step 3: Verify the fixture without host SWIG**

Rerun the Docker command from Step 1.

Expected: all tests in `vsp-async-pipeline.test.ts` pass.

### Task 3: Remove the snapshot module mock

**Files:**
- Modify: `src/tui/components/design/DesignCompare.tsx`
- Modify: `src/__tests__/tui/design-compare-stale.test.tsx`
- Modify: `src/__tests__/tui/snapshot-note-editor-interaction.test.tsx`

**Step 1: Preserve the current isolation failure as the RED baseline**

Run:

```bash
timeout 180s bun test --isolate --only-failures \
  --coverage-reporter=lcov --coverage-dir=/tmp/aerotui-design-red \
  src/__tests__/tui/snapshot-note-editor-interaction.test.tsx \
  src/__tests__/tui/design-compare-stale.test.tsx
```

If file loading does not trigger the global-mock race in the focused run, use
the already-recorded full-suite RED result: eight snapshot-note DesignCompare
tests and the stale-load test fail while Gallery tests pass.

**Step 2: Add a narrow snapshot-loader dependency**

In `DesignCompare.tsx` add:

```typescript
export interface DesignCompareProps {
	loadSnapshots?: () => Promise<DesignSnapshot[]>;
}

export function DesignCompare(props: DesignCompareProps) {
	const loadSnapshots = props.loadSnapshots ?? listSnapshots;
	// existing signals and effects
}
```

Replace the effect's direct `listSnapshots()` call with `loadSnapshots()`.
The default remains the real storage function and the dependency is selected
once per component instance.

**Step 3: Pass the controlled loader directly from the stale test**

Remove `mock` and `mock.module` from `design-compare-stale.test.tsx`. Statically
import the real storage functions, define the gated function locally, and mount:

```tsx
<DesignCompare loadSnapshots={controlledListSnapshots} />
```

Reset `listCalls` and `releaseFirst` in `beforeEach` so repeated tests cannot
inherit state.

**Step 4: Verify both real and controlled flows**

Run:

```bash
timeout 180s bun test --isolate --coverage-reporter=lcov \
  --coverage-dir=/tmp/aerotui-design-green \
  src/__tests__/tui/snapshot-note-editor-interaction.test.tsx \
  src/__tests__/tui/design-compare-stale.test.tsx
```

Expected: all DesignCompare and Gallery tests pass.

### Task 4: Remove the XFOIL module mocks

**Files:**
- Modify: `src/tui/components/AirfoilBrowser.tsx`
- Modify: `src/__tests__/tui/airfoil-browser-batch-keys.test.tsx`
- Modify: `src/__tests__/tui/analysis-graphics-keys.test.tsx`
- Verify: `src/__tests__/integration/xfoil-live.integration.test.ts`

**Step 1: Add an explicit batch-dispatch dependency**

Add an optional prop to `AirfoilBrowser`:

```typescript
export interface AirfoilBrowserProps {
	runBatchPolar?: (airfoils: Airfoil[]) => void | Promise<void>;
}

export function AirfoilBrowser(props: AirfoilBrowserProps) {
	const runBatchPolar = props.runBatchPolar ?? runBatchPolarAnalysis;
	// existing component setup
}
```

Use `void runBatchPolar(airfoilsToAnalyze)` in the Shift+P branch. Production
continues to call the real store action.

**Step 2: Make the browser key test count dispatches**

Remove `mock`, `realWrapper`, `mock.module`, and the dynamic imports from
`airfoil-browser-batch-keys.test.tsx`. Use static imports, pass an async batch
stub through `AirfoilBrowser`, count calls, and publish the existing completion
status. Rename `wrapperInstances` assertions to `batchRuns`; the file tests key
ownership, while `app-store.test.ts` continues to cover real batch analysis.

**Step 3: Use the existing graphics dependency boundary**

Remove the XFOIL module mock and dynamic imports from
`analysis-graphics-keys.test.tsx`. In the BL interaction harness, provide a
counting `fetchBoundaryLayerData` callback that publishes the fetching status,
then completes on a microtask with `fullMockBLData()`. Assert one callback for
one Shift+B press and zero callbacks for plain `b`.

**Step 4: Prove mock-free XFOIL ordering**

Run:

```bash
timeout 180s bun test --isolate --coverage-reporter=lcov \
  --coverage-dir=/tmp/aerotui-xfoil-green \
  src/__tests__/tui/analysis-graphics-keys.test.tsx \
  src/__tests__/tui/airfoil-browser-batch-keys.test.tsx \
  src/__tests__/integration/xfoil-live.integration.test.ts
```

Then run:

```bash
timeout 30s rg -n 'mock\.module' src/__tests__
```

Expected: tests pass, the live suite skips without XFOIL, and the search returns
no matches.

### Task 5: Replace the async-module CommonJS imports

**Files:**
- Modify: `src/__tests__/integrations/ai-cli-agents.test.ts`

**Step 1: Confirm the two RED tests**

Run:

```bash
timeout 30s bun test --isolate --coverage-reporter=lcov \
  --coverage-dir=/tmp/aerotui-ai-red \
  src/__tests__/integrations/ai-cli-agents.test.ts
```

Expected: two `stripAnsi` tests fail because `require()` cannot synchronously
load the async ESM dependency graph.

**Step 2: Use the ESM import already required by the project**

Add `stripAnsi` to the file's static imports and remove both local `require()`
statements. Do not change production context serialization.

**Step 3: Verify GREEN**

Rerun Step 1.

Expected: all tests in `ai-cli-agents.test.ts` pass under `--isolate`.

### Task 6: Run bounded local and container gates

**Files:**
- Modify: `docs/plans/2026-08-31-selective-3d-screenshot-refresh.md`
- Verify: all files changed by Tasks 1-5

**Step 1: Update the completed parent plan's CI reference**

Change its self-hosted image reference from `oven/bun:1.3.5` to
`oven/bun:1.3.14` and state that the gate uses `--init` and isolated test files.

**Step 2: Run focused regressions**

Run:

```bash
timeout 240s bun test --isolate --coverage-reporter=lcov \
  --coverage-dir=/tmp/aerotui-ci-focused \
  src/__tests__/integration/cli-build-safety.test.ts \
  src/__tests__/integrations/ai-cli-agents.test.ts \
  src/__tests__/integrations/openvsp/vsp-async-pipeline.test.ts \
  src/__tests__/integrations/process-runner.test.ts \
  src/__tests__/tui/analysis-graphics-keys.test.tsx \
  src/__tests__/tui/airfoil-browser-batch-keys.test.tsx \
  src/__tests__/tui/design-compare-stale.test.tsx \
  src/__tests__/tui/snapshot-note-editor-interaction.test.tsx \
  src/__tests__/integration/xfoil-live.integration.test.ts
```

Expected: zero failures; live XFOIL tests skip if the binary is absent.

**Step 3: Run the complete isolated suite once**

Run:

```bash
timeout 900s bun test --isolate --only-failures \
  --coverage-reporter=lcov --coverage-dir=/tmp/aerotui-ci-full
```

Expected: zero failures and the existing environment-dependent skip only.

**Step 4: Match the runtime inside the slim image**

Run:

```bash
timeout 900s docker run --rm --init --tmpfs /app/coverage \
  -v "$PWD:/app:ro" -w /app oven/bun:1.3.14 bash -lc '
    set -e
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends git ca-certificates python3
    export PYTHONPYCACHEPREFIX=/tmp/aerotui-pycache
    bun test --isolate --reporter=dots --coverage-reporter=lcov
  '
```

The tmpfs keeps Bun's configured `coverage/` output writable while the source
bind mount stays read-only. Expected: zero failures without XFOIL, SWIG,
OpenVSP, or `ps` installed.

**Step 5: Run static and compiled gates**

Run:

```bash
timeout 180s bun run typecheck
timeout 180s bun run lint
timeout 240s bun build src/cli/index.ts --compile --minify --no-compile-autoload-bunfig --outfile /tmp/opencode/aerotui-ci-isolation
timeout 30s /tmp/opencode/aerotui-ci-isolation --version
```

Expected: all pass and the binary prints `AeroTUI v0.7.2`.

### Task 7: Commit, push, and dispatch fresh CI

**Files:**
- Verify: complete branch diff

**Step 1: Inspect the intended changes**

Run:

```bash
git status --short --branch
git diff --stat
git diff --check
git log --oneline -10
```

Review the workflow, test dependencies, fixture isolation, and documentation.
Do not modify or stage unrelated worktree changes.

**Step 2: Commit the remediation**

```bash
git add .github/workflows/ci.yml \
  src/__tests__/integration/cli-build-safety.test.ts \
  src/__tests__/integrations/ai-cli-agents.test.ts \
  src/__tests__/integrations/openvsp/vsp-async-pipeline.test.ts \
  src/__tests__/tui/analysis-graphics-keys.test.tsx \
  src/__tests__/tui/airfoil-browser-batch-keys.test.tsx \
  src/__tests__/tui/design-compare-stale.test.tsx \
  src/tui/components/AirfoilBrowser.tsx \
  src/tui/components/design/DesignCompare.tsx \
  docs/plans/2026-08-31-ci-container-isolation-design.md \
  docs/plans/2026-08-31-ci-container-isolation.md \
  docs/plans/2026-08-31-selective-3d-screenshot-refresh.md
git commit -m "ci: isolate the self-hosted container gate"
```

**Step 3: Push without rewriting history**

```bash
git push origin fix/audit-remediation
```

**Step 4: Dispatch and watch one bounded run**

```bash
gh workflow run ci.yml --ref fix/audit-remediation
gh run list --workflow ci.yml --branch fix/audit-remediation --limit 1
```

Expected: install, typecheck, Biome, isolated tests, compiled CLI build, and
binary verification all pass. If the run fails, inspect that run once with
`gh run view <run-id> --log-failed`; do not add an automated retry loop.
