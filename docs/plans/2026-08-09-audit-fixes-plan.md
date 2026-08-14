# Audit Fixes Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Correct the audited state-integrity, command, lifecycle, configuration, installer, and release defects without removing tracked project artifacts.

**Architecture:** Asynchronous results carry immutable provenance and publish only while their request context is current. Commands and views share store/service actions, dependent results are invalidated at their mutation boundaries, and external configuration or release operations fail closed instead of silently replacing state.

**Tech Stack:** Bun, TypeScript, SolidJS, OpenTUI, Bun test, GitHub Actions YAML.

---

Commits are intentionally omitted from the steps because the user requested no commits unless explicitly requested.

### Task 1: Airfoil Result Ownership

**Files:**
- Modify: `src/tui/stores/appStore.ts:227-233, 555-573, 1334-1445, 1521-2205`
- Test: `src/__tests__/tui/app-store.test.ts`

**Step 1: Write failing store tests**

Add tests proving that `selectAirfoil()` clears `currentResult`, `currentPolar`, Cp, and BL data, and that changing the selected airfoil invalidates an analysis request generation.

**Step 2: Run the focused test**

Run: `bun test src/__tests__/tui/app-store.test.ts`

Expected: FAIL because `currentPolar` survives selection and no request-generation contract exists.

**Step 3: Implement the request context**

Add a monotonic analysis generation in `appStore.ts`. Increment it from `selectAirfoil()` and analysis-setting mutation actions. Capture the generation and selected airfoil ID at the start of quick, polar, Cp, and BL work. Before publishing results, status, errors, tab changes, or Vault auto-saves, require both values to remain current. Clear all per-airfoil outputs from `selectAirfoil()`.

**Step 4: Re-run the focused test**

Run: `bun test src/__tests__/tui/app-store.test.ts`

Expected: PASS.

### Task 2: CFD Provenance And Cancellation

**Files:**
- Modify: `src/tui/stores/cfdViewerStore.ts`
- Modify: `src/tui/tabs/CfdTab.tsx:93-240, 410-598`
- Modify: `src/tui/App.tsx:1389-1802`
- Create: `src/__tests__/tui/cfd-viewer-store.test.ts`

**Step 1: Write failing provenance tests**

Test that a solved result records airfoil, alpha, Reynolds number, speed, turbulence settings, and solver settings; changing any solved input invalidates the result. Test that `cancelCfdRun()` aborts once and reports whether it handled an active run.

**Step 2: Run the test**

Run: `bun test src/__tests__/tui/cfd-viewer-store.test.ts`

Expected: FAIL because only a bare `FoamResult` is stored.

**Step 3: Implement immutable solved context**

Store `{ result, provenance }` together or maintain an inseparable result/provenance pair. Replace raw CFD condition setters with wrappers that invalidate dependent output. Capture a cloned airfoil and all conditions before starting a solve. Save to Vault from solved provenance, never mutable current settings.

**Step 4: Add cancellation precedence**

Store the active CFD `AbortController` in `cfdViewerStore.ts`, pass its signal to OpenFOAM single and polar runs, and clear it in `finally`. In `App.tsx`, make Ctrl-C call `cancelCfdRun()` before application shutdown.

**Step 5: Verify**

Run: `bun test src/__tests__/tui/cfd-viewer-store.test.ts src/__tests__/integrations/cfd-controls.test.ts`

Expected: PASS.

### Task 3: VSP And FEA Invalidation

**Files:**
- Modify: `src/tui/stores/vspStore.ts`
- Modify: `src/tui/tabs/VSPTab.tsx:1787-2161, 2895-3390`
- Create: `src/__tests__/tui/vsp-store.test.ts`

**Step 1: Write failing store tests**

Test that replacing a VSP model or geometry clears VSPAERO output, structure changes clear mesh and solve output, and material/load changes clear solve output while retaining the mesh.

**Step 2: Run the test**

Run: `bun test src/__tests__/tui/vsp-store.test.ts`

Expected: FAIL because VSP setters are raw signals and FEA work is local component state.

**Step 3: Add VSP mutation actions**

Wrap `setVspModel`, geometry publication, and result publication in store actions. Model or geometry replacement increments a model revision and clears `vspResults`.

**Step 4: Persist FEA workflow state**

Move structures, selections, mesh, GPU mesh, solve output, material, weight, load factor, target safety factor, and load distribution to module-level store state. Keep view-only camera and layout signals local. Add `invalidateFeaMesh()` and `invalidateFeaSolve()` and call them at every structure/material/load mutation boundary.

**Step 5: Verify**

Run: `bun test src/__tests__/tui/vsp-store.test.ts src/__tests__/integrations/fea-guards.test.ts src/__tests__/tui/vsp-nav.test.ts`

Expected: PASS.

