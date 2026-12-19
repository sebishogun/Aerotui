/**
 * Configuration Loader
 * Loads and parses TOML configuration files
 */

import { parse as parseTOML } from "@iarna/toml";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import type { ThemeName, ThemePalette, ThemeSetting } from "./theme";
import type { AutoEngineType, EngineType } from "../core/types";
import { ENGINES, isEngineType, resolveAutoEngine } from "../core/engines";

// =============================================================================
// Types
// =============================================================================

export interface KeyBinding {
	key: string;
	ctrl?: boolean;
	shift?: boolean;
	alt?: boolean;
}

export interface KeyBindingsConfig {
	quit: KeyBinding[];
	analyze: KeyBinding[];
	polar: KeyBinding[];
	help: KeyBinding[];
	settings: KeyBinding[];
	nextTab: KeyBinding[];
	prevTab: KeyBinding[];
	focusLeft: KeyBinding[];
	focusRight: KeyBinding[];
	search: KeyBinding[];
}

export interface ThemeConfig {
	name: ThemeSetting;
	palette?: Partial<ThemePalette>;
}

export interface AnalysisDefaults {
	Re: number;
	Mach: number;
	Ncrit: number;
	alphaMin: number;
	alphaMax: number;
	alphaStep: number;
	engine: EngineType;
	/** What "auto" resolves to (CFD excluded). Default "neuralfoil". */
	autoEngine: AutoEngineType;
}

export interface AIConfig {
	/** Provider type: anthropic, ollama, llamacpp, lmstudio */
	provider: "anthropic" | "ollama" | "llamacpp" | "lmstudio" | "aerotui-cloud";
	/** Model name/ID */
	model?: string;
	/** Base URL for local providers */
	baseUrl?: string;
	/** Temperature (0-1) */
	temperature?: number;
	/** Max tokens */
	maxTokens?: number;
}

export interface AeroTUIConfig {
	/** Figure styling defaults ([figures] — dpi, size, color, per-panel labels). */
	figures?: Partial<import("../visualization/figure-settings").FigureSettings>;
	theme?: ThemeConfig;
	keybindings?: Partial<KeyBindingsConfig>;
	analysis?: Partial<AnalysisDefaults>;
	ai?: AIConfig;
}

// =============================================================================
// Default Configuration
// =============================================================================

const DEFAULT_KEYBINDINGS: KeyBindingsConfig = {
	quit: [
		{ key: "q" },
		{ key: "c", ctrl: true },
	],
	analyze: [{ key: "a" }],
	polar: [{ key: "p" }],
	help: [{ key: "?" }],
	settings: [{ key: "s", ctrl: true }],
	nextTab: [{ key: "tab" }],
	prevTab: [{ key: "tab", shift: true }],
	focusLeft: [{ key: "h" }, { key: "left" }],
	focusRight: [{ key: "l" }, { key: "right" }],
	search: [{ key: "/" }],
};

const DEFAULT_ANALYSIS: AnalysisDefaults = {
	Re: 1_000_000,
	Mach: 0,
	Ncrit: 9,
	alphaMin: -5,
	alphaMax: 15,
	alphaStep: 0.5,
	engine: "auto",
	autoEngine: "neuralfoil",
};

const DEFAULT_CONFIG: AeroTUIConfig = {
	theme: { name: "dark" },
	keybindings: DEFAULT_KEYBINDINGS,
	analysis: DEFAULT_ANALYSIS,
};

// =============================================================================
// Config File Paths
// =============================================================================

function getConfigDir(): string {
	const xdgConfig = process.env.XDG_CONFIG_HOME;
	if (xdgConfig) {
		return join(xdgConfig, "aerotui");
	}
	return join(homedir(), ".config", "aerotui");
}

function getConfigPath(): string {
	return join(getConfigDir(), "config.toml");
}

// =============================================================================
// Sample Config File
// =============================================================================

const SAMPLE_CONFIG = `# AeroTUI Configuration
# Place this file at: ~/.config/aerotui/config.toml

[theme]
# Options: "aero-dark", "terminal-native", "catppuccin-mocha", "tokyo-night", "gruvbox-dark", "light", "auto", "custom"
# ("dark" is accepted as an alias for "aero-dark")
name = "aero-dark"

# Custom palette colors (only used when name = "custom")
# [theme.palette]
# primary = "#00ff88"
# secondary = "#00aaff"
# success = "#00ff88"
# warning = "#ff8800"
# error = "#ff4444"
# muted = "#888888"
# text = "#ffffff"

[analysis]
# Default Reynolds number
Re = 1000000

# Default Mach number
Mach = 0.0

# Default transition N-factor
Ncrit = 9

# Default alpha range for polars
alphaMin = -5
alphaMax = 15
alphaStep = 0.5

# Default engine: ${ENGINES.map(engine => JSON.stringify(engine.value)).join(", ")}
engine = "auto"
# What "auto" resolves to: neuralfoil | xfoil | analytical (CFD requires explicit selection)
autoEngine = "neuralfoil"

[figures]
# Figure styling defaults (all optional; live-editable in the Figure Studio,
# Shift+F on the Analysis tab). Session edits override these.
# dpi = 200
# width = 11
# height = 8
# color = "#1f77b4"
# markers = true
# grid = true
# suptitle = "{name} — Re {re} ({source})"
# [figures.panels.cl-alpha]
# title = "Lift curve"
# ylabel = "C_L"
# ylim = [0.0, 1.8]

# [keybindings]
# Customize keybindings (advanced)
# Format: action = [{ key = "q" }, { key = "c", ctrl = true }]
#
# quit = [{ key = "q" }, { key = "c", ctrl = true }]
# analyze = [{ key = "a" }]
# polar = [{ key = "p" }]
# help = [{ key = "?" }]
# settings = [{ key = "s", ctrl = true }]
`;

