/**
 * Display-fix utilities — pure-logic tests for the wmctrl window-resize command
 * builder (round-1 finding: the inline `-e` argument put width/height before
 * x/y — wmctrl's tuple is gravity,x,y,w,h — and targeted a window titled
 * "OpenVSP" that never matches the real "Vehicle Sketch Pad" main window).
 * No GUI is launched here: the builder is pure.
 */

import { describe, expect, test } from "bun:test";
import {
	buildWmctrlResizeArgs,
	parseWindowGeometry,
} from "../../../integrations/openvsp/display-fix";

describe("parseWindowGeometry", () => {
	test("parses WxH+X+Y into width/height/x/y", () => {
		expect(parseWindowGeometry("1280x800+320+140")).toEqual({
			width: 1280,
			height: 800,
			x: 320,
			y: 140,
		});
	});

	test("parses zero-origin geometry", () => {
		expect(parseWindowGeometry("800x600+0+0")).toEqual({
			width: 800,
			height: 600,
			x: 0,
			y: 0,
		});
	});

	test("returns null for garbage", () => {
		expect(parseWindowGeometry("")).toBeNull();
		expect(parseWindowGeometry("1280x800")).toBeNull();
		expect(parseWindowGeometry("abc")).toBeNull();
		expect(parseWindowGeometry("1280x800,320,140")).toBeNull();
	});
});

describe("buildWmctrlResizeArgs", () => {
	// wmctrl -e is gravity,x,y,w,h — the old code emitted gravity,w,h,x,y, so the
	// window was resized to x/y and moved to w/h (usually off-screen).
	test("emits the tuple in gravity,x,y,w,h order", () => {
		const args = buildWmctrlResizeArgs("Vehicle Sketch Pad", "1280x800+320+140");
		expect(args).toEqual([
			"-r",
			"Vehicle Sketch Pad",
			"-e",
			"0,320,140,1280,800",
		]);
	});

	test("targets the actual OpenVSP main-window title", () => {
		const args = buildWmctrlResizeArgs("Vehicle Sketch Pad", "800x600+0+0");
		expect(args![1]).toBe("Vehicle Sketch Pad");
	});

	test("returns null when the geometry cannot be parsed", () => {
		expect(buildWmctrlResizeArgs("Vehicle Sketch Pad", "bogus")).toBeNull();
	});
});