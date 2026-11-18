import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareSupervisorOwnershipFamilyTest } from "../../../scripts/native-supervisor";
import { nativeFixtureMonotonicMs } from "../fixtures/native-supervisor-test-clock";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
const nowMs = nativeFixtureMonotonicMs;
for (const kind of ["missing", "malformed", "leading-zero", "future", "expired", "symlink"] as const) {
	linux(`outer-anchored family refuses ${kind} deadline before any fork`, async () => {
		const fixture = await prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
		const workspace = await mkdtemp(join(tmpdir(), `native-case-anchor-${kind}-`));
		let accepted = false;
		try {
			const entry = nowMs();
			let wire: string | undefined;
			if (kind === "malformed") wire = "1 2\n";
			if (kind === "leading-zero") wire = `0${entry} ${entry + 8000}\n`;
			if (kind === "future") wire = `${entry + 1000} ${entry + 9000}\n`;
			if (kind === "expired") wire = `${entry - 9000} ${entry - 1000}\n`;
			if (wire) await writeFile(join(workspace, "outer-family-deadline"), wire);
			if (kind === "symlink") {
				await writeFile(join(workspace, "other"), `${entry} ${entry + 8000}\n`);
				await symlink(join(workspace, "other"), join(workspace, "outer-family-deadline"));
			}
			const result = Bun.spawnSync([fixture.executable, "nested-subreaper-anchored"], {
				cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
				timeout: 2000, killSignal: "SIGKILL", maxBuffer: 4096,
				env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: workspace, AEROTUI_HOME: workspace },
			});
			expect(result.signalCode).toBeUndefined();
			expect(result.exitCode, result.stderr.toString()).toBe(134);
			expect(existsSync(join(workspace, "intermediate.identity"))).toBe(false);
			expect(existsSync(join(workspace, "worker.identity"))).toBe(false);
			accepted = true;
		} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
	}, 100000);
}

linux("fixed anchored timer fires at the outer deadline without forking", async () => {
	const fixture = await prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
	const workspace = await mkdtemp(join(tmpdir(), "native-case-anchor-timer-"));
	let accepted = false;
	try {
		const deadline = nowMs() + 200;
		await writeFile(join(workspace, "outer-family-deadline"), `${deadline - 8000} ${deadline}\n`);
		const result = Bun.spawnSync([fixture.executable, "anchored-timer-self-test"], {
			cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
			timeout: 2000, killSignal: "SIGKILL", maxBuffer: 4096,
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
		expect(result.signalCode).toBeUndefined();
		expect(result.exitCode, result.stderr.toString()).toBe(0);
		const report = JSON.parse(result.stdout.toString()) as { outerStartedAtMs: number; deadlineAtMs: number; expiredAtMs: number };
		expect(report.outerStartedAtMs).toBe(deadline - 8000);
		expect(report.deadlineAtMs).toBe(deadline);
		expect(report.expiredAtMs).toBeGreaterThanOrEqual(deadline);
		expect(report.expiredAtMs - deadline).toBeLessThan(500);
		expect(existsSync(join(workspace, "intermediate.identity"))).toBe(false);
		expect(existsSync(join(workspace, "worker.identity"))).toBe(false);
		console.log(JSON.stringify({ anchoredTimerControl: report, fixture }));
		accepted = true;
	} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
}, 100000);
