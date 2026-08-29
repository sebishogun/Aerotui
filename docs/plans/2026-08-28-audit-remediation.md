# Audit Remediation Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Repair every validated audit defect, add a regression test for each repair, pass the repository verification gate, and obtain three consecutive clean in-depth agent reviews.

**Architecture:** Keep each repair at the defect's ownership boundary: XFOIL owns its temporary files, MCP owns schema parsing, path selection stays centralized, and TUI operations publish coherent state and handle their own asynchronous failures. Work in subsystem batches so targeted failures have a narrow cause; review the complete stable diff only after all automated checks pass.

**Tech Stack:** TypeScript, Bun, Bun Test, SolidJS, OpenTUI, Zod, Model Context Protocol SDK, XFOIL subprocess wrapper

---

### Task 1: XFOIL temporary-file ownership and DUMP parsing

**Files:**
- Modify: `src/analysis/xfoil/wrapper.ts`
- Modify: `src/__tests__/analysis/xfoil-cleanup.test.ts`

**Steps:**
1. Track input files against the exact command array that owns them; write input DAT files synchronously before spawning XFOIL.
2. Wrap command execution so tracked input files are removed in `finally` on success, parse failure, timeout, or spawn failure.
3. Wrap Cp, DUMP, MDES, and QDES output parsing in `try/finally` and remove their output files without masking the primary error.
4. Split DUMP surfaces after the global leading-edge minimum following upper-surface descent, with tolerance for duplicate stations and local x jitter.
5. Add deterministic tests using a wrapper subclass/stubbed process execution to prove input/output cleanup and a coarse, noisy DUMP fixture to prove both surfaces are populated and wake rows are excluded.
6. Run `timeout 120s bun test src/__tests__/analysis/xfoil-cleanup.test.ts src/__tests__/analysis/xfoil-parsers.test.ts`.

### Task 2: Optimization defaults and graphics lifecycle

**Files:**
- Modify: `src/optimization/headless.ts`
- Modify: `src/optimization/types.ts`
- Modify: `src/visualization/xfoil-graphics.ts`
- Modify: `src/__tests__/optimization/optimizer.test.ts`
- Modify: `src/__tests__/analysis/xfoil-cleanup.test.ts`

**Steps:**
1. Remove `camberLocation` from the default headless active-variable list and disable it in `createDefaultDesignSpace`; presets remain authoritative.
2. Add a regression asserting no default optimization path enables a variable without a geometry transform.
3. Give tracked `XfoilGraphics` instances an idempotent close notification that removes them from `openWindows` and clears `lastActiveGraphics` on direct close, child exit, or managed close.
4. Allow the factory to accept an explicit binary for a process-free lifecycle test.
5. Add a regression proving `createXfoilGraphics(...).close()` returns the registry count to its baseline.
6. Run `timeout 120s bun test src/__tests__/optimization/optimizer.test.ts src/__tests__/analysis/xfoil-cleanup.test.ts`.

### Task 3: CLI argument and Vault consistency

**Files:**
- Modify: `src/cli/index.ts`
- Modify: `src/__tests__/cli/dispatch.test.ts`

**Steps:**
1. Make negative-argument preprocessing distinguish value-taking options from standalone negative positionals; preserve negative option values and positional order without attaching them to boolean flags.
2. Replace the CLI Vault CWD fallback with `getDefaultVaultDir()`.
3. Add a real CLI regression for `flap "NACA 2412" --json -2` and retain coverage for negative string-option values.
4. Add a temporary-directory subprocess regression proving `AEROTUI_HOME/workspace` is used from an unrelated CWD.
5. Run `timeout 120s bun test src/__tests__/cli/dispatch.test.ts`.

### Task 4: Lazy MCP parsing, scrollback bounds, and finite AI context

**Files:**
- Modify: `src/mcp/server.ts`
- Create: `src/__tests__/mcp/lazy-router.test.ts`
- Modify: `src/chat/scrollback.ts`
- Modify: `src/__tests__/chat/scrollback.test.ts`
- Modify: `src/ai/client.ts`
- Modify: `src/__tests__/ai/client.test.ts`

**Steps:**
1. Store each lazy handler with its Zod object schema and parse normalized arguments before dispatch so defaults and validation match eager mode.
2. Add an SDK stdio regression proving lazy `export_coordinates` without `format` returns DAT, plus an invalid-argument assertion.
3. Rewrite `popOlderBatch` around a clamped integer take count and one split index; zero returns no loaded entries and a complete remaining map.
4. Add zero and negative batch-size regressions.
5. Compute result and polar L/D only for finite CL and finite nonzero CD, scanning polar points once without an intermediate ratio array; render unavailable values as `N/A`.
6. Add zero-drag and mixed finite/non-finite context regressions.
7. Run `timeout 180s bun test src/__tests__/mcp/lazy-router.test.ts src/__tests__/chat/scrollback.test.ts src/__tests__/ai/client.test.ts`.

### Task 5: Coherent TUI publication and plot-save errors

**Files:**
- Modify: `src/tui/stores/appStore.ts`
- Modify: `src/tui/components/AlphaDistEditor.tsx`
- Modify: `src/tui/tabs/AirfoilsTab.tsx`
- Modify: `src/tui/App.tsx`
- Create: `src/tui/save-plot.ts`
- Modify: `src/__tests__/tui/app-store.test.ts`
- Create: `src/__tests__/tui/alpha-dist-editor.test.ts`
- Create: `src/__tests__/tui/save-plot.test.ts`

**Steps:**
1. Select the first successful batch result's airfoil before publishing its polar, then build comparison state from the remaining results.
2. Add an analytical-engine store regression proving selected airfoil and current polar remain aligned after a batch.
3. Persist both alpha and chord draft arrays when the distribution editor applies, with one concise status message.
4. Add a rendered interaction regression that edits both axes and verifies both survive Enter.
5. Centralize plot-save status handling in `save-plot.ts`; both callers invoke it without leaving a rejected promise unhandled.
6. Add success and rejection tests for the centralized save/report path.
7. Delete the unused `getTabIndex` export.
8. Run `timeout 240s bun test src/__tests__/tui/app-store.test.ts src/__tests__/tui/alpha-dist-editor.test.ts src/__tests__/tui/save-plot.test.ts`.

### Task 6: Repository verification

**Steps:**
1. Run `timeout 180s bun run typecheck`.
2. Run `timeout 180s bun run lint`.
3. Run `timeout 600s bun test` once.
4. Run `timeout 300s bun run build` once.
5. Run `timeout 30s git diff --check` and inspect `git status --short` plus the complete diff.

### Task 7: Three consecutive in-depth reviews

**Steps:**
1. Send the complete diff and validated-defect checklist to an independent review agent; require file/line evidence and coverage analysis.
2. If it reports a substantive issue, trace the root cause, repair it, add or strengthen a regression, rerun targeted and full verification, and reset the clean count to zero.
3. Repeat until three consecutive whole-diff reviews report no substantive findings.
4. Confirm the final worktree contains only intended source, tests, and plan documentation; do not commit or push unless explicitly requested.
