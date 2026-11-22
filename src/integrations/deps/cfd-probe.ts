import type { DependencyProbe } from "./collector";
import type { CommandPathAsyncOptions, CommandPathEvidence } from "../../core/paths";
import type { OpenFOAMCapabilityProbeResult, OpenFOAMEnvironmentFacts } from "../cfd/openfoam/probe";
import type { RunCommandTreeArgvOptions, RunCommandTreeResult } from "../process-runner";
import type { CfdManifestQuery, ResolvedCfdManifestSupport } from "../cfd/qualification/manifest";
import type { DependencyId } from "./catalog";
import { resolveCommandPathEvidenceAsync } from "../../core/paths";
import { runCommandTreeArgv } from "../process-runner";
import { SharedInspection } from "../shared-inspection";
import { createDependencyObservation, type DependencyCheck, type DependencyObservation, type DependencyState } from "./report";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { canonicalizeCfdGeometry } from "../cfd/geometry";
import { createActivatedOpenFOAMRunner } from "../cfd/openfoam/command";
import { resolveSu2Tools, validSu2Verification, type Su2SetupVerification } from "../cfd/su2/selection";
import { resolveOpenFOAMSelection } from "../cfd/openfoam/selection";
import { CfdError } from "../cfd/errors";

export interface CfdDependencyProbeOptions {
	readonly resolve?: (name: string, options: CommandPathAsyncOptions) => Promise<CommandPathEvidence>;
	readonly run?: (options: RunCommandTreeArgvOptions) => Promise<RunCommandTreeResult>;
	readonly detectOpenFOAM?: (signal?: AbortSignal) => Promise<OpenFOAMEnvironmentFacts | null>;
	readonly openFOAMSetupKey?: () => Promise<string>;
	readonly openFOAMFingerprint?: (facts: OpenFOAMEnvironmentFacts) => Promise<string>;
	readonly verifyOpenFOAM?: (facts: OpenFOAMEnvironmentFacts, signal: AbortSignal, verifyFields?: boolean) => Promise<OpenFOAMCapabilityProbeResult>;
	readonly support?: (query: CfdManifestQuery) => Promise<ResolvedCfdManifestSupport>;
	readonly executableFingerprint?: (path: string) => Promise<string | null>;
	readonly verifySu2?: (solver: string, gmsh: string, signal: AbortSignal) => Promise<Su2SetupVerification>;
}
const IDS = new Set<DependencyId>(["openfoam", "gmshToFoam", "checkMesh", "foamToVTK", "su2", "gmsh", "paraview"]);
export function isCfdDependency(id: DependencyId): boolean { return IDS.has(id); }
const OPENFOAM_IDS = new Set<DependencyId>(["openfoam", "gmshToFoam", "checkMesh", "foamToVTK"]);
function check(name: string, level: DependencyCheck["level"], outcome: DependencyCheck["outcome"], detail: string): DependencyCheck { return { name, level, outcome, detail }; }
function observation(id: DependencyId, state: DependencyState, reason: string, checks: readonly DependencyCheck[] = [], path?: string, version?: string, qualification?: DependencyObservation["qualification"]): DependencyObservation {
	return createDependencyObservation({ id, state, reason, checks, path, version, qualification, checkedAt: new Date().toISOString() });
}
function stopped(result: RunCommandTreeResult): boolean { return result.cancelled || result.timedOut || result.spawnFailed || result.outputLimitExceeded; }

