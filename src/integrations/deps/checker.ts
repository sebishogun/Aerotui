/**
 * Dependency Checker
 *
 * Detects installed dependencies for XFOIL, OpenVSP, and related tools.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { findExecutable, resolveCommandPathAsync } from "../../core/paths";
import { readStreamTextSafe, spawnBoundedText } from "../../core/streams";
import { findCompatiblePythonAsync, findCompatiblePython } from "../openvsp/installer";
import { detectPlatform, detectPlatformAsync, commandExists, getMissingPackages, DEPENDENCY_GROUPS, type PlatformInfo } from "./package-manager";
import {
	getCachedOpenVSPProbe,
	currentProbeGeneration,
	setOpenVSPProbe,
	type OpenVSPProbe,
} from "./probe-cache";

// PATH-lookup command for the current platform (`where` on Windows, `which`
// elsewhere) — there is no `which` on Windows.
const WHICH = process.platform === "win32" ? "where" : "which";

// The Python interpreter command for this platform: `python3` on POSIX, `python`
// on Windows — falling back to whichever is actually on PATH.
function pythonCmd(): string {
	if (commandExists("python3")) return "python3";
	if (commandExists("python")) return "python";
	return process.platform === "win32" ? "python" : "python3";
}

/**
 * Async twin of {@link pythonCmd} for the TUI/post-install paths: resolves
 * `python3`/`python` through the shared async resolver (bounded Bun.spawn) —
 * the sync `commandExists` would block the event loop. Shared with the
 * OpenVSP service's availability/script paths.
 */
export async function pythonCmdAsync(): Promise<string> {
	if (await resolveCommandPathAsync("python3")) return "python3";
	if (await resolveCommandPathAsync("python")) return "python";
	return process.platform === "win32" ? "python" : "python3";
}

// =============================================================================
// Types
// =============================================================================

export interface DependencyStatus {
	name: string;
	displayName: string;
	installed: boolean;
	version?: string;
	path?: string;
	required: boolean;
	category: "runtime" | "build" | "optional";
	description: string;
}

export interface SystemDependencies {
	xfoil: DependencyStatus;
	xfonts: DependencyStatus;
	openvsp: DependencyStatus;
	openvspPythonApi: DependencyStatus;
	vspaero: DependencyStatus;
	vspscript: DependencyStatus;
	cmake: DependencyStatus;
	swig: DependencyStatus;
	python: DependencyStatus;
	docker: DependencyStatus;
	podman: DependencyStatus;
}

export interface DependencyReport {
	platform: PlatformInfo;
	dependencies: SystemDependencies;
	missing: DependencyStatus[];
	missingRequired: DependencyStatus[];
	allInstalled: boolean;
	allRequiredInstalled: boolean;
}

// =============================================================================
// Individual Dependency Checkers
// =============================================================================

function checkXfoil(): DependencyStatus {
	const found = findExecutable("xfoil", {
		posix: [
			"/usr/bin/xfoil",
			"/usr/local/bin/xfoil",
			"/opt/xfoil/bin/xfoil",
			join(homedir(), ".local", "bin", "xfoil"),
		],
		win32: [
			"C:\\Program Files\\XFOIL\\xfoil.exe",
			"C:\\Program Files (x86)\\XFOIL\\xfoil.exe",
			"C:\\xfoil\\xfoil.exe",
			join(homedir(), "xfoil", "xfoil.exe"),
		],
	});
	const status: DependencyStatus = {
		name: "xfoil",
		displayName: "XFOIL",
		installed: !!found,
		required: true,
		category: "runtime",
		description: "Panel method airfoil analysis",
	};
	if (found) status.path = found;
	return status;
}

function checkXfonts(): DependencyStatus {
	// Check for X11 font directories
	const fontDirs = ["/usr/share/fonts/X11/misc", "/usr/share/fonts/X11/75dpi", "/usr/share/fonts/X11/100dpi", "/usr/share/fonts/misc", "/usr/share/fonts/75dpi"];

	let foundCount = 0;
	for (const dir of fontDirs) {
		if (existsSync(dir)) {
			foundCount++;
		}
	}

	// Also check if xlsfonts works
	const xlsfonts = spawnSync("xlsfonts", ["-fn", "fixed"], {
		encoding: "utf-8",
		timeout: 5000,
		stdio: ["pipe", "pipe", "pipe"],
	});

	const fontsAvailable = xlsfonts.status === 0 || foundCount >= 2;

	return {
		name: "xfonts",
		displayName: "X11 Fonts",
		installed: fontsAvailable,
		required: false, // Not required if using ASCII-only mode
		category: "runtime",
		description: "X11 fonts for XFOIL graphics windows",
	};
}

