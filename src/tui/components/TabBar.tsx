/**
 * Tab bar component for switching between main views
 */

import { For, createMemo } from 'solid-js';
import { TextAttributes } from '@opentui/core';
import { state, setActiveTab } from '../stores/appStore';
import type { TabId } from '../../core/types';

// =============================================================================
// Types
// =============================================================================

interface Tab {
  id: TabId;
  label: string;
  shortcut: string;
  icon: string;
}

// =============================================================================
// Tab Data
// =============================================================================

const TABS: Tab[] = [
  { id: 'airfoils', label: 'Airfoils', shortcut: '1', icon: '>' },
  { id: 'analysis', label: 'Analysis', shortcut: '2', icon: 'a' },
  { id: 'design', label: 'Design', shortcut: '3', icon: 'd' },
  { id: 'vsp', label: '3D/VSP', shortcut: '4', icon: '3' },
  { id: 'chat', label: 'AI Chat', shortcut: '5', icon: '@' },
];

// =============================================================================
// Tab Component
// =============================================================================

interface TabItemProps {
  tab: Tab;
  active: boolean;
  index: number;
}

function TabItem(props: TabItemProps) {
  return (
    <box
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.active ? '#00aaff' : 'transparent'}
      borderColor={props.active ? '#00aaff' : '#444444'}
      border={props.active ? ['bottom'] : undefined}
    >
      <text
        fg={props.active ? '#000000' : '#888888'}
        attributes={props.active ? TextAttributes.BOLD : TextAttributes.NONE}
      >
        [{props.tab.shortcut}] {props.tab.icon} {props.tab.label}
      </text>
    </box>
  );
}

// =============================================================================
// TabBar Component
// =============================================================================

export function TabBar() {
  const activeTab = () => state.activeTab;
  
  return (
    <box
      flexDirection="row"
      width="100%"
      height={2}
      backgroundColor="#0a0a1a"
      borderColor="#333333"
      border={['bottom']}
      justifyContent="flex-start"
      alignItems="center"
      paddingLeft={1}
      gap={1}
    >
      <For each={TABS}>
        {(tab, index) => (
          <TabItem
            tab={tab}
            active={activeTab() === tab.id}
            index={index()}
          />
        )}
      </For>
      
      {/* Spacer */}
      <box flexGrow={1} />
      
      {/* App title */}
      <box paddingRight={2}>
        <text fg="#666666">AeroTUI v0.1.0</text>
      </box>
    </box>
  );
}

// =============================================================================
// Minimal Tab Indicator
// =============================================================================

export function TabIndicator() {
  const activeIndex = createMemo(() => {
    return TABS.findIndex(t => t.id === state.activeTab);
  });
  
  return (
    <box flexDirection="row" gap={1}>
      <For each={TABS}>
        {(tab, index) => (
          <text fg={index() === activeIndex() ? '#00aaff' : '#444444'}>
            {index() === activeIndex() ? '[*]' : '[ ]'}
          </text>
        )}
      </For>
    </box>
  );
}
