# TUI Documentation Synchronization Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Synchronize AeroTUI's maintained documentation and in-app guidance with the current TUI, add focused drift checks, and regenerate every README screenshot from an isolated capture session.

**Architecture:** Keep narrative documentation hand-written, but validate volatile facts against the exported `TABS`, `COMMANDS`, `HELP_KEYBINDINGS`, and MCP catalog. Treat the screenshot harness as a publication pipeline: isolated inputs, complete staged capture, validation, then replacement of repository images.

**Tech Stack:** Markdown, TypeScript, Bun Test, SolidJS, OpenTUI, Bash, Hyprland, Kitty remote control, grim

---

## Preconditions

- Work only in `/home/sebishogun/Work/Development/Aerotui/.worktrees/audit-remediation`.
- Start from commit `09c186dd` or a descendant with a clean worktree.
- Use `apply_patch` for manual edits.
- Never read from, write to, or launch AeroTUI against the real `~/.aerotui` during tests or screenshot capture.
- Every test or build command must have an explicit timeout. Never run tests or builds in a watch/repeat loop.
- Use `@superpowers:test-driven-development` for each behavior or validation change.
- Use `@opentui` before changing or validating TUI components.
- Use `@omarchy` before running the Hyprland/Kitty screenshot workflow.

### Task 1: Synchronize tab navigation and in-app guidance

**Files:**
- Create: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: `docs/guides/PANELS_GUIDE.md`
- Modify: `docs/guides/QUICK_REFERENCE.md`
- Modify: `docs/reference/keybindings.md`
- Modify: `docs/architecture/tui-design.md`
- Modify: `docs/guides/openvsp-integration-guide.md`
- Modify: `docs/guides/GIT.md`
- Modify: `src/tui/components/HelpOverlay.tsx`
- Modify: `src/tui/components/GuideOverlay.tsx`
- Modify: `src/tui/tabs/VaultTab.tsx`
- Modify: `src/tui/tabs/CfdTab.tsx`

**Step 1: Write the failing tab/documentation tests**

Create the shared test harness and initial tab/in-app assertions:

```ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HELP_KEYBINDINGS } from "../../tui/components/HelpOverlay";
import { TABS } from "../../tui/components/TabBar";

const ROOT = join(import.meta.dir, "../../..");
const readRepoFile = (path: string): string =>
	readFileSync(join(ROOT, path), "utf8");

describe("current-state TUI documentation", () => {
	test("the Panels guide follows the canonical tab order", () => {
		const headings = [...readRepoFile("docs/guides/PANELS_GUIDE.md")
			.matchAll(/^##\s+(\d+)\s+\S+\s+([A-Za-z]+)/gm)]
			.map((match) => ({ shortcut: match[1], label: match[2] }));
		expect(headings).toEqual(TABS.map((tab) => ({
			shortcut: tab.shortcut,
			label: tab.label,
		})));
	});

	test("Chat help documents the active clear shortcut", () => {
		const chat = HELP_KEYBINDINGS.find((group) => group.title === "Chat");
		expect(chat?.bindings.some((binding) => binding.key === "Ctrl+L")).toBe(true);
	});

	test("visible panel hints do not use retired tab numbers or controls", () => {
		expect(readRepoFile("src/tui/tabs/VaultTab.tsx")).not.toContain("Git tab (5)");
		expect(readRepoFile("src/tui/tabs/CfdTab.tsx")).not.toContain("j/k: alpha · h/l: iterations");
	});
});
```

**Step 2: Run the test and verify the expected failures**

Run:

