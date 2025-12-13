/**
 * XFOIL Binary Wrapper
 * Subprocess-based interface to XFOIL for high-fidelity analysis
 */

import { spawn, type Subprocess } from 'bun';
import { existsSync } from 'fs';
import type { Airfoil, FlowConditions } from '../../core/types';
import { exportAirfoilDat } from '../../core/airfoil';

// =============================================================================
// Types
// =============================================================================

export interface XfoilConfig {
  /** Path to XFOIL binary */
  binary?: string;
  /** Timeout in milliseconds */
  timeout?: number;
  /** Maximum viscous iterations */
  maxIterations?: number;
}

export interface XfoilFlowConditions {
  alpha?: number;
  cl?: number;
  Re: number;
  Mach?: number;
  Ncrit?: number;
  xtrTop?: number;
  xtrBot?: number;
}

export interface XfoilResult {
  alpha: number;
  CL: number;
  CD: number;
  CDp: number;
  CM: number;
  Top_Xtr: number;
  Bot_Xtr: number;
  converged: boolean;
}

export interface XfoilPolarResult {
  points: XfoilResult[];
  airfoil: string;
  Re: number;
  Mach: number;
  Ncrit: number;
}

// =============================================================================
// XFOIL Wrapper Class
// =============================================================================

export class XfoilWrapper {
  private config: Required<XfoilConfig>;
  
  constructor(config: XfoilConfig = {}) {
    this.config = {
      binary: config.binary || this.findXfoil(),
      timeout: config.timeout || 30000,
      maxIterations: config.maxIterations || 100,
    };
  }
  
  /**
   * Find XFOIL binary in common locations
   */
  private findXfoil(): string {
    const locations = [
      'xfoil',
      '/usr/bin/xfoil',
      '/usr/local/bin/xfoil',
      '/opt/xfoil/bin/xfoil',
      `${process.env.HOME}/.local/bin/xfoil`,
    ];
    
    for (const loc of locations) {
      try {
        const result = Bun.spawnSync(['which', loc]);
        if (result.exitCode === 0) {
          return result.stdout.toString().trim() || loc;
        }
      } catch {
        // Try next location
      }
    }
    
    // Check if xfoil exists at common locations directly
    for (const loc of locations) {
      if (existsSync(loc)) {
        return loc;
      }
    }
    
    throw new Error(
      'XFOIL not found. Install with: apt install xfoil (Linux) or brew install xfoil (macOS)'
    );
  }
  
  /**
   * Single-point analysis
   */
  async analyze(
    airfoil: Airfoil | string,
    conditions: XfoilFlowConditions
  ): Promise<XfoilResult> {
    const commands = this.buildAnalysisCommands(airfoil, conditions);
    const output = await this.execute(commands);
    return this.parseAnalysisOutput(output, conditions);
  }
  
  /**
   * Generate polar (alpha sweep)
   */
  async generatePolar(
    airfoil: Airfoil | string,
    alphaRange: { start: number; end: number; step: number },
    Re: number,
    options: Partial<XfoilFlowConditions> = {}
  ): Promise<XfoilPolarResult> {
    const commands = this.buildPolarCommands(airfoil, alphaRange, Re, options);
    const output = await this.execute(commands);
    return this.parsePolarOutput(output, Re, options);
  }
  
  /**
   * Build XFOIL command sequence for single-point analysis
   */
  private buildAnalysisCommands(
    airfoil: Airfoil | string,
    conditions: XfoilFlowConditions
  ): string[] {
    const cmds: string[] = [];
    
    // Load airfoil
    if (typeof airfoil === 'string') {
      if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
        cmds.push(airfoil.toUpperCase());
      } else {
        cmds.push(`LOAD ${airfoil}`);
      }
    } else {
      // Write airfoil to temp file
      const tempFile = `/tmp/xfoil_airfoil_${Date.now()}.dat`;
      Bun.write(tempFile, exportAirfoilDat(airfoil));
      cmds.push(`LOAD ${tempFile}`);
    }
    
