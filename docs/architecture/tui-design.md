# AeroTUI TUI Design

> The terminal UI: OpenTUI + SolidJS, a lazygit-style 3-panel layout, vim navigation,
> and one overlay registry that everything derives from. This documents how the TUI is
> structured and the two rules that keep it correct (the overlay registry and the
> responsive-graphics pattern).

## Design philosophy

- **Terminal-native, keyboard-first.** You never leave the terminal; every action has a
  key or a `:` command. Inspired by Neovim + lazygit.
- **Vim motions.** `j/k` move, `h/l` switch panels, `g/G` jump, `/` searches, `:` (or
  `Ctrl+p`) opens command mode, `?` help.
- **Reactive, fine-grained.** SolidJS signals drive updates; the store is the single
  source of truth.

## Layout

`components/Layout.tsx` renders the lazygit-style frame:

```
┌─────────────────────────────────────────┐
│               Tab Bar                    │   TabBar.tsx
├──────────┬──────────────┬────────────────┤
│  Browser │     Main     │    Results     │
│   (25%)  │    (50%)     │     (25%)      │
├──────────┴──────────────┴────────────────┤
│              Status Bar                   │   StatusBar.tsx
└─────────────────────────────────────────┘
```

Panels are sized in **definite cells** from `useTerminalDimensions` (a percentage width
on an absolutely-positioned box collapses to content width in OpenTUI — always size from
measured dimensions).

## Tabs

Eight tabs, switched with `1`–`8` (or `Tab`/`Shift+Tab`):

| Tab | Key | Content |
|-----|-----|---------|
| Airfoils | `1` | Database browser, preview, quick analysis |
| Analysis | `2` | Polar generation, results, comparison (shares the Airfoils view) |
| Design | `3` | GDES-like geometry modification, inverse design, optimization |
| VSP | `4` | OpenVSP geometry, VSPAERO, Structures (FEA) |
| CFD | `5` | OpenFOAM steady-RANS + in-terminal field viewer |
| Vault | `6` | Saved polars, history, export |
| Chat | `7` | In-app AI assistant (MCP-wired agent) |
| Git | `8` | Native diff + hunk viewer |

Tab components live in `tui/tabs/`; Analysis is a mode of the Airfoils view, not its own
file.

## Panel focus — three states

Every 3-panel view has three focus states:

1. **free** — nothing engaged; `h/l` moves the panel cursor, `1`–`8` switch tabs.
2. **focused** — a panel is highlighted.
3. **selected** — `Enter` locks navigation *into* a panel (`j/k` now drives that panel's
   list); `Esc` exits back to free.

This is a repeated requirement — new 3-panel views must implement all three.

In Help (`?`), `j/k` selects a section and `PgUp/PgDn` scrolls its keybindings.
Changing sections returns the content to the top; `Esc`, `q` or `?` closes Help.

A missing session opens the student exercise chooser before automatic analysis.
The four paths offer offline previews and lessons, explicit workspace actions,
and relevant setup choices. `:start` (alias `:exercises`) reopens it. New users
who dismiss it explore with the built-in analytical engine; existing sessions
retain their saved engine and tab. Dismissal is persisted in `session.json`,
including an unfinished first-run chooser. Agent-help prefetch waits for Chat.
The chooser owns the `exercise-chooser` keyboard scope; Setup remains above it.

`:setup [feature]` opens the shared dependency report and CFD selection flows.
Its session owns all asynchronous checks through cancellation and App shutdown.
Opening and refreshing use detection only; `v` explicitly verifies. SU2 and
OpenFOAM paths require a read-only preview before `a` can apply the exact reviewed
plan. OpenFOAM and its field-export feature share the activation/solver/Gmsh form.
Fixed actions and fields remain reachable while details/errors scroll. Setup is the
top blocking overlay; an active tutorial hides temporarily without losing its
step. See the [SU2 setup guide](../guides/su2-setup.md) and
[OpenFOAM setup guide](../guides/openfoam-setup.md).

The tutorial picker (`t`) owns the `tutorial-list` keyboard scope. `j/k` browses
every course, including locked courses and their prerequisites; Enter starts
only an unlocked course. The scroll viewport follows selection after wrapped
rows are laid out, while actions stay fixed inside the border. Selection and
close keys are consumed before mounting a tutorial or restoring base panels.

