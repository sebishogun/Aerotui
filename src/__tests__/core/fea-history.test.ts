/** FEA run history — pure parse + isolated-fs save/list/delete + thumbnail eviction. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	FEA_HISTORY_MAX,
	type FeaRun,
	deleteFeaRun,
	feaThumbPath,
	feaThumbsDir,
	listFeaRuns,
	parseFeaRuns,
	saveFeaRun,
} from "../../core/fea-history";

const run = (over: Partial<FeaRun> = {}): FeaRun => ({
	id: "r1",
	savedAt: 1000,
	kind: "solve",
	parts: [{ type: "rib", isSkin: false, relLocation: 0.5 }],
	material: "Aluminum 6061-T6",
	nodes: 1000,
	maxVonMisesMPa: 50,
	safetyFactor: 5.5,
	pass: true,
	...over,
});

describe("parseFeaRuns", () => {
	test("keeps valid runs, drops malformed ones, normalises fields", () => {
		const list = parseFeaRuns(
			JSON.stringify([
				run(),
				{ id: "no-parts", savedAt: 1 }, // missing parts → dropped
				{ savedAt: 2, parts: [] }, // missing id → dropped
				{ id: "kind-fix", savedAt: 3, parts: [{ type: "spar" }], kind: "bogus" },
			]),
		);
		expect(list.map((r) => r.id)).toEqual(["r1", "kind-fix"]);
		// unknown kind coerced to "mesh"; part.isSkin/relLocation defaulted
		const k = list.find((r) => r.id === "kind-fix")!;
		expect(k.kind).toBe("mesh");
		expect(k.parts[0]).toEqual({ type: "spar", isSkin: false, relLocation: null });
	});
	test("corrupt JSON → empty", () => {
		expect(parseFeaRuns("{not json")).toEqual([]);
	});
});

describe("save/list/delete (isolated AEROTUI_HOME)", () => {
	let home: string;
	let counter = 0;
	let priorHome: string | undefined;
	beforeEach(() => {
		priorHome = process.env.AEROTUI_HOME;
		home = join(tmpdir(), `aerotui-feahist-${process.pid}-${counter++}`);
		mkdirSync(home, { recursive: true });
		process.env.AEROTUI_HOME = home;
	});
	afterEach(() => {
		rmSync(home, { recursive: true, force: true });
		if (priorHome === undefined) delete process.env.AEROTUI_HOME;
		else process.env.AEROTUI_HOME = priorHome;
	});

	test("round-trips runs newest-first", () => {
		saveFeaRun(run({ id: "a", savedAt: 1000 }));
		saveFeaRun(run({ id: "b", savedAt: 2000 }));
		expect(listFeaRuns().map((r) => r.id)).toEqual(["b", "a"]);
	});

	test("saving the same id overwrites (no dupes)", () => {
		saveFeaRun(run({ id: "a", savedAt: 1000, nodes: 10 }));
		saveFeaRun(run({ id: "a", savedAt: 3000, nodes: 20 }));
		const list = listFeaRuns();
		expect(list.length).toBe(1);
		expect(list[0].nodes).toBe(20);
	});

	test("caps at FEA_HISTORY_MAX and evicts oldest thumbnails", () => {
		mkdirSync(feaThumbsDir(), { recursive: true });
		// oldest run with a thumbnail on disk
		const oldest = run({ id: "old", savedAt: 1, thumb: "old.png" });
		const oldThumb = feaThumbPath(oldest)!;
		saveFeaRun(oldest);
		writeFileSync(oldThumb, "PNGDATA");
		expect(existsSync(oldThumb)).toBe(true);
		// push FEA_HISTORY_MAX newer runs → "old" is evicted
		for (let i = 0; i < FEA_HISTORY_MAX; i++) {
			saveFeaRun(run({ id: `n${i}`, savedAt: 100 + i }));
		}
		const list = listFeaRuns();
		expect(list.length).toBe(FEA_HISTORY_MAX);
		expect(list.some((r) => r.id === "old")).toBe(false);
		expect(existsSync(oldThumb)).toBe(false); // evicted thumbnail cleaned up
	});

	test("delete removes the record and its thumbnail", () => {
		mkdirSync(feaThumbsDir(), { recursive: true });
		const r = run({ id: "x", thumb: "x.png" });
		saveFeaRun(r);
		const t = feaThumbPath(r)!;
		writeFileSync(t, "PNGDATA");
		deleteFeaRun("x");
		expect(listFeaRuns().some((r) => r.id === "x")).toBe(false);
		expect(existsSync(t)).toBe(false);
	});
});
