# AeroTUI - Airfoil Analysis TUI Application

## Overview

**AeroTUI** is a Terminal User Interface (TUI) application for aerodynamic analysis and airfoil design. Built with TypeScript/SolidJS on the OpenTUI framework.

- **Runtime:** Bun
- **UI Framework:** OpenTUI + SolidJS
- **Version:** 0.1.0

---

## Project Structure

```
src/
├── index.tsx                    # Entry point
├── tui/                         # Terminal UI layer
│   ├── App.tsx                  # Main app, global keyboard handling
│   ├── stores/appStore.ts       # SolidJS state management
│   ├── components/              # Reusable components
│   │   ├── Layout.tsx           # 3-panel layout system
│   │   ├── AirfoilBrowser.tsx   # Airfoil search/selection
│   │   ├── HelpOverlay.tsx      # Keybindings reference
│   │   ├── SettingsOverlay.tsx  # Analysis settings
│   │   └── CommandPalette.tsx   # Command execution
│   └── tabs/                    # Tab-specific views
│       ├── AirfoilsTab.tsx      # Browse & preview airfoils
│       ├── DesignTab.tsx        # GDES-like geometry modification
│       ├── VaultTab.tsx         # Polar storage & history
│       └── GitTab.tsx           # Git/lazygit integration
├── core/                        # Core domain logic
│   ├── types.ts                 # All TypeScript type definitions
│   ├── airfoil.ts               # NACA generation, Kulfan, I/O
│   ├── geometry.ts              # Geometry analysis & modification
│   ├── polar.ts                 # Polar analysis & interpolation
│   └── vault.ts                 # Polar persistence
├── analysis/                    # Aerodynamic analysis engines
│   ├── index.ts                 # Unified AnalysisService
│   ├── neuralfoil/              # ML-based fast analysis
│   │   ├── engine.ts            # Pure TypeScript implementation
│   │   └── python-bridge.ts     # Python NeuralFoil bridge
│   ├── xfoil/                   # XFOIL integration
│   │   ├── wrapper.ts           # XFOIL subprocess wrapper
│   │   └── pool.ts              # Parallel analysis pool
│   ├── validation.ts            # Result validation
│   └── stall-detection.ts       # Stall characteristics
├── visualization/               # Rendering & graphics
│   ├── airfoil-renderer.ts      # ASCII/Unicode airfoil display
│   ├── xfoil-graphics.ts        # Persistent XFOIL X11 windows
│   └── ascii-charts.ts          # ASCII polar plots
├── mcp/server.ts                # MCP server for AI agents
└── cli/                         # Command-line interface
```

---

## Layout Architecture

3-panel lazygit-style layout:
```
┌─────────────────────────────────────────┐
│              Tab Bar                     │
├──────────┬──────────────┬───────────────┤
│  Browser │     Main     │   Results     │
│   (25%)  │    (50%)     │    (25%)      │
├──────────┴──────────────┴───────────────┤
│            Status Bar                    │
└─────────────────────────────────────────┘
```

---

## Keyboard Shortcuts

### Global
| Key | Action |
|-----|--------|
| `1-6` | Switch tabs (Airfoils, Analysis, Design, Vault, Git, Chat) |
| `Tab` / `Shift+Tab` | Cycle tabs |
| `h` / `l` | Focus left/right panel |
| `?` | Help overlay |
| `Ctrl+s` | Settings overlay |
| `Ctrl+p` | Command palette |
| `q` / `Ctrl+c` | Quit |

### Navigation (vim-style)
| Key | Action |
|-----|--------|
| `j` / `↓` | Move down |
| `k` / `↑` | Move up |
| `g` | Jump to top |
| `G` | Jump to bottom |
| `/` | Search mode |
| `Enter` | Select |

### Analysis
| Key | Action |
|-----|--------|
| `a` | Quick analyze |
| `p` | Generate polar + XFOIL graphics |
| `v` | Toggle viscous mode |
| `n` | NeuralFoil engine |
| `x` | XFOIL engine |

### XFOIL Graphics
| Key | Action |
|-----|--------|
| `Shift+O` | Geometry window |
| `Shift+C` | Cp distribution |
| `Shift+P` | Polar plots |

### Settings Overlay (Ctrl+s)
| Key | Action |
|-----|--------|
| `Tab` | Switch sections |
| `j` / `k` | Adjust values |
| `h` / `l` | Switch fields (alpha range) |
| `Enter` | Apply |

---

## Analysis Engines

| Engine | Speed | Fidelity | Notes |
|--------|-------|----------|-------|
| **NeuralFoil** | ~1ms | Good | Pure TS, always converges |
| **XFOIL** | 50-500ms | High | Panel method + viscous BL |
| **Auto** | - | - | Selects best engine |

