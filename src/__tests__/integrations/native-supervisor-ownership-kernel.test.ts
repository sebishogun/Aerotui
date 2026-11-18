import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as builder from "../../../scripts/native-supervisor";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
linux("ownership invariant test preparation rejects pre-abort without compiling", async () => {
	expect(builder.prepareSupervisorOwnershipKernelTest, "missing isolated ownership invariant compiler entry").toBeFunction();
	const reason = Object.freeze({ kind: "no ownership invariant build" });
	await expect(builder.prepareSupervisorOwnershipKernelTest("bun-linux-x64", AbortSignal.abort(reason)))
		.rejects.toBe(reason);
});

linux("compiled ownership scanner, invalidation, fairness and pidfd signal-call invariants", async () => {
	expect(builder.prepareSupervisorOwnershipKernelTest, "missing isolated ownership invariant compiler entry").toBeFunction();
	const artifact = await builder.prepareSupervisorOwnershipKernelTest("bun-linux-x64");
	expect(artifact.executable).toContain("supervisor-ownership-kernel-test-");
	const workspace = await mkdtemp(join(tmpdir(), "native-owner-invariants-"));
	let accepted = false;
	try {
		const result = Bun.spawnSync([artifact.executable], {
			cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
			timeout: 5000, killSignal: "SIGKILL", maxBuffer: 16384,
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
				TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
		console.log(JSON.stringify({ ownershipInvariantArtifact: artifact, stdout: result.stdout.toString(),
			stderr: result.stderr.toString(), exitCode: result.exitCode }));
		expect(result.signalCode).toBeUndefined();
		expect(result.exitCode, result.stderr.toString()).toBe(0);
		expect(JSON.parse(result.stdout.toString())).toEqual({
			internalControls: 16, splitTokens: true, consumingReset: true,
			advancingPassFairness: true, signalSyscallCounts: true,
			dormantEscalation: true, overflowHandled: true, saturatingReaps: true,
			quarantineCadence: true, rootAccounting: true, malformedTokens: true,
			runningReaps: true,
			kernelFamilyQualification: false,
		});
		accepted = true;
	} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
}, 120000);
