/**
 * Command-mode matching: precondition for "Enter runs the focused suggestion".
 *
 * When a user types a partial/abbreviated command (e.g. ":pp" while ":ppar" is
 * highlighted) and presses Enter, executeCommand falls back to the top filtered
 * suggestion instead of erroring. These tests pin the matching that fallback
 * relies on: an abbreviation is NOT an exact command but DOES surface the right
 * command as the top filter hit.
 */

import { describe, test, expect } from "bun:test";
import {
	COMMANDS,
	findCommand,
	filterCommands,
	parseFiniteNumber,
} from "../../tui/components/CommandMode";

describe("command registry", () => {
	test("every command name and alias is unique", () => {
		const keys = COMMANDS.flatMap((command) => [command.name, ...command.aliases]);
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe("parseFiniteNumber", () => {
	test("accepts complete finite numbers only", () => {
		expect(parseFiniteNumber(" 1e6 ")).toBe(1e6);
		expect(parseFiniteNumber("-1.25")).toBe(-1.25);
		expect(parseFiniteNumber("1.2x")).toBeNull();
		expect(parseFiniteNumber("Infinity")).toBeNull();
		expect(parseFiniteNumber("")).toBeNull();
	});
});

describe("findCommand (exact name/alias only)", () => {
	test("matches a full command name", () => {
		expect(findCommand("ppar")?.name).toBe("ppar");
	});
	test("matches an alias", () => {
		expect(findCommand("smoo")?.name).toBe("smooth");
	});
	test("does NOT match an abbreviation (so Enter must fall back)", () => {
		expect(findCommand("pp")).toBeUndefined();
		expect(findCommand("sm")).toBeUndefined();
	});
	test("returns undefined for genuine garbage", () => {
		expect(findCommand("xyzzy")).toBeUndefined();
	});
});

describe("filterCommands surfaces the intended command for an abbreviation", () => {
	test('":pp" → ppar is the top hit', () => {
		const hits = filterCommands("pp");
		expect(hits.length).toBeGreaterThan(0);
		expect(hits[0].name).toBe("ppar");
	});
	test('":smoo" → smooth is among the hits', () => {
		expect(filterCommands("smoo").some((c) => c.name === "smooth")).toBe(true);
	});
	test("garbage yields no hits (Enter then shows Unknown command)", () => {
		expect(filterCommands("xyzzy")).toHaveLength(0);
	});
});
