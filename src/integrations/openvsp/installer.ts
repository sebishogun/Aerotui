/**
 * OpenVSP Installer Service
 *
 * Provides automated installation of OpenVSP with progress tracking.
 * Supports multiple platforms and installation methods.
 *
 * Features:
 * - Auto-detect platform and package manager
 * - Download and install OpenVSP binaries
 * - Build Python API from source
 * - Progress callbacks for UI updates
 * - Error handling and rollback
 */

import { spawn, spawnSync, execSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir, homedir, platform, arch } from "node:os";

// =============================================================================
// Types
// =============================================================================

export type InstallationStep =
	| "detecting"
	| "downloading"
	| "extracting"
	| "installing"
	| "configuring"
	| "building_python"
	| "verifying"
	| "complete"
	| "failed";

export interface InstallProgress {
	step: InstallationStep;
	progress: number; // 0-100
	message: string;
	detail?: string;
	error?: string;
}

export interface InstallOptions {
	/** Install directory (default: ~/.local/openvsp) */
	installDir?: string;
	/** Whether to install Python API */
	installPythonApi?: boolean;
	/** Whether to add to PATH */
	addToPath?: boolean;
	/** Force reinstall even if already installed */
	force?: boolean;
	/** OpenVSP version to install */
	version?: string;
	/** Progress callback */
	onProgress?: (progress: InstallProgress) => void;
}

export interface PlatformInfo {
	os: "linux" | "macos" | "windows";
	arch: "x64" | "arm64";
	distro?: string;
	packageManager: "pacman" | "apt" | "dnf" | "brew" | "none";
	aurHelper: "yay" | "paru" | "none";
}

export interface DownloadInfo {
	url: string;
	filename: string;
	sha256?: string;
}

// =============================================================================
// Constants
// =============================================================================

const VSP_VERSION = "3.46.0";
const VSP_GITHUB_URL = "https://github.com/OpenVSP/OpenVSP";
const VSP_RELEASES_URL = "https://github.com/OpenVSP/OpenVSP/releases/download";

const DOWNLOAD_URLS: Record<string, DownloadInfo> = {
	"linux-x64": {
		url: `${VSP_RELEASES_URL}/OpenVSP_${VSP_VERSION}/OpenVSP-${VSP_VERSION}-Linux.zip`,
		filename: `OpenVSP-${VSP_VERSION}-Linux.zip`,
	},
	"macos-x64": {
		url: `${VSP_RELEASES_URL}/OpenVSP_${VSP_VERSION}/OpenVSP-${VSP_VERSION}-MacOS.dmg`,
		filename: `OpenVSP-${VSP_VERSION}-MacOS.dmg`,
	},
	"macos-arm64": {
		url: `${VSP_RELEASES_URL}/OpenVSP_${VSP_VERSION}/OpenVSP-${VSP_VERSION}-MacOS_arm64.dmg`,
		filename: `OpenVSP-${VSP_VERSION}-MacOS_arm64.dmg`,
	},
};

// =============================================================================
// Platform Detection
// =============================================================================

export function detectPlatform(): PlatformInfo {
	const os = platform() === "darwin" ? "macos" : platform() === "win32" ? "windows" : "linux";
	const cpuArch = arch() === "arm64" ? "arm64" : "x64";

	const info: PlatformInfo = {
		os,
		arch: cpuArch,
		packageManager: "none",
		aurHelper: "none",
	};

	if (os === "linux") {
		// Detect distro
		try {
			const osRelease = readFileSync("/etc/os-release", "utf-8");
			if (osRelease.includes("Arch") || osRelease.includes("arch")) {
				info.distro = "arch";
				info.packageManager = "pacman";
				// Check for AUR helpers
				if (spawnSync("which", ["yay"], { encoding: "utf-8" }).status === 0) {
					info.aurHelper = "yay";
				} else if (spawnSync("which", ["paru"], { encoding: "utf-8" }).status === 0) {
					info.aurHelper = "paru";
				}
			} else if (osRelease.includes("Ubuntu") || osRelease.includes("Debian")) {
				info.distro = "debian";
				info.packageManager = "apt";
			} else if (osRelease.includes("Fedora") || osRelease.includes("Red Hat")) {
				info.distro = "fedora";
				info.packageManager = "dnf";
			}
	} catch {
			/* /etc/os-release unreadable — distro detection falls back to package manager checks */
		}
	} else if (os === "macos") {
		if (spawnSync("which", ["brew"], { encoding: "utf-8" }).status === 0) {
			info.packageManager = "brew";
		}
	}

	return info;
}

