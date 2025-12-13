/**
 * Command palette component (fuzzy search for commands)
 */

import { createSignal, createMemo, For, Show } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import { useSearch } from '../hooks/useSearch';
import { 
  state, 
  closeCommandPalette, 
  setActiveTab,
  toggleHelp 
} from '../stores/appStore';
import type { TabId } from '../../core/types';

// =============================================================================
// Command Types
// =============================================================================

interface Command {
  id: string;
  name: string;
  description: string;
  shortcut?: string;
  category: string;
  action: () => void;
}

// =============================================================================
// Command Registry
// =============================================================================

const COMMANDS: Command[] = [
  // Navigation commands
  {
    id: 'tab-airfoils',
    name: 'Go to Airfoils',
    description: 'Switch to airfoils browser tab',
    shortcut: '1',
    category: 'Navigation',
    action: () => setActiveTab('airfoils'),
  },
  {
    id: 'tab-analysis',
    name: 'Go to Analysis',
    description: 'Switch to analysis tab',
    shortcut: '2',
    category: 'Navigation',
    action: () => setActiveTab('analysis'),
  },
  {
    id: 'tab-design',
    name: 'Go to Design',
    description: 'Switch to design tools tab',
    shortcut: '3',
    category: 'Navigation',
    action: () => setActiveTab('design'),
  },
  {
    id: 'tab-vsp',
    name: 'Go to 3D/VSP',
    description: 'Switch to OpenVSP 3D view',
    shortcut: '4',
    category: 'Navigation',
    action: () => setActiveTab('vsp'),
  },
  {
    id: 'tab-chat',
    name: 'Go to AI Chat',
    description: 'Switch to AI assistant chat',
    shortcut: '5',
    category: 'Navigation',
    action: () => setActiveTab('chat'),
  },
  
  // Analysis commands
  {
    id: 'analyze-quick',
    name: 'Quick Analysis',
    description: 'Run quick analysis on selected airfoil',
    shortcut: 'a',
    category: 'Analysis',
    action: () => {
      console.log('Quick analysis');
    },
  },
  {
    id: 'generate-polar',
    name: 'Generate Polar',
    description: 'Generate full alpha sweep polar',
    shortcut: 'p',
    category: 'Analysis',
    action: () => {
      console.log('Generate polar');
    },
  },
  {
    id: 'compare-xfoil',
    name: 'Validate with XFOIL',
    description: 'Run XFOIL for high-fidelity validation',
    category: 'Analysis',
    action: () => {
      console.log('XFOIL validation');
    },
  },
  
  // Airfoil commands
  {
    id: 'airfoil-new-naca',
    name: 'New NACA Airfoil',
    description: 'Generate a new NACA airfoil',
    category: 'Airfoil',
    action: () => {
      console.log('New NACA');
    },
  },
  {
    id: 'airfoil-load',
    name: 'Load Airfoil File',
    description: 'Load airfoil from .dat file',
    category: 'Airfoil',
    action: () => {
      console.log('Load airfoil');
    },
  },
  {
    id: 'airfoil-export',
    name: 'Export Airfoil',
    description: 'Export current airfoil to file',
    category: 'Airfoil',
    action: () => {
      console.log('Export airfoil');
    },
  },
  
  // Design commands
  {
    id: 'design-flap',
    name: 'Add Flap Deflection',
    description: 'Deflect trailing edge flap',
    category: 'Design',
    action: () => {
      console.log('Add flap');
    },
  },
  {
    id: 'design-te-gap',
    name: 'Modify TE Gap',
    description: 'Change trailing edge gap',
    category: 'Design',
    action: () => {
      console.log('TE gap');
    },
  },
  
  // Help commands
  {
    id: 'help-show',
    name: 'Show Help',
    description: 'Open help overlay',
    shortcut: '?',
    category: 'Help',
    action: () => toggleHelp(),
  },
  {
    id: 'help-keybindings',
    name: 'Show Keybindings',
    description: 'Display all keyboard shortcuts',
    category: 'Help',
    action: () => toggleHelp(),
  },
];