---

## Analysis Settings

| Setting | Default | Range |
|---------|---------|-------|
| Reynolds | 1M | 50k - 9M |
| Alpha Min | -5° | -20° to +20° |
| Alpha Max | 15° | -20° to +25° |
| Alpha Step | 1° | 0.25° to 5° |
| Mach | 0.0 | 0.0 - 0.9 |
| N-crit | 9 | 1 - 14 |

---

## Design Tab (GDES-like)

| Slider | Type | Range |
|--------|------|-------|
| TFAC t/c | thickness_scale | 0.5x - 2.0x |
| TFAC camber | camber_scale | 0.0x - 3.0x |
| TSET t/c | thickness_set | 4% - 25% |
| FLAP | deflection | -25° to +25° |
| TGAP | trailing_edge_gap | 0% - 2% |
| LERA | leading_edge_radius | 0% - 1% |
| Rotation | rotation | -20° to +20° |

---

## State Management Pattern

### CRITICAL: Overlay Keyboard Guard Pattern

**Every component with `useKeyboard` MUST check for ALL overlay states at the start of the handler to prevent keyboard events from leaking through to underlying views.**

```typescript
useKeyboard((key) => {
  // REQUIRED: Block when ANY overlay/modal is open
  if (
    state.commandModeOpen ||      // Command mode (:)
    state.commandPaletteOpen ||   // Command palette (Ctrl+P)
    state.settingsOpen ||         // Settings overlay (Ctrl+S)
    state.helpOpen ||             // Help overlay (?)
    state.exportOpen              // Export dialog (e)
  ) return;

  // Rest of keyboard handling...
});
```

**Why this matters:**
- Multiple components can have `useKeyboard` hooks
- ALL hooks receive ALL key events
- Without this guard, pressing `j` in command mode would ALSO move the airfoil browser
- This is a persistent architectural issue - ALWAYS add this guard

**When adding new overlays:**
1. Add a new boolean to `AppState` in `src/core/types.ts`
2. Add the state check to ALL `useKeyboard` handlers across the codebase
3. Update the guard in `App.tsx` global handler too

**Files that need the guard updated when adding overlays:**
- `src/tui/App.tsx` (global keyboard handler)
- `src/tui/components/AirfoilBrowser.tsx`
- `src/tui/tabs/AirfoilsTab.tsx`
- `src/tui/tabs/DesignTab.tsx` (2 handlers)
- `src/tui/tabs/VaultTab.tsx` (2 handlers)
- `src/tui/tabs/GitTab.tsx` (2 handlers)

---

## Running

```bash
bun run dev              # Development
bun run src/index.tsx    # Production
bun run src/mcp/server.ts # MCP Server
```

---

---

# OpenTUI Framework - Comprehensive Summary

## Overview

