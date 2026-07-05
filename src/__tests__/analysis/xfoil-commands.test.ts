/**
 * XFOIL command-sequence builder tests (gaps audit #5).
 *
 * Pins the exact command scripts piped to the xfoil binary — the other half
 * of the golden-parser work (parsers read xfoil's output; these build its
 * input). Tested through the wrapper with string airfoils (NACA names load
 * without any temp-file side effect), so no binary and no disk writes.
 *
 * The crown jewel pinned here: the outward anchor sweep. Polars sweep from an
 * anchor near α = 0 up, then INIT + down — starting ASEQ at a hard negative
 * alpha on a cambered airfoil makes XFOIL halt the sequence and emit an empty
 * polar (the old no-plots bug).
 */

import { describe, expect, test } from "bun:test";
import { XfoilWrapper, type XfoilFlowConditions, polarSweepTimeout } from "../../analysis/xfoil/wrapper";

interface BuilderAccess {
	buildAnalysisCommands(airfoil: string, conditions: XfoilFlowConditions): string[];
	buildPolarCommands(
		airfoil: string,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		options: Partial<XfoilFlowConditions>,
	): string[];
	buildInviscidCommands(airfoil: string, alpha: number): string[];
}

// Explicit binary path skips the constructor's find-xfoil probe — these tests
// only build command strings and never spawn, so CI needs no xfoil install.
const w = new XfoilWrapper({ binary: "/bin/true" }) as unknown as BuilderAccess;

describe("buildAnalysisCommands", () => {
	test("NACA name loads directly (uppercased), viscous setup in order, ALFA, QUIT", () => {
		const cmds = w.buildAnalysisCommands("naca 2412", { alpha: 5, Re: 1e6 });
		expect(cmds[0]).toBe("NACA 2412");
		const oper = cmds.indexOf("OPER");
		expect(cmds.indexOf("PANE")).toBeLessThan(oper); // panels before OPER
		expect(cmds.indexOf("VISC 1000000")).toBeGreaterThan(oper);
		expect(cmds).toContain("ALFA 5");
		expect(cmds[cmds.length - 1]).toBe("QUIT");
	});

	test("a .dat path uses LOAD; CL target replaces ALFA", () => {
		const cmds = w.buildAnalysisCommands("/tmp/foil.dat", { cl: 0.8, Re: 5e5 });
		expect(cmds[0]).toBe("LOAD /tmp/foil.dat");
		expect(cmds).toContain("CL 0.8");
		expect(cmds.find((c) => c.startsWith("ALFA"))).toBeUndefined();
	});

	test("Mach and Ncrit flow into the script when given", () => {
		const cmds = w.buildAnalysisCommands("naca 0012", { alpha: 2, Re: 1e6, Mach: 0.3, Ncrit: 7 });
		expect(cmds).toContain("MACH 0.3");
		expect(cmds.join("\n")).toContain("N 7"); // VPAR Ncrit
	});
});

describe("buildPolarCommands — the outward anchor sweep", () => {
	test("range spanning zero anchors at 0: up-sweep, INIT, down-sweep", () => {
		const cmds = w.buildPolarCommands("naca 2412", { start: -5, end: 15, step: 1 }, 1e6, {});
		const up = cmds.indexOf("ASEQ 0 15 1");
		const init = cmds.indexOf("INIT");
		const down = cmds.indexOf("ASEQ 0 -5 -1");
		expect(up).toBeGreaterThan(-1);
		expect(init).toBeGreaterThan(up); // BL re-initialized between sweeps
		expect(down).toBeGreaterThan(init);
	});

	test("all-positive range anchors at its low end — single up-sweep, no INIT", () => {
		const cmds = w.buildPolarCommands("naca 0012", { start: 2, end: 8, step: 1 }, 1e6, {});
		expect(cmds).toContain("ASEQ 2 8 1");
		expect(cmds).not.toContain("INIT");
	});

	test("PACC brackets the sweep and PLIS prints the table", () => {
		const cmds = w.buildPolarCommands("naca 0012", { start: 0, end: 4, step: 1 }, 1e6, {});
		const first = cmds.indexOf("PACC");
		const last = cmds.lastIndexOf("PACC");
		expect(first).toBeGreaterThan(-1);
		expect(last).toBeGreaterThan(first); // accumulation opened then closed
		// PACC is followed by two blank lines: no save file, no dump file
		expect(cmds[first + 1]).toBe("");
		expect(cmds[first + 2]).toBe("");
		expect(cmds.indexOf("PLIS")).toBeGreaterThan(last);
	});
});

describe("buildInviscidCommands", () => {
	test("no VISC anywhere — inviscid means inviscid", () => {
		const cmds = w.buildInviscidCommands("naca 0012", 5);
		expect(cmds[0]).toBe("NACA 0012");
		expect(cmds).toContain("ALFA 5");
		expect(cmds.find((c) => c.startsWith("VISC"))).toBeUndefined();
		expect(cmds[cmds.length - 1]).toBe("QUIT");
	});
});

describe("polar sweep timeout scales with points (the 30s mid-sweep kill)", () => {
	test("41-point sweep gets far more than the flat 30s default", () => {
		expect(polarSweepTimeout(41)).toBeGreaterThan(120_000);
	});
	test("small sweep never drops below the configured single-shot timeout", () => {
		expect(polarSweepTimeout(3, 60_000)).toBeGreaterThanOrEqual(60_000);
	});
	test("floor at one point stays above the single-shot default", () => {
		expect(polarSweepTimeout(1)).toBeGreaterThanOrEqual(30_000);
	});
	test("21-point sweep cap exceeds a measured slow run (390s+ observed live)", () => {
		expect(polarSweepTimeout(21)).toBeGreaterThan(400_000);
	});
});
