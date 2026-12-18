import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pythonExecutable, resolveCommandPathEvidenceAsync, type CommandPathAsyncOptions, type CommandPathEvidence } from "../../core/paths";
import { runCommandTreeArgv, type RunCommandTreeArgvOptions, type RunCommandTreeResult } from "../process-runner";
import { AGENTS } from "../ai-cli/agents";
import { DEPENDENCY_CATALOG, isDependencyId, type DependencyId } from "./catalog";
import { createDependencyObservation, type DependencyCheck, type DependencyObservation, type DependencyState } from "./report";
import { collectDependencyReport, type CollectedDependencyReport, type DependencyCollectionOptions, type DependencyProbe, type DependencyProbeContext } from "./collector";
import { createCfdDependencyProbe, isCfdDependency, type CfdDependencyProbeOptions } from "./cfd-probe";
import { createScientificDependencyProbe, type ScientificDependencyProbeOptions } from "./scientific-probe";
import { createOpenVspDependencyProbe, createVspscriptDependencyProbe } from "./openvsp-probe";
import { createSpecialistDependencyProbe, isSpecialistDependency, type SpecialistProbeOptions } from "./specialist-probes";

export interface HostProbeOptions {
	readonly cfd?: CfdDependencyProbeOptions;
	readonly scientific?: ScientificDependencyProbeOptions;
	readonly specialist?: SpecialistProbeOptions;
	readonly resolve?: (name: string, options: CommandPathAsyncOptions) => Promise<CommandPathEvidence>;
	readonly run?: (options: RunCommandTreeArgvOptions) => Promise<RunCommandTreeResult>;
	/** Shared selected managed interpreter; null uses the bridge's system fallback. */
	readonly neuralFoilPython?: () => Promise<string | null>;
}

// These tools use runtime PATH in the features themselves. Managed installations,
// scientific backends, libraries and providers need their specialist adapters.
const PATH_DEPENDENCIES = new Set<DependencyId>([
	"python", "git", "hunk", "docker", "podman", "cmake", "gcc", "swig", "make", "node", "npm", "bun",
	"ai-cli:opencode", "ai-cli:claude-code", "ai-cli:crush", "ai-cli:pi",
]);
const VERSION = /^\d+\.\d+(?:\.\d+)?(?:[-+._][A-Za-z0-9.-]+)?$/;
const NEURALFOIL_CHECK = `import json, math
import numpy as np
import neuralfoil as nf
from importlib.metadata import version
r = nf.get_aero_from_kulfan_parameters(kulfan_parameters={"upper_weights": np.full(8, 0.1), "lower_weights": np.full(8, -0.1), "leading_edge_weight": 0.0, "TE_thickness": 0.0}, alpha=0.0, Re=1e6, model_size="small")
data = {k: float(np.asarray(r[k]).reshape(-1)[0]) for k in ("CL", "CD", "CM")}
assert all(math.isfinite(v) for v in data.values()) and data["CD"] > 0
print(json.dumps({"probe": "aerotui-neuralfoil-v1", "version": version("neuralfoil"), **data}, allow_nan=False))`;
const PYTHON_CHECK = 'import json, sys; print(json.dumps({"probe":"aerotui-python-v1","version":".".join(map(str,sys.version_info[:3]))}))';

function observation(id: DependencyId, state: DependencyState, reason: string, checks: readonly DependencyCheck[] = [], path?: string, version?: string): DependencyObservation {
	return createDependencyObservation({ id, state, reason, checks, checkedAt: new Date().toISOString(), path, version });
}
function check(name: string, level: DependencyCheck["level"], outcome: DependencyCheck["outcome"], detail: string): DependencyCheck {
	return { name, level, outcome, detail };
}
function interruption(result: RunCommandTreeResult): string | undefined {
	if (result.cancelled) return "Dependency check cancelled";
	if (result.timedOut) return "Dependency check timed out";
	if (result.outputLimitExceeded) return "Dependency check exceeded the output limit";
	if (result.spawnFailed) return "Dependency executable could not be started";
	return undefined;
}
function jsonObject(output: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(output);
		if (value !== null && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
	} catch { /* Malformed or extra output is not positive evidence. */ }
	return undefined;
}
function versionArgs(id: DependencyId): string[] {
	for (const agent of Object.values(AGENTS)) if (id === `ai-cli:${agent.tool}`) return [...agent.versionArgs];
	return id === "swig" ? ["-version"] : ["--version"];
}

async function executableIdentity(path: string): Promise<string | undefined> {
	try {
		const file = await stat(path, { bigint: true });
		if (!file.isFile()) return undefined;
		return [file.dev, file.ino, file.mode, file.size, file.mtimeNs, file.ctimeNs].join(":");
	} catch { return undefined; }
}