function checkOpenVSP(): DependencyStatus {
	const found = findExecutable("vsp", {
		posix: [
			"/usr/bin/vsp",
			"/usr/local/bin/vsp",
			"/opt/OpenVSP/vsp",
			join(homedir(), ".local", "bin", "vsp"),
		],
		win32: [
			"C:\\Program Files\\OpenVSP\\vsp.exe",
			join(homedir(), "OpenVSP", "vsp.exe"),
		],
	});
	const status: DependencyStatus = {
		name: "openvsp",
		displayName: "OpenVSP",
		installed: !!found,
		required: false,
		category: "runtime",
		description: "3D parametric aircraft geometry",
	};
	if (found) {
		status.path = found;
		const version = spawnSync(found, ["--version"], {
			encoding: "utf-8",
			timeout: 5000,
		});
		if (version.status === 0) {
			status.version = version.stdout.trim().split("\n")[0];
		}
	}
	return status;
}

// LD_LIBRARY_PATH with ~/.local/lib so `import openvsp` finds libcminpack — the
// SAME environment VSPService uses. Without it the import fails and the API reads
// as "missing" even when it works everywhere else in the app (the bug this fixes).
function vspLibraryPath(): string {
	const localLib = join(homedir(), ".local", "lib");
	const current = process.env.LD_LIBRARY_PATH || "";
	return current ? `${localLib}:${current}` : localLib;
}

/**
 * Probe the OpenVSP Python API the way the rest of the app does: a compatible
 * interpreter + the libcminpack library path, and report the wheel-bundled vspaero
 * in the same call. Memoised per process — invalidate via
 * `invalidateOpenVSPProbe()` (after an install, or on explicit refresh) so a
 * fresh probe replaces the snapshot.
 */
function runOpenVSPProbeSync(): OpenVSPProbe {
	const py = findCompatiblePython()?.path ?? pythonCmd();
	const res = spawnSync(
		py,
		[
			"-c",
			"import openvsp, os; print(openvsp.GetVSPVersion()); d=os.path.dirname(openvsp.__file__); v=os.path.join(d,'vspaero'); print(v if os.path.exists(v) else '')",
		],
		{ encoding: "utf-8", timeout: 15000, env: { ...process.env, LD_LIBRARY_PATH: vspLibraryPath() } },
	);
	if (res.status === 0) {
		const lines = res.stdout.trim().split("\n");
		return {
			apiInstalled: true,
			version: lines[0]?.trim() || undefined,
			vspaeroPath: lines[1]?.trim() || undefined,
		};
	}
	return { apiInstalled: false };
}

function probeOpenVSPPython(): OpenVSPProbe {
	const hit = getCachedOpenVSPProbe();
	if (hit) return hit;
	const probe = runOpenVSPProbeSync();
	setOpenVSPProbe(probe);
	return probe;
}

/**
 * Bounded async subprocess probe (Bun.spawn — never blocks the event loop).
 * Returns null if the spawn fails or exceeds the timeout. Delegates to the
 * shared bounded spawner (same kill+reap and stream-safety semantics).
 */
async function spawnProbeAsync(
	cmd: string,
	args: string[],
	opts: { timeout?: number; env?: Record<string, string> } = {},
): Promise<{ status: number | null; stdout: string; stderr: string } | null> {
	return spawnBoundedText(cmd, args, { timeoutMs: opts.timeout, env: opts.env });
}

/**
 * Async probe of the OpenVSP Python API, memoised with a generation guard: if
 * the cache is invalidated while the probe is in flight, the stale result is
 * NOT written back (a later open/refresh cycle must not be clobbered).
 */
