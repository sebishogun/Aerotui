# Vim Editor Hardening Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make every supported Vim editor transition bounded and grapheme-safe, add rendered-row `gg`/`G` behavior, and reduce `VimInput` to a controlled OpenTUI adapter without losing history.

**Architecture:** `vim-editor-core.ts` remains the only editing state machine. Count parsing and composition saturate before work is dispatched, repeated motions reuse one grapheme index, and counted allocation is validated before construction. `VimInput.tsx` normalizes terminal events, performs external I/O, reconciles controlled values through the core, and renders core-owned state.

**Tech Stack:** TypeScript, Bun, Bun test, SolidJS, OpenTUI, `Intl.Segmenter`, Biome

**Design:** `docs/plans/2026-08-26-vim-editor-hardening-design.md`

**Worktree rule:** Keep all changes uncommitted in the current dirty worktree. Do not modify or discard the existing AirfoilBrowser/chat-warning fixes. Every test or build invocation must have an explicit shell timeout, and no command may run in a repeat/watch loop.

---

### Task 1: Saturate Counts And Reject Oversized Put

**Files:**
- Modify: `src/tui/components/vim-editor-core.ts:61-64,211-233,883-891,955-1044,1097-1105,1170-1239`
- Test: `src/__tests__/tui/vim-editor-core.test.ts:106-149,372-416`

**Step 1: Add safe failing count tests**

Add a helper that returns the complete transition when status must be asserted:

```ts
function step(state: EditorState, key: string | EditorKey, width = 80) {
	const input = typeof key === "string"
		? { name: key, sequence: key.length === 1 ? key : undefined }
		: key;
	return transitionEditor(state, input, new CellLayout(state.value, width));
}
```

Add regressions that assert:

- hundreds of count digits become exactly `"2147483647"`
- `pendingKeys` stops growing once the count saturates
- operator/motion composition also saturates
- explicit counted `p`/`P` above 4 MiB leaves value, register, and history unchanged
- rejection clears command/count state and returns `status: "Vim count too large"`
- an uncounted single paste of a register larger than 4 MiB remains allowed
- dot-repeat of a rejected put remains a no-op and does not add history

Use a 5 MiB one-character counted put for the safe red assertion. Include the
`10000000000p` regression in the file but do not run that test against the old
implementation, which calls `String.repeat` before it can fail.

**Step 2: Run the safe tests to verify red**

Run:

```bash
timeout 30s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "saturates count|rejects counted put"
```

Expected: FAIL because the count buffer is unbounded and counted put allocates
instead of returning a status.

**Step 3: Add bounded count primitives**

Implement constants and helpers near `countOf`:

```ts
export const MAX_VIM_COUNT = 2_147_483_647;
export const MAX_COUNTED_INSERT_CODE_UNITS = 4 * 1024 * 1024;

function appendCountDigit(buffer: string, digit: string): string {
	const current = buffer ? Number(buffer) : 0;
	if (current >= MAX_VIM_COUNT) return buffer;
	const next = Math.min(MAX_VIM_COUNT, current * 10 + Number(digit));
	return String(next);
}

function multiplyCounts(left: number, right: number): number {
	if (left >= MAX_VIM_COUNT || right >= MAX_VIM_COUNT) return MAX_VIM_COUNT;
	if (left > Math.floor(MAX_VIM_COUNT / right)) return MAX_VIM_COUNT;
	return Math.max(1, left * right);
}
```

Route both normal and visual count capture through one helper. Append the key to
`pendingKeys` only when the saturated count string changes. Replace every raw
`operatorCount * countOf(state)` with `multiplyCounts`.

Extend `EditorTransition` with `readonly status?: string`. Before
`String.repeat`, detect an explicit count with `state.countBuffer !== ""` and
compare without overflowing:

```ts
const tooLarge = state.countBuffer !== "" &&
	count > Math.floor(MAX_COUNTED_INSERT_CODE_UNITS / state.register.length);
if (tooLarge) {
	return { state: cleanPending(state), status: "Vim count too large" };
}
```

Do not push undo history, change the register, or record a dot recipe on
rejection.

**Step 4: Run all count/put tests**

Run:

```bash
timeout 60s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "count|put|paste"
```

Expected: PASS, including `10000000000p`, with no large allocation.

