import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { runCommandTreeArgv } from "../../process-runner";
import type { CfdCapabilityReport, CfdDistributionFamily } from "../backend";

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_OUTPUT_LIMIT = 256 * 1024;
const MODEL_PROBE_TIMEOUT_MS = 120_000;
const MODEL_PROBE_OUTPUT_LIMIT = 1024 * 1024;
const SUPPORT_MANIFEST_REVISION = "none";

export interface OpenFOAMEnvironmentFacts {
	readonly activationScript: string;
	readonly project: string;
	readonly projectDir: string;
	readonly version: string;
	readonly tutorialsDir: string;
	readonly executablePaths: Readonly<Record<string, string>>;
}

export interface OpenFOAMCapabilityProbeResult {
	readonly executableProbePassed: boolean;
	readonly modelProbePassed: boolean;
	readonly unsupportedReasons: readonly string[];
	readonly solverFamilies?: readonly string[];
	readonly turbulenceModels?: readonly string[];
	readonly transitionModels?: readonly string[];
}

export interface OpenFOAMProbeHooks {
	readonly findActivationScript?: () => string | null;
	readonly inspectEnvironment?: (
		activationScript: string,
		signal?: AbortSignal,
	) => Promise<OpenFOAMEnvironmentFacts | null>;
	readonly runCapabilityProbe?: (
		facts: OpenFOAMEnvironmentFacts,
		signal?: AbortSignal,
	) => Promise<OpenFOAMCapabilityProbeResult>;
	readonly canonicalizePath?: (path: string) => string;
	readonly platform?: NodeJS.Platform;
	readonly architecture?: string;
}

const reportCache = new Map<string, CfdCapabilityReport>();

