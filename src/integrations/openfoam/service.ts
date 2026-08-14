/**
 * OpenFOAM integration — high-fidelity steady RANS (kOmegaSST) for airfoils.
 *
 * AeroTUI doesn't install or manage OpenFOAM; it DETECTS an existing install
 * (the `etc/bashrc` that activates it) and drives the bundled
 * `aerofoilNACA0012Steady` tutorial: clone it, set the two clean knobs the case
 * exposes (`angleOfAttack`, freestream `speed`) plus the viscosity for the target
 * Reynolds number, run `blockMesh → extrudeMesh → foamRun`, stream the solver
 * residuals (the "terminal as viewer"), and parse Cl/Cd/Cm from the
 * `forceCoeffsCompressible` function object.
 *
 * Phase 1 is the NACA 0012 case (the tutorial's projection mesh). Arbitrary
 * airfoils (coords → OBJ → mesh) are Phase 2.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { AeroResult, Airfoil, Polar } from "../../core/types";
import { getDataDir } from "../../core/paths";
import {
	type GlyphOptions,
	type StreamlineOptions,
	type VizMesh,
	buildGlyphs,
	buildStreamlines,
} from "./field-viz";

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

export interface FoamRunOptions {
	/** angle of attack, degrees */
	alpha: number;
	/** Reynolds number (chord = 1) */
	reynolds: number;
	/** solver iterations (steady); default 2000 */
	iterations?: number;
	/** case working directory; default ~/.local/share/aerotui/openfoam/run */
	caseDir?: string;
	/**
	 * Airfoil to mesh. Omit for NACA 0012 (the bundled geometry). When given, its
	 * coordinates are turned into a triSurface the case projects onto, so any
	 * airfoil can be run — not just NACA 0012.
	 */
	airfoil?: { name: string; coordinates: { x: number[]; y: number[] } };
	/** freestream speed, m/s (sets the Mach number; default 50 ≈ M0.15). */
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
	caseDir: string;
	/** Cl/Cd vs iteration, for a convergence view */
	history: { iter: number; Cl: number; Cd: number }[];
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

// Fixed low freestream speed → low Mach (~0.15) for incompressible-like aero.
// Reynolds is then set purely by the viscosity: Re = rhoInf * speed * chord / mu.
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

const CANDIDATE_GLOBS = [
	"/opt/OpenFOAM/OpenFOAM-*/etc/bashrc",
	"/opt/openfoam*/etc/bashrc",
	"/usr/lib/openfoam/openfoam*/etc/bashrc",
	"/usr/share/openfoam*/etc/bashrc",
	"$HOME/OpenFOAM/OpenFOAM-*/etc/bashrc",
].join(" ");

let cached: OpenFOAMStatus | null = null;

/** Detect an installed OpenFOAM by locating + sourcing its etc/bashrc. */
export function detectOpenFOAM(): OpenFOAMStatus {
	if (cached) return cached;
	const status: OpenFOAMStatus = {
		available: false,
		version: null,
		bashrc: null,
		tutorialsDir: null,
		paraviewAvailable: false,
	};

	const found = spawnSync(
		"bash",
		["-lc", `ls -d ${CANDIDATE_GLOBS} 2>/dev/null | head -1`],
		{ encoding: "utf-8" },
	).stdout.trim();
	if (!found || !existsSync(found)) {
		cached = status;
		return status;
	}
	status.bashrc = found;

	// Source it and read what we need — version + tutorials dir + a key solver.
	const probe = spawnSync(
		"bash",
		[
			"-c",
			`source '${found}' >/dev/null 2>&1; printf '%s\\n%s\\n%s\\n%s' "$WM_PROJECT_VERSION" "$FOAM_TUTORIALS" "$(command -v foamRun)" "$(command -v paraview || command -v paraFoam)"`,
		],
		{ encoding: "utf-8" },
	);
	const [version, tutorials, foamRun, paraview] = (probe.stdout ?? "").split("\n");
	if (version?.trim() && foamRun?.trim()) {
		status.available = true;
		status.version = version.trim();
		status.tutorialsDir = tutorials?.trim() || null;
		status.paraviewAvailable = !!paraview?.trim();
	}
	cached = status;
	return status;
}

