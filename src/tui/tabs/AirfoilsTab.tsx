/**
 * Airfoils Tab - Main airfoil browser and preview view
 */

import { Show, createMemo } from 'solid-js';
import { TextAttributes } from '@opentui/core';
import { state, selectAirfoil } from '../stores/appStore';
import { AirfoilBrowser } from '../components/AirfoilBrowser';
import type { Airfoil } from '../../core/types';

// =============================================================================
// Airfoil Preview Component
// =============================================================================

interface AirfoilPreviewProps {
  airfoil: Airfoil | null;
}

function AirfoilPreview(props: AirfoilPreviewProps) {
  if (!props.airfoil) {
    return (
      <box
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
        height="100%"
      >
        <text fg="#666666">Select an airfoil to preview</text>
        <box height={1} />
        <text fg="#444444">Use j/k to navigate, Enter to select</text>
      </box>
    );
  }
  
  // Generate ASCII art representation of airfoil
  const asciiArt = createMemo(() => {
    return generateAsciiAirfoil(props.airfoil!);
  });
  
  return (
    <box flexDirection="column" padding={1}>
      {/* Airfoil name */}
      <box paddingBottom={1}>
        <text fg="#00ffff" attributes={TextAttributes.BOLD}>{props.airfoil.name}</text>
      </box>
      
      {/* ASCII airfoil shape */}
      <box
        border
        borderColor="#333333"
        padding={1}
        height={12}
      >
        <text fg="#00ff88">
          {asciiArt()}
        </text>
      </box>
      
      {/* Airfoil info */}
      <box paddingTop={1} flexDirection="column">
        <text fg="#888888">Source: {props.airfoil.source}</text>
        
        <Show when={props.airfoil.metadata}>
          <text fg="#888888">
            Thickness: {((props.airfoil.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
          </text>
          <Show when={(props.airfoil.metadata?.maxCamber ?? 0) > 0}>
            <text fg="#888888">
              Camber: {((props.airfoil.metadata?.maxCamber ?? 0) * 100).toFixed(1)}% at {((props.airfoil.metadata?.maxCamberLocation ?? 0) * 100).toFixed(0)}% chord
            </text>
          </Show>
          <Show when={(props.airfoil.metadata?.maxCamber ?? 0) === 0}>
            <text fg="#888888">Camber: symmetric</text>
          </Show>
        </Show>
        
        <Show when={props.airfoil.kulfan}>
          <text fg="#666666">Kulfan parameters: available</text>
        </Show>
      </box>
      
      {/* Actions hint */}
      <box flexGrow={1} />
      <box borderColor="#333333" border={['top']} paddingTop={1}>
        <text fg="#555555">
          Press 'a' for quick analysis | 'p' for polar | 'e' to export
        </text>
      </box>
    </box>
  );
}

/**
 * Generate ASCII art representation of airfoil
 */
function generateAsciiAirfoil(airfoil: Airfoil): string {
  const width = 60;
  const height = 10;
  
  // Get coordinates (generate from Kulfan if needed)
  const coords = airfoil.coordinates;
  if (!coords || coords.x.length === 0) {
    return '  [No coordinate data available]';
  }
  
  // Find bounds
  const minY = Math.min(...coords.y);
  const maxY = Math.max(...coords.y);
  const yRange = maxY - minY || 0.1;
  
  // Create grid
  const grid: string[][] = Array(height)
    .fill(null)
    .map(() => Array(width).fill(' '));
  
  // Plot points
  for (let i = 0; i < coords.x.length; i++) {
    const x = Math.floor(coords.x[i] * (width - 1));
    const y = Math.floor((1 - (coords.y[i] - minY) / yRange) * (height - 1));
    
    if (x >= 0 && x < width && y >= 0 && y < height) {
      grid[y][x] = '*';
    }
  }
  
  // Add chord line
  const chordY = Math.floor((1 - (0 - minY) / yRange) * (height - 1));
  if (chordY >= 0 && chordY < height) {
    for (let x = 0; x < width; x++) {
      if (grid[chordY][x] === ' ') {
        grid[chordY][x] = '-';
      }
    }
  }
  
  // Convert to string
  return grid.map(row => row.join('')).join('\n');
}

// =============================================================================
// Quick Info Panel
// =============================================================================

function QuickInfo() {
  const airfoil = () => state.selectedAirfoil;
  
  return (
    <box flexDirection="column" padding={1}>
      <text fg="#00aaff" attributes={TextAttributes.BOLD}>Quick Info</text>
      <box height={1} />
      
      <Show
        when={airfoil()}
        fallback={<text fg="#666666">No airfoil selected</text>}
      >
        <text fg="#ffffff">{airfoil()!.name}</text>
        <box height={1} />
        
        <text fg="#888888">
          Ready for analysis
        </text>
        <box height={1} />
        
        <text fg="#555555">
          Actions:
        </text>
        <text fg="#666666">
          [a] Analyze at Re=1e6
        </text>
        <text fg="#666666">
          [p] Generate polar
        </text>
        <text fg="#666666">
          [x] Run XFOIL
        </text>
        <text fg="#666666">
          [e] Export .dat
        </text>
      </Show>
    </box>
  );
}

// =============================================================================
// Main Tab Component
// =============================================================================

export function AirfoilsTab() {
  return {
    browser: <AirfoilBrowser />,
    main: <AirfoilPreview airfoil={state.selectedAirfoil} />,
    results: <QuickInfo />,
  };
}
