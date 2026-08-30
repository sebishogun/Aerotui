import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { colorizeDiff, getGitDiff } from "../../core/git-diff";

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

describe("getGitDiff — untracked files show their content", () => {
	let dir = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "aerotui-gitdiff-"));
		const run = (args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
		run(["init"]);
		run(["config", "user.email", "t@t.t"]);
		run(["config", "user.name", "t"]);
		// one committed+modified file (tracked) and one brand-new file (untracked)
		writeFileSync(join(dir, "tracked.txt"), "line one\nline two\n");
		run(["add", "tracked.txt"]);
		run(["commit", "-m", "init"]);
		writeFileSync(join(dir, "tracked.txt"), "line one\nline two CHANGED\n");
		writeFileSync(join(dir, "brand-new.txt"), "hello from a new file\nsecond line\n");
	});
	afterAll(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
	});

	test("includes the new untracked file's content as added lines (not just its name)", async () => {
		const diff = await getGitDiff(dir);
		expect(diff).toContain("brand-new.txt");
		// the actual content must be present as additions, not merely the filename
		expect(diff).toContain("+hello from a new file");
		expect(diff).toContain("new file");
	});

	test("still shows tracked-file modifications as a unified hunk", async () => {
		const diff = await getGitDiff(dir);
		expect(diff).toContain("@@");
		expect(diff).toContain("+line two CHANGED");
		expect(diff).toContain("-line two");
	});

	test("an empty (non-repo) directory yields an empty diff, never a throw", async () => {
		const bare = mkdtempSync(join(tmpdir(), "aerotui-gitdiff-norepo-"));
		try {
			expect(await getGitDiff(bare)).toBe("");
		} finally {
			rmSync(bare, { recursive: true, force: true });
		}
	});
});