/** Run a bash command and resolve its stdout, never rejecting (async, non-blocking). */
function runBash(args: string[]): Promise<string> {
	return new Promise((resolve) => {
		try {
			const p = spawn("bash", args);
			let out = "";
			p.stdout?.on("data", (d) => {
				out += d.toString();
			});
			p.on("close", () => resolve(out));
			p.on("error", () => resolve(""));
		} catch {
			resolve("");
		}
	});
}

/**
 * Async twin of {@link detectOpenFOAM}: the two bash probes take ~2.5 s cold, so
 * running them with spawnSync froze the CFD tab's first render. This runs them
 * non-blocking (event loop stays free → the tab can paint a loading screen and
 * stay responsive) and shares the same cache, so later visits are instant.
 */
export async function detectOpenFOAMAsync(): Promise<OpenFOAMStatus> {
	if (cached) return cached;
	const status: OpenFOAMStatus = {
		available: false,
		version: null,
		bashrc: null,
		tutorialsDir: null,
		paraviewAvailable: false,
	};

	const found = (
		await runBash(["-lc", `ls -d ${CANDIDATE_GLOBS} 2>/dev/null | head -1`])
	).trim();
	if (!found || !existsSync(found)) {
		cached = status;
		return status;
	}
	status.bashrc = found;

	const probe = await runBash([
		"-c",
		`source '${found}' >/dev/null 2>&1; printf '%s\\n%s\\n%s\\n%s' "$WM_PROJECT_VERSION" "$FOAM_TUTORIALS" "$(command -v foamRun)" "$(command -v paraview || command -v paraFoam)"`,
	]);
	const [version, tutorials, foamRun, paraview] = probe.split("\n");
	if (version?.trim() && foamRun?.trim()) {
		status.available = true;
		status.version = version.trim();
		status.tutorialsDir = tutorials?.trim() || null;
		status.paraviewAvailable = !!paraview?.trim();
	}
	cached = status;
	return status;
}

/** Reset the cached detection (e.g. after the user installs OpenFOAM). */
export function resetOpenFOAMCache(): void {
	cached = null;
}

/**
 * Open a finished case in ParaView — OpenFOAM's built-in viewer. Writes the
 * standard `.foam` stub and launches ParaView detached, forcing the X11 Qt
 * backend (like the OpenVSP GUI) to dodge Wayland issues.
 */
export function openInParaView(caseDir: string): { ok: boolean; error?: string } {
	const status = detectOpenFOAM();
	if (!status.available || !status.bashrc) return { ok: false, error: "OpenFOAM not found" };
	if (!status.paraviewAvailable) {
		return { ok: false, error: "ParaView not found — install it to view the case" };
	}
	if (!existsSync(caseDir)) {
		return { ok: false, error: "no case to view yet — run a solve first" };
	}
	try {
		// caseDir comes from user input (`:foam <path>`) — NEVER splice it into
		// a shell string (a quote in the path escaped the old `cd ${shq(caseDir)}`).
		// Pass it via cwd and hand bashrc over as a positional arg instead.
		writeFileSync(join(caseDir, "case.foam"), "");
		const proc = spawn(
			"bash",
			["-c", 'source "$1" >/dev/null 2>&1 || true; exec paraview case.foam', "paraview-launch", status.bashrc],
			{
				cwd: caseDir,
				detached: true,
				stdio: "ignore",
				env: { ...process.env, QT_QPA_PLATFORM: "xcb" },
			},
		);
		proc.unref();
		return { ok: true };
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : String(e) };
	}
}

/**
 * Run a steady RANS analysis of NACA 0012 at the given alpha + Reynolds. Streams
 * the solver log via onLog and resolves with the converged force coefficients.
 */
