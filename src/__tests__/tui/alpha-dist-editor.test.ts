import { afterEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import {
	AlphaDistEditor,
	applyPointDistributionDrafts,
} from "../../tui/components/AlphaDistEditor";
import {
	closeAlphaDist,
	displayState,
	openAlphaDist,
	setAlphaSegments,
	setChordSegments,
	setDisplayMode,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";

const originalAlpha = state.analysisSettings.alphaSegments.map((segment) => ({ ...segment }));
const originalChord = state.analysisSettings.chordSegments.map((segment) => ({ ...segment }));
const originalDisplayMode = displayState.mode;
let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	closeAlphaDist();
	setAlphaSegments(originalAlpha.map((segment) => ({ ...segment })));
	setChordSegments(originalChord.map((segment) => ({ ...segment })));
	setDisplayMode(originalDisplayMode);
	setStatusMessage(null);
});

function press(name: string, sequence: string): void {
	setup?.renderer.keyInput.processParsedKey({
		name,
		sequence,
		raw: sequence,
		ctrl: false,
		meta: false,
		shift: false,
		option: false,
		number: false,
		eventType: "press",
		source: "raw",
	});
}

describe("AlphaDistEditor apply", () => {
	test("persists both axis drafts in one apply", () => {
		const alpha = [{ start: -2, end: 8, count: 17 }];
		const chord = [{ start: 0, end: 0.2, count: 9 }];
		applyPointDistributionDrafts(alpha, chord);
		expect(state.analysisSettings.alphaSegments).toEqual(alpha);
		expect(state.analysisSettings.chordSegments).toEqual(chord);
	});

	test("Enter persists edits made on both axes", async () => {
		setAlphaSegments([{ start: -2, end: 2, count: 3 }]);
		setChordSegments([]);
		setDisplayMode("braille");
		openAlphaDist();
		setup = await testRender(() => AlphaDistEditor(), { width: 100, height: 35 });
		await setup.flush();

		press("l", "l");
		press("m", "m");
		press("l", "l");
		press("return", "\r");
		await setup.flush();

		expect(state.analysisSettings.alphaSegments).toEqual([{ start: -2, end: 2, count: 4 }]);
		expect(state.analysisSettings.chordSegments).toEqual([{ start: 0, end: 1, count: 21 }]);
		expect(state.alphaDistOpen).toBe(false);
	});

	test("Enter leaves untouched default chord paneling unconfigured", async () => {
		setAlphaSegments([{ start: -2, end: 2, count: 3 }]);
		setChordSegments([]);
		setDisplayMode("braille");
		openAlphaDist();
		setup = await testRender(() => AlphaDistEditor(), { width: 100, height: 35 });
		await setup.flush();

		press("l", "l");
		press("return", "\r");
		await setup.flush();

		expect(state.analysisSettings.alphaSegments).toEqual([{ start: -2, end: 2, count: 4 }]);
		expect(state.analysisSettings.chordSegments).toEqual([]);
	});
});