```bash
timeout 30s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: FAIL for the old Panels ordering, missing Chat `Ctrl+L`, Vault's `Git tab (5)`, and the stale CFD hint.

**Step 3: Update external TUI navigation documentation**

- Reorder and renumber `PANELS_GUIDE.md` to exactly match `TABS`: Airfoils, Analysis, Design, VSP, CFD, Vault, Chat, Git.
- Change VSP references from key 5 to key 4 and Git references from key 6 to key 8.
- State that `:guide` works globally; plain `i` is unavailable where Design, VSP, or Git owns it.
- Make `QUICK_REFERENCE.md`, `keybindings.md`, and `tui-design.md` use the same order and context-sensitive panel semantics.
- Correct the tab numbers in the OpenVSP and Git guides.
- Use `Shift+V` consistently for Design History.

**Step 4: Update in-app guidance**

- Add `Ctrl+L` to the Chat group in `HelpOverlay.tsx`.
- Correct Design mode guidance in `GuideOverlay.tsx`; do not claim `m` cycles the top-level design mode.
- Describe NeuralFoil there as the Python-bridge ML engine and distinguish the analytical fallback.
- Change Vault's visible copy to `Switch to Git tab (8)`.
- Change CFD's condition hint to `j/k: condition · h/l: adjust`.

**Step 5: Run focused tests**

Run:

```bash
timeout 60s bun test src/__tests__/docs/current-state-docs.test.ts src/__tests__/tui/tab-order.test.ts src/__tests__/tui/help-overlay.test.ts
```

Expected: PASS.

**Step 6: Commit**

```bash
git add src/__tests__/docs/current-state-docs.test.ts docs/guides/PANELS_GUIDE.md docs/guides/QUICK_REFERENCE.md docs/reference/keybindings.md docs/architecture/tui-design.md docs/guides/openvsp-integration-guide.md docs/guides/GIT.md src/tui/components/HelpOverlay.tsx src/tui/components/GuideOverlay.tsx src/tui/tabs/VaultTab.tsx src/tui/tabs/CfdTab.tsx
git commit -m "docs(tui): synchronize navigation guidance"
```

### Task 2: Complete the command reference and enforce registry parity

**Files:**
- Modify: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: `docs/reference/commands.md`
- Modify: `src/tui/components/HelpOverlay.tsx`

**Step 1: Add a failing command-coverage test**

Import `COMMANDS` and require every canonical command and alias to appear as
its own backticked colon token in the reference. Keep usage syntax in a separate
column so coverage does not depend on prose parsing:

```ts
import { COMMANDS } from "../../tui/components/CommandMode";

test("the command reference covers every command and alias", () => {
	const reference = readRepoFile("docs/reference/commands.md");
	for (const command of COMMANDS) {
		for (const key of [command.name, ...command.aliases]) {
			expect(reference, `missing :${key}`).toContain(`\`:${key}\``);
		}
	}
});
```

Format the command and alias columns so each token is independently backticked.
Do not weaken the assertion by checking unprefixed words.

**Step 2: Run the test and verify it fails on missing registry entries**

Run:

```bash
timeout 30s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: FAIL for navigation commands, display/PPAR/refine/edit, Guide/Learn modules, write, and chat-history commands.

**Step 3: Expand `commands.md` from the actual registry**

Document the complete groups below, including every alias shown by `COMMANDS`:

- Navigation: `airfoils`, `analysis`, `design`, `cfd`, `vault`, `chat`, `git`, `airfoil`, `afnext`, `afprev`.
- Analysis and engines: existing analysis commands plus complete aliases.
- Settings: `mach`, `ncrit`, `xtr`, `engine`, `viscous`, `thinking`, and `vim` in addition to the existing rows.
- Display/paneling: `display`, `ppar`, `refine`, `smooth`, `edit`, `figures`, and `points`.
- Comparison: `compare`, `add`, and `clear`.
- App/Learn: `guide`, `learn`, and `learnmodules`.
- Chat history: `savechat`, `loadchat`, `deletechat`, `clearchats`, `listchats`, and `chatsearch`.
- Export: distinguish the `export` command from the separate `write` command even though both can open export UI.
- XFOIL subcommands: include the current BL/VPLO plot switches.
- Panel presets: list all seven values from `PANEL_PRESETS`, not only three.

**Step 4: Align the in-app command subset**

Update the Command Mode section in `HelpOverlay.tsx` where it currently implies `:w` is an alias of `:export`, and show the full panel-preset family without turning Help into a duplicate full reference.

**Step 5: Run focused tests**

Run:

```bash
timeout 60s bun test src/__tests__/docs/current-state-docs.test.ts src/__tests__/tui/command-match.test.ts src/__tests__/tui/command-set.test.ts
```

Expected: PASS.

**Step 6: Commit**

```bash
git add src/__tests__/docs/current-state-docs.test.ts docs/reference/commands.md src/tui/components/HelpOverlay.tsx
git commit -m "docs(commands): cover the complete palette registry"
```

### Task 3: Synchronize MCP and AI-agent documentation

