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

A few components with genuinely custom routing (CommandMode, TutorialOverlay, VimInput,
chat/MCP views) self-gate; the self-gating overlays not in the registry (globalSearch,
modelPalette, tutorialList) are still covered by `isAnyOverlayOpen()`.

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

The last session is restored from `~/.aerotui/session.json` (last tab, selected airfoil
by name, analysis settings). First run preselects NACA 2412 so `a`/`p` work immediately;
selecting an airfoil auto-runs a cheap single point so the Results panel is never empty.
The status bar shows an engine chip: the configured engine → the real `source` of the
last result (green = neuralfoil/xfoil, amber = analytical fallback).
