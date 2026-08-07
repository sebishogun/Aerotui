import { describe, expect, test } from "bun:test";
import {
	type ChatArtifact,
	type ChatArtifactModelState,
	listArtifactStates,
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
