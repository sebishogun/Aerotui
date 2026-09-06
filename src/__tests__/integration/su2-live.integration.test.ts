import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { createSu2Backend } from "../../integrations/cfd/backends/su2";
import type { CfdCapabilityReport } from "../../integrations/cfd/backend";
import { createCfdCaseStore } from "../../integrations/cfd/case-store";
import { createCfdRequest } from "../../integrations/cfd/types";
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

const liveTest = skipReason ? test.skip : test;
const liveTestName = skipReason
	? `SU2 live integration skipped: ${skipReason}`
	: "runs the generated NACA 0012 case through SU2 8.5.0";

liveTest(liveTestName, async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-su2-live-"));
	try {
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
			output: { sampleEvery: 1, maximumSamples: 500 },
			fieldExport: { surface: true, volume: false, fields: ["p", "U", "nuTilda"] },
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

		const result = await backend.execute(await backend.prepare(request, capability));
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
});