/** Real bounded host adapters. No installation, service start, or model download. */
export function createHostDependencyProbe(options: HostProbeOptions = {}): DependencyProbe {
	const resolve = options.resolve ?? resolveCommandPathEvidenceAsync;
	const run = options.run ?? runCommandTreeArgv;
	const cfd = createCfdDependencyProbe({ resolve, run, ...options.cfd });
	const scientific = createScientificDependencyProbe({ run, ...options.scientific });
	const openvsp = createOpenVspDependencyProbe();
	const vspscript = createVspscriptDependencyProbe();
	const specialist = createSpecialistDependencyProbe({ resolve, run, ...options.specialist });
	const execute = (path: string, args: string[], context: DependencyProbeContext, cwd?: string, timeout = 5000): Promise<RunCommandTreeResult> => run({
		args: [path, ...args], signal: context.signal, stdin: "ignore", timeout,
		killGraceMs: 150, maxOutputBytes: 32 * 1024, cwd,
	});
	return async (id, context) => {
		if (!isDependencyId(id)) throw new TypeError("Unknown dependency");
		if (context.mode !== "detect" && context.mode !== "verify") throw new TypeError("Unknown dependency probe mode");
		if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
		if (isCfdDependency(id)) return cfd(id, context);
		if (id === "xfoil" || id === "calculix") return scientific(id, context);
		if (id === "openvspPythonApi" || id === "vspaero") return openvsp(id, context);
		if (id === "vspscript") return vspscript(id, context);
		if (isSpecialistDependency(id)) return specialist(id, context);
		let path: string | undefined;
		let selectionCurrent: (() => Promise<boolean>) | undefined;
		const checks: DependencyCheck[] = [];
		if (id === "neuralfoil") {
			const integration = options.neuralFoilPython ? undefined : await import("../neuralfoil/installer");
			const selected = await (options.neuralFoilPython ?? integration!.refreshNeuralFoilPythonAsync)();
			const generation = integration?.neuralFoilSelectionGeneration();
			const managed = selected !== null;
			if (selected !== null) {
				path = selected;
				try {
					if (!(await stat(path)).isFile()) return observation(id, "broken", "Managed Python path is not a file", [], path);
					await access(path, process.platform === "win32" ? constants.F_OK : constants.X_OK);
				} catch (error) {
					const missing = error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT";
					return observation(id, missing ? "broken" : "not-checked", missing ? "Selected managed interpreter disappeared; refresh setup" : "Managed NeuralFoil interpreter could not be inspected");
				}
			} else {
				// Match NeuralFoilSubprocess: managed Python first, then the platform's
				// system interpreter. Its presence alone says nothing about the package.
				const fallback = await resolve(pythonExecutable(), { signal: context.signal, timeoutMs: 5000 });
				if (fallback.state !== "found") return observation(id, fallback.state, fallback.reason);
				path = fallback.path;
			}
			const selectedPath = path;
			const identity = await executableIdentity(selectedPath);
			selectionCurrent = async () => identity !== undefined
				&& identity === await executableIdentity(selectedPath)
				&& generation === integration?.neuralFoilSelectionGeneration();
			checks.push(check("NeuralFoil interpreter", "detection", "passed", managed ? "Managed Python executable is present" : "Bridge fallback interpreter found on runtime PATH"));
			if (!managed && context.mode === "detect") return observation(id, "not-checked", "Managed environment is absent; NeuralFoil in system Python requires explicit verification", checks, path);
		} else if (PATH_DEPENDENCIES.has(id)) {
			let inconclusive: CommandPathEvidence | undefined;
			for (const name of DEPENDENCY_CATALOG[id].executables) {
				const located = await resolve(name, { signal: context.signal, timeoutMs: 5000 });
				if (located.state === "found") {
					path ??= located.path;
					checks.push(check(`${name} lookup`, "detection", "passed", "Executable found on runtime PATH"));
					if (id !== "gcc") break; // Python names are alternatives; GCC needs both C and C++.
				} else {
					if (located.state === "not-checked") inconclusive = located;
					if (id === "gcc") return observation(id, located.state, located.reason);
				}
			}
			if (!path) return observation(id, inconclusive ? "not-checked" : "missing", inconclusive?.reason ?? "Executable not found on runtime PATH");
		} else {
			return observation(id, "not-checked", "Requires a specialist dependency probe; no installation conclusion is available");
		}
		if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled", checks, path);
		if (selectionCurrent && !await selectionCurrent()) return observation(id, "not-checked", "NeuralFoil setup changed during inspection; check again", checks, path);
		if (context.mode === "detect") return observation(id, "detected", "Present; functional verification has not run", checks, path);

		let result: RunCommandTreeResult;
		let level: DependencyCheck["level"] = "operation";
		let probeName: string;
		if (id === "git") {
			probeName = "Git object hashing";
			// No repository writes. Explicit GIT_DIR may still select an existing
			// repository and its hash algorithm through the inherited environment.
			const directory = await mkdtemp(join(tmpdir(), "aerotui-git-check-"));
			try { result = await execute(path, ["hash-object", "--no-filters", "--stdin"], context, directory); }
			finally { await rm(directory, { recursive: true, force: true }); }
		} else if (id === "python" || id === "neuralfoil") {
			probeName = id === "python" ? "Python execution" : "NeuralFoil sample analysis";
			// NeuralFoil uses the same inherited import environment and inline
			// interpreter mode as the real subprocess bridge.
			result = await execute(path, ["-u", "-c", id === "python" ? PYTHON_CHECK : NEURALFOIL_CHECK], context, undefined, id === "neuralfoil" ? 20_000 : 5000);
		} else if (id === "docker" || id === "podman") {
			probeName = "Container runtime response"; level = "activation";
			result = await execute(path, ["info", "--format", "{{json .}}"], context);
		} else {
			probeName = "Executable version response"; level = "detection";
			result = await execute(path, versionArgs(id), context);
		}
		const interrupted = context.signal.aborted ? "Dependency check cancelled" : interruption(result);
		if (interrupted) return observation(id, "not-checked", interrupted, [...checks, check(probeName, level, "inconclusive", interrupted)], path);
		if (selectionCurrent && !await selectionCurrent()) {
			const reason = "NeuralFoil setup changed during verification; check again";
			return observation(id, "not-checked", reason, [...checks, check(probeName, level, "inconclusive", reason)], path);
		}
		if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled", checks, path);
		if (!result.success) {
			const reason = level === "activation" ? "Client is present; runtime access failed. Check runtime startup, connection and permissions" : "Executable check failed; repair or verify the selected setup";
			return observation(id, level === "activation" ? "activation-required" : "broken", reason, [...checks, check(probeName, level, "failed", reason)], path);
		}
		const data = jsonObject(result.stdout);
		let valid = false;
		let version: string | undefined;
		if (id === "git") valid = [
			"e69de29bb2d1d6434b8b29ae775ad8c2e48c5391",
			"473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
		].includes(result.stdout.trim());
		else if (id === "python" || id === "neuralfoil") {
			version = typeof data?.version === "string" && VERSION.test(data.version) ? data.version : undefined;
			valid = !!version && data?.probe === (id === "python" ? "aerotui-python-v1" : "aerotui-neuralfoil-v1");
			if (valid && id === "python" && !version!.startsWith("3.")) return observation(id, "incompatible", "Python 3 is required", [...checks, check("Python major version", "compatibility", "failed", "Selected interpreter is not Python 3")], path, version);
			if (id === "neuralfoil") valid = valid && [data?.CL, data?.CD, data?.CM].every(value => typeof value === "number" && Number.isFinite(value)) && (data!.CD as number) > 0;
		} else if (level === "activation") {
			const podmanVersion = data?.version;
			const value = id === "docker" ? data?.ServerVersion : podmanVersion !== null && typeof podmanVersion === "object" && "Version" in podmanVersion ? podmanVersion.Version : undefined;
			version = typeof value === "string" && VERSION.test(value) ? value : undefined;
			valid = !!version;
		} else {
			// Never copy arbitrary banners, stderr, connection URLs, or credentials.
			version = `${result.stdout}\n${result.stderr}`.match(/\b\d+\.\d+(?:\.\d+)?\b/)?.[0];
			valid = !!version;
		}
		if (!valid) {
			const reason = "Executable returned no valid expected check result";
			return observation(id, "broken", reason, [...checks, check(probeName, level, "failed", reason)], path);
		}
		checks.push(check(probeName, level, "passed", "Expected bounded check response received"));
		const reason = level === "operation" ? "Functional check passed" : level === "activation" ? "Runtime responds; container execution still requires a verified route check" : "Version detected; feature operation has not been verified";
		return observation(id, level === "operation" ? "operational" : "detected", reason, checks, path, version);
	};
}

