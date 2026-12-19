/**
 * Golden-frame harness for the chat-workspace overhaul (plan Task 13).
 *
 * Renders a real OpenTUI surface through @opentui/solid's `testRender` at a
 * fixed terminal size, captures the frame (char grid + per-span fg/bg/attr
 * runs), and compares it byte-for-byte against a committed `.golden` file in
 * this directory. `GOLDEN_UPDATE=1` regenerates the goldens instead of
 * comparing — the bless step for a deliberate visual change.
 *
 * Determinism contract:
 *  - Fixed size (120×40).
 *  - Graphics mode forced to "text" — kitty/sixel painters never draw, so the
 *    deterministic in-box fallbacks ("model preview", "no model yet", …) are
 *    what every golden locks.
 *  - `TZ=UTC` pinned here so `chatTimeLabel` (HH:MM) is stable — the golden
 *    fixture timestamps are UTC wall-clock values.
 *  - Fixture messages/artifacts are rebuilt per call (the app's Solid store
 *    proxies objects, so shared fixtures would be mutated between tests).
 *  - No timers, no FFI, no network — everything below is pure JS + the
 *    renderer's headless test loop (`flush()` = wait for visual idle).
 *
 * Golden file format (one per state, plain text, byte-compared):
 *   # header comment lines (state name, size, mode)
 *   T|row|text            — one line per frame row, exactly FRAME_COLS chars
 *   F|row|runs            — per-row span runs: col:fghex:bghex:attr:width
 *                           (one space-separated run per rendered span)
 */