**Files:**
- Modify: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: `docs/guides/QUICK_REFERENCE.md`
- Modify: `docs/guides/AI_AGENT_INTEGRATION.md`
- Modify: `docs/api/mcp-server.md`

**Step 1: Add failing MCP catalog checks**

Use derived metadata, not hard-coded test counts:

```ts
import { MCP_TOOLS, getCategoriesWithCounts } from "../../mcp/tools-registry";

test("the Quick Reference MCP counts match the canonical catalog", () => {
	const quick = readRepoFile("docs/guides/QUICK_REFERENCE.md");
	for (const { category, count } of getCategoriesWithCounts()) {
		expect(quick).toContain(`| \`${category}\` | ${count} |`);
	}
});

test("the MCP API reference names every registered tool", () => {
	const api = readRepoFile("docs/api/mcp-server.md");
	for (const tool of MCP_TOOLS) {
		expect(api).toContain(`\`${tool.name}\``);
	}
	expect(api).toContain("`airfoil://naca`");
	expect(api).toContain("`settings://defaults`");
});
```

**Step 2: Run the test and verify the stale inventory fails**

Run:

```bash
timeout 30s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: FAIL on the old 7/5/12/2 category counts, missing `advanced`, obsolete API tool names, and obsolete resource URIs.

**Step 3: Rewrite the MCP summary and API reference**

- Use the six canonical category counts derived from `TOOL_CATALOG`.
- List all 59 current tools once in `docs/api/mcp-server.md`, grouped by category.
- Replace obsolete registration helpers with the catalog-driven registration flow.
- Replace removed tools such as `validate_with_xfoil`, `get_coordinates`, and `vsp_create_wing` with their current names.
- Document only current resources and lazy-router meta-tools.
- Keep the AI guide task-oriented; link to the API inventory instead of maintaining a second hand-written 59-tool list.
- Correct `aerotui mcp` to `aerotui --mcp`.
- Correct the app vault variable/default to `AEROTUI_VAULT` and `~/.aerotui/workspace`. If `AEROTUI_VAULT_DIR` is mentioned, identify it only as spawned-agent context, not app configuration.

**Step 4: Correct the Quick Reference CLI/path examples in the same ownership pass**

- Replace `vsp extract-airfoil --wing ...` with `vsp extract [model.vsp3] --station ...`.
- Correct the OpenCode config path and VSP session path.
- Keep the lazy-router example and standard 59-tool claim.

**Step 5: Run focused MCP and docs tests**

Run:

```bash
timeout 90s bun test src/__tests__/docs/current-state-docs.test.ts src/__tests__/mcp/tools-registry.parity.test.ts src/__tests__/mcp/catalog-derivation.test.ts
```

Expected: PASS.

**Step 6: Commit**

```bash
git add src/__tests__/docs/current-state-docs.test.ts docs/guides/QUICK_REFERENCE.md docs/guides/AI_AGENT_INTEGRATION.md docs/api/mcp-server.md
git commit -m "docs(mcp): synchronize the canonical tool catalog"
```

### Task 4: Align runtime architecture, paths, and project status

**Files:**
- Modify: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: `README.md`
- Modify: `AGENTS.md`
- Modify: `CLAUDE.md`
- Modify: `docs/architecture/ARCHITECTURE.md`
- Modify: `docs/guides/TOOLS.md`
- Modify: `docs/api/neuralfoil-api.md`
- Modify: `docs/api/chat-api.md`

**Step 1: Add failing stale-claim assertions**

Add file-scoped negative checks rather than a global word blacklist:

```ts
test("maintained docs omit retired runtime and storage claims", () => {
	const claims: Array<[string, string]> = [
		["README.md", "./aerotui            # Compiled binary"],
		["docs/architecture/ARCHITECTURE.md", "bun run neuralfoil:start"],
		["docs/api/neuralfoil-api.md", "rm /tmp/aerotui-neuralfoil.sock"],
		["docs/guides/TOOLS.md", "pure-TypeScript implementation of the inference"],
		["docs/api/chat-api.md", "~/.aerotui/chat-artifacts/<session>/"],
	];
	for (const [path, stale] of claims) {
		expect(readRepoFile(path)).not.toContain(stale);
	}
});
```

Add positive assertions for `bun run dev`, `aerotui-neuralfoil-<uid>.sock`, inline Chat artifacts, and the Python bridge.

**Step 2: Run the test and verify it fails for the expected claims**