    // Panel settings
    cmds.push('PANE');
    
    // Enter OPER mode
    cmds.push('OPER');
    
    // Set viscous parameters
    cmds.push(`VISC ${conditions.Re}`);
    if (conditions.Mach) cmds.push(`MACH ${conditions.Mach}`);
    cmds.push(`ITER ${this.config.maxIterations}`);
    
    // Set transition parameters
    if (conditions.Ncrit !== undefined || 
        conditions.xtrTop !== undefined || 
        conditions.xtrBot !== undefined) {
      cmds.push('VPAR');
      if (conditions.Ncrit !== undefined) cmds.push(`N ${conditions.Ncrit}`);
      if (conditions.xtrTop !== undefined || conditions.xtrBot !== undefined) {
        const top = conditions.xtrTop ?? 1.0;
        const bot = conditions.xtrBot ?? 1.0;
        cmds.push(`XTR ${top} ${bot}`);
      }
      cmds.push(''); // Exit VPAR
    }
    
    // Run analysis
    if (conditions.alpha !== undefined) {
      cmds.push(`ALFA ${conditions.alpha}`);
    } else if (conditions.cl !== undefined) {
      cmds.push(`CL ${conditions.cl}`);
    }
    
    // Exit
    cmds.push('');
    cmds.push('QUIT');
    
