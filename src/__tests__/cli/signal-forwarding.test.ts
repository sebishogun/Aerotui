/**
 * Round-3 CLI signal-forwarding coverage: the six remaining routes
 * (`compare`, `stall`, `batch analyze`, `batch polar`, `snapshots save`,
 * `figures`) must wrap their analysis in the scoped terminal-signal abort
 * whenever the resolved engine is openfoam (including AEROTUI_ENGINE via
 * resolveEngine/getAnalysisConfig), report ONE interruption, exit 130/143,
 * clean listeners, and never continue loop items or publish output on
 * interrupt. Non-openfoam routes install no listeners.
 *
 * Call-site coverage: the CLI commands are top-level dispatch code, so the
 * call sites are pinned by auditing the command blocks in cli/index.ts — any
 * route that stays unwrapped fails these. Behavior of the shared glue
 * (interruptAndExit, runSnapshotAnalysis) is tested directly with fake
 * emitters; no real signal ever reaches the test runner.
 */
import { describe, expect, test } from "bun:test";
import { EventEmitter, getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	interruptAndExit,
	runSnapshotAnalysis,
	withTerminalAbort,
} from "../../cli/abort";

const CLI_SRC = readFileSync(resolve(import.meta.dir, "../../cli/index.ts"), "utf8");

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

/** The dispatch block of one command, bounded by the next command marker. */
function commandBlock(command: string): string {
	const marker = `command === "${command}"`;
	const start = CLI_SRC.indexOf(marker);
	if (start < 0) throw new Error(`command block not found: ${command}`);
	const endMarker = CLI_SRC.indexOf("} else if (command ===", start + marker.length);
	const end = endMarker < 0 ? CLI_SRC.length : endMarker;
	return CLI_SRC.slice(start, end);
}

// ---------------------------------------------------------------------------
// Call-site coverage: every route must be wrapped + threaded + gated
// ---------------------------------------------------------------------------

describe("CLI OpenFOAM signal-forwarding call sites (round-3 routes)", () => {
	const ROUTES = ["compare", "stall", "batch", "snapshots", "figures"];

	for (const route of ROUTES) {
		test(`${route} wraps its analysis under the openfoam engine gate`, () => {
			const block = commandBlock(route);
			// The wrap is gated on the RESOLVED engine (getAnalysisConfig →
			// resolveEngine, which includes AEROTUI_ENGINE) — never unconditional,
			// so non-openfoam routes install no terminal listeners.
			expect(block).toContain('config.engine === "openfoam"');
			if (route === "snapshots") {
				// The snapshots save route uses runSnapshotAnalysis, which wraps
				// withTerminalAbort internally (abort never falls back to the
				// geometry-only snapshot) and threads the scoped signal.
				expect(block).toContain("runSnapshotAnalysis(");
				expect(block).toContain("{ ...config, signal }");
			} else {
				expect(block).toContain("withTerminalAbort(");
				expect(block).toContain("signal: term.signal");
			}
			// Interruption is reported via interruptAndExit (the shared report +
			// 130/143 exit glue, tested behaviorally below).
			expect(block).toContain("interruptAndExit");
		});
	}

	test("batch covers BOTH sub-routes (analyze and polar) under the same controller", () => {
		const block = commandBlock("batch");
		expect(block).toContain('subCommand === "analyze"');
		expect(block).toContain('subCommand === "polar"');
		// One controller for the whole command operation — a single wrap call.
		expect(block.split("withTerminalAbort(").length - 1).toBe(1);
	});

	test("compare and batch stop the loop on abort — no later items are analyzed", () => {
		for (const route of ["compare", "batch"]) {
			const block = commandBlock(route);
			expect(block).toContain("term?.signal.aborted");
			// An abort must not be swallowed by the per-item catch as a warning.
			expect(block).toContain("term?.signal.aborted) throw");
		}
	});

	test("snapshots save exits on interruption BEFORE saveSnapshot (no geometry-only save on abort)", () => {
		const block = commandBlock("snapshots");
		const wrap = block.indexOf("runSnapshotAnalysis(");
		const save = block.indexOf("saveSnapshot(");
		const exit = block.indexOf("interruptAndExit", wrap);
		expect(wrap).toBeGreaterThanOrEqual(0);
		expect(save).toBeGreaterThan(wrap);
		expect(exit).toBeGreaterThan(wrap);
		// The interrupted exit must precede the snapshot write.
		expect(exit).toBeLessThan(save);
		// Abort is detected by the scoped terminal state (outcome.interrupted) —
		// never by message matching; the no-fallback behavior lives in
		// runSnapshotAnalysis (tested behaviorally below).
		expect(block).toContain("outcome.interrupted");
	});

	test("stall and figures never publish analysis/figures from a cancelled polar", () => {
		const stall = commandBlock("stall");
		const wrapS = stall.indexOf("withTerminalAbort");
		expect(stall.indexOf("interruptAndExit", wrapS)).toBeLessThan(
			stall.indexOf("detectStall("),
		);
		const figures = commandBlock("figures");
		const wrapF = figures.indexOf("withTerminalAbort");
		expect(figures.indexOf("interruptAndExit", wrapF)).toBeLessThan(
			figures.indexOf("writePolarFigures("),
		);
	});
});

