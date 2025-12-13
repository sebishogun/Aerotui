/**
 * Airfoil browser component with search and selection
 */

import { createSignal, createMemo, For, Show, onMount } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import { TextAttributes } from '@opentui/core';
import { useSearch } from '../hooks/useSearch';
import { state, selectAirfoil, setFocusedPanel } from '../stores/appStore';
import { generateNACA4 } from '../../core/airfoil';
import type { Airfoil } from '../../core/types';

// =============================================================================
// Sample Airfoil Database
// =============================================================================

const SAMPLE_AIRFOILS: Airfoil[] = [
  // NACA 4-digit series
  generateNACA4('0006'),
  generateNACA4('0009'),
  generateNACA4('0012'),
  generateNACA4('0015'),
  generateNACA4('0018'),
  generateNACA4('0021'),
  generateNACA4('0024'),
  generateNACA4('1408'),
  generateNACA4('1410'),
  generateNACA4('1412'),
  generateNACA4('2408'),
  generateNACA4('2410'),
  generateNACA4('2412'),
  generateNACA4('2415'),
  generateNACA4('2418'),
  generateNACA4('2421'),
  generateNACA4('2424'),
  generateNACA4('4412'),
  generateNACA4('4415'),
  generateNACA4('4418'),
  generateNACA4('4421'),
  generateNACA4('6409'),
  generateNACA4('6412'),
  generateNACA4('6415'),
].map((airfoil, index) => ({
  ...airfoil,
  id: `airfoil-${index}`,
}));

// =============================================================================
// Airfoil Browser Component
// =============================================================================

export function AirfoilBrowser() {
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [searchMode, setSearchMode] = createSignal(false);
  
  const isFocused = () => state.focusedPanel === 'browser';
  
  // Search functionality
  const { query, setQuery, filtered, isSearching, clear } = useSearch(
    () => SAMPLE_AIRFOILS,
    {
      keys: ['name', 'source'],
      threshold: 0.4,
    }
  );
  
  // Current list to display
  const displayList = createMemo(() => filtered());
  
  // Selected airfoil
  const selectedAirfoil = createMemo(() => {
    const list = displayList();
    const index = selectedIndex();
    return list[index] ?? null;
  });
  
  // Keyboard handling
  useKeyboard((key) => {
    if (!isFocused()) return;
    
    // Search mode handling
    if (searchMode()) {
      if (key.name === 'escape') {
        setSearchMode(false);
        clear();
        return;
      }
      if (key.name === 'return') {
        setSearchMode(false);
        return;
      }
      // Let input handle other keys
      return;
    }
    
    const list = displayList();
    
    switch (key.name) {
      case 'j':
      case 'down':
        setSelectedIndex(prev => Math.min(prev + 1, list.length - 1));
        break;
      
      case 'k':
      case 'up':
        setSelectedIndex(prev => Math.max(prev - 1, 0));
        break;
      
      case 'g':
        if (!key.shift) setSelectedIndex(0);
        break;
      
      case 'G':
        setSelectedIndex(list.length - 1);
        break;
      
      case '/':
        setSearchMode(true);
        break;
      
      case 'return':
        const airfoil = selectedAirfoil();
        if (airfoil) {
          selectAirfoil(airfoil);
        }
        break;
      
      case 'escape':
        if (isSearching()) {
          clear();
          setSelectedIndex(0);
        }
        break;
    }
  });
  
  // Update selection when airfoil changes
  const handleSelect = (index: number) => {
    setSelectedIndex(index);
    const airfoil = displayList()[index];
    if (airfoil) {
      selectAirfoil(airfoil);
    }
  };
  
  return (
    <box flexDirection="column" height="100%">
      {/* Search input */}
      <box
        height={3}
        border
        borderColor={searchMode() ? '#00aaff' : '#333333'}
        padding={0}
      >
        <Show
          when={searchMode()}
          fallback={
            <box paddingLeft={1}>
              <text fg="#666666">
                {isSearching() ? `Filter: ${query()}` : '/ to search...'}
              </text>
            </box>
          }
        >
          <input
            focused={searchMode()}
            placeholder="Search airfoils..."
            value={query()}
            onInput={(value) => {
              setQuery(value);
              setSelectedIndex(0);
            }}
            cursorColor="#00aaff"
          />
        </Show>
      </box>
      
      {/* Airfoil list */}
      <scrollbox
        flexGrow={1}
        scrollbarOptions={{ visible: true }}
      >
        <box flexDirection="column">
          <For each={displayList()}>
            {(airfoil, index) => (
              <AirfoilListItem
                airfoil={airfoil}
                selected={index() === selectedIndex()}
                highlighted={state.selectedAirfoil?.id === airfoil.id}
              />
            )}
          </For>
          
          <Show when={displayList().length === 0}>
            <box padding={2}>
              <text fg="#666666">No airfoils found</text>
            </box>
          </Show>
        </box>
      </scrollbox>
      
      {/* Footer with count */}
      <box height={1} borderColor="#333333" border={['top']}>
        <text fg="#666666">
          {displayList().length} airfoils
          {isSearching() ? ` (filtered from ${SAMPLE_AIRFOILS.length})` : ''}
        </text>
      </box>
    </box>
  );
}

// =============================================================================
// Airfoil List Item
// =============================================================================

interface AirfoilListItemProps {
  airfoil: Airfoil;
  selected: boolean;
  highlighted: boolean;
}

function AirfoilListItem(props: AirfoilListItemProps) {
  const bgColor = createMemo(() => {
    if (props.highlighted) return '#003366';
    if (props.selected) return '#1a1a3e';
    return 'transparent';
  });
  
  const fgColor = createMemo(() => {
    if (props.highlighted) return '#00ffff';
    if (props.selected) return '#ffffff';
    return '#aaaaaa';
  });
  
  const textAttrs = createMemo(() => {
    if (props.selected || props.highlighted) {
      return TextAttributes.BOLD;
    }
    return TextAttributes.NONE;
  });
  
  return (
    <box
      height={2}
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={bgColor()}
    >
      <box flexDirection="row" alignItems="center">
        {/* Selection indicator */}
        <text fg={props.selected ? '#00aaff' : '#333333'}>
          {props.selected ? '>' : ' '}
        </text>
        
        {/* Airfoil name */}
        <box paddingLeft={1}>
          <text fg={fgColor()} attributes={textAttrs()}>
            {props.airfoil.name}
          </text>
        </box>
        
        {/* Source badge */}
        <box paddingLeft={1}>
          <text fg="#666666">
            [{props.airfoil.source}]
          </text>
        </box>
      </box>
      
      {/* Metadata line */}
      <Show when={props.airfoil.metadata}>
        <box paddingLeft={3}>
          <text fg="#555555">
            t/c={((props.airfoil.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
            {props.airfoil.metadata?.maxCamber && props.airfoil.metadata.maxCamber > 0
              ? ` camber=${(props.airfoil.metadata.maxCamber * 100).toFixed(1)}%`
              : ' symmetric'
            }
          </text>
        </box>
      </Show>
    </box>
  );
}

// =============================================================================
// Export sample data for use elsewhere
// =============================================================================

export { SAMPLE_AIRFOILS };
