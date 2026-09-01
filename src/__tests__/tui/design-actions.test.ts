import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import {
	DEFAULT_ANALYSIS_SETTINGS,
	type AeroResult,
	type AnalysisConfig,
	type Polar,
} from "../../core/types";
import {
	analyzeDesignPair,
	type DesignAnalysisRunner,
	saveDesignVersion,
} from "../../tui/design-actions";
import { restoreSnapshot } from "../../tui/design-snapshots";
import {
	designLineageHead,
	selectAirfoil,
	setDesignLineageHead,
	state,
} from "../../tui/stores/appStore";

const snapshotDir = mkdtempSync(join(tmpdir(), "aerotui-design-actions-"));
const previousSnapshotDir = process.env.AEROTUI_SNAPSHOT_DIR;
process.env.AEROTUI_SNAPSHOT_DIR = snapshotDir;

afterAll(() => {
	if (previousSnapshotDir === undefined) delete process.env.AEROTUI_SNAPSHOT_DIR;
	else process.env.AEROTUI_SNAPSHOT_DIR = previousSnapshotDir;
	rmSync(snapshotDir, { recursive: true, force: true });
});

beforeEach(() => {
	setDesignLineageHead("NACA 2412", null);
	setDesignLineageHead("NACA 0012", null);
});

describe("design lineage", () => {
	test("tracks independent heads for different airfoils", () => {
		setDesignLineageHead(" NACA 2412 ", "snap-a");
		setDesignLineageHead("naca 0012", "snap-b");

		expect(designLineageHead("naca 2412")).toBe("snap-a");
		expect(designLineageHead("NACA 0012")).toBe("snap-b");
	});

	test("saving a modified design persists its exact geometry and advances its head", async () => {
		const baseline = generateNACA4("2412");
		const modified = {
			...baseline,
			coordinates: {
				x: [...baseline.coordinates!.x],
				y: baseline.coordinates!.y.map((value) => value * 1.1),
			},
		};
		const outcome = await saveDesignVersion(modified, { note: "thicker" });
		if (!outcome.ok) throw new Error(`save failed: ${outcome.reason}`);
		const snapshot = outcome.snapshot;
		const restored = await restoreSnapshot(snapshot.id);

		expect(restored?.coordinates?.y[20]).toBeCloseTo(modified.coordinates.y[20], 5);
		expect(designLineageHead(modified.name)).toBe(snapshot.id);
	});
});

describe("design comparison analysis", () => {
	const point: AeroResult = {
		alpha: 5,
		CL: 0.5,
		CD: 0.01,
		CM: -0.05,
		Top_Xtr: 1,
		Bot_Xtr: 1,
		source: "analytical",
	};

	test("uses the configured service for both polars without changing selection", async () => {
		const airfoilA = generateNACA4("2412");
		const airfoilB = generateNACA4("0012");
		selectAirfoil(airfoilA);
		const calls: Array<{ airfoil: string; config: AnalysisConfig }> = [];
		const runner: DesignAnalysisRunner = {
			analyze: async () => point,
			generatePolar: async (airfoil, _range, Re, Mach, config): Promise<Polar> => {
				calls.push({ airfoil: airfoil.id, config });
				return {
					airfoil,
					Re,
					Mach,
					Ncrit: config.Ncrit ?? 9,
					points: [point],
					source: "analytical",
					timestamp: new Date(),
				};
			},
		};
		const settings = {
			...DEFAULT_ANALYSIS_SETTINGS,
			engine: "analytical" as const,
			Mach: 0.2,
			Ncrit: 7,
		};

		await analyzeDesignPair(runner, airfoilA, airfoilB, "polar", settings);

		expect(calls.map((call) => call.airfoil)).toEqual([airfoilA.id, airfoilB.id]);
		expect(calls.every((call) => call.config.engine === "analytical")).toBe(true);
		expect(calls.every((call) => call.config.Mach === 0.2 && call.config.Ncrit === 7)).toBe(true);
		expect(state.selectedAirfoil?.id).toBe(airfoilA.id);
	});
});
