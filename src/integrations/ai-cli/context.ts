/**
 * AI CLI Context Serialization
 *
 * Builds and serializes context from app state for AI CLI tools.
 */

import type { AeroContext } from "./types";
import { state } from "../../tui/stores/appStore";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

// =============================================================================
// Context Building
// =============================================================================

/**
 * Build AeroContext from current app state
 */
export function buildContextFromState(): AeroContext {
	const context: AeroContext = {};

	// Add selected airfoil
	if (state.selectedAirfoil) {
		// Convert AirfoilCoordinates to array format if available
		let coords: Array<{ x: number; y: number }> | undefined;
		if (state.selectedAirfoil.coordinates) {
			const { x, y } = state.selectedAirfoil.coordinates;
			coords = x.map((xVal, i) => ({ x: xVal, y: y[i] }));
		}

		context.airfoil = {
			name: state.selectedAirfoil.name,
			coordinates: coords,
			source: state.selectedAirfoil.source,
		};
	}

	// Add current analysis result
	if (state.currentResult) {
		context.analysisResult = {
			alpha: state.currentResult.alpha,
			CL: state.currentResult.CL,
			CD: state.currentResult.CD,
			CM: state.currentResult.CM,
			engine: state.currentResult.source,
		};
	}

	// Add current polar data
	if (state.currentPolar) {
		context.polarData = {
			Re: state.currentPolar.Re,
			Mach: state.currentPolar.Mach,
			points: state.currentPolar.points.map((p) => ({
				alpha: p.alpha,
				CL: p.CL,
				CD: p.CD,
				CM: p.CM,
			})),
		};
	}

	// Add analysis settings
	if (state.analysisSettings) {
		context.settings = {
			Re: state.analysisSettings.Re,
			Mach: state.analysisSettings.Mach,
			Ncrit: state.analysisSettings.Ncrit,
			alphaMin: state.analysisSettings.alphaMin,
			alphaMax: state.analysisSettings.alphaMax,
			alphaStep: state.analysisSettings.alphaStep,
		};
	}

	// Add MCP server info
	context.mcpServer = {
		command: "bun",
		args: ["run", "src/mcp/server.ts"],
	};

	return context;
}

// =============================================================================
// Context Serialization
// =============================================================================

/**
 * Serialize context for inclusion in prompts
 */
export function serializeContextForPrompt(context: AeroContext): string {
	const parts: string[] = [];

	if (context.airfoil) {
		parts.push(`## Current Airfoil: ${context.airfoil.name}`);
		if (context.airfoil.source) {
			parts.push(`Source: ${context.airfoil.source}`);
		}
		if (context.airfoil.coordinates?.length) {
			parts.push(`Points: ${context.airfoil.coordinates.length}`);
		}
	}

	if (context.analysisResult) {
		const r = context.analysisResult;
		parts.push("\n## Latest Analysis Result");
		parts.push(`- Alpha: ${r.alpha.toFixed(2)}°`);
		parts.push(`- CL: ${r.CL.toFixed(4)}`);
		parts.push(`- CD: ${r.CD.toFixed(5)}`);
		if (r.CM !== undefined) parts.push(`- CM: ${r.CM.toFixed(4)}`);
		if (r.Cpmin !== undefined) parts.push(`- Cpmin: ${r.Cpmin.toFixed(3)}`);
		if (r.engine) parts.push(`- Engine: ${r.engine}`);
	}

	if (context.polarData) {
		const p = context.polarData;
		parts.push("\n## Current Polar");
		parts.push(`- Reynolds: ${p.Re.toExponential(2)}`);
		if (p.Mach) parts.push(`- Mach: ${p.Mach.toFixed(2)}`);
		parts.push(`- Points: ${p.points.length}`);

		// Add summary stats
		if (p.points.length > 0) {
			const maxCL = Math.max(...p.points.map((pt) => pt.CL));
			const minCD = Math.min(...p.points.map((pt) => pt.CD));
			const maxLDpt = p.points.reduce((best, pt) => {
				const ld = pt.CL / pt.CD;
				const bestLd = best.CL / best.CD;
				return ld > bestLd ? pt : best;
			});
			parts.push(`- CL_max: ${maxCL.toFixed(3)}`);
			parts.push(`- CD_min: ${minCD.toFixed(5)}`);
			parts.push(`- L/D_max: ${(maxLDpt.CL / maxLDpt.CD).toFixed(1)} @ α=${maxLDpt.alpha.toFixed(1)}°`);
		}
	}

	if (context.settings) {
		const s = context.settings;
		parts.push("\n## Analysis Settings");
		parts.push(`- Re: ${s.Re.toExponential(2)}`);
		parts.push(`- Mach: ${s.Mach.toFixed(2)}`);
		parts.push(`- N-crit: ${s.Ncrit}`);
		parts.push(`- Alpha range: ${s.alphaMin}° to ${s.alphaMax}° (step: ${s.alphaStep}°)`);
	}

	return parts.join("\n");
}

/**
 * Serialize context as JSON
 */
export function serializeContextAsJSON(context: AeroContext): string {
	return JSON.stringify(context, null, 2);
}

// =============================================================================
// Context File Management
// =============================================================================

/**
 * Get the AeroTUI config directory
 */
export function getConfigDir(): string {
	const home = os.homedir();
	return path.join(home, ".aerotui");
}

/**
 * Ensure the config directory exists
 */
export function ensureConfigDir(): string {
	const dir = getConfigDir();
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir, { recursive: true });
	}
	return dir;
}

/**
 * Write context to a file for AI CLI tools
 */
export function writeContextToFile(context: AeroContext): string {
	const dir = ensureConfigDir();
	const filePath = path.join(dir, "context.json");
	fs.writeFileSync(filePath, serializeContextAsJSON(context));
	return filePath;
}

/**
 * Read context from file
 */
export function readContextFromFile(): AeroContext | null {
	const filePath = path.join(getConfigDir(), "context.json");
	if (!fs.existsSync(filePath)) {
		return null;
	}
	try {
		const content = fs.readFileSync(filePath, "utf-8");
		return JSON.parse(content) as AeroContext;
	} catch {
		return null;
	}
}

/**
 * Clean up context file
 */
export function cleanupContextFile(): void {
	const filePath = path.join(getConfigDir(), "context.json");
	if (fs.existsSync(filePath)) {
		fs.unlinkSync(filePath);
	}
}

// =============================================================================
// MCP Configuration
// =============================================================================

/**
 * Write MCP server configuration for AI CLI tools
 */
export function writeMCPConfig(): string {
	const dir = ensureConfigDir();
	const configPath = path.join(dir, ".mcp.json");

	const config = {
		mcpServers: {
			aerotui: {
				command: "bun",
				args: ["run", path.join(process.cwd(), "src/mcp/server.ts")],
			},
		},
	};

	fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
	return configPath;
}

/**
 * Get the MCP config path
 */
export function getMCPConfigPath(): string {
	return path.join(getConfigDir(), ".mcp.json");
}

export default {
	buildContextFromState,
	serializeContextForPrompt,
	serializeContextAsJSON,
	writeContextToFile,
	readContextFromFile,
	cleanupContextFile,
	writeMCPConfig,
	getMCPConfigPath,
	getConfigDir,
	ensureConfigDir,
};