VSP status separates the desktop GUI from the Python API. Its actions follow
those capabilities: `o` launches a detected GUI, `c` offers geometry when the API
or the supported vspscript fallback is available, and `i` opens installer choices for missing components. `PgUp/PgDn`
scroll status details, including long paths and diagnostics. These keys also
work after engaging Main; `Esc` returns to view navigation.

## State management

Global state is a SolidJS store (`tui/stores/appStore.ts`): current tab, selected
airfoil, analysis settings/results, and every overlay's open/closed boolean. Types are
in `core/types.ts` (`AppState`).

### The overlay registry (one list, no exceptions)

**`BLOCKING_OVERLAYS`** (`appStore.ts`) is the ONLY list of "is a popup open?" in the
codebase. Everything that needs to know derives from it:

- keyboard guards — `useGuardedKeyboard(scope, handler)` (`hooks/useGuardedKeyboard.ts`)
  runs a handler only when its scope is the top open overlay (or `"base"` when none is);
- the graphics painters — `isAnyOverlayOpen()` clears in-terminal images under an overlay;
- the main key gate — `anyBlockingOverlayOpen()`.

Never hand-write `state.fooOpen || state.barOpen || …`. That expression used to be
copied in three places; each was missed when a new overlay landed, and each miss shipped
a real bug (keys firing under a popup, an image painting over a popup, `q` quitting from
inside a popup). A store test pins the registry.

**Adding a new overlay:**
1. Add its boolean to `AppState` (`core/types.ts`).
2. Add ONE entry to `BLOCKING_OVERLAYS` (`{ scope, isOpen: () => state.myOverlayOpen }`)
   — this enrolls it in key-blocking, painter-clearing and the main gate at once.
3. Use `useGuardedKeyboard("my-overlay", …)` in the component; handle your own `Esc`.
4. Add it to the `isAnyOverlayOpen` store test.
5. If it claims a key a global chord also uses, gate the global chord to its tabs.

A few components with custom routing (CommandMode, the active TutorialOverlay,
VimInput and chat/MCP views) self-gate. Global search, the model palette and the
tutorial picker are registered blocking overlays; a registered overlay must
check its own scope instead of rejecting every open overlay, including itself.

## Components

`tui/components/` (≈30). By role:

- **Frame:** `Layout`, `TabBar`, `StatusBar`, `OperationTimer`
- **Browsing / input:** `AirfoilBrowser`, `GlobalSearchOverlay`, `ModelPalette`,
  `VimInput`, `CommandMode`, `HelpOverlay`, `GuideOverlay`, `SettingsOverlay`
- **Analysis views:** `BLAnalysisPanel`, `InverseDesignMode`, `FigureStudio`,
  `AlphaDistEditor`, `PparOverlay`, `PointEditorOverlay`, `ExportOverlay`
- **Design:** `OptimizationPanel`, plus the design-history/compare overlays
- **VSP / FEA:** `WingDesigner`, `AircraftDesigner`, `AirfoilPickerOverlay`,
  `FeaHistoryOverlay`, `FeaExplainOverlay`
- **Graphics painters:** `KittyPlotImage`, `KittySceneImage`, `KittyWireframeImage`
- **Learn / tutorials:** `LearnOverlay`, `TutorialOverlay`

## Navigation & input

- Lists use OpenTUI `SelectRenderable` conventions (`j/k`, `Shift+j/k` fast, `Enter`).
- **Command mode** (`CommandMode.tsx`, opened by `:` / `Ctrl+p`) is the palette — it
  filters and previews as you type; commands take positional args (see
  [../reference/commands.md](../reference/commands.md)).
- **Search** (`/`) filters the focused list; the **global finder** (`Ctrl+F`,
  `GlobalSearchOverlay`) fuzzy-searches airfoils + tabs.
- Text entry uses `VimInput`.

## Graphics

In-terminal graphics (previews, plots, 3D scenes) go through the painters
(`KittyPlotImage`, `KittySceneImage`) and **must rescale/redraw on resize** — wire the
host box's `onSizeChange` → `layoutTick` and the painter's `layoutEpoch`, and size the
buffer from the measured box. This is non-negotiable; see
[rendering.md](rendering.md) for the full pattern.

## Session persistence

### CFD controls and evidence

