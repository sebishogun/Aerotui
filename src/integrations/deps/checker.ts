/**
 * Dependency Checker
 *
 * Detects installed dependencies for XFOIL, OpenVSP, and related tools.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { findExecutable } from "../../core/paths";
import { findCompatiblePython } from "../openvsp/installer";
import { detectPlatform, commandExists, getMissingPackages, DEPENDENCY_GROUPS, type PlatformInfo } from "./package-manager";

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

interface OpenVSPProbe {
	apiInstalled: boolean;
	version?: string;
	/** vspaero bundled inside the openvsp wheel (no standalone binary), if present. */
	vspaeroPath?: string;
}
let _openvspProbe: OpenVSPProbe | undefined;
/**
 * Probe the OpenVSP Python API the way the rest of the app does: a compatible
 * interpreter + the libcminpack library path, and report the wheel-bundled vspaero
 * in the same call. Memoised per process (a deps report is a point-in-time snapshot).
 * This replaced a bare `python3 -c "import openvsp"` with no env, which produced
 * false "missing" for BOTH the API and VSPAERO while the app used them fine.
 */
function probeOpenVSPPython(): OpenVSPProbe {
	if (_openvspProbe) return _openvspProbe;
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
		_openvspProbe = {
			apiInstalled: true,
			version: lines[0]?.trim() || undefined,
			vspaeroPath: lines[1]?.trim() || undefined,
		};
	} else {
		_openvspProbe = { apiInstalled: false };
	}
	return _openvspProbe;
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
	checkXfoilGraphicsDeps,
	checkOpenVSPDeps,
	checkContainerRuntime,
	getMissingBuildDeps,
};