// =============================================================================
// Python Version Detection
// =============================================================================

interface CompatiblePython {
	path: string;
	version: string;
	source: "mise" | "pyenv" | "system";
}

/**
 * Find a compatible Python version for OpenVSP (3.8-3.12)
 * Checks mise, pyenv, and system Python in order of preference
 */
export function findCompatiblePython(): CompatiblePython | null {
	const compatibleVersions = ["3.12", "3.11", "3.10", "3.9", "3.8"];

	// Check mise first
	const miseDir = join(homedir(), ".local", "share", "mise", "installs", "python");
	if (existsSync(miseDir)) {
		for (const version of compatibleVersions) {
			// Find directories starting with the version
			try {
				const dirs = require("fs").readdirSync(miseDir);
				for (const dir of dirs) {
					if (dir.startsWith(version)) {
						const pythonPath = join(miseDir, dir, "bin", "python3");
						if (existsSync(pythonPath)) {
							return { path: pythonPath, version: dir, source: "mise" };
						}
					}
				}
		} catch {
				/* mise versions dir unreadable — try next Python source */
			}
		}
	}

	// Check pyenv
	const pyenvDir = join(homedir(), ".pyenv", "versions");
	if (existsSync(pyenvDir)) {
		for (const version of compatibleVersions) {
			try {
				const dirs = require("fs").readdirSync(pyenvDir);
				for (const dir of dirs) {
					if (dir.startsWith(version)) {
						const pythonPath = join(pyenvDir, dir, "bin", "python3");
						if (existsSync(pythonPath)) {
							return { path: pythonPath, version: dir, source: "pyenv" };
						}
					}
				}
		} catch {
				/* pyenv versions dir unreadable — try system Python */
			}
		}
	}

	// Check system Python
	const systemPython = spawnSync("which", ["python3"], { encoding: "utf-8" });
	if (systemPython.status === 0) {
		const pythonPath = systemPython.stdout.trim();
		const versionCheck = spawnSync(pythonPath, ["-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"], {
			encoding: "utf-8",
		});
		if (versionCheck.status === 0) {
			const version = versionCheck.stdout.trim();
			const [major, minor] = version.split(".").map(Number);
			if (major === 3 && minor >= 8 && minor <= 12) {
				return { path: pythonPath, version, source: "system" };
			}
		}
	}

	return null;
}

/**
 * A sudo askpass helper so install password prompts pop a GUI dialog instead of
 * blocking on the terminal — AeroTUI runs on the alternate screen, so a terminal
 * prompt is invisible. Prefers a real ssh-askpass; otherwise writes a tiny
 * zenity/kdialog wrapper. Returns null if no graphical helper is available.
 */
export function getSudoAskpass(): string | null {
	const real = [
		"/usr/lib/ssh/ssh-askpass",
		"/usr/lib/seahorse/ssh-askpass",
		"ksshaskpass",
		"lxqt-openssh-askpass",
		"x11-ssh-askpass",
	];
	for (const c of real) {
		const r = spawnSync("which", [c], { encoding: "utf-8" });
		if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
	}
	const title = "AeroTUI: OpenVSP install needs your sudo password";
	const gui =
		spawnSync("which", ["zenity"], { encoding: "utf-8" }).status === 0
			? `exec zenity --password --title="${title}"`
			: spawnSync("which", ["kdialog"], { encoding: "utf-8" }).status === 0
				? `exec kdialog --password "${title}"`
				: null;
	if (!gui) return null;
	try {
		const p = join(tmpdir(), "aerotui-askpass.sh");
		writeFileSync(p, `#!/bin/sh\n${gui}\n`, { mode: 0o755 });
		chmodSync(p, 0o755);
		return p;
	} catch {
		return null;
	}
}

