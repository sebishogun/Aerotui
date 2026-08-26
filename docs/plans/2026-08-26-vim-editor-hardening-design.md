# Vim Editor Hardening Design

## Goal

Make the shared Vim editor a total, reusable state machine. No reachable key
sequence may hang the process, allocate from an unchecked count, throw through
OpenTUI's key handler, split a grapheme, or leave component state out of sync.
Add complete `gg` and `G` jump behavior across normal, visual, and operator
flows while preserving the editor's existing rendered-row model.

## Evidence

The reported failures have independent, confirmed causes:

- `10000000000w` loops on a fixed cursor because `repeatMotion` runs the raw
  count even after the motion can no longer advance.
- `10000000000p` passes the raw count to `String.repeat` and throws
  `RangeError: Out of memory`.
- composed operator and motion counts multiply without saturation and can
  become `Infinity`.
- `gg` is rejected by the pending `g` handler, which only accepts `ge`.
- shifted `G` is normalized correctly but has no normal-mode handler.
- component-owned insert selection and deletion use UTF-16 code-unit offsets,
  allowing emoji and other multi-code-unit graphemes to be split.
- controlled external updates recreate the core while leaving mirrored command
  display state stale and resetting undo history.
- unreachable normal and visual branches in `VimInput` duplicate the core with
  different semantics.

No AeroTUI or Bun native core dump and no kernel OOM event accompanied the
report. The reproduced failure is an unchecked JavaScript work/allocation path,
not a native crash.

## Chosen Approach

Keep `vim-editor-core.ts` as the sole editing state machine and make `VimInput`
an OpenTUI/Solid adapter. This removes the dual implementation rather than
patching both copies. Replacing the core with another Vim engine would add
dependency and integration risk around rendered terminal rows, grapheme cells,
note commands, controlled values, and current project behavior.

## Core State And API

The core owns:

- mode and cursor
- normal and insert selections
- pending commands and counts
- register contents
- undo, redo, and dot-repeat history
- all text insertion, deletion, replacement, paste, and motions
- reconciliation of controlled external values

`EditorState` gains explicit insert-selection state instead of relying on a
parallel Solid signal. `transitionEditor` stays pure. A transition may include
an optional status message for a recoverable rejection, but it must always
return a valid state and must not throw.

`VimInput` owns:

- OpenTUI key and paste event normalization
- asynchronous system clipboard acquisition
- rendering the core state
- publishing controlled value changes and status messages
- submit, save, and close callbacks

## Count Safety

Counts saturate at `2_147_483_647`, matching a signed 32-bit command count.
Count composition uses saturating multiplication. Once saturated, additional
digits do not grow `countBuffer` or the recorded replay recipe.

Counted work is bounded by document shape:

- repeated motions run at most `value.length + 1` steps
- motions stop immediately when the next offset equals the current offset
- direct edit loops use the same bounded motion helper or an equivalent
  data-length bound
- row operations continue to clamp arithmetically
- find, replace, and case-toggle loops remain bounded by available graphemes

Counted `p` and `P` validate allocation before calling `String.repeat`. A
count-driven insertion that would add more than 4 MiB of UTF-16 code units is
rejected atomically, pending state is cleared, and the transition publishes
`Vim count too large`. An uncounted single-register paste retains current
behavior even when the register itself is large.

## Jump Motions

The shared editor treats rendered rows as lines for `j`, `k`, `0`, `$`, `V`,
`dd`, and related commands. Jump motions use the same model:

- `gg` targets the first rendered row
- `G` targets the last rendered row
- `[count]gg` and `[count]G` target the one-based rendered row
- out-of-range counts clamp to the final row
- jumps land at the row start rather than preserving the current column

Visual `vgg` and `vG` extend the active selection to the target. Operator forms
such as `dG`, `dgg`, `yG`, and `cG` use inclusive linewise ranges and the
existing hard-row separator rules. Empty, blank, wrapped, and Unicode rows must
all produce valid source offsets.

## Unicode Invariants

All cursor and selection endpoints must be grapheme boundaries. Insert-mode
left/right movement, shifted selection, backspace, delete, word deletion,
typing, and clipboard replacement route through the core's grapheme helpers.
No transition may create a lone surrogate from valid input.

After every transition:

- `0 <= cursor <= value.length`
- cursor and selection endpoints are valid grapheme boundaries
- normal-mode cursors point at a grapheme start when text is non-empty
- count and pending buffers remain bounded and internally consistent
- valid Unicode input remains valid Unicode text

## Controlled Value Reconciliation

The component tracks values it emitted. A matching parent value is an
acknowledgement and does not recreate editor state or erase history. A differing
external value is reconciled as one undoable replacement, clears pending
commands and selections, and clamps the cursor through grapheme-aware helpers.
Toggling Vim mode changes presentation and routing only; it does not reset undo,
redo, register, or cursor state.

The mirrored command display is derived from core state. It shows count and
pending command together, so sequences such as `3f` do not display only `f`.

## Duplicate Path Removal

Remove the unreachable normal and visual switches in `VimInput` and the helper
paths used only by those switches. Keep plain-mode and component integration
helpers only where they delegate into the core or perform non-editor I/O. Tests
must target the public shared editor behavior rather than preserving dead
implementation details.

## Error Handling

Recoverable invalid or oversized commands are no-ops on text, clear pending
state, and may return a status message. `VimInput` publishes that message. The
key handler remains usable for the next command. Clipboard read failures remain
component-level status errors because clipboard I/O is outside the pure core.

## Testing

Use red-green TDD in layers:

1. Core regressions for every unbounded count consumer, count parsing and
   multiplication, counted insertion rejection, jump motions, visual/operator
   forms, wrapped and hard rows, blank rows, empty text, and Unicode.
2. Fixed-seed bounded state-machine sequences covering modes, edits, motions,
   operators, counts, paste, undo/redo, dot replay, and external reconciliation.
   Assert all core invariants after every transition.
3. OpenTUI interactions using real shifted-key shapes, huge counts, continued
   editing after rejection, emoji selection/replacement, clipboard paste,
   external updates, mode toggles, and command/status rendering.
4. Independent reviews for count/performance safety, Vim semantics, and
   component/state integration.
5. Targeted tests, typecheck, lint, full tests, and production build, each with
   an explicit timeout.

## Documentation

Update the Help overlay, `docs/reference/keybindings.md`, `docs/api/chat-api.md`,
and the changelog with the supported jump/count behavior and rejection limit.

## Non-Goals

- Full Vim compatibility beyond the currently supported command subset
- macros, marks, search commands, registers beyond the existing shared register
- changing rendered-row semantics to hard-file-line semantics
- replacing OpenTUI or the Solid adapter
