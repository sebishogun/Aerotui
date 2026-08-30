/**
 * OpenVSP Service Layer
 * High-level TypeScript API for OpenVSP integration
 *
 * Uses Python subprocess to communicate with OpenVSP's Python API
 */

import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, unlinkSync, copyFileSync, chmodSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { getDataDir } from "../../core/paths";
import { spawnBoundedText } from "../../core/streams";
import { createSessionFileLock } from "./session-lock";
import { createAirfoil, exportAirfoilDat } from "../../core/airfoil";
import { findCompatiblePythonAsync } from "./installer";
import { resolveCommandPathAsync } from "../../core/paths";
import { pythonCmdAsync } from "../deps/checker";
import { type WingDefinition, validateWing } from "./wing-builder";
import {
	DEMO_MODELS,
	type DemoModelDef,
	getDemoModel,
	presetSurfaces,
} from "./demo-presets";
import type { AircraftPreset } from "./param-geometry";

// LD_LIBRARY_PATH with ~/.local/lib for libcminpack
const getLibraryPath = () => {
	const localLib = join(homedir(), ".local", "lib");
	const current = process.env.LD_LIBRARY_PATH || "";
	return current ? `${localLib}:${current}` : localLib;
};

// =============================================================================
// Security: Python string escaping
// =============================================================================

/**
 * Escape a string for safe embedding inside a Python double-quoted string literal.
 *
 * Handles: backslash, double-quote, single-quote, newline, carriage return,
 * null byte, and all other ASCII control characters (0x01-0x1f, 0x7f).
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional — must match control chars to escape them
const PYTHON_ESCAPE_RE = /[\\'"'\n\r\x00-\x1f\x7f]/g;

export function escapePythonString(s: string): string {
	return s.replace(PYTHON_ESCAPE_RE, (ch) => {
		switch (ch) {
			case "\\": return "\\\\";
			case '"':  return '\\"';
			case "'":  return "\\'";
			case "\n": return "\\n";
			case "\r": return "\\r";
			case "\0": return "\\x00";
			default:   return `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}`;
		}
	});
}

/**
 * Canonical case-insensitive wing-type check. The OpenVSP Python API reports a
 * wing's type name as "Wing" (`GetGeomTypeName`), while the internal builders
 * hard-code "WING" in the in-memory model — a strict `!== "WING"` comparison
 * rejected every component loaded from a real .vsp3 (round-1 finding). One
 * predicate is the fix everywhere a type string is compared.
 */
export function isWingType(type: string): boolean {
	return type.toLowerCase() === "wing";
}

/**
 * Validate that a value is a finite number and return its string representation.
 * Throws if the value is not a valid finite number.
 */
function safeNum(value: unknown, name: string): string {
	const n = typeof value === "number" ? value : parseFloat(String(value));
	if (!Number.isFinite(n)) {
		throw new Error(`Invalid numeric value for ${name}: ${String(value)}`);
	}
	return String(n);
}
import type {
	VSPServiceStatus,
	VSPModel,
	VSPGeomInfo,
	WingGeomParams,
	FuselageGeomParams,
	VSPAeroConfig,
	VSPAeroResult,
	VSPAeroPolar,
	ExportOptions,
	VSPMassProperties,
} from "./types";

// =============================================================================
// Service Configuration
// =============================================================================

const VSP_PYTHON_SCRIPT_DIR = join(dirname(import.meta.path), "scripts");
const DEFAULT_TIMEOUT = 60000; // 60 seconds

// Session file for persisting the OpenVSP model between Python subprocess calls.
// Lives under the user-private ~/.aerotui (created 0700) rather than the shared,
// world-writable /tmp: a predictable name in /tmp let another local user pre-plant
// a symlink there and have our writes follow it onto an arbitrary file
// (CWE-59/CWE-377). The home dir isn't writable by others, so no such planting.
// getDataDir honors AEROTUI_HOME (isolation family).
const VSP_SESSION_DIR = getDataDir();
try {
	mkdirSync(VSP_SESSION_DIR, { recursive: true, mode: 0o700 });
} catch {
	/* dir already exists or can't be created; writers surface their own errors */
}
export const VSP_TEMP_MODEL_PATH = join(VSP_SESSION_DIR, "aerotui-vsp-session.vsp3");

// =============================================================================
// Owner-private temp workspace for VSP/FEA artifacts
// =============================================================================

/**
 * Owner-private temp workspace for every VSP/FEA artifact (bridge scripts,
 * args/results, lofted-wing airfoil dats, mesh files). Lives under the 0700
 * AEROTUI data dir (honors AEROTUI_HOME) instead of a predictable,
 * world-writable /tmp name: a pre-planted symlink at /tmp/aerotui-vsp* could
 * redirect our writes onto an arbitrary file (CWE-59/CWE-377). No other user
 * can write into the data dir, so fixed names here are safe; per-call files
 * still carry unique suffixes for concurrency. Recomputes per call (no module
 * cache — tests run several files per process under different AEROTUI_HOMEs).
 */
export function getVSPTempDir(): string {
	// getDataDir() at CALL time — the module-level VSP_SESSION_DIR is captured
	// at import, before a test can point AEROTUI_HOME at an isolated dir.
	const dir = join(getDataDir(), "vsp-tmp");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	try {
		chmodSync(dir, 0o700);
	} catch {
		/* best-effort — the data dir is already owner-private */
	}
	return dir;
}

/**
 * Delete the working session model on a clean quit. In-memory VSP state clears
 * with the process; this temp .vsp3 is the only thing that survives a restart, so
 * removing it means UNSAVED work resets on quit (as the user expects) — a model
 * you want to keep must be saved/exported to a named file. (A crash leaves it in
 * place as a recovery breadcrumb; only the clean exit path clears it.)
 */
export function clearVspSessionModel(): void {
	try {
		if (existsSync(VSP_TEMP_MODEL_PATH)) unlinkSync(VSP_TEMP_MODEL_PATH);
	} catch {
		/* best-effort */
	}
}

// =============================================================================
// Generated airfoil .dat lifecycle (buildAircraft's wing section)
// =============================================================================

/**
 * A generated airfoil `.dat` handed to OpenVSP's ReadFileAirfoil, with the
 * cleanup that must run in a `finally` once the build subprocess has read it.
 */
export interface TempAirfoilDat {
	/** Absolute path of the .dat file. */
	path: string;
	/** Remove the .dat (idempotent; safe to call twice). */
	cleanup: () => void;
}

/**
 * Write a generated airfoil `.dat` under the owner-private VSP workspace with
 * collision-safe naming (mkdtemp — exclusive creation, no predictable name a
 * symlink could pre-plant). The TUI's handleBuildAircraft used to write
 * /tmp/aerotui-wing-<pid>-<ts>.dat and never remove it — a world-writable
 * predictable-ish name that leaked on both success and throw (round-2
 * finding). Callers MUST run `cleanup()` in a finally: the .dat is only read
 * by the bridge subprocess during the build.
 */
export function createTempAirfoilDat(airfoil: string): TempAirfoilDat {
	const dir = mkdtempSync(join(getVSPTempDir(), "airfoil-"));
	const path = join(dir, "wing.dat");
	writeFileSync(path, exportAirfoilDat(createAirfoil(airfoil)), "utf8");
	return {
		path,
		cleanup: () => {
			try {
				rmSync(dir, { recursive: true, force: true });
			} catch {
				/* best-effort — the workspace is owner-private */
			}
		},
	};
}

// =============================================================================
// Service Status
// =============================================================================

let cachedStatus: VSPServiceStatus | null = null;
let statusGeneration = 0;
let inflightGeneration = -1;
let inflightStatus: Promise<VSPServiceStatus> | null = null;