### Task 4: Design Persistence, Lineage, And Analysis Settings

**Files:**
- Modify: `src/tui/stores/appStore.ts:3089-3095`
- Modify: `src/tui/tabs/DesignTab.tsx:1880-2008, 2162-2252`
- Modify: `src/tui/components/design/DesignCompare.tsx`
- Modify: `src/tui/components/design/SnapshotGallery.tsx`
- Test: `src/__tests__/tui/design-snapshots.test.ts`
- Test: `src/__tests__/tui/design-tree.test.ts`
- Create: `src/__tests__/tui/design-actions.test.ts`

**Step 1: Write failing lineage and save tests**

Test independent lineage heads for two airfoil names and test that the Design save action produces a restorable snapshot containing modified coordinates.

**Step 2: Run the tests**

Run: `bun test src/__tests__/tui/design-snapshots.test.ts src/__tests__/tui/design-tree.test.ts src/__tests__/tui/design-actions.test.ts`

Expected: FAIL because one global lineage head is shared and Save only updates selection.

**Step 3: Key lineage by airfoil**

Replace `_designLineageHead` with a map keyed by normalized airfoil name. Require airfoil identity in getter/setter calls. Update Design, compare, gallery restore, auto-analysis, and manual snapshot call sites. Never fall back to another airfoil's newest snapshot.

**Step 4: Make Save persistent**

Make `handleSave()` call `saveSnapshot()` for the modified geometry, update that airfoil's lineage head, select the saved geometry, and only then reset the editor.

**Step 5: Unify comparison analysis**

Pass `buildAnalysisConfig(state.analysisSettings)` to both point comparisons. Generate both polar comparisons directly through the configured analysis service instead of selecting A/B through global state.

**Step 6: Verify**

Run: `bun test src/__tests__/tui/design-snapshots.test.ts src/__tests__/tui/design-tree.test.ts src/__tests__/tui/design-actions.test.ts`

Expected: PASS.

### Task 5: Overlay, Tab, And Settings Behavior

**Files:**
- Modify: `src/tui/stores/appStore.ts:128-165, 356-460`
- Modify: `src/tui/App.tsx:380-405`
- Modify: `src/tui/components/SettingsOverlay.tsx:13-29, 206-213, 394-467, 873-923`
- Test: `src/__tests__/tui/app-store.test.ts`
- Create: `src/__tests__/tui/settings-options.test.ts`

**Step 1: Write failing tests**

Assert that Global Search, Model Palette, and Tutorial List block base handlers. Assert that `nextTab()` and `prevTab()` clear selected panel/input/modal state through `setActiveTab()`. Assert Chat settings can select and toggle timestamps and thinking independently.

**Step 2: Run the tests**

Run: `bun test src/__tests__/tui/app-store.test.ts src/__tests__/tui/settings-options.test.ts`

Expected: FAIL.

**Step 3: Implement minimal fixes**

Register all three overlays in `BLOCKING_OVERLAYS`. Make tab cycling call `setActiveTab()`. Model Chat settings as `"timestamps" | "thinking"`, cycle them with j/k, and toggle the selected flag. Capture the next viscous value before mutation so the Analysis quick-toggle status reports the applied state.

**Step 4: Verify**

Run: `bun test src/__tests__/tui/app-store.test.ts src/__tests__/tui/settings-options.test.ts`

Expected: PASS.

### Task 6: Shutdown And Session Flush

**Files:**
- Modify: `src/tui/session.ts`
- Modify: `src/tui/App.tsx:120-160, 1289-1305`
- Test: `src/__tests__/tui/session.test.ts`

**Step 1: Write a failing debounce/flush test**

Extract a small session persistence scheduler that keeps the latest snapshot. Test that `flush()` clears the timer and persists the latest snapshot exactly once.

**Step 2: Run the test**

Run: `bun test src/__tests__/tui/session.test.ts`

Expected: FAIL because persistence is an unflushable timer local to `App`.

**Step 3: Implement orderly shutdown**

Use the scheduler from `App`. Make `cleanupAndExit()` idempotent and asynchronous: flush the session, close XFOIL resources, clear the VSP session model, destroy the renderer, restore terminal state, then exit. Update quit call sites to invoke it without allowing duplicate shutdowns.

**Step 4: Verify**

Run: `bun test src/__tests__/tui/session.test.ts`

Expected: PASS.

### Task 7: Strict Commands And Shared Geometry/VSP Actions

**Files:**
- Modify: `src/tui/components/CommandMode.tsx`
- Modify: `src/tui/stores/vspStore.ts`
- Modify: `src/tui/components/HelpOverlay.tsx`
- Test: `src/__tests__/tui/command-match.test.ts`
- Test: `src/__tests__/tui/command-set.test.ts`
- Create: `src/__tests__/tui/command-actions.test.ts`

