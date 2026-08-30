/**
 * Package Manager Abstraction
 *
 * Cross-platform package manager detection and command generation.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolveCommandPath, resolveCommandPathAsync } from "../../core/paths";

// =============================================================================
// Types
// =============================================================================

export type PackageManagerName = "pacman" | "apt" | "dnf" | "brew" | "none";
export type AURHelper = "yay" | "paru" | "none";

export interface PackageManager {
	name: PackageManagerName;
	installCmd: string; // e.g., "pacman -S" or "apt install"
	updateCmd: string; // e.g., "pacman -Sy" or "apt update"
	checkCmd: string; // e.g., "pacman -Q" or "dpkg -s"
	requiresSudo: boolean;
	aurHelper?: AURHelper;
}

export interface PlatformInfo {
	os: "linux" | "macos" | "windows";
	arch: "x64" | "arm64";
	distro?: string;
	packageManager: PackageManager;
}

// =============================================================================
// Package Mappings
// =============================================================================

/**
 * Maps logical dependency names to package names per package manager.
 * Some deps require multiple packages (space-separated).
 */
export const PACKAGE_MAPPINGS: Record<string, Partial<Record<PackageManagerName, string>>> = {
	// XFOIL
	xfoil: {
		pacman: "xfoil", // AUR
		apt: "xfoil",
		dnf: "xfoil",
		brew: "xfoil",
	},

	// X11 Fonts for XFOIL graphics. On macOS the X11 stack + its fonts come from
	// XQuartz (a cask); without a brew entry the installer left xfonts unmapped and
	// reported it unhandled. `brew install xquartz` resolves the cask on modern brew.
	xfonts: {
		pacman: "xorg-fonts-misc xorg-fonts-75dpi xorg-fonts-100dpi",
		apt: "xfonts-base xfonts-75dpi xfonts-100dpi",
		dnf: "xorg-x11-fonts-misc xorg-x11-fonts-75dpi xorg-x11-fonts-100dpi",
		brew: "xquartz",
	},

	// OpenVSP build dependencies
	cmake: {
		pacman: "cmake",
		apt: "cmake",
		dnf: "cmake",
		brew: "cmake",
	},
	gcc: {
		pacman: "gcc",
		apt: "g++",
		dnf: "gcc-c++",
		brew: "gcc",
	},
	swig: {
		pacman: "swig",
		apt: "swig",
		dnf: "swig",
		brew: "swig",
	},
	python: {
		pacman: "python",
		apt: "python3-dev",
		dnf: "python3-devel",
		brew: "python",
	},
	fltk: {
		pacman: "fltk",
		apt: "libfltk1.3-dev",
		dnf: "fltk-devel",
		brew: "fltk",
	},
	glew: {
		pacman: "glew",
		apt: "libglew-dev",
		dnf: "glew-devel",
		brew: "glew",
	},
	glm: {
		pacman: "glm",
		apt: "libglm-dev",
		dnf: "glm-devel",
		brew: "glm",
	},
	eigen: {
		pacman: "eigen",
		apt: "libeigen3-dev",
		dnf: "eigen3-devel",
		brew: "eigen",
	},
	cminpack: {
		pacman: "cminpack",
		apt: "libcminpack-dev",
		dnf: "cminpack-devel",
	},
	libxml2: {
		pacman: "libxml2",
		apt: "libxml2-dev",
		dnf: "libxml2-devel",
		brew: "libxml2",
	},
	mesa: {
		pacman: "mesa",
		apt: "libgl1-mesa-dev",
		dnf: "mesa-libGL-devel",
	},
	libglvnd: {
		pacman: "libglvnd",
		apt: "libglvnd-dev",
		dnf: "libglvnd-devel",
	},

	// Git (for cloning OpenVSP)
	git: {
		pacman: "git",
		apt: "git",
		dnf: "git",
		brew: "git",
	},

	// Make (build tool)
	make: {
		pacman: "make",
		apt: "make",
		dnf: "make",
		brew: "make",
	},
};

/**
 * Grouped dependencies for common use cases
 */
export const DEPENDENCY_GROUPS = {
	xfoil_graphics: ["xfoil", "xfonts"],
	openvsp_build: ["cmake", "gcc", "swig", "python", "fltk", "glew", "glm", "eigen", "cminpack", "libxml2", "mesa", "libglvnd", "git", "make"],
	openvsp_runtime: ["fltk", "glew", "mesa", "libglvnd"],
};

// =============================================================================
// Platform Detection
// =============================================================================

/**
 * Detect the current platform and package manager
 */
export function detectPlatform(): PlatformInfo {
	const os = detectOS();
	const arch = detectArch();
	const distro = os === "linux" ? detectDistro() : undefined;
	const packageManager = detectPackageManager(os, distro);

	return { os, arch, distro, packageManager };
}

