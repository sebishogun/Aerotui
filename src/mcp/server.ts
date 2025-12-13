/**
 * AeroTUI MCP Server
 * 
 * Model Context Protocol server for AI agent integration.
 * Exposes aerodynamic analysis tools to AI assistants.
 * 
 * Usage:
 *   bun run src/mcp/server.ts
 *   aerotui --mcp
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { createAirfoil, generateNACA4, exportAirfoilDat } from '../core/airfoil';
import { analyze, generatePolar, analyzePolar } from '../core/polar';
import type { Airfoil, KulfanParameters } from '../core/types';

// =============================================================================
// Server Setup
// =============================================================================

const server = new McpServer({
  name: 'aerotui',
  version: '0.1.0',
});

// =============================================================================
// Analysis Tools
// =============================================================================

// Analyze airfoil at a single point
server.tool(
  'analyze_airfoil',
  {
    airfoil: z.string().describe('NACA designation (e.g., "NACA 2412") or airfoil name'),
    alpha: z.number().describe('Angle of attack in degrees'),
    Re: z.number().describe('Reynolds number'),
    engine: z.enum(['auto', 'neuralfoil', 'xfoil']).optional().describe('Analysis engine'),
  },
  async ({ airfoil, alpha, Re, engine = 'auto' }) => {
    try {
      // Create airfoil from specification
      const airfoilObj = createAirfoil(airfoil);
      
      // Run analysis
      const result = await analyze(airfoilObj, { alpha, Re }, { engine });
      
      // Format response
      const text = `
Analysis Results for ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Conditions:
  α = ${alpha}°
  Re = ${Re.toExponential(2)}
  Engine: ${result.source}

Results:
  CL = ${result.CL.toFixed(4)}
  CD = ${result.CD.toFixed(5)}
  CM = ${result.CM.toFixed(4)}
  L/D = ${(result.CL / result.CD).toFixed(1)}
  
Transition:
  Top: ${(result.Top_Xtr * 100).toFixed(1)}% chord
  Bot: ${(result.Bot_Xtr * 100).toFixed(1)}% chord

${result.analysis_confidence !== undefined 
  ? `Confidence: ${(result.analysis_confidence * 100).toFixed(0)}%` 
  : ''}
`.trim();
      
      return {
        content: [{ type: 'text', text }],
      };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `Error: ${error}` }],
        isError: true,
      };
    }
  }
);

// Generate polar (alpha sweep)
server.tool(
  'generate_polar',
  {
    airfoil: z.string().describe('NACA designation or airfoil name'),
    alpha_start: z.number().default(-5).describe('Starting angle of attack'),
    alpha_end: z.number().default(15).describe('Ending angle of attack'),
    alpha_step: z.number().default(1).describe('Angle of attack step'),
    Re: z.number().describe('Reynolds number'),
  },
  async ({ airfoil, alpha_start, alpha_end, alpha_step, Re }) => {
    try {
      const airfoilObj = createAirfoil(airfoil);
      
      const polar = await generatePolar(
        airfoilObj,
        { start: alpha_start, end: alpha_end, step: alpha_step },
        Re
      );
      
      // Analyze polar
      const chars = analyzePolar(polar);
      
      // Format table
      let table = 'α[°]     CL       CD        L/D      CM\n';
      table += '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n';
      
      for (const point of polar.points) {
        const ld = point.CL / point.CD;
        table += `${point.alpha.toFixed(1).padStart(5)}  ${point.CL.toFixed(4).padStart(7)}  ${point.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${point.CM.toFixed(4).padStart(7)}\n`;
      }
      
      const text = `
Polar for ${airfoil} at Re = ${Re.toExponential(2)}
${'═'.repeat(50)}

${table}

Key Characteristics:
  CL_max = ${chars.CL_max.toFixed(3)} at α = ${chars.alpha_CLmax.toFixed(1)}°
  (L/D)_max = ${chars.LD_max.toFixed(1)} at α = ${chars.alpha_LDmax.toFixed(1)}°
  α_0 (zero-lift) = ${chars.alpha_0.toFixed(2)}°
  CL_α = ${chars.CL_alpha.toFixed(3)} per degree
  CD_min = ${chars.CD_min.toFixed(5)}
`.trim();
      
      return {
        content: [{ type: 'text', text }],
      };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `Error: ${error}` }],
        isError: true,
      };
    }
  }
);

// Compare multiple airfoils
server.tool(
  'compare_airfoils',
  {
    airfoils: z.array(z.string()).describe('List of airfoil names to compare'),
    alpha: z.number().default(5).describe('Angle of attack for comparison'),
    Re: z.number().describe('Reynolds number'),
  },
  async ({ airfoils, alpha, Re }) => {
    try {
      const results = [];
      
      for (const name of airfoils) {
        const airfoil = createAirfoil(name);
        const result = await analyze(airfoil, { alpha, Re });
        results.push({ name, ...result });
      }
      
      // Sort by L/D
      results.sort((a, b) => (b.CL / b.CD) - (a.CL / a.CD));
      
      let table = 'Airfoil        CL       CD        L/D      CM\n';
      table += '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n';
      
      for (const r of results) {
        const ld = r.CL / r.CD;
        table += `${r.name.padEnd(14)} ${r.CL.toFixed(4).padStart(7)}  ${r.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${r.CM.toFixed(4).padStart(7)}\n`;
      }
      
      const text = `
Airfoil Comparison at α = ${alpha}°, Re = ${Re.toExponential(2)}
${'═'.repeat(55)}

${table}

Best L/D: ${results[0].name} with L/D = ${(results[0].CL / results[0].CD).toFixed(1)}
`.trim();
      
      return {
        content: [{ type: 'text', text }],
      };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `Error: ${error}` }],
        isError: true,
      };
    }
  }
);

// =============================================================================
// Geometry Tools
// =============================================================================

// Generate NACA airfoil
server.tool(
  'generate_naca',
  {
    designation: z.string().describe('NACA designation (e.g., "2412", "0012")'),
  },
  async ({ designation }) => {
    try {
      const digits = designation.replace(/\D/g, '');
      const airfoil = generateNACA4(digits);
      
      const text = `
Generated NACA ${digits}
${'═'.repeat(30)}

Name: ${airfoil.name}
Source: ${airfoil.source}

Geometry:
  Max thickness: ${((airfoil.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
  Max camber: ${((airfoil.metadata?.maxCamber ?? 0) * 100).toFixed(1)}%
  Camber location: ${((airfoil.metadata?.maxCamberLocation ?? 0) * 100).toFixed(0)}%

Kulfan Parameters:
  Upper weights: [${airfoil.kulfan?.upper_weights.map(w => w.toFixed(3)).join(', ')}]
  Lower weights: [${airfoil.kulfan?.lower_weights.map(w => w.toFixed(3)).join(', ')}]
  TE thickness: ${(airfoil.kulfan?.TE_thickness ?? 0).toFixed(4)}

Coordinates: ${airfoil.coordinates?.x.length ?? 0} points
`.trim();
      
      return {
        content: [{ type: 'text', text }],
      };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `Error: ${error}` }],
        isError: true,
      };
    }
  }
);

// Export airfoil coordinates
server.tool(
  'export_coordinates',
  {
    airfoil: z.string().describe('NACA designation or airfoil name'),
    format: z.enum(['dat', 'json']).default('dat').describe('Export format'),
  },
  async ({ airfoil, format }) => {
    try {
      const airfoilObj = createAirfoil(airfoil);
      
      if (format === 'dat') {
        const dat = exportAirfoilDat(airfoilObj);
        return {
          content: [{ type: 'text', text: dat }],
        };
      } else {
        const json = JSON.stringify({
          name: airfoilObj.name,
          coordinates: airfoilObj.coordinates,
          kulfan: airfoilObj.kulfan,
        }, null, 2);
        return {
          content: [{ type: 'text', text: json }],
        };
      }
    } catch (error) {
      return {
        content: [{ type: 'text', text: `Error: ${error}` }],
        isError: true,
      };
    }
  }
);

// List available airfoils
server.tool(
  'list_airfoils',
  {},
  async () => {
    const airfoils = [
      'NACA 0006', 'NACA 0009', 'NACA 0012', 'NACA 0015', 'NACA 0018',
      'NACA 1408', 'NACA 1410', 'NACA 1412',
      'NACA 2408', 'NACA 2410', 'NACA 2412', 'NACA 2415',
      'NACA 4412', 'NACA 4415', 'NACA 4418',
      'NACA 6409', 'NACA 6412', 'NACA 6415',
    ];
    
    return {
      content: [{ 
        type: 'text', 
        text: `Available Airfoils:\n${airfoils.map(a => `  - ${a}`).join('\n')}` 
      }],
    };
  }
);

// =============================================================================
// Server Startup
// =============================================================================

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  
  console.error('AeroTUI MCP Server started');
}

main().catch((error) => {
  console.error('Failed to start MCP server:', error);
  process.exit(1);
});