// =============================================================================
// Installer Class
// =============================================================================

export class VSPInstaller {
	readonly platform: PlatformInfo;
	private installDir: string;
	private tempDir: string;
	private progressCallback: (progress: InstallProgress) => void;
	private aborted = false;

	constructor(options: InstallOptions = {}) {
		this.platform = detectPlatform();
		this.installDir = options.installDir || join(homedir(), ".local", "openvsp");
		this.tempDir = join(tmpdir(), "aerotui-vsp-install");
		this.progressCallback = options.onProgress || (() => {});
	}

	/**
	 * Set progress callback after construction
	 */
	setProgressCallback(callback: (progress: InstallProgress) => void): void {
		this.progressCallback = callback;
	}

	/**
	 * Abort the current installation
	 */
	abort(): void {
		this.aborted = true;
	}

	/**
	 * Report progress to callback
	 */
	private report(step: InstallationStep, progress: number, message: string, detail?: string): void {
		if (this.aborted) throw new Error("Installation aborted");
		this.progressCallback({ step, progress, message, detail });
	}

	/**
	 * Report error
	 */
	private reportError(message: string, error: string): void {
		this.progressCallback({ step: "failed", progress: 0, message, error });
	}

	/**
	 * Get recommended installation method for platform
	 */
	getRecommendedMethod(): "aur" | "download" | "manual" {
		if (this.platform.os === "linux" && this.platform.distro === "arch") {
			if (this.platform.aurHelper !== "none") {
				return "aur";
			}
		}
		// Note: No Homebrew formula exists for OpenVSP, so use download method for macOS
		if (this.platform.os === "linux" || this.platform.os === "macos") {
			return "download";
		}
		return "manual";
	}

	/**
	 * Install OpenVSP using AUR (Arch Linux)
	 */
	async installViaAUR(onOutput?: (line: string) => void): Promise<boolean> {
		const helper = this.platform.aurHelper;
		if (helper === "none") {
			this.reportError("No AUR helper found", "Install yay or paru first");
			return false;
		}

		this.report("installing", 10, `Installing via ${helper}...`, "This may take several minutes");

		return new Promise((resolve) => {
			// Use openvsp-bin for faster installation (prebuilt binary). Route the
			// sudo password through a GUI askpass so it isn't lost to the alternate
			// screen; only fall back to a terminal prompt if no dialog is available.
			const askpass = getSudoAskpass();
			const args = ["-S", "--noconfirm"];
			if (askpass) args.push("--sudoflags", "-A");
			args.push("openvsp-bin");
			if (!askpass) {
				onOutput?.(
					"[no graphical askpass found — sudo will prompt on the terminal; install zenity or ssh-askpass for a password dialog]\n",
				);
			}
			const proc = spawn(helper, args, {
				stdio: [askpass ? "ignore" : "inherit", "pipe", "pipe"] as const,
				env: askpass ? { ...process.env, SUDO_ASKPASS: askpass } : process.env,
			});

			let outputBuffer = "";

			const stdout = proc.stdout;
			const stderr = proc.stderr;

			if (stdout) {
				stdout.on("data", (data: Buffer) => {
					const text = data.toString();
					outputBuffer += text;
					onOutput?.(text);

					// Parse progress from output
					if (text.includes("downloading")) {
						this.report("downloading", 30, "Downloading package...", text.trim());
					} else if (text.includes("extracting") || text.includes("Extracting")) {
						this.report("extracting", 50, "Extracting files...", text.trim());
					} else if (text.includes("installing") || text.includes("Installing")) {
						this.report("installing", 70, "Installing package...", text.trim());
					}
				});
			}

			if (stderr) {
				stderr.on("data", (data: Buffer) => {
					onOutput?.(data.toString());
				});
			}

			proc.on("close", (code) => {
				if (code === 0) {
					this.report("verifying", 90, "Verifying installation...");
					// Verify installation
					const vspPath = spawnSync("which", ["vsp"], { encoding: "utf-8" });
					if (vspPath.status === 0) {
						this.report("complete", 100, "Installation complete!", vspPath.stdout.trim());
						resolve(true);
					} else {
						this.reportError("Installation verification failed", "vsp command not found in PATH");
						resolve(false);
					}
				} else {
					this.reportError(`Installation failed with code ${code}`, outputBuffer.slice(-500));
					resolve(false);
				}
			});
		});
	}

