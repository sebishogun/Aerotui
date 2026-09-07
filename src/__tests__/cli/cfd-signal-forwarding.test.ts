import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const routes = [
	["compare", "NACA 0012", "NACA 2412"],
	["stall", "NACA 0012"],
	["batch", "analyze", "NACA 0012", "NACA 2412"],
	["batch", "polar", "NACA 0012", "NACA 2412"],
	["snapshots", "save", "NACA 0012"],
	["figures", "NACA 0012", "svg"],
];

describe.skipIf(process.platform === "win32")("CFD CLI interruption through real dispatch", () => {
	for (const engine of ["openfoam", "su2"] as const) {
		for (const signal of ["SIGINT", "SIGTERM"] as const) {
			for (const route of routes) {
				test(`${engine} ${route.slice(0, 2).join(" ")} handles ${signal} before publishing`, async () => {
					const home = await mkdtemp(join(tmpdir(), "aerotui-cfd-coefficients-signals-"));
					await writeFile(join(home, "control.json"), JSON.stringify({ mode: "wait" }));
					const child = Bun.spawn([
						Bun.argv[0], "run", "--preload", join(root, "src/__tests__/fixtures/cfd/coefficient-backend.ts"),
						join(root, "src/cli/index.ts"), ...route, "-M", engine === "su2" ? "0.15" : "0", "-r", "1000000",
						...(engine === "su2" ? ["-e", engine] : []),
					], {
						cwd: home,
						env: { ...Bun.env, AEROTUI_HOME: home, AEROTUI_VAULT: join(home, "vault"), AEROTUI_ENGINE: "openfoam" },
						stdin: "ignore", stdout: "pipe", stderr: "pipe",
					});
					const stdout = new Response(child.stdout).text(), stderr = new Response(child.stderr).text();
					const deadline = setTimeout(() => child.kill("SIGKILL"), 10000);
					try {
						let started = false;
						for (let attempt = 0; attempt < 400 && child.exitCode === null; attempt++) {
							try {
								started = (await readFile(join(home, "events.jsonl"), "utf8")).includes('"event":"started"');
							} catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
							if (started) break;
							await Bun.sleep(20);
						}
						if (!started) throw new Error(`CFD backend not reached; exit ${child.exitCode}: ${(await stderr).slice(0, 1500)} ${(await stdout).slice(0, 500)}`);
						expect(started).toBe(true);
						child.kill(signal);
						expect(await child.exited).toBe(signal === "SIGINT" ? 130 : 143);
						expect((await stderr).match(/Interrupted \(SIG(?:INT|TERM)\)/g)).toEqual([`Interrupted (${signal})`]);
						const events = (await readFile(join(home, "events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
						expect(events).toEqual([{ event: "started", backend: engine, alpha: expect.any(Number) }, { event: "settled", backend: engine, aborted: true }]);
						expect(await stdout).not.toMatch(/Best L\/D:|No stall detected|Saved snapshot|Wrote \d+ .*figure/);
						expect((await readdir(home, { recursive: true })).filter(path => /\.(svg|png)$/.test(path))).toEqual([]);
					} finally {
						clearTimeout(deadline);
						if (child.exitCode === null) child.kill("SIGKILL");
						await child.exited;
						await Promise.all([stdout, stderr]);
						await rm(home, { recursive: true, force: true });
					}
				}, 15000);
			}
		}
	}
});
