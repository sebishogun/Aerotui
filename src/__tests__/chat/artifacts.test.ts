import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureArtifacts, compressText, decompressText, renderModelPreview, snapshotWorkspace } from "../../chat/artifacts";
import type { Triangle } from "../../visualization/stl-wireframe";

describe("model preview render", () => {
	test("renderModelPreview produces a small PNG (base64)", async () => {
		// a tiny single triangle
		const tris: Triangle[] = [
			[
				[0, 0, 0],
				[1, 0, 0],
				[0, 1, 0],
			],
		];
		const png = await renderModelPreview(tris);
		expect(typeof png).toBe("string");
		const bytes = Buffer.from(png, "base64");
		expect(bytes.subarray(1, 4).toString()).toBe("PNG");
		expect(bytes.length).toBeGreaterThan(100);
	});
});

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
		// compare fields individually — capturedAt is wall-clock and differs per call
		expect(a.gitChanged).toBe(b.gitChanged);
		expect(a.changedFiles).toEqual(b.changedFiles);
		expect(a.vspFingerprint).toBe(b.vspFingerprint);
		expect(typeof a.capturedAt).toBe("number");
		expect(typeof b.capturedAt).toBe("number");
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

describe("artifact capture around a turn", () => {
	let dir = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "aerotui-artsnap-"));
	});
	afterAll(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
	});

	const tri = (): Triangle => [
		[0, 0, 0],
		[1, 0, 0],
		[0, 1, 0],
	];

	test("captureArtifacts marks the model state as before/after", async () => {
		const before = snapshotWorkspace(dir);
		const result = await captureArtifacts(before, {
			changedFiles: ["a.txt"],
			diffLines: [{ text: "+new line", fg: "#22dd77" }],
			modelTrisAfter: [tri()],
			vspChanged: true,
		});
		expect(result.diff).not.toBeNull();
		expect(result.diff?.title).toContain("1 file");
		expect(result.modelAfter).not.toBeNull();
		expect(result.modelAfter?.stage).toBe("after");
		expect(result.modelBefore).toBeNull(); // no model before the turn
	});

	test("before/after model pair when a model existed before the turn", async () => {
		const before = snapshotWorkspace(dir);
		const trisBefore = [tri()];
		const trisAfter: Triangle[] = [
			tri(),
			[
				[0, 0, 0],
				[0, 1, 0],
				[0, 0, 1],
			],
		];
		const result = await captureArtifacts(before, {
			changedFiles: [],
			diffLines: [],
			modelTrisAfter: trisAfter,
			vspChanged: true,
		}, trisBefore);
		expect(result.diff).toBeNull();
		expect(result.modelBefore).not.toBeNull();
		expect(result.modelBefore?.stage).toBe("before");
		expect(result.modelAfter).not.toBeNull();
		expect(result.modelAfter?.stage).toBe("after");
		expect(result.modelAfter?.png).not.toBe(result.modelBefore?.png); // renders differ
	});
});
