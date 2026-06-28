/**
 * Theme accessors — manual set/get, dark/light palettes, isDarkMode.
 * detectTerminalBackground (async terminal probing) is left to integration use.
 */

import { describe, expect, test } from "bun:test";
import {
	getTheme,
	setTheme,
	getPalette,
	isDarkMode,
	type ThemePalette,
} from "../../config/theme";

const PALETTE_KEYS: (keyof ThemePalette)[] = [
	"primary",
	"secondary",
	"success",
	"warning",
	"error",
	"muted",
	"text",
	"surface",
	"border",
];

describe("setTheme / getTheme", () => {
	test("switching to light updates mode, palette and isDarkMode", () => {
		const t = setTheme("light");
		expect(t.mode).toBe("light");
		expect(isDarkMode()).toBe(false);
		expect(getTheme().mode).toBe("light");
		expect(getPalette()).toBe(t.palette);
	});

	test("switching to dark updates mode and isDarkMode", () => {
		const t = setTheme("dark");
		expect(t.mode).toBe("dark");
		expect(isDarkMode()).toBe(true);
		expect(getTheme().mode).toBe("dark");
	});

	test("dark and light palettes are distinct", () => {
		const dark = setTheme("dark").palette;
		const light = setTheme("light").palette;
		// At least one core colour must differ between the two themes.
		const differs = PALETTE_KEYS.some((k) => dark[k] !== light[k]);
		expect(differs).toBe(true);
		setTheme("dark"); // restore a sane default for any later consumers
	});
});

describe("palette shape", () => {
	test("every required colour is a non-empty string", () => {
		const p = getPalette();
		for (const key of PALETTE_KEYS) {
			expect(typeof p[key]).toBe("string");
			expect((p[key] as string).length).toBeGreaterThan(0);
		}
	});
});
