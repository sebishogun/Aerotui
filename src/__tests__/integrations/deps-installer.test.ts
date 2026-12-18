/**
 * F2 integration — the system dependency installer routes through the shared
 * process-tree runner: a timed-out or cancelled install must kill the WHOLE
 * tree, not just the direct shell. The install command is a harmless shell
 * script (sleep grandchildren only — never a real package manager); the
 * platform is injected so no real apt/pacman runs.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { installDependencies } from "../../integrations/deps/installer";
import type { PlatformInfo } from "../../integrations/deps/package-manager";

function hangPlatform(pidfile: string): PlatformInfo {
	return {
		os: "linux",
		arch: "x64",
		distro: "debian",
		packageManager: {
			name: "apt",
			installCmd: `sh -c 'echo $$ > ${pidfile}; sleep 30 & echo $! >> ${pidfile}; wait'`,
			updateCmd: "apt update",
			checkCmd: "dpkg -s",
			requiresSudo: false,
		},
	};
}

function readPids(pidfile: string): number[] {
	try {
		return readFileSync(pidfile, "utf-8")
			.trim()
			.split("\n")
			.map((s) => Number(s.trim()))
			.filter((n) => Number.isFinite(n) && n > 0);
	} catch {
		return [];
	}
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitForDead(pids: number[], deadlineMs = 4000): Promise<void> {
	const start = Date.now();
	while (pids.some(isAlive)) {
		if (Date.now() - start > deadlineMs) {
			throw new Error(`processes still alive after ${deadlineMs}ms: ${pids.filter(isAlive).join(", ")}`);
		}
		await Bun.sleep(25);
	}
}

describe("dependency installer process-tree termination", () => {
	test.each(["aerotui-unrecognized-dependency", "glm"])("does not infer installation of absent/unknown %s from exit code 0", async (missingDep) => {
		const platform: PlatformInfo = {
			os: "linux", arch: "x64", distro: "debian",
			packageManager: {
				name: "apt", installCmd: "true", updateCmd: "true", checkCmd: "true", requiresSudo: false,
			},
		};
		const result = await installDependencies(["xfoil", missingDep], {
			platform,
			skipPrompt: true,
			timeout: 5000,
			probeHooks: {
				resolve: async () => ({ state: "missing", reason: "Not found" }),
				specialist: { includeRoots: [], libRoots: [] },
			},
		});
		expect(result.success).toBe(false);
		expect(result.installed).not.toContain(missingDep);
		expect(result.failed).toContain(missingDep);
		expect(result.error).toContain("not verified");
	}, 15000);

	test("positively verifies installed build libraries via unified host dependency report", async () => {
		const { mkdirSync, writeFileSync } = await import("node:fs");
		const dir = mkdtempSync(join(tmpdir(), "deps-install-glm-"));
		try {
			mkdirSync(join(dir, "glm"), { recursive: true });
			writeFileSync(join(dir, "glm", "glm.hpp"), "// glm\n");
			const platform: PlatformInfo = {
				os: "linux", arch: "x64", distro: "debian",
				packageManager: {
					name: "apt", installCmd: "true", updateCmd: "true", checkCmd: "true", requiresSudo: false,
				},
			};
			const result = await installDependencies(["glm"], {
				platform,
				skipPrompt: true,
				timeout: 5000,
				probeHooks: {
					resolve: async () => ({ state: "missing", reason: "Not found" }),
					specialist: { includeRoots: [dir], libRoots: [] },
				},
			});
			expect(result.success).toBe(true);
			expect(result.installed).toEqual(["glm"]);
			expect(result.failed).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 15000);

	test("timeout kills the whole install tree and reports 'Command timed out'", async () => {
		const dir = mkdtempSync(join(tmpdir(), "deps-install-"));
		const pidfile = join(dir, "pids");
		try {
			const result = await installDependencies(["xfoil"], {
				platform: hangPlatform(pidfile),
				skipPrompt: true,
				timeout: 400,
			});
			expect(result.success).toBe(false);
			expect(result.error).toBe("Command timed out");
			await waitForDead(readPids(pidfile));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 10000);

	test("cancel via AbortSignal kills the whole install tree", async () => {
		const dir = mkdtempSync(join(tmpdir(), "deps-install-"));
		const pidfile = join(dir, "pids");
		try {
			const controller = new AbortController();
			const pending = installDependencies(["xfoil"], {
				platform: hangPlatform(pidfile),
				skipPrompt: true,
				timeout: 60000,
				signal: controller.signal,
			});
			await Bun.sleep(120);
			controller.abort();
			const result = await pending;
			expect(result.success).toBe(false);
			expect(result.error).toBe("Command cancelled");
			await waitForDead(readPids(pidfile));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 10000);

	test("an install that exits 0 counts as run (post-install re-check decides success)", async () => {
		const platform: PlatformInfo = {
			os: "linux",
			arch: "x64",
			distro: "debian",
			packageManager: {
				name: "apt",
				installCmd: "true",
				updateCmd: "apt update",
				checkCmd: "dpkg -s",
				requiresSudo: false,
			},
		};
		const result = await installDependencies(["xfoil"], {
			platform,
			skipPrompt: true,
			timeout: 5000,
		});
		// `true` exits 0 → the install step itself succeeded (whether xfoil is
		// then reported installed depends on the host's real dependency check).
		const err = result.error ?? "";
		expect(err).not.toBe("Command timed out");
		expect(err).not.toContain("exited with code");
	});
});
