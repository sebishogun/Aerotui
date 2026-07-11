/** Alpha distribution presets — save/load/parse (pure parse + isolated fs). */
import { describe, expect, test, beforeEach } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "../../core/paths";
import {
	deleteAlphaPreset,
	listAlphaPresets,
	parsePresets,
	saveAlphaPreset,
} from "../../core/alpha-presets";

const presetsFile = () => join(getDataDir(), "alpha-presets.json");

describe("parsePresets", () => {
	test("keeps valid presets, drops malformed ones", () => {
		const ok = parsePresets(JSON.stringify([
			{ name: "stall", segments: [{ start: 8, end: 16, count: 17 }], savedAt: 5 },
			{ name: "bad", segments: [{ start: "x" }] },
			{ nope: true },
		]));
		expect(ok.map((p) => p.name)).toEqual(["stall"]);
	});
	test("corrupt JSON → empty", () => {
		expect(parsePresets("{not json")).toEqual([]);
	});
});

describe("save/list/delete (isolated AEROTUI_HOME)", () => {
	beforeEach(() => {
		if (existsSync(presetsFile())) rmSync(presetsFile());
	});
	test("round-trips a named preset and reuses across airfoils (just angles)", () => {
		saveAlphaPreset("fine-stall", [{ start: 10, end: 16, count: 13 }], 1000);
		saveAlphaPreset("coarse", [{ start: -5, end: 15, count: 5 }], 2000);
		const list = listAlphaPresets();
		expect(list.map((p) => p.name)).toEqual(["coarse", "fine-stall"]); // newest first
		expect(list.find((p) => p.name === "fine-stall")?.segments[0].count).toBe(13);
	});
	test("overwrite by name; delete removes", () => {
		saveAlphaPreset("p", [{ start: 0, end: 5, count: 3 }], 1);
		saveAlphaPreset("p", [{ start: 0, end: 10, count: 9 }], 2);
		expect(listAlphaPresets().length).toBe(1);
		expect(listAlphaPresets()[0].segments[0].end).toBe(10);
		deleteAlphaPreset("p");
		expect(listAlphaPresets().length).toBe(0);
	});
});