    return cmds;
  }
  
  /**
   * Build XFOIL command sequence for polar generation
   */
  private buildPolarCommands(
    airfoil: Airfoil | string,
    alphaRange: { start: number; end: number; step: number },
    Re: number,
    options: Partial<XfoilFlowConditions>
  ): string[] {
    const cmds: string[] = [];
    
    // Load airfoil
    if (typeof airfoil === 'string') {
      if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
        cmds.push(airfoil.toUpperCase());
      } else {
        cmds.push(`LOAD ${airfoil}`);
      }
    } else {
      const tempFile = `/tmp/xfoil_airfoil_${Date.now()}.dat`;
      Bun.write(tempFile, exportAirfoilDat(airfoil));
      cmds.push(`LOAD ${tempFile}`);
    }
    
    cmds.push('PANE');
    cmds.push('OPER');
    cmds.push(`VISC ${Re}`);
    if (options.Mach) cmds.push(`MACH ${options.Mach}`);
    cmds.push(`ITER ${this.config.maxIterations}`);
    
    // Viscous parameters
    if (options.Ncrit !== undefined) {
      cmds.push('VPAR');
      cmds.push(`N ${options.Ncrit}`);
      cmds.push('');
    }
    
    // Enable polar accumulation
    cmds.push('PACC');
    cmds.push(''); // No save file
    cmds.push(''); // No dump file
    
    // Run alpha sequence
    cmds.push(`ASEQ ${alphaRange.start} ${alphaRange.end} ${alphaRange.step}`);
    
    // Disable polar accumulation and print
    cmds.push('PACC');
    cmds.push('PLIS'); // Print polar to stdout
    
    cmds.push('');
    cmds.push('QUIT');
    
    return cmds;
  }
  
  /**
   * Execute XFOIL with given commands
   */
  private async execute(commands: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const proc = spawn({
        cmd: [this.config.binary],
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      
      let stdout = '';
      let stderr = '';
      let resolved = false;
      
      // Timeout handler
      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          proc.kill();
          reject(new Error(`XFOIL timed out after ${this.config.timeout}ms`));
        }
      }, this.config.timeout);
      
      // Read stdout
      const readStdout = async () => {
        const reader = proc.stdout.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          stdout += decoder.decode(value, { stream: true });
        }
      };
      
      // Read stderr
      const readStderr = async () => {
        const reader = proc.stderr.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          stderr += decoder.decode(value, { stream: true });
        }
      };
      
      // Handle exit
      proc.exited.then((code) => {
        clearTimeout(timer);
        if (!resolved) {
          resolved = true;
          if (code === 0 || stdout.includes('QUIT')) {
            resolve(stdout);
          } else {
            reject(new Error(`XFOIL exited with code ${code}: ${stderr}`));
          }
        }
      });
      
      // Start reading
      readStdout();
      readStderr();
      
      // Send commands - Bun's stdin is a FileSink
      const stdin = proc.stdin;
      if (stdin) {
        stdin.write(new TextEncoder().encode(commands.join('\n')));
        stdin.end();
      }
    });
  }
  
  /**
   * Parse single-point analysis output
   */
  private parseAnalysisOutput(output: string, conditions: XfoilFlowConditions): XfoilResult {
    // Look for result line like:
    // alpha =   5.000    CL =  0.8234
    // CD =  0.01234    CDp =  0.00234    CM = -0.0567
    
    const alphaMatch = output.match(/alpha\s*=\s*([-\d.]+)/i);
    const clMatch = output.match(/CL\s*=\s*([-\d.]+)/i);
    const cdMatch = output.match(/CD\s*=\s*([-\d.]+)/i);
    const cdpMatch = output.match(/CDp\s*=\s*([-\d.]+)/i);
    const cmMatch = output.match(/CM\s*=\s*([-\d.]+)/i);
    const xtrMatches = output.match(/Xtr\s*=\s*([\d.]+)/gi);
    
    const converged = !output.includes('VISCAL:  Convergence failed');
    
    return {
      alpha: alphaMatch ? parseFloat(alphaMatch[1]) : (conditions.alpha ?? NaN),
      CL: clMatch ? parseFloat(clMatch[1]) : NaN,
      CD: cdMatch ? parseFloat(cdMatch[1]) : NaN,
      CDp: cdpMatch ? parseFloat(cdpMatch[1]) : NaN,
      CM: cmMatch ? parseFloat(cmMatch[1]) : NaN,
      Top_Xtr: xtrMatches?.[0] ? parseFloat(xtrMatches[0].split('=')[1]) : NaN,
      Bot_Xtr: xtrMatches?.[1] ? parseFloat(xtrMatches[1].split('=')[1]) : NaN,
      converged,
    };
  }
  
  /**
   * Parse polar output from PLIS command
   */
  private parsePolarOutput(
    output: string,
    Re: number,
    options: Partial<XfoilFlowConditions>
  ): XfoilPolarResult {
    const lines = output.split('\n');
    const points: XfoilResult[] = [];
    
    let inTable = false;
    for (const line of lines) {
      // Detect table header
      if (line.includes('alpha') && line.includes('CL') && line.includes('CD')) {
        inTable = true;
        continue;
      }
      if (line.includes('----')) continue;
      if (!inTable) continue;
      if (line.trim() === '') {
        inTable = false;
        continue;
      }
      
      const values = line.trim().split(/\s+/).map(parseFloat);
      if (values.length >= 7 && !isNaN(values[0])) {
        points.push({
          alpha: values[0],
          CL: values[1],
          CD: values[2],
          CDp: values[3],
          CM: values[4],
          Top_Xtr: values[5],
          Bot_Xtr: values[6],
          converged: true,
        });
      }
    }
    
    return {
      points,
      airfoil: 'analyzed',
      Re,
      Mach: options.Mach ?? 0,
      Ncrit: options.Ncrit ?? 9,
    };
  }
}

// =============================================================================
// Convenience Functions
// =============================================================================

let defaultWrapper: XfoilWrapper | null = null;

/**
 * Get default XFOIL wrapper instance
 */
export function getXfoil(): XfoilWrapper {
  if (!defaultWrapper) {
    defaultWrapper = new XfoilWrapper();
  }
  return defaultWrapper;
}

/**
 * Quick single-point analysis
 */
export async function analyzeWithXfoil(
  airfoil: Airfoil | string,
  alpha: number,
  Re: number,
  options: Partial<XfoilFlowConditions> = {}
): Promise<XfoilResult> {
  const wrapper = getXfoil();
  return wrapper.analyze(airfoil, { ...options, alpha, Re });
}
