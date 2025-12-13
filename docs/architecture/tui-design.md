# AeroTUI TUI Design

> Documentation for the Terminal User Interface built with OpenTUI and SolidJS.

## Table of Contents

1. [Design Philosophy](#design-philosophy)
2. [Layout Architecture](#layout-architecture)
3. [Component Hierarchy](#component-hierarchy)
4. [Navigation System](#navigation-system)
5. [Search & Autocomplete](#search--autocomplete)
6. [Help System](#help-system)
7. [State Management](#state-management)
8. [Implementation Examples](#implementation-examples)

---

## Design Philosophy

AeroTUI follows the **lazygit/lazydocker** design pattern:

- **Panel-based layout**: Multiple panels visible simultaneously
- **Vim-style navigation**: j/k/h/l for movement, familiar to developers
- **Contextual actions**: Available actions shown in status bar
- **Search everywhere**: Fuzzy search in all lists
- **Help at fingertips**: `?` shows contextual help

### Key Principles

1. **Information density**: Show maximum useful data without clutter
2. **Discoverability**: New users can explore, experts can fly
3. **Keyboard-first**: Every action has a keybinding
4. **Non-blocking**: Long operations run async with progress indication
5. **Documentation-integrated**: Theory and equations available in-context

---

## Layout Architecture

### Main Layout Structure

```
┌─ AeroTUI ─────────────────────────────────────────────────────────────────┐
│ [1] Airfoils  [2] Analysis  [3] Design  [4] 3D/VSP  [5] AI Chat          │
├─────────────────────┬─────────────────────────────┬───────────────────────┤
│                     │                             │                       │
│   Left Panel        │      Center Panel           │    Right Panel        │
│   (List/Tree)       │      (Main Content)         │    (Details/Help)     │
│                     │                             │                       │
│   • Airfoil list    │   • Polar plots             │   • Quick info        │
│   • File browser    │   • Results table           │   • Parameters        │
│   • Component tree  │   • Airfoil shape           │   • Documentation     │
│                     │                             │                       │
├─────────────────────┴─────────────────────────────┴───────────────────────┤
│ Status Bar: mode indicator | hints | messages                             │
├───────────────────────────────────────────────────────────────────────────┤
│ Command Bar: > _                                                    [ESC] │
└───────────────────────────────────────────────────────────────────────────┘
```

### Panel Sizing

```typescript
// Layout configuration
const layoutConfig = {
  leftPanel: {
    width: '25%',
    minWidth: 20,
    maxWidth: 40,
    resizable: true,
  },
  centerPanel: {
    width: 'flex',  // Takes remaining space
    minWidth: 40,
  },
  rightPanel: {
    width: '25%',
    minWidth: 20,
    maxWidth: 50,
    collapsible: true,  // Can be hidden with `\`
  },
};
```

### Tab System

| Tab | Key | Content |
|-----|-----|---------|
| Airfoils | `1` | Airfoil database browser, preview, quick analysis |
| Analysis | `2` | Polar generation, results, comparison |
| Design | `3` | Geometry modification, optimization |
| 3D/VSP | `4` | OpenVSP integration, 3D models |
| AI Chat | `5` | LLM assistant, explain results |

---

## Component Hierarchy

```
App
├── TabBar
│   └── Tab (×5)
│
├── MainLayout
│   ├── LeftPanel
│   │   ├── AirfoilBrowser (Tab 1)
│   │   ├── PolarList (Tab 2)
│   │   ├── DesignTree (Tab 3)
│   │   ├── VSPGeomTree (Tab 4)
│   │   └── ChatHistory (Tab 5)
│   │
│   ├── CenterPanel
│   │   ├── AirfoilPreview (Tab 1)
│   │   ├── PolarPlot (Tab 2)
│   │   ├── DesignCanvas (Tab 3)
│   │   ├── VSPViewer (Tab 4)
│   │   └── ChatView (Tab 5)
│   │
│   └── RightPanel
│       ├── QuickInfo
│       ├── ParameterEditor
│       └── HelpView
│
├── StatusBar
│   ├── ModeIndicator
│   ├── HintBar
│   └── MessageArea
│
├── CommandBar
│   ├── CommandInput
│   └── Autocomplete
│
└── Overlays
    ├── HelpOverlay
    ├── SearchOverlay
    └── ConfirmDialog
```

---

## Navigation System

### Focus Management

```typescript
// src/tui/hooks/useNavigation.ts
import { createSignal, createEffect } from 'solid-js';
import { useKeyboard } from '@opentui/solid';

type PanelId = 'left' | 'center' | 'right';
type FocusableElement = { id: string; panel: PanelId };

export function useNavigation() {
  const [focusedPanel, setFocusedPanel] = createSignal<PanelId>('left');
  const [focusStack, setFocusStack] = createSignal<FocusableElement[]>([]);
  
  useKeyboard((key) => {
    // Panel switching
    if (key.name === 'h' && !key.ctrl) {
      movePanelFocus('left');
    } else if (key.name === 'l' && !key.ctrl) {
      movePanelFocus('right');
    }
    
    // Tab switching
    if (key.name >= '1' && key.name <= '5') {
      switchTab(parseInt(key.name));
    }
    
    // Modal/overlay handling
    if (key.name === 'escape') {
      if (focusStack().length > 0) {
        popFocus();
      }
    }
  });
  
  function movePanelFocus(direction: 'left' | 'right') {
    const panels: PanelId[] = ['left', 'center', 'right'];
    const current = panels.indexOf(focusedPanel());
    const next = direction === 'left' 
      ? Math.max(0, current - 1)
      : Math.min(panels.length - 1, current + 1);
    setFocusedPanel(panels[next]);
  }
  
  function pushFocus(element: FocusableElement) {
    setFocusStack(prev => [...prev, element]);
  }
  
  function popFocus() {
    setFocusStack(prev => prev.slice(0, -1));
  }
  
  return {
    focusedPanel,
    setFocusedPanel,
    pushFocus,
    popFocus,
    isOverlayOpen: () => focusStack().length > 0,
  };
}
```

### Keybinding Configuration

```typescript
// src/tui/config/keybindings.ts

export interface Keybinding {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  action: string;
  description: string;
  scope: 'global' | 'panel' | 'list' | 'input';
}

export const defaultKeybindings: Keybinding[] = [
  // Global
  { key: '?', action: 'show-help', description: 'Show help', scope: 'global' },
  { key: '/', action: 'search', description: 'Search', scope: 'global' },
  { key: ':', action: 'command', description: 'Command mode', scope: 'global' },
  { key: 'q', action: 'quit', description: 'Quit', scope: 'global' },
  { key: 'escape', action: 'cancel', description: 'Cancel/Close', scope: 'global' },
  
  // Tab navigation
  { key: '1', action: 'tab-1', description: 'Airfoils tab', scope: 'global' },
  { key: '2', action: 'tab-2', description: 'Analysis tab', scope: 'global' },
  { key: '3', action: 'tab-3', description: 'Design tab', scope: 'global' },
  { key: '4', action: 'tab-4', description: '3D/VSP tab', scope: 'global' },
  { key: '5', action: 'tab-5', description: 'AI Chat tab', scope: 'global' },
  
  // Panel navigation
  { key: 'h', action: 'focus-left', description: 'Focus left panel', scope: 'panel' },
  { key: 'l', action: 'focus-right', description: 'Focus right panel', scope: 'panel' },
  { key: 'tab', action: 'focus-next', description: 'Next panel', scope: 'panel' },
  { key: 'tab', shift: true, action: 'focus-prev', description: 'Previous panel', scope: 'panel' },
  
  // List navigation (vim-style)
  { key: 'j', action: 'move-down', description: 'Move down', scope: 'list' },
  { key: 'k', action: 'move-up', description: 'Move up', scope: 'list' },
  { key: 'g', action: 'go-top', description: 'Go to top', scope: 'list' },
  { key: 'G', action: 'go-bottom', description: 'Go to bottom', scope: 'list' },
  { key: 'ctrl+d', ctrl: true, action: 'page-down', description: 'Page down', scope: 'list' },
  { key: 'ctrl+u', ctrl: true, action: 'page-up', description: 'Page up', scope: 'list' },
  { key: 'return', action: 'select', description: 'Select item', scope: 'list' },
  { key: 'space', action: 'toggle', description: 'Toggle selection', scope: 'list' },
  
  // Actions
  { key: 'a', action: 'analyze', description: 'Analyze', scope: 'panel' },
  { key: 'p', action: 'polar', description: 'Generate polar', scope: 'panel' },
  { key: 'e', action: 'export', description: 'Export', scope: 'panel' },
  { key: 'v', action: 'view', description: 'Open viewer', scope: 'panel' },
  { key: 'r', action: 'refresh', description: 'Refresh', scope: 'panel' },
  { key: 'd', action: 'delete', description: 'Delete', scope: 'panel' },
  
  // View toggles
  { key: '\\', action: 'toggle-sidebar', description: 'Toggle sidebar', scope: 'global' },
  { key: 'z', action: 'zoom-panel', description: 'Zoom panel', scope: 'panel' },
];

// Allow user customization
export function loadKeybindings(): Keybinding[] {
  const userConfig = loadUserConfig();
  return mergeKeybindings(defaultKeybindings, userConfig.keybindings || []);
}
```

---

## Search & Autocomplete

### Fuzzy Search Implementation

```typescript
// src/tui/hooks/useSearch.ts
import { createSignal, createMemo } from 'solid-js';

interface SearchOptions<T> {
  items: T[];
  keys: (keyof T)[];      // Fields to search in
  maxResults?: number;
}

export function useSearch<T>(options: SearchOptions<T>) {
  const [query, setQuery] = createSignal('');
  
  const results = createMemo(() => {
    const q = query().toLowerCase();
    if (!q) return options.items.slice(0, options.maxResults || 100);
    
    // Score each item
    const scored = options.items.map(item => {
      let score = 0;
      
      for (const key of options.keys) {
        const value = String(item[key]).toLowerCase();
        
        // Exact match
        if (value === q) score += 100;
        // Starts with
        else if (value.startsWith(q)) score += 50;
        // Contains
        else if (value.includes(q)) score += 25;
        // Fuzzy match
        else if (fuzzyMatch(q, value)) score += 10;
      }
      
      return { item, score };
    });
    
    return scored
      .filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, options.maxResults || 100)
      .map(s => s.item);
  });
  
  return { query, setQuery, results };
}

function fuzzyMatch(query: string, text: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < text.length && qi < query.length; ti++) {
    if (text[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}
```

### Command Palette

```typescript
// src/tui/components/CommandPalette.tsx
import { createSignal, For, Show } from 'solid-js';
import { useSearch } from '../hooks/useSearch';

interface Command {
  id: string;
  name: string;
  description: string;
  shortcut?: string;
  action: () => void;
}

export function CommandPalette(props: { 
  commands: Command[];
  onClose: () => void;
}) {
  const { query, setQuery, results } = useSearch({
    items: props.commands,
    keys: ['name', 'description'],
    maxResults: 10,
  });
  
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  
  function handleKeyDown(e: KeyEvent) {
    if (e.name === 'up' || (e.name === 'k' && e.ctrl)) {
      e.preventDefault();
      setSelectedIndex(i => Math.max(0, i - 1));
    } else if (e.name === 'down' || (e.name === 'j' && e.ctrl)) {
      e.preventDefault();
      setSelectedIndex(i => Math.min(results().length - 1, i + 1));
    } else if (e.name === 'return') {
      const cmd = results()[selectedIndex()];
      if (cmd) {
        props.onClose();
        cmd.action();
      }
    } else if (e.name === 'escape') {
      props.onClose();
    }
  }
  
  return (
    <box
      position="absolute"
      top="20%"
      left="25%"
      width="50%"
      height="60%"
      border
      flexDirection="column"
      backgroundColor="#1a1a2e"
    >
      {/* Search input */}
      <box height={3} border padding={1}>
        <input
          focused
          placeholder="Type a command..."
          value={query()}
          onInput={(v) => {
            setQuery(v);
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
        />
      </box>
      
      {/* Results */}
      <box flexDirection="column" flexGrow={1}>
        <For each={results()}>
          {(cmd, index) => (
            <box
              height={2}
              padding={[0, 1]}
              backgroundColor={index() === selectedIndex() ? '#3498db' : undefined}
            >
              <text>{cmd.name}</text>
              <text fg="#666" marginLeft={2}>{cmd.description}</text>
              <Show when={cmd.shortcut}>
                <text fg="#888" position="absolute" right={2}>
                  {cmd.shortcut}
                </text>
              </Show>
            </box>
          )}
        </For>
      </box>
      
      {/* Hints */}
      <box height={1} padding={[0, 1]}>
        <text fg="#666">↑↓ navigate  ⏎ select  esc close</text>
      </box>
    </box>
  );
}
```

### Autocomplete for Command Bar

```typescript
// src/tui/components/Autocomplete.tsx
export function Autocomplete(props: {
  input: string;
  suggestions: string[];
  onSelect: (value: string) => void;
}) {
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  
  const filtered = createMemo(() => {
    if (!props.input) return [];
    return props.suggestions
      .filter(s => s.toLowerCase().startsWith(props.input.toLowerCase()))
      .slice(0, 8);
  });
  
  return (
    <Show when={filtered().length > 0}>
      <box
        position="absolute"
        bottom={2}
        left={0}
        width="100%"
        border
        flexDirection="column"
        backgroundColor="#2a2a3e"
        zIndex={100}
      >
        <For each={filtered()}>
          {(suggestion, index) => (
            <box
              height={1}
              padding={[0, 1]}
              backgroundColor={index() === selectedIndex() ? '#3498db' : undefined}
            >
              <text>{suggestion}</text>
            </box>
          )}
        </For>
      </box>
    </Show>
  );
}
```

---

## Help System

### Contextual Help

```typescript
// src/tui/components/HelpOverlay.tsx
import { createMemo, For } from 'solid-js';

interface HelpTopic {
  title: string;
  content: string;
  keybindings?: { key: string; action: string }[];
  equations?: { name: string; latex: string; description: string }[];
}

const helpTopics: Record<string, HelpTopic> = {
  'airfoil-browser': {
    title: 'Airfoil Browser',
    content: `
Browse and select airfoils from the UIUC database or your custom collection.

Use the search bar to filter by name. Selected airfoil is shown in the preview panel.
    `,
    keybindings: [
      { key: 'j/k', action: 'Navigate list' },
      { key: '/', action: 'Search' },
      { key: 'Enter', action: 'Select airfoil' },
      { key: 'a', action: 'Quick analyze' },
      { key: 'p', action: 'Generate polar' },
    ],
  },
  'analysis-results': {
    title: 'Analysis Results',
    content: `
Aerodynamic coefficients from the analysis:

• CL: Lift coefficient - force perpendicular to flow
• CD: Drag coefficient - force parallel to flow  
• CM: Moment coefficient - pitching moment about quarter-chord
• L/D: Lift-to-drag ratio - aerodynamic efficiency
    `,
    equations: [
      {
        name: 'Lift Coefficient',
        latex: 'C_L = \\frac{L}{\\frac{1}{2} \\rho V^2 S}',
        description: 'Dimensionless lift force',
      },
      {
        name: 'Drag Coefficient', 
        latex: 'C_D = \\frac{D}{\\frac{1}{2} \\rho V^2 S}',
        description: 'Dimensionless drag force',
      },
    ],
  },
  'reynolds-number': {
    title: 'Reynolds Number',
    content: `
The Reynolds number (Re) is a dimensionless quantity that characterizes the flow regime.

Re = (ρ × V × L) / μ = (V × L) / ν

Where:
• ρ = fluid density
• V = flow velocity
• L = characteristic length (chord)
• μ = dynamic viscosity
• ν = kinematic viscosity

Typical values:
• RC models: 50,000 - 500,000
• General aviation: 1,000,000 - 10,000,000
• Transport aircraft: 10,000,000 - 50,000,000
    `,
  },
};

export function HelpOverlay(props: { 
  context: string;
  onClose: () => void;
}) {
  const topic = createMemo(() => helpTopics[props.context] || helpTopics['general']);
  
  return (
    <box
      position="absolute"
      top="10%"
      left="15%"
      width="70%"
      height="80%"
      border
      flexDirection="column"
      backgroundColor="#1a1a2e"
    >
      {/* Header */}
      <box height={3} borderBottom padding={1}>
        <text bold fg="#3498db">{topic().title}</text>
        <text position="absolute" right={2} fg="#666">[?] Help  [q] Close</text>
      </box>
      
      {/* Content */}
      <scroll flexGrow={1} padding={1}>
        <text>{topic().content}</text>
        
        {/* Keybindings section */}
        <Show when={topic().keybindings}>
          <box marginTop={1}>
            <text bold fg="#e74c3c">Keybindings:</text>
          </box>
          <For each={topic().keybindings}>
            {(kb) => (
              <box>
                <text fg="#f1c40f" width={12}>{kb.key}</text>
                <text>{kb.action}</text>
              </box>
            )}
          </For>
        </Show>
        
        {/* Equations section */}
        <Show when={topic().equations}>
          <box marginTop={1}>
            <text bold fg="#9b59b6">Equations:</text>
          </box>
          <For each={topic().equations}>
            {(eq) => (
              <box marginTop={1} flexDirection="column">
                <text bold>{eq.name}</text>
                <text fg="#2ecc71">{eq.latex}</text>
                <text fg="#666">{eq.description}</text>
              </box>
            )}
          </For>
        </Show>
      </scroll>
      
      {/* Footer */}
      <box height={1} borderTop padding={[0, 1]}>
        <text fg="#666">↑↓ scroll  /search  q close</text>
      </box>
    </box>
  );
}
```

---

## State Management

### Global App Store

```typescript
// src/tui/stores/appStore.ts
import { createStore } from 'solid-js/store';

interface AppState {
  // UI state
  activeTab: number;
  focusedPanel: 'left' | 'center' | 'right';
  sidebarVisible: boolean;
  
  // Data
  currentAirfoil: Airfoil | null;
  currentPolar: Polar | null;
  analysisResults: AnalysisResult[];
  
  // OpenVSP
  vspModel: VSPModel | null;
  vspGeometries: Geometry[];
  
  // Settings
  settings: {
    defaultEngine: 'neuralfoil' | 'xfoil' | 'auto';
    defaultRe: number;
    theme: 'dark' | 'light';
  };
}

const [state, setState] = createStore<AppState>({
  activeTab: 1,
  focusedPanel: 'left',
  sidebarVisible: true,
  currentAirfoil: null,
  currentPolar: null,
  analysisResults: [],
  vspModel: null,
  vspGeometries: [],
  settings: {
    defaultEngine: 'auto',
    defaultRe: 1e6,
    theme: 'dark',
  },
});

// Actions
export const actions = {
  setActiveTab: (tab: number) => setState('activeTab', tab),
  setFocusedPanel: (panel: AppState['focusedPanel']) => setState('focusedPanel', panel),
  toggleSidebar: () => setState('sidebarVisible', v => !v),
  
  selectAirfoil: (airfoil: Airfoil) => setState('currentAirfoil', airfoil),
  setPolar: (polar: Polar) => setState('currentPolar', polar),
  addResult: (result: AnalysisResult) => 
    setState('analysisResults', results => [...results, result]),
  
  loadVSPModel: (model: VSPModel) => {
    setState('vspModel', model);
    setState('vspGeometries', model.geometries);
  },
  
  updateSettings: (settings: Partial<AppState['settings']>) =>
    setState('settings', s => ({ ...s, ...settings })),
};

export { state, setState };
```

---

## Implementation Examples

### Complete Tab Component

```typescript
// src/tui/tabs/AirfoilsTab.tsx
import { createSignal, For, Show } from 'solid-js';
import { state, actions } from '../stores/appStore';
import { useSearch } from '../hooks/useSearch';
import { useKeyboard } from '@opentui/solid';
import { analyzeAirfoil } from '../../analysis';

export function AirfoilsTab() {
  const [airfoils] = createSignal(loadAirfoilDatabase());
  const { query, setQuery, results } = useSearch({
    items: airfoils(),
    keys: ['name', 'category'],
  });
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [isAnalyzing, setIsAnalyzing] = createSignal(false);
  
  useKeyboard((key) => {
    if (state.activeTab !== 1) return;
    if (state.focusedPanel !== 'left') return;
    
    if (key.name === 'j' || key.name === 'down') {
      setSelectedIndex(i => Math.min(results().length - 1, i + 1));
    } else if (key.name === 'k' || key.name === 'up') {
      setSelectedIndex(i => Math.max(0, i - 1));
    } else if (key.name === 'return') {
      const airfoil = results()[selectedIndex()];
      if (airfoil) actions.selectAirfoil(airfoil);
    } else if (key.name === 'a') {
      quickAnalyze();
    } else if (key.name === '/') {
      // Focus search input
    }
  });
  
  async function quickAnalyze() {
    const airfoil = state.currentAirfoil;
    if (!airfoil) return;
    
    setIsAnalyzing(true);
    try {
      const result = await analyzeAirfoil(airfoil, {
        alpha: 5,
        Re: state.settings.defaultRe,
      });
      actions.addResult(result);
    } finally {
      setIsAnalyzing(false);
    }
  }
  
  return (
    <box flexDirection="row" flexGrow={1}>
      {/* Left Panel: Airfoil List */}
      <box 
        width="25%" 
        flexDirection="column" 
        border
        borderColor={state.focusedPanel === 'left' ? '#3498db' : '#444'}
      >
        <box height={3} borderBottom padding={1}>
          <input
            placeholder="Search airfoils..."
            value={query()}
            onInput={setQuery}
          />
        </box>
        
        <scroll flexGrow={1}>
          <For each={results()}>
            {(airfoil, index) => (
              <box
                height={1}
                padding={[0, 1]}
                backgroundColor={index() === selectedIndex() ? '#3498db' : undefined}
              >
                <text>{airfoil.name}</text>
              </box>
            )}
          </For>
        </scroll>
        
        <box height={1} borderTop padding={[0, 1]}>
          <text fg="#666">{results().length} airfoils</text>
        </box>
      </box>
      
      {/* Center Panel: Preview */}
      <box flexGrow={1} flexDirection="column" border>
        <Show when={state.currentAirfoil} fallback={
          <box flexGrow={1} justifyContent="center" alignItems="center">
            <text fg="#666">Select an airfoil to preview</text>
          </box>
        }>
          <AirfoilPreview airfoil={state.currentAirfoil!} />
        </Show>
      </box>
      
      {/* Right Panel: Quick Info */}
      <Show when={state.sidebarVisible}>
        <box width="25%" flexDirection="column" border>
          <Show when={state.currentAirfoil}>
            <QuickInfo airfoil={state.currentAirfoil!} />
          </Show>
        </box>
      </Show>
      
      {/* Loading overlay */}
      <Show when={isAnalyzing()}>
        <box
          position="absolute"
          top="40%"
          left="40%"
          width="20%"
          height={3}
          border
          justifyContent="center"
          alignItems="center"
          backgroundColor="#1a1a2e"
        >
          <text>Analyzing...</text>
        </box>
      </Show>
    </box>
  );
}
```

### Main App Entry

```typescript
// src/tui/app.tsx
import { render } from '@opentui/solid';
import { state, actions } from './stores/appStore';
import { TabBar } from './components/TabBar';
import { StatusBar } from './components/StatusBar';
import { CommandBar } from './components/CommandBar';
import { AirfoilsTab } from './tabs/AirfoilsTab';
import { AnalysisTab } from './tabs/AnalysisTab';
import { DesignTab } from './tabs/DesignTab';
import { VSPTab } from './tabs/VSPTab';
import { ChatTab } from './tabs/ChatTab';
import { HelpOverlay } from './components/HelpOverlay';
import { CommandPalette } from './components/CommandPalette';

function App() {
  const [showHelp, setShowHelp] = createSignal(false);
  const [showPalette, setShowPalette] = createSignal(false);
  
  useKeyboard((key) => {
    if (key.name === '?') setShowHelp(true);
    if (key.name === 'g') setShowPalette(true);
    if (key.name === 'q' && !showHelp() && !showPalette()) {
      process.exit(0);
    }
  });
  
  return (
    <box flexDirection="column" width="100%" height="100%">
      <TabBar 
        activeTab={state.activeTab} 
        onTabChange={actions.setActiveTab} 
      />
      
      <box flexGrow={1}>
        <Switch>
          <Match when={state.activeTab === 1}><AirfoilsTab /></Match>
          <Match when={state.activeTab === 2}><AnalysisTab /></Match>
          <Match when={state.activeTab === 3}><DesignTab /></Match>
          <Match when={state.activeTab === 4}><VSPTab /></Match>
          <Match when={state.activeTab === 5}><ChatTab /></Match>
        </Switch>
      </box>
      
      <StatusBar />
      <CommandBar />
      
      <Show when={showHelp()}>
        <HelpOverlay 
          context={getHelpContext()} 
          onClose={() => setShowHelp(false)} 
        />
      </Show>
      
      <Show when={showPalette()}>
        <CommandPalette 
          commands={getAllCommands()} 
          onClose={() => setShowPalette(false)} 
        />
      </Show>
    </box>
  );
}

render(App);
```
