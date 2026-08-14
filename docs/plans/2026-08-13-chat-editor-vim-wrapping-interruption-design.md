# Chat Editor, Wrapping, and Interruption Design

## Goals

- Make the inline Chat editor's implemented Vim motions behave consistently.
- Expand the editor with counts, undo/redo, repeat, character-find motions, WORD motions, replace, and case toggle.
- Treat each visually wrapped row as a line for line-oriented motions and operators.
- Wrap against the composer's measured terminal-cell width and resize immediately with the panel.
- Grow the composer to at most half the main Chat panel, then scroll internally.
- Let users stop a running prompt with Escape, Ctrl+C, or a clickable Stop control.
- Preserve non-empty partial assistant output as an interrupted message.

## Editor Core

Move editing transitions into a pure editor core. It receives normalized key input and the current wrapped-row geometry, then returns the next value, cursor, mode, selection, register, command buffer, and history state. `VimInput` remains the OpenTUI event and rendering adapter.

Normalize shifted alphabetic keys from OpenTUI's `name + shift` representation before command dispatch. Support the existing commands plus shifted commands (`A`, `I`, `V`, `X`, `P`, `S`, `C`, `D`), counts, `W/B/E/ge`, `f/F/t/T` and repeat, `r`, `~`, undo/redo, and dot-repeat. All line-oriented commands use the current wrapped row, including `A`, `I`, `0`, `$`, visual-line selection, and line-end operators.

Document the supported command set and remove claims of complete Vim emulation.

## Wrapped Layout

Replace the terminal-width-minus-constant formula and 72-column cap with the measured width of the bordered text box. Track `onSizeChange` so panel and terminal resizes recalculate rows without waiting for another keystroke.

Use one layout model for wrapping, cursor placement, selection rendering, scrolling, and Vim row motions. The model tracks source UTF-16 offsets, grapheme boundaries, and terminal display-cell columns so it does not split combining sequences, emoji, or wide CJK characters.

Measure available Chat-panel height and allow the composer to grow from one row to half that height. Beyond the cap, keep the cursor row visible and show the internal scrollbar. Account for scrollbar width deterministically so it cannot cause wrap-width oscillation.

## Interruption

Route Escape in Chat, first Ctrl+C while any Chat request is active, and the clickable Stop control through one user-interruption action. Overlay Escape handling retains priority. Consume the interrupting key event so it cannot also exit Vim insert mode, release a panel, or quit.

The action captures the current partial response, invalidates late callbacks through the existing request controller, aborts the provider or subprocess, resets streaming state, and persists non-empty partial output as an assistant message marked interrupted. Empty partial output produces only an interrupted status. The original user prompt remains in history.

Lifecycle cancellation for shutdown, tab/session replacement, and clearing Chat remains a low-level discard operation. After no Chat request remains active, Ctrl+C follows the normal quit path except in an engaged Vim composer, where it returns to normal mode.

## Testing

- Pure editor tests for shifted commands, wrapped-row bounds, counts, operators, undo/redo, repeat, WORD and character-find motions.
- OpenTUI interaction tests using real parsed key events, including Shift+A.
- Geometry tests across narrow and wide panel widths, resize without typing, Unicode graphemes, and the half-height cap.
- Chat interaction tests for Escape from every Chat panel state, overlay precedence, Ctrl+C two-stage behavior, Stop clicks, partial-response persistence, and late-callback rejection.
- Existing focused suites, full typecheck, lint, full test suite, and production build.