### Task 2: Bound Motion Work With One Grapheme Index

**Files:**
- Modify: `src/tui/components/vim-editor-core.ts:74-181,241-325,612-713,865-1044,1147-1262`
- Test: `src/__tests__/tui/vim-editor-core.test.ts:106-149,240-370,372-416`

**Step 1: Add failing termination regressions**

Add direct regressions for huge counts across all formerly raw-loop paths:

```ts
const CASES = ["w", "b", "e", "ge", "x", "X", "s", "l", "h", "~"];
for (const command of CASES) {
	test(`huge count terminates for ${command}`, () => {
		const state = keys(normal("one two 😀 three", 0), `10000000000${command}`);
		expect(state.cursor).toBeGreaterThanOrEqual(0);
		expect(state.cursor).toBeLessThanOrEqual(state.value.length);
	});
}
```

Cover `d10000000000w`, `10000000000dw`, counted find, replace, and a `cw`
sequence. Assert semantic end states, not elapsed milliseconds.

**Step 2: Verify the original hang under a process timeout**

Run:

```bash
timeout 10s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "huge count terminates for w"
```

Expected before the fix: exit status 124 because `repeatMotion` does not stop at
the fixed point.

**Step 3: Build and reuse one indexed text view per counted operation**

Change grapheme lookup helpers to accept a precomputed `readonly Grapheme[]`.
Use binary search in `graphemeIndexAt` and indexed previous/next helpers. The
shape should be:

```ts
function graphemeIndexAt(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0) return -1;
	let low = 0;
	let high = gs.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if (gs[middle].start <= offset) low = middle;
		else high = middle - 1;
	}
	return low;
}

function repeatMotion(
	value: string,
	cursor: number,
	count: number,
	motion: (gs: readonly Grapheme[], offset: number) => number,
): number {
	const gs = graphemes(value);
	let target = cursor;
	const steps = Math.min(count, gs.length + 1);
	for (let i = 0; i < steps; i++) {
		const next = motion(gs, target);
		if (next === target) break;
		target = next;
	}
	return target;
}
```

Word motion callbacks must use the supplied index instead of calling
`Intl.Segmenter` again. Across a repeated word motion, source graphemes are
segmented once and scanned only toward the target. Replace `x`, `X`, `s`, and
operator `l` loops with clamped indexed endpoint lookup. Keep find, replace, and
case-toggle loops bounded by their already-created grapheme arrays.

**Step 4: Run the bounded-motion tests**

Run:

```bash
timeout 60s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "motions and counts|huge count|find, replace"
```

Expected: PASS; the original `10000000000w` case completes within the command
timeout and reaches the final fixed point.

### Task 3: Add Rendered-Row `gg` And `G`

**Files:**
- Modify: `src/tui/components/vim-editor-core.ts:320-359,654-713,865-1044,1082-1283`
- Test: `src/__tests__/tui/vim-editor-core.test.ts:31-238,714-819`

**Step 1: Add failing jump-motion tables**

Use hard-newline and width-4 wrapped fixtures. Cover:

- `gg` first row and `G` last row
- `2gg`, `2G`, and out-of-range counts
- row-start landing from a nonzero display column
- empty input and blank hard rows
- rows beginning with emoji, combining clusters, and CJK
- `vgg`, `vG`, `Vgg`, and `VG`
- `dG`, `dgg`, `yG`, `ygg`, `cG`, and `cgg`
- operator counts before and after the operator
- separator behavior when ranges reach the first or final hard row

Use real shifted input for `G`:

```ts
{ name: "g", sequence: "G", shift: true }
```

**Step 2: Run jump tests to verify red**

Run:

```bash
timeout 30s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "gg and G|jump operators"
```

Expected: FAIL because `gg` is rejected and `G` is currently a no-op.

**Step 3: Implement one row-target resolver**

Add a pure helper that distinguishes default targets from explicit counts:

```ts
function jumpRowStart(
	layout: CellLayout,
	count: number,
	hasCount: boolean,
	defaultRow: "first" | "last",
): number {
	const row = hasCount
		? Math.min(layout.rowCount - 1, Math.max(0, count - 1))
		: defaultRow === "first" ? 0 : layout.rowCount - 1;
	return layout.rows[row].start;
}
```