Run:

```bash
timeout 30s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: FAIL on the compiled-TUI claim, manual NeuralFoil start/socket cleanup, pure-TypeScript inference claim, and Chat sidecar persistence claim.

**Step 3: Correct root and architecture documentation**

- State that `bun run dev`/`bun run start` launches the TUI; the compiled `aerotui` artifact is the headless CLI.
- Keep source-based use and release binaries clearly separated.
- Update `AGENTS.md` to eight tabs, 40+ components, 59 MCP tools, 200+ test files, and Python-subprocess OpenVSP integration rather than Bun FFI.
- Fix current CLI/vault guidance in `CLAUDE.md` without changing its upstream OpenTUI reference sections.
- Replace exact volatile repository-size claims with durable ranges.
- Mark CFD and Chat consistently with the TUI's development status instead of calling every tab stable.

**Step 4: Correct NeuralFoil and Chat architecture docs**

- Describe the auto-managed Python Unix-socket bridge and analytical fallback.
- Remove the nonexistent `neuralfoil:start` script.
- Document the per-user uid-suffixed socket and automatic stale-socket handling.
- Correct Chat component paths to `src/tui/components/`.
- Remove `chatArtifactsDir` and sidecar persistence claims; explain that PNG/VSP payloads currently ride inline on message artifacts and sidecar storage is deferred.

**Step 5: Run focused tests and static checks**

Run:

```bash
timeout 60s bun test src/__tests__/docs/current-state-docs.test.ts src/__tests__/analysis/neuralfoil-bridge.test.ts src/__tests__/chat/artifacts-store.test.ts
timeout 60s bunx biome check src/__tests__/docs/current-state-docs.test.ts
```

Expected: PASS.

**Step 6: Commit**

```bash
git add src/__tests__/docs/current-state-docs.test.ts README.md AGENTS.md CLAUDE.md docs/architecture/ARCHITECTURE.md docs/guides/TOOLS.md docs/api/neuralfoil-api.md docs/api/chat-api.md
git commit -m "docs: align runtime architecture and storage"
```

### Task 5: Validate maintained links and image references

**Files:**
- Modify: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: maintained Markdown files only when the new check finds a broken local link

**Step 1: Add a failing local-link validator**

Define the maintained file list explicitly. Extract Markdown links and image links, skip `http:`, `https:`, `mailto:`, and pure anchors, strip fragments, decode URL escapes, then resolve relative to the containing document:

```ts
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

const MAINTAINED_DOCS = [
	"README.md",
	"AGENTS.md",
	"CLAUDE.md",
	"docs/guides/PANELS_GUIDE.md",
	"docs/guides/QUICK_REFERENCE.md",
	"docs/guides/TOOLS.md",
	"docs/guides/GIT.md",
	"docs/guides/AI_AGENT_INTEGRATION.md",
	"docs/guides/openvsp-integration-guide.md",
	"docs/reference/keybindings.md",
	"docs/reference/commands.md",
	"docs/architecture/ARCHITECTURE.md",
	"docs/architecture/tui-design.md",
	"docs/api/neuralfoil-api.md",
	"docs/api/mcp-server.md",
	"docs/api/chat-api.md",
] as const;

test("maintained local links and images resolve", () => {
	for (const path of MAINTAINED_DOCS) {
		const text = readRepoFile(path);
		for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
			const target = match[1].split("#", 1)[0].trim();
			if (!target || /^(?:https?:|mailto:)/.test(target)) continue;
			const absolute = resolve(ROOT, dirname(path), decodeURIComponent(target));
			expect(existsSync(absolute), `${path}: ${target}`).toBe(true);
		}
	}
});
```

Handle Markdown titles after a URL if present; do not treat a quoted title as part of the path.

**Step 2: Run the test and record each real broken link**

Run:

```bash
timeout 30s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: FAIL for any maintained local target that no longer exists, including malformed root-relative issue links if still present.

**Step 3: Correct only verified broken links**

Use repository-relative links for local files and fully qualified GitHub URLs for repository issues/actions that are not local files. Do not rewrite working external URLs.

**Step 4: Run the docs test again**

Run:

```bash
timeout 30s bun test src/__tests__/docs/current-state-docs.test.ts
```

Expected: PASS.

**Step 5: Commit**

