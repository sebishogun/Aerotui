/**
 * OpenFOAM integration — tutorial-based steady RANS diagnostics for airfoils.
 *
 * AeroTUI doesn't install or manage OpenFOAM; it DETECTS an existing install
 * (the `etc/bashrc` that activates it) and drives the bundled
 * `aerofoilNACA0012Steady` tutorial: clone it into a collision-safe per-run
 * case directory, set the two clean knobs the case exposes (`angleOfAttack`,
 * freestream `speed`) plus the viscosity for the target Reynolds number, run
 * `blockMesh → extrudeMesh → foamRun`, stream the solver residuals (the
 * "terminal as viewer"), and parse Cl/Cd/Cm from the `forceCoeffsCompressible`
 * function object.
 *
 * The retained Foundation tutorial solves a perfect-gas energy equation and is
 * therefore a low-Mach compressible case. Its public Mach=0 is a request
 * sentinel; actual Mach follows the configured speed. A finite nonzero
 * requested Mach is not accepted by this tutorial path.
 *
 * Phase 1 is the NACA 0012 case (the tutorial's projection mesh). Arbitrary
 * airfoils (coords → OBJ → mesh) are Phase 2.
 */
import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { AeroResult, Airfoil, Polar } from "../../core/types";
import { getDataDir } from "../../core/paths";
import {
	CASE_MARKER_FILE,
	createCfdCaseStore,
	RETAINED_CASE_COUNT,
	RETAINED_CASE_MAX_AGE_MS,
	type CfdCaseStore,
} from "../cfd/case-store";
import type { CfdGeometrySnapshot, CfdReferenceValues } from "../cfd/types";
import { runCommandTreeArgv, type RunCommandTreeArgvOptions } from "../process-runner";
import type { CfdConvergenceEvidence } from "../cfd/convergence";
import { evaluateOpenFOAMTutorialConvergence, getOpenFOAMTutorialConvergencePolicy } from "./convergence";
import { CfdError } from "../cfd/errors";
import { withOpenFOAMCasePath } from "../cfd/openfoam/command";
import { canonicalizeCfdGeometry } from "../cfd/geometry";
import {
	createOpenFOAMTutorialResultMetadata,
	type OpenFOAMTutorialResultMetadata,
} from "../cfd/openfoam/physical-contract";
import { detectCachedOpenFOAMInstallation, invalidateOpenFOAMDetection } from "../cfd/openfoam/detection-cache";
import {
	clearOpenFOAMProbeCacheForTests,
	detectOpenFOAMInstallationSync,
} from "../cfd/openfoam/probe";
import {
	type GlyphOptions,
	type StreamlineOptions,
	type VizMesh,
	buildGlyphs,
	buildStreamlines,
} from "./field-viz";
import {
	createOpenFoamResidualHistoryTracker,
	type OpenFoamResidualSample,
	parseForceCoeffText,
	type ParsedOpenFoamForces,
} from "./parser";

export { parseForceCoeffText } from "./parser";
export { CASE_MARKER_FILE, RETAINED_CASE_COUNT, RETAINED_CASE_MAX_AGE_MS };

/** Default steady iteration cap matching upstream aerofoilNACA0012Steady (early-stopped by residualControl). */
export const DEFAULT_TUTORIAL_ITERATIONS = 5000;

export interface OpenFOAMStatus {
	available: boolean;
	version: string | null;
	/** the etc/bashrc that activates the environment */
	bashrc: string | null;
	/** $FOAM_TUTORIALS once sourced */
	tutorialsDir: string | null;
	/** ParaView is available to open a case (the built-in OpenFOAM viewer) */
	paraviewAvailable: boolean;
}

export interface OpenFOAMRunInstallation {
	readonly version: string | null;
	readonly bashrc: string;
	readonly tutorialsDir: string;
}

export interface FoamRunOptions {
	/** angle of attack, degrees */
	alpha: number;
	/** Reynolds number (chord = 1) */
	reynolds: number;
	/**
	 * Low-speed request sentinel. Only 0 (or absent) is accepted by this API;
	 * the tutorial itself is low-Mach compressible and its
	 * actual Mach follows freestreamSpeed.
	 */
	Mach?: number;
	/** solver iterations (steady); default 5000 (matching upstream tutorial, with residualControl early stop) */
	iterations?: number;
	/**
	 * Continue an existing caller-owned OpenFOAM tutorial case from `latestTime`
	 * up to `iterations` instead of wiping and re-meshing (recovery path when a
	 * previous lower-iteration run stopped short of convergence, #399).
	 */
	continueFromLatest?: boolean;
	/**
	 * Case working directory. Default: a collision-safe per-run directory under
	 * <dataDir>/openfoam/runs (each call gets its own; concurrent runs never
	 * share or clobber each other). An explicit caller-supplied dir keeps
	 * caller-owned semantics — it is refused (not wiped) when non-empty and not
	 * already an OpenFOAM case.
	 */
	caseDir?: string;
	/** Neutral request reference values; this tutorial currently accepts its unit defaults only. */
	reference?: CfdReferenceValues;
	/** Exact probed installation selected by the neutral backend. */
	installation?: OpenFOAMRunInstallation;
	/** Canonical neutral geometry snapshot; bypasses repeated normalization. */
	geometrySnapshot?: CfdGeometrySnapshot;
	/**
	 * Airfoil to mesh. Omit for NACA 0012 (the bundled geometry). When given, its
	 * coordinates are turned into a triSurface the case projects onto, so any
	 * airfoil can be run — not just NACA 0012.
	 */
	airfoil?: { name: string; coordinates: { x: ArrayLike<number>; y: ArrayLike<number> } };
	/** Freestream speed, m/s (default 50); sets Re via rho·U·c/mu and actual Mach. */
	freestreamSpeed?: number;
	/** turbulence model — RAS kOmegaSST/kOmega, or laminar (no turbulence). */
	turbulenceModel?: TurbulenceModel;
	/** freestream turbulence intensity, % (sets inlet k + omega; default 5). */
	turbulenceIntensity?: number;
	/**
	 * Convective scheme for the turbulence equations (k/omega/nuTilda):
	 * "first" = bounded Gauss upwind (robust, the tutorial default),
	 * "second" = bounded Gauss linearUpwind limited (matches div(phi,U);
	 * sharper transition/separation at some robustness cost).
	 */
	turbSchemeOrder?: "first" | "second";
	/** Momentum/turbulence equation relaxation (default 0.7). Lower = more robust. */
	relaxU?: number;
	/** Pressure field relaxation (default 0.3). Lower = more robust. */
	relaxP?: number;
	/**
	 * Residual-based early stop: sets residualControl for p (and 10× for U/k).
	 * Default keeps the case's 1e-6/1e-5; raise (e.g. 1e-4) for quick looks.
	 */
	residualTarget?: number;
	/** Run the yPlus post-process after the solve and report it (default true). */
	reportYPlus?: boolean;
	/** streamed solver output, line by line */
	onLog?: (line: string) => void;
	/** abort the run */
	signal?: AbortSignal;
}

/**
 * Turbulence treatments AeroTUI drives on the bundled RAS airfoil case — the ones
 * that are appropriate AND robust for wall-bounded external aero. kOmega family
 * uses the case's k+omega; SpalartAllmaras needs a generated 0/nuTilda; laminar
 * needs none. (kEpsilon/realizableKE are high-Re wall-function models that diverge
 * on this near-wall airfoil mesh — deliberately not offered.)
 */
export type TurbulenceModel = "kOmegaSST" | "kOmega" | "SpalartAllmaras" | "laminar";

/** All selectable models, in cycle order. */
export const TURBULENCE_MODELS: TurbulenceModel[] = [
	"kOmegaSST",
	"kOmega",
	"SpalartAllmaras",
	"laminar",
];

export interface YPlusReport {
	min: number;
	max: number;
	average: number;
}

export interface FoamResult {
	/** Wall y+ over the airfoil patch (from foamPostProcess -func yPlus). */
	yPlus?: YPlusReport;
	Cl: number;
	Cd: number;
	Cm: number;
	/** last-step iteration number reached */
	iterations: number;
	/** whether the solver reached endTime (vs aborted/diverged) */
	completed: boolean;
	/** residual and rolling-force evidence, independent of process completion */
	convergence: CfdConvergenceEvidence;
	/** Actual tutorial physics and dimensional conventions used for this run. */
	metadata: OpenFOAMTutorialResultMetadata;
	caseDir: string;
	/** Cl/Cd/Cm vs iteration, for a convergence view */
	history: { iter: number; Cl: number; Cd: number; Cm: number }[];
	/** Dense bounded history of every captured thermal/turbulence/flow residual. */
	residualHistory?: readonly OpenFoamResidualSample[];
	/** Retained raw solver streams for diagnosis, never inline MCP content. */
	logFiles?: readonly string[];
	/** Exact lifecycle outcome from the shared process runner. */
	process?: RunScriptResult;
}

export interface OpenFOAMPreparedTutorialCase {
	readonly options: FoamRunOptions;
	readonly caseDir: string;
	readonly managed: boolean;
	readonly script: string;
	readonly metadata: OpenFOAMTutorialResultMetadata;
	readonly caseStore?: CfdCaseStore;
	readonly temporaryGeometryDir?: string;
}

/**
 * A triangulated airfoil surface coloured by a scalar field (e.g. pressure),
 * ready for the GPU renderer — the in-terminal equivalent of ParaView's surface
 * view. `positions` is flat xyz, 3 verts/triangle; `scalars` is one value/vertex.
 */