Teach normal pending `g` to accept `gg` without disturbing `ge`. Add direct
`G`. Add a visual pending state for the second `g`, while `G` jumps directly.
For operators, let `d`/`c`/`y` followed by `g` await the second `g`, and let
`G` resolve immediately. Compose counts with `multiplyCounts`.

Use `layout.rowIndexAt` to order current/target rows. Delete uses
`hardRowDeleteRange`; change and yank use the existing row-content convention.
All jumps land on `layout.rows[targetRow].start` and then pass through the
normal grapheme clamp.

**Step 4: Run core jump and separator suites**

Run:

```bash
timeout 60s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "gg and G|jump operators|hard-newline linewise"
```

Expected: PASS.

### Task 4: Move Insert Selection And Reconciliation Into The Core

**Files:**
- Modify: `src/tui/components/vim-editor-core.ts:22-72,103-181,361-438,733-863,1285-1340`
- Modify: `src/tui/components/VimInput.tsx:345-541,570-695,821-895,1013-1166,1229-1241`
- Test: `src/__tests__/tui/vim-editor-core.test.ts:240-416`
- Test: `src/__tests__/tui/vim-input-interaction.test.tsx:157-358,435-635,837-930,1068-1284`

**Step 1: Add failing pure-core insert and reconciliation tests**

Add `insertAnchor: number | null` to the expected public state contract and
write tests for:

- Shift+Left/Right/Home/End/Up/Down extending a selection
- typing, bracketed paste, Backspace, and Delete replacing that selection
- Ctrl/Alt word movement and deletion over emoji and combining clusters
- Ctrl+A/E/H/D/W/U/K and wrapped-row Up/Down parity
- undo after an externally reconciled replacement restores the old value
- a parent echo is a no-op and does not add history
- external replacement clears count/operator/visual/insert/Ex pending state
- toggling Vim off and on preserves cursor, register, undo, and redo

Export two pure synchronization helpers:

```ts
reconcileEditorValue(state: EditorState, value: string): EditorState
setEditorVimEnabled(state: EditorState, enabled: boolean): EditorState
```

**Step 2: Verify the new core behavior is red**

Run:

```bash
timeout 60s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "insert selection|external value|Vim toggle"
```

Expected: FAIL because selection and reconciliation are component-owned.

**Step 3: Extend snapshots and insert transitions**

Add `insertAnchor` to `EditorState` and ensure `snapshot`, `restore`,
`cleanPending`, mode exits, undo, and redo cannot retain a stale anchor. Add
selection range/collapse helpers that clamp endpoints through the precomputed
grapheme index.

Pass `CellLayout` into `transitionInsert`. Move the live insert key behavior
from `VimInput` into this function, preserving composer/note Enter behavior and
the explicit `paste` marker. Keep insert word-boundary semantics but implement
them over graphemes, not UTF-16 code units.

`reconcileEditorValue` must:

- return the same state when values match
- push exactly one bounded snapshot for a genuine replacement
- clear redo and pending command/selection state
- preserve register, last change, profile, and current mode
- place an insert cursor at the new value end and a normal cursor on its last
  grapheme
- initialize a fresh insert session after replacement so later typing remains
  one undo unit

`setEditorVimEnabled(false)` enters insert presentation without recreating the
state. Re-enabling preserves the same core object/history and leaves it in
insert mode.

**Step 4: Rewire controlled updates and status publication**

In `VimInput`, retain `pendingInputValue` acknowledgement tracking. Parent
echoes leave `editorState` untouched; differing values call
`reconcileEditorValue`. The Vim toggle effect calls `setEditorVimEnabled`
instead of `createEditorState`. Publish `result.status` through
`setStatusMessage`.

Route every Vim insert key to `transitionEditor` except adapter-owned Ctrl+S,
Ctrl+V clipboard acquisition, overlay guards, and plain-mode Escape. Route
bracketed and clipboard paste through the same paste-marked core transition,
including active insert selections.

**Step 5: Run core and interaction tests**

Run:

```bash
timeout 120s bun test src/__tests__/tui/vim-editor-core.test.ts src/__tests__/tui/vim-input-interaction.test.tsx
```

Expected: PASS with no unhandled rejection or OpenTUI teardown warning.

