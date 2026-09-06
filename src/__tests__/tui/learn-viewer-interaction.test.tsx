import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { COURSE } from "../../learn/content";
import { LearnOverlay } from "../../tui/components/LearnOverlay";
import { closeLearn, displayState, openLearn, setDisplayMode, state } from "../../tui/stores/appStore";
import type { DecodedImage } from "../../visualization/png-decoder";

let setup: TestRendererSetup | undefined;
let home: string;
let savedHome: string | undefined;
let savedKitty: string | undefined;
let savedMode = displayState.mode;
let images: { width: number; height: number; pixels: Buffer }[] = [];
let pending: { asset: string; resolve: (image: DecodedImage | null) => void }[] = [];

beforeEach(async () => {
	savedHome = process.env.AEROTUI_HOME;
	savedKitty = process.env.KITTY_WINDOW_ID;
	savedMode = displayState.mode;
	home = await mkdtemp(join(tmpdir(), "aerotui-learn-viewer-"));
	process.env.AEROTUI_HOME = home;
	process.env.KITTY_WINDOW_ID = "1";
	setDisplayMode("graphics");
	images = [];
	pending = [];
});

afterEach(async () => {
	closeLearn();
	setup?.renderer.destroy();
	setup = undefined;
	setDisplayMode(savedMode);
	if (savedHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = savedHome;
	if (savedKitty === undefined) delete process.env.KITTY_WINDOW_ID;
	else process.env.KITTY_WINDOW_ID = savedKitty;
	await rm(home, { recursive: true, force: true });
});

async function settle(ms = 20): Promise<void> {
	await setup!.flush();
	await Bun.sleep(ms);
	await setup!.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`Invalid test key ${JSON.stringify(sequence)}`);
	setup!.renderer.keyInput.processParsedKey(key);
}

async function mount(width = 100, height = 30): Promise<void> {
	openLearn("steady-flight");
	setup = await testRender(() => <LearnOverlay decodeImage={(asset) => new Promise((resolve) => pending.push({ asset, resolve }))} />, { width, height });
	// Observe the real painter's wire output. Decode complete Kitty transmissions
	// to pixels so a matching caption alone cannot hide a stale image regression.
	const output = setup.renderer as unknown as { realStdoutWrite: (data: string) => boolean };
	output.realStdoutWrite = (data) => {
		// biome-ignore lint/suspicious/noControlCharactersInRegex: Kitty APC frames are delimited by literal ESC bytes.
		const chunks = [...data.matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)];
		const start = chunks.findIndex((chunk) => chunk[1].includes("a=T"));
		if (start >= 0) {
			const header = chunks[start][1];
			const width = Number(header.match(/(?:^|,)s=(\d+)/)?.[1]);
			const height = Number(header.match(/(?:^|,)v=(\d+)/)?.[1]);
			const bytes = Buffer.from(chunks.slice(start).map((chunk) => chunk[2]).join(""), "base64");
			images.push({ width, height, pixels: inflateSync(bytes) });
		}
		return true;
	};
	await settle();
}

function solidImage(r: number, g: number, b: number): DecodedImage {
	return { width: 1, height: 1, data: new Uint8ClampedArray([r, g, b, 255]) };
}

function centerPixel(): number[] {
	const image = images.at(-1);
	expect(image, "the real painter must transmit an image").toBeDefined();
	const offset = (Math.floor(image!.height / 2) * image!.width + Math.floor(image!.width / 2)) * 4;
	return [...image!.pixels.subarray(offset, offset + 4)];
}

describe("Learn figure selection", () => {
	test("cycling bundled image, procedural diagram and decoded equation repaints without resize", async () => {
		await mount();
		press("d");
		await settle(200); // all initial layout retries have settled
		expect(pending[0].asset).toBe("four-forces-nasa-pd.png");
		pending[0].resolve(solidImage(255, 0, 0));
		await settle(100);
		expect(centerPixel()).toEqual([255, 0, 0, 255]);
		const painted = images.length;
		press("l");
		await settle(100);
		expect(images.length).toBeGreaterThan(painted);
		expect(centerPixel()).not.toEqual([255, 0, 0, 255]);
		press("l");
		await settle(100);
		expect(setup!.captureCharFrame()).toContain("vertical balance");
		expect(pending[1].asset).toContain("eq/");
		pending[1].resolve(solidImage(0, 0, 255));
		await settle(100);
		expect(centerPixel()).toEqual([0, 0, 255, 255]);
		press("\x1b");
		await settle();
		expect(state.learnOpen).toBe(true);
		expect(setup!.captureCharFrame()).toContain("The four forces");
	});

	test("an earlier decode cannot overwrite the current equation or a reopened viewer", async () => {
		await mount();
		press("d");
		await settle(200);
		press("l");
		press("l");
		await settle(100);
		pending[1].resolve(solidImage(0, 0, 255));
		await settle(100);
		expect(centerPixel()).toEqual([0, 0, 255, 255]);
		pending[0].resolve(solidImage(255, 0, 0));
		await settle(100);
		expect(centerPixel()).toEqual([0, 0, 255, 255]);
		press("\x1b");
		press("d");
		await settle(100);
		press("\x1b");
		press("d");
		await settle(100);
		pending[3].resolve(solidImage(0, 255, 0));
		await settle(100);
		pending[2].resolve(solidImage(255, 0, 0));
		await settle(100);
		expect(centerPixel()).toEqual([0, 255, 0, 255]);
	});
});

