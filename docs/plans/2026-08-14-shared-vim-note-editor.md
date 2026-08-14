# Shared Vim Note Editor Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Deliver working Vim inner/around text objects and one persisted Vim-capable multiline note editor across Learn, Vault, and design snapshots.

**Architecture:** Keep editing semantics in the pure `vim-editor-core.ts` state machine and terminal geometry in `vim-input-layout.ts`; extend `VimInput` with composer and note profiles. All note surfaces consume that component and one persisted `editorVimMode` store value. Storage remains owned by each domain service.

**Tech Stack:** Bun, TypeScript, SolidJS, OpenTUI, Bun test, JSON/session persistence, Vault workspace storage, git-backed snapshot metadata.

**Worktree rule:** Keep all changes uncommitted in the current dirty worktree. Do not run the commit steps normally suggested by this workflow.

---

### Task 1: Complete Vim Text Objects

**Files:**
- Modify: `src/tui/components/vim-editor-core.ts:165-474`
- Modify: `src/__tests__/tui/vim-editor-core.test.ts:150-240`
- Modify: `src/__tests__/tui/vim-input-interaction.test.tsx:177-300`

**Step 1: Write failing table-driven core tests**

Cover `i` and `a` for `w`, `W`, `()`, `[]`, `{}`, `<>`, double quotes,
single quotes, and backticks through `c`, `d`, `y`, and visual selection.
Include aliases `b`/`B`, nested pairs, escaped quotes, cursor before/inside/after
the object, empty objects, and unmatched delimiters.

**Step 2: Add a failing rendered Kitty-key test**

Send parsed CSI-u sequences for `(`, `)`, `{`, `}`, `<`, `>`, and `"` through
`VimInput`, not synthetic key objects. Assert `ci(` changes the draft and `vi(`
renders exactly the selected inner text.

**Step 3: Verify red**

Run: `bun test src/__tests__/tui/vim-editor-core.test.ts src/__tests__/tui/vim-input-interaction.test.tsx`

Expected: failures for unsupported objects and current cursor/nesting behavior.

**Step 4: Implement one shared resolver**

Replace `delimiterRange` with a pure half-open-range resolver. Use a stack to
enumerate balanced nested pairs, choose the smallest containing pair first and
then the nearest pair. Scan quote spans while ignoring backslash-escaped quote
characters. Route operator-pending and visual-pending commands through the same
resolver.

**Step 5: Verify green**

Run the Task 1 command and expect zero failures.

### Task 2: Add Multiline Note Profile And Ex Commands

**Files:**
- Modify: `src/tui/components/vim-input-layout.ts`
- Modify: `src/tui/components/vim-editor-core.ts`
- Modify: `src/tui/components/VimInput.tsx`
- Modify: `src/__tests__/tui/vim-input-layout.test.ts`
- Modify: `src/__tests__/tui/vim-editor-core.test.ts`
- Modify: `src/__tests__/tui/vim-input-interaction.test.tsx`

**Step 1: Write failing newline-layout tests**

Assert source newlines create hard rows, offsets remain UTF-16 source offsets,
wrapped rows never cross a hard newline, and `j`/`k`, `0`, `$`, `I`, `A`, `V`,
`dd`, `cc`, and `yy` use the rendered row.

**Step 2: Write failing note-profile interactions**

Assert Enter inserts `\n`, Ctrl+S calls `onSave`, and normal-mode `:w`, `:q`,
`:q!`, and `:wq` implement save/clean-close/discard/save-close semantics. Chat
profile must still submit on Enter and normalize pasted newlines to spaces.

**Step 3: Verify red**

Run: `bun test src/__tests__/tui/vim-input-layout.test.ts src/__tests__/tui/vim-editor-core.test.ts src/__tests__/tui/vim-input-interaction.test.tsx`

**Step 4: Implement the minimal profile API**

Add `profile?: "composer" | "note"`, `onSave?`, `onClose?`, `dirty?`, and
`allowInOverlay?` props. Teach `CellLayout` hard line breaks. Keep Ex command
capture local to `VimInput`; only the four approved commands are accepted.

**Step 5: Verify green**

Run the Task 2 command and expect zero failures.

### Task 3: Persist One Global Vim Preference And Move The Toggle

**Files:**
- Modify: `src/core/types.ts`
- Modify: `src/tui/stores/appStore.ts`
- Modify: `src/tui/session.ts`
- Modify: `src/tui/App.tsx`
- Modify: `src/tui/tabs/ChatTab.tsx`
- Modify: `src/tui/global-interrupt-keys.ts`
- Modify: `src/tui/components/SettingsOverlay.tsx`
- Modify: `src/tui/settings-options.ts`
- Modify: `src/tui/components/CommandMode.tsx`
- Modify: `src/__tests__/tui/session.test.ts`
- Modify: `src/__tests__/tui/app-store.test.ts`
- Modify: `src/__tests__/tui/global-interrupt-keys.test.ts`
- Modify: `src/__tests__/tui/settings-options.test.ts`
- Modify: `src/__tests__/tui/command-actions.test.ts`

**Step 1: Write failing persistence and routing tests**

Assert `editorVimMode` round-trips through `session.json`, Alt+V toggles it from
free navigation and focused editors, `:set vim on|off` updates it, and the
Settings option updates the same state. Ctrl+V must no longer toggle Vim mode.

**Step 2: Verify red**

Run the listed TUI tests and expect missing-setting/toggle failures.

**Step 3: Implement the shared preference**

Replace chat-only reads with `editorVimMode`, persist it in `TuiSession`, restore
it in `App`, handle Alt+V before input/overlay early returns, and expose the
Settings and command-mode controls. Preserve active Chat and CFD Ctrl+C
priorities before the Vim normal-mode behavior.