**Step 1: Write failing command tests**

Test complete finite-number parsing (`"1.2x"`, `"Infinity"`, and empty values fail), command-name/alias uniqueness, geometry commands replacing selected coordinates, and `:vspload` publishing the loaded model through `vspStore`.

**Step 2: Run the tests**

Run: `bun test src/__tests__/tui/command-match.test.ts src/__tests__/tui/command-set.test.ts src/__tests__/tui/command-actions.test.ts`

Expected: FAIL.

**Step 3: Add strict parsing and alias validation**

Export a `parseFiniteNumber()` helper based on trimmed `Number()`. Replace command `parseFloat()` paths, retaining explicit range checks. Remove `curriculum` from `learnmodules` and add a registry-wide uniqueness assertion.

**Step 4: Publish command results**

Construct a new airfoil from each returned coordinate set, clear incompatible Kulfan data, call `selectAirfoil()`, and report that the modification was applied. Add a shared `loadVspModelIntoStore(path)` action that publishes the session model, geometry list, and invalidates prior results; use it from `:vspload` and the VSP view.

**Step 5: Verify**

Run: `bun test src/__tests__/tui/command-match.test.ts src/__tests__/tui/command-set.test.ts src/__tests__/tui/command-actions.test.ts`

Expected: PASS.

### Task 8: Atomic Chat Session Actions

**Files:**
- Create: `src/tui/chat-session-actions.ts`
- Modify: `src/tui/components/CommandMode.tsx:1551-1673`
- Modify: `src/tui/tabs/ChatTab.tsx:1835-1892, 2282-2353`
- Create: `src/__tests__/tui/chat-session-actions.test.ts`

**Step 1: Write failing session tests**

Using a temporary `AEROTUI_HOME`, test that loading updates DB current ID, store ID, visible messages, scrollback, and headless continuation together. Test that deleting the active session creates and publishes a fresh empty session.

**Step 2: Run the test**

Run: `bun test src/__tests__/tui/chat-session-actions.test.ts`

Expected: FAIL because Command Mode only updates IDs and deletion leaves store state stale.

**Step 3: Implement shared actions**

Add `loadChatSession`, `deleteChatSession`, `deleteAllChatSessions`, and `startChatSession` functions that update database and app store atomically. Use them from both Command Mode and ChatTab.

**Step 4: Verify**

Run: `bun test src/__tests__/tui/chat-session-actions.test.ts src/__tests__/chat/restore.test.ts`

Expected: PASS.

### Task 9: Provider-Level Chat Cancellation

**Files:**
- Modify: `src/ai/providers/types.ts`
- Modify: `src/ai/providers/openai-compat.ts`
- Modify: `src/ai/providers/anthropic.ts`
- Modify: `src/ai/providers/aerotui-cloud.ts`
- Modify: `src/tui/stores/appStore.ts`
- Modify: `src/tui/tabs/ChatTab.tsx:1625-1640, 2040-2289`
- Test: `src/__tests__/ai/providers.test.ts`
- Test: `src/__tests__/ai/opencode-stream.test.ts`

**Step 1: Write failing cancellation tests**

Test that an external abort signal cancels an OpenAI-compatible fetch/stream and prevents completion. Test that the cloud placeholder loop stops. Pin the optional cancellation contract on `AIProvider`.

**Step 2: Run provider tests**

Run: `bun test src/__tests__/ai/providers.test.ts src/__tests__/ai/opencode-stream.test.ts`

Expected: FAIL because standard providers accept no external signal.

**Step 3: Implement one active Chat controller**

Add optional `{ signal?: AbortSignal }` provider options. Compose the external signal with provider timeouts and SDK stream cancellation. Keep the active controller in module-level Chat state so it survives tab unmounts. Abort it on clear, session replacement, and leaving Chat; clear it on completion/error.

**Step 4: Verify**

Run: `bun test src/__tests__/ai/providers.test.ts src/__tests__/ai/opencode-stream.test.ts`

Expected: PASS.

### Task 10: Batch Vault Auto-Save

**Files:**
- Modify: `src/tui/stores/appStore.ts:2211-2358`
- Test: `src/__tests__/tui/app-store.test.ts`

**Step 1: Write a failing initialization test**

Test the extracted auto-save precondition/action so enabled batch auto-save initializes Vault before storing.

**Step 2: Run and observe failure**

Run: `bun test src/__tests__/tui/app-store.test.ts`

**Step 3: Initialize once before the batch loop**

When auto-save is enabled, initialize Vault before analysis and retain best-effort save behavior per result. Do not require a previous Vault-tab visit.

**Step 4: Verify**

Run: `bun test src/__tests__/tui/app-store.test.ts`

Expected: PASS.

