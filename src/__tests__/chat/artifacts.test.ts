import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compressText, decompressText, snapshotWorkspace } from "../../chat/artifacts";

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

const git = (dir: string, args: string[]) =>
	spawnSync("git", args, { cwd: dir, encoding: "utf8" });

describe("workspace snapshot", () => {
	let dir = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "aerotui-gitsnap-"));
		expect(git(dir, ["init", "-q"]).status).toBe(0);
		expect(git(dir, ["config", "user.email", "t@t.t"]).status).toBe(0);
		expect(git(dir, ["config", "user.name", "t"]).status).toBe(0);
		writeFileSync(join(dir, "airfoil.dat"), "NACA 2412\n");
		expect(git(dir, ["add", "-A"]).status).toBe(0);
		expect(git(dir, ["commit", "-qm", "init"]).status).toBe(0);
	});
	afterAll(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
	});
	test("workspace snapshot fingerprint is stable for identical state", async () => {
		const a = await snapshotWorkspace(dir);
		const b = await snapshotWorkspace(dir);
		expect(a.gitChanged).toBe(false);
		expect(JSON.stringify(a)).toBe(JSON.stringify(b));
	});
});

describe("workspace snapshot parsing", () => {
	let dir = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "aerotui-gitsnap-"));
		expect(git(dir, ["init", "-q"]).status).toBe(0);
		expect(git(dir, ["config", "user.email", "t@t.t"]).status).toBe(0);
		expect(git(dir, ["config", "user.name", "t"]).status).toBe(0);
		writeFileSync(join(dir, "airfoil.dat"), "NACA 2412\n");
		expect(git(dir, ["add", "-A"]).status).toBe(0);
		expect(git(dir, ["commit", "-qm", "init"]).status).toBe(0);
		expect(git(dir, ["mv", "airfoil.dat", "renamed.dat"]).status).toBe(0);
		writeFileSync(join(dir, "file with space.txt"), "untracked\n");
	});
	afterAll(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
	});
	test("changedFiles parses real paths (incl. renames and spaces)", () => {
		const s = snapshotWorkspace(dir);
		expect(s.gitChanged).toBe(true);
		expect(s.changedFiles).toContain("renamed.dat");
		expect(s.changedFiles).toContain("file with space.txt");
		expect(s.changedFiles.every((p) => !p.includes('"') && !p.includes(" -> "))).toBe(true);
	});
});
