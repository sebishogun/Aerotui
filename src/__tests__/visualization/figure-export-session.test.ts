/**
 * Figure-export session tests — the serialization + stale-completion guard
 * behind the Figure Studio's `e` export. The session owns: at most one export
 * in flight (a second start is refused), every failure caught and surfaced as
 * a concise status (never an unhandled rejection), and a completion that only
 * publishes when its run is still current — closing the session (overlay
 * closed) makes an in-flight run stale so a late completion can never
 * overwrite the status of a newer retry.
 *
 * Deterministic by construction: the io seam is a fake that resolves or
 * rejects on demand; no disk, no renderer.
 */
import { describe, expect, test } from "bun:test";
import type { Polar } from "../../core/types";
import type { FigureSettings } from "../../visualization/figure-settings";
import {
	createFigureExportSession,
	type FigureExportSession,
	type PolarFigureExportIO,
} from "../../visualization/figure-export";

const polar = {
	airfoil: { name: "NACA 2412" } as Polar["airfoil"],
	Re: 1e6,
	Mach: 0,
	Ncrit: 9,
	source: "neuralfoil",
	points: [],
	timestamp: new Date(0),
} as Polar;

const settings: FigureSettings = {
	dpi: 200,
	width: 11,
	height: 8,
	color: "#1f77b4",
	markers: true,
	grid: true,
	suptitle: "{name} — Re {re} ({source})",
	panels: {},
};

const OK_RESULT = { pngCount: 4, scriptPath: "/tmp/x_figures.py" };

/** A promise we resolve/reject by hand, plus a macrotask flush. */
function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

const okIo: PolarFigureExportIO = { exportAll: async () => OK_RESULT };

describe("figureExportSession", () => {
	test("success publishes the success status and clears active", async () => {
		const session = createFigureExportSession();
		const statuses: string[] = [];
		expect(session.start(polar, settings, okIo, (m) => statuses.push(m))).toBe(true);
		expect(session.active).toBe(true);
		await tick();
		expect(statuses).toEqual(["Exported styled figures: 4 png + /tmp/x_figures.py"]);
		expect(session.active).toBe(false);
	});

	test("passes the polar and settings to the io", async () => {
		const session = createFigureExportSession();
		let seenPolar: Polar | undefined;
		let seenSettings: FigureSettings | undefined;
		const io: PolarFigureExportIO = {
			exportAll: async (p, s) => {
				seenPolar = p;
				seenSettings = s;
				return OK_RESULT;
			},
		};
		session.start(polar, settings, io, () => {});
		await tick();
		expect(seenPolar).toBe(polar);
		expect(seenSettings).toBe(settings);
	});

	test("close is a no-op when no export is active", async () => {
		const session = createFigureExportSession();
		session.close();
		expect(session.active).toBe(false);
		expect(session.start(polar, settings, okIo, () => {})).toBe(true);
	});

	test("rejection publishes a concise failure status and stays usable for retry", async () => {
		const session = createFigureExportSession();
		const statuses: string[] = [];
		let calls = 0;
		const io: PolarFigureExportIO = {
			exportAll: async () => {
				calls++;
				if (calls === 1) throw new Error("disk full");
				return OK_RESULT;
			},
		};
		expect(session.start(polar, settings, io, (m) => statuses.push(m))).toBe(true);
		await tick();
		expect(statuses).toEqual(["Export failed: disk full"]);
		expect(session.active).toBe(false);
		expect(session.start(polar, settings, io, (m) => statuses.push(m))).toBe(true);
		await tick();
		expect(statuses).toEqual([
			"Export failed: disk full",
			"Exported styled figures: 4 png + /tmp/x_figures.py",
		]);
		expect(calls).toBe(2);
	});

	test("a rejection never surfaces as an unhandled rejection", async () => {
		const session = createFigureExportSession();
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown): void => {
			unhandled.push(reason);
		};
		process.on("unhandledRejection", onUnhandled);
		try {
			const io: PolarFigureExportIO = {
				exportAll: async () => {
					throw new Error("boom");
				},
			};
			session.start(polar, settings, io, () => {});
			await tick();
			expect(unhandled).toHaveLength(0);
		} finally {
			process.off("unhandledRejection", onUnhandled);
		}
	});

	test("a second start while active is refused (no duplicate export)", async () => {
		const session = createFigureExportSession();
		const d = deferred<{ pngCount: number; scriptPath: string }>();
		const statuses: string[] = [];
		let calls = 0;
		const io: PolarFigureExportIO = {
			exportAll: () => {
				calls++;
				return d.promise;
			},
		};
		expect(session.start(polar, settings, io, (m) => statuses.push(m))).toBe(true);
		expect(session.start(polar, settings, io, (m) => statuses.push(m))).toBe(false);
		d.resolve(OK_RESULT);
		await tick();
		expect(calls).toBe(1);
		expect(statuses).toEqual(["Exported styled figures: 4 png + /tmp/x_figures.py"]);
		expect(session.active).toBe(false);
	});

	test("completion after close publishes nothing; a later start works", async () => {
		const session = createFigureExportSession();
		const d = deferred<{ pngCount: number; scriptPath: string }>();
		const statuses: string[] = [];
		expect(session.start(polar, settings, { exportAll: () => d.promise }, (m) => statuses.push(m))).toBe(
			true,
		);
		session.close();
		d.resolve(OK_RESULT);
		await tick();
		expect(statuses).toEqual([]);
		expect(session.active).toBe(false);
		expect(session.start(polar, settings, okIo, (m) => statuses.push(m))).toBe(true);
		await tick();
		expect(statuses).toEqual(["Exported styled figures: 4 png + /tmp/x_figures.py"]);
	});

	test("a stale completion cannot overwrite a newer run's status", async () => {
		const session = createFigureExportSession();
		const dOld = deferred<{ pngCount: number; scriptPath: string }>();
		const dNew = deferred<{ pngCount: number; scriptPath: string }>();
		const statuses: string[] = [];
		expect(session.start(polar, settings, { exportAll: () => dOld.promise }, (m) => statuses.push(m))).toBe(
			true,
		);
		session.close();
		expect(session.start(polar, settings, { exportAll: () => dNew.promise }, (m) => statuses.push(m))).toBe(
			true,
		);
		dNew.resolve({ pngCount: 4, scriptPath: "/tmp/new_figures.py" });
		await tick();
		expect(statuses).toEqual(["Exported styled figures: 4 png + /tmp/new_figures.py"]);
		dOld.resolve({ pngCount: 4, scriptPath: "/tmp/old_figures.py" });
		await tick();
		expect(statuses).toEqual(["Exported styled figures: 4 png + /tmp/new_figures.py"]);
		expect(session.active).toBe(false);
	});
});