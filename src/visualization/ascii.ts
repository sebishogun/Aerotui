/**
 * ASCII Rendering Utilities
 * 
 * Functions for rendering airfoils, plots, and data as ASCII art
 * for terminal display.
 */

import type { Airfoil, Polar, AeroResult } from '../core/types';

// =============================================================================
// Character Sets
// =============================================================================

const BLOCK_CHARS = {
  full: '█',
  dark: '▓',
  medium: '▒',
  light: '░',
  empty: ' ',
};

const LINE_CHARS = {
  horizontal: '─',
  vertical: '│',
  topLeft: '┌',
  topRight: '┐',
  bottomLeft: '└',
  bottomRight: '┘',
  cross: '┼',
  teeDown: '┬',
  teeUp: '┴',
  teeRight: '├',
  teeLeft: '┤',
};

const PLOT_CHARS = {
  point: '●',
  star: '*',
  plus: '+',
  dot: '·',
  x: '×',
};

// =============================================================================
// Airfoil Rendering
// =============================================================================

export interface AirfoilRenderOptions {
  width: number;
  height: number;
  showChordLine?: boolean;
  showLeadingEdge?: boolean;
  fillChar?: string;
  outlineChar?: string;
}

/**
 * Render airfoil as ASCII art
 */
export function renderAirfoil(
  airfoil: Airfoil,
  options: AirfoilRenderOptions
): string {
  const {
    width,
    height,
    showChordLine = true,
    showLeadingEdge = true,
    fillChar = ' ',
    outlineChar = '*',
  } = options;
  
  const coords = airfoil.coordinates;
  if (!coords || coords.x.length === 0) {
    return centerText('[No coordinate data]', width);
  }
  
  // Find Y bounds
  const minY = Math.min(...coords.y);
  const maxY = Math.max(...coords.y);
  const yRange = maxY - minY || 0.1;
  
  // Create grid
  const grid: string[][] = Array(height)
    .fill(null)
    .map(() => Array(width).fill(fillChar));
  
  // Plot outline points
  for (let i = 0; i < coords.x.length; i++) {
    const x = Math.floor(coords.x[i] * (width - 1));
    const y = Math.floor((1 - (coords.y[i] - minY) / yRange) * (height - 1));
    
    if (x >= 0 && x < width && y >= 0 && y < height) {
      grid[y][x] = outlineChar;
    }
  }
  
  // Draw chord line
  if (showChordLine) {
    const chordY = Math.floor((1 - (0 - minY) / yRange) * (height - 1));
    if (chordY >= 0 && chordY < height) {
      for (let x = 0; x < width; x++) {
        if (grid[chordY][x] === fillChar) {
          grid[chordY][x] = '-';
        }
      }
    }
  }
  
  // Mark leading edge
  if (showLeadingEdge) {
    const leY = Math.floor((1 - (0 - minY) / yRange) * (height - 1));
    if (leY >= 0 && leY < height) {
      grid[leY][0] = 'o';
    }
  }
  
  return grid.map(row => row.join('')).join('\n');
}

// =============================================================================
// Plot Rendering
// =============================================================================

export interface PlotOptions {
  width: number;
  height: number;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  showAxes?: boolean;
  showGrid?: boolean;
}

/**
 * Render a simple line plot
 */
export function renderLinePlot(
  xData: number[],
  yData: number[],
  options: PlotOptions
): string {
  const { width, height, title, xLabel, yLabel, showAxes = true, showGrid = false } = options;
  
  if (xData.length === 0 || yData.length === 0) {
    return centerText('[No data]', width);
  }
  
  // Calculate bounds
  const minX = Math.min(...xData);
  const maxX = Math.max(...xData);
  const minY = Math.min(...yData);
  const maxY = Math.max(...yData);
  const xRange = maxX - minX || 1;
  const yRange = maxY - minY || 1;
  
  // Plot dimensions (leave room for axes)
  const plotWidth = width - (showAxes ? 8 : 0);
  const plotHeight = height - (showAxes ? 3 : 0) - (title ? 1 : 0);
  
  // Create grid
  const grid: string[][] = Array(plotHeight)
    .fill(null)
    .map(() => Array(plotWidth).fill(' '));
  
  // Draw grid
  if (showGrid) {
    for (let y = 0; y < plotHeight; y += Math.max(1, Math.floor(plotHeight / 5))) {
      for (let x = 0; x < plotWidth; x++) {
        if (grid[y][x] === ' ') grid[y][x] = '·';
      }
    }
    for (let x = 0; x < plotWidth; x += Math.max(1, Math.floor(plotWidth / 5))) {
      for (let y = 0; y < plotHeight; y++) {
        if (grid[y][x] === ' ' || grid[y][x] === '·') grid[y][x] = '·';
      }
    }
  }
  
  // Plot data points
  for (let i = 0; i < xData.length; i++) {
    const px = Math.floor((xData[i] - minX) / xRange * (plotWidth - 1));
    const py = Math.floor((1 - (yData[i] - minY) / yRange) * (plotHeight - 1));
    
    if (px >= 0 && px < plotWidth && py >= 0 && py < plotHeight) {
      grid[py][px] = PLOT_CHARS.point;
    }
  }
  
  // Build output
  const lines: string[] = [];
  
  // Title
  if (title) {
    lines.push(centerText(title, width));
  }
  
  // Y-axis label and values
  if (showAxes) {
    const yLabelStr = yLabel || '';
    for (let y = 0; y < plotHeight; y++) {
      const yVal = maxY - (y / (plotHeight - 1)) * yRange;
      const yStr = y === 0 || y === plotHeight - 1 || y === Math.floor(plotHeight / 2)
        ? yVal.toFixed(2).padStart(6)
        : '      ';
      lines.push(`${yStr} │${grid[y].join('')}`);
    }
    
    // X-axis
    lines.push(`       └${'─'.repeat(plotWidth)}`);
    
    // X-axis labels
    const xLabelLine = ' '.repeat(7) + 
      minX.toFixed(1) + 
      ' '.repeat(Math.max(0, Math.floor(plotWidth / 2) - 4)) +
      ((minX + maxX) / 2).toFixed(1) +
      ' '.repeat(Math.max(0, plotWidth - Math.floor(plotWidth / 2) - 8)) +
      maxX.toFixed(1);
    lines.push(xLabelLine);
    
    if (xLabel) {
      lines.push(centerText(xLabel, width));
    }
  } else {
    lines.push(...grid.map(row => row.join('')));
  }
  
  return lines.join('\n');
}

