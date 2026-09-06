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
import { fileURLToPath } from "node:url";
import { getDataDir, getDefaultVaultDir } from "../../core/paths";
import { atomicWrite } from "../../core/atomic-write";
import { readStreamTextSafe } from "../../core/streams";

// Set by both executable builds, never inferred from the executable's name or
// the caller's environment. Source development runs under the current Bun.
declare const __AEROTUI_COMPILED__: boolean;
const compiled = typeof __AEROTUI_COMPILED__ !== "undefined" && __AEROTUI_COMPILED__;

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
	context.mcpServer = getMCPLaunchCommand();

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
 * Resolve one launch command for config files, agent context and validation.
 * Arguments stay separate so installation paths may contain spaces or Unicode.
 */
function getMCPLaunchCommand(): { command: string; args: string[] } {
	return {
		command: process.execPath,
		args: compiled
			? ["--mcp"]
			: ["run", fileURLToPath(new URL("../../cli/mcp-server.ts", import.meta.url))],
	};
}

/**
 * Get the MCP config object
 */
function getMCPConfigObject(): Record<string, unknown> {
	const launch = getMCPLaunchCommand();
	const vaultDir = getDefaultVaultDir();
	const localLib = path.join(os.homedir(), ".local", "lib");

	// Include LD_LIBRARY_PATH for OpenVSP Python API (needs libcminpack)
	const ldLibraryPath = process.env.LD_LIBRARY_PATH
		? `${localLib}:${process.env.LD_LIBRARY_PATH}`
		: localLib;

	return {
		mcpServers: {
			aerotui: {
				...launch,
				env: {
					AEROTUI_VAULT: vaultDir,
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

export interface MCPSetupOptions {
	/** Standard mcpServers-format targets. Defaults to supported user locations. */
	standardPaths?: string[];
	/** OpenCode opencode.json target. Set to null to skip OpenCode. */
	openCodePath?: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readExistingConfig(configPath: string): {
	config: Record<string, unknown>;
	raw: string | null;
} {
	if (!fs.existsSync(configPath)) return { config: {}, raw: null };
	const raw = fs.readFileSync(configPath, "utf8");
	if (!raw.trim()) return { config: {}, raw };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!isRecord(parsed)) throw new Error("Invalid JSON: expected a top-level object");
	return { config: parsed, raw };
}

function existingSection(
	config: Record<string, unknown>,
	key: "mcpServers" | "mcp",
): Record<string, unknown> {
	const value = config[key];
	if (value === undefined) return {};
	if (!isRecord(value)) throw new Error(`Invalid ${key}: expected an object`);
	return value;
}

async function writeMCPConfigTarget(
	configPath: string,
	format: "standard" | "opencode",
): Promise<void> {
	const { config, raw } = readExistingConfig(configPath);
	let merged: Record<string, unknown>;
	if (format === "standard") {
		const ours = getMCPConfigObject() as { mcpServers: Record<string, unknown> };
		merged = {
			...config,
			mcpServers: {
				...existingSection(config, "mcpServers"),
				...ours.mcpServers,
			},
		};
	} else {
		merged = {
			...config,
			$schema: config.$schema ?? "https://opencode.ai/config.json",
			mcp: {
				...existingSection(config, "mcp"),
				aerotui: getOpenCodeMcpEntry(),
			},
		};
	}

	if (raw !== null) await atomicWrite(`${configPath}.aerotui.bak`, raw);
	await atomicWrite(configPath, `${JSON.stringify(merged, null, 2)}\n`);
}

/** Explicitly register AeroTUI at the supported MCP config locations. */
export async function setupSystemWideMCP(
	options?: MCPSetupOptions,
): Promise<{ locations: string[]; errors: string[] }> {
	const standardPaths = options?.standardPaths ?? [
		path.join(getDataDir(), ".mcp.json"),
		path.join(os.homedir(), ".claude", "mcp.json"),
		path.join(os.homedir(), ".config", "mcp", "servers.json"),
		path.join(os.homedir(), ".mcp.json"),
	];
	const openCodePath = options?.openCodePath === undefined
		? path.join(os.homedir(), ".config", "opencode", "opencode.json")
		: options.openCodePath;
	const written: string[] = [];
	const errors: string[] = [];

	for (const configPath of new Set(standardPaths)) {
		try {
			await writeMCPConfigTarget(configPath, "standard");
			written.push(configPath);
		} catch (error) {
			errors.push(`${configPath}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	if (openCodePath) {
		try {
			await writeMCPConfigTarget(openCodePath, "opencode");
			written.push(openCodePath);
		} catch (error) {
			errors.push(`${openCodePath}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	return { locations: written, errors };
}

/**
 * Build the AeroTUI MCP entry in OpenCode's own format
 * (https://opencode.ai/config.json): a local MCP server with a command array.
 */
function getOpenCodeMcpEntry(): Record<string, unknown> {
	const launch = getMCPLaunchCommand();
	const vaultDir = getDefaultVaultDir();
	const localLib = path.join(os.homedir(), ".local", "lib");
	const ldLibraryPath = process.env.LD_LIBRARY_PATH
		? `${localLib}:${process.env.LD_LIBRARY_PATH}`
		: localLib;
	return {
		type: "local",
		command: [launch.command, ...launch.args],
		enabled: true,
		environment: {
			AEROTUI_VAULT: vaultDir,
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
export async function setupOpenCodeMCP(configPath?: string): Promise<string> {
	const target = configPath ?? path.join(os.homedir(), ".config", "opencode", "opencode.json");
	await writeMCPConfigTarget(target, "opencode");
	return target;
}

/**
 * Set up MCP configuration for Claude Code
 * Copies config to ~/.claude/mcp.json
 */
export async function setupClaudeCodeMCP(configPath?: string): Promise<void> {
	const target = configPath ?? path.join(os.homedir(), ".claude", "mcp.json");
	await writeMCPConfigTarget(target, "standard");
}

export interface MCPValidateOptions {
	/** Source-only test seam. By default probe the same launch as generated config. */
	serverPath?: string;
	/** How long the server must stay alive to count as healthy (default 500ms). */
	healthWindowMs?: number;
	/** TERM->KILL grace for killing the live probe (default 1000ms). */
	killGraceMs?: number;
}

/**
 * Validate that the MCP server can be spawned.
 *
 * Distinguishes an EARLY EXIT (zero OR non-zero — a stdio server must stay
 * alive, so any exit inside the health window is a failure carrying the code +
 * stderr tail) from a server that is ALIVE THROUGH the health window (ok — the
 * probe is then killed and AWAITED, with TERM->KILL escalation, and every
 * timer is cleared).
 */
export async function validateMCPSetup(
	opts: MCPValidateOptions = {},
): Promise<{ ok: boolean; error?: string }> {
	const { healthWindowMs = 500, killGraceMs = 1000 } = opts;
	try {
		const launch = getMCPLaunchCommand();
		if (opts.serverPath !== undefined) {
			if (compiled) return { ok: false, error: "A source MCP probe override requires running AeroTUI from source" };
			launch.args = ["run", opts.serverPath];
		}
		const serverPath = compiled ? launch.command : launch.args[1];
		if (!fs.existsSync(serverPath)) {
			return { ok: false, error: `MCP server not found: ${serverPath}` };
		}

		// Try to spawn the server briefly
		const proc = Bun.spawn([launch.command, ...launch.args], {
			stdout: "pipe",
			stderr: "pipe",
			stdin: "pipe",
		});

		let healthTimer: ReturnType<typeof setTimeout> | undefined;
		let escTimer: ReturnType<typeof setTimeout> | undefined;

		const clean = (): void => {
			clearTimeout(healthTimer);
			clearTimeout(escTimer);
		};

		// Race DIRECTLY on the exit — draining stderr must never gate exit
		// detection (a descendant holding the probe's stderr fd open would make
		// a full stderr read hang and turn an early exit into "healthy").
		const exited = proc.exited.catch(() => -1);
		// Bounded best-effort stderr tail, collected concurrently. Bounded by
		// readStreamTextSafe's byte cap AND a 250ms race so a held-open/slow fd
		// can't stall the error path.
		const stderrTail = (async () => {
			const tail = await readStreamTextSafe(proc.stderr, 4096);
			return tail.trim().split("\n").slice(-3).join("\n");
		})();
		// Alive through the health window.
		const alive = new Promise<"alive">((resolve) => {
			healthTimer = setTimeout(() => resolve("alive"), healthWindowMs);
		});

		const outcome = await Promise.race([alive, exited]);
		if (outcome === "alive") {
			// Live probe: kill it (TERM, then KILL after the grace) and AWAIT its
			// exit so nothing is left behind.
			try {
				proc.kill("SIGTERM");
			} catch {
				/* already gone */
			}
			escTimer = setTimeout(() => {
				try {
					proc.kill("SIGKILL");
				} catch {
					/* already gone */
				}
			}, killGraceMs);
			await proc.exited.catch(() => {});
			clean();
			return { ok: true };
		}

		// Early exit — the process already died; no kill needed, just clean up.
		clean();
		const tail = await Promise.race([
			stderrTail,
			new Promise<string>((resolve) => {
				const t = setTimeout(() => resolve(""), 250);
				t.unref();
			}),
		]);
		return {
			ok: false,
			error: `MCP server exited early (code ${outcome}): ${tail || "no output"}`,
		};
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
