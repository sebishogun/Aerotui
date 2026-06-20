import { describe, expect, test } from "bun:test";
import { colorizeDiff } from "../../core/git-diff";

describe("colorizeDiff", () => {
	const diff = [
		"diff --git a/x.ts b/x.ts",
		"index 1111111..2222222 100644",
		"--- a/x.ts",
		"+++ b/x.ts",
		"@@ -1,3 +1,3 @@",
		" unchanged",
		"-removed",
		"+added",
	].join("\n");

	const out = colorizeDiff(diff);
	const colorOf = (text: string) => out.find((l) => l.text === text)?.fg;

	test("preserves every line in order", () => {
		expect(out.map((l) => l.text)).toEqual(diff.split("\n"));
	});

	test("colours headers/hunks/adds/dels distinctly — and never confuses ---/+++ with del/add", () => {
		expect(colorOf("diff --git a/x.ts b/x.ts")).toBe("#f5d76e"); // file header
		expect(colorOf("index 1111111..2222222 100644")).toBe("#888888"); // meta
		expect(colorOf("--- a/x.ts")).toBe("#f5d76e"); // file header, NOT deletion
		expect(colorOf("+++ b/x.ts")).toBe("#f5d76e"); // file header, NOT addition
		expect(colorOf("@@ -1,3 +1,3 @@")).toBe("#00d0ff"); // hunk
		expect(colorOf(" unchanged")).toBe("#bbbbbb"); // context
		expect(colorOf("-removed")).toBe("#ff6b6b"); // deletion
		expect(colorOf("+added")).toBe("#22dd77"); // addition
	});

	test("drops the trailing empty line from a final newline", () => {
		expect(colorizeDiff("+a\n")).toHaveLength(1);
		expect(colorizeDiff("")).toHaveLength(0);
	});
});
