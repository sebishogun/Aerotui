/**
 * Observation 3 — the async Docker dependency check must resolve commands
 * with a TRULY async resolver (including the `where`/`which` fallback), never
 * a spawnSync on the TUI path.
 *
 * Proof strategy: a fake `which` ON PATH that sleeps 200ms. A sync resolver
 * blocks the event loop through the sleep (a 20ms timer can't fire), an async
 * one doesn't.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveCommandPathAsync } from "../../core/paths";
import { checkDockerAsync } from "../../integrations/deps/docker";

let root = "";
let restorePath: (() => void) | null = null;

/** PATH = fake bin dir (slow `which`, fake `docker`) + the real which dir. */
function installFixture(files: Record<string, string>): void {
	root = mkdtempSync(join(tmpdir(), "docker-async-"));
	for (const [name, body] of Object.entries(files)) {
		const p = join(root, name);
		writeFileSync(p, body);
		chmodSync(p, 0o755);
	}
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();
	const oldPath = process.env.PATH;
	process.env.PATH = `${root}:${whichDir}`;
	restorePath = () => {
		process.env.PATH = oldPath;
		rmSync(root, { recursive: true, force: true });
	};
}

const SLOW_WHICH = `#!/bin/sh
sleep 0.2
exec /usr/bin/which "$@"
`;

const FAST_DOCKER = `#!/bin/sh
echo "Docker version 29.7.2"
echo "OK"
exit 0
`;

afterEach(() => {
	restorePath?.();
	restorePath = null;
});

describe("async command resolver (resolveCommandPathAsync)", () => {
	test("the async fallback does NOT block the event loop while a slow `which` runs", async () => {
		installFixture({ which: SLOW_WHICH, docker: FAST_DOCKER });
		let ticked = false;
		setTimeout(() => {
			ticked = true;
		}, 20);
		const t0 = Date.now();
		const found = await resolveCommandPathAsync("docker");
		expect(Date.now() - t0).toBeGreaterThanOrEqual(150); // the slow which really ran
		expect(ticked).toBe(true); // and the loop stayed free meanwhile
		expect(found).toBe(join(root, "docker")); // runtime PATH honored through the fallback
	}, 5000);

	test("win32 fallback uses `where`, posix uses `which` — both via the async runner", async () => {
		const calls: { cmd: string; args: string[] }[] = [];
		const found = await resolveCommandPathAsync("x", {
			platform: "win32",
			run: async (cmd: string, args: string[]) => {
				calls.push({ cmd, args });
				return { status: 0, stdout: "C:\\tools\\x.exe\n" };
			},
		});
		expect(found).toBe("C:\\tools\\x.exe");
		expect(calls).toEqual([{ cmd: "where", args: ["x"] }]);

		const posixCalls: { cmd: string; args: string[] }[] = [];
		await resolveCommandPathAsync("x", {
			platform: "linux",
			run: async (cmd: string, args: string[]) => {
				posixCalls.push({ cmd, args });
				return { status: 0, stdout: "/usr/bin/x\n" };
			},
		});
		expect(posixCalls).toEqual([{ cmd: "which", args: ["x"] }]);
	});
});

describe("checkDockerAsync (TUI path)", () => {
	test("keeps the event loop free across resolution AND probing", async () => {
		installFixture({ which: SLOW_WHICH, docker: FAST_DOCKER });
		let ticked = false;
		setTimeout(() => {
			ticked = true;
		}, 20);
		const config = await checkDockerAsync();
		expect(ticked).toBe(true);
		expect(config.available).toBe(true);
		expect(config.runtime).toBe("docker");
		expect(config.version).toBe("29.7.2");
	}, 5000);

	test("uses the shared async resolver (no spawnSync in the async path)", () => {
		const source = require("node:fs").readFileSync("src/integrations/deps/docker.ts", "utf-8");
		const start = source.indexOf("export async function checkDockerAsync");
		const end = source.indexOf("export function isImageAvailable", start);
		const asyncSection = source.slice(start, end);
		expect(asyncSection).toContain("resolveCommandPathAsync");
		expect(asyncSection).not.toContain("spawnSync");
	});
});