import type { JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import type { TestRendererSetup } from "@opentui/core/testing";
import { mkdirSync, existsSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { encodePng } from "../../src/visualization/png-encoder";
import type { Triangle } from "../../src/visualization/stl-wireframe";
import { compressText } from "../../src/chat/artifacts";
import type { ChatArtifactDiff, ChatArtifactModelState } from "../../src/chat/artifacts";
import type { ChatMessage } from "../../src/core/types";
import {
	batchState,
	closeChatHelp,
	closeChatSearch,
	deselectPanel,
	publishModelTriangles,
	resetChatScrollback,
	selectAirfoil,
	setAnalysisSetting,
	setChatInput,
	setChatMode,
	setChatSessionId,
	setChatShowTimestamps,
	setChatStreaming,
	setChatStreamingResponse,
	setCurrentPolar,
	setDisplayMode,
	setFocusedPanel,
	setSearchQuery,
	toggleBatchMode,
} from "../../src/tui/stores/appStore";
import { DEFAULT_ANALYSIS_SETTINGS } from "../../src/core/types";
import { closeDatabase } from "../../src/data/sqlite/connection";
import { resetRepositoryForTests } from "../../src/data/sqlite/repository";
import {
	ensureDatabaseInitialized,
	resetDatabaseInitState,
} from "../../src/data/airfoil-database";

// Deterministic terminal size — the same for every golden.
export const FRAME_COLS = 120;
export const FRAME_ROWS = 40;

// Golden fixture timestamps are UTC wall-clock values; pin TZ so HH:MM labels
// are identical on every machine/CI run regardless of the host timezone.
process.env.TZ = "UTC";

export const GOLDEN_DIR = dirname(new URL(import.meta.url).pathname);

// =============================================================================
// Fixtures
// =============================================================================

/** Small real PNG (via the production encoder) — decodes to "model preview"
 *  fallback text in the artifact boxes, like a real capture would. */
function tinyPng(seed: number): string {
	const w = 8;
	const h = 4;
	const rgba = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		const on = (i + ((i / w) | 0)) % 2 === 0;
		const tone = seed % 2 === 0 ? [46, 128, 130] : [214, 138, 60];
		const px = on ? tone : [18, 18, 44];
		rgba.set([px[0]!, px[1]!, px[2]!, 255], i * 4);
	}
	return Buffer.from(encodePng(rgba, w, h)).toString("base64");
}

export function fixtureModelState(
	stage: ChatArtifactModelState["stage"],
	at: number,
	seed: number,
	label = "Wing v3",
): ChatArtifactModelState {
	return {
		kind: "model",
		png: tinyPng(seed),
		stage,
		at,
		label,
		// A .vsp3 copy so the filmstrip restore glyph is the file-restore mark.
		vsp3: compressText("<Vsp_Geometry>fake session copy</Vsp_Geometry>"),
	};
}

const DIFF_FG = {
	file: "#f5d76e",
	hunk: "#00d0ff",
	add: "#22dd77",
	del: "#ff6b6b",
	context: "#bbbbbb",
} as const;

export function fixtureDiffArtifact(at: number): ChatArtifactDiff {
	return {
		kind: "diff",
		title: "2 files changed",
		at,
		lines: [
			{ text: "diff --git a/src/wing.ts b/src/wing.ts", fg: DIFF_FG.file },
			{ text: "--- a/src/wing.ts", fg: DIFF_FG.file },
			{ text: "+++ b/src/wing.ts", fg: DIFF_FG.file },
			{ text: "@@ -41,7 +41,7 @@ export function defineWing", fg: DIFF_FG.hunk },
			{ text: "  const wing = defineWing({", fg: DIFF_FG.context },
			{ text: "-  washout: 0,", fg: DIFF_FG.del },
			{ text: "+  washout: 2,", fg: DIFF_FG.add },
			{ text: "  });", fg: DIFF_FG.context },
		],
	};
}

const T0 = Date.UTC(2026, 7, 7, 9, 30);
const T1 = Date.UTC(2026, 7, 7, 9, 31);

export function fixtureUserMessage(): ChatMessage {
	return {
		role: "user",
		content: "Sweep the wing and rerun the polar.",
		timestamp: new Date(T0),
	};
}

/** Assistant message carrying the model before/after pair + diff artifact. */
export function fixtureAssistantMessage(): ChatMessage {
	return {
		role: "assistant",
		content: "Done — the polar now peaks at CL 0.9 with the swept wing.",
		timestamp: new Date(T1),
		author: "OpenCode",
		artifacts: [
			fixtureModelState("before", T0, 0),
			fixtureModelState("after", T1, 1),
			fixtureDiffArtifact(T1),
		],
	};
}

/** A tiny wing-ish wedge (two triangles) — pure fixture, no VSP FFI. */
export function fixtureTriangles(): Triangle[] {
	return [
		[
			[0, 0, 0],
			[1, 0, 0.05],
			[0.5, 0.1, 0.1],
		],
		[
			[1, 0, 0.05],
			[1.5, 0, 0.03],
			[0.5, 0.1, 0.1],
		],
	];
}

/** Messages with searchable text (ids stamped by the store's windowing). */
export function fixtureSearchMessages(): ChatMessage[] {
	return [
		{
			role: "user",
			content: "Sweep the wing to 2 degrees.",
			timestamp: new Date(T0),
		},
		{
			role: "assistant",
			content: "The sweep analysis is ready.",
			timestamp: new Date(T1),
			author: "OpenCode",
		},
	];
}

// =============================================================================
// Store reset — every golden starts from a clean surface.
//
// `bun test` runs test files in SHARED worker processes, so other test files'
// store writes can leak into a golden's process. Each reset below pins every
// store field the rendered surface reads — chat state for the chat surfaces,
// the airfoil-selection/analysis fields for the airfoils baseline, plus the
// shared navigation state (focus/selection/panel locks).
// =============================================================================

export function resetChatStore(): void {
	resetChatScrollback(); // messages + compressed + artifact index
	setChatShowTimestamps(false);
	setChatStreaming(false);
	setChatStreamingResponse("");
	setChatInput("");
	publishModelTriangles([]);
	closeChatHelp();
	closeChatSearch();
	setChatMode("llm");
	setChatSessionId(null);
	// Shared navigation state (Layout panel titles carry the focus marker).
	setFocusedPanel("browser");
	deselectPanel();
	resetAirfoilSurface();
	setDisplayMode("braille"); // non-graphics — kitty/sixel painters never draw, text fallbacks only
}

/** Reset the airfoil-selection/analysis store fields (the airfoils surface). */
export function resetAirfoilSurface(): void {
	selectAirfoil(null); // clears selectedAirfoil + currentResult/Cp/BL
	setCurrentPolar(null);
	setSearchQuery("");
	if (batchState.batchMode) toggleBatchMode();
	for (const [key, value] of Object.entries(DEFAULT_ANALYSIS_SETTINGS)) {
		setAnalysisSetting(key as never, value as never);
	}
}

/**
 * Point the airfoil store at a FRESH database. `bun test` reuses worker
 * processes across files, so the shared SQLite connection may be closed and
 * AEROTUI_DB_DIR may point at another test's (deleted) temp dir; other files
 * may also have initialized the facade already. Rebuild everything on a fresh
 * temp store (seeded on demand by initializeDatabase) so the airfoils-tab
 * golden shows the bundled catalogue deterministically.
 */
export async function resetAirfoilDatabase(): Promise<void> {
	closeDatabase();
	resetRepositoryForTests();
	resetDatabaseInitState();
	process.env.AEROTUI_DB_DIR = mkdtempSync(join(tmpdir(), "aerotui-golden-db-"));
	await ensureDatabaseInitialized();
}

// =============================================================================
// Capture + serialize
// =============================================================================

export interface FrameCapture {
	/** rows.length === FRAME_ROWS; every row exactly FRAME_COLS chars. */
	rows: string[];
	/** Per-row span runs (col:fghex:bghex:attr:width) — the attribute net. */
	attrRows: string[];
}

function hex4(rgba: { r: number; g: number; b: number }): string {
	// RGBA getters are normalized 0..1 floats — scale to 0..255 for hex.
	const h = (v: number) =>
		Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
	return `${h(rgba.r)}${h(rgba.g)}${h(rgba.b)}`;
}

/**
 * Flush any in-flight native frame before reading the character buffer so
 * OpenTUI's exclusive buffer lease cannot throw `OutputBusy` under load.
 */
async function safeCaptureCharFrame(setup: TestRendererSetup): Promise<string> {
	for (let attempt = 0; attempt < 5; attempt++) {
		await setup.flush();
		try {
			return setup.captureCharFrame();
		} catch (error) {
			if (
				attempt < 4 &&
				error instanceof Error &&
				error.message.includes("OutputBusy")
			) {
				await new Promise((resolve) => setTimeout(resolve, 15));
				continue;
			}
			throw error;
		}
	}
	return setup.captureCharFrame();
}

/**
 * Poll the frame until a post-condition holds (real wall-clock waits, so an
 * async data load — e.g. the airfoil DB — can settle; waitForFrame only polls
 * while the render scheduler is active and can't see external async work).
 */
async function waitForFrameCondition(
	setup: TestRendererSetup,
	predicate: (frame: string) => boolean,
	timeoutMs = 10_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let lastFrame = "";
	while (Date.now() < deadline) {
		lastFrame = await safeCaptureCharFrame(setup);
		if (predicate(lastFrame)) return;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error(
		`timed out waiting for the golden frame condition after ${timeoutMs}ms — last frame:\n${lastFrame}`,
	);
}

/**
 * Chat goldens render assistant replies through OpenTUI's `<markdown>`
 * renderable, whose content commits ASYNCHRONOUSLY — a post-mount Solid
 * effect, a few ms to ~100 ms after the first paint. Capturing right after
 * flush() races that commit: a quiet machine captures the pre-commit frame
 * (empty bubble), a loaded one captures the painted text — the same golden
 * flips between machines (and with the load any co-scheduled test file adds).
 * Wait for the frame to settle (two consecutive identical captures, after a
 * minimum dwell) so the committed frame is the deterministic post-paint one
 * everywhere, then flush once more and capture.
 */
async function waitForStableFrame(
	setup: TestRendererSetup,
	minDwellMs: number,
	timeoutMs = 5_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	const stableFrom = Date.now() + minDwellMs;
	let last = await safeCaptureCharFrame(setup);
	while (true) {
		await new Promise((resolve) => setTimeout(resolve, 25));
		const current = await safeCaptureCharFrame(setup);
		if (current === last && Date.now() >= stableFrom) return;
		last = current;
		if (Date.now() >= deadline) return; // give up and capture what we have
	}
}

async function captureFrom(
	setup: TestRendererSetup,
	cols: number,
	rows: number,
	waitFor?: (frame: string) => boolean,
	waitForTimeoutMs = 10_000,
): Promise<FrameCapture> {
	if (waitFor) {
		await waitForFrameCondition(setup, waitFor, waitForTimeoutMs);
		await setup.flush();
	}
	// Deterministic end state: never capture mid-async-commit (see above).
	await waitForStableFrame(setup, 150);
	await setup.flush();
	const charFrame = setup.captureCharFrame();
	const spanFrame = setup.captureSpans();
	const frameRows = charFrame.split("\n");
	const attrRows: string[] = [];
	for (let r = 0; r < rows; r++) {
		const line = spanFrame.lines[r];
		if (!line) {
			attrRows.push("");
			continue;
		}
		const runs: string[] = [];
		let col = 0;
		for (const span of line.spans) {
			const fg = hex4({ r: span.fg.r, g: span.fg.g, b: span.fg.b });
			const bg = hex4({ r: span.bg.r, g: span.bg.g, b: span.bg.b });
			runs.push(`${col}:${fg}:${bg}:${span.attributes}:${span.width}`);
			col += span.width;
		}
		attrRows.push(runs.join(" "));
	}
	return { rows: frameRows.slice(0, rows), attrRows };
}

export async function captureFrame(
	node: () => JSX.Element,
	cols = FRAME_COLS,
	rows = FRAME_ROWS,
	waitFor?: (frame: string) => boolean,
	waitForTimeoutMs = 10_000,
): Promise<FrameCapture> {
	const setup = await testRender(node, { width: cols, height: rows });
	try {
		await setup.flush();
		return await captureFrom(setup, cols, rows, waitFor, waitForTimeoutMs);
	} finally {
		setup.renderer.destroy?.();
	}
}

export function serializeFrame(name: string, capture: FrameCapture): string {
	const header = [
		`# aerotui golden frame — ${name}`,
		`# size ${FRAME_COLS}x${FRAME_ROWS} · text mode · TZ UTC`,
		"# T|row|text (spaces preserved) · F|row|col:fghex:bghex:attr:width runs",
		"",
	];
	const text = capture.rows.map((r, i) => `T|${i}|${r}`);
	const attrs = capture.attrRows.map((r, i) => `F|${i}|${r}`);
	return [...header, ...text, ...attrs, ""].join("\n");
}

// =============================================================================
// Compare / update
// =============================================================================

function diffLines(expected: string[], actual: string[], label: string): string | null {
	for (let i = 0; i < expected.length; i++) {
		if (actual[i] !== expected[i]) {
			const lo = Math.max(0, i - 2);
			const hi = Math.min(expected.length - 1, i + 2);
			const ctx: string[] = [];
			for (let j = lo; j <= hi; j++) {
				const tag = j === i ? "!=" : j < i ? "< " : "> ";
				ctx.push(`  ${tag} ${j}: ${expected[j]}`);
				if (j === i) ctx.push(`   =  ${j}: ${actual[j]}`);
			}
			return [
				`golden mismatch in ${label}`,
				`  first differing line: ${i} of ${expected.length}`,
				...ctx,
				"  run GOLDEN_UPDATE=1 bun test src/__tests__/golden/ to bless the new frame",
			].join("\n");
		}
	}
	return null;
}

export interface GoldenOptions {
	setup?: () => void | Promise<void>;
	cols?: number;
	rows?: number;
	/** Post-condition on the rendered frame (e.g. an async data load settled)
	 *  before the capture is taken — makes async surfaces deterministic. */
	waitFor?: (frame: string) => boolean;
	/** Wall-clock budget for the waitFor condition (default 10s). */
	waitForTimeoutMs?: number;
}

/** Render `node`, compare against tests/golden/<name>.golden (or write it when
 *  GOLDEN_UPDATE=1). Throws with a line-level diff on mismatch. */
export async function expectGolden(
	name: string,
	node: () => JSX.Element,
	opts: GoldenOptions = {},
): Promise<void> {
	await opts.setup?.();
	const path = join(GOLDEN_DIR, `${name}.golden`);
	if (process.env.GOLDEN_UPDATE === "1") {
		const capture = await captureFrame(
			node,
			opts.cols ?? FRAME_COLS,
			opts.rows ?? FRAME_ROWS,
			opts.waitFor,
			opts.waitForTimeoutMs,
		);
		mkdirSync(GOLDEN_DIR, { recursive: true });
		writeFileSync(path, serializeFrame(name, capture));
		return;
	}
	if (!existsSync(path)) {
		const capture = await captureFrame(
			node,
			opts.cols ?? FRAME_COLS,
			opts.rows ?? FRAME_ROWS,
			opts.waitFor,
			opts.waitForTimeoutMs,
		);
		throw new Error(
			[
				`no golden file yet: ${path}`,
				`captured frame (${FRAME_COLS}x${FRAME_ROWS}) — run GOLDEN_UPDATE=1 to bless it:`,
				"",
				serializeFrame(name, capture),
			].join("\n"),
		);
	}
	const setup = await testRender(node, { width: opts.cols ?? FRAME_COLS, height: opts.rows ?? FRAME_ROWS });
	try {
		await setup.flush();
		const capture = await captureFrom(
			setup,
			opts.cols ?? FRAME_COLS,
			opts.rows ?? FRAME_ROWS,
			opts.waitFor,
			opts.waitForTimeoutMs,
		);
		const expected = readFileSync(path, "utf8").replace(/\n$/, "").split("\n");
		const actual = serializeFrame(name, capture).replace(/\n$/, "").split("\n");
		const diff = diffLines(expected, actual, path);
		if (diff) {
			try {
				writeFileSync(`/tmp/golden-actual-${name}.txt`, actual.join("\n"));
			} catch {
				/* debug dump is best-effort */
			}
			throw new Error(diff);
		}
	} finally {
		setup.renderer.destroy?.();
	}
}
