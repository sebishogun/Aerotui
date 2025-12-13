/**
 * Navigation hooks for vim-style keyboard navigation
 */

import { createSignal, onCleanup } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import type { KeyEvent } from '@opentui/core';
import { 
  setActiveTab, 
  nextTab, 
  prevTab, 
  cycleFocusLeft, 
  cycleFocusRight,
  toggleCommandPalette,
  toggleHelp,
  state 
} from '../stores/appStore';
import type { TabId } from '../../core/types';

// =============================================================================
// Types
// =============================================================================

export interface NavigationOptions {
  /** Called when quit is requested */
  onQuit?: () => void;
  /** Called when search is triggered */
  onSearch?: () => void;
  /** Additional key handlers */
  additionalHandlers?: Record<string, (key: KeyEvent) => void>;
  /** Whether navigation is enabled */
  enabled?: boolean;
}

// =============================================================================
// Main Navigation Hook
// =============================================================================

/**
 * Global navigation hook - handles tab switching, panel focus, etc.
 */
export function useNavigation(options: NavigationOptions = {}) {
  const { onQuit, onSearch, additionalHandlers, enabled = true } = options;
  
  useKeyboard((key) => {
    if (!enabled) return;
    
    // Check additional handlers first
    if (additionalHandlers?.[key.name]) {
      additionalHandlers[key.name](key);
      return;
    }
    
    // Global shortcuts (work regardless of context)
    switch (key.name) {
      // Quit
      case 'q':
        if (!key.ctrl && !key.shift) {
          onQuit?.();
        }
        break;
      
      // Tab switching with number keys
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
      
      // Tab cycling
      case 'tab':
        if (key.shift) {
          prevTab();
        } else {
          nextTab();
        }
        break;
      
      // Panel focus (h/l for left/right)
      case 'h':
        if (!key.ctrl) {
          cycleFocusLeft();
        }
        break;
      case 'l':
        if (!key.ctrl) {
          cycleFocusRight();
        }
        break;
      
      // Arrow keys for panel focus
      case 'left':
        cycleFocusLeft();
        break;
      case 'right':
        cycleFocusRight();
        break;
      
      // Command palette
      case 'g':
        toggleCommandPalette();
        break;
      case 'p':
        if (key.ctrl) {
          toggleCommandPalette();
        }
        break;
      
      // Help
      case '?':
        toggleHelp();
        break;
      case 'f1':
        toggleHelp();
        break;
      
      // Search
      case '/':
        onSearch?.();
        break;
    }
    
    // Ctrl+C to quit
    if (key.ctrl && key.name === 'c') {
      onQuit?.();
    }
  });
}

// =============================================================================
// List Navigation Hook
// =============================================================================

export interface ListNavigationOptions {
  /** Total number of items */
  itemCount: () => number;
  /** Called when selection changes */
  onSelect?: (index: number) => void;
  /** Called when item is activated (Enter) */
  onActivate?: (index: number) => void;
  /** Fast scroll step (for Shift+j/k) */
  fastScrollStep?: number;
  /** Whether to wrap at boundaries */
  wrap?: boolean;
  /** Whether navigation is enabled */
  enabled?: boolean;
}

/**
 * List navigation hook - handles j/k navigation in lists
 */
export function useListNavigation(options: ListNavigationOptions) {
  const { 
    itemCount, 
    onSelect, 
    onActivate, 
    fastScrollStep = 5, 
    wrap = true,
    enabled = true 
  } = options;
  
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  
  const move = (delta: number) => {
    const count = itemCount();
    if (count === 0) return;
    
    let newIndex = selectedIndex() + delta;
    
    if (wrap) {
      newIndex = ((newIndex % count) + count) % count;
    } else {
      newIndex = Math.max(0, Math.min(count - 1, newIndex));
    }
    
    setSelectedIndex(newIndex);
    onSelect?.(newIndex);
  };
  
  const goToStart = () => {
    setSelectedIndex(0);
    onSelect?.(0);
  };
  
  const goToEnd = () => {
    const lastIndex = Math.max(0, itemCount() - 1);
    setSelectedIndex(lastIndex);
    onSelect?.(lastIndex);
  };
  
  useKeyboard((key) => {
    if (!enabled) return;
    
    switch (key.name) {
      // Move down
      case 'j':
      case 'down':
        if (key.shift) {
          move(fastScrollStep);
        } else {
          move(1);
        }
        break;
      
      // Move up
      case 'k':
      case 'up':
        if (key.shift) {
          move(-fastScrollStep);
        } else {
          move(-1);
        }
        break;
      
      // Go to top
      case 'g':
        if (!key.shift) {
          goToStart();
        }
        break;
      
      // Go to bottom
      case 'G':
        goToEnd();
        break;
      
      // Activate
      case 'return':
      case 'enter':
        onActivate?.(selectedIndex());
        break;
      
      // Page up/down
      case 'pageup':
        move(-10);
        break;
      case 'pagedown':
        move(10);
        break;
      
      // Home/End
      case 'home':
        goToStart();
        break;
      case 'end':
        goToEnd();
        break;
    }
  });
  
  return {
    selectedIndex,
    setSelectedIndex,
    move,
    goToStart,
    goToEnd,
  };
}

// =============================================================================
// Focus Management Hook
// =============================================================================

export interface FocusableItem {
  id: string;
  focusable?: boolean;
}

/**
 * Focus management for multiple focusable elements
 */
export function useFocusManager<T extends FocusableItem>(items: () => T[]) {
  const [focusedId, setFocusedId] = createSignal<string | null>(null);
  
  const focusedIndex = () => {
    const id = focusedId();
    if (!id) return -1;
    return items().findIndex(item => item.id === id);
  };
  
  const focusNext = () => {
    const allItems = items().filter(item => item.focusable !== false);
    if (allItems.length === 0) return;
    
    const currentIndex = focusedIndex();
    const nextIndex = (currentIndex + 1) % allItems.length;
    setFocusedId(allItems[nextIndex].id);
  };
  
  const focusPrev = () => {
    const allItems = items().filter(item => item.focusable !== false);
    if (allItems.length === 0) return;
    
    const currentIndex = focusedIndex();
    const prevIndex = (currentIndex - 1 + allItems.length) % allItems.length;
    setFocusedId(allItems[prevIndex].id);
  };
  
  const focusById = (id: string) => {
    const item = items().find(i => i.id === id);
    if (item && item.focusable !== false) {
      setFocusedId(id);
    }
  };
  
  const isFocused = (id: string) => focusedId() === id;
  
  return {
    focusedId,
    focusedIndex,
    focusNext,
    focusPrev,
    focusById,
    isFocused,
  };
}
