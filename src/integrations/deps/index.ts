/**
 * Dependency Management Module
 *
 * Provides dependency checking, installation, and Docker fallback
 * for XFOIL, OpenVSP, and related tools.
 */

// Re-export all modules
export * from "./checker";
export * from "./package-manager";
export * from "./installer";
export * from "./docker";
export * from "./catalog";
export * from "./report";
export * from "./collector";
export * from "./host-probe";

// Import for default exports
import checker from "./checker";
import packageManager from "./package-manager";
import installer from "./installer";
import docker from "./docker";

// Convenience combined API
export const deps = {
	// Checking
	checkAllDependencies: checker.checkAllDependencies,
	getDependencyReport: checker.getDependencyReport,
	checkXfoilGraphicsDeps: checker.checkXfoilGraphicsDeps,
	checkOpenVSPDeps: checker.checkOpenVSPDeps,
	checkContainerRuntime: checker.checkContainerRuntime,
	getMissingBuildDeps: checker.getMissingBuildDeps,

	// Platform detection
	detectPlatform: packageManager.detectPlatform,
	commandExists: packageManager.commandExists,
	getInstallCommand: packageManager.getInstallCommand,
	getMissingPackages: packageManager.getMissingPackages,

	// Installation
	installDependencies: installer.installDependencies,
	installXfoilDeps: installer.installXfoilDeps,
	installOpenVSPBuildDeps: installer.installOpenVSPBuildDeps,
	installAllMissing: installer.installAllMissing,
	canUseSudo: installer.canUseSudo,

	// Docker
	checkDocker: docker.checkDocker,
	isImageAvailable: docker.isImageAvailable,
	pullImage: docker.pullImage,
	runInContainer: docker.runInContainer,
	launchVSPContainer: docker.launchVSPContainer,
	AEROTUI_IMAGE: docker.AEROTUI_IMAGE,
};

export default deps;
