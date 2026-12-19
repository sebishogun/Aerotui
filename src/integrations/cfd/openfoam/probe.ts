import { constants, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, open, readdir, rm, stat } from "node:fs/promises";
import { openFOAMDetectionFingerprint, openFOAMSetupKey, detectCachedOpenFOAMInstallation } from "./detection-cache";
import { resolveOpenFOAMSelection, resolveOpenFOAMSelectionSync, selectedOpenFOAMFacts, selectedOpenFOAMFactsSync } from "./selection";
import { runCommandTreeArgv } from "../../process-runner";
import { parseForceCoeffText } from "../../openfoam/parser";
import type { CfdCapabilityReport, CfdDistributionFamily } from "../backend";
import { CfdError } from "../errors";
import { convertGmshToOpenFoam } from "../mesh/convert";
import { generateGmshAirfoilMesh } from "../mesh/gmsh";
import type { CfdArgvRunner } from "../mesh/types";
import {
	loadBundledSupportManifest,
	resolveBundledCfdManifestSupport,
	type CfdManifestQuery,
	type ResolvedCfdManifestSupport,
} from "../qualification/manifest";
import { createCfdRequest } from "../types";
import {
	createOpenFOAMLowSpeedCaseDefinition,
	renderOpenFOAMLowSpeedCase,
	writeOpenFOAMLowSpeedCase,
} from "./case";
import { createActivatedOpenFOAMRunner, withOpenFOAMCasePath } from "./command";
import { requireFinalFieldSnapshot, discoverOwnedFieldArtifacts, openFOAMFieldArguments, inspectOpenFOAMFieldArtifacts, type OpenFOAMFieldEvidence } from "./field-artifacts";
import {
	OPENFOAM_LOW_SPEED_STEADY_PRESET,
	type SupportedOpenFOAMDistribution,
} from "./presets";

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_OUTPUT_LIMIT = 256 * 1024;
const MODEL_PROBE_TIMEOUT_MS = 120_000;
const MODEL_PROBE_OUTPUT_LIMIT = 1024 * 1024;
const SUPPORT_MANIFEST_REVISION = loadBundledSupportManifest().revision;

type OpenFOAMSupportResolver = (
	query: CfdManifestQuery,
) => Promise<ResolvedCfdManifestSupport>;

export interface OpenFOAMEnvironmentFacts {
	readonly activationScript: string;
	readonly project: string;
	readonly projectDir: string;
	readonly version: string;
	readonly tutorialsDir: string;
	readonly siteDir?: string;
	readonly executablePaths: Readonly<Record<string, string>>;
}

export interface OpenFOAMCapabilityProbeResult {
	readonly executableProbePassed: boolean;
	readonly modelProbePassed: boolean;
	readonly unsupportedReasons: readonly string[];
	readonly solverFamilies?: readonly string[];
	readonly turbulenceModels?: readonly string[];
	readonly transitionModels?: readonly string[];
	/** One finite owned solve step; this is operation evidence, not convergence. */
	readonly modelEvidence?: Readonly<{ iterations: number; CL: number; CD: number; CM: number }>;
	readonly fieldExportPassed?: boolean;
	readonly fieldEvidence?: OpenFOAMFieldEvidence;
	readonly fieldError?: string;
}

export interface OpenFOAMProbeHooks {
	readonly findActivationScript?: () => string | null | Promise<string | null>;
	readonly inspectEnvironment?: (
		activationScript: string,
		signal?: AbortSignal,
	) => Promise<OpenFOAMEnvironmentFacts | null>;
	readonly runCapabilityProbe?: (
		facts: OpenFOAMEnvironmentFacts,
		signal?: AbortSignal,
	) => Promise<OpenFOAMCapabilityProbeResult>;
	readonly canonicalizePath?: (path: string) => string;
	readonly resolveSupport?: OpenFOAMSupportResolver;
	readonly platform?: NodeJS.Platform;
	readonly architecture?: string;
}

