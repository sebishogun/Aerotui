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
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { AeroResult, Airfoil, Polar } from "../../core/types";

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
	/** streamed solver output, line by line */
	onLog?: (line: string) => void;
	/** abort the run */
	signal?: AbortSignal;
}

export interface FoamResult {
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
		const proc = spawn(
			"bash",
			[
				"-c",
				`source '${status.bashrc}' >/dev/null 2>&1 || true; cd '${caseDir}' && touch case.foam && exec paraview case.foam`,
			],
			{ detached: true, stdio: "ignore", env: { ...process.env, QT_QPA_PLATFORM: "xcb" } },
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
	const mu = (RHO_INF * SPEED * CHORD) / opts.reynolds; // Re = rho*U*c/mu
	const caseDir =
		opts.caseDir ?? join(homedir(), ".local", "share", "aerotui", "openfoam", "run");
	const tutorial = join(status.tutorialsDir, "fluid", "aerofoilNACA0012Steady");
	const geometry = join(status.tutorialsDir, "resources", "geometry", "NACA0012.obj.gz");

	// Geometry: NACA 0012 (the bundled triSurface) unless an airfoil is supplied —
	// then write a triSurface from its coordinates and re-point the case's mesh
	// projection (file + the four shape extents) at it.
	const geomSteps: string[] = [];
	if (opts.airfoil?.coordinates) {
		const { x, y } = opts.airfoil.coordinates;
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
		`source '${status.bashrc}' >/dev/null 2>&1 || true`,
		"set -e",
		`rm -rf '${caseDir}'`,
		`mkdir -p '${caseDir}'`,
		`cp -r '${tutorial}/.' '${caseDir}/'`,
		`mkdir -p '${caseDir}/constant/geometry'`,
		`cd '${caseDir}'`,
		...geomSteps,
		`foamDictionary -entry angleOfAttack -set '${opts.alpha}' 0/U >/dev/null`,
		`foamDictionary -entry speed -set '${SPEED}' 0/U >/dev/null`,
		`foamDictionary -entry magUInf -set '${SPEED}' system/forceCoeffsCompressible >/dev/null`,
		`foamDictionary -entry 'mixture/transport/mu' -set '${mu.toExponential(6)}' constant/physicalProperties >/dev/null`,
		`foamDictionary -entry endTime -set '${iterations}' system/controlDict >/dev/null`,
		`echo '[mesh] blockMesh + extrude...'`,
		`blockMesh >/dev/null 2>&1`,
		`transformPoints "scale=(1 0 1)" >/dev/null 2>&1`,
		`extrudeMesh >/dev/null 2>&1`,
		`echo '[solve] foamRun — ${iterations} iterations (kOmegaSST RANS)...'`,
		`foamRun`,
	].join("\n");

	return new Promise((resolve, reject) => {
		const proc: ChildProcess = spawn("bash", ["-c", script], {
			stdio: ["ignore", "pipe", "pipe"],
			signal: opts.signal,
		});

		let buf = "";
		const emit = (chunk: Buffer) => {
			buf += chunk.toString();
			let nl = buf.indexOf("\n");
			while (nl >= 0) {
				opts.onLog?.(buf.slice(0, nl));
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
				resolve({ ...result, completed: code === 0, caseDir });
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
		} catch {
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

/**
 * Extract the airfoil-surface field (default pressure) from a finished case as a
 * GPU-renderable, scalar-coloured triangle mesh — the data behind the in-terminal
 * "ParaView surface" view. Runs `foamToVTK -ascii -latestTime` to dump the
 * aerofoil patch, then parses its POINTS/POLYGONS/POINT_DATA. Returns null if the
 * case has no results or the patch VTK can't be produced.
 */
export async function extractSurfaceField(
	caseDir: string,
	field = "p",
	signal?: AbortSignal,
): Promise<SurfaceField | null> {
	const status = detectOpenFOAM();
	if (!status.bashrc || !existsSync(caseDir)) return null;
	await runBashQuiet(
		`source '${status.bashrc}' >/dev/null 2>&1 || true; cd '${caseDir}' && foamToVTK -ascii -latestTime >/dev/null 2>&1`,
		signal,
	);
	// foamToVTK writes boundary patches to VTK/<patch>/<patch>_<time>.vtk.
	const vtkPath = spawnSync(
		"bash",
		["-lc", `ls -t '${caseDir}'/VTK/aerofoil/aerofoil_*.vtk 2>/dev/null | head -1`],
		{ encoding: "utf-8" },
	).stdout.trim();
	if (!vtkPath || !existsSync(vtkPath)) return null;
	return parseSurfaceVtk(readFileSync(vtkPath, "utf-8"), field);
}

/**
 * Parse a legacy-ASCII VTK polydata surface (as written by foamToVTK) into a
 * triangulated, per-vertex-scalar mesh. Handles POINTS, POLYGONS (fan-triangulated)
 * and a named POINT_DATA FIELD array ("<name> <comp> <nTuples> float <values…>");
 * vector fields are reduced to magnitude.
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

	// Named scalar in POINT_DATA, written as a FIELD: "<name> <comp> <nTuples> float".
	let sc: Float32Array | undefined;
	find("POINT_DATA");
	let j = i;
	while (j < tok.length - 3) {
		if (tok[j] === field && +tok[j + 2] === nP && tok[j + 3] === "float") {
			const comp = +tok[j + 1];
			j += 4;
			sc = new Float32Array(nP);
			for (let k = 0; k < nP; k++) {
				if (comp === 1) sc[k] = +tok[j++];
				else {
					let m = 0;
					for (let c = 0; c < comp; c++) {
						const v = +tok[j++];
						m += v * v;
					}
					sc[k] = Math.sqrt(m); // vector → magnitude
				}
			}
			break;
		}
		j++;
	}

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
	return {
		positions,
		scalars,
		range: sc ? [sMin, sMax] : [0, 1],
		field,
	};
}