/**
 * Check if OpenVSP is available on the system — TRULY async: every probe is a
 * bounded Bun.spawn (never spawnSync), the interpreter is resolved via
 * findCompatiblePythonAsync, and the independent `vsp` binary / Python import
 * / `vspaero` probes run in parallel. Memoised with a generation guard: a
 * probe that was in flight when the cache was cleared can never write its
 * stale result back.
 */
export async function checkVSPAvailability(): Promise<VSPServiceStatus> {
	if (cachedStatus) return cachedStatus;
	if (inflightStatus) return inflightStatus;
	const gen = statusGeneration;
	inflightGeneration = gen;
	inflightStatus = (async () => {
		const status = await probeVSPStatus();
		if (gen === statusGeneration) cachedStatus = status;
		return status;
	})().finally(() => {
		if (inflightGeneration === gen) inflightStatus = null;
	});
	return inflightStatus;
}

async function fileExists(p: string): Promise<boolean> {
	try {
		return await Bun.file(p).exists();
	} catch {
		return false;
	}
}

/** The parallel vsp / Python import / vspaero probe (bounded, async). */
async function probeVSPStatus(): Promise<VSPServiceStatus> {
	const status: VSPServiceStatus = {
		available: false,
		pythonApiAvailable: false,
		vspaeroAvailable: false,
	};

	const homeDir = process.env.HOME || process.env.USERPROFILE || "";
	const vspPaths = [
		join(homeDir, ".local/bin/vsp"),
		join(homeDir, ".local/bin/vspscript"),
		"/usr/bin/vsp",
		"/usr/local/bin/vsp",
		"/usr/bin/vspscript",
		"/usr/local/bin/vspscript",
		"/opt/openvsp/vsp",
		"/opt/OpenVSP/vsp",
	];
	const vspaeroPaths = [
		join(homeDir, ".local/bin/vspaero"),
		"/usr/bin/vspaero",
		"/usr/local/bin/vspaero",
		"/opt/openvsp/vspaero",
		"/opt/OpenVSP/vspaero",
	];

	const [vspPath, pyProbe, vspaeroPath] = await Promise.all([
		(async () => {
			for (const p of vspPaths) {
				if (await fileExists(p)) return p;
			}
			return resolveCommandPathAsync("vsp");
		})(),
		(async () => {
			// Async interpreter resolution — the sync twins would block the TUI.
			const compat = await findCompatiblePythonAsync();
			const py = compat?.path ?? (await pythonCmdAsync());
			if (!py) return null;
			const res = await spawnBoundedText(
				py,
				[
					"-c",
					"import openvsp, os; print(openvsp.GetVSPVersion()); d=os.path.dirname(openvsp.__file__); v=os.path.join(d,'vspaero'); print(v if os.path.exists(v) else '')",
				],
				{ timeoutMs: 5000, env: { LD_LIBRARY_PATH: getLibraryPath() } },
			);
			if (res?.status !== 0) return null;
			const lines = res.stdout.trim().split("\n");
			return {
				version: (lines[0] || "OpenVSP").trim(),
				pythonPath: py,
				pythonSource: compat?.source,
				hasBundledVspaero: !!lines[1]?.trim(),
			};
		})(),
		(async () => {
			for (const p of vspaeroPaths) {
				if (await fileExists(p)) return p;
			}
			return resolveCommandPathAsync("vspaero");
		})(),
	]);

	if (vspPath) {
		status.executablePath = vspPath;
		status.available = true;
	}
	if (pyProbe) {
		status.pythonApiAvailable = true;
		status.version = pyProbe.version;
		status.pythonPath = pyProbe.pythonPath;
		status.pythonSource = pyProbe.pythonSource;
		status.available = true;
		if (pyProbe.hasBundledVspaero) status.vspaeroAvailable = true;
	}
	if (vspaeroPath) status.vspaeroAvailable = true;

	return status;
}

/**
 * Clear cached status (useful after installation). Also drops any in-flight
 * probe: a stale result can never be cached over a newer refresh.
 */
export function clearStatusCache(): void {
	statusGeneration++;
	cachedStatus = null;
	inflightStatus = null;
}

// =============================================================================
// Python Script Execution
// =============================================================================

export interface PythonScriptResult<T> {
	success: boolean;
	data?: T;
	error?: string;
	stdout?: string;
	stderr?: string;
}

/**
 * Turn an abnormal OpenVSP subprocess exit (no result file written) into a
 * human/agent-actionable message. OpenVSP's FEA mesher can hard-crash
 * (SIGSEGV → exit code `null`) on degenerate part placements — it prints
 * "Can't find point in LookupPnt" to stderr just before dying. Subprocess
 * isolation keeps the TUI alive; this surfaces *why* it failed.
 */
export function interpretVSPCrash(
	code: number | null,
	stdout: string,
	stderr: string,
	signal: NodeJS.Signals | null = null,
): string {
	// OpenVSP's C++ mesher prints diagnostics to stdout, Python tracebacks to
	// stderr — scan both.
	const combined = `${stdout}\n${stderr}`;
	const tail = combined.trim().split("\n").slice(-4).join(" ").slice(-400);
	// A timeout-kill sends SIGTERM (code null) — that's NOT a segfault. Say so, or a
	// slow-but-fine VSPAERO/mesh sweep sends the user hunting a nonexistent crash.
	if (signal === "SIGTERM" || signal === "SIGKILL") {
		return `OpenVSP operation timed out (killed after the time limit) — try fewer alpha points, a coarser mesh, or a longer timeout.${tail ? ` ${tail}` : ""}`;
	}
	if (/LookupPnt|Can't find point/i.test(combined)) {
		return (
			"OpenVSP FEA mesher could not resolve a part intersection " +
			"(degenerate placement — e.g. a spar at/aft of mid-chord crossing the thin " +
			"trailing edge, or coincident parts). Move the part forward/off the seam or " +
			"coarsen the mesh and retry." + (tail ? ` [${tail}]` : "")
		);
	}
	if (code === null) {
		// killed by a signal (segfault/abort) rather than a clean non-zero exit
		return `OpenVSP crashed (likely a mesher segfault on this geometry).${tail ? ` ${tail}` : ""}`;
	}
	return `OpenVSP process exited with code ${code}.${tail ? ` ${tail}` : ""}`;
}

// Monotonic per-process counter for temp-file names. `Date.now()` alone collides
// when two VSP scripts run in the same millisecond (the TUI fires the model load
// alongside its preview/status effects) — one call's cleanup then deletes another's
// result file, so a genuine load reads nothing and reports 0 geometries. pid + seq
// guarantees uniqueness within and across processes.
let vspScriptSeq = 0;

// =============================================================================
// Session-file lock (cross-process bridge serialization)
// =============================================================================
// Every bridge call spawns a fresh Python subprocess that READS and WRITES the
// shared session model (VSP_TEMP_MODEL_PATH). Overlapping calls — the TUI and
// the MCP server sharing one AEROTUI_HOME, or two concurrent requests in a
// single process — would interleave their reads/writes (torn file, last-writer
// clobber). The lock lives in session-lock.ts: ONE SQLite write transaction IS
// the lock (Bun SQLite, busy_timeout=0, async BEGIN IMMEDIATE poll, held
// across the op, COMMIT/ROLLBACK + close in finally). A dead holder is
// released by SQLite's journal recovery on the next access — no stale
// pid/token/mtime protocol. The DB sits inside the owner-private
// getVSPTempDir() (symlink/private-path policy identical to all VSP artifacts).
const sessionFileLock = createSessionFileLock({
	lockPath: () => join(getVSPTempDir(), SESSION_LOCK_NAME),
});
const SESSION_LOCK_NAME = "vsp-session.lock.db";

/**
 * Execute a Python script that uses the OpenVSP API
 */