export interface OpenFOAMOwnedCapabilityProbeOptions {
	readonly run?: CfdArgvRunner;
	readonly signal?: AbortSignal;
	readonly temporaryRoot?: string;
	readonly verifyFields?: boolean;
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
	const selected = resolveOpenFOAMSelectionSync();
	if (selected.error) return null;
	if (selected.active) return selected.active.activation.realPath;
	const configured = process.env.OPENFOAM_BASHRC;
	if (configured) return existsSync(configured) ? resolve(configured) : null;
	const candidates = [
		...children("/opt/OpenFOAM", /^OpenFOAM-/),
		...children("/opt", /^openfoam/i),
		...children("/usr/lib/openfoam", /^openfoam/i),
		...children("/usr/share", /^openfoam/i),
		...children(join(homedir(), "OpenFOAM"), /^OpenFOAM-/),
	];
	return candidates[0] ?? null;
}

/** Routine discovery does no synchronous filesystem or solver work. */
export async function findOpenFOAMActivationScriptAsync(signal?: AbortSignal): Promise<string | null> {
	const selected = await resolveOpenFOAMSelection(undefined, signal);
	if (selected.error) return null;
	if (selected.active) return selected.active.activation.realPath;
	if (signal?.aborted) return null;
	const isFile = async (path: string): Promise<boolean> => {
		try { return (await stat(path)).isFile(); } catch { return false; }
	};
	const configured = process.env.OPENFOAM_BASHRC;
	if (configured) return await isFile(configured) && !signal?.aborted ? resolve(configured) : null;
	const roots: readonly [string, RegExp][] = [
		["/opt/OpenFOAM", /^OpenFOAM-/], ["/opt", /^openfoam/i],
		["/usr/lib/openfoam", /^openfoam/i], ["/usr/share", /^openfoam/i],
		[join(homedir(), "OpenFOAM"), /^OpenFOAM-/],
	];
	const candidates = (await Promise.all(roots.map(async ([root, pattern]) => {
		try {
			return (await readdir(root, { withFileTypes: true }))
				.filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && pattern.test(entry.name))
				.map((entry) => join(root, entry.name, "etc", "bashrc")).sort();
		} catch { return []; }
	}))).flat();
	const present = await Promise.all(candidates.map(isFile));
	return signal?.aborted ? null : candidates.find((_, index) => present[index]) ?? null;
}

/** Installed environment only; execution/qualification remains an explicit probe. */
export async function detectOpenFOAMInstallationAsync(signal?: AbortSignal): Promise<OpenFOAMEnvironmentFacts | null> {
	const activation = await findOpenFOAMActivationScriptAsync(signal);
	return activation ? inspectOpenFOAMEnvironment(activation, signal) : null;
}

const ENVIRONMENT_SCRIPT = `
source "$1" >/dev/null 2>&1 || exit 127
printf '%s\n' "$WM_PROJECT" "$WM_PROJECT_DIR" "$WM_PROJECT_VERSION" "$FOAM_TUTORIALS"
for command in foamRun simpleFoam rhoSimpleFoam pimpleFoam potentialFoam gmsh gmshToFoam checkMesh foamPostProcess foamToVTK paraview paraFoam; do
  path="$(command -v "$command" || true)"
  printf '%s\n' "$path"
done
printf '%s\n' "$WM_PROJECT_SITE"
`;

