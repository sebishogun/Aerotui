/**
 * Config loader — pure keybinding helpers + path/existence accessors.
 * No user config file is written (createSampleConfig is intentionally not
 * exercised here to avoid touching ~/.config).
 */

import { describe, expect, test } from "bun:test";
import {
	type KeyBinding,
	matchesKeybinding,
	getKeybindings,
	formatKeybindings,
	configExists,
	getConfigFilePath,
} from "../../config/loader";

describe("matchesKeybinding", () => {
	const bindings: KeyBinding[] = [
		{ key: "q" },
		{ key: "p", ctrl: true },
		{ key: "s", ctrl: true, shift: true },
	];

	test("matches a plain key", () => {
		expect(matchesKeybinding({ name: "q" }, bindings)).toBe(true);
	});

	test("matches a modified key only with the right modifiers", () => {
		expect(matchesKeybinding({ name: "p", ctrl: true }, bindings)).toBe(true);
		expect(matchesKeybinding({ name: "p" }, bindings)).toBe(false);
		expect(matchesKeybinding({ name: "s", ctrl: true, shift: true }, bindings)).toBe(true);
		expect(matchesKeybinding({ name: "s", ctrl: true }, bindings)).toBe(false);
	});

	test("treats missing modifiers as false (not undefined)", () => {
		// binding has no ctrl → a ctrl-less event matches
		expect(matchesKeybinding({ name: "q", ctrl: false }, bindings)).toBe(true);
		// extra alt on the event blocks a binding without alt
		expect(matchesKeybinding({ name: "q", alt: true }, bindings)).toBe(false);
	});

	test("no match returns false", () => {
		expect(matchesKeybinding({ name: "z" }, bindings)).toBe(false);
		expect(matchesKeybinding({ name: "q" }, [])).toBe(false);
	});
});

describe("getKeybindings", () => {
	test("returns a non-empty default binding list for known actions", () => {
		for (const action of ["quit", "help", "nextTab", "analyze", "search"] as const) {
			const b = getKeybindings(action);
			expect(Array.isArray(b)).toBe(true);
			expect(b.length).toBeGreaterThan(0);
			expect(typeof b[0].key).toBe("string");
		}
	});
});

describe("formatKeybindings", () => {
	test("formats a plain key", () => {
		expect(formatKeybindings([{ key: "q" }])).toBe("q");
	});

	test("prefixes modifiers in Ctrl+Shift+Alt order", () => {
		expect(formatKeybindings([{ key: "p", ctrl: true }])).toBe("Ctrl+p");
		expect(formatKeybindings([{ key: "s", ctrl: true, shift: true }])).toBe("Ctrl+Shift+s");
		expect(formatKeybindings([{ key: "x", alt: true }])).toBe("Alt+x");
	});

	test("joins multiple bindings with a comma", () => {
		expect(formatKeybindings([{ key: "q" }, { key: "c", ctrl: true }])).toBe("q, Ctrl+c");
	});

	test("an empty list formats to an empty string", () => {
		expect(formatKeybindings([])).toBe("");
	});
});

describe("config path accessors", () => {
	test("configExists returns a boolean", () => {
		expect(typeof configExists()).toBe("boolean");
	});

	test("getConfigFilePath returns an absolute-ish path to a config file", () => {
		const p = getConfigFilePath();
		expect(p.length).toBeGreaterThan(0);
		expect(p).toContain("aerotui");
	});
});