export async function runVSPPythonScript<T>(
	script: string,
	args: Record<string, unknown> = {},
	timeout = DEFAULT_TIMEOUT,
): Promise<PythonScriptResult<T>> {
	const status = await checkVSPAvailability();

	if (!status.pythonApiAvailable) {
		return {
			success: false,
			error: "OpenVSP Python API not available. Install OpenVSP with Python support.",
		};
	}

	// The bridge reads AND writes the shared session .vsp3 in a fresh
	// subprocess — serialize every bridge call across processes (F1) so a
	// concurrent caller never reads a half-written session model.
	return sessionFileLock.withLock(async () => {
	// Create temp file for script — inside the owner-private workspace, NOT a
	// predictable world-writable /tmp/aerotui-vsp name a symlink could redirect.
	const tempDir = getVSPTempDir();

	// Unique per call (pid + monotonic seq) so concurrent VSP scripts never share
	// a script/args/result path — a shared name races the cleanup unlink below.
	const token = `${process.pid}_${Date.now()}_${vspScriptSeq++}`;
	const scriptPath = join(tempDir, `vsp_script_${token}.py`);
	const argsPath = join(tempDir, `vsp_args_${token}.json`);
	const resultPath = join(tempDir, `vsp_result_${token}.json`);

	// Write args to JSON file
	writeFileSync(argsPath, JSON.stringify(args));

	// Create the Python script wrapper
	const safeArgsPath = escapePythonString(argsPath);
	const safeResultPath = escapePythonString(resultPath);
	const wrappedScript = `
import sys
import json
import openvsp as vsp

# Load arguments
with open('${safeArgsPath}', 'r') as f:
    args = json.load(f)

result = {"success": False, "data": None, "error": None}

try:
    # User script
${script.split('\n').map(line => '    ' + line).join('\n')}

    result["success"] = True
except Exception as e:
    result["error"] = str(e)

# Write result
with open('${safeResultPath}', 'w') as f:
    json.dump(result, f)
`;

	writeFileSync(scriptPath, wrappedScript);

	// Use the same OpenVSP-capable interpreter the availability check found,
	// not a bare "python3" — that resolves to a system Python without the
	// openvsp module in MCP/agent/compiled-binary PATH contexts (where the
	// mise/pyenv shims are absent), which silently breaks every VSP op.
	// Resolution is async (findCompatiblePythonAsync) — never the sync twin.
	const pythonBin =
		status.pythonPath ??
		(await findCompatiblePythonAsync())?.path ??
		(await pythonCmdAsync());

	// Bounded async run: the deadline kills AND reaps the child; the
	// signalCode lets the close path report a timeout-kill as "timed out"
	// rather than a segfault (interpretVSPCrash).
	const res = await spawnBoundedText(pythonBin, [scriptPath], {
		timeoutMs: timeout,
		env: { LD_LIBRARY_PATH: getLibraryPath() },
	});

	try {
		// Read result
		if (existsSync(resultPath)) {
			const resultData = JSON.parse(readFileSync(resultPath, "utf-8"));
			return {
				success: resultData.success,
				data: resultData.data,
				error: resultData.error,
				stdout: res?.stdout,
				stderr: res?.stderr,
			};
		}
		// No result file — interpret the abnormal exit (signal-aware).
		return {
			success: false,
			error: interpretVSPCrash(res?.status ?? null, res?.stdout ?? "", res?.stderr ?? "", res?.signalCode ?? null),
			stdout: res?.stdout,
			stderr: res?.stderr,
		};
	} catch (e) {
		return {
			success: false,
			error: `Failed to parse result: ${e}`,
			stdout: res?.stdout,
			stderr: res?.stderr,
		};
	} finally {
		// Remove all three temp files on EVERY path (success, crash, parse-fail,
		// spawn-error, timeout) — otherwise a failed/timed-out call leaks its
		// vsp_script_*.py + vsp_args_*.json into the workspace forever.
		for (const p of [scriptPath, argsPath, resultPath]) {
			try {
				if (existsSync(p)) unlinkSync(p);
			} catch {
				/* ignore cleanup errors */
			}
		}
	}
	});
}

// =============================================================================
// Model Operations
// =============================================================================

/**
 * Create a new empty OpenVSP model
 * Saves to temp file to persist state between Python subprocess calls
 */
export async function createModel(name = "Untitled"): Promise<PythonScriptResult<VSPModel>> {
	const safeName = escapePythonString(name);
	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const script = `
vsp.ClearVSPModel()
vsp.SetVSP3FileName("${safeName}")

# Save to temp file to persist state between subprocess calls
vsp.WriteVSPFile("${safeTempPath}", vsp.SET_ALL)

result["data"] = {
    "name": "${safeName}",
    "geometries": [],
    "modified": False,
    "version": vsp.GetVSPVersion(),
    "tempPath": "${safeTempPath}"
}
`;

	return runVSPPythonScript<VSPModel>(script);
}

/**
 * Load an existing OpenVSP model
 */
export async function loadModel(filePath: string): Promise<PythonScriptResult<VSPModel>> {
	const safeFilePath = escapePythonString(filePath);
	const script = `
import os
vsp.ClearVSPModel()
vsp.ReadVSPFile("${safeFilePath}")

geom_ids = vsp.FindGeoms()
geometries = []

for gid in geom_ids:
    geom_info = {
        "id": gid,
        "name": vsp.GetGeomName(gid),
        "type": vsp.GetGeomTypeName(gid),
        "parent": vsp.GetGeomParent(gid) if vsp.GetGeomParent(gid) else None,
        "children": list(vsp.GetGeomChildren(gid))
    }
    geometries.append(geom_info)

result["data"] = {
    "filePath": "${safeFilePath}",
    "name": os.path.splitext(os.path.basename("${safeFilePath}"))[0],
    "geometries": geometries,
    "modified": False,
    "version": vsp.GetVSPVersion()
}
`;

	return runVSPPythonScript<VSPModel>(script);
}

/**
 * Save current model to file
 * Loads from temp file, then saves to target path
 */
export async function saveModel(filePath: string): Promise<PythonScriptResult<boolean>> {
	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const safeFilePath = escapePythonString(filePath);
	const script = `
import os

# Load model from temp file if it exists
if os.path.exists("${safeTempPath}"):
    vsp.ReadVSPFile("${safeTempPath}")
else:
    result["error"] = "No model to save. Create a model first."
    result["data"] = False

if not result.get("error"):
    # Expand home directory if needed
    output_path = os.path.expanduser("${safeFilePath}")
    vsp.WriteVSPFile(output_path, vsp.SET_ALL)
    result["data"] = True
`;

	return runVSPPythonScript<boolean>(script);
}

// =============================================================================
// Geometry Creation
// =============================================================================

/**
 * Add a wing geometry to the model
 * Loads from temp file, adds wing, saves back
 */