function parseEnvironment(activationScript: string, stdout: string): OpenFOAMEnvironmentFacts | null {
	const lines = stdout.split("\n");
	const project = lines[0]?.trim() ?? "";
	const projectDir = lines[1]?.trim() ?? "";
	const version = lines[2]?.trim() ?? "";
	const tutorialsDir = lines[3]?.trim() ?? "";
	const names = [
		"foamRun",
		"simpleFoam",
		"rhoSimpleFoam",
		"pimpleFoam",
		"potentialFoam",
		"gmsh",
		"gmshToFoam",
		"checkMesh",
		"foamPostProcess",
		"foamToVTK",
		"paraview",
		"paraFoam",
	];
	const executablePaths: Record<string, string> = {};
	for (let i = 0; i < names.length; i++) {
		const path = lines[i + 4]?.trim();
		if (path) executablePaths[names[i]] = path;
	}
	if (!version || (!executablePaths.foamRun && !executablePaths.simpleFoam)) return null;
	return Object.freeze({
		activationScript,
		project,
		projectDir,
		version,
		tutorialsDir,
		siteDir: lines[names.length + 4]?.trim() || undefined,
		executablePaths: Object.freeze(executablePaths),
	});
}

export async function inspectOpenFOAMEnvironmentRaw(
	activationScript: string,
	signal?: AbortSignal,
	run: CfdArgvRunner = runCommandTreeArgv,
): Promise<OpenFOAMEnvironmentFacts | null> {
	const result = await run({
		args: ["bash", "-c", ENVIRONMENT_SCRIPT, "aerotui-openfoam-environment", activationScript],
		stdin: "ignore",
		timeout: PROBE_TIMEOUT_MS,
		maxOutputBytes: PROBE_OUTPUT_LIMIT,
		signal,
	});
	return result.success ? parseEnvironment(activationScript, result.stdout) : null;
}

