/**
 * Main 3-panel layout component (lazygit-style)
 */

import { Show, type JSX } from 'solid-js';
import { state } from '../stores/appStore';

// =============================================================================
// Types
// =============================================================================

export interface LayoutProps {
  /** Left panel content (browser) */
  leftPanel: JSX.Element;
  /** Center panel content (main view) */
  centerPanel: JSX.Element;
  /** Right panel content (results/details) */
  rightPanel: JSX.Element;
  /** Bottom status bar */
  statusBar?: JSX.Element;
  /** Top tab bar */
  tabBar?: JSX.Element;
  /** Overlay content (command palette, help) */
  overlay?: JSX.Element;
}

// =============================================================================
// Panel Component
// =============================================================================

interface PanelProps {
  title: string;
  focused: boolean;
  children: JSX.Element;
  widthPercent?: number;
  flexGrow?: number;
}

function Panel(props: PanelProps) {
  return (
    <box
      border
      title={props.title}
      borderColor={props.focused ? '#00aaff' : '#444444'}
      titleAlignment="center"
      flexGrow={props.flexGrow ?? 1}
      width={props.widthPercent ? `${props.widthPercent}%` as `${number}%` : undefined}
      flexDirection="column"
      overflow="hidden"
    >
      {props.children}
    </box>
  );
}

// =============================================================================
// Layout Component
// =============================================================================

export function Layout(props: LayoutProps) {
  const isBrowserFocused = () => state.focusedPanel === 'browser';
  const isMainFocused = () => state.focusedPanel === 'main';
  const isResultsFocused = () => state.focusedPanel === 'results';
  
  return (
    <box
      flexDirection="column"
      height="100%"
      width="100%"
    >
      {/* Tab Bar */}
      <Show when={props.tabBar}>
        <box height={3}>
          {props.tabBar}
        </box>
      </Show>
      
      {/* Main Content Area */}
      <box flexDirection="row" flexGrow={1}>
        {/* Left Panel (Browser) - 25% width */}
        <Panel
          title="Browser"
          focused={isBrowserFocused()}
          widthPercent={25}
        >
          {props.leftPanel}
        </Panel>
        
        {/* Center Panel (Main) - 50% width */}
        <Panel
          title="Main"
          focused={isMainFocused()}
          flexGrow={2}
        >
          {props.centerPanel}
        </Panel>
        
        {/* Right Panel (Results) - 25% width */}
        <Panel
          title="Results"
          focused={isResultsFocused()}
          widthPercent={25}
        >
          {props.rightPanel}
        </Panel>
      </box>
      
      {/* Status Bar */}
      <Show when={props.statusBar}>
        <box height={1} backgroundColor="#1a1a2e">
          {props.statusBar}
        </box>
      </Show>
      
      {/* Overlay (Command Palette, Help, etc.) */}
      <Show when={props.overlay}>
        {props.overlay}
      </Show>
    </box>
  );
}

// =============================================================================
// Simple Two-Panel Layout
// =============================================================================

export interface TwoPanelLayoutProps {
  leftPanel: JSX.Element;
  rightPanel: JSX.Element;
  leftWidthPercent?: number;
  statusBar?: JSX.Element;
}

export function TwoPanelLayout(props: TwoPanelLayoutProps) {
  return (
    <box flexDirection="column" height="100%" width="100%">
      <box flexDirection="row" flexGrow={1}>
        <box
          border
          borderColor="#444444"
          width={`${props.leftWidthPercent ?? 30}%` as `${number}%`}
          flexDirection="column"
        >
          {props.leftPanel}
        </box>
        <box
          border
          borderColor="#00aaff"
          flexGrow={1}
          flexDirection="column"
        >
          {props.rightPanel}
        </box>
      </box>
      <Show when={props.statusBar}>
        <box height={1}>
          {props.statusBar}
        </box>
      </Show>
    </box>
  );
}