export async function addWing(params: WingGeomParams): Promise<PythonScriptResult<VSPGeomInfo>> {
	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const safeName = escapePythonString(params.name);
	const safeSpan = safeNum(params.span, "span");
	const safeRootChord = safeNum(params.rootChord, "rootChord");

	let optionalLines = "";
	if (params.tipChord != null) {
		optionalLines += `vsp.SetParmVal(wing_id, "Tip_Chord", "XSec_1", ${safeNum(params.tipChord, "tipChord")})\n`;
	}
	if (params.sweep != null) {
		optionalLines += `vsp.SetParmVal(wing_id, "Sweep", "XSec_1", ${safeNum(params.sweep, "sweep")})\n`;
	}
	if (params.dihedral != null) {
		optionalLines += `vsp.SetParmVal(wing_id, "Dihedral", "XSec_1", ${safeNum(params.dihedral, "dihedral")})\n`;
	}
	if (params.twist != null) {
		optionalLines += `vsp.SetParmVal(wing_id, "Twist", "XSec_1", ${safeNum(params.twist, "twist")})\n`;
	}
	// Surface placement (aft/high tails) + a vertical fin (roll 90° about x) — so a
	// demo aircraft's stabilisers sit in the real .vsp3, matching the wireframe.
	if (params.xLoc != null) {
		optionalLines += `vsp.SetParmVal(wing_id, "X_Rel_Location", "XForm", ${safeNum(params.xLoc, "xLoc")})\n`;
	}
	if (params.zLoc != null) {
		optionalLines += `vsp.SetParmVal(wing_id, "Z_Rel_Location", "XForm", ${safeNum(params.zLoc, "zLoc")})\n`;
	}
	if (params.vertical) {
		optionalLines += `vsp.SetParmVal(wing_id, "X_Rel_Rotation", "XForm", 90)\n`;
	}

	let airfoilLines = "";
	if (params.airfoilFile) {
		const safeAirfoilFile = escapePythonString(params.airfoilFile);
		airfoilLines = `
vsp.ChangeXSecShape(vsp.GetXSecSurf(wing_id, 0), 0, vsp.XS_FILE_AIRFOIL)
vsp.ChangeXSecShape(vsp.GetXSecSurf(wing_id, 0), 1, vsp.XS_FILE_AIRFOIL)
vsp.ReadFileAirfoil(vsp.GetXSec(vsp.GetXSecSurf(wing_id, 0), 0), "${safeAirfoilFile}")
vsp.ReadFileAirfoil(vsp.GetXSec(vsp.GetXSecSurf(wing_id, 0), 1), "${safeAirfoilFile}")
`;
	}

	const script = `
import os

# Load existing model from temp file if it exists
if os.path.exists("${safeTempPath}"):
    vsp.ReadVSPFile("${safeTempPath}")

# Add wing
wing_id = vsp.AddGeom("WING", "")
vsp.SetGeomName(wing_id, "${safeName}")

# Set span
vsp.SetParmVal(wing_id, "TotalSpan", "WingGeom", ${safeSpan})

# Set root chord
vsp.SetParmVal(wing_id, "Root_Chord", "XSec_1", ${safeRootChord})

# Set optional parameters
${optionalLines}
# Load airfoil if specified
${airfoilLines}

vsp.Update()

# Save back to temp file to persist state
vsp.WriteVSPFile("${safeTempPath}", vsp.SET_ALL)

result["data"] = {
    "id": wing_id,
    "name": "${safeName}",
    "type": "WING",
    "children": []
}
`;

	return runVSPPythonScript<VSPGeomInfo>(script);
}

/**
 * Build a MULTI-SECTION wing lofted from library airfoils — the wing builder.
 * Each station carries its own airfoil (exported to a .dat and loaded per XSec
 * via ReadFileAirfoil) + chord; each segment sets Span/Sweep/Dihedral/Twist on
 * its XSec_i group. The result is a real .vsp3 the Analyze + CFD tabs can use.
 */
export async function buildLoftedWing(def: WingDefinition): Promise<PythonScriptResult<VSPGeomInfo>> {
	const invalid = validateWing(def);
	if (invalid) return { success: false, error: invalid };

	// Export each station's airfoil to a .dat ReadFileAirfoil can load. The dir
	// is mkdtemp'd inside the owner-private workspace (collision-safe by
	// construction) and removed once the bridge run finishes — these dats are
	// only read during the run, so they must not linger in a world-writable
	// /tmp or survive into the next build (round-1 finding).
	const datDir = mkdtempSync(join(getVSPTempDir(), "airfoils-"));
	const datPaths: string[] = [];
	for (let i = 0; i < def.stations.length; i++) {
		try {
			const dat = exportAirfoilDat(createAirfoil(def.stations[i].airfoil));
			const p = join(datDir, `station_${i}.dat`);
			writeFileSync(p, dat, "utf8");
			datPaths.push(p);
		} catch {
			rmSync(datDir, { recursive: true, force: true });
			return { success: false, error: `station ${i + 1}: unknown airfoil "${def.stations[i].airfoil}"` };
		}
	}

	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const safeName = escapePythonString(def.name || "Wing");
	const N = def.segments.length; // section count (N+1 stations)
	const insertLines = Array.from(
		{ length: Math.max(0, N - 1) },
		() => "vsp.InsertXSec(wing_id, vsp.GetNumXSec(vsp.GetXSecSurf(wing_id, 0)) - 1, vsp.XS_FILE_AIRFOIL)",
	).join("\n");

	// Root chord (station 0) lives on XSec_1; section i (1..N) sets its geometry.
	let sectionLines = `vsp.SetParmVal(wing_id, "Root_Chord", "XSec_1", ${safeNum(def.stations[0].chord, "chord0")})\n`;
	for (let i = 1; i <= N; i++) {
		const seg = def.segments[i - 1];
		const st = def.stations[i];
		const g = `"XSec_${i}"`;
		sectionLines += `vsp.SetParmVal(wing_id, "Span", ${g}, ${safeNum(seg.span, "span")})\n`;
		sectionLines += `vsp.SetParmVal(wing_id, "Tip_Chord", ${g}, ${safeNum(st.chord, "chord")})\n`;
		sectionLines += `vsp.SetParmVal(wing_id, "Sweep", ${g}, ${safeNum(seg.sweep ?? 0, "sweep")})\n`;
		sectionLines += `vsp.SetParmVal(wing_id, "Dihedral", ${g}, ${safeNum(seg.dihedral ?? 0, "dihedral")})\n`;
		if (st.twist != null)
			sectionLines += `vsp.SetParmVal(wing_id, "Twist", ${g}, ${safeNum(st.twist, "twist")})\n`;
	}

	// Per-station airfoils (XSec 0..N).
	let airfoilLines = "xsurf = vsp.GetXSecSurf(wing_id, 0)\n";
	for (let j = 0; j < datPaths.length; j++) {
		airfoilLines += `vsp.ChangeXSecShape(xsurf, ${j}, vsp.XS_FILE_AIRFOIL)\n`;
		airfoilLines += `vsp.ReadFileAirfoil(vsp.GetXSec(xsurf, ${j}), "${escapePythonString(datPaths[j])}")\n`;
	}

	const script = `
# Build a FRESH single-wing model — don't append to whatever was in the session
# (repeated builds would stack wings and wreck the VSPAERO reference).
vsp.ClearVSPModel()
wing_id = vsp.AddGeom("WING", "")
vsp.SetGeomName(wing_id, "${safeName}")
${insertLines}
vsp.Update()
${sectionLines}
${airfoilLines}
vsp.Update()
vsp.WriteVSPFile("${safeTempPath}", vsp.SET_ALL)
result["data"] = {"id": wing_id, "name": "${safeName}", "type": "WING", "children": [], "stations": ${def.stations.length}}
`;
	try {
		return await runVSPPythonScript<VSPGeomInfo>(script);
	} finally {
		// The dats are read by the subprocess only — drop them on every path
		// (success, crash, parse failure, timeout).
		rmSync(datDir, { recursive: true, force: true });
	}
}

/**
 * Add a fuselage geometry to the model
 * Loads from temp file, adds fuselage, saves back
 */
