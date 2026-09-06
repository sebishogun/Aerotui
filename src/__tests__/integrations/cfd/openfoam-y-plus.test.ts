import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	OPENFOAM_Y_PLUS_BYTE_LIMIT,
	parseOpenFOAMYPlus,
	readOpenFOAMYPlus,
} from "../../../integrations/cfd/openfoam/y-plus";

const roots: string[] = [];
const finalRow = "2000 airfoil-wall 11.919813990 174.49534741 59.551142772\n";

async function ownedPath(): Promise<{ root: string; path: string }> {
	const root = await mkdtemp(join(tmpdir(), "aerotui-y-plus-"));
	roots.push(root);
	const path = join(root, "postProcessing/yPlus/0/yPlus.dat");
	await mkdir(dirname(path), { recursive: true });
	return { root, path };
}

afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("OpenFOAM wall measurements", () => {
	test("selects the final wall row, with scientific notation and unrelated patches", () => {
		const parsed = parseOpenFOAMYPlus(
			"# yPlus\r\n# Time patch min max average\r\n0 airfoil-wall 0 0 0\r\n" +
			"2e3 farfield 0 0 0\r\n" + finalRow.trimEnd(), 2000,
		);
		expect(parsed).toEqual({ time: 2000, summary: {
			minimum: 11.919813990, maximum: 174.49534741, average: 59.551142772,
		} });
	});

	test.each([
		"", "# header only\n", "2000 farfield 0 0 0\n",
		"2000 airfoil-wall 1 2\n", "2000 airfoil-wall 1 2 1.5 extra\n",
		"2000 airfoil-wall NaN 2 1\n", "2000 airfoil-wall 0 Infinity 1\n",
		"2000 airfoil-wall -1 2 1\n", "2000 airfoil-wall 2 3 1\n",
		"2000 airfoil-wall 0 2 3\n", "-1 airfoil-wall 0 0 0\n",
		"1999 airfoil-wall 0 1 0.5\n", "2001 airfoil-wall 0 1 0.5\n",
		finalRow + finalRow, finalRow + "1000 airfoil-wall 0 1 0.5\n",
		`# ${"x".repeat(512)}\n${finalRow}`,
	])("rejects missing, stale or invalid evidence: %j", (text) => {
		expect(() => parseOpenFOAMYPlus(text, 2000)).toThrow();
		try { parseOpenFOAMYPlus(text, 2000); } catch (error) {
			expect(error).toMatchObject({ code: "malformed-output", backend: "openfoam" });
		}
	});

	test("retains the measured bytes and digest for independent review", async () => {
		const { root, path } = await ownedPath();
		await writeFile(path, finalRow);
		const result = await readOpenFOAMYPlus(root, 2000);
		expect(result.summary.maximum).toBe(174.49534741);
		expect(result.artifact).toEqual({
			kind: "log", format: "openfoam-y-plus", path,
			bytes: Buffer.byteLength(finalRow), sha256: createHash("sha256").update(finalRow).digest("hex"),
		});
	});

	test("rejects missing, empty, malformed UTF-8 and oversized files", async () => {
		const { root, path } = await ownedPath();
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
		await writeFile(path, "");
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
		await writeFile(path, new Uint8Array([0xff, 0xfe]));
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
		const file = await open(path, "w");
		try { await file.truncate(OPENFOAM_Y_PLUS_BYTE_LIMIT + 1); } finally { await file.close(); }
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
	});

	test("rejects directories and links to evidence outside the owned case", async () => {
		const { root, path } = await ownedPath();
		await mkdir(path);
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
		await rm(path, { recursive: true });
		const external = await ownedPath();
		await writeFile(external.path, finalRow);
		await symlink(external.path, path);
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
		await rm(path);
		await rm(dirname(path), { recursive: true });
		await symlink(dirname(external.path), dirname(path), "dir");
		await expect(readOpenFOAMYPlus(root, 2000)).rejects.toMatchObject({ code: "malformed-output" });
	});

	(process.platform === "win32" ? test.skip : test)("rejects a named pipe without waiting for a writer", async () => {
		const { root, path } = await ownedPath();
		expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
		const modulePath = new URL("../../../integrations/cfd/openfoam/y-plus.ts", import.meta.url).pathname;
		// Isolate the regression so a blocked open cannot hang the test runner.
		const child = Bun.spawn([process.execPath, "-e", `
			import { readOpenFOAMYPlus } from ${JSON.stringify(modulePath)};
			try { await readOpenFOAMYPlus(${JSON.stringify(root)}, 2000); process.exit(2); }
			catch (error) { process.exit(error.code === "malformed-output" ? 0 : 3); }
		`], { stdout: "ignore", stderr: "pipe" });
		const deadline = setTimeout(() => child.kill("SIGKILL"), 2000);
		try { expect(await child.exited).toBe(0); } finally { clearTimeout(deadline); }
	});
});