export interface SurfaceField {
	/** flat positions, 3 floats/vertex, 3 vertices/triangle (GpuMesh-shaped) */
	positions: Float32Array;
	/** per-vertex scalar (e.g. pressure), parallel to positions */
	scalars?: Float32Array;
	/** [min, max] of the scalar over the surface, for a legend */
	range: [number, number];
	/** which field was extracted (e.g. "p") */
	field: string;
}

// Fixed low freestream speed gives actual M≈0.145 at the tutorial's 298 K.
// Reynolds is set by viscosity: Re = rhoInf * speed * chord / mu.
const SPEED = 50; // m/s
const RHO_INF = 1.2; // kg/m^3 (matches the case's forceCoeffs rhoInf)
const CHORD = 1; // lRef

/**
 * Inlet turbulence (k, ω) from the freestream turbulence intensity, for the RAS
 * initial + inlet conditions (mixing length L ≈ 0.1·chord, Cμ=0.09):
 *   k = 1.5·(I·U)²,  ω = √k/(Cμ^¼·L).
 * `intensityPct` is the intensity in percent. (Spalart-Allmaras' ν̃ is set from the
 * molecular viscosity instead — see runAirfoilCFD.)
 */
/**
 * Parse foamPostProcess's yPlus report line, e.g.
 * "    y+ : min = 0.31, max = 4.72, average = 1.85". Pure + unit-tested.
 */
export function parseYPlusLine(line: string): YPlusReport | null {
	const m = line.match(
		/y\+\s*:\s*min\s*=\s*([\d.eE+-]+)[,\s]+max\s*=\s*([\d.eE+-]+)[,\s]+average\s*=\s*([\d.eE+-]+)/,
	);
	if (!m) return null;
	return { min: Number(m[1]), max: Number(m[2]), average: Number(m[3]) };
}

export function inletTurbulence(
	speed: number,
	intensityPct: number,
): { k: number; omega: number } {
	const I = intensityPct / 100;
	const L = 0.1 * CHORD;
	const k = 1.5 * (I * speed) ** 2;
	const omega = Math.sqrt(k) / (0.09 ** 0.25 * L);
	return { k, omega };
}

/** OpenFOAM 0/ field file (mirrors the case's 0/k: freestream inletOutlet + wall). */
function turbulenceFieldFile(
	object: string,
	dims: string,
	varName: string,
	value: number,
	wall: { type: string; value: string },
): string {
	return `FoamFile
{
    format          ascii;
    class           volScalarField;
    object          ${object};
}
${varName}          ${value.toExponential(6)};
dimensions      ${dims};
internalField   uniform $${varName};
boundaryField
{
    freestream
    {
        type            inletOutlet;
        inletValue      uniform $${varName};
        value           uniform $${varName};
    }
    wall
    {
        type            ${wall.type};
        value           uniform ${wall.value};
    }
    #includeEtc     "caseDicts/setConstraintTypes"
}
`;
}

// Persistent discovery stores only installation facts, never solver validation.
let detectionOverrideForTests: OpenFOAMStatus | null = null;
function statusFromEnvironment(facts: import("../cfd/openfoam/probe").OpenFOAMEnvironmentFacts | null): OpenFOAMStatus {
	return {
		// The current tutorial workflow requires Foundation foamRun. Other
		// backends retain their own detection/qualification contracts.
		available: Boolean(facts?.executablePaths.foamRun),
		version: facts?.version ?? null,
		bashrc: facts?.activationScript ?? null,
		tutorialsDir: facts?.tutorialsDir || null,
		paraviewAvailable: Boolean(facts?.executablePaths.paraview || facts?.executablePaths.paraFoam),
	};
}

/** Legacy synchronous compatibility; application callers use the async cache. */
export function detectOpenFOAM(): OpenFOAMStatus {
	return detectionOverrideForTests ?? statusFromEnvironment(detectOpenFOAMInstallationSync());
}

/** Routine asynchronous discovery never generates a mesh or executes a solver. */
export async function detectOpenFOAMAsync(): Promise<OpenFOAMStatus> {
	return detectionOverrideForTests ?? statusFromEnvironment(await detectCachedOpenFOAMInstallation());
}

/** Invalidation begins synchronously; later reads wait for the persistent token. */
export function resetOpenFOAMCache(): Promise<void> {
	detectionOverrideForTests = null;
	clearOpenFOAMProbeCacheForTests();
	return invalidateOpenFOAMDetection();
}

// ---------------------------------------------------------------------------
// Shared input validation — the earliest boundary for EVERY CFD entry point
// (router, MCP, CLI, TUI, polar). Runs before any filesystem touch or spawn.
// ---------------------------------------------------------------------------

/**
 * Validate the flow conditions of a CFD request. Returns a human-readable
	 * reason, or null when valid. Mach 0 (or absent) is this tutorial API's
 * low-speed request sentinel. The retained tutorial still solves low-Mach,
 * perfect-gas compressible physics at the configured freestream speed.
 */
export function validateCfdConditions(opts: {
	alpha: number;
	reynolds: number;
	Mach?: number;
	speed?: number;
}): string | null {
	const { alpha, reynolds, Mach, speed } = opts;
	if (!Number.isFinite(reynolds)) {
		return "Re must be a finite number (got NaN/Infinity)";
	}
	if (!(reynolds > 0)) {
		return `Re must be > 0 (got ${reynolds})`;
	}
	if (!Number.isFinite(alpha)) {
		return "alpha must be a finite number (got NaN/Infinity)";
	}
	// The freestream reference speed sets Re (rho·U·c/mu); it must be finite
	// and positive before any filesystem/spawn work.
	if (speed !== undefined) {
		if (!Number.isFinite(speed)) {
			return "freestream speed must be a finite number (got NaN/Infinity)";
		}
		if (!(speed > 0)) {
			return `freestream speed must be > 0 (got ${speed})`;
		}
	}
	if (Mach === undefined) return null;
	if (!Number.isFinite(Mach)) {
		return "Mach must be a finite number (got NaN/Infinity)";
	}
	if (Mach !== 0) {
		return (
			"Mach must be 0 — this OpenFOAM tutorial API uses 0 as a low-speed request " +
			"sentinel while the tutorial runs a low-Mach compressible perfect-gas solve. " +
			"Use Mach=0 or a compressible engine (xfoil/neuralfoil)."
		);
	}
	return null;
}

// ---------------------------------------------------------------------------
// Tutorial compatibility wrappers over the shared CFD case store. This path
// intentionally remains <dataDir>/openfoam/runs; explicit preset cases use the
// store default at <dataDir>/cfd/runs/<backend>.
// ---------------------------------------------------------------------------

let nowMsImpl: (() => number) | null = null;

/** TEST-ONLY: pin the retention clock; null restores Date.now. */
export function __setNowForTests(fn: (() => number) | null): void {
	nowMsImpl = fn;
}

function nowMs(): number {
	return nowMsImpl ? nowMsImpl() : Date.now();
}

function openFOAMTutorialCaseStore(): CfdCaseStore {
	return createCfdCaseStore({
		backend: "openfoam",
		casePrefix: "case-",
		root: join(getDataDir(), "openfoam", "runs"),
		retainedCaseCount: RETAINED_CASE_COUNT,
		retainedCaseMaxAgeMs: RETAINED_CASE_MAX_AGE_MS,
		now: nowMs,
	});
}

export function removeCaseMarker(caseDir: string): void {
	openFOAMTutorialCaseStore().completeCase(caseDir);
}

export function createManagedCaseDir(): string {
	return openFOAMTutorialCaseStore().createCase();
}

export function pruneManagedCases(): number {
	return openFOAMTutorialCaseStore().pruneCases();
}

// ---------------------------------------------------------------------------
// Spawn seams (test-only) — default to the real node:child_process spawn.
// ---------------------------------------------------------------------------

let spawnImpl: typeof spawn = spawn;

/**
 * TEST-ONLY: replace the subprocess spawner (for deterministic fake-child
 * regressions) or restore the real one (null). Never used in production paths.
 */
export function __setSpawnForTests(impl: typeof spawn | null): void {
	spawnImpl = impl ?? spawn;
}

/**
 * TEST-ONLY: pin the OpenFOAM detection cache (for solver regressions without
 * an OpenFOAM install); null restores normal detection. Never used in
 * production paths.
 */
export function __setOpenFOAMStatusForTests(status: OpenFOAMStatus | null): void {
	detectionOverrideForTests = status;
}

// ---------------------------------------------------------------------------
// Process-group lifecycle: abort/timeout kill the WHOLE detached tree with
// bounded escalation (SIGTERM → grace → SIGKILL), then clean up every
// listener and timer. Used by the solver run, the polar sweep, and foamToVTK.
// ---------------------------------------------------------------------------

export interface RunScriptOptions {
	/** Physical working directory for the owned shell and its children. */
	cwd?: string;
	/** streamed output, complete lines (partial tail flushed on close) */
	onLog?: (line: string) => void;
	/** abort → SIGTERM the whole process group */
	signal?: AbortSignal;
	/** hard wall-clock cap; on expiry the group is SIGTERM'd then SIGKILL'd */
	timeoutMs?: number;
	/** grace between SIGTERM and SIGKILL (default 2000 ms) */
	graceMs?: number;
}

export interface RunScriptResult {
	code: number | null;
	signal: NodeJS.Signals | null;
	/** true when timeoutMs expired and the process group was killed */
	timedOut: boolean;
	/** true when the caller's AbortSignal terminated the process group */
	cancelled: boolean;
	stdout?: string;
	stderr?: string;
}

const DEFAULT_OPENFOAM_PROCESS_TIMEOUT_MS = 45 * 60 * 1000;
const MAX_OPENFOAM_OUTPUT_BYTES = 16 * 1024 * 1024;