export function runAirfoilCFD(opts: FoamRunOptions): Promise<FoamResult> {
	const status = detectOpenFOAM();
	if (!status.available || !status.bashrc || !status.tutorialsDir) {
		return Promise.reject(new Error("OpenFOAM not found on this system"));
	}

	const iterations = Math.max(100, Math.round(opts.iterations ?? 2000));
	const relaxU = opts.relaxU !== undefined ? Math.min(0.95, Math.max(0.1, opts.relaxU)) : undefined;
	const relaxP = opts.relaxP !== undefined ? Math.min(0.9, Math.max(0.05, opts.relaxP)) : undefined;
	const residualTarget =
		opts.residualTarget !== undefined
			? Math.min(1e-2, Math.max(1e-8, opts.residualTarget))
			: undefined;
	const speed = opts.freestreamSpeed ?? SPEED;
	const mu = (RHO_INF * speed * CHORD) / opts.reynolds; // Re = rho*U*c/mu
	const turbModel: TurbulenceModel = opts.turbulenceModel ?? "kOmegaSST";
	const intensityPct = Math.max(0.1, opts.turbulenceIntensity ?? 5);
	const { k: k0, omega: omega0 } = inletTurbulence(speed, intensityPct);
	// Spalart-Allmaras' ν̃ is a few × the molecular viscosity (ν = μ/ρ), not an
	// intensity quantity — the intensity formula over-energises it wildly.
	const nut0 = 3 * (mu / RHO_INF);
	const needsNuTilda = turbModel === "SpalartAllmaras";
	// getDataDir honors AEROTUI_HOME — the old homedir() join let isolated e2e
	// CFD runs write into the user's real data dir (the session-bug family).
	const caseDir = opts.caseDir ?? join(getDataDir(), "openfoam", "run");
	// The run wipes caseDir with `rm -rf` before copying the tutorial in. That's fine for
	// the app-managed default, but a CALLER-supplied caseDir must not clobber arbitrary
	// data — only proceed if it's empty or already an OpenFOAM case (has a `system` dir).
	if (opts.caseDir && existsSync(opts.caseDir)) {
		const entries = readdirSync(opts.caseDir);
		const isCaseOrEmpty =
			entries.length === 0 ||
			entries.includes("system") ||
			entries.some((e) => e.endsWith(".foam"));
		if (!isCaseOrEmpty) {
			return Promise.reject(
				new Error(
					`Refusing to overwrite '${opts.caseDir}' — it is not empty and not an OpenFOAM case; ` +
						`rm -rf would destroy it. Point --case-dir at an empty directory (or omit it).`,
				),
			);
		}
	}
	const tutorial = join(status.tutorialsDir, "fluid", "aerofoilNACA0012Steady");
	const geometry = join(status.tutorialsDir, "resources", "geometry", "NACA0012.obj.gz");

	// Geometry: NACA 0012 (the bundled triSurface) unless an airfoil is supplied —
	// then write a triSurface from its coordinates and re-point the case's mesh
	// projection (file + the four shape extents) at it.
	const geomSteps: string[] = [];
	if (opts.airfoil?.coordinates) {
		const { x, y } = opts.airfoil.coordinates;
		const invalid = validateAirfoilForCfd(x, y);
		if (invalid) {
			return Promise.reject(
				new Error(`Cannot mesh this airfoil for CFD: ${invalid}`),
			);
		}
		const objPath = join(mkdtempSync(join(tmpdir(), "aerotui-foam-")), "airfoil.obj");
		writeFileSync(objPath, airfoilToObj(x, y));
		const e = airfoilExtents(x, y);
		const set = (k: string, v: number) =>
			`foamDictionary -entry 'aerofoil/${k}' -set '${v.toFixed(5)}' system/blockMeshDict >/dev/null`;
		geomSteps.push(
			`cp '${objPath}' constant/geometry/airfoil.obj`,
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
		geomSteps.push(`cp '${geometry}' constant/geometry/`);
	}

	// One sourced shell does setup + the run; foamRun's residual log streams out.
	const script = [
		// Source first — OpenFOAM's bashrc returns non-zero, which would trip `set -e`.
		`source ${shq(status.bashrc)} >/dev/null 2>&1 || true`,
		"set -e",
		`rm -rf ${shq(caseDir)}`,
		`mkdir -p ${shq(caseDir)}`,
		`cp -r '${tutorial}/.' '${caseDir}/'`,
		`mkdir -p '${caseDir}/constant/geometry'`,
		`cd ${shq(caseDir)}`,
		...geomSteps,
		`foamDictionary -entry angleOfAttack -set '${opts.alpha}' 0/U >/dev/null`,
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
		// Numerics knobs — schemes, relaxation, residual-based early stop. All are
		// foamDictionary edits on the tutorial's fvSchemes/fvSolution, so the
		// defaults stay exactly the tutorial's when unset.
		opts.turbSchemeOrder === "second"
			? `foamDictionary -entry 'divSchemes/turbulence' -set 'bounded Gauss linearUpwind limited' system/fvSchemes >/dev/null`
			: "true",
		relaxU !== undefined
			? `foamDictionary -entry 'relaxationFactors/equations/U' -set '${relaxU}' system/fvSolution >/dev/null; foamDictionary -entry 'relaxationFactors/equations/"(k|omega)"' -set '${relaxU}' system/fvSolution >/dev/null`
			: "true",
		relaxP !== undefined
			? `foamDictionary -entry 'relaxationFactors/fields/p' -set '${relaxP}' system/fvSolution >/dev/null`
			: "true",
		residualTarget !== undefined
			? `foamDictionary -entry 'PIMPLE/residualControl/p' -set '${residualTarget.toExponential(1)}' system/fvSolution >/dev/null; foamDictionary -entry 'PIMPLE/residualControl/U' -set '${(residualTarget * 10).toExponential(1)}' system/fvSolution >/dev/null`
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
			? `echo '[post] yPlus'; foamPostProcess -solver fluid -func yPlus -latestTime 2>/dev/null | grep -E 'y\+' || true`
			: "true",
	].join("\n");

	return new Promise((resolve, reject) => {
		const proc: ChildProcess = spawn("bash", ["-c", script], {
			stdio: ["ignore", "pipe", "pipe"],
			signal: opts.signal,
		});

		let buf = "";
		let yPlus: YPlusReport | undefined;
		const emit = (chunk: Buffer) => {
			buf += chunk.toString();
			let nl = buf.indexOf("\n");
			while (nl >= 0) {
				const line = buf.slice(0, nl);
				const yp = parseYPlusLine(line);
				if (yp) yPlus = yp;
				opts.onLog?.(line);
				buf = buf.slice(nl + 1);
				nl = buf.indexOf("\n");
			}
		};
		proc.stdout?.on("data", emit);
		proc.stderr?.on("data", emit);

		proc.on("error", reject);
		proc.on("close", (code) => {
			if (buf) opts.onLog?.(buf);
			try {
				const result = parseForceCoeffs(caseDir);
				resolve({ ...result, completed: code === 0, caseDir, yPlus });
			} catch (e) {
				reject(
					code === 0
						? e
						: new Error(`OpenFOAM run failed (exit ${code}); see the log above`),
				);
			}
		});
	});
}

export interface FoamPolarOptions {
	/** angles of attack to sweep, degrees */
	alphas: number[];
	reynolds: number;
	/** iterations per point (default 1500 — polars favour trend over precision) */
	iterations?: number;
	/** the airfoil to mesh (full object, for the resulting Polar) */
	airfoil: Airfoil;
	/** freestream speed, m/s (sets Mach; default 50) */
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
}

/**
 * Run a CFD alpha-sweep and assemble a Polar (source "openfoam") that overlays
 * directly on the XFOIL/NeuralFoil plots. Points run sequentially (each is a full
 * RANS solve); a point that fails is skipped so one bad alpha doesn't sink the sweep.
 */
export async function runAirfoilPolarCFD(opts: FoamPolarOptions): Promise<Polar> {
	const iterations = opts.iterations ?? 1500;
	const useGenerated = opts.airfoil.id !== "naca-0012" && !!opts.airfoil.coordinates;
	const points: AeroResult[] = [];
	for (let i = 0; i < opts.alphas.length; i++) {
		const alpha = opts.alphas[i];
		try {
			const r = await runAirfoilCFD({
				alpha,
				reynolds: opts.reynolds,
				iterations,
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
			});
			points.push({
				alpha,
				CL: r.Cl,
				CD: r.Cd,
				CM: r.Cm,
				Top_Xtr: 0,
				Bot_Xtr: 0,
				source: "openfoam",
				converged: r.completed,
			});
			opts.onPoint?.(i + 1, opts.alphas.length, alpha, r);
		} catch (error) {
			if (opts.signal?.aborted) throw error;
			// skip this alpha — keep the rest of the sweep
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
	};
}

/**
 * Validate that airfoil coordinates can become a meshable CFD triSurface.
 * Returns a human-readable reason when they can't, else null — so the caller can
 * fail fast with a clear message instead of crashing blockMesh/snappyHexMesh deep
 * in the OpenFOAM pipeline on a degenerate profile.
 */
export function validateAirfoilForCfd(x: number[], y: number[]): string | null {
	if (x.length !== y.length) {
		return `coordinate arrays differ in length (${x.length} x vs ${y.length} y)`;
	}
	if (x.length < 8) {
		return `too few points (${x.length}) to form a surface — need at least 8`;
	}
	for (let i = 0; i < x.length; i++) {
		if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) {
			return "coordinates contain non-finite values (NaN/Infinity)";
		}
	}
	const chord = Math.max(...x) - Math.min(...x);
	const thickness = Math.max(...y) - Math.min(...y);
	if (chord <= 1e-6) return "zero chord (all x equal) — not a usable profile";
	if (thickness <= 1e-6) return "zero thickness (all y equal) — not a usable profile";
	return null;
}

/** Airfoil coordinates → a triSurface OBJ: the 2D profile swept along span (y). */
function airfoilToObj(x: number[], y: number[], span = 0.5): string {
	const n = x.length;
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

/** The four shape extents the blockMeshDict projects from: edges + crests. */
function airfoilExtents(x: number[], y: number[]) {
	let lead = 0;
	let trail = 0;
	let up = 0;
	let lo = 0;
	for (let i = 1; i < x.length; i++) {
		if (x[i] < x[lead]) lead = i;
		if (x[i] > x[trail]) trail = i;
		if (y[i] > y[up]) up = i;
		if (y[i] < y[lo]) lo = i;
	}
	return {
		xLead: x[lead],
		zLead: y[lead],
		xTrail: x[trail],
		zTrail: y[trail],
		xUpper: x[up],
		zUpper: y[up],
		xLower: x[lo],
		zLower: y[lo],
	};
}

/** Read postProcessing/forceCoeffsCompressible/<t>/forceCoeffs.dat → Cl/Cd/Cm. */
function parseForceCoeffs(
	caseDir: string,
): Omit<FoamResult, "completed" | "caseDir"> {
	// columns: Time Cm Cd Cl Cl(f) Cl(r)
	const candidates = [
		join(caseDir, "postProcessing/forceCoeffsCompressible/0/forceCoeffs.dat"),
	];
	const file = candidates.find((f) => existsSync(f));
	if (!file) throw new Error("no force-coefficient output (the solve produced no results)");

	const history: FoamResult["history"] = [];
	for (const line of readFileSync(file, "utf-8").split("\n")) {
		if (!line || line.startsWith("#")) continue;
		const c = line.trim().split(/\s+/).map(Number);
		if (c.length < 4 || c.some(Number.isNaN)) continue;
		history.push({ iter: c[0], Cl: c[3], Cd: c[2] });
	}
	if (history.length === 0) throw new Error("force-coefficient file was empty");

	const last = history[history.length - 1];
	// Cm is column index 1 — re-read the final row for it.
	const finalRow = readFileSync(file, "utf-8")
		.trimEnd()
		.split("\n")
		.filter((l) => l && !l.startsWith("#"))
		.pop()!
		.trim()
		.split(/\s+/)
		.map(Number);

	return {
		Cl: last.Cl,
		Cd: last.Cd,
		Cm: finalRow[1] ?? 0,
		iterations: last.iter,
		history,
	};
}

/** Run a bash script to completion, discarding output (for foamToVTK et al). */
function runBashQuiet(script: string, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const proc = spawn("bash", ["-c", script], { stdio: "ignore", signal });
		proc.on("error", reject);
		proc.on("close", () => resolve());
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
 * Ensure the case has been converted to legacy-ASCII VTK (idempotent — skips if a
 * VTK/*.vtk already exists). foamToVTK writes the internal mesh to VTK/<case>_<t>.vtk
 * and each boundary patch to VTK/<patch>/<patch>_<t>.vtk.
 */
/**
 * POSIX single-quote a string for safe interpolation into a `bash -lc` command.
 * A `'` in a case path (legal on macOS) otherwise closes the quote early and can
 * break the command or execute arbitrary shell. (openInParaView avoids shell
 * strings entirely; these ls/foamToVTK sites still build one, so they must escape.)
 */
function shq(s: string): string {
	return `'${s.replace(/'/g, "'\\''")}'`;
}

async function ensureVtk(caseDir: string, signal?: AbortSignal): Promise<boolean> {
	const status = detectOpenFOAM();
	if (!status.bashrc || !existsSync(caseDir)) return false;
	const existing = spawnSync(
		"bash",
		["-lc", `ls ${shq(caseDir)}/VTK/*.vtk 2>/dev/null | head -1`],
		{ encoding: "utf-8" },
	).stdout.trim();
	if (existing) return true;
	await runBashQuiet(
		`source ${shq(status.bashrc)} >/dev/null 2>&1 || true; cd ${shq(caseDir)} && foamToVTK -ascii -latestTime >/dev/null 2>&1`,
		signal,
	);
	return true;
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
	if (!(await ensureVtk(caseDir, signal))) return null;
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
	if (!(await ensureVtk(caseDir, signal))) return null;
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

/**
 * Inspect a path (a case directory or a `.foam` stub) as a viewable OpenFOAM case:
 * validate it, convert the latest time to VTK, and list its point fields — so
 * AeroTUI can load and render an EXTERNAL simulation result, not just its own runs.
 */
export async function inspectCase(path: string, signal?: AbortSignal): Promise<CaseInfo> {
	let dir = path.trim().replace(/^~(?=\/|$)/, homedir());
	if (/\.(foam|OpenFOAM)$/i.test(dir)) dir = dirname(dir);
	dir = resolve(dir);
	const fail = (error: string): CaseInfo => ({ ok: false, dir, fields: [], error });
	if (!existsSync(dir)) return fail("path not found");
	if (!existsSync(join(dir, "system")) && !existsSync(join(dir, "constant"))) {
		return fail("not an OpenFOAM case (no system/ or constant/)");
	}
	if (!(await ensureVtk(dir, signal))) return fail("foamToVTK failed — is the case solved?");
	const vtk = internalVtkPath(dir);
	if (!vtk) return fail("no internal VTK produced");
	const fields = listVtkFields(readFileSync(vtk, "utf-8"));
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
	if (!(await ensureVtk(caseDir, signal))) return null;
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
	if (!(await ensureVtk(caseDir, signal))) return null;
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