// =============================================================================
// Command Palette Component
// =============================================================================

export function CommandPalette() {
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  
  // Search functionality
  const { query, setQuery, filtered, clear } = useSearch(
    () => COMMANDS,
    {
      keys: ['name', 'description', 'category', 'shortcut'],
      threshold: 0.4,
      limit: 10,
    }
  );
  
  // Commands to display
  const displayCommands = createMemo(() => filtered());
  
  // Handle keyboard
  useKeyboard((key) => {
    if (!state.commandPaletteOpen) return;
    
    const commands = displayCommands();
    
    switch (key.name) {
      case 'down':
      case 'j':
        if (key.ctrl) return;
        setSelectedIndex(prev => Math.min(prev + 1, commands.length - 1));
        break;
      
      case 'up':
      case 'k':
        if (key.ctrl) return;
        setSelectedIndex(prev => Math.max(prev - 1, 0));
        break;
      
      case 'return':
        const selected = commands[selectedIndex()];
        if (selected) {
          closeCommandPalette();
          clear();
          selected.action();
        }
        break;
      
      case 'escape':
        closeCommandPalette();
        clear();
        break;
    }
  });
  
  // Reset selection when query changes
  const handleInput = (value: string) => {
    setQuery(value);
    setSelectedIndex(0);
  };
  
  if (!state.commandPaletteOpen) return null;
  
  return (
    <box
      position="absolute"
      top={5}
      left="20%"
      width="60%"
      height="auto"
      maxHeight={20}
      zIndex={100}
      border
      borderColor="#00aaff"
      backgroundColor="#1a1a2e"
      flexDirection="column"
    >
      {/* Search input */}
      <box
        height={3}
        borderColor="#333333"
        border={['bottom']}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg="#00aaff">{'> '}</text>
        <input
          focused
          placeholder="Type a command..."
          value={query()}
          onInput={handleInput}
          cursorColor="#00aaff"
          flexGrow={1}
        />
      </box>
      
      {/* Command list */}
      <scrollbox flexGrow={1} maxHeight={15}>
        <box flexDirection="column">
          <For each={displayCommands()}>
            {(command, index) => (
              <CommandItem
                command={command}
                selected={index() === selectedIndex()}
              />
            )}
          </For>
          
          <Show when={displayCommands().length === 0}>
            <box padding={1}>
              <text fg="#666666">No commands found</text>
            </box>
          </Show>
        </box>
      </scrollbox>
      
      {/* Footer hint */}
      <box
        height={1}
        borderColor="#333333"
        border={['top']}
        paddingLeft={1}
      >
        <text fg="#555555">
          up/down navigate | Enter select | Esc close
        </text>
      </box>
    </box>
  );
}

// =============================================================================
// Command Item Component
// =============================================================================

interface CommandItemProps {
  command: Command;
  selected: boolean;
}

function CommandItem(props: CommandItemProps) {
  return (
    <box
      height={2}
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.selected ? '#003366' : 'transparent'}
    >
      <box flexDirection="row" alignItems="center" width="100%">
        {/* Selection indicator */}
        <text fg={props.selected ? '#00aaff' : '#333333'}>
          {props.selected ? '>' : ' '}
        </text>
        
        {/* Command name */}
        <box paddingLeft={1} flexGrow={1}>
          <text fg={props.selected ? '#ffffff' : '#cccccc'}>
            {props.command.name}
          </text>
        </box>
        
        {/* Category badge */}
        <box paddingRight={1}>
          <text fg="#666666">[{props.command.category}]</text>
        </box>
        
        {/* Shortcut */}
        <Show when={props.command.shortcut}>
          <text fg="#888800">{props.command.shortcut}</text>
        </Show>
      </box>
      
      {/* Description */}
      <box paddingLeft={3}>
        <text fg="#555555">{props.command.description}</text>
      </box>
    </box>
  );
}

// =============================================================================
// Export commands for external use
// =============================================================================

export { COMMANDS };
export type { Command };
