import { describe, expect, test } from "bun:test";
import {
	type ArtifactModelPair,
	artifactPairLabels,
	chatTimeLabel,
	diffBlockHeader,
	groupModelArtifacts,
} from "../../chat/artifact-render";
import type { ChatArtifact, ChatArtifactModelState } from "../../chat/artifacts";
import type { DiffLine } from "../../core/git-diff";
import { scaleRGBA } from "../../visualization/image-scale";

function modelState(over: Partial<ChatArtifactModelState>): ChatArtifactModelState {
	return {
		kind: "model",
		png: "iVBORw0KGgo=",
		stage: "after",
		at: 1750000001000,
		...over,
	};
}

const pair: ArtifactModelPair = {
	before: modelState({ stage: "before", at: 1750000000000, label: "NACA 0012" }),
	after: modelState({ stage: "after", at: 1750000001000, label: "NACA 0012" }),
	label: "NACA 0012",
};

describe("artifactPairLabels", () => {
	test("returns the before/after side labels", () => {
		expect(artifactPairLabels(pair)).toEqual(["◀ before", "after ▶"]);
	});

	test("returns the same labels for an unlabelled pair", () => {
		const bare: ArtifactModelPair = {
			before: modelState({ stage: "before" }),
			after: modelState({ stage: "after" }),
		};
		expect(artifactPairLabels(bare)).toEqual(["◀ before", "after ▶"]);
	});
});

describe("diffBlockHeader", () => {
	const diffLine = (text: string): DiffLine => ({ text, fg: "#bbbbbb" });

	test("keeps an artifact title that already reads 'N files changed'", () => {
		expect(diffBlockHeader("2 files changed", [])).toBe("2 files changed");
		expect(diffBlockHeader("1 file changed", [diffLine("+new")])).toBe("1 file changed");
	});

	test("derives the count from diff --git headers when the title is not a count", () => {
		const lines = [
			diffLine("diff --git a/a.dat b/a.dat"),
			diffLine("+new line"),
			diffLine("diff --git a/b.dat b/b.dat"),
			diffLine("-gone"),
		];
		expect(diffBlockHeader("workspace changed", lines)).toBe("2 files changed");
	});

	test("falls back to the title when nothing can be counted", () => {
		expect(diffBlockHeader("3 files changed", [diffLine("src/a.ts")])).toBe("3 files changed");
	});
});

describe("groupModelArtifacts", () => {
	const diffArtifact: ChatArtifact = {
		kind: "diff",
		title: "1 file changed",
		lines: [{ text: "+new", fg: "#22dd77" }],
		at: 1750000000500,
	};

	test("pairs a before+after with the same label (capture order)", () => {
		const before = modelState({ stage: "before", label: "NACA 0012" });
		const after = modelState({ stage: "after", label: "NACA 0012" });
		const groups = groupModelArtifacts([before, after]);
		expect(groups).toHaveLength(1);
		expect(groups[0]?.kind).toBe("pair");
		if (groups[0]?.kind === "pair") {
			expect(groups[0].pair.before).toBe(before);
			expect(groups[0].pair.after).toBe(after);
			expect(groups[0].pair.label).toBe("NACA 0012");
		}
	});

	test("pairs unlabelled before+after (the capture default) and ignores diffs", () => {
		const before = modelState({ stage: "before" });
		const after = modelState({ stage: "after" });
		const groups = groupModelArtifacts([diffArtifact, before, after]);
		expect(groups).toHaveLength(1);
		expect(groups[0]?.kind).toBe("pair");
	});

	test("a lone after (first render) renders as a single", () => {
		const after = modelState({ stage: "after" });
		const groups = groupModelArtifacts([after]);
		expect(groups).toHaveLength(1);
		expect(groups[0]).toEqual({ kind: "single", state: after });
	});

	test("a before without a following after renders as a single", () => {
		const before = modelState({ stage: "before" });
		const groups = groupModelArtifacts([before]);
		expect(groups).toHaveLength(1);
		expect(groups[0]?.kind).toBe("single");
	});

	test("labels that differ are not paired", () => {
		const before = modelState({ stage: "before", label: "wing A" });
		const after = modelState({ stage: "after", label: "wing B" });
		const groups = groupModelArtifacts([before, after]);
		expect(groups).toHaveLength(2);
		expect(groups[0]?.kind).toBe("single");
		expect(groups[1]?.kind).toBe("single");
	});

	test("empty artifact list yields no images", () => {
		expect(groupModelArtifacts([])).toHaveLength(0);
	});
});

describe("chatTimeLabel", () => {
	test("formats a local HH:MM label", () => {
		expect(chatTimeLabel(new Date(2026, 7, 7, 14, 5).getTime())).toBe("14:05");
		expect(chatTimeLabel(new Date(2026, 0, 1, 9, 59).getTime())).toBe("09:59");
	});
});

describe("scaleRGBA", () => {
	const red = new Uint8ClampedArray([255, 0, 0, 255]);
	const img = new Uint8ClampedArray(2 * 2 * 4);
	img.set(red, 0); // [0,0]
	img.set(red, 4); // [1,0]
	img.set(red, 8); // [0,1]
	img.set(red, 12); // [1,1]

	test("produces a buffer of the requested size", () => {
		const out = scaleRGBA(img, 2, 2, 4, 2);
		expect(out).toHaveLength(4 * 2 * 4);
	});

	test("returns the source unchanged when the size already matches", () => {
		expect(scaleRGBA(img, 2, 2, 2, 2)).toBe(img);
	});

	test("scales a solid image to an exact solid colour", () => {
		const out = scaleRGBA(img, 2, 2, 4, 4);
		for (let i = 0; i < out.length; i += 4) {
			expect(out[i]).toBe(255);
			expect(out[i + 1]).toBe(0);
			expect(out[i + 2]).toBe(0);
			expect(out[i + 3]).toBe(255);
		}
	});

	test("downscales a 2-col gradient", () => {
		const grad = new Uint8ClampedArray(2 * 1 * 4);
		grad.set([0, 0, 0, 255], 0);
		grad.set([254, 0, 0, 255], 4); // 254 keeps the midpoint exact (127, not 127.5)
		const out = scaleRGBA(grad, 2, 1, 1, 1);
		// centre sample lands halfway between black and red
		expect(out[0]).toBe(127);
		expect(out[1]).toBe(0);
		expect(out[2]).toBe(0);
		expect(out[3]).toBe(255);
	});

	test("upscales without negative weights or out-of-range sampling", () => {
		// 1x2 black/white vertical gradient upscaled 4x — every row must be in-range
		// (a pre-clamp version produced negative bilinear weights on upscale)
		const grad = new Uint8ClampedArray(1 * 2 * 4);
		grad.set([0, 0, 0, 255], 0); // top: black
		grad.set([255, 255, 255, 255], 4); // bottom: white
		const out = scaleRGBA(grad, 1, 2, 1, 4);
		expect(out[0]).toBe(0); // row 0 = top edge
		for (let i = 1; i < 4; i++) {
			const v = out[i * 4];
			expect(v).toBeGreaterThanOrEqual(0);
			expect(v).toBeLessThanOrEqual(255);
		}
		expect(out[12]).toBe(255); // row 3 = bottom edge
	});
});