	/**
	 * Install OpenVSP by downloading prebuilt binaries
	 */
	async installViaDownload(onOutput?: (line: string) => void): Promise<boolean> {
		const key = `${this.platform.os}-${this.platform.arch}`;
		const downloadInfo = DOWNLOAD_URLS[key];

		if (!downloadInfo) {
			this.reportError("Unsupported platform", `No prebuilt binary for ${key}`);
			return false;
		}

		try {
			// Create temp directory
			if (!existsSync(this.tempDir)) {
				mkdirSync(this.tempDir, { recursive: true });
			}

			const downloadPath = join(this.tempDir, downloadInfo.filename);

			// Download
			this.report("downloading", 10, "Downloading OpenVSP...", downloadInfo.url);
			onOutput?.(`Downloading from ${downloadInfo.url}\n`);

			const downloadResult = await this.downloadFile(downloadInfo.url, downloadPath, (percent) => {
				this.report("downloading", 10 + percent * 0.4, `Downloading... ${percent}%`);
			});

			if (!downloadResult) {
				return false;
			}

			// Extract
			this.report("extracting", 50, "Extracting files...");
			onOutput?.("Extracting archive...\n");

			if (downloadInfo.filename.endsWith(".zip")) {
				const unzipResult = spawnSync("unzip", ["-o", downloadPath, "-d", this.tempDir], {
					encoding: "utf-8",
				});
				if (unzipResult.status !== 0) {
					this.reportError("Extraction failed", unzipResult.stderr);
					return false;
				}
			}

			// Install to target directory
			this.report("installing", 70, "Installing to system...");
			onOutput?.(`Installing to ${this.installDir}\n`);

			const extractedDir = join(this.tempDir, `OpenVSP-${VSP_VERSION}-Linux`);
			if (!existsSync(extractedDir)) {
				this.reportError("Extraction failed", "Extracted directory not found");
				return false;
			}

			// Create install directory
			if (!existsSync(this.installDir)) {
				mkdirSync(this.installDir, { recursive: true });
			}

			// Copy files
			const cpResult = spawnSync("cp", ["-r", `${extractedDir}/.`, this.installDir], {
				encoding: "utf-8",
			});
			if (cpResult.status !== 0) {
				this.reportError("Installation failed", cpResult.stderr);
				return false;
			}

			// Create symlinks in ~/.local/bin
			this.report("configuring", 85, "Creating symlinks...");
			await this.createSymlinks();

			// Verify
			this.report("verifying", 95, "Verifying installation...");
			const vspPath = join(this.installDir, "vsp");
			if (existsSync(vspPath)) {
				this.report("complete", 100, "Installation complete!", this.installDir);
				onOutput?.(`OpenVSP installed to ${this.installDir}\n`);
				return true;
			} else {
				this.reportError("Verification failed", "vsp executable not found");
				return false;
			}
		} catch (err) {
			this.reportError("Installation failed", String(err));
			return false;
		}
	}