/**
 * Run a bash script in its OWN process group (detached), stream its output,
 * and guarantee the entire tree dies on abort or timeout: SIGTERM to the
 * group, SIGKILL after graceMs if it ignores that. Resolves with the exit
 * status; rejects on spawn failure or a pre-aborted signal. Listeners and
 * timers are always removed — no leak, no escalation firing after resolve.
 */
export function runBashScript(
	script: string,
	opts: RunScriptOptions = {},
): Promise<RunScriptResult> {
	const graceMs =
		opts.graceMs !== undefined && Number.isFinite(opts.graceMs) && opts.graceMs > 0
			? opts.graceMs
			: 2000;
	if (opts.signal?.aborted) {
		return Promise.reject(
			new CfdError("cancellation", "OpenFOAM subprocess cancelled before start", {
				backend: "openfoam",
			}),
		);
	}
	let buffer = "";
	const emit = (chunk: string): void => {
		buffer += chunk;
		let newline = buffer.indexOf("\n");
		while (newline >= 0) {
			opts.onLog?.(buffer.slice(0, newline));
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");
		}
	};
	const spawnFn = spawnImpl as unknown as RunCommandTreeArgvOptions["spawnFn"];
	return runCommandTreeArgv({
		args: ["bash", "-c", script],
		cwd: opts.cwd,
		stdin: "ignore",
		timeout: opts.timeoutMs ?? DEFAULT_OPENFOAM_PROCESS_TIMEOUT_MS,
		killGraceMs: graceMs,
		maxOutputBytes: MAX_OPENFOAM_OUTPUT_BYTES,
		signal: opts.signal,
		onOutput: emit,
		spawnFn,
	}).then((result) => {
		if (buffer) opts.onLog?.(buffer);
		if (result.spawnFailed) {
			throw new CfdError(
				result.spawnErrorCode === "ENOENT" ? "missing-dependency" : "launch-failure",
				result.error ?? "OpenFOAM subprocess failed to launch",
				{ backend: "openfoam" },
			);
		}
		if (result.outputLimitExceeded) {
			throw new CfdError(
				"malformed-output",
				`OpenFOAM subprocess output exceeded ${MAX_OPENFOAM_OUTPUT_BYTES} bytes`,
				{ backend: "openfoam", retryable: false },
			);
		}
		return {
			code: result.code,
			signal: result.signal,
			timedOut: result.timedOut,
			cancelled: result.cancelled,
			stdout: result.stdout,
			stderr: result.stderr,
		};
	});
}

/**
 * Open a finished case in ParaView — OpenFOAM's built-in viewer. Writes the
 * standard `.foam` stub (or opens a supplied field artifact) and launches ParaView detached, forcing the X11 Qt
 * backend (like the OpenVSP GUI) to dodge Wayland issues.
 */
export async function openInParaView(path: string, kind: "artifact" | "case" = "case"): Promise<{ ok: boolean; error?: string }> {
	try {
		const status = await detectOpenFOAMAsync();
		const target = resolve(path), info = await stat(target).catch(() => null);
		if (kind === "artifact" ? !info?.isFile() : !info?.isDirectory()) return { ok: false, error: "No case or field artifact to view; run CFD first" };
		if (kind === "case" && (!status.available || !status.bashrc)) return { ok: false, error: "OpenFOAM not found" };
		if (status.bashrc && !status.paraviewAvailable) return { ok: false, error: "ParaView not found; install it to view the result" };
		const directory = kind === "case" ? target : dirname(target);
		const file = kind === "case" ? join(target, "case.foam") : target;
		if (kind === "case") await writeFile(file, "");
		// All user paths are absolute argv values, never shell source text. SU2
		// VTU artifacts can use ParaView from PATH without requiring OpenFOAM.
		const proc = status.bashrc
			? spawn("bash", ["-c", 'source "$1" >/dev/null 2>&1 || exit 127; exec paraview "$2"', "paraview-launch", status.bashrc, file], { cwd: directory, detached: true, stdio: "ignore", env: { ...process.env, QT_QPA_PLATFORM: "xcb" } })
			: spawn("paraview", [file], { cwd: directory, detached: true, stdio: "ignore", env: { ...process.env, QT_QPA_PLATFORM: "xcb" } });
		await new Promise<void>((resolve, reject) => { proc.once("spawn", resolve); proc.once("error", reject); });
		proc.unref();
		return { ok: true };
	} catch (error) {
		return { ok: false, error: `ParaView could not launch: ${error instanceof Error ? error.message : String(error)}` };
	}
}

/**
 * Run a steady RANS analysis of NACA 0012 at the given alpha + Reynolds. Streams
 * the solver log via onLog and resolves with the force coefficients. The result's
 * `completed` is truthful: only exit code 0 marks completion — a diverged or
 * killed run resolves (when partial coefficients exist) with completed:false,
 * never silently reinterpreted as converged. A cancelled run rejects.
 */
