# Selective 3D Screenshot Refresh Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Refresh only the current VSP model and CFD flow-field README images, preserve every other screenshot, finish the current-state documentation audit, and take the branch through self-hosted CI.

**Architecture:** Add a fixed `--3d` capture mode to the existing isolated, transactional screenshot harness. The mode reuses the same owned-process cleanup, staging, validation, publication lock, backup, and rollback code, while selecting a two-file manifest and a VSP/CFD-only scenario. The normal eight-image path and existing XFOIL image remain unchanged.

**Tech Stack:** Bash, Hyprland Lua dispatch, Kitty remote control, grim, OpenVSP Python bridge, OpenFOAM, Bun tests, GitHub Actions self-hosted Docker runner.

---

### Task 1: Add the selective 3D capture mode

**Files:**
- Modify: `scripts/e2e/readme-shots.sh:18-60,483-541,544-725`
- Test: `src/__tests__/integration/readme-shots-script.test.ts`

**Step 1: Write the failing contract tests**

Add a `run3dPlan()` helper that executes `bash scripts/e2e/readme-shots.sh --plan-3d` with the same bounded spawn options as `runPlan()`.

Add tests that require:

```typescript
expect(run3dPlan().stdout.trim().split("\n").sort()).toEqual([
	"cfd-field-streamlines-glyphs.png",
	"vsp-3d-solid.png",
]);
```

Pin these behavioral contracts:

- `--plan` still lists every unique README screenshot exactly once.
- `--plan-3d` exits before `mktemp`, `hyprctl`, `kitty`, or `grim` can run.
- the selective scenario contains only the VSP creation/model shot and CFD solve/field shot;
- the selective scenario contains no Airfoils, Design, polar, native XFOIL, or unrelated screenshot basename;
- validation, backup, and publication iterate the active manifest rather than a hard-coded full manifest;
- usage documents `--3d` and `--plan-3d`.

**Step 2: Run the focused test and verify RED**

Run:

```bash
timeout 30s bun test src/__tests__/integration/readme-shots-script.test.ts
```

Expected: FAIL because `--plan-3d`, a selectable manifest, and a VSP/CFD-only scenario do not exist.

**Step 3: Extract shared VSP and CFD scenario functions**

Move the existing VSP block into `capture_vsp()` and the existing CFD block into `capture_cfd()`. Keep their current bounded waits, error markers, key sequence, and filenames unchanged.

The full `scenario()` must call both helpers after its XFOIL steps:

```bash
capture_vsp || return 1
capture_cfd || return 1
```

Add:

```bash
scenario_3d() {
	capture_vsp || return 1
	capture_cfd || return 1
}
```

**Step 4: Add selectable manifests and pure plan modes**

Keep the full README set in `FULL_SCREENSHOTS` and add:

```bash
THREE_D_SCREENSHOTS=(
	cfd-field-streamlines-glyphs.png
	vsp-3d-solid.png
)
SCREENSHOTS=("${FULL_SCREENSHOTS[@]}")
CAPTURE_MODE=full
```

Before every side-effecting statement, dispatch:

```bash
--plan) printf '%s\n' "${FULL_SCREENSHOTS[@]}"; exit 0 ;;
--plan-3d) printf '%s\n' "${THREE_D_SCREENSHOTS[@]}"; exit 0 ;;
--3d) SCREENSHOTS=("${THREE_D_SCREENSHOTS[@]}"); CAPTURE_MODE=3d ;;
```

Keep `--check` non-mutating. Update usage without changing the no-argument full mode.

**Step 5: Dispatch the selected scenario**

In `run_capture()`, after the render-ready gate:

```bash
if [ "$CAPTURE_MODE" = "3d" ]; then
	scenario_3d || { dump_screen; return 1; }
else
	scenario || { dump_screen; return 1; }
fi
```