### Task 11: Explicit, Atomic MCP Setup

**Files:**
- Modify: `src/index.tsx:14-17, 73-86`
- Modify: `src/integrations/ai-cli/context.ts:286-505`
- Modify: `src/integrations/ai-cli/providers/opencode.ts`
- Modify: `src/integrations/ai-cli/providers/claude-code.ts`
- Modify: `src/integrations/ai-cli/providers/generic.ts`
- Modify: `src/tui/components/CommandMode.tsx`
- Create: `src/__tests__/integrations/mcp-setup.test.ts`

**Step 1: Write safe failing tests**

Inject temporary standard and OpenCode target paths. Test preservation of unrelated keys/servers, backup creation, atomic replacement, and refusal to overwrite malformed JSON.

**Step 2: Run the test**

Run: `bun test src/__tests__/integrations/mcp-setup.test.ts`

Expected: FAIL because paths are hard-coded and malformed JSON is replaced.

**Step 3: Refactor setup**

Accept injectable target paths, parse before writing, back up existing files, and use `atomicWrite`/atomic rename. Return parse failures without modifying originals. Remove setup from ordinary TUI startup and every agent execution path. Add explicit `:mcp-setup` command with clear success/error output.

**Step 4: Verify**

Run: `bun test src/__tests__/integrations/mcp-setup.test.ts`

Expected: PASS, with no access to real home-directory configs.

### Task 12: Safer Dependency Installation

**Files:**
- Modify: `src/integrations/deps/package-manager.ts:217-268`
- Modify: `scripts/install.sh:66-160, 193-270, 308-329`
- Create: `src/__tests__/integrations/package-manager.test.ts`
- Create: `src/__tests__/integration/install-script-safety.test.ts`

**Step 1: Write failing safety tests**

Test generated package-manager commands contain no `--noconfirm` or automatic `-y`. Statically assert the installer contains no remote `curl | shell` execution and does not fall back to unverified source archives.

**Step 2: Run tests**

Run: `bun test src/__tests__/integrations/package-manager.test.ts src/__tests__/integration/install-script-safety.test.ts`

Expected: FAIL.

**Step 3: Implement safe behavior**

Keep the existing explicit application prompt and let native package managers display their own confirmation. When Bun, Ollama, or an unavailable XFOIL package would require an unverified remote installer/archive, print the official manual installation URL and stop that optional step instead of executing remote code.

**Step 4: Verify**

Run: `bun test src/__tests__/integrations/package-manager.test.ts src/__tests__/integration/install-script-safety.test.ts`

Expected: PASS.

### Task 13: Release Version Integrity

**Files:**
- Modify: `package.json:3`
- Modify: `scripts/release-auto.ts`
- Modify: `.github/workflows/release.yml`
- Modify: `.github/workflows/release-full.yml`
- Create: `src/__tests__/integration/release-contract.test.ts`

**Step 1: Write failing release contract tests**

Assert package version is `0.6.0`, release dispatch inputs exactly match `release.yml`, no undefined `includeMac` identifier remains, and release workflows validate tag/package/binary parity before upload.

**Step 2: Run the test**

Run: `bun test src/__tests__/integration/release-contract.test.ts`

Expected: FAIL.

**Step 3: Align source and automation**

Set package version to `0.6.0`. Remove obsolete macOS option plumbing because `release.yml` always builds both macOS targets. Make auto-tag flows update and commit `package.json` to the chosen version before tagging. In `release.yml`, reject a tag/package mismatch, compile, run the Linux binary's `--version`, and reject binary/tag mismatch before `softprops/action-gh-release`.

**Step 4: Verify**

Run: `bun test src/__tests__/integration/release-contract.test.ts`

Expected: PASS.

Run: `bun run scripts/release-auto.ts --dry-run --patch`

Expected: prints the next version/tag and matching workflow dispatch without mutating Git.

### Task 14: Documentation And Full Verification

**Files:**
- Modify: `docs/api/mcp-server.md`
- Modify: `docs/installation/INSTALLATION.md` if present, otherwise the active installation guide found by search
- Modify: command/help documentation affected by `:mcp-setup` and alias changes

**Step 1: Update behavior documentation**

Document explicit MCP setup, safe installer limitations, result invalidation semantics, Chat cancellation, and corrected release version behavior.

**Step 2: Run focused changed-area tests**

Run every test file introduced or modified above.

Expected: PASS.

**Step 3: Run project gates**

Run: `bun run typecheck`

Run: `bun run lint`

Run: `bun test`

Run: `bun run build`

Expected: all commands exit 0.

**Step 4: Inspect the final worktree**

Run: `git status --short`

Run: `git diff --check`

Run: `git diff --stat`

Expected: only intended source, test, workflow, documentation, and plan files are changed; tracked generated project artifacts remain untouched.
