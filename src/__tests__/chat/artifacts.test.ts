import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
		const a = await snapshotWorkspace(dir, join(dir, "no-session.vsp3"));
		const b = await snapshotWorkspace(dir, join(dir, "no-session.vsp3"));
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
	test("changedFiles parses real paths (incl. renames and spaces)", async () => {
		const s = await snapshotWorkspace(dir, join(dir, "no-session.vsp3"));
		expect(s.gitChanged).toBe(true);
		expect(s.changedFiles).toContain("renamed.dat");
		expect(s.changedFiles).toContain("file with space.txt");
		expect(s.changedFiles.every((p) => !p.includes('"') && !p.includes(" -> "))).toBe(true);
	});
});

describe("artifact capture around a turn", () => {
	let dir = "";
	const SESSION = '<?xml version="1.0"?><Vsp_Geometry><Name>test</Name></Vsp_Geometry>';
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "aerotui-artsnap-"));
		writeFileSync(join(dir, "session.vsp3"), SESSION);
	});
	afterAll(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
	});

	const sessionPath = () => join(dir, "session.vsp3");

	const tri = (): Triangle => [
		[0, 0, 0],
		[1, 0, 0],
		[0, 1, 0],
	];

	test("captureArtifacts marks the model state as before/after", async () => {
		const before = await snapshotWorkspace(dir, sessionPath());
		const result = await captureArtifacts(before, {
			changedFiles: ["a.txt"],
			diffLines: [{ text: "+new line", fg: "#22dd77" }],
			modelTrisAfter: [tri()],
			vspChanged: true,
		}, [], sessionPath());
		expect(result.diff).not.toBeNull();
		expect(result.diff?.title).toContain("1 file");
		expect(result.modelAfter).not.toBeNull();
		expect(result.modelAfter?.stage).toBe("after");
		expect(result.modelBefore).toBeNull(); // no model before the turn
	});

	test("before/after model pair when a model existed before the turn", async () => {
		const before = await snapshotWorkspace(dir, sessionPath());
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
		}, trisBefore, sessionPath());
		expect(result.diff).toBeNull();
		expect(result.modelBefore).not.toBeNull();
		expect(result.modelBefore?.stage).toBe("before");
		expect(result.modelAfter).not.toBeNull();
		expect(result.modelAfter?.stage).toBe("after");
		expect(result.modelAfter?.png).not.toBe(result.modelBefore?.png); // renders differ
		// session .vsp3 copies ride the model artifacts (restore path)
		expect(before.vsp3).toBeTruthy();
		expect(result.modelBefore?.vsp3).toBe(before.vsp3);
		expect(result.modelAfter?.vsp3).toBeTruthy();
		expect(decompressText(result.modelAfter?.vsp3 ?? "")).toBe(SESSION);
		// ordering: before at snapshot time, after at or after that
		expect(result.modelBefore?.at).toBe(before.capturedAt);
		expect(result.modelAfter?.at ?? 0).toBeGreaterThanOrEqual(result.modelBefore?.at ?? 0);
	});

	test("snapshot vsp3 round-trips and is undefined without a session file", async () => {
		const s = await snapshotWorkspace(dir, sessionPath());
		expect(s.vsp3).toBeTruthy();
		expect(decompressText(s.vsp3 ?? "")).toBe(SESSION);
		const missing = await snapshotWorkspace(dir, join(dir, "nope.vsp3"));
		expect(missing.vsp3).toBeUndefined();
	});

	test("diff artifact falls back to file names when diffLines is empty", async () => {
		const before = await snapshotWorkspace(dir, sessionPath());
		const result = await captureArtifacts(before, {
			changedFiles: ["a.txt", "b.txt"],
			diffLines: [],
			modelTrisAfter: [],
			vspChanged: false,
		}, [], sessionPath());
		expect(result.diff).not.toBeNull();
		expect(result.diff?.title).toContain("2 files");
		expect(result.diff?.lines).toEqual([
			{ text: "a.txt", fg: "#bbbbbb" },
			{ text: "b.txt", fg: "#bbbbbb" },
		]);
		expect(result.modelAfter).toBeNull();
		expect(result.modelBefore).toBeNull();
	});
});