Leave `validate_stage`, `backup_destinations`, and `publish` driven by the active `SCREENSHOTS` array. This makes the two-file publication transactional and leaves the other destination files untouched.

**Step 6: Run focused and integration verification**

Run:

```bash
timeout 30s bun test src/__tests__/integration/readme-shots-script.test.ts
timeout 60s bun test src/__tests__/integration/
timeout 10s bash -n scripts/e2e/readme-shots.sh
timeout 30s scripts/e2e/readme-shots.sh --plan
timeout 30s scripts/e2e/readme-shots.sh --plan-3d
git diff --check
```

Expected: all pass; the full plan has eight unique basenames and the 3D plan has exactly two.

**Step 7: Commit the selective mode**

```bash
git add scripts/e2e/readme-shots.sh src/__tests__/integration/readme-shots-script.test.ts
git commit -m "test(e2e): add selective 3D screenshot capture"
```

### Task 2: Capture and inspect the VSP and CFD images

**Files:**
- Modify: `docs/assets/screenshots/vsp-3d-solid.png`
- Modify: `docs/assets/screenshots/cfd-field-streamlines-glyphs.png`

**Step 1: Run the non-mutating preflight**

Run:

```bash
timeout 30s scripts/e2e/readme-shots.sh --check
```

Expected: required desktop, OpenVSP, OpenFOAM, XFOIL, and helper probes pass. XFOIL is probed by the existing full-mode preflight but is not launched by `--3d`.

**Step 2: Run one bounded selective capture**

Verify `/tmp/opencode` exists, then run once:

```bash
AEROTUI_SHOTS_ROOT=/tmp/opencode timeout 900s scripts/e2e/readme-shots.sh --3d
```

Expected: exactly two staged files validate and publish; original workspace restores; no native XFOIL window launches.

**Step 3: Inspect both PNGs**

Open each image with the repository image reader and verify:

- all eight tabs appear in canonical order;
- no desktop panel, notification, personal home path, or unrelated window appears;
- the VSP image shows a readable current solid-shaded model and current controls;
- the CFD image shows the current pressure field with visible streamlines and velocity glyphs;
- both images share consistent target-window framing and nonzero dimensions.

If either image fails, correct the scenario and run one more explicitly bounded selective capture. Never loop or repeat on an interval.

**Step 4: Prove only two assets changed**

Run:

```bash
git status --short
git diff --name-only -- docs/assets/screenshots
timeout 30s bun test src/__tests__/integration/readme-shots-script.test.ts src/__tests__/docs/current-state-docs.test.ts
git diff --check
```

Expected: only the two approved PNGs differ; tests pass.

**Step 5: Commit the refreshed images**

```bash
git add docs/assets/screenshots/vsp-3d-solid.png docs/assets/screenshots/cfd-field-streamlines-glyphs.png
git commit -m "docs: refresh VSP and CFD screenshots"
```

### Task 3: Complete the current-state documentation audit

**Files:**
- Verify: `README.md`
- Verify: `AGENTS.md`
- Verify: `CLAUDE.md`
- Verify: `docs/api/*.md`
- Verify: `docs/architecture/*.md`
- Verify: `docs/guides/*.md`
- Verify: `docs/reference/*.md`
- Test: `src/__tests__/docs/current-state-docs.test.ts`

**Step 1: Run the documentation parity test**

Run:

