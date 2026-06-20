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
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface OpenFOAMStatus {
	available: boolean;
	version: string | null;
	/** the etc/bashrc that activates the environment */
	bashrc: string | null;
	/** $FOAM_TUTORIALS once sourced */
	tutorialsDir: string | null;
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
			`source '${found}' >/dev/null 2>&1; printf '%s\\n%s\\n%s' "$WM_PROJECT_VERSION" "$FOAM_TUTORIALS" "$(command -v foamRun)"`,
		],
		{ encoding: "utf-8" },
	);
	const [version, tutorials, foamRun] = (probe.stdout ?? "").split("\n");
	if (version?.trim() && foamRun?.trim()) {
		status.available = true;
		status.version = version.trim();
		status.tutorialsDir = tutorials?.trim() || null;
	}
	cached = status;
	return status;
}

/** Reset the cached detection (e.g. after the user installs OpenFOAM). */
export function resetOpenFOAMCache(): void {
	cached = null;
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

	// One sourced shell does setup + the run; foamRun's residual log streams out.
	const script = [
		// Source first — OpenFOAM's bashrc returns non-zero, which would trip `set -e`.
		`source '${status.bashrc}' >/dev/null 2>&1 || true`,
		"set -e",
		`rm -rf '${caseDir}'`,
		`mkdir -p '${caseDir}'`,
		`cp -r '${tutorial}/.' '${caseDir}/'`,
		`mkdir -p '${caseDir}/constant/geometry'`,
		`cp '${geometry}' '${caseDir}/constant/geometry/'`,
		`cd '${caseDir}'`,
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
