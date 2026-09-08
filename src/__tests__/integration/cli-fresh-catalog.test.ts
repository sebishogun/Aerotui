import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("CLI search initializes an isolated first-use database without a preceding TUI session", async () => {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-cli-catalog-"));
	try {
		const command = Bun.spawn([process.execPath, "run", resolve(import.meta.dir, "../../cli/index.ts"), "search", "a18", "--json"], {
			cwd: directory,
			env: { ...process.env, AEROTUI_HOME: join(directory, "data"), AEROTUI_DB_DIR: join(directory, "db") },
			stdout: "pipe", stderr: "pipe",
			signal: AbortSignal.timeout(12000),
		});
		const [stdout, stderr, exit] = await Promise.all([new Response(command.stdout).text(), new Response(command.stderr).text(), command.exited]);
		expect(exit, stderr).toBe(0);
		const entries = JSON.parse(stdout) as { name: string; source: string }[];
		expect(entries.some(entry => /a18/i.test(entry.name) && entry.source === "uiuc")).toBe(true);
	} finally { await rm(directory, { recursive: true, force: true }); }
}, 15000);
