/**
 * Reactive theme engine tests — curated palettes, transparent terminal-native,
 * cycling, aliases, SolidJS reactivity, and config.toml persistence.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "bun:test";
import { createEffect, createRoot } from "solid-js";
import {
	THEME_LIST,
	cycleTheme,
	getPalette,
	getTheme,
	getThemeName,
	isDarkMode,
	isThemeName,
	resolveThemeName,
	setTheme,
	type ThemePalette,
} from "../../config/theme";
import { loadConfig, reloadConfig, saveThemePreference } from "../../config/loader";

const PALETTE_KEYS: (keyof ThemePalette)[] = [
	"primary",
	"secondary",
	"accent",
	"success",
	"warning",
	"error",
	"muted",
	"dim",
	"text",
	"surface",
	"border",
	"borderFocused",
	"borderSelected",
	"highlight",
	"onAccent",
];

afterEach(() => {
	setTheme("aero-dark");
});

describe("setTheme / getTheme", () => {
	test("switching to light updates mode, palette and isDarkMode", () => {
		const t = setTheme("light");
		expect(t.mode).toBe("light");
		expect(t.name).toBe("light");
		expect(isDarkMode()).toBe(false);
		expect(getTheme().mode).toBe("light");
		expect(getPalette()).toBe(t.palette);
	});

	test("switching to dark maps cleanly to aero-dark and sets isDarkMode", () => {
		const t = setTheme("dark");
		expect(t.mode).toBe("dark");
		expect(t.name).toBe("aero-dark");
		expect(isDarkMode()).toBe(true);
		expect(getTheme().mode).toBe("dark");
	});

	test("terminal-native omits opaque bg so Ghostty/terminal background shines through", () => {
		const t = setTheme("terminal-native");
		expect(t.name).toBe("terminal-native");
		expect(t.palette.bg).toBeUndefined();
		expect(t.mode).toBe("dark");
	});

	test("all 6 curated themes have valid palettes and distinct identities", () => {
		expect(THEME_LIST.length).toBe(6);
		const ids = new Set<string>();
		for (const def of THEME_LIST) {
			expect(isThemeName(def.id)).toBe(true);
			ids.add(def.id);
			const applied = setTheme(def.id);
			expect(applied.name).toBe(def.id);
			for (const key of PALETTE_KEYS) {
				expect(typeof applied.palette[key]).toBe("string");
				expect((applied.palette[key] as string).length).toBeGreaterThan(0);
			}
		}
		expect(ids.size).toBe(6);
	});

	test("cycleTheme advances through every curated theme and wraps around", () => {
		setTheme(THEME_LIST[0]!.id);
		const visited: string[] = [getThemeName()];
		for (let i = 1; i < THEME_LIST.length; i++) {
			visited.push(cycleTheme(1).name);
		}
		expect(visited).toEqual(THEME_LIST.map((t) => t.id));
		expect(cycleTheme(1).name).toBe(THEME_LIST[0]!.id);
	});

	test("resolveThemeName normalizes aliases cleanly", () => {
		expect(resolveThemeName("dark")).toBe("aero-dark");
		expect(resolveThemeName("ghostty")).toBe("terminal-native");
		expect(resolveThemeName("transparent")).toBe("terminal-native");
		expect(resolveThemeName("catppuccin")).toBe("catppuccin-mocha");
		expect(resolveThemeName("tokyo")).toBe("tokyo-night");
		expect(resolveThemeName("gruvbox")).toBe("gruvbox-dark");
		expect(resolveThemeName("light")).toBe("light");
		expect(resolveThemeName("nonexistent")).toBeNull();
	});

	test("theme signal is reactive inside SolidJS effects", () => {
		const observed: string[] = [];
		const dispose = createRoot((d) => {
			createEffect(() => {
				observed.push(`${getThemeName()}:${getPalette().primary}`);
			});
			return d;
		});
		try {
			setTheme("catppuccin-mocha");
			setTheme("tokyo-night");
			setTheme("light");
			expect(observed.length).toBe(4);
			expect(observed[0]).toStartWith("aero-dark:");
			expect(observed[1]).toStartWith("catppuccin-mocha:");
			expect(observed[2]).toStartWith("tokyo-night:");
			expect(observed[3]).toStartWith("light:");
		} finally {
			dispose();
		}
	});
});

describe("saveThemePreference persistence", () => {
	test("writes and updates [theme] name in config.toml without clobbering other sections", () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-theme-persist-"));
		const prevXdg = process.env.XDG_CONFIG_HOME;
		process.env.XDG_CONFIG_HOME = root;
		try {
			mkdirSync(join(root, "aerotui"), { recursive: true });
			const cfgPath = join(root, "aerotui", "config.toml");
			writeFileSync(
				cfgPath,
				`# User comment\n[analysis]\nRe = 2000000\n\n[theme]\nname = "dark"\n`,
				"utf-8",
			);
			expect(saveThemePreference("terminal-native")).toBe(true);
			const updated = readFileSync(cfgPath, "utf-8");
			expect(updated).toContain("# User comment");
			expect(updated).toContain("Re = 2000000");
			expect(updated).toContain('name = "terminal-native"');
			const loaded = reloadConfig();
			expect(loaded.theme?.name).toBe("terminal-native");
			expect(loaded.analysis?.Re).toBe(2_000_000);
		} finally {
			if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
			else process.env.XDG_CONFIG_HOME = prevXdg;
			reloadConfig();
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("creates config.toml with [theme] when none exists", () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-theme-new-"));
		const prevXdg = process.env.XDG_CONFIG_HOME;
		process.env.XDG_CONFIG_HOME = root;
		try {
			expect(saveThemePreference("catppuccin-mocha")).toBe(true);
			const loaded = loadConfig();
			expect(reloadConfig().theme?.name).toBe("catppuccin-mocha");
			expect(loaded).toBeDefined();
		} finally {
			if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
			else process.env.XDG_CONFIG_HOME = prevXdg;
			reloadConfig();
			rmSync(root, { recursive: true, force: true });
		}
	});
});
