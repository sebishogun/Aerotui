import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { createSu2Backend, SU2_CONFIG_FILENAME } from "../../integrations/cfd/backends/su2";
import type { CfdCapabilityReport } from "../../integrations/cfd/backend";
import { createCfdCaseStore } from "../../integrations/cfd/case-store";
import { createCfdRequest } from "../../integrations/cfd/types";
import { parseSu2Surface } from "../../integrations/cfd/su2/surface-parser";
import { parseSu2History } from "../../integrations/cfd/su2/history-parser";
import { runCommandTreeArgv } from "../../integrations/process-runner";

const enabled = process.env.AEROTUI_RUN_SU2_INTEGRATION === "1";
const su2Executable = Bun.which("SU2_CFD");
const gmshExecutable = Bun.which("gmsh");

async function probeVersion(executable: string | null, args: readonly string[] = ["--version"]): Promise<string | undefined> {
	if (!enabled || !executable) return undefined;
	const probe = await runCommandTreeArgv({
		args: [executable, ...args],
		timeout: 10_000,
		maxOutputBytes: 64 * 1024,
		stdin: "ignore",
		stdio: "pipe",
	});
	if (!probe.success) return undefined;
	return `${probe.stdout}\n${probe.stderr}`;
}

const [su2VersionOutput, gmshVersionOutput] = await Promise.all([
	probeVersion(su2Executable, ["--help"]),
	probeVersion(gmshExecutable),
]);
const su2Version = su2VersionOutput?.match(/SU2(?:_CFD)?(?:\s+version)?\s+v?(\d+\.\d+\.\d+)/i)?.[1];
const gmshVersion = gmshVersionOutput?.trim().split(/\s+/)[0];
const skipReason = !enabled
	? "set AEROTUI_RUN_SU2_INTEGRATION=1"
	: !su2Executable
		? "SU2_CFD is not installed"
		: su2Version !== "8.5.0"
			? `requires SU2 8.5.0, detected ${su2Version ?? "an unreadable version"}`
			: !gmshExecutable
				? "gmsh is not installed"
				: gmshVersion !== "4.15.2"
					? `requires Gmsh 4.15.2, detected ${gmshVersion ?? "an unreadable version"}`
					: undefined;

if (enabled && skipReason) throw new Error(`SU2 live integration prerequisites failed: ${skipReason}`);
const liveTest = enabled ? test : test.skip;
const liveTestName = skipReason
	? `SU2 live integration skipped: ${skipReason}`
	: "runs the generated NACA 0012 case through SU2 8.5.0";

async function prepareLiveCase(root: string, surfaceExport = true) {
	const airfoil = generateNACA4("0012");
	const request = createCfdRequest({
		geometry: { name: airfoil.name, ...airfoil.coordinates! },
		alpha: 0,
		reynolds: 6_000_000,
		mach: 0.15,
		preset: "low-speed-steady",
		mesh: "coarse",
		backend: "su2",
		iterations: 200,
		signal: AbortSignal.timeout(180_000),
		output: { sampleEvery: 25, maximumSamples: 500 },
		fieldExport: { surface: surfaceExport, volume: false, fields: ["p", "U", "nuTilda"] },
	});
	const capability: CfdCapabilityReport = {
		backend: "su2",
		detected: true,
		available: true,
		distributionFamily: "su2",
		version: "8.5.0",
		executablePaths: { SU2_CFD: su2Executable! },
		solverFamilies: ["INC_RANS"],
		turbulenceModels: ["SA"],
		transitionModels: [],
		meshUtilities: ["gmsh"],
		fieldConverters: ["SURFACE_CSV"],
		platform: process.platform,
		architecture: process.arch,
		support: "diagnostic-only",
		testedVersionRange: null,
		supportManifestRevision: "live-diagnostic",
		unsupportedReasons: ["Live smoke output is not qualification evidence"],
	};
	const backend = createSu2Backend({
		gmshExecutable: gmshExecutable!,
		solverTimeoutMs: 15 * 60 * 1_000,
		createCaseStore: (cfdRequest) =>
			createCfdCaseStore({
				backend: "su2",
				casePrefix: "su2-live-",
				root: join(root, "runs"),
				retainedCaseCount: cfdRequest.retention.retainCase ? 1 : 0,
				retainedCaseMaxAgeMs: cfdRequest.retention.maximumAgeMs,
			}),
	});
	return { backend, prepared: await backend.prepare(request, capability) };
}

liveTest(liveTestName, async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-su2-live-"));
	try {
		const { backend, prepared } = await prepareLiveCase(root);

		const result = await backend.execute(prepared);
		expect(result.status).toBe("completed");
		expect(result.support).toBe("diagnostic-only");
		expect(Number.isFinite(result.CL)).toBe(true);
		expect(Number.isFinite(result.CD)).toBe(true);
		expect(Number.isFinite(result.CM)).toBe(true);
		expect(result.artifacts.some(({ kind }) => kind === "log")).toBe(true);
		expect(result.artifacts.some(({ kind }) => kind === "surface")).toBe(true);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}, 200_000);

// This isolates SU2's actual file-output contract from the known upstream
// mesh-statistic NaN (#340). The end-to-end adapter test above remains separate;
// successful export neither accepts that diagnostic nor qualifies the solver.
liveTest("SU2 8.5.0 output retains required fields and uses the full convergence budget", async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-su2-output-"));
	try {
		const { prepared } = await prepareLiveCase(root, false);
		expect(prepared.request.fieldExport.surface).toBe(false);
		const output = await runCommandTreeArgv({
			args: [su2Executable!, SU2_CONFIG_FILENAME, "--threads", "2"],
			cwd: prepared.caseDir, timeout: 150_000, signal: prepared.request.signal,
			maxOutputBytes: 16 * 1024 * 1024, stdin: "ignore", stdio: "pipe",
		});
		expect(output.success, output.stderr.slice(-2_000)).toBe(true);
		const parsed = parseSu2Surface(await readFile(join(prepared.caseDir, "surface_flow.csv")));
		expect(parsed.count).toBeGreaterThan(100);
		expect(parsed.pressureCoefficient.every(Number.isFinite)).toBe(true);
		expect(parsed.yPlusSummary.maximum).toBeGreaterThan(0);
		expect(parsed.yPlusSummary.minimum).toBeLessThanOrEqual(parsed.yPlusSummary.average!);
		expect(parsed.yPlusSummary.average!).toBeLessThanOrEqual(parsed.yPlusSummary.maximum);
		console.info("SU2 live wall measurement without surface export", JSON.stringify(parsed.yPlusSummary));
		const history = parseSu2History(await readFile(join(prepared.caseDir, "history.csv")));
		expect(history.count).toBe(200);
		expect(history.final.iteration).toBe(199);
		// Histories contain log10 residuals. Pressure reaches the old stopping
		// threshold while velocity is still above it, yet the run continues.
		expect(history.residuals.p.some((pressure, index) => pressure <= -5 && Math.max(
			history.residuals.U[index], history.residuals.V[index], history.residuals.W[index],
		) > -5)).toBe(true);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}, 200_000);