**OpenTUI** is a TypeScript library for building Terminal User Interfaces (TUIs), created by [SST](https://github.com/sst/opentui). It's the foundational TUI framework for [opencode](https://opencode.ai) and [terminal.shop](https://terminal.shop).

**Installation Locations on this machine:**
- **Source Repository:** `/home/sebishogun/opentui`
- **Learning Project:** `/home/sebishogun/opentui-ts-learning`
- **Go Module Cache:** `/home/sebishogun/go/pkg/mod/github.com/sst/opentui@v0.1.60`
- **System Library:** `/usr/local/lib/libopentui.so`

---

## Architecture & Packages

| Package | Description |
|---------|-------------|
| `@opentui/core` | Core library with imperative API and all primitives |
| `@opentui/solid` | SolidJS reconciler (recommended for reactive UIs) |
| `@opentui/react` | React reconciler |
| `@opentui/vue` | Vue reconciler (unmaintained) |
| `@opentui/go` | Go bindings (unmaintained) |

---

## Core Concepts

### 1. Renderer (`CliRenderer`)
The heart of OpenTUI - manages terminal output, input events, and rendering loop.

```typescript
import { createCliRenderer } from "@opentui/core"

const renderer = await createCliRenderer({
  exitOnCtrlC: true,
  targetFps: 60,
})
renderer.start()  // Live mode with FPS cap
// OR
renderer.auto()   // Re-render only on changes
```

### 2. Renderables (Building Blocks)
Hierarchical objects that can be positioned, styled, and nested. Uses **Yoga layout engine** (CSS Flexbox-style).

**Available Renderables:**
- `TextRenderable` - Styled text with colors, attributes
- `BoxRenderable` - Container with borders, backgrounds, layout
- `InputRenderable` - Text input with cursor, placeholder, focus states
- `SelectRenderable` - List selection with keyboard navigation
- `TabSelectRenderable` - Horizontal tab selection
- `ScrollBoxRenderable` - Scrollable container
- `ASCIIFontRenderable` - ASCII art text with multiple fonts
- `FrameBufferRenderable` - Low-level rendering surface
- `CodeRenderable` - Syntax-highlighted code
- `LineNumberRenderable` - Code with line numbers and diagnostics
- `DiffRenderable` - Unified/split diff viewer
- `TextareaRenderable` - Multi-line text editor
- `SliderRenderable` - Interactive sliders

### 3. Constructs (VNodes)
Declarative component composition (similar to React/Solid components but as constructors):

```typescript
import { Text, Box } from "@opentui/core"

const myBox = Box({
  border: true,
  padding: 2,
  children: [
    Text({ content: "Hello, OpenTUI!" })
  ]
})
```

---

## Layout System (Yoga/Flexbox)

```typescript
const container = new BoxRenderable(renderer, {
  flexDirection: "row",      // or "column"
  justifyContent: "space-between",
  alignItems: "center",
  width: "100%",
  height: 10,
  padding: 2,
  margin: 1,
  flexGrow: 1,
  gap: 1,
})
```

---

## Keyboard Navigation (lazygit/lazydocker-style)

OpenTUI has built-in keyboard handling with customizable key bindings:

```typescript
// Default SelectRenderable keybindings:
const defaultSelectKeybindings = [
  { name: "up", action: "move-up" },
  { name: "k", action: "move-up" },        // vim-style
  { name: "down", action: "move-down" },
  { name: "j", action: "move-down" },      // vim-style
  { name: "up", shift: true, action: "move-up-fast" },
  { name: "down", shift: true, action: "move-down-fast" },
  { name: "return", action: "select-current" },
]

// Custom key handling:
renderer.keyInput.on("keypress", (key: KeyEvent) => {
  if (key.name === "escape") { /* ... */ }
  if (key.ctrl && key.name === "c") { /* ... */ }
  if (key.shift && key.name === "tab") { /* ... */ }
})
```

---

## List View with Search (Filter List Pattern)

**Core Implementation (`SelectRenderable`):**
```typescript
import { SelectRenderable, SelectRenderableEvents } from "@opentui/core"

const menu = new SelectRenderable(renderer, {
  options: [
    { name: "Option 1", description: "Description 1", value: "opt1" },
    { name: "Option 2", description: "Description 2", value: "opt2" },
  ],
  showScrollIndicator: true,
  showDescription: true,
  wrapSelection: true,          // Wrap around at edges
  fastScrollStep: 5,            // Shift+up/down jump
})

menu.on(SelectRenderableEvents.ITEM_SELECTED, (index, option) => {
  console.log("Selected:", option.name)
})
menu.on(SelectRenderableEvents.SELECTION_CHANGED, (index, option) => {
  console.log("Navigated to:", option.name)
})
menu.focus()
```

**SolidJS Filter List Pattern:**
```tsx
import { render } from "@opentui/solid"
import { createSignal, For } from "solid-js"

const FilterList = () => {
  const [filter, setFilter] = createSignal("")
  const items = ["Apple", "Banana", "Cherry", "Date"]
  
  const filteredItems = () => {
    const f = filter().toLowerCase()
    return items.filter(item => item.toLowerCase().includes(f))
  }

  return (
    <box border flexDirection="column">
      <box border height={3}>
        <input focused placeholder="Type to filter..." onInput={setFilter} />
      </box>
      <box flexDirection="column">
        <For each={filteredItems()}>
          {(item) => <text>{item}</text>}
        </For>
      </box>
    </box>
  )
}

render(FilterList)
```

---

## Autocomplete/Search UI Pattern

From `/home/sebishogun/opentui/packages/solid/examples/components/autocomplete-demo.tsx`:

```tsx
const AutocompleteDemo = () => {
  const [inputValue, setInputValue] = createSignal("")
  const [store, setStore] = createStore({
    visible: false,
    selected: 0,
    index: 0,
  })

  const options = createMemo(() => {
    const filterText = filter().toLowerCase()
    return allOptions.filter(opt => 
      opt.display.toLowerCase().includes(filterText)
    ).slice(0, 8)
  })

  function handleKeyDown(e: KeyEvent) {
    if (store.visible) {
      if (e.name === "up") { e.preventDefault(); move(-1) }
      if (e.name === "down") { e.preventDefault(); move(1) }
      if (e.name === "escape") { e.preventDefault(); hide() }
      if (e.name === "return") { e.preventDefault(); select() }
    }
  }

  return (
    <box flexDirection="column">
      <input onInput={handleInput} onKeyDown={handleKeyDown} />
      <box visible={store.visible} position="absolute" zIndex={100} border>
        <For each={options()}>
          {(option, index) => (
            <box backgroundColor={index() === store.selected ? "#7aa2f7" : undefined}>
              <text>{option.display}</text>
            </box>
          )}
        </For>
      </box>
    </box>
  )
}
```

---

## React Integration

```tsx
import { createCliRenderer } from "@opentui/core"
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"

function App() {
  const renderer = useRenderer()
  const { width, height } = useTerminalDimensions()
  
  useKeyboard((key) => {
    if (key.name === "escape") process.exit(0)
  })

  return (
    <box flexDirection="column" border padding={2}>
      <text fg="#FFFF00">Terminal: {width}x{height}</text>
      <select
        focused
        options={[
          { name: "Option 1", description: "First option", value: "1" },
          { name: "Option 2", description: "Second option", value: "2" },
        ]}
        onChange={(index, option) => console.log("Selected:", option)}
      />
    </box>
  )
}

const renderer = await createCliRenderer()
createRoot(renderer).render(<App />)
```

---

## SolidJS Integration (Recommended)

**Setup:**
```json
// tsconfig.json
{
  "compilerOptions": {
    "jsx": "preserve",
    "jsxImportSource": "@opentui/solid"
  }
}
```

```toml
# bunfig.toml
preload = ["@opentui/solid/preload"]
```

```tsx
import { render, useKeyboard, useRenderer } from "@opentui/solid"
import { createSignal, For } from "solid-js"

const App = () => {
  const renderer = useRenderer()
  const [items] = createSignal(["Item 1", "Item 2", "Item 3"])
  
  useKeyboard((key) => {
    if (key.name === "q") renderer.stop()
  })

  return (
    <box border flexDirection="column">
      <For each={items()}>
        {(item) => <text>{item}</text>}
      </For>
    </box>
  )
}

render(App)
```

---

## Available Hooks

| Hook | Description |
|------|-------------|
| `useRenderer()` | Access the renderer instance |
| `useKeyboard(handler, options?)` | Handle keyboard events |
| `useOnResize(callback)` | Handle terminal resize |
| `useTerminalDimensions()` | Get reactive terminal dimensions |
| `useTimeline(options?)` | Create animations |

---

## Styled Text

```typescript
import { t, bold, italic, underline, fg, bg } from "@opentui/core"

const styledText = t`${bold("Important")} ${fg("#FF0000")("red")} ${bg("#00FF00")(italic("highlighted"))}`
```

---

## Running Examples

```bash
# From the opentui repo
cd /home/sebishogun/opentui/packages/core
bun run src/examples/index.ts

# Or run the learning project
cd /home/sebishogun/opentui-ts-learning
bun index.tsx
```

---

## Key Documentation Files

| File | Description |
|------|-------------|
| `/home/sebishogun/opentui/packages/core/docs/getting-started.md` | Full API guide |
| `/home/sebishogun/opentui/packages/core/docs/development.md` | Development setup |
| `/home/sebishogun/opentui/packages/core/docs/env-vars.md` | Environment variables |
| `/home/sebishogun/opentui/packages/react/README.md` | Complete React documentation with all components |
| `/home/sebishogun/opentui/packages/solid/README.md` | SolidJS setup |

---

## Key Example Files

| File | Description |
|------|-------------|
| `/home/sebishogun/opentui/packages/core/src/examples/index.ts` | Main example selector with 50+ demos |
| `/home/sebishogun/opentui/packages/core/src/examples/select-demo.ts` | SelectRenderable demo |
| `/home/sebishogun/opentui/packages/core/src/examples/input-demo.ts` | InputRenderable with focus navigation |
| `/home/sebishogun/opentui/packages/core/src/examples/scroll-example.ts` | ScrollBox with 1000 items |
| `/home/sebishogun/opentui/packages/solid/examples/components/autocomplete-demo.tsx` | Autocomplete with search |
| `/home/sebishogun/opentui/packages/solid/examples/repro-filter-list.tsx` | Filter list pattern |
| `/home/sebishogun/opentui-ts-learning/index.tsx` | Comprehensive learning tutorial |

---

## Core Source Files

| File | Description |
|------|-------------|
| `/home/sebishogun/opentui/packages/core/src/Renderable.ts` | Base Renderable class with Yoga layout |
| `/home/sebishogun/opentui/packages/core/src/renderables/Select.ts` | SelectRenderable implementation |
| `/home/sebishogun/opentui/packages/core/src/renderables/Input.ts` | InputRenderable implementation |
| `/home/sebishogun/opentui/packages/core/src/renderables/ScrollBox.ts` | ScrollBox implementation |
| `/home/sebishogun/opentui/packages/core/src/renderables/Box.ts` | BoxRenderable implementation |
