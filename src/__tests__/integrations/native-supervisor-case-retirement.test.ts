import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareSupervisorCaseOwnerTest, prepareSupervisorOwnershipFamilyTest, prepareSupervisorOwnershipQuarantineTest } from "../../../scripts/native-supervisor";
import { fileHash } from "../../../scripts/native-opentui";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
const scenario = resolve(import.meta.dir, "native-supervisor-case-scenarios.test.ts");
const cases = [
	...(["cleanup", "budget"] as const).flatMap(mode =>
		(["ordinary", "null-prototype", "throwing-toString"] as const).map(reason => ({
			mode, reason, readerLoss: undefined as "stdout" | "stderr" | "receipts" | undefined,
		}))),
	...(["stdout", "stderr", "receipts"] as const).map(readerLoss =>
		({ mode: "cleanup" as const, reason: "ordinary" as const, readerLoss })),
];
for (const { mode, reason, readerLoss } of cases) {
	linux(`independent outer owner qualifies generic case ${mode} failure retirement with ${readerLoss ?? reason}`, async () => {
		expect(Bun.version).toBe("1.3.14");
		// Compiler preparation is outside the timed child-Bun interval.
		const helper = await prepareSupervisorOwnershipQuarantineTest("bun-linux-x64");
		const family = await prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
		const owner = await prepareSupervisorCaseOwnerTest("bun-linux-x64");
		for (const artifact of [helper, family, owner]) expect(await fileHash(artifact.executable)).toBe(artifact.sha256);
		const workspace = await mkdtemp(join(tmpdir(), `native-case-owner-${mode}-`));
		let accepted = false;
		try {
			await writeFile(join(workspace, "case-owner-request.json"), JSON.stringify({
				format: 1, mode, reason, readerLoss, helper: helper.executable, family: family.executable,
			}) + "\n", { mode: 0o600 });
			const result = Bun.spawnSync([owner.executable, "case-owner", process.execPath, scenario, mode], {
				cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
				timeout: 12000, killSignal: "SIGKILL", maxBuffer: 65536,
				env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: workspace, AEROTUI_HOME: workspace },
			});
			console.log(JSON.stringify({ genericCaseOwnerControl: mode, reason, readerLoss, workspace, helper, family, owner,
				exitCode: result.exitCode, signal: result.signalCode ?? null,
				stdout: result.stdout.toString(), stderr: result.stderr.toString() }));
			expect(result.signalCode).toBeUndefined();
			// The unmodified C oracle must reject reader-loss as transport success.
			expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(readerLoss ? 1 : 0);
			const report = JSON.parse(result.stdout.toString()) as {
				childExitCode: number; childSignal: number; childReaped: boolean; outerEchild: boolean;
				adopted: number; observationsLiveBeforeRelease: boolean; protocolValid: boolean;
				firstFailure: string | null; elapsedMs: number;
			};
			expect(report).toMatchObject({ childExitCode: 0, childSignal: 0, childReaped: true, outerEchild: true,
				adopted: 0, observationsLiveBeforeRelease: true, protocolValid: true,
				firstFailure: readerLoss ? "retirement proof/state mismatch" : null });
			expect(report.elapsedMs).toBeLessThan(7000);
			// Every scenario here is a failed request. Its files remain evidence.
			accepted = true;
		} finally {
			// Even the positive outer result must not erase a failed inner case.
			// Only the no-helper outer request marker can be removed separately.
			if (accepted) await rm(join(workspace, "case-owner-request.json"));
		}
	}, 100000);
}