function detectOS(): "linux" | "macos" | "windows" {
	switch (process.platform) {
		case "linux":
			return "linux";
		case "darwin":
			return "macos";
		case "win32":
			return "windows";
		default:
			return "linux"; // Assume Linux for unknown
	}
}

function detectArch(): "x64" | "arm64" {
	return process.arch === "arm64" ? "arm64" : "x64";
}

function detectDistro(): string | undefined {
	// Try /etc/os-release first
	if (existsSync("/etc/os-release")) {
		try {
			const content = readFileSync("/etc/os-release", "utf-8");
			const idMatch = content.match(/^ID=(.*)$/m);
			if (idMatch) {
				const id = idMatch[1].replace(/"/g, "").toLowerCase();
				// Normalize distro names
				if (id.includes("arch")) return "arch";
				if (id.includes("ubuntu") || id.includes("debian") || id.includes("mint") || id.includes("pop")) return "debian";
				if (id.includes("fedora") || id.includes("rhel") || id.includes("centos") || id.includes("rocky") || id.includes("alma")) return "fedora";
				return id;
			}
		} catch {
			/* /etc/os-release unreadable — fall back to package manager detection below */
		}
	}

	// Fallback: check for package managers
	if (commandExists("pacman")) return "arch";
	if (commandExists("apt")) return "debian";
	if (commandExists("dnf") || commandExists("yum")) return "fedora";

	return undefined;
}

export function detectPackageManager(os: string, distro?: string): PackageManager {
	if (os === "macos") {
		if (commandExists("brew")) {
			return {
				name: "brew",
				installCmd: "brew install",
				updateCmd: "brew update",
				checkCmd: "brew list",
				requiresSudo: false,
			};
		}
		return { name: "none", installCmd: "", updateCmd: "", checkCmd: "", requiresSudo: false };
	}

	if (os === "linux") {
		// Arch Linux
		if (distro === "arch" || commandExists("pacman")) {
			const aurHelper = detectAURHelper();
			return {
				name: "pacman",
				installCmd: aurHelper !== "none" ? `${aurHelper} -S` : "pacman -S",
				updateCmd: aurHelper !== "none" ? `${aurHelper} -Sy` : "pacman -Sy",
				checkCmd: "pacman -Q",
				requiresSudo: aurHelper === "none", // AUR helpers don't need sudo for install
				aurHelper,
			};
		}

		// Debian/Ubuntu
		if (distro === "debian" || commandExists("apt")) {
			return {
				name: "apt",
				installCmd: "apt install",
				updateCmd: "apt update",
				checkCmd: "dpkg -s",
				requiresSudo: true,
			};
		}

		// Fedora/RHEL
		if (distro === "fedora" || commandExists("dnf")) {
			return {
				name: "dnf",
				installCmd: "dnf install",
				updateCmd: "dnf check-update",
				checkCmd: "rpm -q",
				requiresSudo: true,
			};
		}
	}

	return { name: "none", installCmd: "", updateCmd: "", checkCmd: "", requiresSudo: false };
}

function detectAURHelper(): AURHelper {
	if (commandExists("yay")) return "yay";
	if (commandExists("paru")) return "paru";
	return "none";
}

// =============================================================================
// Async Platform Detection (TUI render/event + post-install paths)
// =============================================================================
//
// Same detection semantics as the sync functions above, but every check runs
// through the async resolver / async fs — the sync `commandExists`/
// `readFileSync` would block the event loop (e.g. `detectAURHelper` -> `which`
// on every async deps report). The sync forms stay for the CLI doctor.

/** Async `which`/`where` check via the shared resolver (bounded Bun.spawn). */
export async function commandExistsAsync(cmd: string): Promise<boolean> {
	return (await resolveCommandPathAsync(cmd)) !== null;
}

async function detectAURHelperAsync(): Promise<AURHelper> {
	if (await commandExistsAsync("yay")) return "yay";
	if (await commandExistsAsync("paru")) return "paru";
	return "none";
}

async function detectDistroAsync(): Promise<string | undefined> {
	try {
		const { readFile } = await import("node:fs/promises");
		const content = await readFile("/etc/os-release", "utf-8");
		const idMatch = content.match(/^ID=(.*)$/m);
		if (idMatch) {
			const id = idMatch[1].replace(/"/g, "").toLowerCase();
			if (id.includes("arch")) return "arch";
			if (id.includes("ubuntu") || id.includes("debian") || id.includes("mint") || id.includes("pop")) return "debian";
			if (id.includes("fedora") || id.includes("rhel") || id.includes("centos") || id.includes("rocky") || id.includes("alma")) return "fedora";
			return id;
		}
	} catch {
		/* unreadable — fall back to package-manager checks below */
	}
	if (await commandExistsAsync("pacman")) return "arch";
	if (await commandExistsAsync("apt")) return "debian";
	if (await commandExistsAsync("dnf") || await commandExistsAsync("yum")) return "fedora";
	return undefined;
}

async function detectPackageManagerAsync(os: string, distro?: string): Promise<PackageManager> {
	if (os === "macos") {
		if (await commandExistsAsync("brew")) {
			return {
				name: "brew",
				installCmd: "brew install",
				updateCmd: "brew update",
				checkCmd: "brew list",
				requiresSudo: false,
			};
		}
		return { name: "none", installCmd: "", updateCmd: "", checkCmd: "", requiresSudo: false };
	}

	if (os === "linux") {
		if (distro === "arch" || (await commandExistsAsync("pacman"))) {
			const aurHelper = await detectAURHelperAsync();
			return {
				name: "pacman",
				installCmd: aurHelper !== "none" ? `${aurHelper} -S` : "pacman -S",
				updateCmd: aurHelper !== "none" ? `${aurHelper} -Sy` : "pacman -Sy",
				checkCmd: "pacman -Q",
				requiresSudo: aurHelper === "none",
				aurHelper,
			};
		}
		if (distro === "debian" || (await commandExistsAsync("apt"))) {
			return {
				name: "apt",
				installCmd: "apt install",
				updateCmd: "apt update",
				checkCmd: "dpkg -s",
				requiresSudo: true,
			};
		}
		if (distro === "fedora" || (await commandExistsAsync("dnf"))) {
			return {
				name: "dnf",
				installCmd: "dnf install",
				updateCmd: "dnf check-update",
				checkCmd: "rpm -q",
				requiresSudo: true,
			};
		}
	}

	return { name: "none", installCmd: "", updateCmd: "", checkCmd: "", requiresSudo: false };
}

/**
 * Async twin of {@link detectPlatform} for the TUI / post-install paths:
 * never blocks on `which`/`where` or file reads.
 */
export async function detectPlatformAsync(): Promise<PlatformInfo> {
	const os = detectOS();
	const arch = detectArch();
	const distro = os === "linux" ? await detectDistroAsync() : undefined;
	const packageManager = await detectPackageManagerAsync(os, distro);
	return { os, arch, distro, packageManager };
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Check if a command exists in PATH (cross-platform). Shares the single
 * command-existence helper (`where` on Windows, `which` elsewhere, runtime
 * PATH) so every dependency/install check agrees with AI-CLI detection.
 */
export function commandExists(cmd: string): boolean {
	return resolveCommandPath(cmd) !== null;
}

/**
 * Get the install command for a list of dependencies
 */
export function getInstallCommand(platform: PlatformInfo, deps: string[]): string | null {
	const pm = platform.packageManager;
	if (pm.name === "none") return null;

	const packages: string[] = [];
	for (const dep of deps) {
		const mapping = PACKAGE_MAPPINGS[dep];
		if (mapping && mapping[pm.name]) {
			// Add all packages (some deps map to multiple packages)
			packages.push(...mapping[pm.name]!.split(" "));
		}
	}

	if (packages.length === 0) return null;

	const uniquePackages = [...new Set(packages)];
	const prefix = pm.requiresSudo ? "sudo " : "";

	return `${prefix}${pm.installCmd} ${uniquePackages.join(" ")}`;
}

/**
 * Check if a package is installed
 */
export function isPackageInstalled(platform: PlatformInfo, packageName: string): boolean {
	const pm = platform.packageManager;
	if (pm.name === "none") return false;

	const result = spawnSync(pm.checkCmd.split(" ")[0], [...pm.checkCmd.split(" ").slice(1), packageName], {
		encoding: "utf-8",
		stdio: ["pipe", "pipe", "pipe"],
	});

	return result.status === 0;
}

/**
 * Get all missing packages from a dependency list
 */
export function getMissingPackages(platform: PlatformInfo, deps: string[]): string[] {
	const missing: string[] = [];
	const pm = platform.packageManager;
	if (pm.name === "none") return deps; // Can't check, assume all missing

	for (const dep of deps) {
		const mapping = PACKAGE_MAPPINGS[dep];
		if (!mapping || !mapping[pm.name]) {
			// No mapping for this package manager
			continue;
		}

		const packages = mapping[pm.name]!.split(" ");
		for (const pkg of packages) {
			if (!isPackageInstalled(platform, pkg)) {
				missing.push(dep);
				break; // Only add the logical dep once
			}
		}
	}

	return missing;
}

export default {
	detectPlatform,
	commandExists,
	getInstallCommand,
	isPackageInstalled,
	getMissingPackages,
	PACKAGE_MAPPINGS,
	DEPENDENCY_GROUPS,
};