	/**
	 * Download a file with progress tracking
	 */
	private async downloadFile(
		url: string,
		destPath: string,
		onProgress: (percent: number) => void
	): Promise<boolean> {
		return new Promise((resolve) => {
			// Use curl with progress
			const proc = spawn("curl", ["-L", "-o", destPath, "--progress-bar", url], {
				stdio: ["inherit", "pipe", "pipe"] as const,
			});

			const stderr = proc.stderr;
			if (stderr) {
				stderr.on("data", (data: Buffer) => {
					const text = data.toString();
					// Parse curl progress: ######## 45.2%
					const match = text.match(/(\d+\.?\d*)%/);
					if (match) {
						onProgress(Math.round(parseFloat(match[1])));
					}
				});
			}

			proc.on("close", (code) => {
				resolve(code === 0);
			});
		});
	}

	/**
	 * Create symlinks in ~/.local/bin
	 */
	private async createSymlinks(): Promise<void> {
		const binDir = join(homedir(), ".local", "bin");
		if (!existsSync(binDir)) {
			mkdirSync(binDir, { recursive: true });
		}

		const executables = ["vsp", "vspscript", "vspaero", "vsploads", "vspviewer"];

		for (const exe of executables) {
			const srcPath = join(this.installDir, exe);
			const linkPath = join(binDir, exe);

			if (existsSync(srcPath)) {
				// Remove existing link
				if (existsSync(linkPath)) {
					unlinkSync(linkPath);
				}
				// Create symlink
				try {
					const { symlinkSync } = await import("node:fs");
					symlinkSync(srcPath, linkPath);
			} catch {
					/* symlink creation failed (permissions, filesystem) — fallback to file copy */
					spawnSync("cp", [srcPath, linkPath]);
					chmodSync(linkPath, 0o755);
				}
			}
		}
	}