export async function inspectOpenFOAMEnvironment(activationScript: string, signal?: AbortSignal): Promise<OpenFOAMEnvironmentFacts | null> {
	const facts = await inspectOpenFOAMEnvironmentRaw(activationScript, signal);
	return facts ? selectedOpenFOAMFacts(facts, signal) : null;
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
	const facts = parseEnvironment(activationScript, result.stdout ?? "");
	return facts ? selectedOpenFOAMFactsSync(facts) : null;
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

const TUTORIAL_MODEL_PROBE_SCRIPT = `
source "$1" >/dev/null 2>&1 || exit 127
set -eu
tutorial="$2/fluid/aerofoilNACA0012Steady"
geometry="$2/resources/geometry/NACA0012.obj.gz"
case_dir="$3"
test -d "$tutorial"
test -f "$geometry"
mkdir -p "$case_dir/constant/geometry"
cp -R "$tutorial/." "$case_dir/"
cp "$geometry" "$case_dir/constant/geometry/"
foamDictionary -case "$case_dir" -entry endTime -set 1 "$case_dir/system/controlDict" >/dev/null
blockMesh -case "$case_dir" >/dev/null 2>&1
transformPoints -case "$case_dir" "scale=(1 0 1)" >/dev/null 2>&1
extrudeMesh -case "$case_dir" >/dev/null 2>&1
foamRun -case "$case_dir"
`;

export async function runOpenFOAMTutorialCapabilityProbe(
	facts: OpenFOAMEnvironmentFacts,
	options: OpenFOAMOwnedCapabilityProbeOptions = {},
): Promise<OpenFOAMCapabilityProbeResult> {
	const solverExecutable = facts.executablePaths.foamRun;
	if (identifyOpenFOAMDistribution(facts) !== "foundation" || !solverExecutable) {
		return {
			executableProbePassed: false,
			modelProbePassed: false,
			unsupportedReasons: ["Foundation foamRun executable was not found"],
		};
	}
	const run = options.run ?? runCommandTreeArgv;
	const executableResult = await run({
		args: [
			"bash",
			"-c",
			EXECUTABLE_PROBE_SCRIPT,
			"aerotui-openfoam-tutorial-capability",
			facts.activationScript,
			solverExecutable,
		],
		stdin: "ignore",
		timeout: PROBE_TIMEOUT_MS,
		maxOutputBytes: PROBE_OUTPUT_LIMIT,
		signal: options.signal,
	});
	if (!executableResult.success) {
		return {
			executableProbePassed: false,
			modelProbePassed: false,
			unsupportedReasons: ["foamRun executable probe failed"],
		};
	}
	if (!facts.tutorialsDir) {
		return {
			executableProbePassed: true,
			modelProbePassed: false,
			unsupportedReasons: ["OpenFOAM tutorials directory was not found"],
		};
	}

	let caseRoot = "";
	try {
		if (options.temporaryRoot) {
			mkdirSync(options.temporaryRoot, { mode: 0o700 });
			caseRoot = options.temporaryRoot;
		} else {
			caseRoot = mkdtempSync(join(tmpdir(), "aerotui-openfoam-tutorial-probe-"));
		}
		const caseDir = join(caseRoot, "case");
		await mkdir(caseDir);
		const modelResult = await withOpenFOAMCasePath(caseDir, ({ casePath, cwd }) => run({
			args: [
				"bash",
				"-c",
				TUTORIAL_MODEL_PROBE_SCRIPT,
				"aerotui-openfoam-tutorial-model",
				facts.activationScript,
				facts.tutorialsDir,
				casePath,
			],
			cwd,
			stdin: "ignore",
			timeout: MODEL_PROBE_TIMEOUT_MS,
			maxOutputBytes: MODEL_PROBE_OUTPUT_LIMIT,
			signal: options.signal,
		}), options.signal);
		const passed = modelResult.success;
		return {
			executableProbePassed: true,
			modelProbePassed: passed,
			unsupportedReasons: passed ? [] : ["kOmegaSST tutorial probe case failed"],
			...(passed
				? {
					solverFamilies: ["foamRun"],
					turbulenceModels: ["kOmegaSST"],
					transitionModels: [],
				}
				: {}),
		};
	} finally {
		if (caseRoot) rmSync(caseRoot, { recursive: true, force: true });
	}
}

async function readOwnedProbeEvidence(caseDir: string): Promise<NonNullable<OpenFOAMCapabilityProbeResult["modelEvidence"]>> {
	for (const filename of ["coefficient.dat", "forceCoeffs.dat"]) {
		let file: Awaited<ReturnType<typeof open>>;
		try { file = await open(join(caseDir, "postProcessing", "forceCoefficients", "0", filename), constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0)); }
		catch (error) {
			if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") continue;
			throw new Error("Owned probe coefficient output could not be opened");
		}
		try {
			const info = await file.stat();
			const maximum = 64 * 1024;
			if (!info.isFile() || info.size > maximum) throw new Error("Owned probe coefficient output exceeds its file limit");
			const buffer = Buffer.alloc(maximum + 1);
			const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
			if (bytesRead > maximum) throw new Error("Owned probe coefficient output exceeds its byte limit");
			const result = parseForceCoeffText(buffer.subarray(0, bytesRead).toString("utf8"));
			const samples = result.history.map(sample => sample.iter);
			if (result.iterations !== 1 || samples.some(value => value !== 0 && value !== 1) || new Set(samples).size !== samples.length) throw new Error("Owned probe did not produce the requested iteration");
			return Object.freeze({ iterations: 1, CL: result.Cl, CD: result.Cd, CM: result.Cm });
		} finally { await file.close(); }
	}
	throw new Error("Owned probe coefficient output is missing");
}

export function createOwnedOpenFOAMProbeRequest(verifyFields = false) {
	return createCfdRequest({
		geometry: {
			name: "NACA 0012 capability probe",
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.03, 0.05, 0.04, 0, -0.04, -0.05, -0.03, 0],
		},
		alpha: 0,
		reynolds: 1_000_000,
		mach: 0.05,
		preset: "low-speed-steady",
		mesh: "coarse",
		backend: "openfoam",
		iterations: 1,
		fieldExport: verifyFields ? { surface: true, volume: true, fields: ["p", "U"] } : { surface: false, volume: false, fields: [] },
	});
}