**Step 4: Verify green**

Run the Task 3 tests and expect zero failures.

### Task 4: Restore Ctrl+V Clipboard Paste

**Files:**
- Modify: `src/learn/clipboard.ts`
- Create: `src/__tests__/learn/clipboard.test.ts`
- Modify: `src/tui/components/VimInput.tsx`
- Modify: `src/__tests__/tui/vim-input-interaction.test.tsx`

**Step 1: Write failing clipboard tests**

Inject a process runner and assert platform candidate order for `wl-paste`,
`xclip`, `xsel`, `pbpaste`, and PowerShell. Assert failures fall through and an
all-failed read returns `null`.

**Step 2: Write failing editor tests**

Inject clipboard reading into `VimInput`; assert Ctrl+V inserts at the cursor,
replaces an active selection, preserves newlines in note profile, and folds them
in composer profile.

**Step 3: Verify red**

Run: `bun test src/__tests__/learn/clipboard.test.ts src/__tests__/tui/vim-input-interaction.test.tsx`

**Step 4: Implement native clipboard reading and editor routing**

Do not add a dependency. Use `Bun.spawn` with bounded output and return a status
message when no helper is available.

**Step 5: Verify green**

Run the Task 4 command and expect zero failures.

### Task 5: Replace The Learn Note Input

**Files:**
- Modify: `src/tui/components/LearnOverlay.tsx:75-156,347-378,652-670`
- Create: `src/__tests__/tui/learn-note-editor-interaction.test.tsx`
- Modify: `src/__tests__/learn/learn-notes.test.ts`

**Step 1: Write a failing rendered interaction test**

Open a Learn note, verify the global Vim mode, enter multiline text, exercise a
text object, save with Ctrl+S and `:w`, close with `:q`/`:wq`, and discard with
`:q!`. Assert the anchored note payload persisted unchanged.

**Step 2: Verify red**

Run the new test and expect the native input to lack the behavior.

**Step 3: Integrate `VimInput profile="note"`**

Use `allowInOverlay`, remove the native-input focus workaround where no longer
needed, and prevent the Learn overlay's Escape handler from cancelling before
the editor returns to normal mode.

**Step 4: Verify green**

Run Learn note and interaction tests.

### Task 6: Add Vault Polar Note Editing

**Files:**
- Modify: `src/tui/tabs/VaultTab.tsx`
- Modify: `src/tui/stores/appStore.ts`
- Modify: `src/core/vault.ts`
- Modify: `src/__tests__/core/vault.test.ts`
- Create: `src/__tests__/tui/vault-note-editor-interaction.test.tsx`

**Step 1: Write failing storage and UI tests**

Assert note updates persist and refresh the selected `StoredPolar`. In the Vault
details/actions flow, `n` and the Notes control must open the shared editor;
save, discard, empty-note deletion, Vim mode, and multiline content are covered.

**Step 2: Verify red**

Run the focused Vault tests and expect no editor/update action.

**Step 3: Implement the store action and inline editor**

Call `updatePolarMeta`, refresh reactive polars after save, and keep panel
navigation disabled only while the editor is open.

**Step 4: Verify green**

Run focused Vault tests.

### Task 7: Add Git-Versioned Snapshot Note Editing

**Files:**
- Modify: `src/tui/design-snapshots.ts`
- Create: `src/tui/components/design/SnapshotNoteEditor.tsx`
- Modify: `src/tui/components/design/SnapshotGallery.tsx`
- Modify: `src/tui/components/design/DesignCompare.tsx`
- Modify: `src/__tests__/tui/design-snapshots.test.ts`
- Create: `src/__tests__/tui/snapshot-note-editor-interaction.test.tsx`

**Step 1: Write failing metadata-update tests**

Under `AEROTUI_SNAPSHOT_DIR`, update a snapshot note and assert the sidecar is
rewritten without geometry changes and a git commit records the metadata edit.

**Step 2: Write failing rendered editor tests**

Assert `n` opens the same note editor from Gallery detail and Compare, then
exercise multiline save, dirty `:q` refusal, `:q!`, `:wq`, and immediate display
refresh.

**Step 3: Verify red**

Run snapshot tests and expect the update/editor APIs to be absent.

**Step 4: Implement versioned updates and shared UI**

Add `updateSnapshotNote(id, note)`, preserve all existing metadata, git-add only
the sidecar, and commit `snapshot note: <name>`. Reuse `SnapshotNoteEditor` in
both overlays.

**Step 5: Verify green**

Run focused snapshot tests.

### Task 8: Documentation And Full Verification

**Files:**
- Modify: `src/tui/components/HelpOverlay.tsx`
- Modify: `src/tui/components/GuideOverlay.tsx`
- Modify: `docs/reference/keybindings.md`
- Modify: `docs/learn/README.md`
- Modify: `docs/guides/PANELS_GUIDE.md`
- Modify: affected golden fixtures under `tests/golden/`

**Step 1: Update the live and reference keymaps**

Document Alt+V, Ctrl+V paste, the complete text-object matrix, multiline note
behavior, Ctrl+S, and the four Ex commands. Remove Ctrl+V-as-toggle text.

**Step 2: Run focused suites**

Run every test file changed or created in Tasks 1-7.

**Step 3: Run full verification**

Run: `bun test`

Run: `bun run typecheck`

Run: `bun run lint`

Run: `bun run build`

Run: `./aerotui --version`

Run: `git diff --check`

Expected: all commands exit zero; only documented non-failing OpenTUI warnings
may appear.