export async function addFuselage(params: FuselageGeomParams): Promise<PythonScriptResult<VSPGeomInfo>> {
	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const safeName = escapePythonString(params.name);
	const safeLength = safeNum(params.length, "length");
	const safeDiameter = safeNum(params.diameter, "diameter");

	const script = `
import os

# Load existing model from temp file if it exists
if os.path.exists("${safeTempPath}"):
    vsp.ReadVSPFile("${safeTempPath}")

# Add fuselage
fuse_id = vsp.AddGeom("FUSELAGE", "")
vsp.SetGeomName(fuse_id, "${safeName}")

# Set length
vsp.SetParmVal(fuse_id, "Length", "Design", ${safeLength})

# Calculate diameter from cross-sections
# For simplicity, set max width
vsp.SetParmVal(fuse_id, "Ellipse_Width", "XSecCurve_1", ${safeDiameter})
vsp.SetParmVal(fuse_id, "Ellipse_Height", "XSecCurve_1", ${safeDiameter})

vsp.Update()

# Save back to temp file to persist state
vsp.WriteVSPFile("${safeTempPath}", vsp.SET_ALL)

result["data"] = {
    "id": fuse_id,
    "name": "${safeName}",
    "type": "FUSELAGE",
    "children": []
}
`;

	return runVSPPythonScript<VSPGeomInfo>(script);
}

// =============================================================================
// Analysis Operations
// =============================================================================

/**
 * Run VSPAERO analysis
 * Loads model from temp file first
 */
export async function runVSPAero(config: VSPAeroConfig): Promise<PythonScriptResult<VSPAeroPolar>> {
	const alphas = Array.isArray(config.alpha) ? config.alpha : [config.alpha];
	// Validate all alpha values are finite numbers
	const safeAlphas = alphas.map((a, i) => safeNum(a, `alpha[${i}]`));
	// VSPAERO runs a UNIFORM sweep (AlphaStart→AlphaEnd in AlphaNpts steps), so a
	// non-uniform array like [0,3,10] would be SILENTLY solved at [0,5,10]. Reject
	// it up front — the caller should pass a uniform range or solve alphas separately.
	if (alphas.length >= 3) {
		const first = alphas[0];
		const step = (alphas[alphas.length - 1] - first) / (alphas.length - 1);
		const uniform = alphas.every((a, i) => Math.abs(a - (first + i * step)) < 1e-6);
		if (!uniform) {
			return {
				success: false,
				error: `VSPAERO only runs a UNIFORM alpha sweep; [${alphas.join(", ")}] is non-uniform and would be solved at evenly-spaced alphas instead. Pass a uniform range (e.g. start/end + N points) or run each alpha separately.`,
			};
		}
	}
	const alphaList = `[${safeAlphas.join(", ")}]`;

	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const safeMach = safeNum(config.mach, "mach");
	const safeBeta = safeNum(config.beta ?? 0, "beta");
	const reLine =
		config.reynoldsNumber != null
			? `vsp.SetDoubleAnalysisInput(sweep_name, "ReCref", [${safeNum(config.reynoldsNumber, "reynoldsNumber")}], 0)\n`
			: "";

	// Reference area/span/chord for coefficient normalisation. In OpenVSP 3.46
	// these are SWEEP ANALYSIS INPUTS (not the settings-container parms the old
	// code set, which had no effect — VSPAERO fell back to its placeholder
	// Sref=100 and every CL came out ~10× too small). When the caller gives
	// explicit refs → manual (RefFlag=0); otherwise reference off the model's
	// first wing (RefFlag=1 + WingID) so Sref/bref/cref are the real planform.
	const manualRefs =
		config.refArea != null || config.refSpan != null || config.refChord != null;
	let refLines = "";
	if (manualRefs) {
		refLines += `vsp.SetIntAnalysisInput(sweep_name, "RefFlag", [0], 0)\n`;
		if (config.refArea != null)
			refLines += `vsp.SetDoubleAnalysisInput(sweep_name, "Sref", [${safeNum(config.refArea, "refArea")}], 0)\n`;
		if (config.refSpan != null)
			refLines += `vsp.SetDoubleAnalysisInput(sweep_name, "bref", [${safeNum(config.refSpan, "refSpan")}], 0)\n`;
		if (config.refChord != null)
			refLines += `vsp.SetDoubleAnalysisInput(sweep_name, "cref", [${safeNum(config.refChord, "refChord")}], 0)\n`;
	} else {
		refLines +=
			`# Auto-reference off the first wing so Sref/bref/cref are the real planform.\n` +
			`_wings = [g for g in vsp.FindGeoms() if vsp.GetGeomTypeName(g).lower() == "wing"]\n` +
			`if _wings:\n` +
			`    vsp.SetIntAnalysisInput(sweep_name, "RefFlag", [1], 0)\n` +
			`    vsp.SetStringAnalysisInput(sweep_name, "WingID", [_wings[0]], 0)\n`;
	}

	// config.analysisType (vortex_lattice/panel) is accepted for API
	// compatibility but no longer maps to a VSPAERO input — OpenVSP 3.46 removed
	// the "AnalysisMethod" input; the method follows the geometry set.
	void config.analysisType;

	let cpuLine = "";
	if (config.numCpuThreads != null) {
		cpuLine = `vsp.SetIntAnalysisInput(sweep_name, "NCPU", [${safeNum(config.numCpuThreads, "numCpuThreads")}], 0)`;
	}

	// Safely serialize config for embedding in Python — escape for Python string context
	const safeConfigJson = escapePythonString(JSON.stringify(config));

	const script = `
import time
import json
import os

start_time = time.time()

# Load model from temp file if it exists
if os.path.exists("${safeTempPath}"):
    vsp.ReadVSPFile("${safeTempPath}")

# VSPAERO derives its output filenames (.vspgeom/.polar/.history) from the
# model's NAME and writes them to the CWD — a model loaded from a temp path is
# treated as "Unnamed", so the solve wrote Unnamed.polar to nowhere and every
# result came back empty. Write the model under a real name in a dedicated run
# dir and cd there so the geometry + solver files land where VSPAERO reads them.
run_dir = os.path.join(os.path.dirname("${safeTempPath}"), "vspaero_run")
os.makedirs(run_dir, exist_ok=True)
os.chdir(run_dir)
model_path = os.path.join(run_dir, "aerotui_vspaero.vsp3")
vsp.WriteVSPFile(model_path, vsp.SET_ALL)
vsp.Update()

# Compute geometry — MUST be ExecAnalysis'd: this is what writes the .vspgeom
# file the solver loads. (The old code did a manual ComputeDegenGeom that never
# produced the file, so the sweep had no geometry.)
geom_name = "VSPAEROComputeGeometry"
vsp.SetAnalysisInputDefaults(geom_name)
vsp.ExecAnalysis(geom_name)

# Set up sweep analysis
sweep_name = "VSPAEROSweep"
vsp.SetAnalysisInputDefaults(sweep_name)

# Reference values (Sref/bref/cref) — these are SWEEP inputs in 3.46.
${refLines}

# Set alphas
alphas = ${alphaList}
vsp.SetDoubleAnalysisInput(sweep_name, "AlphaStart", [alphas[0]], 0)
vsp.SetDoubleAnalysisInput(sweep_name, "AlphaEnd", [alphas[-1] if len(alphas) > 1 else alphas[0]], 0)
vsp.SetIntAnalysisInput(sweep_name, "AlphaNpts", [len(alphas)], 0)

# Set Mach
vsp.SetDoubleAnalysisInput(sweep_name, "MachStart", [${safeMach}], 0)
vsp.SetDoubleAnalysisInput(sweep_name, "MachEnd", [${safeMach}], 0)
vsp.SetIntAnalysisInput(sweep_name, "MachNpts", [1], 0)

# Set beta
vsp.SetDoubleAnalysisInput(sweep_name, "BetaStart", [${safeBeta}], 0)
vsp.SetDoubleAnalysisInput(sweep_name, "BetaEnd", [${safeBeta}], 0)
vsp.SetIntAnalysisInput(sweep_name, "BetaNpts", [1], 0)

# Reference Reynolds number (only when provided)
${reLine}
# NOTE: the "AnalysisMethod" input was REMOVED in OpenVSP 3.46 (setting it
# errors). The VLM (thin) vs panel (thick) choice is now made by which geometry
# set feeds the solver; the defaults handle our single-wing/​full-model cases.

# Number of threads
${cpuLine}

# Run analysis (returns a wrapper results ID; the actual polar lives in named
# result containers that we look up by NAME, exactly like the Mass_Properties
# extraction below).
rid = vsp.ExecAnalysis(sweep_name)

results = []
diagnostics = {}

# Coerce NaN/inf → 0. VSPAERO emits NaN for span efficiency (E) at alpha=0
# where CDi≈0, and Python's json.dumps writes a bare "NaN" that is NOT valid
# JSON — so a single NaN made the whole result unparseable (empty results).
def _fin(v):
    try:
        return v if (v == v and abs(v) != float("inf")) else 0.0
    except:
        return 0.0

# Read a numeric column, tolerating field-name drift across OpenVSP versions
# (e.g. Alpha vs AoA, CDtot vs CD). Returns [] when none of the candidates exist.
def _col(res_id, *names):
    for nm in names:
        try:
            if vsp.GetNumData(res_id, nm) > 0:
                return [_fin(x) for x in vsp.GetDoubleResults(res_id, nm, 0)]
        except:
            pass
    return []

# Preferred path: the summary polar holds parallel arrays over every sweep point.
polar_id = vsp.FindLatestResultsID("VSPAERO_Polar")
if polar_id:
    # Field names in OpenVSP 3.46's VSPAERO_Polar: CLtot/CDtot/CMytot/Alpha/L_D
    # (the older CL/CMy names don't exist — that's the other half of the
    # empty-results bug). Candidates keep the old names for back-compat.
    alpha_data = _col(polar_id, "Alpha", "AoA")
    cl_data = _col(polar_id, "CLtot", "CL")
    cdi_data = _col(polar_id, "CDi")
    cdtot_data = _col(polar_id, "CDtot", "CD")
    cy_data = _col(polar_id, "CStot", "CS", "CY")
    cmx_data = _col(polar_id, "CMxtot", "CMx")
    cmy_data = _col(polar_id, "CMytot", "CMy")
    cmz_data = _col(polar_id, "CMztot", "CMz")
    e_data = _col(polar_id, "E")
    npts = max(len(cl_data), len(alpha_data))
    for j in range(npts):
        def _g(arr):
            return arr[j] if j < len(arr) else 0
        results.append({
            "alpha": _g(alpha_data),
            "beta": ${safeBeta},
            "mach": ${safeMach},
            "CL": _g(cl_data),
            "CDi": _g(cdi_data),
            "CDtot": _g(cdtot_data) if cdtot_data else _g(cdi_data),
            "CY": _g(cy_data),
            "CMx": _g(cmx_data),
            "CMy": _g(cmy_data),
            "CMz": _g(cmz_data),
            "CFx": 0, "CFy": 0, "CFz": 0,
            "E": _g(e_data),
            "converged": True
        })

# Fallback: no polar container — pull the converged (last) iteration from each
# per-point VSPAERO_History container instead.
if not results:
    nhist = vsp.GetNumResults("VSPAERO_History")
    for i in range(nhist):
        hid = vsp.FindResultsID("VSPAERO_History", i)
        if not hid:
            continue
        cl = _col(hid, "CLtot", "CL")
        if not cl:
            continue
        a = _col(hid, "Alpha", "AoA")
        cdt = _col(hid, "CDtot", "CD")
        cdi = _col(hid, "CDi")
        cy = _col(hid, "CStot", "CS", "CY")
        cmx = _col(hid, "CMxtot", "CMx")
        cmy = _col(hid, "CMytot", "CMy")
        cmz = _col(hid, "CMztot", "CMz")
        e = _col(hid, "E")
        last = lambda arr, d=0: (arr[-1] if arr else d)
        results.append({
            "alpha": last(a),
            "beta": ${safeBeta},
            "mach": ${safeMach},
            "CL": last(cl),
            "CDi": last(cdi),
            "CDtot": last(cdt) if cdt else last(cdi),
            "CY": last(cy),
            "CMx": last(cmx),
            "CMy": last(cmy),
            "CMz": last(cmz),
            "CFx": 0, "CFy": 0, "CFz": 0,
            "E": last(e),
            "converged": True
        })

# Surface WHY extraction came back empty instead of failing silently, so an
# unexpected OpenVSP build is diagnosable from the result rather than guesswork.
if not results:
    try:
        diagnostics["resultNames"] = list(vsp.GetAllResultsNames())
    except:
        diagnostics["resultNames"] = []
    diagnostics["hint"] = "VSPAERO produced no CL data — check that the model has a lifting surface and VSPAERO ran"

elapsed = time.time() - start_time

result["data"] = {
    "config": json.loads("${safeConfigJson}"),
    "results": results,
    "diagnostics": diagnostics,
    "analysisTime": elapsed
}
`;

	return runVSPPythonScript<VSPAeroPolar>(script, {}, 300000); // 5 minute timeout for analysis
}