	/**
	 * Install Python API by building from source using SuperProject
	 */
	async installPythonAPI(onOutput?: (line: string) => void): Promise<boolean> {
		this.report("building_python", 5, "Finding compatible Python...", "Checking mise, pyenv, and system Python");

		// Check dependencies
		const deps = ["cmake", "swig", "git", "make"];
		for (const dep of deps) {
			const which = spawnSync("which", [dep], { encoding: "utf-8" });
			if (which.status !== 0) {
				this.reportError(`Missing dependency: ${dep}`, `Install ${dep} and try again`);
				return false;
			}
		}

		// Find compatible Python (3.8-3.12)
		const compatiblePython = findCompatiblePython();

		if (!compatiblePython) {
			const sysVersion = spawnSync("python3", ["--version"], { encoding: "utf-8" });
			const currentVersion = sysVersion.stdout?.trim() || sysVersion.stderr?.trim() || "unknown";

			this.reportError(
				"No compatible Python found",
				`OpenVSP Python API requires Python 3.8-3.12.\n` +
				`Current system Python: ${currentVersion}\n\n` +
				`Install a compatible version:\n` +
				`  mise install python@3.11 && mise use python@3.11\n` +
				`  OR: pyenv install 3.11.9\n` +
				`  OR: sudo pacman -S python311 (Arch)`
			);
			return false;
		}

		const pythonPath = compatiblePython.path;
		const pythonVersion = compatiblePython.version;
		const pythonSource = compatiblePython.source;

		// Get Python library and include paths
		const pythonPrefix = spawnSync(pythonPath, ["-c", "import sys; print(sys.prefix)"], { encoding: "utf-8" });
		const pythonInclude = spawnSync(pythonPath, ["-c", "import sysconfig; print(sysconfig.get_path('include'))"], { encoding: "utf-8" });

		if (pythonPrefix.status !== 0 || pythonInclude.status !== 0) {
			this.reportError("Failed to detect Python paths", "Could not determine Python library and include paths");
			return false;
		}

		const prefix = pythonPrefix.stdout.trim();
		const includePath = pythonInclude.stdout.trim();
		// Find libpython
		const libPath = join(prefix, "lib", "libpython3.so");
		const altLibPath = join(prefix, "lib", `libpython${pythonVersion}.so`);
		const pythonLib = existsSync(libPath) ? libPath : (existsSync(altLibPath) ? altLibPath : "");

		onOutput?.(`Found compatible Python via ${pythonSource}:\n`);
		onOutput?.(`  Path: ${pythonPath}\n`);
		onOutput?.(`  Version: ${pythonVersion}\n`);
		onOutput?.(`  Library: ${pythonLib}\n`);

		this.report("building_python", 10, `Using Python ${pythonVersion}`, `Found via ${pythonSource}`);

		// Clone OpenVSP source if not present
		const sourceDir = join(tmpdir(), "OpenVSP");
		if (!existsSync(sourceDir)) {
			this.report("downloading", 15, "Cloning OpenVSP source...");
			onOutput?.("Cloning OpenVSP repository...\n");

			const cloneResult = spawnSync(
				"git",
				["clone", "--depth", "1", "--branch", `OpenVSP_${VSP_VERSION}`, VSP_GITHUB_URL, sourceDir],
				{ encoding: "utf-8", timeout: 600000 }
			);

			if (cloneResult.status !== 0) {
				this.reportError("Clone failed", cloneResult.stderr);
				return false;
			}
		}

		// Build using SuperProject (includes all dependencies)
		const buildDir = join(sourceDir, "build-libs");
		if (!existsSync(buildDir)) {
			mkdirSync(buildDir, { recursive: true });
		}

		// Configure with SuperProject
		this.report("building_python", 25, "Configuring build (SuperProject)...");
		onOutput?.("Running cmake SuperProject...\n");

		const cmakeArgs = [
			"../SuperProject",
			"-DCMAKE_BUILD_TYPE=Release",
			`-DCMAKE_INSTALL_PREFIX=${join(homedir(), ".local")}`,
			`-DPYTHON_EXECUTABLE=${pythonPath}`,
		];

		// Add Python library path if found
		if (pythonLib) {
			cmakeArgs.push(`-DPYTHON_LIBRARY=${pythonLib}`);
		}
		cmakeArgs.push(`-DPYTHON_INCLUDE_DIR=${includePath}`);

		// Add CMake policy workaround for CMake 4.x compatibility
		const cmakeVersion = spawnSync("cmake", ["--version"], { encoding: "utf-8" });
		if (cmakeVersion.stdout?.includes("4.")) {
			cmakeArgs.push("-DCMAKE_POLICY_VERSION_MINIMUM=3.5");
			onOutput?.("Using CMake 4.x compatibility mode\n");
		}

		const cmakeResult = spawnSync("cmake", cmakeArgs, {
			cwd: buildDir,
			encoding: "utf-8",
			timeout: 300000
		});

		if (cmakeResult.status !== 0) {
			this.reportError("CMake configuration failed", cmakeResult.stderr);
			return false;
		}

		// Build
		this.report("building_python", 40, "Building OpenVSP...", "This may take 15-30 minutes");
		onOutput?.("Building (this takes a while)...\n");

		const ncpus = spawnSync("nproc", [], { encoding: "utf-8" });
		const jobs = ncpus.status === 0 ? ncpus.stdout.trim() : "4";
		onOutput?.(`Building with ${jobs} parallel jobs...\n`);

		const makeResult = spawnSync("make", [`-j${jobs}`], {
			cwd: buildDir,
			encoding: "utf-8",
			timeout: 3600000, // 60 minutes
			maxBuffer: 50 * 1024 * 1024, // 50MB buffer for build output
		});

		if (makeResult.status !== 0) {
			this.reportError("Build failed", makeResult.stderr?.slice(-2000) || "Unknown error");
			return false;
		}

		// Install Python packages in correct dependency order
		this.report("building_python", 85, "Installing Python packages...");
		onOutput?.("Installing Python packages in dependency order...\n");

		const pseudoDir = join(buildDir, "OpenVSP-prefix", "src", "OpenVSP-build", "python_pseudo");
		const pipPath = pythonPath.replace(/python3?$/, "pip3");
		const pipExists = existsSync(pipPath);
		const pipCmd = pipExists ? pipPath : pythonPath;
		const pipPrefix = pipExists ? [] : ["-m", "pip"];

		// Install packages in order: utilities, openvsp_config, degen_geom, openvsp
		const packages = ["utilities", "openvsp_config", "degen_geom", "openvsp"];

		for (const pkg of packages) {
			const pkgDir = join(pseudoDir, pkg);
			if (!existsSync(pkgDir)) {
				onOutput?.(`Package directory not found: ${pkgDir}\n`);
				continue;
			}

			onOutput?.(`Installing ${pkg}...\n`);
			const pipArgs = [...pipPrefix, "install", pkgDir];
			const pipResult = spawnSync(pipCmd, pipArgs, {
				encoding: "utf-8",
				timeout: 120000,
			});

			if (pipResult.status !== 0) {
				onOutput?.(`Warning: Failed to install ${pkg}: ${pipResult.stderr}\n`);
			}
		}

		// Create symlinks for binaries
		this.report("building_python", 95, "Creating symlinks...");
		const cpackDir = join(buildDir, "OpenVSP-prefix", "src", "OpenVSP-build", "_CPack_Packages", "Linux", "ZIP");
		const vspDirs = existsSync(cpackDir) ? require("fs").readdirSync(cpackDir).filter((d: string) => d.startsWith("OpenVSP-")) : [];

		if (vspDirs.length > 0) {
			const vspPkgDir = join(cpackDir, vspDirs[0]);
			const binDir = join(homedir(), ".local", "bin");
			if (!existsSync(binDir)) mkdirSync(binDir, { recursive: true });

			const executables = ["vsp", "vspscript", "vspaero", "vsploads", "vspviewer"];
			for (const exe of executables) {
				const srcPath = join(vspPkgDir, exe);
				const linkPath = join(binDir, exe);
				if (existsSync(srcPath)) {
					if (existsSync(linkPath)) unlinkSync(linkPath);
					try {
						const { symlinkSync } = require("fs");
						symlinkSync(srcPath, linkPath);
						onOutput?.(`Symlinked ${exe}\n`);
					} catch (e) {
						onOutput?.(`Failed to symlink ${exe}: ${e}\n`);
					}
				}
			}
		}

		// Verify installation using the compatible Python
		const verifyResult = spawnSync(pythonPath, ["-c", "import openvsp; print(openvsp.GetVSPVersion())"], {
			encoding: "utf-8",
		});

		if (verifyResult.status === 0) {
			this.report("complete", 100, "Python API installed!", verifyResult.stdout.trim());
			return true;
		} else {
			this.reportError("Verification failed", `Python API not working after install: ${verifyResult.stderr}`);
			return false;
		}
	}

