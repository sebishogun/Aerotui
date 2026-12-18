/**
 * System Dependency Installer
 *
 * Installs system packages with sudo prompts and TTY support.
 */

import { spawnSync } from "node:child_process";
import { detectPlatform, getInstallCommand, type PlatformInfo } from "./package-manager";
import { isDependencyId, type DependencyId } from "./catalog";
import { getHostDependencyReport, type HostProbeOptions } from "./host-probe";
import { currentProbeGeneration, invalidateOpenVSPProbe, setOpenVSPProbe } from "./probe-cache";
import { runCommandTree } from "../process-runner";
import { invalidateOpenFOAMDetection } from "../cfd/openfoam/detection-cache";

// =============================================================================
// Types
// =============================================================================

export interface InstallOptions {
	/** Callback to prompt user for permission */
	onPrompt?: (command: string) => Promise<boolean>;
	/** Callback for progress messages */
	onProgress?: (message: string) => void;
	/** Callback for errors */
	onError?: (error: string) => void;
	/** Callback for command output */
	onOutput?: (line: string) => void;
	/** Skip confirmation prompt */
	skipPrompt?: boolean;
	/** Timeout in ms (default: 5 minutes) */
	timeout?: number;
	/** Cancel the install; terminates the whole process tree. */
	signal?: AbortSignal;
	/** Override platform detection (test seam / headless callers). */
	platform?: PlatformInfo;
	/** Optional host probe overrides for deterministic post-install verification tests. */
	probeHooks?: HostProbeOptions;
}

export interface InstallResult {
	success: boolean;
	installed: string[];
	failed: string[];
	error?: string;
}

// =============================================================================
// Installer Functions
// =============================================================================

/**
 * Install system dependencies using the appropriate package manager.
 *
 * This will:
 * 1. Detect the package manager
 * 2. Build the install command
 * 3. Prompt user for permission (if callback provided)
 * 4. Execute with TTY for password entry
 * 5. Report results
 */
export async function installDependencies(deps: string[], options: InstallOptions = {}): Promise<InstallResult> {
	const { onPrompt, onProgress, onError, onOutput, skipPrompt = false, timeout = 300000, signal, platform, probeHooks } = options;

	const pm = (platform ?? detectPlatform()).packageManager;

	if (pm.name === "none") {
		const error = "No supported package manager found";
		onError?.(error);
		return { success: false, installed: [], failed: deps, error };
	}

	// Build install command
	const installCmd = getInstallCommand(platform ?? detectPlatform(), deps);
	if (!installCmd) {
		const error = "Could not build install command for dependencies";
		onError?.(error);
		return { success: false, installed: [], failed: deps, error };
	}

	onProgress?.(`Preparing to install: ${deps.join(", ")}`);
	onProgress?.(`Command: ${installCmd}`);

	// Prompt user for permission
	if (!skipPrompt && onPrompt) {
		const approved = await onPrompt(installCmd);
		if (!approved) {
			return { success: false, installed: [], failed: [], error: "User cancelled installation" };
		}
	}

	// Execute installation
	onProgress?.("Running installation...");

	try {
		// A setup change invalidates discovery even if it later fails partially.
		await invalidateOpenFOAMDetection();
		const result = await executeWithTTY(installCmd, {
			timeout,
			onOutput,
			onProgress,
			signal,
		});

		if (result.success) {
			// A 0 exit does NOT mean every requested dep is present: getInstallCommand
			// silently omits deps with no package mapping (e.g. docker/podman), so they
			// were never in the command. Re-check through the unified bounded host
			// dependency report (never inferring installation by omission).
			invalidateOpenVSPProbe();
			const probeGen = currentProbeGeneration();
			const knownDeps = deps.filter((dependency): dependency is DependencyId => isDependencyId(dependency));
			const verifiedPresent = new Set<string>();
			if (knownDeps.length > 0) {
				const fresh = await getHostDependencyReport(
					{ dependencies: knownDeps, mode: "detect", signal },
					probeHooks,
				);
				for (const dep of knownDeps) {
					const state = fresh.dependencies[dep]?.state;
					if (state === "detected" || state === "operational") {
						verifiedPresent.add(dep);
					}
				}
				if (knownDeps.includes("openvspPythonApi") && probeGen === currentProbeGeneration()) {
					const vspObs = fresh.dependencies.openvspPythonApi;
					setOpenVSPProbe({
						apiInstalled: vspObs.state === "detected" || vspObs.state === "operational",
						version: vspObs.version,
					});
				}
			}
			const installed = deps.filter((dependency) => verifiedPresent.has(dependency));
			const failed = deps.filter((dependency) => !verifiedPresent.has(dependency));
			onProgress?.(failed.length ? "Installation finished with some deps unhandled." : "Installation complete!");
			return {
				success: failed.length === 0,
				installed,
				failed,
				error: failed.length ? `Installation not verified: ${failed.join(", ")}. Check detection and the selected install route.` : undefined,
			};
		} else {
			onError?.(result.error || "Installation failed");
			return { success: false, installed: [], failed: deps, error: result.error };
		}
	} catch (err) {
		const error = err instanceof Error ? err.message : String(err);
		onError?.(error);
		return { success: false, installed: [], failed: deps, error };
	} finally {
		await invalidateOpenFOAMDetection();
	}
}