```bash
git add src/__tests__/docs/current-state-docs.test.ts README.md AGENTS.md CLAUDE.md docs/guides docs/reference docs/architecture docs/api
git commit -m "test(docs): validate maintained links"
```

Stage only files actually changed by this task.

### Task 6: Make the README screenshot harness isolated and complete

**Files:**
- Create: `src/__tests__/integration/readme-shots-script.test.ts`
- Modify: `scripts/e2e/readme-shots.sh`

**Step 1: Write the failing harness-contract test**

The test should compare `--plan` output with the unique screenshot paths referenced by the README and pin isolation/staging requirements:

```ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const scriptPath = join(ROOT, "scripts/e2e/readme-shots.sh");

describe("README screenshot harness", () => {
	test("plans every README screenshot exactly once", () => {
		const readme = readFileSync(join(ROOT, "README.md"), "utf8");
		const expected = [...new Set([...readme.matchAll(
			/docs\/assets\/screenshots\/([^)\s]+\.png)/g,
		)].map((match) => match[1]))].sort();
		const result = Bun.spawnSync(["bash", scriptPath, "--plan"], {
			cwd: ROOT,
			stdout: "pipe",
			stderr: "pipe",
			timeout: 5_000,
		});
		expect(result.exitCode).toBe(0);
		const planned = result.stdout.toString().trim().split("\n").filter(Boolean).sort();
		expect(planned).toEqual(expected);
	});

	test("isolates app data and publishes from staging", () => {
		const script = readFileSync(scriptPath, "utf8");
		expect(script).toContain("AEROTUI_HOME");
		expect(script).toContain("XDG_CONFIG_HOME");
		expect(script).toContain("STAGE");
		expect(script).not.toContain("$HOME/.local/share/aerotui");
		expect(script).not.toContain('grim -o "$MON"');
	});
});
```

If this Bun version does not expose `timeout` on `Bun.spawnSync`, use `timeout 5s bash ...` in the argv instead.

**Step 2: Run the test and verify it fails**

Run:

```bash
timeout 30s bun test src/__tests__/integration/readme-shots-script.test.ts
```

Expected: FAIL because the current script has no `--plan`, reads the real home CFD case, captures the full monitor, uses old tab keys, and covers only part of the README image set.

**Step 3: Add non-mutating `--plan` and `--check` modes**

- Declare the expected screenshot basenames once in an array.
- `--plan` prints them and exits before creating directories or probing the desktop.
- `--check` verifies Hyprland, Kitty/kitten remote control, `grim`, `jq`, XFOIL, OpenVSP, and OpenFOAM prerequisites without launching the app or writing repository images.
- Every test/build command invoked by the script must use explicit `timeout`.

**Step 4: Isolate capture state**

- Create a unique capture root under `${AEROTUI_SHOTS_ROOT:-${TMPDIR:-/tmp}}`.
- Give the app child dedicated `HOME`, `XDG_CONFIG_HOME`, `AEROTUI_HOME`, `AEROTUI_VAULT`, and `AEROTUI_OUTPUT_DIR` values under that root.
- Generate or solve required VSP/CFD state only inside that root. Never use `$HOME/.aerotui`, `$HOME/.local/share/aerotui`, or the current user's session model.
- Keep stderr/log/socket files inside the capture root instead of fixed `/tmp` names.

**Step 5: Drive the current UI and stage all README images**

- Capture Airfoils before changing tabs.
- Capture command mode and Help from their current overlays.
- Capture Design on key 3.
- Generate an XFOIL polar, switch to Analysis on key 2, and capture both the in-TUI polar state and the XFOIL VPLO/polar window without desktop notifications.
- Capture VSP on key 4 and CFD on key 5.
- Capture target window geometry with `grim -g`; do not capture the entire monitor or personal desktop chrome.
- Write all PNGs to `STAGE`, validate expected count, PNG signatures, nonzero dimensions, and minimum size, then publish.

**Step 6: Make cleanup and publication failure-safe**

- Track the original workspace and restore it in one idempotent trap.
- Close the remote Kitty window and any XFOIL child window in that trap.
- Back up destination images before the publish loop and roll them back if publication is interrupted.
- Remove only the capture root created by this invocation.

**Step 7: Run the contract test and shell syntax check**

Run:

```bash
timeout 30s bun test src/__tests__/integration/readme-shots-script.test.ts
timeout 10s bash -n scripts/e2e/readme-shots.sh
timeout 30s scripts/e2e/readme-shots.sh --plan
```

