/**
 * Main AeroTUI Application Component
 */

import { createMemo, onMount } from 'solid-js';
import { useKeyboard, useRenderer } from '@opentui/solid';
import { TextAttributes } from '@opentui/core';
import { Layout } from './components/Layout';
import { TabBar } from './components/TabBar';
import { StatusBar } from './components/StatusBar';
import { CommandPalette } from './components/CommandPalette';
import { HelpOverlay } from './components/HelpOverlay';
import { AirfoilsTab } from './tabs/AirfoilsTab';
import { 
  state, 
  setActiveTab, 
  nextTab, 
  prevTab,
  cycleFocusLeft,
  cycleFocusRight,
  toggleCommandPalette,
  toggleHelp,
  closeCommandPalette,
  closeHelp 
} from './stores/appStore';
import type { TabId } from '../core/types';

// =============================================================================
// Placeholder Tab Components
// =============================================================================

function AnalysisTab() {
  return {
    browser: (
      <box padding={1}>
        <text fg="#888888">Analysis presets</text>
      </box>
    ),
    main: (
      <box padding={2} flexDirection="column">
        <text fg="#00aaff" attributes={TextAttributes.BOLD}>Analysis Panel</text>
        <box height={1} />
        <text fg="#888888">Configure and run aerodynamic analysis</text>
        <box height={2} />
        <text fg="#666666">Features:</text>
        <text fg="#555555">• NeuralFoil analysis (~0.9ms)</text>
        <text fg="#555555">• XFOIL validation (~70ms)</text>
        <text fg="#555555">• Alpha sweep polars</text>
        <text fg="#555555">• Reynolds number sweeps</text>
        <box height={2} />
        <text fg="#444444">[Coming soon - select an airfoil first]</text>
      </box>
    ),
    results: (
      <box padding={1}>
        <text fg="#888888">Results will appear here</text>
      </box>
    ),
  };
}

function DesignTab() {
  return {
    browser: (
      <box padding={1}>
        <text fg="#888888">Design tools</text>
      </box>
    ),
    main: (
      <box padding={2} flexDirection="column">
        <text fg="#ffaa00" attributes={TextAttributes.BOLD}>Design Panel</text>
        <box height={1} />
        <text fg="#888888">Modify and optimize airfoils</text>
        <box height={2} />
        <text fg="#666666">Tools:</text>
        <text fg="#555555">• NACA generator</text>
        <text fg="#555555">• Flap deflection</text>
        <text fg="#555555">• TE gap modification</text>
        <text fg="#555555">• Repaneling</text>
        <text fg="#555555">• CST parameter editing</text>
        <box height={2} />
        <text fg="#444444">[Coming soon]</text>
      </box>
    ),
    results: (
      <box padding={1}>
        <text fg="#888888">Comparison view</text>
      </box>
    ),
  };
}

function VSPTab() {
  return {
    browser: (
      <box padding={1}>
        <text fg="#888888">Component tree</text>
      </box>
    ),
    main: (
      <box padding={2} flexDirection="column">
        <text fg="#ff00ff" attributes={TextAttributes.BOLD}>OpenVSP 3D Panel</text>
        <box height={1} />
        <text fg="#888888">3D vehicle geometry and analysis</text>
        <box height={2} />
        <text fg="#666666">Features:</text>
        <text fg="#555555">• Load/save .vsp3 files</text>
        <text fg="#555555">• Parametric wings</text>
        <text fg="#555555">• VSPAero analysis</text>
        <text fg="#555555">• Mass properties</text>
        <text fg="#555555">• STL export</text>
        <box height={2} />
        <text fg="#444444">[Requires OpenVSP library]</text>
      </box>
    ),
    results: (
      <box padding={1}>
        <text fg="#888888">3D properties</text>
      </box>
    ),
  };
}

function ChatTab() {
  return {
    browser: (
      <box padding={1}>
        <text fg="#888888">Chat history</text>
      </box>
    ),
    main: (
      <box padding={2} flexDirection="column">
        <text fg="#00ff00" attributes={TextAttributes.BOLD}>AI Chat Panel</text>
        <box height={1} />
        <text fg="#888888">Interact with AI assistant</text>
        <box height={2} />
        <text fg="#666666">Capabilities:</text>
        <text fg="#555555">• Natural language commands</text>
        <text fg="#555555">• Design recommendations</text>
        <text fg="#555555">• Results explanation</text>
        <text fg="#555555">• MCP server integration</text>
        <box height={2} />
        <text fg="#444444">[Configure API key to enable]</text>
      </box>
    ),
    results: (
      <box padding={1}>
        <text fg="#888888">Context & tools</text>
      </box>
    ),
  };
}

// =============================================================================
// Tab Content Selector
// =============================================================================

function getTabContent(tabId: TabId) {
  switch (tabId) {
    case 'airfoils':
      return AirfoilsTab();
    case 'analysis':
      return AnalysisTab();
    case 'design':
      return DesignTab();
    case 'vsp':
      return VSPTab();
    case 'chat':
      return ChatTab();
    default:
      return AirfoilsTab();
  }
}

// =============================================================================
// Main App Component
// =============================================================================

export function App() {
  const renderer = useRenderer();
  
  onMount(() => {
    // Set up renderer options
    renderer.setBackgroundColor('#0a0a1a');
  });
  
  // Global keyboard handler
  useKeyboard((key) => {
    // Handle escape to close overlays
    if (key.name === 'escape') {
      if (state.commandPaletteOpen) {
        closeCommandPalette();
        return;
      }
      if (state.helpOpen) {
        closeHelp();
        return;
      }
    }
    
    // Don't process other keys when overlays are open
    if (state.commandPaletteOpen || state.helpOpen) {
      return;
    }
    
    // Tab switching
    switch (key.name) {
      case '1':
        setActiveTab('airfoils');
        break;
      case '2':
        setActiveTab('analysis');
        break;
      case '3':
        setActiveTab('design');
        break;
      case '4':
        setActiveTab('vsp');
        break;
      case '5':
        setActiveTab('chat');
        break;
      case 'tab':
        if (key.shift) {
          prevTab();
        } else {
          nextTab();
        }
        break;
      
      // Panel focus
      case 'h':
      case 'left':
        if (!key.ctrl) cycleFocusLeft();
        break;
      case 'l':
      case 'right':
        if (!key.ctrl) cycleFocusRight();
        break;
      
      // Command palette
      case 'g':
        toggleCommandPalette();
        break;
      
      // Help
      case '?':
        toggleHelp();
        break;
      
      // Quit
      case 'q':
        if (!key.ctrl && !key.shift) {
          renderer.stop();
          process.exit(0);
        }
        break;
    }
    
    // Ctrl+C to quit
    if (key.ctrl && key.name === 'c') {
      renderer.stop();
      process.exit(0);
    }
    
    // Ctrl+P for command palette
    if (key.ctrl && key.name === 'p') {
      toggleCommandPalette();
    }
  });
  
  // Get current tab content
  const tabContent = createMemo(() => getTabContent(state.activeTab));
  
  // Overlay content
  const overlay = createMemo(() => {
    if (state.helpOpen) {
      return <HelpOverlay />;
    }
    if (state.commandPaletteOpen) {
      return <CommandPalette />;
    }
    return null;
  });
  
  return (
    <Layout
      tabBar={<TabBar />}
      leftPanel={tabContent().browser}
      centerPanel={tabContent().main}
      rightPanel={tabContent().results}
      statusBar={<StatusBar />}
      overlay={overlay()}
    />
  );
}
