/**
 * Global application state store
 * Using SolidJS store for reactive state management
 */

import { createStore, produce } from 'solid-js/store';
import type { 
  Airfoil, 
  Polar, 
  VSPModel, 
  TabId, 
  PanelId, 
  AppState,
  FlowConditions 
} from '../../core/types';
import { generateNACA4 } from '../../core/airfoil';

// =============================================================================
// Initial State
// =============================================================================

const initialState: AppState = {
  activeTab: 'airfoils',
  focusedPanel: 'browser',
  selectedAirfoil: null,
  currentPolar: null,
  vspModel: null,
  searchQuery: '',
  commandPaletteOpen: false,
  helpOpen: false,
  loading: false,
  error: null,
};

// =============================================================================
// Store Creation
// =============================================================================

const [state, setState] = createStore<AppState>(initialState);

// =============================================================================
// Tab Actions
// =============================================================================

export function setActiveTab(tab: TabId): void {
  setState('activeTab', tab);
}

export function nextTab(): void {
  const tabs: TabId[] = ['airfoils', 'analysis', 'design', 'vsp', 'chat'];
  const currentIndex = tabs.indexOf(state.activeTab);
  const nextIndex = (currentIndex + 1) % tabs.length;
  setState('activeTab', tabs[nextIndex]);
}

export function prevTab(): void {
  const tabs: TabId[] = ['airfoils', 'analysis', 'design', 'vsp', 'chat'];
  const currentIndex = tabs.indexOf(state.activeTab);
  const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
  setState('activeTab', tabs[prevIndex]);
}

// =============================================================================
// Panel Actions
// =============================================================================

export function setFocusedPanel(panel: PanelId): void {
  setState('focusedPanel', panel);
}

export function cycleFocusRight(): void {
  const panels: PanelId[] = ['browser', 'main', 'results'];
  const currentIndex = panels.indexOf(state.focusedPanel);
  const nextIndex = (currentIndex + 1) % panels.length;
  setState('focusedPanel', panels[nextIndex]);
}

export function cycleFocusLeft(): void {
  const panels: PanelId[] = ['browser', 'main', 'results'];
  const currentIndex = panels.indexOf(state.focusedPanel);
  const prevIndex = (currentIndex - 1 + panels.length) % panels.length;
  setState('focusedPanel', panels[prevIndex]);
}

// =============================================================================
// Airfoil Actions
// =============================================================================

export function selectAirfoil(airfoil: Airfoil | null): void {
  setState('selectedAirfoil', airfoil);
}

export function setCurrentPolar(polar: Polar | null): void {
  setState('currentPolar', polar);
}

// =============================================================================
// VSP Actions
// =============================================================================

export function setVSPModel(model: VSPModel | null): void {
  setState('vspModel', model);
}

// =============================================================================
// UI Actions
// =============================================================================

export function setSearchQuery(query: string): void {
  setState('searchQuery', query);
}

export function toggleCommandPalette(): void {
  setState('commandPaletteOpen', !state.commandPaletteOpen);
}

export function openCommandPalette(): void {
  setState('commandPaletteOpen', true);
}

export function closeCommandPalette(): void {
  setState('commandPaletteOpen', false);
}

export function toggleHelp(): void {
  setState('helpOpen', !state.helpOpen);
}

export function openHelp(): void {
  setState('helpOpen', true);
}

export function closeHelp(): void {
  setState('helpOpen', false);
}

export function setLoading(loading: boolean): void {
  setState('loading', loading);
}

export function setError(error: string | null): void {
  setState('error', error);
}

export function clearError(): void {
  setState('error', null);
}

// =============================================================================
// Complex Actions
// =============================================================================

export function reset(): void {
  setState(initialState);
}

// =============================================================================
// Selectors (Computed Values)
// =============================================================================

export function getTabIndex(): number {
  const tabs: TabId[] = ['airfoils', 'analysis', 'design', 'vsp', 'chat'];
  return tabs.indexOf(state.activeTab);
}

export function isAirfoilSelected(): boolean {
  return state.selectedAirfoil !== null;
}

export function hasPolar(): boolean {
  return state.currentPolar !== null;
}

export function hasVSPModel(): boolean {
  return state.vspModel !== null;
}

// =============================================================================
// Export Store
// =============================================================================

export { state };
export default state;
