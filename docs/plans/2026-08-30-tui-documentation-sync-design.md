# TUI Documentation Synchronization Design

**Date:** 2026-08-30

## Goal

Synchronize AeroTUI's maintained documentation and in-app guidance with the
current eight-tab TUI, then add focused checks that prevent volatile facts from
silently drifting again. Regenerate every screenshot referenced by the README
from an isolated, reproducible capture session.

## Scope

### Maintained documentation

- Root documentation: `README.md`, `AGENTS.md`, and current command/path claims
  in `CLAUDE.md`.
- User guides: Panels, Quick Reference, Tools, Git, AI-agent integration, and
  OpenVSP integration.
- Reference and architecture: command reference, keybinding reference, TUI and
  system architecture.
- API documentation: NeuralFoil, MCP server, and Chat artifacts.
- In-app documentation: Help and Guide overlays, plus stale visible hints in
  the Vault and CFD tabs.
- README screenshots and their capture harness.

### Excluded documentation

- Dated plans and audit records.
- Roadmap history.
- Changelog entries.
- Bundled third-party references.
- Generated `docs/learn/*` pages.

These files record historical or generated state and should not be rewritten as
if they were current product reference material.

## Canonical Sources

Documentation will follow exported runtime data where it exists:

| Fact | Canonical source |
|------|------------------|
| Tab order, labels, and number keys | `TABS` in `src/tui/components/TabBar.tsx` |
| Command names and aliases | `COMMANDS` in `src/tui/components/CommandMode.tsx` |
| In-app keybinding groups | `HELP_KEYBINDINGS` in `src/tui/components/HelpOverlay.tsx` |
| MCP tools and categories | `TOOL_CATALOG` in `src/mcp/catalog.ts` |
| Data, vault, and export paths | `src/core/paths.ts` |
| VSP session path | `src/integrations/openvsp/service.ts` |
| Actual interaction semantics | Active handlers and interaction tests |

## Content Changes

### Navigation and TUI behavior

- Use the current order everywhere: Airfoils, Analysis, Design, VSP, CFD,
  Vault, Chat, Git on keys 1 through 8.
- Describe the three-state panel model and context-sensitive shortcuts without
  presenting tab-local keys as unconditional globals.
- Bring the long-form Panels guide into the same order as the TUI.
- Correct the in-app Vault Git-tab number and CFD condition-control hint.
- Add omitted current behavior such as Chat's clear shortcut where it belongs.

### Commands, MCP, and paths

- Document every canonical command and alias, including navigation, display,
  PPAR/refine/edit, Guide, Learn modules, chat-history operations, and every
  supported `:set` parameter.
- Replace the old 31-tool MCP inventory with the canonical 59-tool categories:
  analysis 11, geometry 6, batch 3, vault 5, VSP 23, and advanced 11.
- Remove obsolete MCP registration examples, tool names, and resource URIs.
- Use `AEROTUI_HOME`, `AEROTUI_VAULT`, `~/.aerotui/workspace`,
  `~/.config/opencode/opencode.json`, and
  `~/.aerotui/aerotui-vsp-session.vsp3` consistently.
- Correct headless CLI launch and OpenVSP extraction examples.

### Engine and artifact architecture

- Describe NeuralFoil as an auto-managed Python socket bridge.
- Describe the TypeScript analytical engine as a fallback, not NeuralFoil
  inference.
- Remove the nonexistent manual `neuralfoil:start` workflow and shared fixed
  socket path.
- Describe Chat model images and VSP state as inline message artifacts; do not
  claim the deferred sidecar artifact directory already persists them.

### Volatile project counts

Use durable ranges for non-contractual repository metrics, such as `40+` TUI
components and `200+` test files. Keep contractual product counts exact only
when a registry can validate them, such as eight tabs and 59 MCP tools.

## Drift Prevention

Add a focused current-state documentation test that reads maintained Markdown
and validates:

- Tab order and number keys against `TABS`.
- Command and alias coverage against `COMMANDS`.
- MCP category counts against `TOOL_CATALOG`.
- Canonical path names and the absence of known obsolete path claims.
- The absence of the specific stale architecture claims found by this audit.

The test should parse stable Markdown structures or explicit sections rather
than snapshot entire prose files. Narrative wording remains editable without
causing unrelated test failures.

Existing interaction tests remain responsible for behavioral key routing. The
documentation check should not duplicate every distributed keyboard handler.

## Screenshot Workflow

`scripts/e2e/readme-shots.sh` will be the reproducible capture entry point for
all unique README screenshots:

- Airfoils browser.
- Command palette.
- Help overlay.
- Design controls.
- Analysis polar and VPLO views.
- CFD field with streamlines and glyphs.
- VSP solid model.

The harness will:

1. Preflight Hyprland, Kitty remote control, `grim`, `jq`, and required solver
   integrations.
2. Create an isolated capture root with dedicated `HOME`, `XDG_CONFIG_HOME`,
   `AEROTUI_HOME`, vault, output, and temporary paths.
3. Seed or generate the required VSP and CFD state inside that capture root.
4. Launch the current TUI and drive only the current tab/key map.
5. Capture into a staging directory.
6. Validate every expected PNG before replacing repository images.
7. Restore the original workspace and terminate the capture window on success,
   failure, or interruption.

The harness must not read from or write to the user's real AeroTUI session. A
missing dependency or incomplete capture fails before publishing a mixed
old/new screenshot set.

## Verification

- Run the new documentation parity tests in red/green order.
- Run focused in-app Help/Guide and tab-order tests.
- Validate all maintained local links and README image references.
- Inspect every regenerated PNG for the intended current TUI state.
- Run TypeScript typecheck, Biome, the full isolated test suite, and the
  production build with explicit timeouts.
- Finish with `git diff --check` and a clean worktree after commit.

## Commit Strategy

1. Commit this approved design before implementation.
2. Implement and verify the documentation, in-app copy, parity tests, capture
   harness, and regenerated screenshots.
3. Commit the synchronized current-state documentation as a separate change.

## Non-Goals

- Rewriting historical plans or changelog entries.
- Generating all prose from source code.
- Refactoring keyboard routing or removing unrelated stale implementation code.
- Changing product behavior beyond correcting visible documentation text.