describe("workspace snapshot resilience", () => {
	let dir = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "aerotui-gitsnap-resilient-"));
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

	test("a non-git directory reports no changes and never throws", async () => {
		const bare = mkdtempSync(join(tmpdir(), "aerotui-nongit-"));
		try {
			const s = await snapshotWorkspace(bare, join(bare, "no-session.vsp3"));
			expect(s.gitChanged).toBe(false);
			expect(s.changedFiles).toEqual([]);
			expect(s.vspFingerprint).toBeNull();
		} finally {
			rmSync(bare, { recursive: true, force: true });
		}
	});

	test("a hung git is killed within the bounded timeout and the event loop stays free", async () => {
		// A fake `git` binary that ignores arguments and blocks for 8s. The
		// snapshot must bound it (gitTimeoutMs), reap it, and treat the repo as
		// unchanged — while a timer keeps firing (no sync spawn blocking the loop).
		const fakeBin = mkdtempSync(join(tmpdir(), "aerotui-hunggit-"));
		const fakeGit = join(fakeBin, "git");
		writeFileSync(fakeGit, "#!/bin/sh\necho FAKE-GIT\nexec sleep 8\n");
		chmodSync(fakeGit, 0o755);
		let ticks = 0;
		const timer = setInterval(() => ticks++, 25);
		try {
			const started = Date.now();
			const s = await snapshotWorkspace(dir, join(dir, "nope.vsp3"), {
				gitTimeoutMs: 400,
				gitCommand: fakeGit,
			});
			expect(Date.now() - started).toBeLessThan(4000);
			expect(s.gitChanged).toBe(false);
			expect(s.changedFiles).toEqual([]);
		} finally {
			clearInterval(timer);
			rmSync(fakeBin, { recursive: true, force: true });
		}
		// the async spawn left the loop responsive while the fake git hung
		expect(ticks).toBeGreaterThanOrEqual(1);
	});

	test("a multi-MB session model round-trips while timers keep firing (async deflate)", async () => {
		const big = mkdtempSync(join(tmpdir(), "aerotui-bigvsp-"));
		const bigPath = join(big, "session.vsp3");
		// ~8 MiB of high-entropy content — enough
		// that a main-thread deflate would dominate the turn.
		// Repeating a 64 KiB block stays outside DEFLATE's 32 KiB history window.
		let seed = 0x9e3779b9;
		const block = Buffer.allocUnsafe(64 * 1024);
		for (let index = 0; index < block.length; index++) {
			seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
			seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
			seed = (seed ^ (seed >>> 16)) >>> 0;
			block[index] = seed & 0xff;
		}
		const bytes = Buffer.allocUnsafe(8 * 1024 * 1024).fill(block);
		const blob =
			'<?xml version="1.0"?><Vsp_Geometry><Nodes>' +
			bytes.toString("base64") +
			"</Nodes></Vsp_Geometry>";
		writeFileSync(bigPath, blob);
		let ticks = 0;
		const timer = setInterval(() => ticks++, 25);
		const started = Date.now();
		try {
			const s = await snapshotWorkspace(dir, bigPath);
			expect(s.vsp3).toBeTruthy();
			expect(decompressText(s.vsp3 ?? "")).toBe(blob);
			expect(s.vspFingerprint).toMatch(/^\d+(\.\d+)?:\d+$/);
		} finally {
			clearInterval(timer);
			rmSync(big, { recursive: true, force: true });
		}
		const elapsed = Date.now() - started;
		// At most ~10% of the snapshot window may be blocked (a sync deflate of
		// 8 MiB on the main thread would blow well past this).
		expect(ticks).toBeGreaterThanOrEqual(Math.floor(elapsed / 100));
	}, 30_000);
});