// =============================================================================
// Export Operations
// =============================================================================

/**
 * Export model to specified format
 */
export async function exportModel(options: ExportOptions): Promise<PythonScriptResult<string>> {
	const formatMap: Record<string, string> = {
		stl: "vsp.EXPORT_STL",
		obj: "vsp.EXPORT_OBJ",
		step: "vsp.EXPORT_STEP",
		iges: "vsp.EXPORT_IGES",
		selig: "vsp.EXPORT_SELIG_AIRFOIL",
		bezier: "vsp.EXPORT_BEZIER_AIRFOIL",
		dxf: "vsp.EXPORT_DXF",
		svg: "vsp.EXPORT_SVG",
		pov: "vsp.EXPORT_POVRAY",
		x3d: "vsp.EXPORT_X3D",
	};

	const exportType = formatMap[options.format];
	if (!exportType) {
		// Don't silently fall back to STL — a typo'd format used to write an STL with
		// the wrong extension. Fail loudly with the supported set instead.
		throw new Error(
			`Unknown export format '${options.format}'. Supported: ${Object.keys(formatMap).join(", ")}`,
		);
	}
	const safeOutputPath = escapePythonString(options.outputPath);
	// Export the CURRENT working model. Each script runs in a fresh interpreter, so
	// we must ReadVSPFile the session model first — otherwise ExportFile writes an
	// empty geometry set. An explicit sourcePath overrides the session model.
	const safeSourcePath = escapePythonString(options.sourcePath ?? VSP_TEMP_MODEL_PATH);

	const script = `
import os
output_path = "${safeOutputPath}"

if os.path.exists("${safeSourcePath}"):
    vsp.ReadVSPFile("${safeSourcePath}")

# Export
vsp.ExportFile(output_path, vsp.SET_ALL, ${exportType})

result["data"] = output_path
`;

	return runVSPPythonScript<string>(script);
}

/**
 * Publish a .vsp3 as the shared session model (VSP_TEMP_MODEL_PATH) so every
 * downstream op — export, section extract, VSPAERO, FEA, the wireframe preview —
 * operates on it. This is what "import a model" means: it becomes THE working model.
 */
export function publishModelToSession(srcPath: string): void {
	if (srcPath === VSP_TEMP_MODEL_PATH) return;
	mkdirSync(dirname(VSP_TEMP_MODEL_PATH), { recursive: true });
	copyFileSync(srcPath, VSP_TEMP_MODEL_PATH);
}

// =============================================================================
// Mass Properties
// =============================================================================

/**
 * Compute mass properties for the model
 */
