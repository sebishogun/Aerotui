import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { generateNACA4 } from "../../../core/airfoil";
import { createSu2Backend } from "../backends/su2";
import { createCfdCaseStore } from "../case-store";
import { createCfdRequest } from "../types";
import { renderGmshAirfoilGeo } from "../mesh/gmsh-template";
import { createSu2LowSpeedConfig, renderSu2Config } from "./config";
import { probeSu2Capabilities } from "./discovery";
import { parseSu2History, SU2_HISTORY_RESIDUAL_IDS } from "./history-parser";
import { parseSu2Surface } from "./surface-parser";
import { runCommandTreeArgv } from "../../process-runner";
import { CfdError } from "../errors";
import { sha256, type Su2SetupVerification } from "./selection";
import type { Su2SetupPlan } from "./setup";

function request(signal?: AbortSignal) {
	const airfoil = generateNACA4("0012");
	return createCfdRequest({ geometry: { name: airfoil.name, ...airfoil.coordinates! }, alpha: 0,
		reynolds: 6_000_000, mach: 0.15, preset: "low-speed-steady", mesh: "coarse", backend: "su2", iterations: 1,
		output: { sampleEvery: 1, maximumSamples: 10 }, fieldExport: { surface: true, volume: false, fields: ["p", "U", "nuTilda"] }, signal });
}
export function su2SetupOperation() {
	const input = request();
	return Object.freeze({ revision: "su2-owned-naca0012-step-v1", solverVersion: "8.5.0", gmshVersion: "4.15.2",
		geometryDigest: input.geometry.digest, gmshDigest: renderGmshAirfoilGeo(input.geometry, input.mesh, input.chord).digest,
		configDigest: sha256(renderSu2Config(createSu2LowSpeedConfig(input))), iterations: 1, threads: 2 });
}
async function boundedOutput(path: string): Promise<Buffer> {
	const info = await stat(path);
	if (!info.isFile() || info.size <= 0 || info.size > 8 * 1024 * 1024) throw new Error("Setup verification output is missing or oversized");
	return readFile(path);
}
/** This operational check deliberately does not certify convergence or wall resolution. */
export async function verifySu2Setup(plan: Su2SetupPlan, signal: AbortSignal, environment: NodeJS.ProcessEnv, directory: string,
	onProgress?: (message: string) => void): Promise<Su2SetupVerification> {
	const run: typeof runCommandTreeArgv = async options => {
		const result = await runCommandTreeArgv({ ...options, env: { ...environment, OMP_NUM_THREADS: "2" },
			signal, timeout: Math.min(options.timeout ?? 30_000, 30_000), killGraceMs: 200 });
		if (result.cancelled || signal.aborted) throw new CfdError("cancellation", "SU2 setup verification was cancelled");
		if (result.timedOut) throw new CfdError("timeout", "SU2 setup verification reached its command deadline");
		return result;
	};
	onProgress?.("Checking selected SU2 and Gmsh versions");
	const capability = await probeSu2Capabilities({ findExecutable: () => plan.solver.realPath, canonicalizePath: value => value, run }, signal);
	if (!capability.available || capability.version !== plan.operation.solverVersion) throw new Error(`Setup verification requires SU2 ${plan.operation.solverVersion}`);
	const gmsh = await run({ args: [plan.gmsh.realPath, "--version"], stdin: "ignore", timeout: 5000, maxOutputBytes: 32 * 1024 });
	if (!gmsh.success || `${gmsh.stdout}\n${gmsh.stderr}`.trim() !== plan.operation.gmshVersion) throw new Error(`Setup verification requires Gmsh ${plan.operation.gmshVersion}`);
	const backend = createSu2Backend({ gmshExecutable: plan.gmsh.realPath, gmshRun: run, solverRun: run, solverTimeoutMs: 30_000,
		createCaseStore: () => createCfdCaseStore({ backend: "su2", root: directory, casePrefix: "verify-", retainedCaseCount: 1, retainedCaseMaxAgeMs: 24 * 60 * 60 * 1000 }) });
	const prepared = await backend.prepare(request(signal), { ...capability, support: "diagnostic-only" }, event => onProgress?.(event.message));
	const result = await backend.execute(prepared, event => onProgress?.(event.message));
	if (result.status !== "completed") throw new Error("Setup verification solver operation did not complete");
	const history = parseSu2History(await boundedOutput(join(prepared.caseDir, "history.csv")), { maximumRows: 2, maximumBytes: 8 * 1024 * 1024 });
	const surface = parseSu2Surface(await boundedOutput(join(prepared.caseDir, "surface_flow.csv")), { maximumBytes: 8 * 1024 * 1024 });
	return Object.freeze({ version: capability.version, iterations: history.count, lastIteration: history.final.iteration,
		CL: result.CL, CD: result.CD, CM: result.CM,
		residuals: Object.freeze(Object.fromEntries(SU2_HISTORY_RESIDUAL_IDS.map(name => [name, 10 ** history.residuals[name][0]]))),
		surfacePoints: surface.count, maximumYPlus: surface.yPlusSummary.maximum });
}