export async function runOpenFOAMOwnedCapabilityProbe(
	facts: OpenFOAMEnvironmentFacts,
	options: OpenFOAMOwnedCapabilityProbeOptions = {},
): Promise<OpenFOAMCapabilityProbeResult> {
	const family = identifyOpenFOAMDistribution(facts);
	if (family !== "foundation" && family !== "opencfd") {
		return {
			executableProbePassed: false,
			modelProbePassed: false,
			unsupportedReasons: ["OpenFOAM distribution family is unsupported"],
		};
	}
	const familyPreset = OPENFOAM_LOW_SPEED_STEADY_PRESET.families[family];
	const solverExecutable = facts.executablePaths[familyPreset.executableName];
	if (!solverExecutable) {
		return {
			executableProbePassed: false,
			modelProbePassed: false,
			unsupportedReasons: [`${familyPreset.executableName} executable was not found`],
		};
	}
	const run = options.run ?? runCommandTreeArgv;
	const openfoamRun = createActivatedOpenFOAMRunner(run, facts.activationScript);
	const executableResult = await openfoamRun({
		args: [solverExecutable, "-help"],
		stdin: "ignore",
		timeout: PROBE_TIMEOUT_MS,
		maxOutputBytes: PROBE_OUTPUT_LIMIT,
		signal: options.signal,
	});
	if (!executableResult.success) {
		return {
			executableProbePassed: false,
			modelProbePassed: false,
			unsupportedReasons: [`${familyPreset.executableName} executable probe failed`],
		};
	}
	// The owned mesh is generated in-process; only OpenFOAM's reader and checker are needed.
	for (const dependency of ["gmshToFoam", "checkMesh"] as const) {
		if (!facts.executablePaths[dependency]) {
			return {
				executableProbePassed: true,
				modelProbePassed: false,
				unsupportedReasons: [`${dependency} executable was not found`],
			};
		}
	}

	let caseRoot = "";
	try {
		if (options.temporaryRoot) {
			await mkdir(options.temporaryRoot, { mode: 0o700 });
			caseRoot = options.temporaryRoot;
		} else {
			caseRoot = await mkdtemp(join(tmpdir(), "aerotui-openfoam-probe-"));
		}
		const caseDir = join(caseRoot, "case");
		const request = createOwnedOpenFOAMProbeRequest(!!options.verifyFields);
		const definition = createOpenFOAMLowSpeedCaseDefinition(
			request,
			family as SupportedOpenFOAMDistribution,
		);
		await writeOpenFOAMLowSpeedCase(caseDir, renderOpenFOAMLowSpeedCase(definition));
		const generated = await generateGmshAirfoilMesh({
			caseDir,
			geometry: request.geometry,
			preset: request.mesh,
			signal: options.signal,
		});
		await convertGmshToOpenFoam({
			sourceMeshPath: generated.meshPath,
			caseDir,
			source: generated.metadata,
			gmshToFoamExecutable: facts.executablePaths.gmshToFoam,
			checkMeshExecutable: facts.executablePaths.checkMesh,
			run: openfoamRun,
			signal: options.signal,
			timeoutMs: MODEL_PROBE_TIMEOUT_MS,
			maximumOutputBytes: MODEL_PROBE_OUTPUT_LIMIT,
			patchTypes: Object.freeze({
				farfield: "patch",
				"airfoil-wall": "wall",
				front: "empty",
				back: "empty",
			}),
		});
		const modelResult = await openfoamRun({
			args: [solverExecutable],
			cwd: caseDir,
			stdin: "ignore",
			timeout: MODEL_PROBE_TIMEOUT_MS,
			maxOutputBytes: MODEL_PROBE_OUTPUT_LIMIT,
			signal: options.signal,
		});
		const modelEvidence = modelResult.success && !options.signal?.aborted ? await readOwnedProbeEvidence(caseDir) : undefined;
		const passed = modelResult.success && modelEvidence !== undefined && !options.signal?.aborted;
		let fieldEvidence: OpenFOAMFieldEvidence | undefined, fieldError: string | undefined;
		if (passed && options.verifyFields) {
			try {
				const converter = facts.executablePaths.foamToVTK;
				if (!converter) throw new CfdError("missing-dependency", "foamToVTK is missing from the selected environment");
				await requireFinalFieldSnapshot(caseDir, 1);
				const exported = await openfoamRun({ args: openFOAMFieldArguments(converter, family, 1, request.fieldExport.fields),
					cwd: caseDir, stdin: "ignore", timeout: 30_000, maxOutputBytes: MODEL_PROBE_OUTPUT_LIMIT, signal: options.signal });
				if (!exported.success) throw new CfdError("field-conversion-failure", "Owned field conversion did not complete");
				fieldEvidence = await inspectOpenFOAMFieldArtifacts(await discoverOwnedFieldArtifacts(caseDir, request, family), 1, options.signal, family);
			} catch (cause) {
				fieldError = cause instanceof CfdError ? cause.message : "Owned field output could not be verified";
			}
		}
		return {
			executableProbePassed: true,
			modelProbePassed: passed,
			unsupportedReasons: passed ? [] : ["SpalartAllmaras owned probe case failed"],
			...(options.verifyFields ? { fieldExportPassed: !!fieldEvidence && !options.signal?.aborted, fieldEvidence, fieldError } : {}),
			...(passed
				? {
					solverFamilies: [familyPreset.solverFamily],
					turbulenceModels: [OPENFOAM_LOW_SPEED_STEADY_PRESET.turbulenceModel],
					transitionModels: [],
					modelEvidence,
				}
				: {}),
		};
	} catch (cause) {
		return {
			executableProbePassed: true,
			modelProbePassed: false,
			unsupportedReasons: [cause instanceof CfdError
				? `OpenFOAM owned case ${cause.code}: ${cause.message}`
				: "SpalartAllmaras owned probe case failed"],
		};
	} finally {
		if (caseRoot) await rm(caseRoot, { recursive: true, force: true });
	}
}

