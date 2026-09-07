/**
 * `:set timestamps` parsing — the command behind the Chat tab's timestamp
 * display. Runs the real "set" command action against the real store (no
 * mocks): on/off (and the true/false/1/0 spellings) flip
 * state.chatShowTimestamps; garbage is rejected and leaves the flag alone.
 */

import { describe, expect, test } from "bun:test";
import { findCommand } from "../../tui/components/CommandMode";
import { setAnalysisSetting, setEngine, setAutoEngine, setChatShowThinking, setChatShowTimestamps, state } from "../../tui/stores/appStore";

const noop = (): void => {};

function runSet(...args: string[]): void {
	const cmd = findCommand("set");
	expect(cmd).toBeDefined();
	cmd!.action(args, noop, noop);
}

describe(":set timestamps", () => {
	test("'on' enables the chat timestamp toggle", () => {
		setChatShowTimestamps(false);
		runSet("timestamps", "on");
		expect(state.chatShowTimestamps).toBe(true);
	});

	test("'off' disables it", () => {
		setChatShowTimestamps(true);
		runSet("timestamps", "off");
		expect(state.chatShowTimestamps).toBe(false);
	});

	test("accepts true/false/1/0 like the viscous toggle", () => {
		setChatShowTimestamps(false);
		runSet("timestamps", "1");
		expect(state.chatShowTimestamps).toBe(true);
		runSet("timestamps", "false");
		expect(state.chatShowTimestamps).toBe(false);
	});

	test("garbage value is rejected and leaves the flag unchanged", () => {
		setChatShowTimestamps(false);
		runSet("timestamps", "banana");
		expect(state.chatShowTimestamps).toBe(false);
	});
});

describe(":set thinking", () => {
	test("'on'/'off' flip the chat thinking toggle (default off)", () => {
		setChatShowThinking(false);
		runSet("thinking", "on");
		expect(state.chatShowThinking).toBe(true);
		runSet("thinking", "off");
		expect(state.chatShowThinking).toBe(false);
	});

	test("garbage value is rejected and leaves the flag unchanged", () => {
		setChatShowThinking(false);
		runSet("thinking", "banana");
		expect(state.chatShowThinking).toBe(false);
	});
});


describe(":set autoengine", () => {
	test("rejects CFD and recursive auto targets without changing the preference", () => {
		setAutoEngine("analytical");
		for (const value of ["openfoam", "su2", "auto", "unknown"]) {
			runSet("autoengine", value);
			expect(state.analysisSettings.autoEngine).toBe("analytical");
		}
		setAutoEngine("neuralfoil");
	});
	test("accepts fast engine aliases for both setting names", () => {
		runSet("autoengine", "xf");
		expect(state.analysisSettings.autoEngine).toBe("xfoil");
		runSet("auto", "nf");
		expect(state.analysisSettings.autoEngine).toBe("neuralfoil");
	});
});


test("store rejects invalid auto targets and preserves explicit CFD selection", () => {
	setAutoEngine("neuralfoil");
	expect(() => setAnalysisSetting("autoEngine", "openfoam" as never)).toThrow("Select CFD explicitly");
	expect(state.analysisSettings.autoEngine).toBe("neuralfoil");
	runSet("engine", "openfoam");
	expect(state.analysisSettings.engine).toBe("openfoam");
	setEngine("auto");
});