export async function computeMassProperties(): Promise<PythonScriptResult<VSPMassProperties>> {
	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);
	const script = `
import os
# Each script runs in a fresh interpreter — load the working model first, or
# ComputeMassProps runs on an empty model and returns zeros.
if os.path.exists("${safeTempPath}"):
    vsp.ReadVSPFile("${safeTempPath}")

# Compute mass properties. OpenVSP 3.x wants (geom_set, num_slices, slice_dir);
# 20 slices along X (0) is a sane default for an aircraft.
vsp.ComputeMassProps(vsp.SET_ALL, 20, 0)

# Get results
mass_rid = vsp.FindLatestResultsID("Mass_Properties")

mass = vsp.GetDoubleResults(mass_rid, "Total_Mass", 0)[0] if vsp.GetNumData(mass_rid, "Total_Mass") > 0 else 0
cg_x = vsp.GetDoubleResults(mass_rid, "Total_CG_X", 0)[0] if vsp.GetNumData(mass_rid, "Total_CG_X") > 0 else 0
cg_y = vsp.GetDoubleResults(mass_rid, "Total_CG_Y", 0)[0] if vsp.GetNumData(mass_rid, "Total_CG_Y") > 0 else 0
cg_z = vsp.GetDoubleResults(mass_rid, "Total_CG_Z", 0)[0] if vsp.GetNumData(mass_rid, "Total_CG_Z") > 0 else 0
ixx = vsp.GetDoubleResults(mass_rid, "Total_Ixx", 0)[0] if vsp.GetNumData(mass_rid, "Total_Ixx") > 0 else 0
iyy = vsp.GetDoubleResults(mass_rid, "Total_Iyy", 0)[0] if vsp.GetNumData(mass_rid, "Total_Iyy") > 0 else 0
izz = vsp.GetDoubleResults(mass_rid, "Total_Izz", 0)[0] if vsp.GetNumData(mass_rid, "Total_Izz") > 0 else 0
ixy = vsp.GetDoubleResults(mass_rid, "Total_Ixy", 0)[0] if vsp.GetNumData(mass_rid, "Total_Ixy") > 0 else 0
ixz = vsp.GetDoubleResults(mass_rid, "Total_Ixz", 0)[0] if vsp.GetNumData(mass_rid, "Total_Ixz") > 0 else 0
iyz = vsp.GetDoubleResults(mass_rid, "Total_Iyz", 0)[0] if vsp.GetNumData(mass_rid, "Total_Iyz") > 0 else 0

result["data"] = {
    "mass": mass,
    "cgX": cg_x,
    "cgY": cg_y,
    "cgZ": cg_z,
    "ixx": ixx,
    "iyy": iyy,
    "izz": izz,
    "ixy": ixy,
    "ixz": ixz,
    "iyz": iyz
}
`;

	return runVSPPythonScript<VSPMassProperties>(script);
}

// =============================================================================
// Airfoil Integration
// =============================================================================

/**
 * Import an airfoil from AeroTUI into OpenVSP
 */
export async function importAirfoilToWing(
	wingId: string,
	airfoilDatPath: string,
	sectionIndex = 0,
): Promise<PythonScriptResult<boolean>> {
	const safeWingId = escapePythonString(wingId);
	const safeAirfoilPath = escapePythonString(airfoilDatPath);
	const safeSectionIndex = safeNum(sectionIndex, "sectionIndex");
	const safeTempPath = escapePythonString(VSP_TEMP_MODEL_PATH);

	const script = `
import os

# Load the working model first — this ran on an empty fresh interpreter before, so
# GetXSecSurf() got an invalid id, every call no-op'd, no exception was raised, and
# the wrapper reported success while nothing happened (a silent failure). And with
# no WriteVSPFile the change never persisted. Read + write the session to fix both.
if not os.path.exists("${safeTempPath}"):
    raise Exception("No working model — build or load one first")
vsp.ReadVSPFile("${safeTempPath}")

wing_id = "${safeWingId}"
airfoil_path = "${safeAirfoilPath}"
section_idx = ${safeSectionIndex}

if vsp.GetGeomTypeName(wing_id).lower() != "wing":
    raise Exception(f"Not a wing (or not in the model): {wing_id}")

# Get the XSec surface
xsec_surf = vsp.GetXSecSurf(wing_id, 0)

# Change to file airfoil type
vsp.ChangeXSecShape(xsec_surf, section_idx, vsp.XS_FILE_AIRFOIL)

# Read the airfoil file
xsec = vsp.GetXSec(xsec_surf, section_idx)
vsp.ReadFileAirfoil(xsec, airfoil_path)

vsp.Update()

# Persist so the change survives into the next op.
vsp.WriteVSPFile("${safeTempPath}", vsp.SET_ALL)

result["data"] = True
`;

	return runVSPPythonScript<boolean>(script);
}

// =============================================================================
// Airfoil Extraction
// =============================================================================

/**
 * Extract airfoil coordinates from a wing at a spanwise station
 * Uses OpenVSP Python API to get cross-section coordinates
 */