async function runCapabilityProbe(
	facts: OpenFOAMEnvironmentFacts,
	signal?: AbortSignal,
): Promise<OpenFOAMCapabilityProbeResult> {
	return runOpenFOAMOwnedCapabilityProbe(facts, { signal });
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
	const setupKey = await openFOAMSetupKey();
	const platform = hooks.platform ?? process.platform;
	const architecture = hooks.architecture ?? process.arch;
	const activationScript = await (hooks.findActivationScript ?? (() => findOpenFOAMActivationScriptAsync(signal)))();
	if (!activationScript) {
		return unsupportedReport("OpenFOAM activation script was not found", platform, architecture);
	}
	const inspect = hooks.inspectEnvironment ?? inspectOpenFOAMEnvironment;
	const facts = hooks.findActivationScript || hooks.inspectEnvironment
		? await inspect(activationScript, signal) : await detectCachedOpenFOAMInstallation(signal);
	if (!facts) {
		return unsupportedReport("OpenFOAM environment probe failed", platform, architecture);
	}
	const distributionFamily = identifyOpenFOAMDistribution(facts);
	const solverName = distributionFamily === "opencfd" ? "simpleFoam" : "foamRun";
	const canonicalize = hooks.canonicalizePath ?? canonicalPath;
	const solverExecutable =
		facts.executablePaths[solverName];
	if (!solverExecutable) {
		return unsupportedReport(
			`OpenFOAM ${distributionFamily} solver executable was not found`,
			platform,
			architecture,
		);
	}
	const executable = canonicalize(solverExecutable);
	const fingerprint = await openFOAMDetectionFingerprint(facts);
	const cacheKey = `${setupKey}\0${fingerprint}\0${executable}\0${distributionFamily}\0${facts.version}\0${platform}\0${architecture}`;
	if (setupKey !== await openFOAMSetupKey()) return unsupportedReport("OpenFOAM setup changed during the check; check again", platform, architecture);
	const cached = reportCache.get(cacheKey);
	if (cached) return cached;

	const capability = await (hooks.runCapabilityProbe ?? runCapabilityProbe)(facts, signal);
	const reasons = [...capability.unsupportedReasons];
	const executableProbeReason = `${solverName} executable probe failed`;
	if (!capability.executableProbePassed && !reasons.includes(executableProbeReason)) {
		reasons.push(executableProbeReason);
	}
	if (!capability.modelProbePassed && !reasons.some((reason) => reason.includes("probe"))) {
		reasons.push("SpalartAllmaras execution probe failed");
	}
	let resolvedSupport: ResolvedCfdManifestSupport = {
		support: "unsupported",
		testedVersionRange: null,
		manifestRevision: SUPPORT_MANIFEST_REVISION,
		reasons: [],
	};
	if (capability.executableProbePassed && capability.modelProbePassed) {
		try {
			resolvedSupport = await (hooks.resolveSupport ?? resolveBundledCfdManifestSupport)({
				backend: "openfoam",
				distributionFamily,
				backendVersion: facts.version,
				platform,
				architecture,
				preset: "low-speed-steady",
			});
		} catch {
			resolvedSupport = {
				support: "unsupported",
				testedVersionRange: null,
				manifestRevision: "invalid",
				reasons: ["Support manifest resolution failed"],
			};
		}
	}
	reasons.push(...resolvedSupport.reasons);
	const executablePaths: Readonly<Record<string, string>> = Object.freeze({
		...facts.executablePaths,
		[solverName]: executable,
	});
	const defaultSolverFamily =
		distributionFamily === "opencfd" ? "simpleFoam" : "incompressibleFluid";
	const report: CfdCapabilityReport = Object.freeze({
		backend: "openfoam",
		detected: true,
		available: capability.executableProbePassed,
		distributionFamily,
		version: facts.version,
		executablePaths,
		solverFamilies: Object.freeze([
			...(capability.solverFamilies
				?? (capability.modelProbePassed ? [defaultSolverFamily] : [])),
		]),
		turbulenceModels: Object.freeze([
			...(capability.turbulenceModels ?? (capability.modelProbePassed ? ["SpalartAllmaras"] : [])),
		]),
		transitionModels: Object.freeze([...(capability.transitionModels ?? [])]),
		meshUtilities: Object.freeze(
			["gmshToFoam", "checkMesh"].filter((name) => executablePaths[name] !== undefined),
		),
		fieldConverters: Object.freeze(
			["foamToVTK", "paraview", "paraFoam"].filter((name) => executablePaths[name] !== undefined),
		),
		platform,
		architecture,
		support: resolvedSupport.support,
		testedVersionRange: resolvedSupport.testedVersionRange,
		supportManifestRevision: resolvedSupport.manifestRevision,
		unsupportedReasons: Object.freeze(reasons),
		activationScript: facts.activationScript,
		tutorialsDir: facts.tutorialsDir,
	});
	if (setupKey !== await openFOAMSetupKey() || fingerprint !== await openFOAMDetectionFingerprint(facts)) {
		return unsupportedReport("OpenFOAM setup changed during the check; check again", platform, architecture);
	}
	if (reportCache.size >= 64) reportCache.delete(reportCache.keys().next().value!);
	reportCache.set(cacheKey, report);
	return report;
}

