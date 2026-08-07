import { describe, expect, test } from "bun:test";
import { compressText, decompressText, type ChatArtifact } from "../../chat/artifacts";

describe("artifact text compression", () => {
	test("round-trips", () => {
		const text = "alpha beta ".repeat(200);
		const c = compressText(text);
		expect(c.length).toBeLessThan(text.length); // actually compresses
		expect(decompressText(c)).toBe(text);
	});
	test("handles empty", () => {
		expect(decompressText(compressText(""))).toBe("");
	});
});