### Task 5: Remove The Duplicate VimInput State Machine

**Files:**
- Modify: `src/tui/components/VimInput.tsx:81-262,296-339,345-426,487-819,896-1226,1250-1446`
- Modify: `src/__tests__/tui/vim-input.test.ts:43-150`
- Test: `src/__tests__/tui/vim-input-interaction.test.tsx:257-434`

**Step 1: Add adapter contract regressions**

Add rendered tests for:

- Kitty Shift+G reaching the last rendered row and continued editing there
- `gg`, `vG`, and `dG` through real OpenTUI key events
- a huge count command returning control so the following valid key works
- counted put showing `Vim count too large` and accepting the next command
- combined pending display (`3f`, `2d3`, `4g`)
- emoji Shift-selection replacement in both plain and Vim insert modes
- external replacement and mode-toggle history preservation through `u`

Move any still-valid `resolveObject` and word-command expectations from
`vim-input.test.ts` to the core suite before deleting their duplicate exports.
Keep tests for `moveAcrossLines`, `wrapText`, and paste normalization.

**Step 2: Run adapter tests to verify red where behavior is missing**

Run:

```bash
timeout 90s bun test src/__tests__/tui/vim-input-interaction.test.tsx src/__tests__/tui/vim-input.test.ts
```

Expected: new `G`, status, display, Unicode, or history assertions fail before
the cleanup is complete; existing behavior remains green.

**Step 3: Make editor state authoritative**

Replace mirrored mode/cursor/visual/register/command/selection signals with
accessors derived from `editorState`. Keep signals only for component concerns
such as measured width. Compute the pending display from core fields, including
the captured operator prefix and current suffix count.

Delete:

- component text-object and normal-motion helpers used only by dead paths
- `deleteRange`, `yank`, `paste`, `applyObject`, and `processCommandBuffer`
- the unreachable normal and visual switches after the core dispatch returns
- code-unit insert delete/move helpers replaced by core transitions

Keep profile paste normalization, `moveAcrossLines` only if plain-mode layout
still consumes it, clipboard I/O, save/close handling, overlay ownership,
focus registration, and rendering.

**Step 4: Run all shared-editor integration suites**

Run:

```bash
timeout 180s bun test src/__tests__/tui/vim-input.test.ts src/__tests__/tui/vim-input-layout.test.ts src/__tests__/tui/vim-input-interaction.test.tsx src/__tests__/tui/learn-note-editor-interaction.test.tsx src/__tests__/tui/vault-note-editor-interaction.test.tsx src/__tests__/tui/snapshot-note-editor-interaction.test.tsx src/__tests__/tui/global-interrupt-keys.test.ts src/__tests__/tui/session.test.ts
```

Expected: PASS with no warnings.

### Task 6: Add Deterministic State-Machine Coverage

**Files:**
- Modify: `src/__tests__/tui/vim-editor-core.test.ts`
- Reuse: `src/__tests__/utils/sim.ts`

**Step 1: Add reusable invariant assertions**

Build a boundary set once per assertion with `Intl.Segmenter`. Check after each
transition:

```ts
expect(state.cursor).toBeGreaterThanOrEqual(0);
expect(state.cursor).toBeLessThanOrEqual(state.value.length);
expect(boundaries.has(state.cursor)).toBe(true);
if (state.visualAnchor !== null) expect(boundaries.has(state.visualAnchor)).toBe(true);
if (state.insertAnchor !== null) expect(boundaries.has(state.insertAnchor)).toBe(true);
expect(state.countBuffer.length).toBeLessThanOrEqual(10);
expect(state.operatorCount).toBeLessThanOrEqual(MAX_VIM_COUNT);
expect(state.undoStack.length).toBeLessThanOrEqual(100);
expect(state.redoStack.length).toBeLessThanOrEqual(100);
expect(hasLoneSurrogate(state.value)).toBe(false);
```

Also assert that each `CellLayout` row has ordered source bounds and starts/ends
on grapheme boundaries.

**Step 2: Add fixed-seed transition sequences**

