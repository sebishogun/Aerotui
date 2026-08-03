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
import { getDataDir } from "../../core/paths";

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

	// Add session history - polars generated this session
	if (state.sessionPolars && state.sessionPolars.length > 0) {
		context.sessionPolars = state.sessionPolars.map((p) => ({
			airfoilName: p.airfoilName,
			Re: p.Re,
			points: p.points,
			maxLD: p.maxLD,
			maxCL: p.maxCL,
		}));
	}

	// Add session history - recent analyses
	if (state.sessionAnalyses && state.sessionAnalyses.length > 0) {
		context.recentAnalyses = state.sessionAnalyses.map((a) => ({
			airfoilName: a.airfoilName,
			alpha: a.alpha,
			CL: a.CL,
			CD: a.CD,
			timestamp: a.timestamp.toISOString(),
		}));
	}

	// Add session summary
	const polarCount = state.sessionPolars?.length || 0;
	const analysisCount = state.sessionAnalyses?.length || 0;
	if (polarCount > 0 || analysisCount > 0) {
		const airfoils = new Set([
			...state.sessionPolars.map(p => p.airfoilName),
			...state.sessionAnalyses.map(a => a.airfoilName),
		]);
		context.sessionSummary = `Session activity: ${polarCount} polars, ${analysisCount} quick analyses, ${airfoils.size} unique airfoils analyzed`;
	}

	return context;
}

// =============================================================================
// Context Serialization
// =============================================================================

/**
 * Strip ANSI escape sequences (colours, cursor moves, the agents' status chrome)
 * from streamed agent output so it doesn't show up as `[0m`-style garbage in the
 * chat panel.
 */