```bash
timeout 90s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: PASS. Earlier branch tasks already synchronized tab order, commands, 59 MCP tools, AI providers, OpenVSP's Python subprocess architecture, storage paths, runtime guidance, and maintained links.

**Step 2: Check known stale claims directly**

Search maintained docs for retired facts:

```bash
timeout 30s rg -n "Bun FFI|31 MCP|7 tabs|neuralfoil:start|AEROTUI_VAULT_DIR|src/tui/tabs/ChatTab|src/mcp/tools/index" README.md AGENTS.md CLAUDE.md docs/api docs/architecture docs/guides docs/reference
```

Expected: no unsupported positive claims. Any intentional historical/negative mention must identify the current behavior in the same passage.

**Step 3: Fix only demonstrated drift with a failing assertion first**

If Step 1 or Step 2 finds drift, add the smallest assertion to `current-state-docs.test.ts`, run it to RED, correct the exact maintained document, and rerun to GREEN. Do not rewrite generated Learn docs unless their source module changes.

**Step 4: Commit only if this task changes files**

```bash
git add src/__tests__/docs/current-state-docs.test.ts README.md AGENTS.md CLAUDE.md docs/api docs/architecture docs/guides docs/reference
git commit -m "docs: finish current-state synchronization"
```

Skip this commit when the audit is already clean.

### Task 4: Run the full local gate

**Files:**
- No planned source changes

**Step 1: Run focused documentation and TUI regression tests**

Run:

```bash
timeout 120s bun test \
  src/__tests__/docs/current-state-docs.test.ts \
  src/__tests__/integration/readme-shots-script.test.ts \
  src/__tests__/tui/tab-order.test.ts \
  src/__tests__/tui/help-overlay.test.ts \
  src/__tests__/tui/command-match.test.ts \
  src/__tests__/tui/analysis-graphics-keys.test.tsx \
  src/__tests__/tui/airfoil-browser-batch-keys.test.tsx
```

Expected: PASS.

**Step 2: Run the complete suite once**

Run:

```bash
timeout 900s bun test --timeout 120000
```

Expected: PASS with zero failures. Do not use watch mode or repeat the command in a loop.

**Step 3: Match the CI static gates**

Run:

```bash
timeout 180s bun run typecheck
timeout 180s bun run lint
timeout 240s bun build src/cli/index.ts --compile --minify --no-compile-autoload-bunfig --outfile /tmp/opencode/aerotui-ci-build
timeout 30s /tmp/opencode/aerotui-ci-build --version
git diff --check
```

Expected: all pass; build output stays outside the worktree.

**Step 4: Run final reviews**

Review the complete branch diff from its merge base for behavioral regressions, documentation contradictions, screenshot privacy/framing, test gaps, and generated-artifact drift. Resolve all Critical and Important findings, rerun affected tests, and create new commits rather than amending.

### Task 5: Push and run the self-hosted CI gate

**Files:**
- No planned source changes

**Step 1: Inspect the branch before push**

Run:

```bash
git status --short --branch
git diff --check
git log --oneline -10
git remote -v
git branch -vv
```

Expected: clean `fix/audit-remediation`, with only intended commits.

**Step 2: Push the branch**

Run:

```bash
git push -u origin fix/audit-remediation
```

Do not force-push.

**Step 3: Dispatch the repository's local self-hosted runner**

The PR gate is `.github/workflows/ci.yml`; it uses `runs-on: [self-hosted, linux]`
and executes isolated test files inside `oven/bun:1.3.14` with `--init`.

Run:

```bash
gh workflow run ci.yml --ref fix/audit-remediation
```

Find the dispatched run once, then watch that run with a bound:

```bash
gh run list --workflow ci.yml --branch fix/audit-remediation --limit 1
timeout 1800s gh run watch <run-id> --exit-status
```

Expected: the self-hosted Docker gate passes install, typecheck, Biome, full tests, CLI build, and binary verification.

**Step 4: Resolve CI failures without loops**

If the run fails, inspect once:

```bash
gh run view <run-id> --log-failed
```

Reproduce the exact failed step locally with an explicit timeout, fix it with a regression test where applicable, rerun the affected local gate, commit, push normally, and dispatch/watch one new run. Repeat only after reading each concrete failure; never use an automated polling or retry loop.

**Step 5: Report the green run**

Return the branch name, pushed commit SHA, self-hosted CI run URL, passing gate summary, and any non-blocking residual risks. Keep the worktree and branch; do not merge or delete them without a separate request.