export async function prepareOpenFOAMTutorialCase(opts: FoamRunOptions): Promise<OpenFOAMPreparedTutorialCase> {
	// Earliest shared boundary: validate before ANY filesystem touch or spawn.
	const invalid = validateCfdConditions({
		alpha: opts.alpha,
		reynolds: opts.reynolds,
		Mach: opts.Mach,
		speed: opts.freestreamSpeed,
	});
	if (invalid) {
		throw new CfdError("unsupported-request", invalid, { backend: "openfoam", retryable: false });
	}
	let geometrySnapshot = opts.geometrySnapshot;
	if (!geometrySnapshot && opts.airfoil?.coordinates) {
		try {
			geometrySnapshot = canonicalizeCfdGeometry({
				name: opts.airfoil.name,
				x: opts.airfoil.coordinates.x,
				y: opts.airfoil.coordinates.y,
			});
		} catch (error) {
			if (error instanceof CfdError && error.code === "invalid-geometry") {
				throw new CfdError("invalid-geometry", `Cannot mesh this airfoil for CFD: ${error.message}`, {
					backend: "openfoam",
					cause: error,
					retryable: false,
					details: error.details,
				});
			}
			throw error;
		}
	}

	const status: OpenFOAMStatus = opts.installation
		? {
			available: true,
			version: opts.installation.version,
			bashrc: opts.installation.bashrc,
			tutorialsDir: opts.installation.tutorialsDir,
			paraviewAvailable: false,
		}
		: await detectOpenFOAMAsync();
	if (!status.available || !status.bashrc || !status.tutorialsDir) {
		throw new CfdError("missing-dependency", "OpenFOAM not found on this system", {
			backend: "openfoam",
			retryable: false,
		});
	}

	const iterations = Math.max(100, Math.round(opts.iterations ?? DEFAULT_TUTORIAL_ITERATIONS));
	const relaxU = opts.relaxU !== undefined ? Math.min(0.95, Math.max(0.1, opts.relaxU)) : undefined;
	const relaxP = opts.relaxP !== undefined ? Math.min(0.9, Math.max(0.05, opts.relaxP)) : undefined;
	const effectiveRelaxP = relaxP ?? 0.5;
	const residualTarget =
		opts.residualTarget !== undefined
			? Math.min(1e-2, Math.max(1e-8, opts.residualTarget))
			: undefined;
	const speed = opts.freestreamSpeed ?? SPEED;
	const mu = (RHO_INF * speed * CHORD) / opts.reynolds; // Re = rho*U*c/mu
	const turbModel: TurbulenceModel = opts.turbulenceModel ?? "kOmegaSST";
	getOpenFOAMTutorialConvergencePolicy(turbModel);
	const metadata = createOpenFOAMTutorialResultMetadata({
		speedMps: speed,
		dynamicViscosityPaS: mu,
		referenceDensityKgPerM3: RHO_INF,
		turbulenceModel: turbModel,
		laminar: turbModel === "laminar",
	});
	const intensityPct = Math.max(0.1, opts.turbulenceIntensity ?? 5);
	const { k: k0, omega: omega0 } = inletTurbulence(speed, intensityPct);
	// Spalart-Allmaras' ν̃ is a few × the molecular viscosity (ν = μ/ρ), not an
	// intensity quantity — the intensity formula over-energises it wildly.
	const nut0 = 3 * (mu / RHO_INF);
	const needsNuTilda = turbModel === "SpalartAllmaras";
	// getDataDir honors AEROTUI_HOME — the old homedir() join let isolated e2e
	// CFD runs write into the user's real data dir (the session-bug family).
	// Default = a fresh per-run directory (collision-safe under concurrent
	// MCP/TUI runs) carrying an ownership/activity marker, with bounded
	// retention pruned BEFORE creation (never removing live active cases).
	// A CALLER-supplied caseDir keeps caller-owned semantics: it is never
	// clobbered unless empty or already an OpenFOAM case, and never pruned.
	const managed = opts.caseDir === undefined;
	const continueFromLatest = opts.continueFromLatest === true;
	if (continueFromLatest && managed) {
		throw new CfdError(
			"unsupported-request",
			"continueFromLatest requires an explicit existing OpenFOAM caseDir",
			{ backend: "openfoam", retryable: false },
		);
	}
	const caseStore = openFOAMTutorialCaseStore();
	if (managed) caseStore.pruneCases();
	const caseDir = managed
		? caseStore.createCase()
		: caseStore.assertCallerOwnedCaseDir(opts.caseDir as string);
	if (continueFromLatest && !existsSync(join(caseDir, "system", "controlDict"))) {
		throw new CfdError(
			"unsupported-request",
			`Cannot continue OpenFOAM case '${caseDir}' — system/controlDict not found`,
			{ backend: "openfoam", retryable: false },
		);
	}
	if (!managed && existsSync(caseDir)) {
		const entries = readdirSync(caseDir);
		const isCaseOrEmpty =
			entries.length === 0 ||
			entries.includes("system") ||
			entries.some((e) => e.endsWith(".foam"));
		if (!isCaseOrEmpty) {
			throw new CfdError(
				"unsupported-request",
				`Refusing to overwrite '${caseDir}' — it is not empty and not an OpenFOAM case; ` +
					`rm -rf would destroy it. Point --case-dir at an empty directory (or omit it).`,
				{ backend: "openfoam", retryable: false },
			);
		}
	}
	const tutorial = join(status.tutorialsDir, "fluid", "aerofoilNACA0012Steady");
	const geometry = join(status.tutorialsDir, "resources", "geometry", "NACA0012.obj.gz");

	// Geometry: NACA 0012 (the bundled triSurface) unless an airfoil is supplied —
	// then write a triSurface from its coordinates and re-point the case's mesh
	// projection (file + the four shape extents) at it.
	const geomSteps: string[] = [];
	let temporaryGeometryDir: string | undefined;
	if (geometrySnapshot) {
		const { x, y } = geometrySnapshot;
		temporaryGeometryDir = mkdtempSync(join(tmpdir(), "aerotui-foam-"));
		const objPath = join(temporaryGeometryDir, "airfoil.obj");
		writeFileSync(objPath, airfoilToObj(x, y));
		const e = airfoilProjectionAnchors(x, y);
		const set = (k: string, v: number) =>
			`foamDictionary -entry 'aerofoil/${k}' -set '${v.toFixed(5)}' system/blockMeshDict >/dev/null`;
		geomSteps.push(
			`cp ${shq(objPath)} constant/geometry/airfoil.obj`,
			`foamDictionary -entry 'geometry/aerofoil/file' -set '"airfoil.obj"' system/blockMeshDict >/dev/null`,
			set("xLead", e.xLead),
			set("zLead", e.zLead),
			set("xTrail", e.xTrail),
			set("zTrail", e.zTrail),
			set("xUpper", e.xUpper),
			set("zUpper", e.zUpper),
			set("xLower", e.xLower),
			set("zLower", e.zLower),
		);
	} else {
		geomSteps.push(`cp ${shq(geometry)} constant/geometry/`);
	}

	// One sourced shell does setup + the run; foamRun's residual log streams out.
	// OpenFOAM 14's aerofoilNACA0012Steady uses `angleOfAttack 0 [deg];` with
	// right-handed Ry(+alpha) rotating (1,0,0) downward and liftDir Ry(-alpha);
	// preserve [deg] and align both directions with positive-alpha lift while
	// leaving OpenFOAM 12/13 (no [deg] suffix, degToRad) untouched.
	const alphaForOf14 = Object.is(-opts.alpha, -0) ? 0 : -opts.alpha;
	const angleEdit = [
		`if grep -qE 'angleOfAttack[[:space:]]+[^;]*\\[deg\\]' 0/U; then`,
		`  foamDictionary -entry angleOfAttack -set '${alphaForOf14} [deg]' 0/U >/dev/null`,
		`  sed -i 's/Ry(-\\$<scalar>angleOfAttack)/Ry(\\$<scalar>angleOfAttack)/g' 0/U`,
		`else`,
		`  foamDictionary -entry angleOfAttack -set '${opts.alpha}' 0/U >/dev/null`,
		`fi`,
	].join("\n");
	// Low-Mach SIMPLEC pressure coupling (#399): the upstream tutorial ships
	// rho=0.01 + non-consistent SIMPLE + 0 non-orthogonal correctors tuned for
	// transonic M=0.73, causing pressure residuals to stall around 4e-5 at 50 m/s.
	const lowMachCouplingEdits = [
		`foamDictionary -entry 'PIMPLE/consistent' -set 'yes' system/fvSolution >/dev/null`,
		`foamDictionary -entry 'PIMPLE/nNonOrthogonalCorrectors' -set '1' system/fvSolution >/dev/null`,
		`foamDictionary -entry 'relaxationFactors/fields/p' -set '${effectiveRelaxP}' system/fvSolution >/dev/null`,
		speed < 150
			? `foamDictionary -entry 'relaxationFactors/fields/rho' -set '0.3' system/fvSolution >/dev/null`
			: "true",
		residualTarget !== undefined
			? `foamDictionary -entry 'PIMPLE/residualControl/p' -set '${residualTarget.toExponential(1)}' system/fvSolution >/dev/null; foamDictionary -entry 'PIMPLE/residualControl/U' -set '${(residualTarget * 10).toExponential(1)}' system/fvSolution >/dev/null`
			: `foamDictionary -entry 'PIMPLE/residualControl/p' -set '1e-6' system/fvSolution >/dev/null; foamDictionary -entry 'PIMPLE/residualControl/U' -set '1e-6' system/fvSolution >/dev/null; foamDictionary -entry 'PIMPLE/residualControl/"(k|omega|h)"' -set '1e-6' system/fvSolution >/dev/null`,
	];

	const script = continueFromLatest
		? [
				`source ${shq(status.bashrc)} >/dev/null 2>&1 || exit 127`,
				"set -e",
				`cd ${shq(caseDir)}`,
				`foamDictionary -entry startFrom -set 'latestTime' system/controlDict >/dev/null`,
				`foamDictionary -entry endTime -set '${iterations}' system/controlDict >/dev/null`,
				...lowMachCouplingEdits,
				relaxU !== undefined
					? `foamDictionary -entry 'relaxationFactors/equations/U' -set '${relaxU}' system/fvSolution >/dev/null; foamDictionary -entry 'relaxationFactors/equations/"(k|omega)"' -set '${relaxU}' system/fvSolution >/dev/null`
					: "true",
				`echo '[solve] foamRun (continue from latestTime) — ${iterations} iters · ${turbModel} · U=${speed} m/s'`,
				`foamRun`,
				opts.reportYPlus !== false && turbModel !== "laminar"
					? `echo '[post] yPlus'; foamPostProcess -solver fluid -func yPlus -latestTime 2>/dev/null | grep -E 'y\\+' || true`
					: "true",
			].join("\n")
		: [
				// A failed activation cannot run a different installation from PATH.
				`source ${shq(status.bashrc)} >/dev/null 2>&1 || exit 127`,
				"set -e",
				// Managed dirs are fresh per-run (created with the ownership marker) —
				// nothing to wipe. Caller-owned dirs keep the wipe after the guard above.
				...(managed ? [] : [`rm -rf ${shq(caseDir)}`, `mkdir -p ${shq(caseDir)}`]),
				`cp -r ${shq(`${tutorial}/.`)} ${shq(`${caseDir}/`)}`,
				`mkdir -p ${shq(`${caseDir}/constant/geometry`)}`,
				`cd ${shq(caseDir)}`,
				...geomSteps,
				angleEdit,
				`foamDictionary -entry speed -set '${speed}' 0/U >/dev/null`,
				`foamDictionary -entry magUInf -set '${speed}' system/forceCoeffsCompressible >/dev/null`,
				`foamDictionary -entry 'mixture/transport/mu' -set '${mu.toExponential(6)}' constant/physicalProperties >/dev/null`,
				`foamDictionary -entry endTime -set '${iterations}' system/controlDict >/dev/null`,
				// Turbulence: laminar, or a RAS model (kOmega/kEpsilon family, SpalartAllmaras).
				turbModel === "laminar"
					? `foamDictionary -entry simulationType -set 'laminar' constant/momentumTransport >/dev/null`
					: `foamDictionary -entry simulationType -set 'RAS' constant/momentumTransport >/dev/null; foamDictionary -entry 'RAS/model' -set '${turbModel}' constant/momentumTransport >/dev/null`,
				// Inlet k + omega (ship with the case; harmless for non-kOmega RAS models).
				turbModel === "laminar"
					? "true"
					: `foamDictionary -entry kInlet -set '${k0.toExponential(5)}' 0/k >/dev/null; foamDictionary -entry omegaInlet -set '${omega0.toExponential(5)}' 0/omega >/dev/null`,
				// Numerics knobs — schemes, SIMPLEC low-Mach coupling, relaxation, residual-based early stop.
				opts.turbSchemeOrder === "second"
					? `foamDictionary -entry 'divSchemes/turbulence' -set 'bounded Gauss linearUpwind limited' system/fvSchemes >/dev/null`
					: "true",
				...lowMachCouplingEdits,
				relaxU !== undefined
					? `foamDictionary -entry 'relaxationFactors/equations/U' -set '${relaxU}' system/fvSolution >/dev/null; foamDictionary -entry 'relaxationFactors/equations/"(k|omega)"' -set '${relaxU}' system/fvSolution >/dev/null`
					: "true",
				// SpalartAllmaras needs 0/nuTilda (the inlet var drives internalField + the
				// BCs, like the case's 0/k) plus a matching div scheme + linear solver (the
				// case ships only k+omega).
				needsNuTilda
					? `cat > 0/nuTilda << 'FOAMEOF'\n${turbulenceFieldFile("nuTilda", "[ 0 2 -1 0 0 0 0 ]", "nuTildaInlet", nut0, { type: "fixedValue", value: "0" })}FOAMEOF`
					: "true",
				needsNuTilda
					? `foamDictionary -entry 'divSchemes/div(phi,nuTilda)' -set 'bounded Gauss upwind' system/fvSchemes >/dev/null; foamDictionary -entry 'solvers/nuTilda' -set '{ solver PBiCGStab; preconditioner DILU; tolerance 1e-10; relTol 0.1; }' system/fvSolution >/dev/null`
					: "true",
				`echo '[mesh] blockMesh + extrude...'`,
				`blockMesh >/dev/null 2>&1`,
				`transformPoints "scale=(1 0 1)" >/dev/null 2>&1`,
				`extrudeMesh >/dev/null 2>&1`,
				`echo '[solve] foamRun — ${iterations} iters · ${turbModel} · U=${speed} m/s · TI=${intensityPct.toFixed(1)}%'`,
				`foamRun`,
				// Wall y+ report: tells the user whether the wall treatment was valid
				// (laminar has no turbulence wall functions — skip).
				opts.reportYPlus !== false && turbModel !== "laminar"
					? `echo '[post] yPlus'; foamPostProcess -solver fluid -func yPlus -latestTime 2>/dev/null | grep -E 'y\\+' || true`
					: "true",
			].join("\n");

	return Object.freeze({
		options: opts,
		caseDir,
		managed,
		script,
		metadata,
		caseStore: managed ? caseStore : undefined,
		temporaryGeometryDir,
	});
}