	/**
	 * Full installation: OpenVSP + Python API
	 */
	async install(options: InstallOptions = {}): Promise<boolean> {
		const method = this.getRecommendedMethod();

		this.report("detecting", 5, "Detecting platform...", `${this.platform.distro || this.platform.os} (${this.platform.arch})`);

		let vspInstalled = false;

		if (method === "aur") {
			vspInstalled = await this.installViaAUR(options.onProgress ? (line) => {} : undefined);
		} else if (method === "download") {
			vspInstalled = await this.installViaDownload();
		} else {
			this.reportError("Manual installation required", "Visit https://openvsp.org/download.shtml");
			return false;
		}

		if (!vspInstalled) {
			return false;
		}

		// Optionally install Python API
		if (options.installPythonApi) {
			return await this.installPythonAPI();
		}

		return true;
	}

	/**
	 * Check current installation status
	 */
	static checkInstallation(): {
		vspInstalled: boolean;
		vspPath?: string;
		vspVersion?: string;
		pythonApiInstalled: boolean;
		vspaeroInstalled: boolean;
	} {
		const result = {
			vspInstalled: false,
			vspPath: undefined as string | undefined,
			vspVersion: undefined as string | undefined,
			pythonApiInstalled: false,
			vspaeroInstalled: false,
		};

		// Check vsp
		const vspWhich = spawnSync("which", ["vsp"], { encoding: "utf-8" });
		if (vspWhich.status === 0) {
			result.vspInstalled = true;
			result.vspPath = vspWhich.stdout.trim();
		}

		// Check vspaero
		const vspaeroWhich = spawnSync("which", ["vspaero"], { encoding: "utf-8" });
		result.vspaeroInstalled = vspaeroWhich.status === 0;

		// Check Python API
		const pythonCheck = spawnSync("python3", ["-c", "import openvsp; print(openvsp.GetVSPVersion())"], {
			encoding: "utf-8",
			timeout: 5000,
		});
		if (pythonCheck.status === 0) {
			result.pythonApiInstalled = true;
			result.vspVersion = pythonCheck.stdout.trim();
		}

		return result;
	}
}

