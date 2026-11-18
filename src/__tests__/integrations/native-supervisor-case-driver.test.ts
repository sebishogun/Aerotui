import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as builder from "../../../scripts/native-supervisor";

const target = `bun-${process.platform}-${process.arch}`;
const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");

test("case owner builder rejects pre-abort with identical reason", async () => {
	expect(builder).toHaveProperty("prepareSupervisorCaseOwnerTest");
	const reason = new Error("case-owner pre-allocation cancellation");
	const controller = new AbortController();
	controller.abort(reason);
	const prepare = (builder as unknown as {
		prepareSupervisorCaseOwnerTest(target: string, signal?: AbortSignal): Promise<builder.SupervisorArtifact>;
	}).prepareSupervisorCaseOwnerTest;
	await expect(prepare(target, controller.signal)).rejects.toBe(reason);
});

linux("case owner fixed parser self-test", async () => {
	expect(builder).toHaveProperty("prepareSupervisorCaseOwnerTest");
	const prepare = (builder as unknown as {
		prepareSupervisorCaseOwnerTest(target: string): Promise<builder.SupervisorArtifact>;
	}).prepareSupervisorCaseOwnerTest;
	const artifact = await prepare(target);
	const manifest = JSON.parse(await readFile(join(dirname(artifact.executable), "manifest.json"), "utf8"));
	expect(manifest.recipe.purpose).toBe("test-only-case-owner");
	expect(dirname(artifact.executable).split("/").at(-1)).toStartWith("supervisor-case-owner-test-");
	expect(manifest.recipe.fixture).toBe(false);
	for (const [field, path] of [
		["sourceSha256", new URL("../fixtures/native-supervisor-case-owner.c", import.meta.url)],
		["includedFixtureSha256", new URL("../../../native/xfoil-supervisor/fixture.c", import.meta.url)],
	] as const) {
		expect(manifest.recipe[field]).toBe(new Bun.CryptoHasher("sha256").update(await readFile(path)).digest("hex"));
	}
	const result = Bun.spawnSync([artifact.executable, "case-owner-self-test"], {
		timeout: 5_000, stdout: "pipe", stderr: "pipe", maxBuffer: 65_536,
	});
	console.log(`case-owner-self-test ${result.stdout.toString().trim()}`);
	if (result.stderr.length) console.error(result.stderr.toString().trim());
	expect(result.exitCode).toBe(0);
	expect(result.signalCode ?? null).toBeNull();
	expect(result.stderr.toString()).toBe("");
	const report = JSON.parse(result.stdout.toString());
	expect(report.failed).toBe(0);
	expect(report.passed).toBeGreaterThanOrEqual(30);
}, 100_000);

linux("case owner runtime deadline keeps ownership through worker exit and ECHILD", async () => {
	const artifact = await builder.prepareSupervisorCaseOwnerTest(target);
	const result = Bun.spawnSync([artifact.executable, "case-owner-deadline-control"], {
		timeout: 11_000, stdout: "pipe", stderr: "pipe", maxBuffer: 65_536,
	});
	console.log(`case-owner-deadline-control ${result.stdout.toString().trim()}`);
	if (result.stderr.length) console.error(result.stderr.toString().trim());
	expect(result.exitCode).toBe(0);
	expect(result.signalCode ?? null).toBeNull();
	expect(result.stderr.toString()).toBe("");
	const report = JSON.parse(result.stdout.toString());
	expect(report.reportValid).toBe(true);
	expect(report.innerDeadlineFailed).toBe(true);
	expect(report.innerChildReaped).toBe(true);
	expect(report.innerEchild).toBe(true);
	expect(report.innerWorkerExitCode).toBe(0);
	expect(report.innerWorkerSignal).toBe(0);
	expect(report.innerReturnAtMs - report.outerStartedAtMs).toBeGreaterThanOrEqual(9100);
	expect(report.elapsedMs).toBeLessThan(9500);
	expect(report.guardChildReaped).toBe(true);
	expect(report.guardExitCode).toBe(0);
	expect(report.guardSignal).toBe(0);
	expect(report.guardEchild).toBe(true);
	expect(report.adopted).toBe(0);
	expect(report.innerIdentityAbsent).toBe(true);
	expect(report.workerIdentityAbsent).toBe(true);
}, 100_000);