// =============================================================================
// Config Loading
// =============================================================================

let _config: AeroTUIConfig | null = null;
let _configLoaded = false;

/**
 * Load configuration from file
 */
export function loadConfig(): AeroTUIConfig {
	if (_configLoaded && _config) {
		return _config;
	}

	const configPath = getConfigPath();

	// If config doesn't exist, use defaults
	if (!existsSync(configPath)) {
		_config = { ...DEFAULT_CONFIG };
		_configLoaded = true;
		return _config;
	}

	try {
		const content = readFileSync(configPath, "utf-8");
		const parsed = parseTOML(content) as Partial<AeroTUIConfig>;

		// Merge with defaults
		_config = {
			theme: {
				name: parsed.theme?.name ?? "dark",
				palette: parsed.theme?.palette,
			},
			keybindings: { ...DEFAULT_KEYBINDINGS, ...parsed.keybindings },
			analysis: {
				...DEFAULT_ANALYSIS,
				...parsed.analysis,
				engine: isEngineType(parsed.analysis?.engine) ? parsed.analysis.engine : DEFAULT_ANALYSIS.engine,
				autoEngine: resolveAutoEngine(parsed.analysis?.autoEngine),
			},
			figures: parsed.figures,
			ai: parsed.ai,
		};

		_configLoaded = true;
		return _config;
	} catch (error) {
		console.error(`Error loading config from ${configPath}:`, error);
		_config = { ...DEFAULT_CONFIG };
		_configLoaded = true;
		return _config;
	}
}

/**
 * Reload configuration from file (resets cache)
 */
export function reloadConfig(): AeroTUIConfig {
	_config = null;
	_configLoaded = false;
	return loadConfig();
}

/**
 * Get current config
 */
export function getConfig(): AeroTUIConfig {
	return loadConfig();
}

/**
 * Create sample configuration file
 */
export function createSampleConfig(): string {
	const configDir = getConfigDir();
	const configPath = getConfigPath();

	// Create directory if it doesn't exist
	if (!existsSync(configDir)) {
		mkdirSync(configDir, { recursive: true });
	}

	// Don't overwrite existing config
	if (existsSync(configPath)) {
		return configPath;
	}

	writeFileSync(configPath, SAMPLE_CONFIG, "utf-8");
	return configPath;
}

/**
 * Check if config file exists
 */
export function configExists(): boolean {
	return existsSync(getConfigPath());
}

/**
 * Get config file path
 */
export function getConfigFilePath(): string {
	return getConfigPath();
}

/**
 * Persist the selected theme name to `~/.config/aerotui/config.toml` while
 * preserving existing sections and comments. Best-effort: returns `false` on
 * read-only filesystems without throwing into the TUI event loop.
 */
export function saveThemePreference(themeName: ThemeName): boolean {
	try {
		const configDir = getConfigDir();
		const configPath = getConfigPath();
		if (!existsSync(configDir)) {
			mkdirSync(configDir, { recursive: true });
		}
		if (!existsSync(configPath)) {
			writeFileSync(
				configPath,
				`# AeroTUI Configuration\n\n[theme]\nname = "${themeName}"\n`,
				"utf-8",
			);
		} else {
			const raw = readFileSync(configPath, "utf-8");
			const lines = raw.split(/\r?\n/);
			let inThemeSection = false;
			let themeHeaderIdx = -1;
			let nameLineIdx = -1;
			for (let i = 0; i < lines.length; i++) {
				const trimmed = lines[i]!.trim();
				if (trimmed.startsWith("[")) {
					inThemeSection = trimmed === "[theme]";
					if (inThemeSection && themeHeaderIdx === -1) themeHeaderIdx = i;
					continue;
				}
				if (inThemeSection && /^name\s*=/.test(trimmed)) {
					nameLineIdx = i;
					break;
				}
			}
			if (nameLineIdx >= 0) {
				lines[nameLineIdx] = `name = "${themeName}"`;
			} else if (themeHeaderIdx >= 0) {
				lines.splice(themeHeaderIdx + 1, 0, `name = "${themeName}"`);
			} else {
				if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
				lines.push("[theme]", `name = "${themeName}"`);
			}
			const next = `${lines.join("\n").replace(/\n*$/, "")}\n`;
			writeFileSync(configPath, next, "utf-8");
		}
		if (_config) {
			_config = {
				..._config,
				theme: {
					..._config.theme,
					name: themeName,
				},
			};
		}
		return true;
	} catch {
		return false;
	}
}

// =============================================================================
// Keybinding Helpers
// =============================================================================

/**
 * Check if a key event matches a keybinding
 */
export function matchesKeybinding(
	key: { name: string; ctrl?: boolean; shift?: boolean; alt?: boolean },
	bindings: KeyBinding[],
): boolean {
	for (const binding of bindings) {
		if (
			key.name === binding.key &&
			!!key.ctrl === !!binding.ctrl &&
			!!key.shift === !!binding.shift &&
			!!key.alt === !!binding.alt
		) {
			return true;
		}
	}
	return false;
}

/**
 * Get keybindings for an action
 */
export function getKeybindings(action: keyof KeyBindingsConfig): KeyBinding[] {
	const config = loadConfig();
	return config.keybindings?.[action] || DEFAULT_KEYBINDINGS[action];
}

/**
 * Format keybindings for display
 */
export function formatKeybindings(bindings: KeyBinding[]): string {
	return bindings
		.map((b) => {
			const parts: string[] = [];
			if (b.ctrl) parts.push("Ctrl");
			if (b.shift) parts.push("Shift");
			if (b.alt) parts.push("Alt");
			parts.push(b.key);
			return parts.join("+");
		})
		.join(", ");
}