/**
 * Render polar plot (CL vs alpha, CD vs alpha, or CL vs CD)
 */
export function renderPolarPlot(
  polar: Polar,
  plotType: 'cl-alpha' | 'cd-alpha' | 'cl-cd' | 'ld-alpha',
  options: PlotOptions
): string {
  const points = polar.points;
  
  let xData: number[];
  let yData: number[];
  let xLabel: string;
  let yLabel: string;
  let title: string;
  
  switch (plotType) {
    case 'cl-alpha':
      xData = points.map(p => p.alpha);
      yData = points.map(p => p.CL);
      xLabel = 'α [°]';
      yLabel = 'CL';
      title = `CL vs α - ${polar.airfoil.name} Re=${polar.Re.toExponential(0)}`;
      break;
    
    case 'cd-alpha':
      xData = points.map(p => p.alpha);
      yData = points.map(p => p.CD);
      xLabel = 'α [°]';
      yLabel = 'CD';
      title = `CD vs α - ${polar.airfoil.name}`;
      break;
    
    case 'cl-cd':
      xData = points.map(p => p.CD);
      yData = points.map(p => p.CL);
      xLabel = 'CD';
      yLabel = 'CL';
      title = `Drag Polar - ${polar.airfoil.name}`;
      break;
    
    case 'ld-alpha':
      xData = points.map(p => p.alpha);
      yData = points.map(p => p.CL / p.CD);
      xLabel = 'α [°]';
      yLabel = 'L/D';
      title = `L/D vs α - ${polar.airfoil.name}`;
      break;
  }
  
  return renderLinePlot(xData, yData, {
    ...options,
    title,
    xLabel,
    yLabel,
  });
}

// =============================================================================
// Table Rendering
// =============================================================================

export interface TableColumn {
  header: string;
  key: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
  format?: (value: any) => string;
}

/**
 * Render data as ASCII table
 */
export function renderTable(
  data: Record<string, any>[],
  columns: TableColumn[]
): string {
  // Calculate column widths
  const widths = columns.map(col => {
    const headerLen = col.header.length;
    const maxDataLen = Math.max(
      ...data.map(row => {
        const val = row[col.key];
        const formatted = col.format ? col.format(val) : String(val);
        return formatted.length;
      })
    );
    return col.width || Math.max(headerLen, maxDataLen);
  });
  
  const totalWidth = widths.reduce((a, b) => a + b, 0) + columns.length * 3 + 1;
  
  const lines: string[] = [];
  
  // Header separator
  lines.push('┌' + widths.map(w => '─'.repeat(w + 2)).join('┬') + '┐');
  
  // Header row
  const headerRow = columns.map((col, i) => {
    return ` ${padString(col.header, widths[i], col.align || 'center')} `;
  }).join('│');
  lines.push('│' + headerRow + '│');
  
  // Header/data separator
  lines.push('├' + widths.map(w => '─'.repeat(w + 2)).join('┼') + '┤');
  
  // Data rows
  for (const row of data) {
    const dataRow = columns.map((col, i) => {
      const val = row[col.key];
      const formatted = col.format ? col.format(val) : String(val);
      return ` ${padString(formatted, widths[i], col.align || 'right')} `;
    }).join('│');
    lines.push('│' + dataRow + '│');
  }
  
  // Bottom separator
  lines.push('└' + widths.map(w => '─'.repeat(w + 2)).join('┴') + '┘');
  
  return lines.join('\n');
}

// =============================================================================
// Utility Functions
// =============================================================================

function padString(str: string, width: number, align: 'left' | 'center' | 'right'): string {
  if (str.length >= width) return str.slice(0, width);
  
  const padding = width - str.length;
  
  switch (align) {
    case 'left':
      return str + ' '.repeat(padding);
    case 'right':
      return ' '.repeat(padding) + str;
    case 'center':
      const left = Math.floor(padding / 2);
      const right = padding - left;
      return ' '.repeat(left) + str + ' '.repeat(right);
  }
}

function centerText(text: string, width: number): string {
  return padString(text, width, 'center');
}

/**
 * Render results summary as formatted text
 */
export function renderResultsSummary(result: AeroResult): string {
  const ld = result.CL / result.CD;
  
  return `
┌─────────────────────────────┐
│    Analysis Results         │
├─────────────────────────────┤
│  CL = ${result.CL.toFixed(4).padStart(8)}           │
│  CD = ${result.CD.toFixed(5).padStart(8)}           │
│  CM = ${result.CM.toFixed(4).padStart(8)}           │
│ L/D = ${ld.toFixed(1).padStart(8)}           │
├─────────────────────────────┤
│  Top Xtr = ${(result.Top_Xtr * 100).toFixed(1)}% chord   │
│  Bot Xtr = ${(result.Bot_Xtr * 100).toFixed(1)}% chord   │
└─────────────────────────────┘
`.trim();
}