export async function probeOpenVSPPythonAsync(opts: { timeout?: number } = {}): Promise<OpenVSPProbe> {
	const hit = getCachedOpenVSPProbe();
	if (hit) return hit;
	const gen = currentProbeGeneration();
	// Async interpreter resolution: findCompatiblePythonAsync + pythonCmdAsync
	// are bounded Bun.spawn lookups — the sync twins would block the TUI.
	const py = (await findCompatiblePythonAsync())?.path ?? (await pythonCmdAsync());
	const res = await spawnProbeAsync(
		py,
		[
			"-c",
			"import openvsp, os; print(openvsp.GetVSPVersion()); d=os.path.dirname(openvsp.__file__); v=os.path.join(d,'vspaero'); print(v if os.path.exists(v) else '')",
		],
		{ timeout: opts.timeout ?? 15000, env: { LD_LIBRARY_PATH: vspLibraryPath() } },
	);
	const probe: OpenVSPProbe =
		res?.status === 0
			? (() => {
					const lines = res.stdout.trim().split("\n");
					return {
						apiInstalled: true,
						version: lines[0]?.trim() || undefined,
						vspaeroPath: lines[1]?.trim() || undefined,
					};
				})()
			: { apiInstalled: false };
	if (gen === currentProbeGeneration()) setOpenVSPProbe(probe);
	return probe;
}

function checkOpenVSPPythonApi(): DependencyStatus {
	const p = probeOpenVSPPython();
	return {
		name: "openvspPythonApi",
		displayName: "OpenVSP Python API",
		installed: p.apiInstalled,
		version: p.version,
		required: false,
		category: "runtime",
		description: "Python bindings for OpenVSP",
	};
}

function checkVspaero(): DependencyStatus {
	// VSPAERO ships INSIDE the openvsp wheel (next to the module) — there's usually
	// no standalone binary. Prefer that, then fall back to a system install.
	const bundled = probeOpenVSPPython().vspaeroPath;
	const found =
		bundled ??
		findExecutable("vspaero", {
			posix: [
				"/usr/bin/vspaero",
				"/usr/local/bin/vspaero",
				"/opt/OpenVSP/vspaero",
				join(homedir(), ".local", "bin", "vspaero"),
			],
			win32: [
				"C:\\Program Files\\OpenVSP\\vspaero.exe",
				join(homedir(), "OpenVSP", "vspaero.exe"),
			],
		});
	const status: DependencyStatus = {
		name: "vspaero",
		displayName: "VSPAERO",
		installed: !!found,
		required: false,
		category: "runtime",
		description: "Vortex lattice aerodynamic solver",
	};
	if (found) status.path = found;
	return status;
}

function checkVspscript(): DependencyStatus {
	const which = spawnSync(WHICH, ["vspscript"], { encoding: "utf-8" });
	if (which.status === 0) {
		return {
			name: "vspscript",
			displayName: "vspscript",
			installed: true,
			path: which.stdout.trim(),
			required: false,
			category: "runtime",
			description: "OpenVSP AngelScript interpreter",
		};
	}

	return {
		name: "vspscript",
		displayName: "vspscript",
		installed: false,
		required: false,
		category: "runtime",
		description: "OpenVSP AngelScript interpreter",
	};
}