async function executableFingerprint(path: string): Promise<string | null> {
	try {
		const info = await stat(path, { bigint: true });
		if (!info.isFile()) return null;
		return [path, info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(":");
	} catch { return null; }
}

function executionEnvironmentKey(): string {
	// Opaque comparison only: inherited environment values never enter reports.
	return createHash("sha256").update(JSON.stringify([process.cwd(), Object.entries(process.env).sort(([a], [b]) => a.localeCompare(b))])).digest("hex");
}

/** Activated CFD facts and explicit operation checks, separate from qualification. */
export function createCfdDependencyProbe(options: CfdDependencyProbeOptions = {}): DependencyProbe {
	const resolve = options.resolve ?? resolveCommandPathEvidenceAsync;
	const run = options.run ?? runCommandTreeArgv;
	const detect = options.detectOpenFOAM ?? (async signal => (await import("../cfd/openfoam/detection-cache")).detectCachedOpenFOAMInstallation(signal));
	const setupKey = options.openFOAMSetupKey ?? (async () => (await import("../cfd/openfoam/detection-cache")).openFOAMSetupKey());
	const fingerprint = options.openFOAMFingerprint ?? (async facts => (await import("../cfd/openfoam/detection-cache")).openFOAMDetectionFingerprint(facts));
	const support = options.support ?? (async query => (await import("../cfd/qualification/manifest")).resolveBundledCfdManifestSupport(query));
	const fileIdentity = options.executableFingerprint ?? executableFingerprint;
	const ownedChecks = new Map<string, SharedInspection<OpenFOAMCapabilityProbeResult>>();
	const su2Checks = new Map<string, SharedInspection<Su2SetupVerification>>();
	const identity = async (facts: OpenFOAMEnvironmentFacts): Promise<string | null> => {
		const environment = executionEnvironmentKey();
		const before = await setupKey();
		const files = await fingerprint(facts);
		const after = await setupKey();
		return before === after && environment === executionEnvironmentKey()
			? JSON.stringify([after, files, facts, environment]) : null;
	};
	const stillCurrent = async (key: string, signal: AbortSignal): Promise<boolean> => {
		if (signal.aborted) return false;
		const fresh = await detect(signal);
		return !!fresh && key === await identity(fresh) && !signal.aborted;
	};
	const probe: DependencyProbe = async (id, context) => {
		if (!IDS.has(id)) throw new TypeError("Not a CFD dependency");
		if (context.mode !== "detect" && context.mode !== "verify") throw new TypeError("Unknown dependency probe mode");
		if (context.signal.aborted) return observation(id, "not-checked", "CFD setup check cancelled");
		if (OPENFOAM_IDS.has(id)) {
			const facts = await detect(context.signal);
			if (context.signal.aborted) return observation(id, "not-checked", "CFD setup check cancelled");
			if (!facts) {
				for (const command of id === "openfoam" ? ["foamRun", "simpleFoam"] : [id]) {
					const found = await resolve(command, { signal: context.signal });
					if (found.state === "found") return observation(id, "activation-required", "Executable found; select and verify its OpenFOAM activation script", [check("PATH presence", "detection", "passed", "Executable is on PATH")], found.path);
				}
				return observation(id, "not-checked", "No usable activated OpenFOAM setup was established; choose an installation or inspect activation");
			}
			const key = await identity(facts);
			if (!key) return observation(id, "not-checked", "OpenFOAM setup changed during inspection; check again");
			const { identifyOpenFOAMDistribution } = await import("../cfd/openfoam/probe");
			const family = identifyOpenFOAMDistribution(facts);
			if (family !== "foundation" && family !== "opencfd") {
				return observation(id, "incompatible", "The selected OpenFOAM distribution is not supported by the owned case", [], undefined, facts.version);
			}
			const command = id === "openfoam" ? family === "opencfd" ? "simpleFoam" : "foamRun" : id;
			const path = facts.executablePaths[command];
			if (!path) return observation(id, "missing", `${command} was not found in the selected activated environment`);
			const checks = [check("activated executable", "detection", "passed", "Executable resolved in the selected OpenFOAM environment"), check("OpenFOAM activation", "activation", "passed", "Selected setup returned installation facts")];
			let qualification: DependencyObservation["qualification"];
			if (id === "openfoam") {
				const evidence = await support({ backend: "openfoam", distributionFamily: family, backendVersion: facts.version, platform: process.platform, architecture: process.arch, preset: "low-speed-steady" });
				qualification = { preset: "low-speed-steady", status: evidence.support, manifestRevision: evidence.manifestRevision, reasons: evidence.reasons };
			}
			if (!await stillCurrent(key, context.signal)) return observation(id, "not-checked", "OpenFOAM setup changed during inspection; check again", checks, path);
			if (context.mode === "detect") return observation(id, "detected", "Activated setup detected; model operation has not been verified", checks, path, facts.version, qualification);
			const verifyFields = id === "foamToVTK" || !!context.features?.includes("openfoam-fields");
			const operationKey = `${key}:${verifyFields ? "fields" : "model"}`;
			let shared = ownedChecks.get(operationKey);
			if (!shared || shared.cancelled) {
				shared = new SharedInspection(async signal => {
					let interrupted = false;
					const ownedRun: typeof run = async command => {
						const result = await run(command);
						interrupted ||= stopped(result);
						return result;
					};
					const result = options.verifyOpenFOAM ? await options.verifyOpenFOAM(facts, signal, verifyFields)
						: await (await import("../cfd/openfoam/probe")).runOpenFOAMOwnedCapabilityProbe(facts, { signal, run: ownedRun, verifyFields });
					return !interrupted && await stillCurrent(key, signal) ? result : null;
				});
				ownedChecks.set(operationKey, shared);
			}
			const result = await shared.read(context.signal);
			if (!result || !await stillCurrent(key, context.signal)) return observation(id, "not-checked", "OpenFOAM setup changed or verification did not finish; check again", checks, path);
			const evidence = result.modelEvidence;
			const passed = result.executableProbePassed && result.modelProbePassed && evidence?.iterations === 1 && [evidence.CL, evidence.CD, evidence.CM].every(Number.isFinite);
			checks.push(check("owned OpenFOAM model case", "operation", passed ? "passed" : "failed", passed ? "Meshing, conversion, mesh validation and a finite solver step completed" : "The owned model case did not produce verified numerical output"));
			if (id === "foamToVTK") {
				const fields = result.fieldEvidence;
				const valid = passed && result.fieldExportPassed && fields?.iteration === 1 && fields.fields.length === 2 && fields.fields[0] === "p" && fields.fields[1] === "U"
					&& [fields.surfacePoints, fields.surfaceElements, fields.volumePoints, fields.volumeElements].every(value => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000);
				checks.push(check("owned final-time field export", "operation", valid ? "passed" : passed ? "failed" : "inconclusive", valid
					? "Fresh final surface and volume files contain finite pressure and velocity on a valid mesh"
					: passed ? "The solver finished but its field export did not produce valid requested output" : "The owned model did not complete, so field export could not be checked"));
				return observation(id, valid ? "operational" : passed ? "broken" : "detected", valid
					? "Owned field export passed; convergence and accuracy require separate evidence"
					: passed ? "Owned field export failed; inspect converter diagnostics" : "Owned model case failed before field export could be verified", checks, path, facts.version);
			}
			return observation(id, passed ? "operational" : id === "openfoam" ? "broken" : "detected", passed ? "Owned model case passed; convergence and accuracy require separate evidence" : "Owned model case verification failed; inspect CFD case diagnostics", checks, path, facts.version, qualification);
		}

		const resolveSelectedTool = async (command: string): Promise<CommandPathEvidence> => {
			if (command === "gmsh" && (!context.features?.includes("su2") || context.features.some(feature => feature === "openfoam" || feature === "openfoam-fields"))) {
				const selected = await resolveOpenFOAMSelection(undefined, context.signal);
				if (selected.error) return { state: "not-checked", reason: selected.error };
				if (selected.active) return { state: "found", path: selected.active.tools.gmsh.realPath };
			}
			return resolve(command, { signal: context.signal });
		};
		const command = id === "su2" ? "SU2_CFD" : id;
		const su2Mesh = id === "gmsh" && context.features?.includes("su2");
		const su2Tools = id === "su2" || su2Mesh ? await resolveSu2Tools({ resolve, signal: context.signal }) : undefined;
		let found = id === "su2" ? su2Tools!.solver : su2Mesh ? su2Tools!.gmsh : await resolveSelectedTool(command);
		if (su2Mesh && context.features?.some(feature => feature === "openfoam" || feature === "openfoam-fields")) {
			const generic = await resolveSelectedTool(command);
			if (generic.path !== found.path || generic.state !== found.state) return observation(id, "not-checked", "The selected CFD features use different Gmsh installations; verify each feature separately");
		}
		let activated: OpenFOAMEnvironmentFacts | undefined;
		if (found.state === "missing" && (id === "gmsh" || id === "paraview")) {
			const facts = await detect(context.signal);
			const path = facts?.executablePaths[command];
			if (path) { found = { state: "found", path }; activated = facts!; }
		}
		if (context.signal.aborted) return observation(id, "not-checked", "CFD setup check cancelled");
		if (found.state !== "found") return observation(id, found.state, found.reason);
		const path = found.path;
		const checks = [check("executable presence", "detection", "passed", "Executable path resolved")];
		if (context.mode === "detect") return observation(id, "detected", "Executable found; operation has not been verified", checks, path);
		if ((id === "su2" || su2Mesh) && context.features?.includes("su2")) {
			const pair = su2Tools!;
			if (pair.solver.state !== "found" || pair.gmsh.state !== "found") return observation(id, "not-checked", "Select usable SU2 and Gmsh executables before checking their operation", checks, path);
			const solver = pair.solver.path, gmsh = pair.gmsh.path;
			const pairKey = async (): Promise<string | null> => {
				const environment = executionEnvironmentKey();
				const fresh = await resolveSu2Tools({ resolve, signal: context.signal });
				const [solverFile, gmshFile] = await Promise.all([fileIdentity(solver), fileIdentity(gmsh)]);
				const after = await resolveSu2Tools({ resolve, signal: context.signal });
				return !context.signal.aborted && environment === executionEnvironmentKey() && solverFile && gmshFile
					&& fresh.revision === pair.revision && fresh.solver.path === solver && fresh.gmsh.path === gmsh
					&& after.revision === fresh.revision && after.solver.state === "found" && after.solver.path === solver
					&& after.gmsh.state === "found" && after.gmsh.path === gmsh
					? JSON.stringify([fresh.revision, solverFile, gmshFile, environment]) : null;
			};
			const key = await pairKey();
			if (!key) return observation(id, "not-checked", "SU2 setup changed during inspection; check again", checks, path);
			let shared = su2Checks.get(key);
			if (!shared || shared.cancelled) {
				shared = new SharedInspection(async signal => {
					if (options.verifySu2) return options.verifySu2(solver, gmsh, signal);
					const { planSu2Setup } = await import("../cfd/su2/setup");
					const { verifySu2Setup } = await import("../cfd/su2/setup-verification");
					const environment = Object.freeze({ ...process.env });
					const planned = await planSu2Setup({ executable: solver, gmshExecutable: gmsh, signal });
					const directory = await mkdtemp(join(tmpdir(), "aerotui-su2-check-"));
					try {
						const result = await verifySu2Setup(planned, signal, environment, directory);
						const current = await planSu2Setup({ executable: solver, gmshExecutable: gmsh, signal });
						return current.digest === planned.digest ? result : null;
					} finally { await rm(directory, { recursive: true, force: true }); }
				});
				su2Checks.set(key, shared);
			}
			try {
				const result = await shared.read(context.signal);
				if (!result || key !== await pairKey()) return observation(id, "not-checked", "SU2 setup changed or verification did not finish; check again", checks, path);
				const passed = validSu2Verification(result);
				let qualification: DependencyObservation["qualification"];
				if (id === "su2") {
					const evidence = await support({ backend: "su2", distributionFamily: "su2", backendVersion: result.version, platform: process.platform, architecture: process.arch, preset: "low-speed-steady" });
					qualification = { preset: "low-speed-steady", status: evidence.support, manifestRevision: evidence.manifestRevision, reasons: evidence.reasons };
				}
				if (key !== await pairKey()) return observation(id, "not-checked", "SU2 setup changed during verification; check again", checks, path);
				return observation(id, passed ? "operational" : id === "su2" ? "broken" : "detected", passed ? "Selected SU2/Gmsh pair completed the owned solver step; accuracy requires separate qualification" : "SU2 setup did not produce complete solver and surface evidence",
					[...checks, check("owned SU2 setup case", "operation", passed ? "passed" : "failed", "One solver iteration with finite history and surface measurements")], path, id === "su2" ? result.version : undefined, qualification);
			} catch (error) {
				const current = !context.signal.aborted && key === await pairKey();
				const interrupted = error instanceof CfdError && (error.code === "timeout" || error.code === "cancellation")
					|| error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
				return observation(id, current && !interrupted ? id === "su2" ? "broken" : "detected" : "not-checked",
					current && !interrupted ? "Owned SU2 setup verification failed; inspect the selected installation" : "SU2 setup changed or verification was interrupted; check again", checks, path);
			}
		}
		const activationKey = activated ? await identity(activated) : undefined;
		if (activated && !activationKey) return observation(id, "not-checked", "OpenFOAM setup changed during inspection; check again", checks, path);
		const fileKey = await fileIdentity(path);
		if (!fileKey) return observation(id, "not-checked", "Executable identity could not be inspected", checks, path);
		const environmentKey = executionEnvironmentKey();
		const current = async (): Promise<boolean> => {
			if (context.signal.aborted || environmentKey !== executionEnvironmentKey() || fileKey !== await fileIdentity(path)) return false;
			if (activationKey) {
				if (!await stillCurrent(activationKey, context.signal)) return false;
			} else {
				const freshTools = su2Tools ? await resolveSu2Tools({ resolve, signal: context.signal }) : undefined;
				if (freshTools?.revision !== su2Tools?.revision) return false;
				const selected = id === "su2" ? freshTools!.solver : su2Mesh ? freshTools!.gmsh : await resolveSelectedTool(command);
				if (selected.state !== "found" || selected.path !== path) return false;
				if (fileKey !== await fileIdentity(path)) return false;
			}
			return environmentKey === executionEnvironmentKey() && !context.signal.aborted;
		};
		const execute = activated ? createActivatedOpenFOAMRunner(run, activated.activationScript) : run;
		if (id === "su2") {
			const { probeSu2Capabilities } = await import("../cfd/su2/discovery");
			const result = await probeSu2Capabilities({ findExecutable: () => path, canonicalizePath: value => value, run, resolveSupport: support }, context.signal);
			if (!await current()) return observation(id, "not-checked", "SU2 setup changed or check was cancelled", checks, path);
			if (!result.available || !result.version) return observation(id, "not-checked", "SU2 did not return complete version/compatibility evidence", checks, path);
			return observation(id, "detected", "SU2 version responds; owned CFD operation remains unverified", [...checks, check("SU2 help/version", "detection", "passed", "Recognized SU2 version response")], path, result.version, { status: result.support, manifestRevision: result.supportManifestRevision, reasons: result.unsupportedReasons });
		}
		if (id === "gmsh") {
			const directory = await mkdtemp(join(tmpdir(), "aerotui-gmsh-check-"));
			let interrupted = false;
			try {
				// AeroTUI generates its own mesh; Gmsh's job is converting it for SU2.
				const { generateGmshAirfoilMesh } = await import("../cfd/mesh/gmsh");
				const { convertGmshToSu2 } = await import("../cfd/mesh/convert");
				const geometry = canonicalizeCfdGeometry({ name: "Gmsh setup check", x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1], y: [0, 0.03, 0.05, 0.04, 0, -0.04, -0.05, -0.03, 0] });
				const generated = await generateGmshAirfoilMesh({ caseDir: directory, geometry, preset: "coarse", signal: context.signal });
				await convertGmshToSu2({ sourceMeshPath: generated.meshPath, targetPath: join(directory, "airfoil.su2"), source: generated.metadata,
					executable: path, run: async command => {
						const result = await execute(command);
						interrupted ||= stopped(result);
						return result;
					}, signal: context.signal, timeoutMs: 20_000, maximumOutputBytes: 1024 * 1024 });
				if (!await current()) return observation(id, "not-checked", "Gmsh setup changed or check was cancelled", checks, path);
				return observation(id, "operational", "Converted an owned airfoil mesh for SU2", [...checks, check("owned mesh conversion", "operation", "passed", "Gmsh converted the owned C-grid mesh to SU2 format")], path);
			} catch {
				const inconclusive = interrupted || !await current();
				return observation(id, inconclusive ? "not-checked" : "broken", inconclusive ? "Gmsh verification did not finish or setup changed" : "Gmsh could not convert the owned mesh for SU2", checks, path);
			} finally { await rm(directory, { recursive: true, force: true }); }
		}
		const result = await execute({ args: [path, "--version"], signal: context.signal, stdin: "ignore", timeout: 5000, killGraceMs: 150, maxOutputBytes: 32 * 1024 });
		if (stopped(result) || !await current()) return observation(id, "not-checked", "Viewer setup changed or version check did not finish", checks, path);
		const version = `${result.stdout}\n${result.stderr}`.match(/\b\d+\.\d+(?:\.\d+)?\b/)?.[0];
		return observation(id, result.success && version ? "detected" : "broken", "Viewer opening and field interaction remain unverified", checks, path, version);
	};
	return async (id, context) => {
		const result = await probe(id, context);
		// In a combined detection request, probe() has compared the selected SU2
		// Gmsh path with the generic path. Share only that matching presence fact;
		// a SU2 operation check remains scoped to SU2.
		const sharedDetection = context.mode === "detect" && result.state === "detected"
			&& context.features?.includes("su2")
			&& context.features.some(feature => feature === "openfoam" || feature === "openfoam-fields");
		return id !== "gmsh" ? result : createDependencyObservation({ ...result,
			applicableFeatures: sharedDetection ? ["openfoam", "openfoam-fields", "su2"]
				: context.features?.includes("su2") ? ["su2"] : ["openfoam", "openfoam-fields"] });
	};
}
