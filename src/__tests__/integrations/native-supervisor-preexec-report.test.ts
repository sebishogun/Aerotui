import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepareSupervisorPreexecFault } from "../../../scripts/native-supervisor";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
for (const [mode, selector, bytes] of [
	["report-normal", 9, 4], ["report-eintr-short", 10, 4], ["report-zero", 11, 0],
	["report-partial-refusal", 12, 1], ["report-readerless", 13, 0],
] as const) {
	linux(`pre-exec reporter ${mode} retains actual status and bounded original errno record`, async () => {
		const artifact = await prepareSupervisorPreexecFault("bun-linux-x64", mode);
		const workspace = await mkdtemp(join(tmpdir(), "native-preexec-report-"));
		let accepted = false;
		try {
			const result = Bun.spawnSync([artifact.executable], { cwd: workspace, timeout: 7000,
				stdin: "ignore", stdout: "pipe", stderr: "pipe",
				env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
					TMPDIR: workspace, AEROTUI_HOME: workspace } });
			expect(result.exitCode, result.stderr.toString()).toBe(0);
			expect(result.signalCode).toBeUndefined();
			expect(result.stderr.length).toBe(0);
			expect(result.stdout.length).toBeLessThan(1024);
			const report = JSON.parse(result.stdout.toString());
			expect(report.selector).toBe(selector);
			expect(report.reports).toEqual([
				{ exitCode: 126, signal: null, bytes, errno: bytes === 4 ? 13 : null, reaped: true },
				{ exitCode: 127, signal: null, bytes, errno: bytes === 4 ? 2 : null, reaped: true },
			]);
			console.log(JSON.stringify({ preexecReporter: mode, artifact, report }));
			accepted = true;
		} finally {
			if (accepted) await rm(workspace, { recursive: true, force: true });
		}
	}, 30000);
}