/**
 * Install XFOIL and X11 fonts
 */
export async function installXfoilDeps(options: InstallOptions = {}): Promise<InstallResult> {
	return installDependencies(["xfoil", "xfonts"], options);
}

/**
 * Install OpenVSP build dependencies
 */
export async function installOpenVSPBuildDeps(options: InstallOptions = {}): Promise<InstallResult> {
	const buildDeps = ["cmake", "gcc", "swig", "python", "fltk", "glew", "glm", "eigen", "cminpack", "libxml2", "mesa", "libglvnd", "git", "make"];
	return installDependencies(buildDeps, options);
}

/**
 * Install all missing dependencies
 */
export async function installAllMissing(options: InstallOptions = {}): Promise<InstallResult> {
	const report = await getHostDependencyReport(
		{
			dependencies: ["xfoil", "xfonts", "openvsp", "calculix", "gmsh", "git"],
			mode: "detect",
			signal: options.signal,
		},
		options.probeHooks,
	);
	const missingNames = Object.values(report.dependencies)
		.filter((d) => d.state === "missing")
		.map((d) => d.id);

	if (missingNames.length === 0) {
		options.onProgress?.("All dependencies already installed!");
		return { success: true, installed: [], failed: [] };
	}

	return installDependencies(missingNames, options);
}

// =============================================================================
// TTY Execution (for sudo password entry)
// =============================================================================

interface TTYResult {
	success: boolean;
	output: string;
	error?: string;
}

/**
 * Execute a command with TTY for interactive input (sudo password).
 *
 * Runs through the shared process-tree runner (own process group, stdio
 * inherited for password prompts) so a timeout or cancel kills the WHOLE
 * `sh -c "…"` tree — including sudo's children — not just the direct child.
 */
async function executeWithTTY(
	command: string,
	options: {
		timeout?: number;
		onOutput?: (line: string) => void;
		onProgress?: (message: string) => void;
		signal?: AbortSignal;
	} = {}
): Promise<TTYResult> {
	const { timeout = 300000, onOutput, onProgress, signal } = options;

	onProgress?.(`Executing: ${command}`);

	const result = await runCommandTree({
		command,
		timeout,
		signal,
		onOutput,
		onProgress,
		stdio: "inherit",
	});

	return {
		success: result.success,
		output: result.output,
		error: result.error,
	};
}

/**
 * Check if we can run sudo (user has sudo access)
 */
export function canUseSudo(): boolean {
	// Try sudo -n (non-interactive) to check if we have cached credentials
	// or if we're in a passwordless sudo group
	const result = spawnSync("sudo", ["-n", "true"], {
		encoding: "utf-8",
		timeout: 5000,
		stdio: ["pipe", "pipe", "pipe"],
	});

	// If sudo -n works, we don't need a password
	if (result.status === 0) return true;

	// Otherwise, check if sudo command exists
	const which = spawnSync("which", ["sudo"], { encoding: "utf-8" });
	return which.status === 0;
}

/**
 * Get the recommended installation approach
 */
export function getInstallRecommendation(platform: PlatformInfo): {
	method: "native" | "manual";
	command?: string;
	instructions?: string;
} {
	if (platform.packageManager.name === "none") {
		return {
			method: "manual",
			instructions: getManualInstructions(platform),
		};
	}

	return {
		method: "native",
		command: platform.packageManager.requiresSudo ? `sudo ${platform.packageManager.installCmd}` : platform.packageManager.installCmd,
	};
}

/**
 * Get manual installation instructions for platforms without package manager support
 */
function getManualInstructions(platform: PlatformInfo): string {
	if (platform.os === "windows") {
		return `Windows Installation:
1. Download XFOIL from https://web.mit.edu/drela/Public/web/xfoil/
2. Download OpenVSP from https://openvsp.org/download.php
3. Add to PATH and restart terminal`;
	}

	return `Manual Installation:
1. Visit https://openvsp.org/download.php for OpenVSP
2. Install XFOIL from your distribution's repositories
3. Ensure X11 fonts are installed for graphics support`;
}

export default {
	installDependencies,
	installXfoilDeps,
	installOpenVSPBuildDeps,
	installAllMissing,
	canUseSudo,
	getInstallRecommendation,
};