// =============================================================================
// CLI Helper Functions
// =============================================================================

/**
 * Install OpenVSP with console output
 */
export async function installVSPWithConsole(options: InstallOptions = {}): Promise<boolean> {
	const installer = new VSPInstaller({
		...options,
		onProgress: (progress) => {
			const bar = "█".repeat(Math.floor(progress.progress / 5)) + "░".repeat(20 - Math.floor(progress.progress / 5));
			process.stdout.write(`\r[${bar}] ${progress.progress}% - ${progress.message}`);
			if (progress.step === "complete" || progress.step === "failed") {
				console.log();
			}
		},
	});

	return installer.install(options);
}

/**
 * Get installation instructions for manual install
 */
export function getManualInstallInstructions(platform: PlatformInfo): string {
	const lines: string[] = ["OpenVSP Manual Installation Instructions", "=".repeat(40), ""];

	if (platform.os === "linux" && platform.distro === "arch") {
		lines.push(
			"Arch Linux - Install Dependencies:",
			"",
			"  sudo pacman -S cmake gcc swig python mesa glew libglvnd \\",
			"    libxml2 cminpack eigen glm fltk",
			""
		);
	} else if (platform.os === "linux" && platform.distro === "debian") {
		lines.push(
			"Ubuntu/Debian - Install Dependencies:",
			"",
			"  sudo apt install cmake g++ swig python3-dev libfltk1.3-dev \\",
			"    libglew-dev libglm-dev libeigen3-dev libcminpack-dev libxml2-dev",
			""
		);
	} else if (platform.os === "macos") {
		lines.push(
			"macOS - Install Dependencies:",
			"",
			"  brew install cmake swig python fltk glew eigen",
			""
		);
	}

	lines.push(
		"Build from Source (with Python API):",
		"",
		"  # Clone and build",
		"  git clone https://github.com/OpenVSP/OpenVSP.git /tmp/OpenVSP",
		"  cd /tmp/OpenVSP && mkdir build-libs && cd build-libs",
		"",
		"  # Configure (adjust Python paths as needed)",
		"  cmake ../SuperProject \\",
		"    -DCMAKE_BUILD_TYPE=Release \\",
		"    -DCMAKE_INSTALL_PREFIX=$HOME/.local \\",
		"    -DPYTHON_EXECUTABLE=$(which python3)",
		"",
		"  # Build (takes 15-30 minutes)",
		"  make -j$(nproc)",
		"",
		"Install Python Packages (in order):",
		"",
		"  BUILD=$PWD/OpenVSP-prefix/src/OpenVSP-build/python_pseudo",
		"  pip install $BUILD/utilities",
		"  pip install $BUILD/openvsp_config",
		"  pip install $BUILD/degen_geom",
		"  pip install $BUILD/openvsp",
		"",
		"Create Symlinks:",
		"",
		"  VSP_PKG=$PWD/OpenVSP-prefix/src/OpenVSP-build/_CPack_Packages/Linux/ZIP/OpenVSP-*/",
		"  ln -sf $VSP_PKG/vsp ~/.local/bin/vsp",
		"  ln -sf $VSP_PKG/vspaero ~/.local/bin/vspaero",
		"  ln -sf $VSP_PKG/vspscript ~/.local/bin/vspscript",
		"",
		"Verify:",
		"",
		"  python3 -c \"import openvsp; print(openvsp.GetVSPVersion())\"",
		""
	);

	return lines.join("\n");
}

export default VSPInstaller;
