import { describe, expect, test } from "bun:test";
import {
	type ChatArtifact,
	type ChatArtifactModelState,
	listArtifactStates,
	mergeArtifactStates,
} from "../../chat/artifacts";

const modelState = (
	png: string,
	at: number,
	extra: Partial<ChatArtifactModelState> = {},
): ChatArtifactModelState => ({
	kind: "model",
	png,
	stage: "after",
	at,
	...extra,
});

const diffArtifact = (at: number): ChatArtifact => ({
	kind: "diff",
	title: "1 file changed",
	lines: [{ text: "+new", fg: "#22dd77" }],
	at,
});

describe("listArtifactStates (workspace filmstrip)", () => {
	test("orders by capture time and ignores non-model artifacts", () => {
		const states = listArtifactStates([
			modelState("PNG-A", 3000),
			diffArtifact(2000),
			modelState("PNG-B", 1000),
		]);
		expect(states.map((s) => s.at)).toEqual([...states.map((s) => s.at)].sort((a, b) => a - b));
		expect(states.map((s) => s.at)).toEqual([1000, 3000]);
	});

	test("dedupes identical fingerprints keeping the earliest capture", () => {
		const states = listArtifactStates([modelState("PNG-X", 9000), modelState("PNG-X", 7000)]);
		expect(states).toHaveLength(1);
		expect(states[0]?.at).toBe(7000);
	});

	test("skips unrenderable states (no png payload)", () => {
		const states = listArtifactStates([
			modelState("", 1000),
			modelState("PNG-C", 2000),
		]);
		expect(states.map((s) => s.at)).toEqual([2000]);
	});

	test("keeps the restore payloads (vsp3/parametric) on the surviving state", () => {
		const states = listArtifactStates([
			modelState("PNG-D", 5000, { vsp3: "ZGVmbGF0ZQ==", parametric: { name: "W" }, label: "after build" }),
		]);
		expect(states[0]?.vsp3).toBe("ZGVmbGF0ZQ==");
		expect(states[0]?.parametric).toEqual({ name: "W" });
		expect(states[0]?.label).toBe("after build");
	});

	test("fingerprint tie prefers the state with a restore payload", () => {
		const bare = modelState("PNG-T", 4000);
		const withVsp3 = modelState("PNG-T", 4000, { vsp3: "c2Vzc2lvbg==" });
		const withParametric = modelState("PNG-T", 4000, { parametric: { name: "W" } });
		expect(listArtifactStates([withParametric, bare])[0]?.parametric).toEqual({ name: "W" });
		expect(listArtifactStates([bare, withVsp3])[0]?.vsp3).toBe("c2Vzc2lvbg==");
		expect(listArtifactStates([withVsp3, withParametric])[0]?.vsp3).toBe("c2Vzc2lvbg==");
		expect(listArtifactStates([bare, bare])[0]?.vsp3).toBeUndefined();
	});
});

describe("mergeArtifactStates (all-time filmstrip index)", () => {
	test("merges existing and incoming states ordered by capture time", () => {
		const merged = mergeArtifactStates(
			[modelState("PNG-A", 1000)],
			[modelState("PNG-B", 3000), modelState("PNG-C", 2000)],
		);
		expect(merged.map((s) => s.at)).toEqual([1000, 2000, 3000]);
	});

	test("dedupes identical fingerprints across batches, earliest wins", () => {
		const merged = mergeArtifactStates(
			[modelState("PNG-X", 7000)],
			[modelState("PNG-X", 9000), modelState("PNG-Y", 5000)],
		);
		expect(merged.map((s) => s.at)).toEqual([5000, 7000]);
	});

	test("equal-at tie keeps the richer restore payload", () => {
		const merged = mergeArtifactStates(
			[modelState("PNG-Z", 4000, { vsp3: "ZGVmbGF0ZQ==" })],
			[modelState("PNG-Z", 4000, { parametric: { name: "W" } })],
		);
		expect(merged).toHaveLength(1);
		expect(merged[0]?.vsp3).toBe("ZGVmbGF0ZQ==");
		expect(merged[0]?.parametric).toBeUndefined();
	});

	test("skips non-model and unrenderable artifacts", () => {
		const merged = mergeArtifactStates([], [
			modelState("", 1000),
			diffArtifact(500),
			modelState("PNG-C", 2000),
		]);
		expect(merged.map((s) => s.at)).toEqual([2000]);
	});

	test("a fresh batch equals listArtifactStates", () => {
		const batch: ChatArtifact[] = [
			modelState("PNG-A", 1000),
			diffArtifact(500),
			modelState("PNG-A", 2000),
			modelState("PNG-B", 1500),
		];
		expect(mergeArtifactStates([], batch)).toEqual(listArtifactStates(batch));
	});

	test("keeps existing states that are richer than a later bare duplicate", () => {
		const merged = mergeArtifactStates(
			[modelState("PNG-R", 3000, { vsp3: "c2Vzc2lvbg==" })],
			[modelState("PNG-R", 3000)],
		);
		expect(merged[0]?.vsp3).toBe("c2Vzc2lvbg==");
	});
});
