# Chat Editor, Wrapping, and Interruption Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Correct and expand the inline Vim editor, make wrapping follow the measured Chat panel in terminal cells, and provide accessible prompt interruption that preserves partial output.

**Architecture:** Extract pure wrapped-layout and editing transitions from `VimInput` so rendering and motions share one geometry model. Keep request cancellation ownership in the app store, but add a Chat-level user-interruption action that snapshots and persists partial output before aborting. OpenTUI components remain thin event/render adapters.

**Tech Stack:** TypeScript, SolidJS, OpenTUI, Bun test runner.

---

### Task 1: Cell-aware wrapped layout

**Files:**
- Create: `src/tui/components/vim-input-layout.ts`
- Test: `src/__tests__/tui/vim-input-layout.test.ts`
- Modify: `src/tui/components/VimInput.tsx`

1. Add failing pure tests for lossless wrapping, source-offset mappings, wide CJK, emoji/combining graphemes, row start/end lookup, and widths from 8 through 160 cells.
2. Run `bun test src/__tests__/tui/vim-input-layout.test.ts` and confirm failures.
3. Implement a layout model using `Intl.Segmenter` grapheme boundaries and terminal-cell widths. The model must expose rows with source start/end offsets, cell width, and offset/cell conversion helpers.
4. Keep wrap boundaries lossless and prefer spaces without splitting grapheme clusters.
5. Run the focused test and confirm it passes.

### Task 2: Pure expanded Vim editor core

**Files:**
- Create: `src/tui/components/vim-editor-core.ts`
- Test: `src/__tests__/tui/vim-editor-core.test.ts`
- Modify: `src/tui/components/VimInput.tsx`

1. Add failing tests for OpenTUI shifted-key normalization and `A/I/V/X/P/S/C/D`.
2. Add failing tests proving line-oriented commands use the current wrapped row.
3. Add failing tests for `e`, `W/B/E/ge`, counts/operator counts, `f/F/t/T` and `;/,`, `r`, `~`, undo/redo, and dot-repeat.
4. Run `bun test src/__tests__/tui/vim-editor-core.test.ts` and confirm failures.
5. Implement immutable editor state and a key transition function. Preserve existing text objects and register behavior while recording undo snapshots and the last repeatable edit.
6. Run the core tests and confirm they pass.

### Task 3: Integrate measured responsive composer

**Files:**
- Modify: `src/tui/components/VimInput.tsx`
- Modify: `src/tui/tabs/ChatTab.tsx`
- Test: `src/__tests__/tui/vim-input-interaction.test.tsx`

1. Add failing interaction tests using real `parseKeypress` events for Shift+A and other shifted commands.
2. Add failing render tests proving the text fills narrow and wide composer boxes and rewraps immediately after resize without another keypress.
3. Add failing tests for Unicode cursor placement and the vertical cap.
4. Replace the terminal-width-minus-64 formula and 72-column cap with a measured text-box `ref` plus `onSizeChange` signal.
5. Measure the main Chat panel height and pass a maximum editor row count equal to half its usable height.
6. Make VimInput render and navigate exclusively through the shared layout model; keep the cursor row visible and account for scrollbar chrome.
7. Run `bun test src/__tests__/tui/vim-input-layout.test.ts src/__tests__/tui/vim-editor-core.test.ts src/__tests__/tui/vim-input.test.ts src/__tests__/tui/vim-input-interaction.test.tsx`.

### Task 4: User interruption with partial preservation

**Files:**
- Modify: `src/tui/stores/appStore.ts`
- Modify: `src/tui/tabs/ChatTab.tsx`
- Modify: `src/tui/App.tsx`
- Modify: `src/tui/components/StatusBar.tsx`
- Test: `src/__tests__/tui/chat-engagement-interaction.test.tsx`
- Test: `src/__tests__/tui/app-store.test.ts`
- Test: `src/__tests__/tui/chat-session-actions.test.ts`

1. Add failing store tests for active request detection and idempotent low-level cancellation.
2. Add failing interaction tests for Escape interruption from main, browser, results, and free navigation; overlay Escape priority; and first Ctrl+C interrupting without quitting.
3. Add failing tests for preserving a non-empty partial response as an interrupted assistant message and discarding an empty partial response.
4. Add one user-interruption action in Chat that snapshots partial output, invalidates/aborts the request, appends and persists an interrupted message, then resets stage/state.
5. Handle Escape globally after overlay priority and before panel release; stop event propagation after interruption.
6. Handle Ctrl+C before the input-mode return and before CFD/quit: active Chat first, active CFD second, engaged Vim composer to normal mode, quit otherwise.
7. Add a clickable `[Stop]` control beside the streaming indicator wired to the same action.
8. Run the focused Chat/store/session tests.

### Task 5: Documentation and regression verification

**Files:**
- Modify: `src/tui/components/HelpOverlay.tsx`
- Modify: `src/tui/components/GuideOverlay.tsx`
- Modify: `docs/reference/keybindings.md`
- Modify: `docs/api/chat-api.md`
- Modify: relevant golden snapshots only if rendered output changes

1. Replace “full vim emulation” with a supported-command description and document expanded commands.
2. Document Escape, first Ctrl+C, and `[Stop]`, including interrupted partial-response preservation.
3. Update status hints while Chat is streaming.
4. Run focused TUI tests and update only intentional goldens.
5. Run `bun run typecheck`, `bun run lint`, `bun test`, `bun run build`, `./aerotui --version`, and `git diff --check`.
6. Leave all work uncommitted.
