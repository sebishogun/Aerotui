/**
 * Progress/timer rendering — asserts the exact strings the on-screen indicator
 * shows, so "does it render right" is checked here (no live terminal needed).
 */
import { describe, expect, test } from "bun:test";
import {
	OP_ESTIMATES,
	SPINNER_FRAMES,
	estimateForLabel,
	formatElapsed,
	progressBar,
	progressLine,
	spinnerFrame,
} from "../../tui/utils/progress";

describe("formatElapsed", () => {
	test("m:ss under an hour, h:mm:ss past it", () => {
		expect(formatElapsed(0)).toBe("0:00");
		expect(formatElapsed(3_000)).toBe("0:03");
		expect(formatElapsed(83_000)).toBe("1:23");
		expect(formatElapsed(3_903_000)).toBe("1:05:03");
	});
	test("clamps negatives / non-finite to 0:00", () => {
		expect(formatElapsed(-5)).toBe("0:00");
		expect(formatElapsed(Number.NaN)).toBe("0:00");
	});
});

describe("progressBar", () => {
	test("fills proportionally and clamps to [0,1]", () => {
		expect(progressBar(0, 10)).toBe("░".repeat(10));
		expect(progressBar(1, 10)).toBe("█".repeat(10));
		expect(progressBar(0.5, 10)).toBe(`${"█".repeat(5)}${"░".repeat(5)}`);
		expect(progressBar(2, 10)).toBe("█".repeat(10)); // over-clamp
		expect(progressBar(-1, 10)).toBe("░".repeat(10)); // under-clamp
	});
	test("bar is always exactly `width` cells wide", () => {
		for (const f of [0, 0.13, 0.5, 0.87, 1]) {
			expect([...progressBar(f, 20)].length).toBe(20);
		}
	});
});

describe("spinnerFrame", () => {
	test("cycles through the frames and wraps (incl. negative ticks)", () => {
		expect(spinnerFrame(0)).toBe(SPINNER_FRAMES[0]);
		expect(spinnerFrame(SPINNER_FRAMES.length)).toBe(SPINNER_FRAMES[0]);
		expect(spinnerFrame(-1)).toBe(SPINNER_FRAMES[SPINNER_FRAMES.length - 1]);
	});
});

describe("estimateForLabel", () => {
	test("matches op keywords, undefined otherwise", () => {
		expect(estimateForLabel("Solving (CalculiX)…")).toBe(OP_ESTIMATES.solve);
		expect(estimateForLabel("Meshing for solve…")).toBe(OP_ESTIMATES.mesh);
		expect(estimateForLabel("Aero-structural sizing (120 kg · 2.5 g)…")).toBe(OP_ESTIMATES.wizard);
		expect(estimateForLabel("Exporting…")).toBe(OP_ESTIMATES.export);
		expect(estimateForLabel("Loading something obscure")).toBeUndefined();
	});
});

describe("progressLine", () => {
	test("determinate: real bar + done/total (no estimate hint)", () => {
		const s = progressLine({ label: "Batch", elapsedMs: 7_000, done: 3, total: 8, spinner: "⠹", width: 8 });
		expect(s).toBe("⠹ Batch  0:07  ███░░░░░ 3/8");
	});
	test("indeterminate: spinner + elapsed + time-bar toward the estimate", () => {
		const s = progressLine({ label: "Solving…", elapsedMs: 20_000, estimateMs: 40_000, spinner: "⠙", width: 8 });
		// 20/40 = 0.5 → 4/8 filled; under estimate → shows ~0:40
		expect(s).toBe("⠙ Solving…  0:20  ████░░░░ ~0:40");
	});
	test("time-bar never reads full before the op ends (capped at 95%)", () => {
		const s = progressLine({ label: "Solving…", elapsedMs: 40_000, estimateMs: 40_000, spinner: "⠙", width: 20 });
		expect(s).not.toContain("████████████████████"); // never a full 20-wide bar
		expect(s).toContain("(longer than usual…)"); // past the estimate → honest note
	});
	test("no estimate + no total → just spinner + label + elapsed", () => {
		expect(progressLine({ label: "Working", elapsedMs: 5_000, spinner: "⠋" })).toBe("⠋ Working  0:05");
	});
	test("defaults to the hourglass spinner when none given", () => {
		expect(progressLine({ label: "x", elapsedMs: 0 }).startsWith("⏳ ")).toBe(true);
	});
});