// Build the ANSI matcher from char codes so the source has no raw control bytes.
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ANSI_RE = new RegExp(ESC + "\\[[0-9;?]*[ -/]*[@-~]|" + ESC + "\\][^" + BEL + "]*" + BEL + "|" + ESC, "g");
export function stripAnsi(text: string): string {
	return text.replace(ANSI_RE, "");
}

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

	// Add session summary if available
	if (context.sessionSummary) {
		parts.push(`\n## ${context.sessionSummary}`);
	}

	// Add session polars (brief summary)
	if (context.sessionPolars && context.sessionPolars.length > 0) {
		parts.push("\n## Polars Generated This Session");
		for (const p of context.sessionPolars.slice(-5)) {  // Last 5
			parts.push(`- ${p.airfoilName} @ Re=${p.Re.toExponential(1)}: ${p.points} pts, L/D_max=${p.maxLD.toFixed(1)}, CL_max=${p.maxCL.toFixed(3)}`);
		}
	}

	// Add recent analyses
	if (context.recentAnalyses && context.recentAnalyses.length > 0) {
		parts.push("\n## Recent Analyses");
		for (const a of context.recentAnalyses.slice(-5)) {  // Last 5
			parts.push(`- ${a.airfoilName} @ α=${a.alpha}°: CL=${a.CL.toFixed(4)}, CD=${a.CD.toFixed(5)}`);
		}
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
 * Get the AeroTUI config directory (honors AEROTUI_HOME via getDataDir —
 * hardcoding homedir() here bypassed isolation, same family as the session bug).
 */
export function getConfigDir(): string {
	return getDataDir();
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
	} catch (err) {
		/* context file corrupted or incompatible — return null so caller uses defaults */
		console.error("Failed to read AI CLI context file:", err);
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
 * Get absolute path to MCP server
 */
function getMCPServerPath(): string {
	return path.resolve(__dirname, "../../mcp/server.ts");
}

/**
 * Get the MCP config object
 */
function getMCPConfigObject(): Record<string, unknown> {
	const serverPath = getMCPServerPath();
	const vaultDir = path.join(getConfigDir(), "vault");
	const localLib = path.join(os.homedir(), ".local", "lib");

	// Include LD_LIBRARY_PATH for OpenVSP Python API (needs libcminpack)
	const ldLibraryPath = process.env.LD_LIBRARY_PATH
		? `${localLib}:${process.env.LD_LIBRARY_PATH}`
		: localLib;

	return {
		mcpServers: {
			aerotui: {
				command: "bun",
				args: ["run", serverPath],
				env: {
					AEROTUI_VAULT_DIR: vaultDir,
					LD_LIBRARY_PATH: ldLibraryPath,
				},
			},
		},
	};
}

/**
 * Write MCP server configuration for AI CLI tools
 */
export function writeMCPConfig(): string {
	const dir = ensureConfigDir();
	const configPath = path.join(dir, ".mcp.json");
	const config = getMCPConfigObject();
	fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
	return configPath;
}

/**
 * Get the MCP config path
 */
export function getMCPConfigPath(): string {
	return path.join(getConfigDir(), ".mcp.json");
}

/**
 * Set up MCP configuration system-wide for ALL AI agents
 * Writes to all standard MCP config locations
 */
export async function setupSystemWideMCP(): Promise<{ locations: string[]; errors: string[] }> {
	const config = getMCPConfigObject();

	// Standard `mcpServers`-format locations (Claude Code + generic MCP readers).
	// OpenCode is NOT here — it uses a different file/format (opencode.json), so
	// it's handled by setupOpenCodeMCP() below.
	const locations = [
		path.join(getDataDir(), ".mcp.json"),                     // AeroTUI native (honors AEROTUI_HOME)
		path.join(os.homedir(), ".claude", "mcp.json"),           // Claude Code
		path.join(os.homedir(), ".config", "mcp", "servers.json"), // Generic MCP
		path.join(os.homedir(), ".mcp.json"),                     // Root fallback
	];

	const written: string[] = [];
	const errors: string[] = [];

	for (const loc of locations) {
		try {
			const dir = path.dirname(loc);
			if (!fs.existsSync(dir)) {
				fs.mkdirSync(dir, { recursive: true });
			}
			// MERGE into any existing config — these files are shared with the user's
			// OTHER MCP servers, so a blind overwrite would silently delete them. Keep
			// their servers + top-level keys; only add/replace our own under mcpServers.
			let out: Record<string, unknown> = config as Record<string, unknown>;
			if (fs.existsSync(loc)) {
				try {
					const existing = JSON.parse(fs.readFileSync(loc, "utf-8")) as Record<string, unknown>;
					const ours = config as { mcpServers?: Record<string, unknown> };
					out = {
						...existing,
						...config,
						mcpServers: {
							...((existing.mcpServers as Record<string, unknown>) ?? {}),
							...(ours.mcpServers ?? {}),
						},
					};
				} catch {
					/* existing file is unparseable — fall back to writing ours fresh */
				}
			}
			fs.writeFileSync(loc, JSON.stringify(out, null, 2));
			written.push(loc);
		} catch (err) {
			errors.push(`${loc}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	// OpenCode uses opencode.json + an `mcp` key with its own server shape.
	try {
		written.push(await setupOpenCodeMCP());
	} catch (err) {
		errors.push(`opencode: ${err instanceof Error ? err.message : String(err)}`);
	}

	return { locations: written, errors };
}

/**
 * Build the AeroTUI MCP entry in OpenCode's own format
 * (https://opencode.ai/config.json): a local MCP server with a command array.
 */
function getOpenCodeMcpEntry(): Record<string, unknown> {
	const serverPath = getMCPServerPath();
	const vaultDir = path.join(getConfigDir(), "vault");
	const localLib = path.join(os.homedir(), ".local", "lib");
	const ldLibraryPath = process.env.LD_LIBRARY_PATH
		? `${localLib}:${process.env.LD_LIBRARY_PATH}`
		: localLib;
	return {
		type: "local",
		command: ["bun", "run", serverPath],
		enabled: true,
		environment: {
			AEROTUI_VAULT_DIR: vaultDir,
			LD_LIBRARY_PATH: ldLibraryPath,
		},
	};
}

/**
 * Register AeroTUI's MCP server with OpenCode.
 *
 * OpenCode reads `~/.config/opencode/opencode.json` (NOT `mcp.json`) and uses an
 * `mcp` key with its own server shape — so we merge an `mcp.aerotui` entry into
 * that file, preserving the user's existing config (providers, theme, …) and
 * backing it up first.
 */
export async function setupOpenCodeMCP(): Promise<string> {
	const opencodeDir = path.join(os.homedir(), ".config", "opencode");
	const configPath = path.join(opencodeDir, "opencode.json");
	if (!fs.existsSync(opencodeDir)) {
		fs.mkdirSync(opencodeDir, { recursive: true });
	}

	// Read + parse the existing config (tolerate empty / invalid).
	let config: Record<string, unknown> = {};
	if (fs.existsSync(configPath)) {
		try {
			const raw = fs.readFileSync(configPath, "utf-8").trim();
			if (raw) config = JSON.parse(raw) as Record<string, unknown>;
		} catch {
			/* unparseable — start fresh, but we back up the original below */
		}
		try {
			fs.copyFileSync(configPath, `${configPath}.aerotui.bak`);
		} catch {
			/* best-effort backup */
		}
	}

	// Merge in our entry without clobbering other servers.
	const mcp =
		config.mcp && typeof config.mcp === "object"
			? (config.mcp as Record<string, unknown>)
			: {};
	mcp.aerotui = getOpenCodeMcpEntry();
	config.mcp = mcp;
	if (!config.$schema) config.$schema = "https://opencode.ai/config.json";

	fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
	return configPath;
}

/**
 * Set up MCP configuration for Claude Code
 * Copies config to ~/.claude/mcp.json
 */
export async function setupClaudeCodeMCP(): Promise<void> {
	const config = getMCPConfigObject() as { mcpServers?: Record<string, unknown> };

	// Claude Code reads from ~/.claude/mcp.json
	const claudeDir = path.join(os.homedir(), ".claude");
	const claudeMcpPath = path.join(claudeDir, "mcp.json");

	// Create directory if needed
	if (!fs.existsSync(claudeDir)) {
		fs.mkdirSync(claudeDir, { recursive: true });
	}

	// MERGE — do not clobber the user's other Claude Code MCP servers.
	let out: Record<string, unknown> = config as Record<string, unknown>;
	if (fs.existsSync(claudeMcpPath)) {
		try {
			const existing = JSON.parse(fs.readFileSync(claudeMcpPath, "utf-8")) as Record<string, unknown>;
			out = {
				...existing,
				...config,
				mcpServers: {
					...((existing.mcpServers as Record<string, unknown>) ?? {}),
					...(config.mcpServers ?? {}),
				},
			};
		} catch {
			/* unparseable — write ours fresh */
		}
	}
	fs.writeFileSync(claudeMcpPath, JSON.stringify(out, null, 2));
}

/**
 * Validate that MCP server can be spawned
 */
export async function validateMCPSetup(): Promise<{ ok: boolean; error?: string }> {
	try {
		const serverPath = getMCPServerPath();
		if (!fs.existsSync(serverPath)) {
			return { ok: false, error: `MCP server not found: ${serverPath}` };
		}

		// Try to spawn the server briefly
		const proc = Bun.spawn(["bun", "run", serverPath], {
			stdout: "pipe",
			stderr: "pipe",
			stdin: "pipe",
		});

		// Give it a moment to start, then kill it
		await new Promise((resolve) => setTimeout(resolve, 500));
		proc.kill();

		return { ok: true };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
}

// =============================================================================
// MCP System Prompt
// =============================================================================

/**
 * Get the system prompt that tells AI about available MCP tools
 * This should be prepended to prompts so the AI knows to use the tools
 */
export function getMCPSystemPrompt(): string {
	return `You have access to AeroTUI MCP tools for aerodynamic analysis. USE THESE TOOLS when the user asks for analysis, polar generation, or OpenVSP operations.

## ANALYSIS TOOLS (use for aerodynamic analysis)
- analyze_airfoil(airfoil, alpha, Re, Mach?, Ncrit?) - Single-point viscous analysis
- generate_polar(airfoil, Re, alpha_start, alpha_end, alpha_step?) - Generate full polar sweep
- generate_cl_polar(airfoil, Re, cl_start, cl_end, cl_step?) - CL-targeted polar (XFOIL CSEQ)
- get_cp_distribution(airfoil, alpha, Re) - Pressure coefficient distribution
- get_bl_data(airfoil, alpha, Re) - Boundary layer data (H, Cf, transition)
- compare_airfoils(airfoils[], alpha, Re) - Compare multiple airfoils
- analyze_stall(airfoil, Re) - Stall characteristics analysis

## GEOMETRY TOOLS
- generate_naca(designation) - Generate NACA 4/5-digit airfoil
- export_coordinates(airfoil, format) - Export as .dat, CSV, or JSON
- list_airfoils() - List available airfoil database

## VAULT TOOLS (save/load analysis results)
- vault_save_polar(airfoil, Re, polar, notes?, tags?) - Save polar to persistent storage
- vault_list_polars(airfoil?, limit?) - List saved polars
- vault_get_polar(id) - Retrieve a specific polar
- vault_delete_polar(id) - Delete a polar
- vault_export_polar(id, format) - Export polar as CSV/JSON/XFOIL format

## OPENVSP TOOLS (3D aircraft design - CREATE geometry from scratch!)
- vsp_check_status() - Check if OpenVSP is installed and available
- vsp_create_model(name?) - Create a NEW empty OpenVSP model
- vsp_add_wing(span, rootChord, tipChord?, sweep?, dihedral?, twist?, airfoilFile?) - Add a wing to the model
- vsp_add_fuselage(length, diameter, name?) - Add a fuselage to the model
- vsp_set_wing_airfoil(wingId, airfoil, sectionIndex?) - Apply an AeroTUI airfoil to a wing
- vsp_save_model(filepath) - Save the model to a .vsp3 file
- vsp_open_gui(filepath?) - OPEN THE OPENVSP GUI to visualize the geometry! Call this after creating/loading a model!
- vsp_export_model(filepath, format) - Export to STL/OBJ/STEP/IGES/DXF/SVG
- vsp_load_model(file_path) - Load an existing .vsp3 model file
- vsp_list_components() - List components in loaded model
- vsp_run_vspaero(alpha, mach?, analysisType?) - Run VSPAero CFD analysis

IMPORTANT: After creating geometry, ALWAYS call vsp_open_gui() to open OpenVSP and show the model to the user!

## INVERSE DESIGN
- inverse_design(airfoil, mode, target_cp?) - MDES/QDES inverse airfoil design

IMPORTANT: When the user asks for analysis, actually CALL these tools - don't just describe what you would do. The tools return real data.

Current session context is provided below.`;
}

/**
 * Get a short system prompt for headless mode
 */
export function getMCPSystemPromptShort(): string {
	return `You have AeroTUI MCP tools available. Use them for aerodynamic analysis:
- analyze_airfoil, generate_polar, get_cp_distribution, get_bl_data
- vault_save_polar, vault_list_polars, vault_export_polar
- vsp_check_status, vsp_load_model, vsp_run_vspaero
Actually call these tools when asked for analysis.`;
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
	setupOpenCodeMCP,
	setupClaudeCodeMCP,
	setupSystemWideMCP,
	validateMCPSetup,
	getMCPSystemPrompt,
	getMCPSystemPromptShort,
};