function checkCmake(): DependencyStatus {
	const which = spawnSync(WHICH, ["cmake"], { encoding: "utf-8" });
	if (which.status === 0) {
		const version = spawnSync("cmake", ["--version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/cmake version ([\d.]+)/);

		return {
			name: "cmake",
			displayName: "CMake",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: which.stdout.trim(),
			required: false,
			category: "build",
			description: "Cross-platform build system",
		};
	}

	return {
		name: "cmake",
		displayName: "CMake",
		installed: false,
		required: false,
		category: "build",
		description: "Cross-platform build system",
	};
}

function checkSwig(): DependencyStatus {
	const which = spawnSync(WHICH, ["swig"], { encoding: "utf-8" });
	if (which.status === 0) {
		const version = spawnSync("swig", ["-version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/SWIG Version ([\d.]+)/);

		return {
			name: "swig",
			displayName: "SWIG",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: which.stdout.trim(),
			required: false,
			category: "build",
			description: "Simplified Wrapper Interface Generator",
		};
	}

	return {
		name: "swig",
		displayName: "SWIG",
		installed: false,
		required: false,
		category: "build",
		description: "Simplified Wrapper Interface Generator",
	};
}

function checkPython(): DependencyStatus {
	const cmd = pythonCmd();
	const found = findExecutable(cmd);
	const status: DependencyStatus = {
		name: "python",
		displayName: "Python 3",
		installed: !!found,
		required: true,
		category: "runtime",
		description: "Python interpreter",
	};
	if (found) {
		status.path = found;
		const version = spawnSync(cmd, ["--version"], { encoding: "utf-8" });
		// Older Python prints --version to stderr, newer to stdout — check both.
		const verMatch = `${version.stdout ?? ""}${version.stderr ?? ""}`.match(
			/Python ([\d.]+)/,
		);
		if (verMatch) status.version = verMatch[1];
	}
	return status;
}

function checkDocker(): DependencyStatus {
	const which = spawnSync(WHICH, ["docker"], { encoding: "utf-8" });
	if (which.status === 0) {
		const version = spawnSync("docker", ["--version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/Docker version ([\d.]+)/);

		return {
			name: "docker",
			displayName: "Docker",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: which.stdout.trim(),
			required: false,
			category: "optional",
			description: "Container runtime (fallback for deps)",
		};
	}

	return {
		name: "docker",
		displayName: "Docker",
		installed: false,
		required: false,
		category: "optional",
		description: "Container runtime (fallback for deps)",
	};
}

function checkPodman(): DependencyStatus {
	const which = spawnSync(WHICH, ["podman"], { encoding: "utf-8" });
	if (which.status === 0) {
		const version = spawnSync("podman", ["--version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/podman version ([\d.]+)/);

		return {
			name: "podman",
			displayName: "Podman",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: which.stdout.trim(),
			required: false,
			category: "optional",
			description: "Container runtime (Docker alternative)",
		};
	}

	return {
		name: "podman",
		displayName: "Podman",
		installed: false,
		required: false,
		category: "optional",
		description: "Container runtime (Docker alternative)",
	};
}

// =============================================================================
// Async Checkers (TUI render/event + post-install paths)
// =============================================================================
//
// The sync checkers above are kept for the CLI doctor (a one-shot CLI report
// may block). The TUI and the installer's post-install verification MUST NOT
// block the event loop, so these twins run every spawn through Bun.spawn with
// a bounded timeout, in parallel, sharing the generation-guarded probe cache.

/** `which`/`where` lookup through the shared async resolver (never blocks). */
async function whichAsync(cmd: string): Promise<string | null> {
	return resolveCommandPathAsync(cmd);
}

/** `cmd --version`-style probe with a bounded spawn. */
async function versionOfAsync(cmd: string, args: string[]): Promise<string | null> {
	const r = await spawnProbeAsync(cmd, args);
	if (r?.status === 0) return `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
	return null;
}

async function checkXfoilAsync(): Promise<DependencyStatus> {
	const found = findExecutable("xfoil", {
		posix: ["/usr/bin/xfoil", "/usr/local/bin/xfoil", "/opt/xfoil/bin/xfoil", join(homedir(), ".local", "bin", "xfoil")],
		win32: [
			"C:\\Program Files\\XFOIL\\xfoil.exe",
			"C:\\Program Files (x86)\\XFOIL\\xfoil.exe",
			"C:\\xfoil\\xfoil.exe",
			join(homedir(), "xfoil", "xfoil.exe"),
		],
	});
	const status: DependencyStatus = {
		name: "xfoil",
		displayName: "XFOIL",
		installed: !!found,
		required: true,
		category: "runtime",
		description: "Panel method airfoil analysis",
	};
	if (found) status.path = found;
	return status;
}

async function checkXfontsAsync(): Promise<DependencyStatus> {
	const fontDirs = ["/usr/share/fonts/X11/misc", "/usr/share/fonts/X11/75dpi", "/usr/share/fonts/X11/100dpi", "/usr/share/fonts/misc", "/usr/share/fonts/75dpi"];
	let foundCount = 0;
	for (const dir of fontDirs) {
		if (existsSync(dir)) foundCount++;
	}
	const xlsfonts = await spawnProbeAsync("xlsfonts", ["-fn", "fixed"], { timeout: 5000 });
	const fontsAvailable = xlsfonts?.status === 0 || foundCount >= 2;
	return {
		name: "xfonts",
		displayName: "X11 Fonts",
		installed: fontsAvailable,
		required: false,
		category: "runtime",
		description: "X11 fonts for XFOIL graphics windows",
	};
}

async function checkOpenVSPAsync(): Promise<DependencyStatus> {
	const found = findExecutable("vsp", {
		posix: ["/usr/bin/vsp", "/usr/local/bin/vsp", "/opt/OpenVSP/vsp", join(homedir(), ".local", "bin", "vsp")],
		win32: ["C:\\Program Files\\OpenVSP\\vsp.exe", join(homedir(), "OpenVSP", "vsp.exe")],
	});
	const status: DependencyStatus = {
		name: "openvsp",
		displayName: "OpenVSP",
		installed: !!found,
		required: false,
		category: "runtime",
		description: "3D parametric aircraft geometry",
	};
	if (found) {
		status.path = found;
		const version = await versionOfAsync(found, ["--version"]);
		if (version) status.version = version.split("\n")[0];
	}
	return status;
}

async function checkOpenVSPPythonApiAsync(): Promise<DependencyStatus> {
	const p = await probeOpenVSPPythonAsync();
	return {
		name: "openvspPythonApi",
		displayName: "OpenVSP Python API",
		installed: p.apiInstalled,
		version: p.version,
		required: false,
		category: "runtime",
		description: "Python bindings for OpenVSP",
	};
}

async function checkVspaeroAsync(probe: OpenVSPProbe): Promise<DependencyStatus> {
	const found =
		probe.vspaeroPath ??
		findExecutable("vspaero", {
			posix: ["/usr/bin/vspaero", "/usr/local/bin/vspaero", "/opt/OpenVSP/vspaero", join(homedir(), ".local", "bin", "vspaero")],
			win32: ["C:\\Program Files\\OpenVSP\\vspaero.exe", join(homedir(), "OpenVSP", "vspaero.exe")],
		});
	const status: DependencyStatus = {
		name: "vspaero",
		displayName: "VSPAERO",
		installed: !!found,
		required: false,
		category: "runtime",
		description: "Vortex lattice aerodynamic solver",
	};
	if (found) status.path = found;
	return status;
}

async function checkWhichDepAsync(cmd: string, args: string[]): Promise<DependencyStatus> {
	const found = await whichAsync(cmd);
	if (found) {
		const version = await versionOfAsync(cmd, args);
		return {
			name: cmd,
			displayName: cmd,
			installed: true,
			version: version || undefined,
			path: found,
			required: false,
			category: "build",
			description: cmd,
		};
	}
	return {
		name: cmd,
		displayName: cmd,
		installed: false,
		required: false,
		category: "build",
		description: cmd,
	};
}

async function checkPythonAsync(): Promise<DependencyStatus> {
	const cmd = await pythonCmdAsync();
	const found = findExecutable(cmd);
	const status: DependencyStatus = {
		name: "python",
		displayName: "Python 3",
		installed: !!found,
		required: true,
		category: "runtime",
		description: "Python interpreter",
	};
	if (found) {
		status.path = found;
		const version = await versionOfAsync(cmd, ["--version"]);
		const verMatch = version?.match(/Python ([\d.]+)/);
		if (verMatch) status.version = verMatch[1];
	}
	return status;
}

async function checkDockerDepAsync(): Promise<DependencyStatus> {
	const found = await whichAsync("docker");
	if (found) {
		const version = await versionOfAsync("docker", ["--version"]);
		const verMatch = version?.match(/Docker version ([\d.]+)/);
		return {
			name: "docker",
			displayName: "Docker",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: found,
			required: false,
			category: "optional",
			description: "Container runtime (fallback for deps)",
		};
	}
	return {
		name: "docker",
		displayName: "Docker",
		installed: false,
		required: false,
		category: "optional",
		description: "Container runtime (fallback for deps)",
	};
}

async function checkPodmanAsync(): Promise<DependencyStatus> {
	const found = await whichAsync("podman");
	if (found) {
		const version = await versionOfAsync("podman", ["--version"]);
		const verMatch = version?.match(/podman version ([\d.]+)/);
		return {
			name: "podman",
			displayName: "Podman",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: found,
			required: false,
			category: "optional",
			description: "Container runtime (Docker alternative)",
		};
	}
	return {
		name: "podman",
		displayName: "Podman",
		installed: false,
		required: false,
		category: "optional",
		description: "Container runtime (Docker alternative)",
	};
}

async function checkVspscriptAsync(): Promise<DependencyStatus> {
	const found = await whichAsync("vspscript");
	return {
		name: "vspscript",
		displayName: "vspscript",
		installed: !!found,
		path: found || undefined,
		required: false,
		category: "runtime",
		description: "OpenVSP AngelScript interpreter",
	};
}

/**
 * Check all system dependencies with truly async, bounded, parallel probes.
 * The OpenVSP API probe runs once and is shared by the API/vspaero checks.
 */
export async function checkAllDependenciesAsync(
	opts: { probeTimeout?: number } = {},
): Promise<SystemDependencies> {
	const probe = probeOpenVSPPythonAsync({ timeout: opts.probeTimeout });
	const [api, xfoil, xfonts, openvsp, vspscript, cmake, swig, python, docker, podman] = await Promise.all([
		probe.then(checkOpenVSPPythonApiAsync),
		checkXfoilAsync(),
		checkXfontsAsync(),
		checkOpenVSPAsync(),
		checkVspscriptAsync(),
		checkWhichDepAsync("cmake", ["--version"]),
		checkWhichDepAsync("swig", ["-version"]),
		checkPythonAsync(),
		checkDockerDepAsync(),
		checkPodmanAsync(),
	]);
	const probeResult = await probe;
	return {
		xfoil,
		xfonts,
		openvsp,
		openvspPythonApi: api,
		vspaero: await checkVspaeroAsync(probeResult),
		vspscript,
		cmake,
		swig,
		python,
		docker,
		podman,
	};
}

/** Async dependency report for the TUI / post-install paths. */
export async function getDependencyReportAsync(
	opts: { probeTimeout?: number } = {},
): Promise<DependencyReport> {
	// Async platform detection: the sync detectPlatform reaches
	// commandExists -> spawnSync (`which yay` etc.) on this path.
	const platform = await detectPlatformAsync();
	const dependencies = await checkAllDependenciesAsync(opts);

	const allDeps = Object.values(dependencies);
	const missing = allDeps.filter((d) => !d.installed);
	const missingRequired = missing.filter((d) => d.required);

	return {
		platform,
		dependencies,
		missing,
		missingRequired,
		allInstalled: missing.length === 0,
		allRequiredInstalled: missingRequired.length === 0,
	};
}

// =============================================================================
// Main Check Functions
// =============================================================================

/**
 * Check all system dependencies
 */
export function checkAllDependencies(): SystemDependencies {
	return {
		xfoil: checkXfoil(),
		xfonts: checkXfonts(),
		openvsp: checkOpenVSP(),
		openvspPythonApi: checkOpenVSPPythonApi(),
		vspaero: checkVspaero(),
		vspscript: checkVspscript(),
		cmake: checkCmake(),
		swig: checkSwig(),
		python: checkPython(),
		docker: checkDocker(),
		podman: checkPodman(),
	};
}

/**
 * Get a full dependency report
 */
export function getDependencyReport(): DependencyReport {
	const platform = detectPlatform();
	const dependencies = checkAllDependencies();

	const allDeps = Object.values(dependencies);
	const missing = allDeps.filter((d) => !d.installed);
	const missingRequired = missing.filter((d) => d.required);

	return {
		platform,
		dependencies,
		missing,
		missingRequired,
		allInstalled: missing.length === 0,
		allRequiredInstalled: missingRequired.length === 0,
	};
}

/**
 * Check dependencies needed for XFOIL graphics
 */
export function checkXfoilGraphicsDeps(): { ready: boolean; missing: string[] } {
	const xfoil = checkXfoil();
	const xfonts = checkXfonts();

	const missing: string[] = [];
	if (!xfoil.installed) missing.push("xfoil");
	if (!xfonts.installed) missing.push("xfonts");

	return { ready: missing.length === 0, missing };
}

/**
 * Check dependencies needed for OpenVSP
 */
export function checkOpenVSPDeps(): { ready: boolean; missing: string[]; canBuildPythonApi: boolean } {
	const vsp = checkOpenVSP();
	const pythonApi = checkOpenVSPPythonApi();
	const cmake = checkCmake();
	const swig = checkSwig();
	const python = checkPython();

	const missing: string[] = [];
	if (!vsp.installed) missing.push("openvsp");

	// Check if we can build Python API
	const canBuildPythonApi = cmake.installed && swig.installed && python.installed;

	return {
		ready: vsp.installed,
		missing,
		canBuildPythonApi,
	};
}

/**
 * Check if container runtime is available
 */
export function checkContainerRuntime(): { available: boolean; runtime: "docker" | "podman" | null } {
	const docker = checkDocker();
	const podman = checkPodman();

	if (docker.installed) return { available: true, runtime: "docker" };
	if (podman.installed) return { available: true, runtime: "podman" };
	return { available: false, runtime: null };
}

/**
 * Get list of missing OpenVSP build dependencies
 */
export function getMissingBuildDeps(): string[] {
	const platform = detectPlatform();
	return getMissingPackages(platform, DEPENDENCY_GROUPS.openvsp_build);
}

export default {
	checkAllDependencies,
	getDependencyReport,
	checkAllDependenciesAsync,
	getDependencyReportAsync,
	checkXfoilGraphicsDeps,
	checkOpenVSPDeps,
	checkContainerRuntime,
	getMissingBuildDeps,
};
