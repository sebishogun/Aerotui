/**
 * Help overlay component showing keybindings and documentation
 */

import { For, Show, createSignal } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import { TextAttributes } from '@opentui/core';
import { state, closeHelp } from '../stores/appStore';

// =============================================================================
// Keybinding Data
// =============================================================================

interface KeybindingGroup {
  title: string;
  bindings: Array<{
    key: string;
    description: string;
  }>;
}

const KEYBINDINGS: KeybindingGroup[] = [
  {
    title: 'Navigation',
    bindings: [
      { key: 'j / down', description: 'Move down' },
      { key: 'k / up', description: 'Move up' },
      { key: 'h / left', description: 'Focus left panel' },
      { key: 'l / right', description: 'Focus right panel' },
      { key: 'g', description: 'Go to top' },
      { key: 'G', description: 'Go to bottom' },
      { key: 'Shift+j/k', description: 'Fast scroll' },
    ],
  },
  {
    title: 'Tabs',
    bindings: [
      { key: '1', description: 'Airfoils tab' },
      { key: '2', description: 'Analysis tab' },
      { key: '3', description: 'Design tab' },
      { key: '4', description: '3D/VSP tab' },
      { key: '5', description: 'AI Chat tab' },
      { key: 'Tab', description: 'Next tab' },
      { key: 'Shift+Tab', description: 'Previous tab' },
    ],
  },
  {
    title: 'Commands',
    bindings: [
      { key: 'g', description: 'Open command palette' },
      { key: 'Ctrl+p', description: 'Open command palette' },
      { key: '/', description: 'Search/filter' },
      { key: '?', description: 'Toggle help' },
      { key: 'Esc', description: 'Close overlay/cancel' },
      { key: 'q', description: 'Quit application' },
      { key: 'Ctrl+c', description: 'Force quit' },
    ],
  },
  {
    title: 'Airfoil Browser',
    bindings: [
      { key: 'Enter', description: 'Select airfoil' },
      { key: '/', description: 'Search airfoils' },
      { key: 'n', description: 'New NACA airfoil' },
      { key: 'i', description: 'Import from file' },
      { key: 'e', description: 'Export to file' },
    ],
  },
  {
    title: 'Analysis',
    bindings: [
      { key: 'a', description: 'Quick single-point analysis' },
      { key: 'p', description: 'Generate full polar' },
      { key: 'x', description: 'Run with XFOIL' },
      { key: 'r', description: 'Refresh/re-analyze' },
      { key: 'c', description: 'Clear results' },
    ],
  },
];

// =============================================================================
// Help Overlay Component
// =============================================================================

export function HelpOverlay() {
  const [activeSection, setActiveSection] = createSignal(0);
  
  // Keyboard handling
  useKeyboard((key) => {
    if (!state.helpOpen) return;
    
    switch (key.name) {
      case 'escape':
      case '?':
        closeHelp();
        break;
      
      case 'j':
      case 'down':
        setActiveSection(prev => Math.min(prev + 1, KEYBINDINGS.length - 1));
        break;
      
      case 'k':
      case 'up':
        setActiveSection(prev => Math.max(prev - 1, 0));
        break;
      
      case 'q':
        closeHelp();
        break;
    }
  });
  
  if (!state.helpOpen) return null;
  
  return (
    <box
      position="absolute"
      top={2}
      left="10%"
      width="80%"
      height="90%"
      zIndex={200}
      border
      borderColor="#00ff00"
      backgroundColor="#0a0a1a"
      flexDirection="column"
    >
      {/* Header */}
      <box
        height={3}
        borderColor="#333333"
        border={['bottom']}
        paddingLeft={2}
        paddingRight={2}
        flexDirection="row"
        alignItems="center"
      >
        <text fg="#00ff00" attributes={TextAttributes.BOLD}>AeroTUI Help</text>
        <box flexGrow={1} />
        <text fg="#666666">Press ? or Esc to close</text>
      </box>
      
      {/* Content */}
      <box flexDirection="row" flexGrow={1}>
        {/* Section navigation */}
        <box
          width={20}
          borderColor="#333333"
          border={['right']}
          flexDirection="column"
          paddingTop={1}
        >
          <For each={KEYBINDINGS}>
            {(group, index) => (
              <box
                height={2}
                paddingLeft={1}
                backgroundColor={index() === activeSection() ? '#003300' : 'transparent'}
              >
                <text
                  fg={index() === activeSection() ? '#00ff00' : '#888888'}
                  attributes={index() === activeSection() ? TextAttributes.BOLD : TextAttributes.NONE}
                >
                  {index() === activeSection() ? '> ' : '  '}
                  {group.title}
                </text>
              </box>
            )}
          </For>
        </box>
        
        {/* Keybindings list */}
        <scrollbox flexGrow={1} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <box flexDirection="column">
            <text fg="#00ff00" attributes={TextAttributes.BOLD}>
              {KEYBINDINGS[activeSection()].title} Keybindings
            </text>
            <box height={1} />
            
            <For each={KEYBINDINGS[activeSection()].bindings}>
              {(binding) => (
                <box height={1} flexDirection="row" paddingLeft={1}>
                  <box width={15}>
                    <text fg="#ffff00">{binding.key}</text>
                  </box>
                  <text fg="#aaaaaa">{binding.description}</text>
                </box>
              )}
            </For>
            
            <box height={2} />
            
            {/* Additional help text */}
            <text fg="#666666">
              ──────────────────────────────────────
            </text>
            <box height={1} />
            <text fg="#888888">
              AeroTUI - Aerodynamic Analysis in Your Terminal
            </text>
            <box height={1} />
            <text fg="#666666">
              Powered by NeuralFoil (~0.9ms), XFOIL, and OpenVSP
            </text>
          </box>
        </scrollbox>
      </box>
      
      {/* Footer */}
      <box
        height={1}
        borderColor="#333333"
        border={['top']}
        paddingLeft={2}
      >
        <text fg="#555555">
          j/k navigate sections | q or ? or Esc to close
        </text>
      </box>
    </box>
  );
}