// ---------------------------------------------------------------------------
// Behavioral: the shared glue the six routes call
// ---------------------------------------------------------------------------

describe("interruptAndExit", () => {
	test("reports ONE interruption and exits 130 for a SIGINT outcome", () => {
		const codes: number[] = [];
		const fakeExit = (c: number): never => {
			codes.push(c);
			throw new Error("exit");
		};
		expect(() => interruptAndExit({ terminatedBy: "SIGINT" }, fakeExit)).toThrow("exit");
		expect(codes).toEqual([130]);
	});

	test("exits 143 for a SIGTERM outcome", () => {
		const codes: number[] = [];
		const fakeExit = (c: number): never => {
			codes.push(c);
			throw new Error("exit");
		};
		expect(() => interruptAndExit({ terminatedBy: "SIGTERM" }, fakeExit)).toThrow("exit");
		expect(codes).toEqual([143]);
	});
});

describe("runSnapshotAnalysis (snapshots save no-save-on-abort)", () => {
	test("returns the analyzed result when analysis succeeds", async () => {
		const outcome = await runSnapshotAnalysis(
			async () => ({ CL: 1.2, CD: 0.01 }),
			new EventEmitter(),
		);
		expect(outcome.interrupted).toBe(false);
		expect(outcome.result).toEqual({ CL: 1.2, CD: 0.01 });
		expect(outcome.terminatedBy).toBeNull();
	});

	test("a NON-abort analysis failure still allows the geometry-only fallback", async () => {
		const outcome = await runSnapshotAnalysis(
			async () => {
				throw new Error("OpenFOAM not found");
			},
			new EventEmitter(),
		);
		expect(outcome.interrupted).toBe(false);
		expect(outcome.result).toBeUndefined();
	});

	test("abort mid-analysis NEVER falls back: interrupted, no result, listeners cleaned", async () => {
		const emitter = new EventEmitter();
		const pending = runSnapshotAnalysis(
			async (signal) => {
				await sleep(300);
				if (signal.aborted) throw new Error("OpenFOAM run cancelled");
				return { CL: 1 };
			},
			emitter,
		);
		await sleep(100);
		emitter.emit("SIGINT");
		const outcome = await pending;
		expect(outcome.interrupted).toBe(true);
		expect(outcome.terminatedBy).toBe("SIGINT");
		expect(outcome.result).toBeNull();
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(0);
	});

	test("abort arriving at the resolve boundary still reports interrupted — the caller must not save", async () => {
		// The signal fires in the same microtask chain as work's resolution, so
		// the post-resolve abort check deterministically trips.
		const emitter = new EventEmitter();
		const outcome = await runSnapshotAnalysis(
			async () => {
				queueMicrotask(() => emitter.emit("SIGINT"));
				return { CL: 1 };
			},
			emitter,
		);
		expect(outcome.interrupted).toBe(true);
		expect(outcome.terminatedBy).toBe("SIGINT");
		// The CLI exits before saveSnapshot when interrupted (source-asserted
		// above); the result value is irrelevant to the save decision.
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
	});
});