The dedicated CFD tab renders its controls immediately and refreshes setup reports
asynchronously. `cfdControlsStore` owns settings, immutable requests, cancellation,
point/polar results and backend comparison. Changing geometry, settings or the
detected installation invalidates obsolete results. Tab changes preserve owned
work; shutdown awaits its cleanup. The separate viewer store retains only an
external `:foam` case selection and the uniform polar point budget.

`b` cycles backend, `Shift+B` compares sequentially, `r` runs a point, `p` runs a
polar, `Esc` cancels, and `i`/`u` inspect setup/recheck support. `Shift+D` opens
the shared alpha distribution editor and `Shift+S` saves CFD evidence to the
Vault. The explicitly selected tutorial uses its fixed OpenFOAM diagnostic
contract; ordinary fidelity presets require qualified support.

Results retain common convergence/support metadata, typed history tails and lazy
artifact paths. Unconverged or unqualified results remain amber. OpenFOAM fields
use `f`/`Shift+F`, with `g`/`s` overlays and engaged-main arrows for rotation.
`[`/`]` choose a comparison result for viewing/saving; `v` opens its OpenFOAM case
or SU2 VTU in ParaView. External case selection ends with `x`. Field extraction
and overlays reject late completions after case changes or unmount. Controls,
details and action hints scroll without compressing wrapped rows. Engage Main to
scroll result details, or Results to scroll action/mesh hints, using `j/k`, arrows
or `PgUp/PgDn`; blocking overlays retain keyboard ownership. Each comparison
result is persisted before the next backend starts. Manual cancellation or a later
failure keeps completed IDs with an explicit incomplete verdict; input/setup edits
and disposal suppress stale publication. Missing results have no deltas.

### Restored session

The last session is restored from `~/.aerotui/session.json` (last tab, selected airfoil
by name, analysis settings). First run preselects NACA 2412 so `a`/`p` work immediately;
selecting an airfoil auto-runs a cheap single point so the Results panel is never empty.
The status bar shows an engine chip: the configured engine → the real `source` of the
last result (green = neuralfoil/xfoil, amber = analytical fallback).


### Chat first-run setup and provider details

When no model provider is available, Main shows a scrolling setup guide instead
of engaging a nonexistent editor. Focus Main and use PgUp/PgDn to read it; Escape
leaves an engaged setup panel in one press even when Vim mode is enabled. The
header reserves each wrapped line and only shows the Vim/insert toggle when a
composer is available. Existing compose/stream/interrupt behavior is unchanged.

In Browser, Enter engages the agent/provider selector. PgUp/PgDn scrolls its
full detail text, j/k brings the chosen row into view, and Tab changes section
and returns its content to the top. Labels and versions occupy separate lines;
wrapping text does not shrink into adjacent rows. The footer retains the action
keys and paging hint. See #345 for remaining compact/populated layout acceptance.

The setup guide lists the implemented direct providers: Anthropic Claude,
Ollama, llama.cpp, LM Studio and vLLM. It gives local server commands and the
`ANTHROPIC_API_KEY` startup/restart requirement. CLI agents manage their own model
access; their available cloud choices are not direct AeroTUI provider choices
(#372). The local command references were checked against the official
[Ollama CLI](https://docs.ollama.com/cli),
[llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md),
[LM Studio server](https://lmstudio.ai/docs/developer/core/server) and
[vLLM serve](https://docs.vllm.ai/en/stable/cli/serve/) documentation on 2026-09-06.
Model installation, credentials and actual provider request acceptance remain
separate from these layout checks.


### Learn reader and figures

Learn uses a responsive navigation rail and one scrollable reading pane. Sources
follow the section's blocks, so Enter then PgUp/PgDn reaches the full references
on compact terminals too. Prose is capped at 88 columns on wide displays. The
header keeps section navigation, reading focus and close keys visible. Changing
sections starts at the new heading. The figure
viewer wraps its caption above a separate cycle/note/close control line. Long
text fallbacks support PgUp/PgDn, with the hint visible above the scroll area;
cycling figures returns that text to its start.

Figure decoding belongs to the current selection and viewer lifetime. A late
decode cannot replace a newer figure, including after close/reopen. Custom image
renderers must read their reactive inputs before the painter's 1×1 guard: actual
paints can run later in a throttled callback outside reactive tracking. Tests
drive the real Learn overlay and decode Kitty transmissions back to pixels,
alongside compact layout, paging, resize and note-editor interactions.