export async function probeOpenFOAMTutorialCapabilities(
	hooks: OpenFOAMProbeHooks = {},
	signal?: AbortSignal,
): Promise<CfdCapabilityReport> {
	const setupKey = await openFOAMSetupKey();
	const platform = hooks.platform ?? process.platform;
	const architecture = hooks.architecture ?? process.arch;
	const activationScript = await (hooks.findActivationScript ?? (() => findOpenFOAMActivationScriptAsync(signal)))();
	if (!activationScript) {
		return unsupportedReport("OpenFOAM activation script was not found", platform, architecture);
	}
	const inspect = hooks.inspectEnvironment ?? inspectOpenFOAMEnvironment;
	const facts = hooks.findActivationScript || hooks.inspectEnvironment
		? await inspect(activationScript, signal) : await detectCachedOpenFOAMInstallation(signal);
	if (!facts) {
		return unsupportedReport("OpenFOAM environment probe failed", platform, architecture);
	}
	const distributionFamily = identifyOpenFOAMDistribution(facts);
	const solverExecutable = facts.executablePaths.foamRun;
	if (distributionFamily !== "foundation" || !solverExecutable) {
		return unsupportedReport(
			"The OpenFOAM tutorial diagnostic requires Foundation foamRun",
			platform,
			architecture,
		);
	}
	const canonicalize = hooks.canonicalizePath ?? canonicalPath;
	const executable = canonicalize(solverExecutable);
	const fingerprint = await openFOAMDetectionFingerprint(facts);
	const cacheKey = `tutorial\0${setupKey}\0${fingerprint}\0${executable}\0${facts.version}\0${platform}\0${architecture}`;
	if (setupKey !== await openFOAMSetupKey()) return unsupportedReport("OpenFOAM setup changed during the check; check again", platform, architecture);
	const cached = reportCache.get(cacheKey);
	if (cached) return cached;

	const capability = await (
		hooks.runCapabilityProbe
		?? ((environment, abortSignal) =>
			runOpenFOAMTutorialCapabilityProbe(environment, { signal: abortSignal }))
	)(facts, signal);
	const reasons = [...capability.unsupportedReasons];
	if (!capability.executableProbePassed && !reasons.some((reason) => reason.includes("executable probe"))) {
		reasons.push("foamRun executable probe failed");
	}
	if (!capability.modelProbePassed && !reasons.some((reason) => reason.includes("probe"))) {
		reasons.push("kOmegaSST tutorial execution probe failed");
	}
	const support =
		capability.executableProbePassed && capability.modelProbePassed
			? "diagnostic-only"
			: "unsupported";
	if (support === "diagnostic-only") {
		reasons.push("The installed tutorial is a compatibility diagnostic, not a qualified preset");
	}
	const report: CfdCapabilityReport = Object.freeze({
		backend: "openfoam",
		detected: true,
		available: capability.executableProbePassed,
		distributionFamily,
		version: facts.version,
		executablePaths: Object.freeze({ ...facts.executablePaths, foamRun: executable }),
		solverFamilies: Object.freeze([
			...(capability.solverFamilies ?? (capability.modelProbePassed ? ["foamRun"] : [])),
		]),
		turbulenceModels: Object.freeze([
			...(capability.turbulenceModels ?? (capability.modelProbePassed ? ["kOmegaSST"] : [])),
		]),
		transitionModels: Object.freeze([...(capability.transitionModels ?? [])]),
		meshUtilities: Object.freeze(
			capability.modelProbePassed ? ["blockMesh", "extrudeMesh"] : [],
		),
		fieldConverters: Object.freeze(
			["foamToVTK", "paraview", "paraFoam"].filter(
				(name) => facts.executablePaths[name] !== undefined,
			),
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
	if (setupKey !== await openFOAMSetupKey() || fingerprint !== await openFOAMDetectionFingerprint(facts)) {
		return unsupportedReport("OpenFOAM setup changed during the check; check again", platform, architecture);
	}
	if (reportCache.size >= 64) reportCache.delete(reportCache.keys().next().value!);
	reportCache.set(cacheKey, report);
	return report;
}

export function clearOpenFOAMProbeCacheForTests(): void {
	reportCache.clear();
}
