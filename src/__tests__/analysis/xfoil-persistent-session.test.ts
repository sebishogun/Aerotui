/**
 * Persistent-session protocol tests (gap-audit round 1).
 *
 * The persistent session keeps ONE xfoil process alive and resolves each
 * command when its response is complete. Response-completion detection used to
 * scan for marker substrings ANYWHERE in the accumulated buffer ("XFOIL",
 * ".OPER", "c>") and flush the whole buffer on a hit — protocol-fragile:
 *   1. the startup banner contains "XFOIL" BEFORE its prompt, so waitForPrompt
 *      resolved on the banner's first chunk and the banner tail leaked into
 *      the next command's response — every command then resolved with the
 *      PREVIOUS command's output (stale-response misassignment);
 *   2. stdout EOF (QUIT / process death) never resolved the pending command,
 *      so shutdown sat out the full 60s timeout.
 *
 * fixtures/xfoil/slow-banner-xfoil.sh reproduces both deterministically: a
 * banner split into two chunks 20ms apart (inside the session settle window,
 * so the split must be accumulated, not resolved early), one response per
 * command (0.1s apart, so reads never coalesce), ALFA responses carrying the
 * parseable block CL = 0.1234 while every other response carries CL = 0.9999
 * — so the result's CL proves which command's output the ALFA call actually
 * got.
 *
 * fixtures/xfoil/eof-xfoil.sh covers the EOF path: an unterminated,
 * marker-free response followed by process exit — the pending command must
 * resolve with the partial output instead of waiting out the session timeout.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PersistentXfoilSession } from "../../analysis/xfoil/persistent-wrapper";
import { createAirfoil } from "../../core/airfoil";
import type { AeroResult } from "../../core/types";

const FAKE = "src/__tests__/fixtures/xfoil/slow-banner-xfoil.sh";
const FAKE_EOF = "src/__tests__/fixtures/xfoil/eof-xfoil.sh";
const FAKE_TRAILING = "src/__tests__/fixtures/xfoil/trailing-stats-xfoil.sh";
const FAKE_SLOW_ALFA = "src/__tests__/fixtures/xfoil/slow-alfa-xfoil.sh";
const FAKE_VISC = "src/__tests__/fixtures/xfoil/visc-toggle-xfoil.sh";
const af = createAirfoil("NACA 0012");

describe("PersistentXfoilSession — response protocol with a chunked banner", () => {
	test("each command resolves with ITS OWN response (no banner-tail/stale leak)", async () => {
		const s = new PersistentXfoilSession({ xfoilPath: FAKE, timeout: 3000 });
		await s.start();
		try {
			// Two sequential analyses: both ALFA calls must see their own block
			// (CL = 0.1234), not the previous command's response (CL = 0.9999).
			const a1 = await s.analyzePoint(af, { alpha: 5, Re: 1e6 });
			expect(a1.converged).toBe(true);
			expect(a1.CL).toBeCloseTo(0.1234, 4);

			const a2 = await s.analyzePoint(af, { alpha: 6, Re: 1e6 });
			expect(a2.converged).toBe(true);
			expect(a2.CL).toBeCloseTo(0.1234, 4);
		} finally {
			await s.stop();
		}
	}, 30000);

	test("EOF (unterminated response + exit) resolves the pending command promptly", async () => {
		const s = new PersistentXfoilSession({ xfoilPath: FAKE_EOF, timeout: 1000 });
		const send = (s as unknown as { sendCommand(c: string): Promise<string> })
			.sendCommand
			.bind(s);
		await s.start();
		try {
			const t0 = Date.now();
			const out = await send("ITER 999");
			const elapsed = Date.now() - t0;
			// The old reader broke its loop on EOF without resolving the pending
			// command — it only completed at the 1000ms timeout. The EOF path
			// must deliver the partial output far sooner.
			expect(elapsed).toBeLessThan(500);
			expect(out).toContain("partial output");
		} finally {
			await s.stop();
		}
	}, 30000);

	test("LOAD-style response (prompt BEFORE trailing stats, no final prompt) completes on quiet with the full response", async () => {
		// Real /usr/bin/xfoil layout (single-point.txt:51-56 + live chunk
		// probe): the LOAD/NACA response starts with " XFOIL   c>   Max
		// thickness = …" and ends with the stats — NO final prompt. Prompt-at-
		// end completion stalled this command to the per-command timeout.
		const s = new PersistentXfoilSession({ xfoilPath: FAKE_TRAILING, timeout: 1000 });
		const send = (s as unknown as { sendCommand(c: string): Promise<string> })
			.sendCommand
			.bind(s);
		await s.start();
		try {
			const t0 = Date.now();
			const out = await send("LOAD /tmp/foil.dat");
			const elapsed = Date.now() - t0;
			// Quiet/settle completion must deliver the response far below the
			// 1000ms timeout…
			expect(elapsed).toBeLessThan(500);
			// …and the FULL trailing stats, not a prompt-truncated prefix.
			expect(out).toContain("Max thickness =     0.120032");
			expect(out).toContain("Buffer airfoil set using 245 points");
			expect(out).toContain("Blunt trailing edge.  Gap =  0.00252");
		} finally {
			await s.stop();
		}
	}, 30000);

	test("ALFA (the parsed solver command) waits through a >settle silence for the FINAL converged block", async () => {
		// A slow solver can legitimately sit silent longer than the settle
		// window between Newton iterations — quiet-time completion would
		// resolve on the early block (stale prefix). The parsed ALFA
		// response must resolve only on its terminal prompt.
		const s = new PersistentXfoilSession({ xfoilPath: FAKE_SLOW_ALFA, timeout: 3000 });
		const send = (s as unknown as { sendCommand(c: string): Promise<string> })
			.sendCommand
			.bind(s);
		await s.start();
		try {
			const out = await send("ALFA 5");
			// Both blocks must be accumulated — the response must NOT be the
			// early iteration block alone.
			expect(out).toContain("CL =  0.8446");
			expect(out).toContain("CL =  0.8094");
		} finally {
			await s.stop();
		}
	}, 30000);

	test("stop then start again works (restart) and still parses results", async () => {
		const s = new PersistentXfoilSession({ xfoilPath: FAKE, timeout: 3000 });
		await s.start();
		await s.stop();
		await s.start();
		try {
			const a = await s.analyzePoint(af, { alpha: 5, Re: 1e6 });
			expect(a.converged).toBe(true);
			expect(a.CL).toBeCloseTo(0.1234, 4);
		} finally {
			await s.stop();
		}
	}, 30000);
});

describe("PersistentXfoilSession — viscous-mode state machine (real VISC toggle model)", () => {
	test("same-Re repeated point analysis stays viscous (finite CD on both calls)", async () => {
		const s = new PersistentXfoilSession({ xfoilPath: FAKE_VISC, timeout: 3000 });
		await s.start();
		try {
			const a1 = await s.analyzePoint(af, { alpha: 5, Re: 1e6 });
			expect(a1.converged).toBe(true);
			expect(a1.CD).toBeCloseTo(0.00775, 5);
			const a2 = await s.analyzePoint(af, { alpha: 6, Re: 1e6 });
			expect(a2.converged).toBe(true);
			expect(a2.CD).toBeCloseTo(0.00775, 5);
		} finally {
			await s.stop();
		}
	}, 30000);

	test("changed-Re point analysis leaves viscous with bare VISC then re-enters with VISC <new Re>", async () => {
		const s = new PersistentXfoilSession({ xfoilPath: FAKE_VISC, timeout: 3000 });
		await s.start();
		try {
			const a1 = await s.analyzePoint(af, { alpha: 5, Re: 1e6 });
			expect(a1.converged).toBe(true);
			expect(a1.CD).toBeCloseTo(0.00775, 5);
			// XFOIL's VISC is a TOGGLE: issuing "VISC 500000" while already
			// viscous would leave viscous mode → inviscid ALFA prints no
			// result → CD NaN. The session must exit with bare "VISC" and
			// re-enter with "VISC 500000" so the second point stays viscous.
			const a2 = await s.analyzePoint(af, { alpha: 5, Re: 5e5 });
			expect(a2.converged).toBe(true);
			expect(a2.CD).toBeCloseTo(0.00775, 5);
		} finally {
			await s.stop();
		}
	}, 30000);

	test("repeated same-airfoil polar generation stays viscous (no zero-drag rows)", async () => {
		const s = new PersistentXfoilSession({ xfoilPath: FAKE_VISC, timeout: 5000 });
		await s.start();
		try {
			const p1 = await s.generatePolar(af, { start: 0, end: 4, step: 2 }, 1e6, {});
			expect(p1.length).toBeGreaterThan(0);
			for (const pt of p1) expect(pt.CD).toBeGreaterThan(0);
			// Second run must NOT re-issue "VISC 1e6" into viscous mode (that
			// toggles inviscid → CD = 0 rows) — it must stay viscous.
			const p2 = await s.generatePolar(af, { start: 0, end: 4, step: 2 }, 1e6, {});
			expect(p2.length).toBeGreaterThan(0);
			for (const pt of p2) expect(pt.CD).toBeGreaterThan(0);
		} finally {
			await s.stop();
		}
	}, 30000);
});

describe("PersistentXfoilSession.parseAlphaOutput — viscous result semantics", () => {
	const parse = (out: string, alpha = 5): AeroResult =>
		(new PersistentXfoilSession({ xfoilPath: "/bin/true" }) as unknown as {
			parseAlphaOutput(o: string, a: number): AeroResult;
		}).parseAlphaOutput(out, alpha);

	// Verbatim stdout of a real `xfoil` 6.99 single-point run (NACA 2412,
	// α=5°, Re=10⁶) — same golden fixture the batch parser pins against.
	const singlePoint = readFileSync(
		"src/__tests__/fixtures/xfoil/single-point.txt",
		"utf8",
	);

	test("parses the current Side 1/Side 2 transition lines (last pair, Side 1 → Top, Side 2 → Bot)", () => {
		const r = parse(singlePoint);
		expect(r.converged).toBe(true);
		expect(r.CL).toBeCloseTo(0.8094, 4);
		expect(r.CD).toBeCloseTo(0.00775, 5);
		// Last converged iteration:
		//   Side 1  free  transition at x/c =  0.3155   46
		//   Side 2 forced transition at x/c =  1.0000   73
		expect(Number.isFinite(r.Top_Xtr)).toBe(true);
		expect(Number.isFinite(r.Bot_Xtr)).toBe(true);
		expect(r.Top_Xtr).toBeCloseTo(0.3155, 4);
		expect(r.Bot_Xtr).toBeCloseTo(1.0, 4);
	});

	test("parses the exact pinned legacy 'Xtr = … (Top)  Xtr = … (Bot)' line", () => {
		// The pre-6.99 XFOIL transition line, verbatim:
		//   Xtr =  0.3155 (Top)    Xtr =  1.0000 (Bot)
		const out = [
			"       a =  5.000      CL =  0.8094",
			"      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278",
			" Xtr =  0.3155 (Top)    Xtr =  1.0000 (Bot)",
		].join("\n");
		const r = parse(out);
		expect(r.converged).toBe(true);
		expect(r.Top_Xtr).toBeCloseTo(0.3155, 4);
		expect(r.Bot_Xtr).toBeCloseTo(1.0, 4);
	});

	test("CL-only (incomplete viscous) output is NOT converged — batch semantics", () => {
		// The inviscid result line carries CL + CM but no CD: not a complete
		// viscous result, must not pass as converged (parsers.ts parity).
		const r = parse("alpha =  5.000    CL =  0.6543    CM = -0.0890");
		expect(r.converged).toBe(false);
		expect(r.CL).toBeCloseTo(0.6543, 4);
		expect(Number.isNaN(r.CD)).toBe(true);
	});

	test("explicit VISCAL failure is NOT converged despite a result block", () => {
		const out = [
			"       a =  9.000      CL =  3.1236",
			"      Cm = -0.0540     CD =  0.00775",
			" VISCAL:  Convergence failed",
		].join("\n");
		const r = parse(out);
		expect(r.converged).toBe(false);
	});

	test("garbage output yields NaN coefficients and converged:false", () => {
		const r = parse("%%%% totally unparseable %%%%");
		expect(r.converged).toBe(false);
		expect(Number.isNaN(r.CL)).toBe(true);
		expect(Number.isNaN(r.Top_Xtr)).toBe(true);
	});
});