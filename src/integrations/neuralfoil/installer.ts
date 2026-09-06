/**
 * One-command install of the *real* NeuralFoil ML engine into a managed
 * virtualenv, so users get high-fidelity predictions out of the box instead of
 * the pure-TS analytical estimate. The bridge prefers this venv automatically.
 *
 * Pure spawn-based + a small detection surface; no network or pip is hit unless
 * `installNeuralFoil()` is called.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { getDataDir } from "../../core/paths";
import { spawnBoundedText } from "../../core/streams";
import { findCompatiblePython } from "../openvsp/installer";

const isWin = process.platform === "win32";

/** Managed venv that holds the NeuralFoil install (next to the other app data).
 * getDataDir honors AEROTUI_HOME (isolation family). */
export const NEURALFOIL_VENV_DIR = join(getDataDir(), "neuralfoil-venv");

/** The venv's python interpreter (platform-correct layout). */
export function neuralFoilVenvPython(): string {
	return join(NEURALFOIL_VENV_DIR, isWin ? "Scripts/python.exe" : "bin/python");
}

/**
 * The managed venv's python IF the venv exists, else null. This is a cheap
 * `existsSync` (no subprocess) so it's safe to call on the analysis hot path /
 * every render — the bridge's own timed startup is what actually verifies the
 * import, degrading to the analytical engine if the venv is broken.
 * Cached for the process — installing flips it via {@link clearNeuralFoilCache}.
 */
let _cached: string | null | undefined;
let _selectionGeneration = 0;
/** Detect refresh/install invalidation while an explicit check is running. */
export function neuralFoilSelectionGeneration(): number { return _selectionGeneration; }
export function neuralFoilPython(): string | null {
	if (_cached !== undefined) return _cached;
	const py = neuralFoilVenvPython();
	_cached = existsSync(py) ? py : null;
	return _cached;
}

/** Forget the cached detection (call after an install/uninstall). */
export function clearNeuralFoilCache(): void {
	_selectionGeneration++;
	_cached = undefined;
}

/** Refresh setup evidence and the bridge's shared interpreter selection together. */
export async function refreshNeuralFoilPythonAsync(): Promise<string | null> {
	const generation = ++_selectionGeneration;
	const path = neuralFoilVenvPython();
	let selected: string | null = path;
	try { await stat(path); }
	catch (error) {
		if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") selected = null;
		else throw error;
	}
	if (generation !== _selectionGeneration) throw new Error("NeuralFoil setup changed during interpreter inspection");
	_cached = selected;
	return selected;
}

/** Whether the managed NeuralFoil venv is present (cheap, no subprocess). */
export function isNeuralFoilInstalled(): boolean {
	return neuralFoilPython() !== null;
}

/**
 * Actually run `import neuralfoil` in the venv to confirm it's functional.
 * Spawns a subprocess (≈0.5s warm) — for `status`/`doctor`, NOT the hot path.
 * Synchronous (spawnSync) — CLI-only callers (`aerotui neuralfoil status`).
 */
export function verifyNeuralFoilImport(): boolean {
	const py = neuralFoilPython();
	if (!py) return false;
	const check = spawnSync(py, ["-c", "import neuralfoil"], {
		encoding: "utf-8",
		timeout: 20000,
	});
	return check.status === 0;
}

/**
 * Async twin of {@link verifyNeuralFoilImport}: bounded (the deadline kills AND
 * reaps the child) and never blocks the event loop — for MCP / server paths
 * where a 1-20s sync spawnSync would stall every concurrent request. Never
 * rejects; returns false on any failure, timeout or missing venv.
 */
export async function verifyNeuralFoilImportAsync(timeoutMs = 20000): Promise<boolean> {
	return verifyNeuralFoilImportAt(neuralFoilPython(), timeoutMs);
}

/**
 * Bounded async import check against an EXPLICIT interpreter path. The venv
 * lookup above is module-captured at import time; this path-based variant
 * keeps the check hermetic (tests can point it at a fake python without
 * touching module state).
 */
export async function verifyNeuralFoilImportAt(py: string | null, timeoutMs = 20000): Promise<boolean> {
	if (!py) return false;
	const res = await spawnBoundedText(py, ["-c", "import neuralfoil"], { timeoutMs });
	return res?.status === 0;
}

export interface NeuralFoilInstallResult {
	ok: boolean;
	/** the venv python on success */
	python?: string;
	error?: string;
}

/**
 * Create the managed venv and `pip install neuralfoil`. Synchronous (spawnSync)
 * so the CLI/installer can stream progress via `onLog`; the pip step can take a
 * minute as it pulls NeuralFoil + numpy.
 */
export function installNeuralFoil(
	onLog?: (line: string) => void,
): NeuralFoilInstallResult {
	const base = findCompatiblePython(13);
	if (!base) {
		return {
			ok: false,
			error: "No compatible Python (3.8–3.13) found — install Python first, then retry.",
		};
	}

	onLog?.(`Using ${base.path} (${base.source}) to build the venv…`);
	const venv = spawnSync(base.path, ["-m", "venv", NEURALFOIL_VENV_DIR], {
		encoding: "utf-8",
		timeout: 120000,
	});
	if (venv.status !== 0) {
		return {
			ok: false,
			error: `Could not create venv: ${(venv.stderr || venv.error || "unknown").toString().slice(-200)}`,
		};
	}

	onLog?.("Installing neuralfoil + numpy (downloads ~tens of MB)…");
	const pip = spawnSync(
		neuralFoilVenvPython(),
		["-m", "pip", "install", "--upgrade", "--quiet", "neuralfoil", "numpy"],
		{ encoding: "utf-8", timeout: 600000 },
	);
	if (pip.status !== 0) {
		return {
			ok: false,
			error: `pip install failed: ${(pip.stderr || pip.error || "unknown").toString().slice(-300)}`,
		};
	}

	// Pre-warm: the first `import neuralfoil` compiles the heavy aerosandbox/casadi
	// bytecode (tens of seconds). Pay it HERE, where the user expects to wait, so
	// the first real analysis isn't slow (and the bridge's startup timeout isn't
	// tripped). This ALSO gates success — pip can exit 0 yet leave a broken import
	// (ABI mismatch, partial wheel), so existsSync(python) is not proof the engine works.
	onLog?.("Warming up the engine (one-time compile)…");
	const warm = spawnSync(neuralFoilVenvPython(), ["-c", "import neuralfoil, numpy"], {
		encoding: "utf-8",
		timeout: 300000,
	});

	clearNeuralFoilCache();
	const py = neuralFoilPython();
	if (!py) {
		return { ok: false, error: "Installed, but the venv python is missing." };
	}
	if (warm.status !== 0) {
		return {
			ok: false,
			python: py,
			error: `Installed, but \`import neuralfoil\` failed: ${(warm.stderr || warm.error || "unknown").toString().slice(-300)}`,
		};
	}
	onLog?.("NeuralFoil ML engine installed ✓");
	return { ok: true, python: py };
}
