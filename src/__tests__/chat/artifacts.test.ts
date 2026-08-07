import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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

const FIXTURE = "/tmp/opencode/gitsnap-test";

describe("workspace snapshot", () => {
	beforeAll(() => {
		rmSync(FIXTURE, { recursive: true, force: true });
		mkdirSync(FIXTURE, { recursive: true });
		const init = spawnSync("git", ["init", "-q"], { cwd: FIXTURE, encoding: "utf8" });
		expect(init.status).toBe(0);
		writeFileSync(join(FIXTURE, "airfoil.dat"), "NACA 2412\n");
		const add = spawnSync("git", ["add", "-A"], { cwd: FIXTURE, encoding: "utf8" });
		expect(add.status).toBe(0);
		const commit = spawnSync("git", ["commit", "-qm", "init"], {
			cwd: FIXTURE,
			encoding: "utf8",
		});
		expect(commit.status).toBe(0);
	});
	afterAll(() => {
		rmSync(FIXTURE, { recursive: true, force: true });
	});
	test("workspace snapshot fingerprint is stable for identical state", async () => {
		const a = await snapshotWorkspace(FIXTURE);
		const b = await snapshotWorkspace(FIXTURE);
		expect(a.gitChanged).toBe(false);
		expect(JSON.stringify(a)).toBe(JSON.stringify(b));
	});
});
