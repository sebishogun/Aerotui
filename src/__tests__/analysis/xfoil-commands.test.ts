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

import { describe, expect, spyOn, test } from "bun:test";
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
	buildCseqCommands(
		airfoil: string,
		range: { start: number; end: number; step: number },
		Re: number,
		options: Partial<XfoilFlowConditions>,
	): string[];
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

/** Exercises real admission/builders/parsers but never starts a native process. */
class SweepStub extends XfoilWrapper {
	commands: string[][] = [];
	timeout = false;
	duringExecute?: () => void;
	constructor() { super({ binary: "unused" }); }
	protected override async executeProcess(commands: string[]): Promise<string> {
		this.commands.push(commands);
		this.duringExecute?.();
		if (this.timeout) throw new Error("XFOIL timed out after fixture deadline");
		return "";
	}
}

const convergedPoint = (alpha: number) => ({
	alpha, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
});

describe("direct XFOIL work admission", () => {
	test("oversized explicit angles reject before per-point analysis", async () => {
		const wrapper = new SweepStub();
		const dispatch = spyOn(wrapper, "analyze").mockResolvedValue(convergedPoint(0));
		try {
			const error = await wrapper.generatePolar("naca 0012", { start: 0, end: 2, step: 1 },
				1e6, {}, undefined, Array(1001).fill(0)).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("1000");
			expect(wrapper.commands).toHaveLength(0);
		} finally { dispatch.mockRestore(); }
	});

	for (const mode of ["alpha", "CL"] as const) {
		test(`${mode} excess work rejects before commands or native dispatch`, async () => {
			const wrapper = new SweepStub();
			const builder = spyOn(wrapper as unknown as BuilderAccess,
				mode === "alpha" ? "buildPolarCommands" : "buildCseqCommands");
			try {
				const range = { start: 0, end: 1000, step: 1 };
				const error = await (mode === "alpha"
					? wrapper.generatePolar("naca 0012", range, 1e6)
					: wrapper.generateCLPolar("naca 0012", range, 1e6)
				).then(() => null, (cause: unknown) => cause);
				expect(builder).toHaveBeenCalledTimes(0);
				expect(wrapper.commands).toHaveLength(0);
				expect(String(error)).toContain("1000");
			} finally { builder.mockRestore(); }
		});

		test(`${mode} admits the exact 1000-point ceiling`, async () => {
			const wrapper = new SweepStub();
			const range = { start: 0, end: 999, step: 1 };
			const result = mode === "alpha"
				? await wrapper.generatePolar("naca 0012", range, 1e6)
				: await wrapper.generateCLPolar("naca 0012", range, 1e6);
			expect(wrapper.commands).toHaveLength(1);
			expect(wrapper.commands[0]).toContain(mode === "alpha" ? "ASEQ 0 999 1" : "CSEQ 0 999 1");
			expect(result.convergenceStats.totalPoints).toBe(1000);
		});

		const invalidRanges = [
			{ start: 0, end: Infinity, step: 1 },
			{ start: Number.NaN, end: 2, step: 1 },
			{ start: 0, end: 2, step: Infinity },
			{ start: 0, end: 2, step: 0 },
			{ start: 0, end: 2e-10, step: 1e-13 },
			{ start: 1e20, end: 1e20 + 16384, step: 100 },
			{ start: -1e308, end: 1e308, step: 1e308 },
		];
		for (const [index, range] of invalidRanges.entries()) test(`${mode} rejects unsafe range ${index} before building`, async () => {
			const wrapper = new SweepStub();
			const builder = spyOn(wrapper as unknown as BuilderAccess,
				mode === "alpha" ? "buildPolarCommands" : "buildCseqCommands");
			try {
				const error = await (mode === "alpha"
					? wrapper.generatePolar("naca 0012", range, 1e6)
					: wrapper.generateCLPolar("naca 0012", range, 1e6)
				).then(() => null, (cause: unknown) => cause);
				expect(builder).toHaveBeenCalledTimes(0);
				expect(error).toBeInstanceOf(Error);
				expect(wrapper.commands).toHaveLength(0);
			} finally { builder.mockRestore(); }
		});

		for (const Re of [0, -1, Infinity, Number.NaN]) test(`${mode} rejects Reynolds ${Re} before building`, async () => {
			const wrapper = new SweepStub();
			const builder = spyOn(wrapper as unknown as BuilderAccess,
				mode === "alpha" ? "buildPolarCommands" : "buildCseqCommands");
			try {
				const range = { start: 0, end: 2, step: 1 };
				const error = await (mode === "alpha"
					? wrapper.generatePolar("naca 0012", range, Re)
					: wrapper.generateCLPolar("naca 0012", range, Re)
				).then(() => null, (cause: unknown) => cause);
				expect(builder).toHaveBeenCalledTimes(0);
				expect(String(error)).toContain("Reynolds");
			} finally { builder.mockRestore(); }
		});
	}

	test("explicit angles keep duplicates and own the admitted list across awaits", async () => {
		const wrapper = new SweepStub();
		const alphas = [2, 0, 0];
		const seen: number[] = [];
		const dispatch = spyOn(wrapper, "analyze").mockImplementation(async (_airfoil, conditions) => {
			seen.push(conditions.alpha!);
			if (seen.length === 1) { alphas[1] = 88; alphas.push(99); }
			return convergedPoint(conditions.alpha!);
		});
		try {
			const result = await wrapper.generatePolar("naca 0012", { start: 0, end: 2, step: 1 },
				1e6, {}, undefined, alphas);
			expect(seen).toEqual([2, 0, 0]);
			expect(result.convergenceStats.totalPoints).toBe(3);
			expect(dispatch).toHaveBeenCalledTimes(3);
		} finally { dispatch.mockRestore(); }
	});

	test("exactly 1000 explicit angles are admitted without deduplication", async () => {
		const wrapper = new SweepStub();
		const dispatch = spyOn(wrapper, "analyze").mockResolvedValue(convergedPoint(0));
		try {
			const result = await wrapper.generatePolar("naca 0012", { start: 0, end: 2, step: 1 },
				1e6, {}, undefined, Array(1000).fill(0));
			expect(dispatch).toHaveBeenCalledTimes(1000);
			expect(result.convergenceStats.totalPoints).toBe(1000);
		} finally { dispatch.mockRestore(); }
	});

	for (const tail of [Number.NaN, Infinity]) test(`invalid explicit tail ${tail} rejects before the first point`, async () => {
		const wrapper = new SweepStub();
		const dispatch = spyOn(wrapper, "analyze").mockResolvedValue(convergedPoint(0));
		try {
			const error = await wrapper.generatePolar("naca 0012", { start: 0, end: 2, step: 1 },
				1e6, {}, undefined, [0, tail]).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("finite");
		} finally { dispatch.mockRestore(); }
	});

	test("invalid Reynolds rejects an otherwise valid explicit list before analysis", async () => {
		const wrapper = new SweepStub();
		const dispatch = spyOn(wrapper, "analyze").mockResolvedValue(convergedPoint(0));
		try {
			const error = await wrapper.generatePolar("naca 0012", { start: 0, end: 2, step: 1 },
				0, {}, undefined, [0, 1]).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("Reynolds");
		} finally { dispatch.mockRestore(); }
	});

	test("alpha final-point overflow rejects before building even when the span is finite", async () => {
		const wrapper = new SweepStub();
		const builder = spyOn(wrapper as unknown as BuilderAccess, "buildPolarCommands");
		try {
			await expect(wrapper.generatePolar("naca 0012", { start: 1e308, end: 1.7e308, step: 1e308 }, 1e6))
				.rejects.toThrow(/arithmetic.*finite/);
			expect(builder).toHaveBeenCalledTimes(0);
		} finally { builder.mockRestore(); }
	});

	test("tiny admitted sweeps retain the legacy single-point timeout recovery", async () => {
		const wrapper = new SweepStub();
		wrapper.timeout = true;
		const seen: number[] = [];
		const dispatch = spyOn(wrapper, "analyze").mockImplementation(async (_airfoil, conditions) => {
			seen.push(conditions.alpha!);
			return convergedPoint(conditions.alpha!);
		});
		try {
			await wrapper.generatePolar("naca 0012", { start: 0, end: 9e-11, step: 1e-13 }, 1e6);
			expect(seen).toEqual([0]);
			expect(dispatch).toHaveBeenCalledTimes(1);
		} finally { dispatch.mockRestore(); }
	});

	test("successful alpha parsing uses the admitted range after caller mutation", async () => {
		const wrapper = new SweepStub();
		const range = { start: -1, end: 1, step: 1 };
		wrapper.duringExecute = () => { range.start = 0; range.end = 999; range.step = 1; };
		const result = await wrapper.generatePolar("naca 0012", range, 1e6);
		expect(result.convergenceStats.totalPoints).toBe(3);
	});

	test("timeout recovery uses the admitted range, not a later caller mutation", async () => {
		const wrapper = new SweepStub();
		const range = { start: -1, end: 1, step: 1 };
		wrapper.timeout = true;
		wrapper.duringExecute = () => { range.start = 9000; range.end = 99999; range.step = 1000; };
		const seen: number[] = [];
		const dispatch = spyOn(wrapper, "analyze").mockImplementation(async (_airfoil, conditions) => {
			seen.push(conditions.alpha!);
			return convergedPoint(conditions.alpha!);
		});
		try {
			const result = await wrapper.generatePolar("naca 0012", range, 1e6);
			expect(seen).toEqual([-1, 0, 1]);
			expect(result.convergenceStats.totalPoints).toBe(3);
			expect(wrapper.commands[0]).toContain("ASEQ 0 1 1");
		} finally { dispatch.mockRestore(); }
	});

	test("CL off-grid accounting still floors while alpha timeout accounting ceils", async () => {
		const wrapper = new SweepStub();
		const result = await wrapper.generateCLPolar("naca 0012", { start: 0, end: 1.05, step: 0.1 }, 1e6);
		expect(result.convergenceStats.totalPoints).toBe(11);
		wrapper.timeout = true;
		const seen: number[] = [];
		const dispatch = spyOn(wrapper, "analyze").mockImplementation(async (_airfoil, conditions) => {
			seen.push(conditions.alpha!);
			return convergedPoint(conditions.alpha!);
		});
		try {
			await wrapper.generatePolar("naca 0012", { start: 0, end: 1.05, step: 0.1 }, 1e6);
			expect(seen).toHaveLength(12);
			expect(seen[11]).toBe(1.1);
		} finally { dispatch.mockRestore(); }
	});

	test("signed direction and outward anchors retain their existing command scripts", async () => {
		const wrapper = new SweepStub();
		await wrapper.generatePolar("naca 0012", { start: -5, end: 15, step: -2 }, 1e6);
		expect(wrapper.commands[0]).toContain("ASEQ 1 15 2");
		expect(wrapper.commands[0]).toContain("ASEQ 1 -5 -2");
		await wrapper.generatePolar("naca 0012", { start: 2, end: 0, step: 1 }, 1e6);
		expect(wrapper.commands[1].some(command => command.startsWith("ASEQ"))).toBe(false);
		await wrapper.generateCLPolar("naca 0012", { start: 2, end: 0, step: -1 }, 1e6);
		expect(wrapper.commands[2]).toContain("CSEQ 2 0 -1");
	});
});
