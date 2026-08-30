/**
 * F2 integration — the AI CLI installer routes through the shared process-tree
 * runner: a timed-out or cancelled `bun install -g …` must kill the WHOLE tree
 * (the fake bun below forks a sleeping grandchild), not just the direct shell.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { installAICliTool } from "../../integrations/ai-cli/installer";

let restorePath: (() => void) | null = null;
let cleanupDirs: string[] = [];

function readPids(pidfile: string): number[] {
	try {
		return require("node:fs")
			.readFileSync(pidfile, "utf-8")
			.trim()
			.split("\n")
			.map((s: string) => Number(s.trim()))
			.filter((n: number) => Number.isFinite(n) && n > 0);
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

/** Fake `bun` that hangs with a sleeping grandchild whose pid lands in pidfile. */
function installFakeBun(pidfile: string): void {
	const binDir = mkdtempSync(join(tmpdir(), "fake-bun-"));
	cleanupDirs.push(binDir);
	const bin = join(binDir, "bun");
	writeFileSync(bin, `#!/bin/sh\necho $$ > ${pidfile}; sleep 30 & echo $! >> ${pidfile}; wait\n`);
	chmodSync(bin, 0o755);

	// Keep the platform finder (`which`) + coreutils `sleep` runnable so the
	// fake bun's script actually blocks (a missing `sleep` makes the background
	// job die instantly and `wait` return immediately); nothing else from the
	// host leaks in.
	const finderDir = mkdtempSync(join(tmpdir(), "finder-only-"));
	cleanupDirs.push(finderDir);
	try {
		symlinkSync(execSync("which which", { encoding: "utf-8" }).trim(), join(finderDir, "which"));
		symlinkSync(execSync("which sleep", { encoding: "utf-8" }).trim(), join(finderDir, "sleep"));
	} catch {
		/* skip */
	}
	const oldPath = process.env.PATH;
	process.env.PATH = `${binDir}:${finderDir}`;
	restorePath = () => {
		process.env.PATH = oldPath;
	};
}

afterEach(() => {
	restorePath?.();
	restorePath = null;
	for (const dir of cleanupDirs) rmSync(dir, { recursive: true, force: true });
	cleanupDirs = [];
});

describe("AI CLI installer process-tree termination", () => {
	test("timeout kills the whole install tree and reports 'Command timed out'", async () => {
		const pidfile = join(mkdtempSync(join(tmpdir(), "ai-install-")), "pids");
		cleanupDirs.push(join(pidfile, ".."));
		installFakeBun(pidfile);

		const result = await installAICliTool("opencode", { skipPrompt: true, timeout: 400 });
		expect(result.success).toBe(false);
		expect(result.error).toBe("Command timed out");
		await waitForDead(readPids(pidfile));
	}, 10000);

	test("cancel via AbortSignal kills the whole install tree", async () => {
		const pidfile = join(mkdtempSync(join(tmpdir(), "ai-install-")), "pids");
		cleanupDirs.push(join(pidfile, ".."));
		installFakeBun(pidfile);

		const controller = new AbortController();
		const pending = installAICliTool("opencode", {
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
	}, 10000);

	test("a fast fake install still verifies the tool (success path unchanged)", async () => {
		const pidfile = join(mkdtempSync(join(tmpdir(), "ai-install-")), "pids");
		cleanupDirs.push(join(pidfile, ".."));
		// A REAL quick bun: prints its pid, exits 0. checkTool then needs a
		// runnable `opencode --version` — same fake dir, so detection succeeds.
		const binDir = mkdtempSync(join(tmpdir(), "fake-bun-ok-"));
		cleanupDirs.push(binDir);
		writeFileSync(join(binDir, "bun"), "#!/bin/sh\nexit 0\n");
		writeFileSync(
			join(binDir, "opencode"),
			`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "opencode v2.0.0"; exit 0; fi\nexit 0\n`,
		);
		chmodSync(join(binDir, "bun"), 0o755);
		chmodSync(join(binDir, "opencode"), 0o755);
		const finderDir = mkdtempSync(join(tmpdir(), "finder-only-"));
		cleanupDirs.push(finderDir);
		symlinkSync(execSync("which which", { encoding: "utf-8" }).trim(), join(finderDir, "which"));
		const oldPath = process.env.PATH;
		process.env.PATH = `${binDir}:${finderDir}`;
		restorePath = () => {
			process.env.PATH = oldPath;
		};

		const result = await installAICliTool("opencode", { skipPrompt: true, timeout: 5000 });
		expect(result.success).toBe(true);
		expect(result.status?.version).toBe("2.0.0");
	});
});

async function waitForDead(pids: number[], deadlineMs = 4000): Promise<void> {
	const start = Date.now();
	while (pids.some(isAlive)) {
		if (Date.now() - start > deadlineMs) {
			throw new Error(`processes still alive after ${deadlineMs}ms: ${pids.filter(isAlive).join(", ")}`);
		}
		await Bun.sleep(25);
	}
}