Use `mulberry32` and `seededInt` with seeds `1`, `20260826`, and `2147483647`.
Run 4,000 transitions per seed over a mode-aware alphabet containing counts,
motions, operators, find/replace, paste, undo/redo, dot, visual modes, insert
editing, Unicode text, and occasional external reconciliation. Inject fixed
long digit runs and `10000000000` commands rather than asking the PRNG to reach
them.

Each seed is a separate test with a 5-second Bun test timeout so its name is in
the failure. Keep generated values capped; this suite tests state transitions,
not large-document throughput.

**Step 3: Run the adversarial suite**

Run:

```bash
timeout 60s bun test src/__tests__/tui/vim-editor-core.test.ts --test-name-pattern "state-machine invariants"
```

Expected: PASS for all three printed seeds.

### Task 7: Update User-Facing Contracts

**Files:**
- Modify: `src/tui/components/HelpOverlay.tsx:98-116`
- Test: `src/__tests__/tui/help-overlay.test.ts:82-93`
- Modify: `docs/reference/keybindings.md:189-211`
- Modify: `docs/api/chat-api.md:114-126`
- Modify: `CHANGELOG.md:7-9`

**Step 1: Add a failing help contract assertion**

Require the Vim help group to contain `gg / G`, rendered-row targeting, and the
bounded count/put wording without weakening the existing text-object contract.

**Step 2: Verify red**

Run:

```bash
timeout 30s bun test src/__tests__/tui/help-overlay.test.ts
```

Expected: FAIL because the jump row and limit are not documented.

**Step 3: Update help, reference, API, and changelog**

Document:

- `gg` / `G` and one-based counted rendered-row targets
- visual and `d`/`c`/`y` jump forms
- count saturation at `2_147_483_647`
- atomic rejection of explicit counted puts above 4 MiB of UTF-16 text
- uncounted register puts retaining existing behavior

Add a concise `### Fixed` entry under `[Unreleased]` rather than editing an old
release section.

**Step 4: Run the help contract**

Run:

```bash
timeout 30s bun test src/__tests__/tui/help-overlay.test.ts
```

Expected: PASS.

### Task 8: Independent Review And Repository Verification

**Files:**
- Review all changed files only; do not alter unrelated dirty files.

**Step 1: Dispatch three read-only reviewers in parallel**

Request separate reports for:

1. count/allocation/complexity safety, including all raw loops and replay paths
2. Vim `gg`/`G`, visual/operator, row-separator, and Unicode semantics
3. Solid/OpenTUI controlled-state, history, clipboard, overlay, and teardown behavior

Apply only confirmed fixes, using a failing regression first for every behavior
change.

**Step 2: Run focused verification**

Run:

```bash
timeout 300s bun test src/__tests__/tui/vim-editor-core.test.ts src/__tests__/tui/vim-input-layout.test.ts src/__tests__/tui/vim-input.test.ts src/__tests__/tui/vim-input-interaction.test.tsx src/__tests__/tui/help-overlay.test.ts
```

Expected: PASS, zero failures and zero warnings.

**Step 3: Run static checks in parallel**

Run separately:

```bash
timeout 180s bun run typecheck
timeout 180s bun run lint
timeout 30s git diff --check
```

Expected: all exit 0.

**Step 4: Run the complete suite once**

Run:

```bash
timeout 600s bun test
```

Expected: all tests pass with no OpenTUI listener, teardown, or TreeSitter
warnings.

**Step 5: Run the production build once**

Run:

```bash
timeout 300s bun run build
```

Expected: exit 0. Do not commit generated binaries or unrelated worktree
changes.

**Step 6: Inspect the final worktree**

Run:

```bash
timeout 30s git status --short
timeout 30s git diff --stat
timeout 30s git diff -- src/tui/components/vim-editor-core.ts src/tui/components/VimInput.tsx src/__tests__/tui/vim-editor-core.test.ts src/__tests__/tui/vim-input.test.ts src/__tests__/tui/vim-input-interaction.test.tsx src/tui/components/HelpOverlay.tsx src/__tests__/tui/help-overlay.test.ts docs/reference/keybindings.md docs/api/chat-api.md CHANGELOG.md docs/plans/2026-08-26-vim-editor-hardening-design.md docs/plans/2026-08-26-vim-editor-hardening.md
```

Expected: only intended Vim hardening/docs plus the pre-existing warning fixes
are present; no generated build artifacts are staged.