export async function extractAirfoilFromWing(
	componentId: string,
	station: number,
	modelPath: string = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<{ x: number[]; y: number[]; name: string }>> {
	const safeComponentId = escapePythonString(componentId);
	const safeStation = safeNum(station, "station");
	// Read from the given model file (defaults to the shared session model) so the
	// CLI can extract straight from an arbitrary .vsp3 without publishing to session.
	const safeTempPath = escapePythonString(modelPath);

	const script = `
import os
import math

# Load model from temp file if it exists
if os.path.exists("${safeTempPath}"):
    vsp.ReadVSPFile("${safeTempPath}")

wing_id = "${safeComponentId}"
station = ${safeStation}

# Verify this is a wing (case-insensitive: OpenVSP reports "Wing", we store "WING")
geom_type = vsp.GetGeomTypeName(wing_id)
if geom_type.lower() != "wing":
    result["error"] = f"Component is not a wing: {geom_type}"
else:
    # Get the XSec surface
    xsec_surf = vsp.GetXSecSurf(wing_id, 0)
    num_xsec = vsp.GetNumXSec(xsec_surf)
    
    if num_xsec == 0:
        result["error"] = "Wing has no cross-sections"
    else:
        # Map station (0-1) to section index
        section_idx = int(round(station * (num_xsec - 1)))
        section_idx = max(0, min(section_idx, num_xsec - 1))
        
        # Get the XSec
        xsec = vsp.GetXSec(xsec_surf, section_idx)
        
        # Extract the airfoil contour. vec3d components MUST come out via .x()/.y()
        # (raw vec3d objects are not JSON-serialisable — that was the extract bug).
        af_name = vsp.GetGeomName(wing_id) + "_station_" + str(round(station, 2))
        try:
            # Primary: the XSec's own upper/lower point lists (high-res, normalized
            # 0..1 chord). Assemble in Selig order: TE -> upper -> LE -> lower -> TE.
            upper = vsp.GetAirfoilUpperPnts(xsec)  # LE -> TE, vector<vec3d>
            lower = vsp.GetAirfoilLowerPnts(xsec)  # LE -> TE, vector<vec3d>
            if len(upper) < 3 or len(lower) < 3:
                raise Exception("XSec returned too few surface points")
            contour = list(reversed(upper)) + list(lower)[1:]  # drop duplicate LE
            x_coords = [p.x() for p in contour]
            y_coords = [p.y() for p in contour]
            if len(x_coords) < 10:
                raise Exception("assembled contour too short")
            result["data"] = {"x": x_coords, "y": y_coords, "name": af_name}
        except Exception as e1:
            try:
                # Fallback 1: GetAirfoilCoordinates returns a closed contour of vec3d.
                pnts = vsp.GetAirfoilCoordinates(wing_id, station)
                x_coords = [p.x() for p in pnts]
                y_coords = [p.y() for p in pnts]
                if len(x_coords) < 10:
                    raise Exception("GetAirfoilCoordinates returned insufficient points")
                result["data"] = {"x": x_coords, "y": y_coords, "name": af_name}
            except Exception as e2:
                try:
                    # Fallback 2: tessellate the surface directly (x chord, z thickness).
                    num_pts = 101
                    coords_x = []
                    coords_y = []
                    for i in range(num_pts):
                        u = float(i) / float(num_pts - 1)
                        pnt = vsp.CompPnt01(wing_id, 0, u, station)
                        coords_x.append(pnt.x())
                        coords_y.append(pnt.z())
                    if len(coords_x) > 0:
                        min_x = min(coords_x)
                        max_x = max(coords_x)
                        chord = max_x - min_x
                        if chord > 1e-10:
                            coords_x = [(x - min_x) / chord for x in coords_x]
                            coords_y = [y / chord for y in coords_y]
                    result["data"] = {"x": coords_x, "y": coords_y, "name": af_name}
                except Exception as e3:
                    result["error"] = f"Failed to extract airfoil coordinates: {str(e1)} | {str(e2)} | {str(e3)}"
`;

	return runVSPPythonScript<{ x: number[]; y: number[]; name: string }>(script);
}

// =============================================================================
// Convenience Functions
// =============================================================================

/**
 * Quick check if OpenVSP is available (cached)
 */
export async function isAvailable(): Promise<boolean> {
	const status = await checkVSPAvailability();
	return status.available || status.pythonApiAvailable;
}

/**
 * Get version string
 */
export async function getVersion(): Promise<string | null> {
	const status = await checkVSPAvailability();
	return status.version ?? null;
}

// =============================================================================
// VSPService Class Wrapper
// =============================================================================

/**
 * VSPService class provides a convenient wrapper around all OpenVSP functions
 * for use in CLI and TUI contexts.
 */
export class VSPService {
	private currentModel: VSPModel | null = null;

	/**
	 * Check if OpenVSP is available on the system
	 */
	async checkAvailability(): Promise<VSPServiceStatus> {
		return checkVSPAvailability();
	}

	/**
	 * Create a new empty OpenVSP model
	 */
	async createModel(name = "Untitled"): Promise<VSPModel> {
		const result = await createModel(name);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to create model");
		}
		this.currentModel = result.data;
		return result.data;
	}

	/**
	 * Load an existing OpenVSP model
	 */
	async loadModel(filePath: string): Promise<VSPModel> {
		const result = await loadModel(filePath);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to load model");
		}
		this.currentModel = result.data;
		return result.data;
	}

	/**
	 * Save the current model to a file
	 */
	async saveModel(filePath: string): Promise<void> {
		const result = await saveModel(filePath);
		if (!result.success) {
			throw new Error(result.error || "Failed to save model");
		}
		if (this.currentModel) {
			this.currentModel.filePath = filePath;
			this.currentModel.modified = false;
		}
	}

	/**
	 * Add a wing geometry to the current model
	 */
	async addWing(params: WingGeomParams): Promise<string> {
		const result = await addWing(params);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to add wing");
		}
		if (this.currentModel) {
			this.currentModel.geometries.push(result.data);
			this.currentModel.modified = true;
		}
		return result.data.id;
	}

	/** Build a multi-section wing lofted from library airfoils (the wing builder). */
	async buildWing(def: WingDefinition): Promise<VSPGeomInfo> {
		const result = await buildLoftedWing(def);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to build wing");
		}
		// buildLoftedWing already wrote the wing to the session .vsp3. Register it in the
		// in-memory model so vsp_extract_airfoil / vsp_list_components see it — without
		// this, buildWing (unlike vsp_add_wing, which createModel's first) left
		// currentModel null and every follow-up reported "No model loaded". Construct the
		// model in place rather than createModel(), which would overwrite the session file.
		if (!this.currentModel) {
			this.currentModel = {
				name: def.name ?? "wing",
				geometries: [],
				modified: true,
				filePath: VSP_TEMP_MODEL_PATH,
			};
		}
		this.currentModel.geometries.push(result.data);
		this.currentModel.modified = true;
		return result.data;
	}

	/**
	 * Add a fuselage geometry to the current model
	 */
	async addFuselage(params: FuselageGeomParams): Promise<string> {
		const result = await addFuselage(params);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to add fuselage");
		}
		if (this.currentModel) {
			this.currentModel.geometries.push(result.data);
			this.currentModel.modified = true;
		}
		return result.data.id;
	}

	/**
	 * Build a ready-made demo aircraft (a distinct, realistic airframe — wing +
	 * horizontal/vertical tails + fuselage) from the shared preset library. One
	 * path for the TUI, CLI and MCP so they all produce the SAME .vsp3 geometry.
	 */
	async createDemo(type: string): Promise<DemoModelDef> {
		const def = getDemoModel(type);
		if (!def) {
			throw new Error(
				`unknown demo type "${type}" — try: ${DEMO_MODELS.map((d) => d.type).join(", ")}`,
			);
		}
		await this.buildAircraft(def.name, def.preset);
		return def;
	}

	/**
	 * Assemble a full aircraft (main wing + optional H/V tails + fuselage) from an
	 * AircraftPreset into ONE model, persisted to the session .vsp3. Generalises the
	 * demo build so a user-designed airframe (Aircraft Designer / CLI / MCP) produces
	 * the same real geometry the demos do — ready for the wireframe, VSPAERO and CFD.
	 */
	async buildAircraft(name: string, preset: AircraftPreset): Promise<void> {
		if (!preset?.wing) {
			throw new Error("aircraft preset needs a 'wing' ({span, rootChord, …})");
		}
		// Default every geom name. The documented CLI/agent JSON omits them, and an
		// undefined name reached escapePythonString(params.name) → "s.replace" of
		// undefined, crashing the whole build (pass-9 #2).
		const normalized: AircraftPreset = {
			wing: { ...preset.wing, name: preset.wing.name || "Wing" },
			hTail: preset.hTail ? { ...preset.hTail, name: preset.hTail.name || "HTail" } : undefined,
			vTail: preset.vTail ? { ...preset.vTail, name: preset.vTail.name || "VTail" } : undefined,
			fuselage: preset.fuselage
				? { ...preset.fuselage, name: preset.fuselage.name || "Fuselage" }
				: undefined,
		};
		await this.createModel(name);
		for (const surface of presetSurfaces(normalized)) {
			await this.addWing(surface);
		}
		if (normalized.fuselage) await this.addFuselage(normalized.fuselage);
	}

	/**
	 * Run VSPAERO analysis on the current model
	 */
	async runVSPAero(config: VSPAeroConfig): Promise<VSPAeroPolar> {
		const result = await runVSPAero(config);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to run VSPAERO");
		}
		return result.data;
	}

	/**
	 * Export the current model to a file
	 */
	async exportModel(options: ExportOptions): Promise<string> {
		const result = await exportModel(options);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to export model");
		}
		return result.data;
	}

	/**
	 * Compute mass properties of the current model
	 */
	async computeMassProperties(): Promise<VSPMassProperties> {
		const result = await computeMassProperties();
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to compute mass properties");
		}
		return result.data;
	}

	/**
	 * Import an airfoil file into a wing section
	 */
	async importAirfoilToWing(
		wingId: string,
		airfoilPath: string,
		sectionIndex = 0,
	): Promise<boolean> {
		const result = await importAirfoilToWing(wingId, airfoilPath, sectionIndex);
		if (!result.success) {
			throw new Error(result.error || "Failed to import airfoil");
		}
		if (this.currentModel) {
			this.currentModel.modified = true;
		}
		return result.data ?? false;
	}

	/**
	 * Get the current model
	 */
	getCurrentModel(): VSPModel | null {
		return this.currentModel;
	}
}
