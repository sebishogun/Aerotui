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
