# Shared Vim Note Editor Design

## Goal

Make the documented Vim text objects work through real terminal key events and
use the same editor in every user-editable note surface. Chat remains a
single-prompt composer; Learn, Vault, and design snapshot notes become
multiline editors.

## Chosen Approach

Keep `vim-editor-core.ts` as the pure state machine and generalize `VimInput`
into the shared rendering and input adapter. This avoids separate keymaps in
each screen. Extending the existing conditional delimiter resolver would keep
its nesting and cursor bugs; embedding an external editor would add process,
focus, and portability costs that are unnecessary for this supported subset.

## Text Objects

One pure resolver returns half-open source ranges for:

- `iw` / `aw` and `iW` / `aW`
- `i(`/`a(`, `i)`/`a)`, and `ib`/`ab`
- `i[`/`a[` and `i]`/`a]`
- `i{`/`a{`, `i}`/`a}`, and `iB`/`aB`
- `i<`/`a<` and `i>`/`a>`
- `i"`/`a"`, `i'`/`a'`, and backtick quote objects

The resolver prefers the smallest balanced pair containing the cursor and then
the nearest valid pair, matching the useful one-line Neovim behavior before,
inside, and after delimiters. Pair matching handles nesting. Quote matching
ignores escaped delimiters. The same range feeds `c`, `d`, `y`, and visual
selection, so `ci(`, `da{`, `yi"`, `vi[`, and `vaW` cannot diverge.

## Shared Editor Modes

`VimInput` gains an explicit editor profile:

- `composer`: one logical line, pasted newlines fold to spaces, Enter submits.
- `note`: multiline, Enter inserts a newline, Ctrl+S saves.

Normal-mode `:` opens a local Ex command line in note editors. Supported
commands are `:w`, `:q`, `:q!`, and `:wq`. `:q` refuses to close a dirty editor;
`:q!` discards; `:wq` saves then closes. Escape and Ctrl+C return insert or
visual mode to normal without closing the editor.

`CellLayout` treats source newlines as hard row boundaries while retaining
grapheme-safe terminal-cell wrapping and source-offset mappings.

## Vim Preference And Clipboard

Replace chat-only `chatVimMode` with one persisted editor preference restored
from `session.json`. `Alt+V` toggles it globally, Settings exposes the same
switch, and all VIM/INS chips update it. `Ctrl+V` reads the system clipboard via
native platform helpers and inserts at the cursor or replaces the active
selection. Bracketed terminal paste continues to use `usePaste`.

## Note Surfaces

- Learn: replace the native input with the shared note editor and retain the
  existing anchored-note JSON storage.
- Vault: add an edit action to the selected polar details and persist through
  `updatePolarMeta`.
- Design snapshots: add note editing in the gallery and comparison views. A
  metadata update writes the snapshot sidecar and commits that update in the
  snapshot repository so version history remains intact.

Editors hosted inside overlays explicitly own keyboard input while mounted;
the existing overlay guard remains the default for other `VimInput` uses.

## Testing

Use table-driven pure-core tests for every operator, inner/around object,
alias, nesting case, quote escape, cursor location, and Kitty shifted-key
shape. Add rendered interaction tests for visual objects, multiline movement,
Ctrl+V paste, Alt+V, Ctrl+S, Ex commands, and each note surface's save/discard
flow. Session, Vault, Learn note, and snapshot persistence receive focused
regressions before full typecheck, lint, build, and test verification.