function children(root: string, pattern: RegExp): string[] {
	if (!existsSync(root)) return [];
	try {
		return readdirSync(root, { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && pattern.test(entry.name))
			.map((entry) => join(root, entry.name, "etc", "bashrc"))
			.filter(existsSync)
			.sort();
	} catch {
		return [];
	}
}

/** Locate known installation layouts without interpolating paths into shell text. */
export function findOpenFOAMActivationScript(): string | null {
	const configured = process.env.OPENFOAM_BASHRC;
	if (configured && existsSync(configured)) return configured;
	const candidates = [
		...children("/opt/OpenFOAM", /^OpenFOAM-/),
		...children("/opt", /^openfoam/i),
		...children("/usr/lib/openfoam", /^openfoam/i),
		...children("/usr/share", /^openfoam/i),
		...children(join(homedir(), "OpenFOAM"), /^OpenFOAM-/),
	];
	return candidates[0] ?? null;
}

const ENVIRONMENT_SCRIPT = `
source "$1" >/dev/null 2>&1 || exit 127
printf '%s\n' "$WM_PROJECT" "$WM_PROJECT_DIR" "$WM_PROJECT_VERSION" "$FOAM_TUTORIALS"
for command in foamRun blockMesh extrudeMesh foamDictionary foamToVTK paraview paraFoam; do
  path="$(command -v "$command" || true)"
  printf '%s\n' "$path"
done
`;

function parseEnvironment(activationScript: string, stdout: string): OpenFOAMEnvironmentFacts | null {
	const lines = stdout.split("\n");
	const project = lines[0]?.trim() ?? "";
	const projectDir = lines[1]?.trim() ?? "";
	const version = lines[2]?.trim() ?? "";
	const tutorialsDir = lines[3]?.trim() ?? "";
	const names = ["foamRun", "blockMesh", "extrudeMesh", "foamDictionary", "foamToVTK", "paraview", "paraFoam"];
	const executablePaths: Record<string, string> = {};
	for (let i = 0; i < names.length; i++) {
		const path = lines[i + 4]?.trim();
		if (path) executablePaths[names[i]] = path;
	}
	if (!version || !executablePaths.foamRun) return null;
	return Object.freeze({
		activationScript,
		project,
		projectDir,
		version,
		tutorialsDir,
		executablePaths: Object.freeze(executablePaths),
	});
}

async function inspectEnvironment(
	activationScript: string,
	signal?: AbortSignal,
): Promise<OpenFOAMEnvironmentFacts | null> {
	const result = await runCommandTreeArgv({
		args: ["bash", "-c", ENVIRONMENT_SCRIPT, "aerotui-openfoam-environment", activationScript],
		stdin: "ignore",
		timeout: PROBE_TIMEOUT_MS,
		maxOutputBytes: PROBE_OUTPUT_LIMIT,
		signal,
	});
	return result.success ? parseEnvironment(activationScript, result.stdout) : null;
}

export function inspectOpenFOAMEnvironmentSync(
	activationScript: string,
): OpenFOAMEnvironmentFacts | null {
	const result = spawnSync(
		"bash",
		["-c", ENVIRONMENT_SCRIPT, "aerotui-openfoam-environment", activationScript],
		{
			encoding: "utf-8",
			timeout: PROBE_TIMEOUT_MS,
			maxBuffer: PROBE_OUTPUT_LIMIT,
			shell: false,
		},
	);
	if (result.status !== 0 || result.error) return null;
	return parseEnvironment(activationScript, result.stdout ?? "");
}

export function detectOpenFOAMInstallationSync(): OpenFOAMEnvironmentFacts | null {
	const activationScript = findOpenFOAMActivationScript();
	return activationScript ? inspectOpenFOAMEnvironmentSync(activationScript) : null;
}

export function identifyOpenFOAMDistribution(facts: OpenFOAMEnvironmentFacts): CfdDistributionFamily {
	const version = facts.version.replace(/^v/i, "");
	if (/^\d{4}$/.test(version) || /^openfoam\d{4}$/i.test(basename(facts.projectDir))) {
		return "opencfd";
	}
	if (/^\d+$/.test(version)) return "foundation";
	return "unknown";
}

const EXECUTABLE_PROBE_SCRIPT = `
source "$1" >/dev/null 2>&1 || exit 127
exec "$2" -help
`;

const MODEL_PROBE_SCRIPT = `
source "$1" >/dev/null 2>&1 || exit 127
set -eu
tutorial="$2/fluid/aerofoilNACA0012Steady"
geometry="$2/resources/geometry/NACA0012.obj.gz"
case_dir="$3/case"
test -d "$tutorial"
test -f "$geometry"
mkdir -p "$case_dir/constant/geometry"
cp -R "$tutorial/." "$case_dir/"
cp "$geometry" "$case_dir/constant/geometry/"
foamDictionary -entry endTime -set 1 "$case_dir/system/controlDict" >/dev/null
cd "$case_dir"
blockMesh >/dev/null 2>&1
transformPoints "scale=(1 0 1)" >/dev/null 2>&1
extrudeMesh >/dev/null 2>&1
foamRun
`;

async function runCapabilityProbe(
	facts: OpenFOAMEnvironmentFacts,
	signal?: AbortSignal,
): Promise<OpenFOAMCapabilityProbeResult> {
	const result = await runCommandTreeArgv({
		args: [
			"bash",
			"-c",
			EXECUTABLE_PROBE_SCRIPT,
			"aerotui-openfoam-capability",
			facts.activationScript,
			facts.executablePaths.foamRun,
		],
		stdin: "ignore",
		timeout: PROBE_TIMEOUT_MS,
		maxOutputBytes: PROBE_OUTPUT_LIMIT,
		signal,
	});
	if (!result.success) {
		return {
			executableProbePassed: false,
			modelProbePassed: false,
			unsupportedReasons: ["foamRun executable probe failed"],
		};
	}
	const caseRoot = mkdtempSync(join(tmpdir(), "aerotui-openfoam-probe-"));
	let modelProbePassed = false;
	try {
		const modelResult = await runCommandTreeArgv({
			args: [
				"bash",
				"-c",
				MODEL_PROBE_SCRIPT,
				"aerotui-openfoam-model-probe",
				facts.activationScript,
				facts.tutorialsDir,
				caseRoot,
			],
			stdin: "ignore",
			timeout: MODEL_PROBE_TIMEOUT_MS,
			maxOutputBytes: MODEL_PROBE_OUTPUT_LIMIT,
			signal,
		});
		modelProbePassed = modelResult.success;
	} finally {
		rmSync(caseRoot, { recursive: true, force: true });
	}
	return {
		executableProbePassed: true,
		modelProbePassed,
		unsupportedReasons: modelProbePassed ? [] : ["kOmegaSST probe case failed"],
	};
}

function canonicalPath(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

function unsupportedReport(
	reason: string,
	platform: NodeJS.Platform,
	architecture: string,
): CfdCapabilityReport {
	return Object.freeze({
		backend: "openfoam",
		detected: false,
		available: false,
		distributionFamily: "unknown",
		version: null,
		executablePaths: Object.freeze({}),
		solverFamilies: Object.freeze([]),
		turbulenceModels: Object.freeze([]),
		transitionModels: Object.freeze([]),
		meshUtilities: Object.freeze([]),
		fieldConverters: Object.freeze([]),
		platform,
		architecture,
		support: "unsupported",
		testedVersionRange: null,
		supportManifestRevision: SUPPORT_MANIFEST_REVISION,
		unsupportedReasons: Object.freeze([reason]),
	});
}

export async function probeOpenFOAMCapabilities(
	hooks: OpenFOAMProbeHooks = {},
	signal?: AbortSignal,
): Promise<CfdCapabilityReport> {
	const platform = hooks.platform ?? process.platform;
	const architecture = hooks.architecture ?? process.arch;
	const activationScript = (hooks.findActivationScript ?? findOpenFOAMActivationScript)();
	if (!activationScript) {
		return unsupportedReport("OpenFOAM activation script was not found", platform, architecture);
	}
	const inspect = hooks.inspectEnvironment ?? inspectEnvironment;
	const facts = await inspect(activationScript, signal);
	if (!facts) {
		return unsupportedReport("OpenFOAM environment probe failed", platform, architecture);
	}
	const distributionFamily = identifyOpenFOAMDistribution(facts);
	const canonicalize = hooks.canonicalizePath ?? canonicalPath;
	const executable = canonicalize(facts.executablePaths.foamRun);
	const cacheKey = `${executable}\0${distributionFamily}\0${facts.version}`;
	const cached = reportCache.get(cacheKey);
	if (cached) return cached;

	const capability = await (hooks.runCapabilityProbe ?? runCapabilityProbe)(facts, signal);
	const reasons = [...capability.unsupportedReasons];
	if (!capability.executableProbePassed && !reasons.includes("foamRun executable probe failed")) {
		reasons.push("foamRun executable probe failed");
	}
	if (!capability.modelProbePassed && !reasons.some((reason) => reason.includes("probe"))) {
		reasons.push("kOmegaSST execution probe failed");
	}
	const support =
		capability.executableProbePassed && capability.modelProbePassed
			? "diagnostic-only"
			: "unsupported";
	if (support === "diagnostic-only") {
		reasons.push("No qualified support-manifest entry exists for this installation");
	}
	const executablePaths: Readonly<Record<string, string>> = Object.freeze({
		...facts.executablePaths,
		foamRun: executable,
	});
	const report: CfdCapabilityReport = Object.freeze({
		backend: "openfoam",
		detected: true,
		available: capability.executableProbePassed,
		distributionFamily,
		version: facts.version,
		executablePaths,
		solverFamilies: Object.freeze([
			...(capability.solverFamilies ?? (capability.executableProbePassed ? ["foamRun"] : [])),
		]),
		turbulenceModels: Object.freeze([
			...(capability.turbulenceModels ?? (capability.modelProbePassed ? ["kOmegaSST"] : [])),
		]),
		transitionModels: Object.freeze([...(capability.transitionModels ?? [])]),
		meshUtilities: Object.freeze(
			["blockMesh", "extrudeMesh"].filter((name) => executablePaths[name] !== undefined),
		),
		fieldConverters: Object.freeze(
			["foamToVTK", "paraview", "paraFoam"].filter((name) => executablePaths[name] !== undefined),
		),
		platform,
		architecture,
		support,
		testedVersionRange: null,
		supportManifestRevision: SUPPORT_MANIFEST_REVISION,
		unsupportedReasons: Object.freeze(reasons),
		activationScript: facts.activationScript,
		tutorialsDir: facts.tutorialsDir,
	});
	reportCache.set(cacheKey, report);
	return report;
}

export function clearOpenFOAMProbeCacheForTests(): void {
	reportCache.clear();
}