Expected: PASS; `--plan` lists every unique README screenshot exactly once.

**Step 8: Commit the harness before capturing binaries**

```bash
git add src/__tests__/integration/readme-shots-script.test.ts scripts/e2e/readme-shots.sh
git commit -m "test(e2e): isolate README screenshot capture"
```

### Task 7: Regenerate and inspect README screenshots

**Files:**
- Modify: `docs/assets/screenshots/airfoils-browser-kitty.png`
- Modify: `docs/assets/screenshots/command-mode-palette.png`
- Modify: `docs/assets/screenshots/help-overlay-navigation.png`
- Modify: `docs/assets/screenshots/design-gdes-preview.png`
- Modify: `docs/assets/screenshots/analysis-polar-panels.png`
- Modify: `docs/assets/screenshots/analysis-vplo-overlay.png`
- Modify: `docs/assets/screenshots/cfd-field-streamlines-glyphs.png`
- Modify: `docs/assets/screenshots/vsp-3d-solid.png`
- Modify additional README-referenced screenshot files only if the README references them after Task 4.

**Step 1: Load the desktop and TUI execution skills**

Invoke `@omarchy` before controlling Hyprland/Kitty and `@opentui` before assessing rendered TUI states.

**Step 2: Preflight without publishing**

Run:

```bash
timeout 30s scripts/e2e/readme-shots.sh --check
```

Expected: PASS with each required desktop and solver dependency reported. If it fails, fix the harness or report the missing external dependency; do not publish a partial screenshot set.

**Step 3: Run one bounded capture**

First verify `/tmp/opencode` exists. Then run once:

```bash
AEROTUI_SHOTS_ROOT=/tmp/opencode timeout 900s scripts/e2e/readme-shots.sh
```

Expected: all planned screenshots captured, validated, and published; original workspace restored; capture terminal closed.

**Step 4: Inspect every PNG**

Open each changed image with the repository image reader and verify:

- The tab bar has all eight tabs in canonical order.
- No notification, personal path, desktop panel, or unrelated window is visible.
- The intended overlay/view is readable and not obscured by terminal graphics.
- CFD/VSP images show the current tab and current controls.
- Dimensions and framing are consistent across the set.

If any image fails inspection, fix the scenario and run the capture once more with an explicit timeout. Never loop the capture command.

**Step 5: Verify the screenshot contract and README references**

Run:

```bash
timeout 30s bun test src/__tests__/integration/readme-shots-script.test.ts src/__tests__/docs/current-state-docs.test.ts
git diff --check
```

Expected: PASS.

**Step 6: Commit the regenerated images**

```bash
git add docs/assets/screenshots README.md
git commit -m "docs: refresh current TUI screenshots"
```

Stage `README.md` only if screenshot references or captions changed in this task.

### Task 8: Full verification and final review

**Files:**
- No planned source changes

**Step 1: Run focused documentation and capture tests**

```bash
timeout 90s bun test src/__tests__/docs/current-state-docs.test.ts src/__tests__/integration/readme-shots-script.test.ts src/__tests__/tui/tab-order.test.ts src/__tests__/tui/help-overlay.test.ts src/__tests__/tui/command-match.test.ts
```

Expected: PASS.

**Step 2: Run typecheck and full lint**

```bash
timeout 120s bun run typecheck
timeout 120s bun run lint
```

Expected: PASS with no fixes applied.

**Step 3: Run the full suite under an isolated home**

Verify `/tmp/opencode` exists, create one temporary root, and run:

```bash
HOME=<temp>/home AEROTUI_HOME=<temp>/data timeout 240s bun test
```

Expected: zero failures. Remove only the temporary root created for this run.

**Step 4: Run the production build**

```bash
timeout 120s bun run build
```

Expected: the compiled headless `aerotui` binary builds successfully.

**Step 5: Inspect repository state**

```bash
git diff --check
git status --short
git log --oneline -10
```

Expected: no uncommitted implementation files and no whitespace errors.

**Step 6: Request an independent current-state documentation review**

Ask a read-only reviewer to compare the maintained docs and screenshots against current code and the approved design. The reviewer must not run tests, capture screenshots, access `~/.aerotui`, or modify files. Repair and recommit any substantive finding before declaring the synchronization complete.
