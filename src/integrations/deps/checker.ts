/**
 * Dependency Checker
 *
 * Detects installed dependencies for XFOIL, OpenVSP, and related tools.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { detectPlatform, commandExists, getMissingPackages, DEPENDENCY_GROUPS, type PlatformInfo } from "./package-manager";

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
	const paths = ["/usr/bin/xfoil", "/usr/local/bin/xfoil", join(homedir(), ".local/bin/xfoil"), "/opt/xfoil/bin/xfoil"];

	for (const p of paths) {
		if (existsSync(p)) {
			return {
				name: "xfoil",
				displayName: "XFOIL",
				installed: true,
				path: p,
				required: true,
				category: "runtime",
				description: "Panel method airfoil analysis",
			};
		}
	}

	// Try which
	const which = spawnSync("which", ["xfoil"], { encoding: "utf-8" });
	if (which.status === 0) {
		return {
			name: "xfoil",
			displayName: "XFOIL",
			installed: true,
			path: which.stdout.trim(),
			required: true,
			category: "runtime",
			description: "Panel method airfoil analysis",
		};
	}

	return {
		name: "xfoil",
		displayName: "XFOIL",
		installed: false,
		required: true,
		category: "runtime",
		description: "Panel method airfoil analysis",
	};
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
	const paths = ["/usr/bin/vsp", "/usr/local/bin/vsp", join(homedir(), ".local/bin/vsp"), "/opt/OpenVSP/vsp"];

	for (const p of paths) {
		if (existsSync(p)) {
			// Try to get version
			const version = spawnSync(p, ["--version"], { encoding: "utf-8", timeout: 5000 });
			const ver = version.status === 0 ? version.stdout.trim().split("\n")[0] : undefined;

			return {
				name: "openvsp",
				displayName: "OpenVSP",
				installed: true,
				version: ver,
				path: p,
				required: false,
				category: "runtime",
				description: "3D parametric aircraft geometry",
			};
		}
	}

	const which = spawnSync("which", ["vsp"], { encoding: "utf-8" });
	if (which.status === 0) {
		return {
			name: "openvsp",
			displayName: "OpenVSP",
			installed: true,
			path: which.stdout.trim(),
			required: false,
			category: "runtime",
			description: "3D parametric aircraft geometry",
		};
	}

	return {
		name: "openvsp",
		displayName: "OpenVSP",
		installed: false,
		required: false,
		category: "runtime",
		description: "3D parametric aircraft geometry",
	};
}

function checkOpenVSPPythonApi(): DependencyStatus {
	const pythonCheck = spawnSync("python3", ["-c", "import openvsp; print(openvsp.GetVSPVersion())"], {
		encoding: "utf-8",
		timeout: 10000,
	});

	if (pythonCheck.status === 0) {
		return {
			name: "openvspPythonApi",
			displayName: "OpenVSP Python API",
			installed: true,
			version: pythonCheck.stdout.trim(),
			required: false,
			category: "runtime",
			description: "Python bindings for OpenVSP",
		};
	}

	return {
		name: "openvspPythonApi",
		displayName: "OpenVSP Python API",
		installed: false,
		required: false,
		category: "runtime",
		description: "Python bindings for OpenVSP",
	};
}

function checkVspaero(): DependencyStatus {
	const which = spawnSync("which", ["vspaero"], { encoding: "utf-8" });
	if (which.status === 0) {
		return {
			name: "vspaero",
			displayName: "VSPAERO",
			installed: true,
			path: which.stdout.trim(),
			required: false,
			category: "runtime",
			description: "Vortex lattice aerodynamic solver",
		};
	}

	return {
		name: "vspaero",
		displayName: "VSPAERO",
		installed: false,
		required: false,
		category: "runtime",
		description: "Vortex lattice aerodynamic solver",
	};
}

function checkVspscript(): DependencyStatus {
	const which = spawnSync("which", ["vspscript"], { encoding: "utf-8" });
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
	const which = spawnSync("which", ["cmake"], { encoding: "utf-8" });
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
	const which = spawnSync("which", ["swig"], { encoding: "utf-8" });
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
	const which = spawnSync("which", ["python3"], { encoding: "utf-8" });
	if (which.status === 0) {
		const version = spawnSync("python3", ["--version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/Python ([\d.]+)/);

		return {
			name: "python",
			displayName: "Python 3",
			installed: true,
			version: verMatch ? verMatch[1] : undefined,
			path: which.stdout.trim(),
			required: true,
			category: "runtime",
			description: "Python interpreter",
		};
	}

	return {
		name: "python",
		displayName: "Python 3",
		installed: false,
		required: true,
		category: "runtime",
		description: "Python interpreter",
	};
}

function checkDocker(): DependencyStatus {
	const which = spawnSync("which", ["docker"], { encoding: "utf-8" });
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
	const which = spawnSync("which", ["podman"], { encoding: "utf-8" });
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
