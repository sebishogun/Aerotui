/**
 * Rendering-layer utility tests (gaps audit #4).
 *
 * Pins the pieces every in-terminal graphic flows through: terminal detection
 * from environment (the kitty-vs-sixel matrix), the positioned kitty/sixel
 * escape encoders (protocol markers + placement), the OSC-52 clipboard
 * encoder, and scaleImage's letterboxing/edge cases. All pure — no terminal,
 * no binaries.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
	detectFromEnvSync,
	isInlineGraphicsProtocol,
	type GraphicsProtocol,
} from "../../visualization/terminal-graphics-detect";
import { rgbaToPositionedKitty } from "../../visualization/kitty-airfoil-renderer";
import {
	rgbaToPositionedGraphics,
	rgbaToPositionedIterm,
	rgbaToPositionedSixel,
} from "../../visualization/sixel-airfoil-renderer";
import { osc52 } from "../../learn/clipboard";
import { scaleImage } from "../../learn/image-asset";
import type { DecodedImage } from "../../visualization/png-decoder";

const ENV_KEYS = [
	"TERM",
	"TERM_PROGRAM",
	"WT_SESSION",
	"KITTY_WINDOW_ID",
	"ITERM_SESSION_ID",
	"KONSOLE_VERSION",
	"AEROTUI_WEB",
];
const saved = new Map<string, string | undefined>(ENV_KEYS.map((k) => [k, process.env[k]]));

function setEnv(env: Record<string, string>): void {
	for (const k of ENV_KEYS) delete process.env[k];
	Object.assign(process.env, env);
}

afterEach(() => {
	for (const [k, v] of saved) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

describe("terminal detection matrix (env)", () => {
	const CASES: Array<[Record<string, string>, GraphicsProtocol]> = [
		[{ KITTY_WINDOW_ID: "1" }, "kitty"],
		[{ TERM: "xterm-kitty" }, "kitty"],
		[{ TERM_PROGRAM: "ghostty" }, "kitty"],
		[{ TERM_PROGRAM: "WezTerm" }, "sixel"],
		[{ WT_SESSION: "guid" }, "sixel"], // Windows Terminal ≥1.22
		[{ ITERM_SESSION_ID: "w0t0p0" }, "kitty"], // iTerm2: kitty graphics, NOT sixel
		[{ KONSOLE_VERSION: "230800" }, "sixel"],
		[{ TERM_PROGRAM: "vscode" }, "none"], // VS Code xterm.js: no graphics protocol
		[{ TERM: "mlterm" }, "sixel"],
		[{ AEROTUI_WEB: "1" }, "iterm"], // Built-in browser PTY (xterm.js + @xterm/addon-image)
		[{ TERM_PROGRAM: "aerotui-web" }, "iterm"],
	];
	for (const [env, expected] of CASES) {
		test(`${JSON.stringify(env)} → ${expected}`, () => {
			setEnv(env);
			expect(detectFromEnvSync()).toBe(expected);
		});
	}

	test("kitty outranks sixel hints when both present", () => {
		setEnv({ KITTY_WINDOW_ID: "1", WT_SESSION: "guid" });
		expect(detectFromEnvSync()).toBe("kitty");
	});

	test("isInlineGraphicsProtocol accepts kitty, sixel, and iterm only", () => {
		expect(isInlineGraphicsProtocol("kitty")).toBe(true);
		expect(isInlineGraphicsProtocol("sixel")).toBe(true);
		expect(isInlineGraphicsProtocol("iterm")).toBe(true);
		expect(isInlineGraphicsProtocol("none")).toBe(false);
	});
});

// a tiny opaque 4×2 red RGBA buffer
function redBuffer(w = 4, h = 2) {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < data.length; i += 4) {
		data[i] = 255;
		data[i + 3] = 255;
	}
	return { data, width: w, height: h };
}

describe("positioned graphics encoders", () => {
	test("kitty: APC G escape, base64 payload, cursor save/restore + placement", () => {
		const s = rgbaToPositionedKitty(redBuffer(), 5, 10);
		expect(s).toContain("\x1b_G"); // kitty graphics APC
		expect(s).toContain("\x1b[5;10H"); // cursor placement row;col
		expect(s).toContain("\x1b[s"); // save cursor
		expect(s).toContain("\x1b[u"); // restore cursor
		expect(s).toContain("f=32"); // raw RGBA format
	});

	test("sixel: DCS…q envelope with the same placement contract", () => {
		const s = rgbaToPositionedSixel(redBuffer(), 3, 7);
		expect(s).toContain("\x1bP"); // sixel DCS introducer
		expect(s).toContain("q"); // sixel mode
		expect(s).toContain("\x1b[3;7H");
		expect(s.endsWith("\x1b[u")).toBe(true);
	});

	test("iterm: OSC 1337 PNG envelope with size, cell bounds, and cursor save/restore", () => {
		const s = rgbaToPositionedIterm(redBuffer(8, 4), 4, 9, { cols: 40, rows: 12 });
		expect(s).toContain("\x1b[s\x1b[4;9H");
		expect(s).toContain("\x1b]1337;File=inline=1;size=");
		expect(s).toContain(";width=40;height=12;preserveAspectRatio=0:");
		expect(s.endsWith("\x07\x1b[u")).toBe(true);

		// Verify embedded base64 decodes to a valid PNG matching declared size=
		const payload = s.slice(s.indexOf("size="), s.lastIndexOf("\x07"));
		const match = payload.match(/^size=(\d+);[^:]*:([A-Za-z0-9+/=]+)$/);
		expect(match).not.toBeNull();
		const declaredSize = Number(match![1]);
		const pngBytes = Buffer.from(match![2], "base64");
		expect(pngBytes.length).toBe(declaredSize);
		// PNG magic header: 89 50 4E 47 0D 0A 1A 0A
		expect([...pngBytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	});

	test("rgbaToPositionedGraphics routes by protocol from one buffer", () => {
		const buf = redBuffer();
		expect(rgbaToPositionedGraphics(buf, "kitty", 1, 1)).toContain("\x1b_G");
		expect(rgbaToPositionedGraphics(buf, "sixel", 1, 1)).toContain("\x1bP");
		expect(rgbaToPositionedGraphics(buf, "iterm", 1, 1, { cols: 20, rows: 8 })).toContain(
			"\x1b]1337;File=inline=1;",
		);
	});
});

describe("osc52 clipboard encoder", () => {
	test("wraps base64 payload in the xterm OSC-52 envelope", () => {
		expect(osc52("hello")).toBe(`\x1b]52;c;${Buffer.from("hello").toString("base64")}\x07`);
	});

	test("primary selection variant + unicode round-trip", () => {
		const s = osc52("Γ = ∮ V·dl", "p");
		expect(s.startsWith("\x1b]52;p;")).toBe(true);
		const b64 = s.slice("\x1b]52;p;".length, -1);
		expect(Buffer.from(b64, "base64").toString("utf8")).toBe("Γ = ∮ V·dl");
	});
});

describe("scaleImage letterboxing", () => {
	function img(w: number, h: number, rgba: [number, number, number, number]): DecodedImage {
		const data = new Uint8ClampedArray(w * h * 4);
		for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
		return { data, width: w, height: h };
	}

	test("preserves aspect ratio and centers on the dark background", () => {
		// a wide 10×2 white image into a 20×20 box → scaled 20×4, bars above/below
		const out = scaleImage(img(10, 2, [255, 255, 255, 255]), 20, 20);
		expect(out.width).toBe(20);
		expect(out.height).toBe(20);
		const px = (x: number, y: number) => out.data[(y * 20 + x) * 4];
		expect(px(10, 10)).toBe(255); // center: image
		expect(px(10, 0)).toBe(10); // top bar: background
		expect(px(10, 19)).toBe(10); // bottom bar: background
	});

	test("1×1 source and transparent pixels composite over the background", () => {
		const out = scaleImage(img(1, 1, [255, 0, 0, 0]), 4, 4); // fully transparent
		// transparent source → background shows through everywhere
		expect(out.data[(2 * 4 + 2) * 4]).toBe(10);
		expect(out.data[(2 * 4 + 2) * 4 + 3]).toBe(255); // output stays opaque
	});
});