/** One host report service; callers format this evidence instead of rechecking. */
export function getHostDependencyReport(
	options: Omit<DependencyCollectionOptions, "platform"> = {},
	hooks: HostProbeOptions = {},
): Promise<CollectedDependencyReport> {
	return collectDependencyReport({
		...options,
		// Cold OpenFOAM discovery inspects activation twice before caching it.
		// Let it use the existing 20s report budget; its command limits and the
		// caller's deadline/cancellation still apply, including on cache misses.
		probeTimeoutMs: options.probeTimeoutMs ?? 20_000,
		timeoutMs: options.timeoutMs ?? (options.mode === "verify" ? 60_000 : 20_000),
		platform: { os: process.platform, architecture: process.arch },
	}, createHostDependencyProbe(hooks));
}

export interface EnvironmentReportOptions {
	readonly features?: readonly string[];
	readonly verify?: boolean;
	readonly timeoutMs?: number;
	readonly signal?: AbortSignal;
}

/** Public doctor contract. A focused check must not run unrelated model probes. */
export function getEnvironmentDependencyReport(options: EnvironmentReportOptions = {}): Promise<CollectedDependencyReport> {
	return getHostDependencyReport({
		features: options.features,
		dependencies: options.features?.length ? [] : undefined,
		mode: options.verify ? "verify" : "detect",
		timeoutMs: options.timeoutMs,
		signal: options.signal,
	});
}