for (const [width, height] of [[80, 24], [100, 30], [120, 40], [160, 50]]) {
	test(`${width}x${height}: readable content, navigation, sources and figure controls`, async () => {
		setDisplayMode("braille");
		await mount(width, height);
		const scroll = setup!.renderer.root.findDescendantById("learn-content-scroll") as ScrollBoxRenderable;
		expect(scroll.width).toBeGreaterThanOrEqual(40);
		const frame = setup!.captureCharFrame();
		expect(frame).toContain("The four forces");
		expect(frame).toContain("In plain terms:");
		expect(frame).toContain("Enter read");
		expect(frame).toContain("Esc close");
		const nav = setup!.renderer.root.findDescendantById("learn-nav-scroll")!;
		const selected = setup!.renderer.root.findDescendantById("learn-nav-cursor")!;
		expect(selected.y).toBeGreaterThanOrEqual(nav.y);
		expect(selected.y).toBeLessThan(nav.y + nav.height);
		press("\r");
		for (let i = 0; i < 40; i++) press("\x1b[6~");
		await settle();
		expect(setup!.captureCharFrame()).toContain("SOURCES");
		expect(setup!.captureCharFrame()).toContain("nasa.gov");
		press("d");
		await settle();
		expect(setup!.captureCharFrame()).toContain("←/→ cycle");
		expect(setup!.captureCharFrame()).toContain("Esc/d close");
		expect(setup!.captureCharFrame()).toContain("NASA draws them:");
		press("l");
		press("l");
		await settle();
		expect(setup!.captureCharFrame()).toContain("horizontal balance");
		press("\x1b");
		press("\x1b"); // leave content focus
		press("\x1b"); // close reader
		await settle();
		expect(state.learnOpen).toBe(false);
	});
}


test("resizing an open reader and viewer preserves selection and repaints at the new size", async () => {
	await mount(160, 50);
	setup!.resize(80, 24);
	await settle(100);
	const nav = setup!.renderer.root.findDescendantById("learn-nav-scroll")!;
	const selected = setup!.renderer.root.findDescendantById("learn-nav-cursor")!;
	expect(selected.y).toBeGreaterThanOrEqual(nav.y);
	expect(selected.y).toBeLessThan(nav.y + nav.height);
	expect(setup!.captureCharFrame()).toContain("In plain terms:");
	press("d");
	await settle(200);
	pending[0].resolve(solidImage(255, 0, 0));
	await settle(100);
	expect(centerPixel()).toEqual([255, 0, 0, 255]);
	const smallWidth = images.at(-1)!.width;
	setup!.resize(120, 40);
	await settle(200);
	expect(images.at(-1)!.width).toBeGreaterThan(smallWidth);
	expect(centerPixel()).toEqual([255, 0, 0, 255]);
	expect(setup!.captureCharFrame()).toContain("Esc/d close");
});

test("changing a section or module after paging starts at the new heading", async () => {
	setDisplayMode("braille");
	await mount(80, 24);
	for (const key of ["j", "]"]) {
		press("\r");
		for (let i = 0; i < 40; i++) press("\x1b[6~");
		await settle();
		const scroll = setup!.renderer.root.findDescendantById("learn-content-scroll") as ScrollBoxRenderable;
		expect(scroll.scrollTop).toBeGreaterThan(0);
		press("\x1b");
		press(key);
		await settle();
		expect(scroll.scrollTop).toBe(0);
		if (key === "j") expect(setup!.captureCharFrame()).toContain("Load factor & the flight envelope");
	}
});


test("a long compact text diagram can be paged and cycling resets its position", async () => {
	setDisplayMode("braille");
	await mount(80, 24);
	openLearn("how-wings-lift");
	await settle();
	const module = COURSE.modules.find((item) => item.id === "how-wings-lift")!;
	const index = module.sections.findIndex((section) => section.id === "cambridge");
	expect(index).toBeGreaterThanOrEqual(0);
	for (let i = 0; i < index; i++) press("j");
	await settle();
	press("d");
	await settle();
	for (let i = 0; i < 4 && !setup!.captureCharFrame().includes("Curved streamlines"); i++) {
		press("l");
		await settle();
	}
	expect(setup!.captureCharFrame()).toContain("Curved streamlines");
	press("\x1b[6~");
	await settle();
	expect(setup!.captureCharFrame()).toContain("o = stagnation point");
	expect(setup!.captureCharFrame()).toContain("PgUp/PgDn scroll figure");
	press("\x1b[5~");
	await settle();
	const scroll = setup!.renderer.root.findDescendantById("learn-figure-text-scroll") as ScrollBoxRenderable;
	expect(scroll.scrollTop).toBe(0);
	press("\x1b[6~");
	await settle();
	expect(scroll.scrollTop).toBeGreaterThan(0);
	press("l");
	await settle();
	expect(scroll.scrollTop).toBe(0);
});
