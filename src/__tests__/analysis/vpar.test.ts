/**
 * VPAR command-block builder tests (Ncrit / Xtr / Vacc / Wake)
 */

import { describe, test, expect } from "bun:test";
import { buildVparCommands } from "../../analysis/xfoil/wrapper";

describe("buildVparCommands", () => {
	test("empty when nothing (or only defaults) is set", () => {
		expect(buildVparCommands({})).toEqual([]);
		// Defaults are a no-op so they don't bloat the command stream.
		expect(buildVparCommands({ vacc: 0.01, wakeLength: 1.0 })).toEqual([]);
	});

	test("Ncrit only → VPAR / N / exit", () => {
		expect(buildVparCommands({ Ncrit: 9 })).toEqual(["VPAR", "N 9", ""]);
	});

	test("forced transition emits XTR with free defaults filled in", () => {
		expect(buildVparCommands({ xtrTop: 0.3 })).toEqual(["VPAR", "XTR 0.3 1", ""]);
		expect(buildVparCommands({ xtrTop: 0.3, xtrBot: 0.6 })).toEqual([
			"VPAR",
			"XTR 0.3 0.6",
			"",
		]);
	});

	test("non-default Vacc + Wake are emitted", () => {
		expect(buildVparCommands({ vacc: 0.005 })).toEqual(["VPAR", "Vacc 0.005", ""]);
		expect(buildVparCommands({ wakeLength: 2 })).toEqual(["VPAR", "Wake 2", ""]);
	});

	test("full block in the correct order: N, XTR, Vacc, Wake", () => {
		expect(
			buildVparCommands({ Ncrit: 7, xtrTop: 0.2, xtrBot: 0.4, vacc: 0.02, wakeLength: 1.5 }),
		).toEqual(["VPAR", "N 7", "XTR 0.2 0.4", "Vacc 0.02", "Wake 1.5", ""]);
	});

	test("default Vacc/Wake suppressed even when Ncrit present", () => {
		expect(buildVparCommands({ Ncrit: 9, vacc: 0.01, wakeLength: 1.0 })).toEqual([
			"VPAR",
			"N 9",
			"",
		]);
	});
});