/** The tutorial's shell file edits retain their case-relative paths. Native
 * OpenFOAM tools run from the compatible parent instead. foamDictionary's last
 * argument in our generated script is always a relative dictionary filename;
 * unlike the solvers, it does not resolve that filename against -case. */
function tutorialCaseAliasScript(casePath: string, cwd: string): string {
	const nativeTools = ["blockMesh", "transformPoints", "extrudeMesh", "foamRun", "foamPostProcess"];
	return [
		`aerotui_foam_case=${shq(casePath)}`,
		`aerotui_foam_cwd=${shq(cwd)}`,
		...nativeTools.map(tool => `${tool}() ( cd "$aerotui_foam_cwd" && command ${tool} -case "$aerotui_foam_case" "$@" )`),
		'foamDictionary() ( cd "$aerotui_foam_cwd" && command foamDictionary -case "$aerotui_foam_case" "${@:1:$#-1}" "$aerotui_foam_case/${!#}" )',
	].join("\n");
}

/** Execute and parse one case produced by {@link prepareOpenFOAMTutorialCase}. */
export async function executePreparedOpenFOAMTutorialCase(
	prepared: OpenFOAMPreparedTutorialCase,
): Promise<FoamResult> {
	const { options: opts, caseDir, managed, script, metadata, caseStore, temporaryGeometryDir } = prepared;
	let yPlus: YPlusReport | undefined;
	const historyTracker = createOpenFoamResidualHistoryTracker();
	try {
		if (opts.signal?.aborted) {
			throw new CfdError("cancellation", "OpenFOAM run cancelled before execution", {
				backend: "openfoam",
			});
		}
		// Caller-owned paths may not exist until execution. The existing script
		// retains its guarded reset; a temporary alias follows the same target.
		await mkdir(caseDir, { recursive: true });
		const process = await withOpenFOAMCasePath(caseDir, ({ casePath, cwd, aliased }) => runBashScript(
			aliased ? `${tutorialCaseAliasScript(casePath, cwd)}\n${script}` : script, {
			cwd,
			signal: opts.signal,
			onLog: (line) => {
				historyTracker.push(line);
				const yp = parseYPlusLine(line);
				if (yp) yPlus = yp;
				opts.onLog?.(line);
			},
		}), opts.signal);
		const { code } = process;
		const residualHistory = historyTracker.finish();
		const logFiles: string[] = [];
		const logPrefix = opts.continueFromLatest
			? `aerotui-solver-continue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
			: "aerotui-solver";
		for (const [name, content] of [[`${logPrefix}.stdout.log`, process.stdout], [`${logPrefix}.stderr.log`, process.stderr]] as const) {
			if (content === undefined) continue;
			const path = join(caseDir, name);
			// New owned case, exclusive file creation: never follow or overwrite
			// a pre-existing log symlink. Diagnostic persistence is asynchronous.
			try {
				await writeFile(path, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
				logFiles.push(path);
			} catch (error) {
				if (!opts.signal?.aborted && !process.cancelled) throw error;
				break; // The cancellation verdict below retains precedence.
			}
		}

		// A cancelled run is not a result — reject clearly instead of resolving
		// partial coefficients the caller might mistake for a solve.
		if (opts.signal?.aborted || process.cancelled) {
			throw new CfdError("cancellation", "OpenFOAM run cancelled", { backend: "openfoam" });
		}

		try {
			const result = parseForceCoeffs(caseDir);
			// Truthful completion: only exit 0 means completed. A diverged or
			// killed run keeps its partial coefficients but is flagged
			// completed:false — never reinterpreted as converged.
			const completed = code === 0;
			const convergence = evaluateOpenFOAMTutorialConvergence({
				completed, forceHistory: result.history, residualHistory,
				finalIteration: result.iterations, turbulenceModel: metadata.turbulenceModel,
			});
			const outcome: RunScriptResult = { code: process.code, signal: process.signal, timedOut: process.timedOut, cancelled: process.cancelled };
			return { ...result, completed, convergence, metadata, caseDir, yPlus, process: outcome, residualHistory, logFiles };
		} catch (e) {
			if (e instanceof CfdError) throw e;
			if (process.timedOut) {
				throw new CfdError("timeout", "OpenFOAM run timed out before producing force output", {
					backend: "openfoam",
					cause: e,
				});
			}
			if (code !== 0) {
				throw new CfdError("divergence", `OpenFOAM run failed (exit ${code})`, {
					backend: "openfoam",
					cause: e,
				});
			}
			throw new CfdError("malformed-output", "OpenFOAM force output is malformed", {
				backend: "openfoam",
				cause: e,
				retryable: false,
			});
		}
	} finally {
		if (managed) (caseStore ?? openFOAMTutorialCaseStore()).completeCase(caseDir);
		if (temporaryGeometryDir) rmSync(temporaryGeometryDir, { recursive: true, force: true });
	}
}

/** Run one request through the shared tutorial prepare/execute pipeline. */
export async function executeOpenFOAMTutorialCase(opts: FoamRunOptions): Promise<FoamResult> {
	return executePreparedOpenFOAMTutorialCase(await prepareOpenFOAMTutorialCase(opts));
}

/** Public single-point entry point over the shared tutorial pipeline. */
export function runAirfoilCFD(opts: FoamRunOptions): Promise<FoamResult> {
	return executeOpenFOAMTutorialCase(opts);
}

export interface FoamPolarOptions {
	/** angles of attack to sweep, degrees */
	alphas: number[];
	reynolds: number;
	/** Low-speed request sentinel only; nonzero rejected up front. */
	Mach?: number;
	/** iterations per point (default 1500 — polars favour trend over precision) */
	iterations?: number;
	/** the airfoil to mesh (full object, for the resulting Polar) */
	airfoil: Airfoil;
	/** Freestream speed, m/s; sets Reynolds number and the tutorial's actual Mach. */
	freestreamSpeed?: number;
	/** turbulence model (default kOmegaSST) */
	turbulenceModel?: TurbulenceModel;
	/** numerics knobs — forwarded per point (see FoamRunOptions) */
	turbSchemeOrder?: "first" | "second";
	relaxU?: number;
	relaxP?: number;
	residualTarget?: number;
	/** turbulence intensity, % (default 5) */
	turbulenceIntensity?: number;
	/** called after each point completes */
	onPoint?: (done: number, total: number, alpha: number, result: FoamResult) => void;
	onLog?: (line: string) => void;
	signal?: AbortSignal;
	/**
	 * TEST-ONLY seam: the per-point solver (defaults to {@link runAirfoilCFD}).
	 * Lets the polar semantics be pinned with injected fake children instead of
	 * real RANS solves. Never used in production paths.
	 */
	runPoint?: (alpha: number) => Promise<FoamResult>;
}

/**
 * Run a CFD alpha-sweep and assemble a Polar (source "openfoam") that overlays
 * directly on the XFOIL/NeuralFoil plots. Points run sequentially (each is a full
 * RANS solve). ONLY completed points enter the polar, in request order; diverged
 * or failed points are omitted and counted in `convergenceStats.failedAlphas`.
 * An abort stops the sweep and returns the already-completed points with
 * `cancelled: true` (the in-flight point is omitted).
 */
export async function runAirfoilPolarCFD(opts: FoamPolarOptions): Promise<Polar> {
	const invalid = validateCfdConditions({
		alpha: opts.alphas[0] ?? 0,
		reynolds: opts.reynolds,
		Mach: opts.Mach,
		speed: opts.freestreamSpeed,
	});
	if (invalid) throw new Error(invalid);
	for (const a of opts.alphas) {
		if (!Number.isFinite(a)) {
			throw new Error("alphas must all be finite numbers (got NaN/Infinity)");
		}
	}

	const iterations = opts.iterations ?? 1500;
	const useGenerated = opts.airfoil.id !== "naca-0012" && !!opts.airfoil.coordinates;
	const runPoint: (alpha: number) => Promise<FoamResult> =
		opts.runPoint ??
		((alpha) =>
			runAirfoilCFD({
				alpha,
				reynolds: opts.reynolds,
				iterations,
				Mach: opts.Mach,
				freestreamSpeed: opts.freestreamSpeed,
				turbulenceModel: opts.turbulenceModel,
				turbulenceIntensity: opts.turbulenceIntensity,
				turbSchemeOrder: opts.turbSchemeOrder,
				relaxU: opts.relaxU,
				relaxP: opts.relaxP,
				residualTarget: opts.residualTarget,
				airfoil:
					useGenerated && opts.airfoil.coordinates
						? { name: opts.airfoil.name, coordinates: opts.airfoil.coordinates }
						: undefined,
				onLog: opts.onLog,
				signal: opts.signal,
			}));

	const points: AeroResult[] = [];
	const failedAlphas: number[] = [];
	let cancelled = false;
	for (let i = 0; i < opts.alphas.length; i++) {
		if (opts.signal?.aborted) {
			cancelled = true;
			break;
		}
		const alpha = opts.alphas[i];
		try {
			const r = await runPoint(alpha);
			// Diverged/killed points are OMITTED from the polar (never silently
			// reinterpreted as converged) and counted as failures.
			if (r.completed && r.convergence.state === "converged") {
				points.push({
					alpha,
					CL: r.Cl,
					CD: r.Cd,
					CM: r.Cm,
					Top_Xtr: 0,
					Bot_Xtr: 0,
					source: "openfoam",
					converged: r.convergence.state === "converged",
				});
			} else {
				failedAlphas.push(alpha);
			}
			opts.onPoint?.(i + 1, opts.alphas.length, alpha, r);
		} catch (error) {
			if (opts.signal?.aborted) {
				cancelled = true;
				break;
			}
			failedAlphas.push(alpha);
		}
	}
	return {
		airfoil: opts.airfoil,
		Re: opts.reynolds,
		Mach: 0,
		Ncrit: 9,
		points,
		source: "openfoam",
		timestamp: new Date(),
		cancelled: cancelled || undefined,
		convergenceStats: {
			totalPoints: opts.alphas.length,
			convergedPoints: points.length,
			failedAlphas,
		},
	};
}

/**
 * Validate that airfoil coordinates can become a meshable CFD triSurface.
 * Returns a human-readable reason when they can't, else null — so the caller can
 * fail fast with a clear message instead of crashing blockMesh/snappyHexMesh deep
 * in the OpenFOAM pipeline on a degenerate profile.
 */
export function validateAirfoilForCfd(x: ArrayLike<number>, y: ArrayLike<number>): string | null {
	try {
		canonicalizeCfdGeometry({ name: "airfoil", x, y });
		return null;
	} catch (error) {
		if (error instanceof CfdError && error.code === "invalid-geometry") return error.message;
		throw error;
	}
}

/** Airfoil coordinates → a triSurface OBJ: the 2D profile swept along span (y). */
function airfoilToObj(x: ArrayLike<number>, y: ArrayLike<number>, span = 0.5): string {
	const n =
		x.length > 1 && x[0] === x[x.length - 1] && y[0] === y[y.length - 1]
			? x.length - 1
			: x.length;
	const lines = ["# AeroTUI airfoil triSurface (chord x, span y, thickness z)", "g airfoil"];
	// vertices: left span station then right station (OBJ z = airfoil thickness)
	for (let i = 0; i < n; i++) lines.push(`v ${x[i]} ${-span} ${y[i]}`);
	for (let i = 0; i < n; i++) lines.push(`v ${x[i]} ${span} ${y[i]}`);
	// two triangles per profile segment, wrapping the closed loop
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		const li = i + 1;
		const lj = j + 1;
		const ri = n + i + 1;
		const rj = n + j + 1;
		lines.push(`f ${li} ${lj} ${ri}`, `f ${lj} ${rj} ${ri}`);
	}
	return `${lines.join("\n")}\n`;
}

/** The four shape anchors the blockMeshDict projects from: edges + crests. */
export function airfoilProjectionAnchors(x: ArrayLike<number>, y: ArrayLike<number>) {
	const count =
		x.length > 1 && x[0] === x[x.length - 1] && y[0] === y[y.length - 1]
			? x.length - 1
			: x.length;
	let lead = 0;
	let trail = 0;
	let up = 0;
	let lo = 0;
	for (let i = 1; i < count; i++) {
		if (x[i] < x[lead]) lead = i;
		if (x[i] > x[trail]) trail = i;
		if (y[i] > y[up]) up = i;
		if (y[i] < y[lo]) lo = i;
	}
	const chord = x[trail] - x[lead];
	const trailingTolerance = Math.max(chord * 1e-10, Number.EPSILON * 32);
	let trailingY = 0;
	let trailingPoints = 0;
	for (let i = 0; i < count; i++) {
		if (Math.abs(x[i] - x[trail]) <= trailingTolerance) {
			trailingY += y[i];
			trailingPoints++;
		}
	}
	return {
		xLead: x[lead],
		zLead: y[lead],
		xTrail: x[trail],
		zTrail: trailingY / trailingPoints,
		xUpper: x[up],
		zUpper: y[up],
		xLower: x[lo],
		zLower: y[lo],
	};
}

/** Read postProcessing/forceCoeffsCompressible/<latestStart>/forceCoeffs.dat → Cl/Cd/Cm. */
function parseForceCoeffs(caseDir: string): ParsedOpenFoamForces {
	const root = join(caseDir, "postProcessing/forceCoeffsCompressible");
	const candidates: string[] = [];
	if (existsSync(root)) {
		const timeDirs = readdirSync(root)
			.filter((entry) => /^\d+(?:\.\d+)?$/.test(entry))
			.sort((a, b) => Number(b) - Number(a));
		for (const dir of timeDirs) {
			candidates.push(join(root, dir, "forceCoeffs.dat"));
		}
	}
	candidates.push(join(root, "0", "forceCoeffs.dat"));
	const file = candidates.find((f) => existsSync(f));
	if (!file) throw new Error("no force-coefficient output (the solve produced no results)");
	// ONE read — the rows and the final Cm come from the same pass.
	return parseForceCoeffText(readFileSync(file, "utf-8"));
}

/**
 * Default cap for foamToVTK on an external case — always finite, so inspection
 * can never hang the CLI/TUI silently. Overridable per call (inspectCase /
 * convertCaseToVtk timeoutMs).
 */
export const DEFAULT_VTK_TIMEOUT_MS = 120_000;

export interface VtkConvertOptions {
	/** the etc/bashrc that activates the OpenFOAM environment */
	bashrc: string;
	/** hard cap on foamToVTK (default {@link DEFAULT_VTK_TIMEOUT_MS}) */
	timeoutMs?: number;
	/** grace between SIGTERM and SIGKILL (default 2000 ms) */
	graceMs?: number;
	signal?: AbortSignal;
	/** streamed foamToVTK output (progress), complete lines */
	onLog?: (line: string) => void;
}

export interface VtkConvertResult {
	ok: boolean;
	/** failure context: timed out after N ms / exit code / interrupted */
	error?: string;
}

/**
 * Convert the latest time of a case to legacy-ASCII VTK (`foamToVTK -ascii
 * -latestTime`), in the case's own process group. A hang is bounded by
 * timeoutMs (kill-tree with SIGTERM→SIGKILL escalation, same as the solver),
 * output streams via onLog, and failures carry visible context. The case path
 * and bashrc are single-quote-escaped (shq). A temporary compatible case alias
 * also handles OpenFOAM's stricter native filename rules.
 */
export async function convertCaseToVtk(
	caseDir: string,
	opts: VtkConvertOptions,
): Promise<VtkConvertResult> {
	const timeoutMs =
		opts.timeoutMs !== undefined && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
			? opts.timeoutMs
			: DEFAULT_VTK_TIMEOUT_MS;
	const { code, signal, timedOut } = await withOpenFOAMCasePath(caseDir, ({ casePath, cwd }) => runBashScript(
		`source ${shq(opts.bashrc)} >/dev/null 2>&1 || exit 127; exec foamToVTK -case ${shq(casePath)} -ascii -latestTime`, {
		cwd,
		signal: opts.signal,
		timeoutMs,
		graceMs: opts.graceMs,
		onLog: opts.onLog,
	}), opts.signal);
	if (timedOut) {
		return {
			ok: false,
			error: `foamToVTK timed out after ${timeoutMs}ms — the case may be huge or the solver may still be writing it`,
		};
	}
	if (code === 0) return { ok: true };
	if (code === null) {
		return { ok: false, error: `foamToVTK was interrupted (${signal ?? "killed"})` };
	}
	return { ok: false, error: `foamToVTK failed (exit ${code})` };
}

async function ensureVtk(
	caseDir: string,
	opts: { signal?: AbortSignal; timeoutMs?: number; graceMs?: number; onLog?: (line: string) => void } = {},
): Promise<{ ok: boolean; error?: string }> {
	const status = await detectOpenFOAMAsync();
	if (!status.bashrc) return { ok: false, error: "OpenFOAM not found" };
	if (!await stat(caseDir).then((entry) => entry.isDirectory(), () => false)) return { ok: false, error: "case directory not found" };
	const existing = await readdir(join(caseDir, "VTK"), { withFileTypes: true }).catch(() => []);
	if (existing.some((entry) => entry.isFile() && entry.name.endsWith(".vtk"))) return { ok: true };
	return convertCaseToVtk(caseDir, {
		bashrc: status.bashrc,
		timeoutMs: opts.timeoutMs,
		graceMs: opts.graceMs,
		signal: opts.signal,
		onLog: opts.onLog,
	});
}

/** A near-field clip box (chord x, normal z) for the volume-field view. */
export interface NearField {
	xmin: number;
	xmax: number;
	zmin: number;
	zmax: number;
}

/** Default near-field: the airfoil + its immediate pressure field (chord ≈ [0,1]). */
export const DEFAULT_NEAR: NearField = { xmin: -0.6, xmax: 1.4, zmin: -0.7, zmax: 0.7 };

/**
 * POSIX single-quote a string for safe interpolation into a `bash -lc` command.
 * A `'` in a case path (legal on macOS) otherwise closes the quote early and can
 * break the command or execute arbitrary shell. (openInParaView avoids shell
 * strings entirely; these ls/foamToVTK sites still build one, so they must escape.)
 */
function shq(s: string): string {
	return `'${s.replace(/'/g, "'\\''")}'`;
}

/**
 * Extract the airfoil-surface field (default pressure) from a finished case as a
 * GPU-renderable, scalar-coloured triangle mesh — the data behind the in-terminal
 * "ParaView surface" view. Parses the aerofoil boundary patch VTK. Returns null if
 * the case has no results or the patch VTK can't be produced.
 */
export async function extractSurfaceField(
	caseDir: string,
	field = "p",
	signal?: AbortSignal,
): Promise<SurfaceField | null> {
	if (!(await ensureVtk(caseDir, { signal })).ok) return null;
	const vtkPath = spawnSync(
		"bash",
		["-lc", `ls -t ${shq(caseDir)}/VTK/aerofoil/aerofoil_*.vtk 2>/dev/null | head -1`],
		{ encoding: "utf-8" },
	).stdout.trim();
	if (!vtkPath || !existsSync(vtkPath)) return null;
	return parseSurfaceVtk(readFileSync(vtkPath, "utf-8"), field);
}

/**
 * Extract the FLOW-PLANE field (the iconic ParaView contour view): the internal
 * mesh's near-field, scalar-coloured, in the x-z plane around the airfoil. Parses
 * the internal UNSTRUCTURED_GRID, takes each cell's spanwise front face, clips to
 * `near`, and colours by the point field. Returns null if no internal VTK exists.
 */
export async function extractVolumeField(
	caseDir: string,
	field = "p",
	near: NearField = DEFAULT_NEAR,
	signal?: AbortSignal,
): Promise<SurfaceField | null> {
	if (!(await ensureVtk(caseDir, { signal })).ok) return null;
	const raw = loadVolume(caseDir);
	return raw ? buildVolumeContour(raw, field, near) : null;
}

/** Path to the internal-mesh VTK (the .vtk directly under VTK/; patches are in subdirs). */
function internalVtkPath(caseDir: string): string | null {
	const p = spawnSync(
		"bash",
		["-lc", `ls -t ${shq(caseDir)}/VTK/*.vtk 2>/dev/null | head -1`],
		{ encoding: "utf-8" },
	).stdout.trim();
	return p && existsSync(p) ? p : null;
}

/** List the POINT_DATA field names in a legacy-ASCII VTK (scalars + vectors). */
export function listVtkFields(text: string): string[] {
	const tok = text.split(/\s+/).filter(Boolean);
	let j = 0;
	while (j < tok.length && tok[j] !== "POINT_DATA") j++;
	while (j < tok.length && tok[j] !== "FIELD") j++;
	if (j >= tok.length) return [];
	const count = +tok[j + 2]; // FIELD attributes <count>
	j += 3;
	const fields: string[] = [];
	for (let f = 0; f < count && j + 3 < tok.length; f++) {
		const name = tok[j];
		const comp = +tok[j + 1];
		const nt = +tok[j + 2];
		if (!Number.isFinite(comp) || !Number.isFinite(nt)) break;
		fields.push(name);
		j += 4 + nt * comp; // skip "<name> <comp> <nt> float" + the values
	}
	return fields;
}

/** Result of inspecting a path for a viewable OpenFOAM case. */
export interface CaseInfo {
	ok: boolean;
	/** the resolved case directory */
	dir: string;
	/** point fields available to colour by (p, U, Ma, T, …) */
	fields: string[];
	error?: string;
}

export interface InspectCaseOptions {
	signal?: AbortSignal;
	/** cap on foamToVTK (default {@link DEFAULT_VTK_TIMEOUT_MS}) */
	timeoutMs?: number;
	/** grace between SIGTERM and SIGKILL (default 2000 ms) */
	graceMs?: number;
	/** streamed foamToVTK output (progress) */
	onLog?: (line: string) => void;
}

/**
 * Inspect a path (a case directory or a `.foam` stub) as a viewable OpenFOAM case:
 * validate it, convert the latest time to VTK (bounded by timeoutMs — a hanging
 * foamToVTK is killed, never waited on silently), and list its point fields — so
 * AeroTUI can load and render an EXTERNAL simulation result, not just its own runs.
 */
export async function inspectCase(
	path: string,
	opts: InspectCaseOptions = {},
): Promise<CaseInfo> {
	let dir = path.trim().replace(/^~(?=\/|$)/, homedir());
	if (/\.(foam|OpenFOAM)$/i.test(dir)) dir = dirname(dir);
	dir = resolve(dir);
	const fail = (error: string): CaseInfo => ({ ok: false, dir, fields: [], error });
	if (!existsSync(dir)) return fail("path not found");
	if (!existsSync(join(dir, "system")) && !existsSync(join(dir, "constant"))) {
		return fail("not an OpenFOAM case (no system/ or constant/)");
	}
	const vtk = await ensureVtk(dir, opts);
	if (!vtk.ok) return fail(vtk.error ?? "foamToVTK failed — is the case solved?");
	const internal = internalVtkPath(dir);
	if (!internal) return fail("no internal VTK produced");
	const fields = listVtkFields(readFileSync(internal, "utf-8"));
	if (!fields.length) return fail("no point fields found in the case");
	return { ok: true, dir, fields };
}

/**
 * Vector glyphs over the near-field flow plane — ParaView's Glyph filter in the
 * terminal: an in-plane arrow at each grid sample, scaled + coloured by speed.
 * Returns a GPU mesh with scalars pre-normalised to 0..1 (`range` is the m/s span).
 */
export async function extractVelocityGlyphs(
	caseDir: string,
	near: NearField = DEFAULT_NEAR,
	opts: GlyphOptions = {},
	signal?: AbortSignal,
): Promise<VizMesh | null> {
	if (!(await ensureVtk(caseDir, { signal })).ok) return null;
	const raw = loadVolume(caseDir);
	return raw ? buildGlyphs(raw, "U", near, opts) : null;
}

/**
 * Streamlines over the near-field flow plane — ParaView's StreamTracer in the
 * terminal: RK4-integrated traces from an inlet rake, ribbon-ised and coloured by
 * speed. Returns a GPU mesh with scalars pre-normalised to 0..1 (`range` is m/s).
 */
export async function extractStreamlines(
	caseDir: string,
	near: NearField = DEFAULT_NEAR,
	opts: StreamlineOptions = {},
	signal?: AbortSignal,
): Promise<VizMesh | null> {
	if (!(await ensureVtk(caseDir, { signal })).ok) return null;
	const raw = loadVolume(caseDir);
	return raw ? buildStreamlines(raw, "U", near, opts) : null;
}

/**
 * Find a named POINT_DATA scalar (a VTK FIELD array "<name> <comp> <nTuples> float
 * <values…>") starting at token `from`; vector fields (comp>1) reduce to magnitude.
 */
function findPointScalar(
	tok: string[],
	from: number,
	field: string,
	nP: number,
): Float32Array | undefined {
	for (let j = from; j < tok.length - 3; j++) {
		if (tok[j] === field && +tok[j + 2] === nP && tok[j + 3] === "float") {
			const comp = +tok[j + 1];
			let k = j + 4;
			const sc = new Float32Array(nP);
			for (let p = 0; p < nP; p++) {
				if (comp === 1) sc[p] = +tok[k++];
				else {
					let m = 0;
					for (let c = 0; c < comp; c++) {
						const v = +tok[k++];
						m += v * v;
					}
					sc[p] = Math.sqrt(m);
				}
			}
			return sc;
		}
	}
	return undefined;
}

/** Assemble flat positions + per-vertex scalars (and the scalar range) from tris. */
function buildSurfaceField(
	pts: Float32Array,
	tris: [number, number, number][],
	sc: Float32Array | undefined,
	field: string,
): SurfaceField {
	const positions = new Float32Array(tris.length * 9);
	const scalars = sc ? new Float32Array(tris.length * 3) : undefined;
	let o = 0;
	let so = 0;
	let sMin = Number.POSITIVE_INFINITY;
	let sMax = Number.NEGATIVE_INFINITY;
	for (const [a, b, c] of tris) {
		for (const vi of [a, b, c]) {
			positions[o++] = pts[vi * 3];
			positions[o++] = pts[vi * 3 + 1];
			positions[o++] = pts[vi * 3 + 2];
			if (scalars && sc) {
				const v = sc[vi];
				scalars[so++] = v;
				if (v < sMin) sMin = v;
				if (v > sMax) sMax = v;
			}
		}
	}
	return { positions, scalars, range: sc ? [sMin, sMax] : [0, 1], field };
}

/**
 * Parse a legacy-ASCII VTK polydata surface (as written by foamToVTK) into a
 * triangulated, per-vertex-scalar mesh. Handles POINTS, POLYGONS (fan-triangulated)
 * and a named POINT_DATA FIELD array; vector fields are reduced to magnitude.
 */
export function parseSurfaceVtk(text: string, field = "p"): SurfaceField | null {
	const tok = text.split(/\s+/).filter(Boolean);
	let i = 0;
	const find = (s: string): void => {
		while (i < tok.length && tok[i] !== s) i++;
	};

	find("POINTS");
	if (i >= tok.length) return null;
	const nP = +tok[i + 1];
	i += 3;
	const pts = new Float32Array(nP * 3);
	for (let k = 0; k < nP * 3; k++) pts[k] = +tok[i++];

	find("POLYGONS");
	if (i >= tok.length) return null;
	const polyStream = +tok[i + 2]; // total ints in the connectivity stream
	i += 3;
	const end = i + polyStream;
	const tris: [number, number, number][] = [];
	while (i < end && i < tok.length) {
		const c = +tok[i++];
		const idx: number[] = [];
		for (let k = 0; k < c; k++) idx.push(+tok[i++]);
		for (let k = 1; k < c - 1; k++) tris.push([idx[0], idx[k], idx[k + 1]]); // fan
	}
	if (!tris.length) return null;

	find("POINT_DATA");
	const sc = findPointScalar(tok, i, field, nP);
	return buildSurfaceField(pts, tris, sc, field);
}

/**
 * Whitespace-delimited number scanner over a VTK string — parses directly into
 * typed-array arenas with a hand-rolled float parser (no intermediate token array,
 * no per-number substring), so the multi-MB internal mesh parses in one pass.
 */
class Scan {
	pos = 0;
	private readonly n: number;
	constructor(private readonly s: string) {
		this.n = s.length;
	}
	private skipWs(): void {
		const s = this.s;
		let p = this.pos;
		const n = this.n;
		while (p < n) {
			const c = s.charCodeAt(p);
			if (c === 32 || c === 10 || c === 13 || c === 9) p++;
			else break;
		}
		this.pos = p;
	}
	/** Next whitespace-delimited word, or "" at end. */
	word(): string {
		this.skipWs();
		const start = this.pos;
		const s = this.s;
		let p = start;
		const n = this.n;
		while (p < n) {
			const c = s.charCodeAt(p);
			if (c === 32 || c === 10 || c === 13 || c === 9) break;
			p++;
		}
		this.pos = p;
		return s.slice(start, p);
	}
	/** Advance past the next word === target; false if the end is hit first. */
	to(target: string): boolean {
		for (;;) {
			this.skipWs();
			if (this.pos >= this.n) return false;
			if (this.word() === target) return true;
		}
	}
	/** Parse one float (sign, int, fraction, exponent) at the cursor. */
	float(): number {
		this.skipWs();
		const s = this.s;
		let p = this.pos;
		const n = this.n;
		let neg = false;
		let c = s.charCodeAt(p);
		if (c === 45) {
			neg = true;
			p++;
		} else if (c === 43) p++;
		let val = 0;
		for (; p < n; p++) {
			c = s.charCodeAt(p);
			if (c >= 48 && c <= 57) val = val * 10 + (c - 48);
			else break;
		}
		if (c === 46) {
			p++;
			let f = 0.1;
			for (; p < n; p++) {
				c = s.charCodeAt(p);
				if (c >= 48 && c <= 57) {
					val += (c - 48) * f;
					f *= 0.1;
				} else break;
			}
		}
		if (c === 101 || c === 69) {
			p++;
			let es = 1;
			c = s.charCodeAt(p);
			if (c === 45) {
				es = -1;
				p++;
			} else if (c === 43) p++;
			let e = 0;
			for (; p < n; p++) {
				c = s.charCodeAt(p);
				if (c >= 48 && c <= 57) e = e * 10 + (c - 48);
				else break;
			}
			val *= 10 ** (es * e);
		}
		this.pos = p;
		return neg ? -val : val;
	}
	/** Parse one integer. */
	int(): number {
		return Math.trunc(this.float());
	}
	/** Parse `count` floats into `out` at `off`. */
	floats(out: Float32Array, count: number, off = 0): void {
		for (let k = 0; k < count; k++) out[off + k] = this.float();
	}
}

/** Raw internal mesh: points + spanwise front-face quads + requested fields. */
export interface VolumeRaw {
	pts: Float32Array; // nP*3
	nP: number;
	faces: Int32Array; // nFaces*4 (each cell's first four vertices)
	nFaces: number;
	vectors: Record<string, Float32Array>; // field → nP*3
	scalars: Record<string, Float32Array>; // field → nP
}

/**
 * Parse an internal UNSTRUCTURED_GRID (foamToVTK): points, each cell's spanwise
 * front face (its first four vertices — the y-low face of the extruded 2D mesh),
 * and the requested point fields (vectors kept 3-comp; scalars 1-comp). The shared
 * foundation for the contour, glyph, and streamline views — parse the VTK once.
 */
export function parseVolumeRaw(
	text: string,
	_want: { vectors?: string[]; scalars?: string[]; all?: boolean } = {},
): VolumeRaw | null {
	const sc = new Scan(text);

	if (!sc.to("POINTS")) return null;
	const nP = sc.int();
	sc.word(); // "float"
	const pts = new Float32Array(nP * 3);
	sc.floats(pts, nP * 3);

	if (!sc.to("CELLS")) return null;
	const nC = sc.int();
	sc.int(); // total connectivity-stream ints (unused)
	// Each cell is a hex one layer thick in span (y): 4 verts at one y, 4 at the
	// other. We want the constant-y spanwise face (the true x-z flow-plane quad) —
	// NOT the first four verts (which mix both span stations → degenerate in x-z).
	// Collect the max-y verts and order them CCW around their centroid.
	const faces = new Int32Array(nC * 4);
	let nFaces = 0;
	const cellV: number[] = [];
	for (let c = 0; c < nC; c++) {
		const cnt = sc.int();
		if (cnt <= 0) break;
		cellV.length = 0;
		for (let k = 0; k < cnt; k++) cellV.push(sc.int());
		if (cnt < 8) continue;
		let maxY = Number.NEGATIVE_INFINITY;
		for (const v of cellV) if (pts[v * 3 + 1] > maxY) maxY = pts[v * 3 + 1];
		const q: number[] = [];
		for (const v of cellV) if (Math.abs(pts[v * 3 + 1] - maxY) < 1e-6) q.push(v);
		if (q.length < 4) continue;
		let cx = 0;
		let cz = 0;
		for (let k = 0; k < 4; k++) {
			cx += pts[q[k] * 3];
			cz += pts[q[k] * 3 + 2];
		}
		cx /= 4;
		cz /= 4;
		q.length = 4;
		q.sort(
			(a, b) =>
				Math.atan2(pts[a * 3 + 2] - cz, pts[a * 3] - cx) -
				Math.atan2(pts[b * 3 + 2] - cz, pts[b * 3] - cx),
		);
		faces[nFaces * 4] = q[0];
		faces[nFaces * 4 + 1] = q[1];
		faces[nFaces * 4 + 2] = q[2];
		faces[nFaces * 4 + 3] = q[3];
		nFaces++;
	}

	// Point fields: scan to POINT_DATA (past CELL_TYPES + any CELL_DATA), then walk
	// every FIELD array in one pass into typed arrays. All fields are kept so a
	// colour-by switch never re-parses; callers pick by name.
	const vectors: Record<string, Float32Array> = {};
	const scalars: Record<string, Float32Array> = {};
	if (sc.to("POINT_DATA") && sc.to("FIELD")) {
		sc.word(); // "attributes"
		const count = sc.int();
		for (let f = 0; f < count; f++) {
			const name = sc.word();
			if (!name) break;
			const comp = sc.int();
			const nt = sc.int();
			sc.word(); // "float"
			const arr = new Float32Array(nt * comp);
			sc.floats(arr, nt * comp);
			if (comp === 1) scalars[name] = arr;
			else if (comp === 3) vectors[name] = arr;
		}
	}
	return { pts, nP, faces: faces.subarray(0, nFaces * 4), nFaces, vectors, scalars };
}

// Parse cache: the internal VTK keyed by path+mtime, so colour-by-field switches
// and overlay toggles reuse one parse instead of re-reading + re-parsing ~6 MB.
const volumeCache = new Map<string, { mtimeMs: number; raw: VolumeRaw }>();

/** Parse (or reuse a cached) full VolumeRaw — all fields — for a case's internal VTK. */
function loadVolume(caseDir: string): VolumeRaw | null {
	const vtk = internalVtkPath(caseDir);
	if (!vtk) return null;
	const mtimeMs = statSync(vtk).mtimeMs;
	const hit = volumeCache.get(vtk);
	if (hit && hit.mtimeMs === mtimeMs) return hit.raw;
	const raw = parseVolumeRaw(readFileSync(vtk, "utf-8"), { all: true });
	if (raw) volumeCache.set(vtk, { mtimeMs, raw });
	return raw;
}

/** A point scalar for `field` from a parsed volume — the array, or a vector's magnitude. */
function rawScalar(raw: VolumeRaw, field: string): Float32Array | undefined {
	if (raw.scalars[field]) return raw.scalars[field];
	const v = raw.vectors[field];
	if (!v) return undefined;
	const out = new Float32Array(raw.nP);
	for (let p = 0; p < raw.nP; p++) {
		out[p] = Math.hypot(v[p * 3], v[p * 3 + 1], v[p * 3 + 2]);
	}
	return out;
}

/** Clip a parsed volume's front faces to `near` and build the contour mesh. */
function buildVolumeContour(
	raw: VolumeRaw,
	field: string,
	near: NearField,
): SurfaceField | null {
	const sc = rawScalar(raw, field);
	const tris: [number, number, number][] = [];
	for (let f = 0; f < raw.nFaces; f++) {
		const a = raw.faces[f * 4];
		const b = raw.faces[f * 4 + 1];
		const c = raw.faces[f * 4 + 2];
		const d = raw.faces[f * 4 + 3];
		let inside = true;
		for (const v of [a, b, c, d]) {
			const x = raw.pts[v * 3];
			const z = raw.pts[v * 3 + 2];
			if (x < near.xmin || x > near.xmax || z < near.zmin || z > near.zmax) {
				inside = false;
				break;
			}
		}
		if (!inside) continue;
		tris.push([a, b, c], [a, c, d]);
	}
	if (!tris.length) return null;
	return buildSurfaceField(raw.pts, tris, sc, field);
}

/**
 * Build the near-field flow-plane contour mesh from a parsed volume: each cell's
 * front face clipped to `near`, fan-triangulated, coloured by the named scalar.
 * The in-terminal equivalent of ParaView's contour view.
 */
export function parseVolumeField(
	text: string,
	field = "p",
	near: NearField = DEFAULT_NEAR,
): SurfaceField | null {
	const raw = parseVolumeRaw(text, { vectors: [field], scalars: [field] });
	if (!raw) return null;
	return buildVolumeContour(raw, field, near);
}
