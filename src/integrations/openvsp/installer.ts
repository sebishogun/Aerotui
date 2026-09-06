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

import { spawn, spawnSync } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, unlinkSync, chmodSync, readdirSync, rmSync, copyFileSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir, homedir, platform, arch } from "node:os";
import { invalidateOpenVSPProbe } from "../deps/probe-cache";
import { resolveCommandPathAsync } from "../../core/paths";
import { spawnBoundedText } from "../../core/streams";
import { runCommandTreeArgv } from "../process-runner";
import { detectPlatformAsync } from "../deps/package-manager";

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
	/** Override platform detection (test seam / headless callers). */
	platform?: PlatformInfo;
	/** Source checkout dir for the Python API build (default: /tmp/OpenVSP). */
	sourceDir?: string;
	/** Parent for a unique download workspace (default: the system temp directory). */
	tempDir?: string;
	/** Pinned download metadata override (test seam / private mirrors). */
	downloadInfo?: DownloadInfo;
}

export interface PlatformInfo {
	os: "linux" | "macos" | "windows";
	arch: "x64" | "arm64";
	distro?: string;
	packageManager: "pacman" | "apt" | "dnf" | "brew" | "none";
	aurHelper: "yay" | "paru" | "none";
}

/** Map the deps detector's PlatformInfo into this module's shape. */
export function platformFromDetected(
	detected: import("../deps/package-manager").PlatformInfo,
): PlatformInfo {
	return {
		os: detected.os,
		arch: detected.arch,
		distro: detected.distro,
		packageManager: detected.packageManager.name,
		aurHelper: detected.packageManager.aurHelper ?? "none",
	};
}

export interface DownloadInfo {
	url: string;
	filename: string;
	sha256: string;
}

// =============================================================================
// Constants
// =============================================================================

const VSP_VERSION = "3.50.5";
const VSP_GITHUB_URL = "https://github.com/OpenVSP/OpenVSP";
const ARCHIVE_LIST_OUTPUT_LIMIT = 256 * 1024;
const VSP_SMOKE_OUTPUT_LIMIT = 64 * 1024;

const DOWNLOAD_URLS: Record<string, DownloadInfo> = {
	"linux-x64": {
		url: `https://openvsp.org/download.php?file=zips/old/linux/OpenVSP-${VSP_VERSION}-Ubuntu-24.04_amd64.deb`,
		filename: `OpenVSP-${VSP_VERSION}-Ubuntu-24.04_amd64.deb`,
		sha256: "2e18e58d329ccb3c5c3c07da899112964a48f022a78934438f9feb24a73fbd53",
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
export function findCompatiblePython(maxMinor = 12): CompatiblePython | null {
	// Test/ops seam: an explicitly forced interpreter wins — deterministic
	// bridge regressions run a fake python this way (no OpenVSP install needed).
	const forced = process.env.AEROTUI_PYTHON;
	if (forced) {
		return { path: forced, version: "override", source: "system" };
	}
	// Default cap 3.12 = OpenVSP's wheel support. NeuralFoil passes 13 — its
	// stack imports and infers cleanly on 3.13 (verified in a container:
	// naca2412 α=5 Re=1e6 → CL 0.8128, confidence 0.973).
	const compatibleVersions = [];
	for (let m = maxMinor; m >= 8; m--) compatibleVersions.push(`3.${m}`);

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
			if (major === 3 && minor >= 8 && minor <= maxMinor) {
				return { path: pythonPath, version, source: "system" };
			}
		}
	}

	return null;
}

/**
 * Async twin of {@link findCompatiblePython} for the TUI/post-install probe
 * path: same selection order (mise → pyenv → system) and the same
 * `AEROTUI_PYTHON` override semantics, but every command resolution and
 * version check is a bounded Bun.spawn (never spawnSync — the TUI path must
 * not block) and timed-out candidates are killed + reaped.
 */
export async function findCompatiblePythonAsync(
	opts: { maxMinor?: number; timeout?: number; signal?: AbortSignal } = {},
): Promise<CompatiblePython | null> {
	const { maxMinor = 12, timeout = 5000 } = opts;
	if (opts.signal?.aborted) return null;

	// Test/ops seam: an explicitly forced interpreter wins — deterministic
	// bridge regressions run a fake python this way (no OpenVSP install needed).
	const forced = process.env.AEROTUI_PYTHON;
	if (forced) {
		return { path: forced, version: "override", source: "system" };
	}

	const compatibleVersions = [];
	for (let m = maxMinor; m >= 8; m--) compatibleVersions.push(`3.${m}`);

	// mise first, then pyenv — plain directory scans, no process spawns.
	// AEROTUI_NO_VERSION_MANAGER_PYTHONS skips them (test/ops seam: forces the
	// deterministic system-Python branch; AEROTUI_PYTHON still wins above).
	if (!process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS) {
		const miseDir = join(homedir(), ".local", "share", "mise", "installs", "python");
		const mise = await scanPythonVersionsDir(miseDir, compatibleVersions, "mise", opts.signal);
		if (mise) return mise;
		if (opts.signal?.aborted) return null;

		const pyenvDir = join(homedir(), ".pyenv", "versions");
		const pyenv = await scanPythonVersionsDir(pyenvDir, compatibleVersions, "pyenv", opts.signal);
		if (pyenv) return pyenv;
	}

	// System python3 with a bounded, reaping version probe.
	const py3 = await resolveCommandPathAsync("python3", { signal: opts.signal, timeoutMs: timeout });
	if (py3) {
		const version = await probePythonVersionAsync(py3, timeout, opts.signal);
		if (version) {
			const [major, minor] = version.split(".").map(Number);
			if (major === 3 && minor >= 8 && minor <= maxMinor) {
				return { path: py3, version, source: "system" };
			}
		}
	}

	return null;
}

/** Scan a versions directory for a compatible interpreter (async, bounded). */
async function scanPythonVersionsDir(
	dir: string,
	versions: string[],
	source: "mise" | "pyenv",
	signal?: AbortSignal,
): Promise<CompatiblePython | null> {
	try {
		const { readdir } = await import("node:fs/promises");
		const dirs = await readdir(dir);
		for (const version of versions) {
			for (const dirName of dirs) {
				if (signal?.aborted) return null;
				if (dirName.startsWith(version)) {
					const pythonPath = join(dir, dirName, "bin", "python3");
					if (await Bun.file(pythonPath).exists()) {
						return { path: pythonPath, version: dirName, source };
					}
				}
			}
		}
	} catch {
		/* versions dir unreadable — try the next Python source */
	}
	return null;
}

/** Bounded `python -c "print(version)"` probe; kills and reaps on timeout. */
async function probePythonVersionAsync(pythonPath: string, timeoutMs: number, signal?: AbortSignal): Promise<string | null> {
	if (signal) {
		const result = await runCommandTreeArgv({ args: [pythonPath, "-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"],
			timeout: timeoutMs, signal, stdin: "ignore", maxOutputBytes: 4096, killGraceMs: 150 });
		return result.success && !signal.aborted ? result.stdout.trim() : null;
	}
	const res = await spawnBoundedText(
		pythonPath,
		["-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"],
		{ timeoutMs },
	);
	if (res?.status === 0) return res.stdout.trim();
	return null;
}

/** Bounded text probe for one-off version/path checks (async, never rejects). */
async function probeCommandText(cmd: string, args: string[], timeoutMs: number): Promise<string | null> {
	const res = await spawnBoundedText(cmd, args, { timeoutMs });
	if (res?.status !== 0) return null;
	return `${res.stdout}${res.stderr}`.trim();
}

function parseSafeArchiveMembers(listing: string): string[] | null {
	if (listing.includes("\0")) return null;
	const members: string[] = [];
	for (const line of listing.split("\n")) {
		const member = line.endsWith("\r") ? line.slice(0, -1) : line;
		if (!member) continue;
		const normalizedSeparators = member.replaceAll("\\", "/");
		if (normalizedSeparators.startsWith("/") || /^[A-Za-z]:/.test(normalizedSeparators)) return null;

		let depth = 0;
		for (const segment of normalizedSeparators.split("/")) {
			if (!segment || segment === ".") continue;
			if (segment === "..") {
				if (depth === 0) return null;
				depth--;
			} else {
				depth++;
			}
		}
		members.push(member);
	}
	return members;
}

function archiveListingContainsUnsupportedEntries(listing: string): boolean {
	if (listing.includes("\0")) return true;
	for (const line of listing.split("\n")) {
		if (line !== "" && !line.startsWith("-") && !line.startsWith("d")) return true;
	}
	return false;
}

async function sha256File(path: string, signal: AbortSignal): Promise<Buffer> {
	const hash = createHash("sha256");
	const stream = createReadStream(path, { signal });
	for await (const chunk of stream) hash.update(chunk);
	return hash.digest();
}

// =============================================================================
// Installer Class
// =============================================================================

export class VSPInstaller {
	platform: PlatformInfo | null;
	private installDir: string;
	private tempDir: string;
	private progressCallback: (progress: InstallProgress) => void;
	private aborted = false;
	private abortController = new AbortController();
	private sourceDir: string;
	private downloadInfo?: DownloadInfo;

	constructor(options: InstallOptions = {}) {
		// NEVER sync-probe in the constructor (a sync detectPlatform() blocked
		// the VSP tab's first render on `which yay` etc.). The platform is
		// resolved async in install(), or injected for tests/headless callers.
		this.platform = options.platform ?? null;
		this.installDir = options.installDir || join(homedir(), ".local", "openvsp");
		this.tempDir = options.tempDir ?? tmpdir();
		this.sourceDir = options.sourceDir ?? join(tmpdir(), "OpenVSP");
		this.downloadInfo = options.downloadInfo;
		this.progressCallback = options.onProgress || (() => {});
	}

	/**
	 * Set progress callback after construction
	 */
	setProgressCallback(callback: (progress: InstallProgress) => void): void {
		this.progressCallback = callback;
	}

	/**
	 * Abort the current installation — kills AND reaps the whole process tree
	 * of whatever build command is running (via the shared runner's signal).
	 */
	abort(): void {
		this.aborted = true;
		this.abortController.abort();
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
		if (!this.platform) return "manual";
		if (this.platform.os === "linux" && this.platform.distro === "arch") {
			if (this.platform.aurHelper !== "none") {
				return "aur";
			}
		}
		// The pinned binary targets Ubuntu 24.04. Other Linux families need their
		// native package or the compatibility-library shell installer.
		if (
			this.platform.os === "linux" &&
			(this.platform.distro === "debian" || this.platform.packageManager === "apt")
		) {
			return "download";
		}
		return "manual";
	}

	/**
	 * Install OpenVSP using AUR (Arch Linux)
	 */
	async installViaAUR(onOutput?: (line: string) => void): Promise<boolean> {
		const plat = this.platform;
		if (!plat) {
			this.reportError("Platform not detected", "Run install() to resolve the platform first");
			return false;
		}
		const helper = plat.aurHelper;
		if (helper === "none") {
			this.reportError("No AUR helper found", "Install yay or paru first");
			return false;
		}

		this.report("installing", 10, `Installing via ${helper}...`, "This may take several minutes");

		return new Promise((resolve) => {
			// Install the audited-clean `openvsp-bin` (it unpacks the official
			// openvsp.org .deb and drops `vsp` into /usr/bin). Run INTERACTIVELY —
			// no --noconfirm — so the user reviews the PKGBUILD, confirms, and enters
			// their sudo password directly in the terminal. stdio is inherited (this
			// path runs from the CLI / a real TTY; the TUI uses its own suspend-then-
			// run flow).
			onOutput?.(
				`Running: ${helper} -S openvsp-bin\n` +
					`Review the PKGBUILD, confirm the prompts, and enter your sudo password when asked.\n\n`,
			);
			const proc = spawn(helper, ["-S", "openvsp-bin"], {
				stdio: "inherit",
				env: { ...process.env, TERM: process.env.TERM || "xterm-256color" },
			});

			// Output is shown directly in the terminal (inherited), so there's no
			// captured buffer to echo back on failure.
			const outputBuffer = "";

			proc.on("close", async (code) => {
				if (code === 0) {
					this.report("verifying", 90, "Verifying installation...");
					// Verify installation — async bounded lookup (the sync
					// spawnSync would block the TUI's install flow).
					const vspPath = await resolveCommandPathAsync("vsp");
					if (vspPath) {
						this.report("complete", 100, "Installation complete!", vspPath);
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
	 * Install OpenVSP by downloading prebuilt binaries — as a TRANSACTION.
	 *
	 * Download + extract into a unique staging dir on the SAME filesystem as
	 * installDir, VERIFY the staged payload before any mutation, then swap it
	 * into place via rename. The prior install and every pre-existing bin
	 * link/file that will be replaced are backed up first; on any failure or
	 * abort they are restored byte-for-byte (rollback), and on success the
	 * backups are deleted. No in-place merge. All commands are argv-form
	 * (shell:false — hostile paths stay literals); link creation and fallback
	 * copies are async (fs/promises).
	 */
	async installViaDownload(onOutput?: (line: string) => void): Promise<boolean> {
		const plat = this.platform;
		if (!plat) {
			this.reportError("Platform not detected", "Run install() to resolve the platform first");
			return false;
		}
		const key = `${plat.os}-${plat.arch}`;
		const downloadInfo = this.downloadInfo ?? DOWNLOAD_URLS[key];

		if (!downloadInfo) {
			this.reportError("Unsupported platform", `No prebuilt binary for ${key}`);
			return false;
		}
		if (!downloadInfo.filename.endsWith(".deb")) {
			this.reportError("Unsupported archive", "The OpenVSP Linux download must be a .deb package");
			return false;
		}

		const installParent = dirname(this.installDir);
		const binDir = join(installParent, "bin");
		const executables = ["vsp", "vspscript", "vspaero", "vsploads", "vspviewer"];

		// Collision-safe staging + backup dirs on the SAME filesystem as the
		// install dir (rename() must not cross devices).
		if (!existsSync(this.tempDir)) {
			mkdirSync(this.tempDir, { recursive: true, mode: 0o700 });
		}
		const downloadRoot = await fsPromises.mkdtemp(join(this.tempDir, ".aerotui-vsp-download-"));
		const downloadPath = join(downloadRoot, downloadInfo.filename);
		const stageRoot = await fsPromises.mkdtemp(join(installParent, ".aerotui-vsp-stage-"));
		const backupDir = await fsPromises.mkdtemp(join(installParent, ".aerotui-vsp-backup-"));
		const stagedPayload = join(stageRoot, "opt", "OpenVSP");

		let swappedIn = false;
		let committed = false;
		const backedUpLinks: { link: string; backup: string }[] = [];

		try {
			// 1. Download (argv, bounded; abort kills the whole curl tree)
			this.report("downloading", 10, "Downloading OpenVSP...", downloadInfo.url);
			onOutput?.(`Downloading from ${downloadInfo.url}\n`);

			const downloadOk = await this.runInstallArgv(
				[
					"curl",
					"--fail",
					"--location",
					"--proto",
					"=https",
					"--proto-redir",
					"=https",
					"--tlsv1.2",
					"--output",
					downloadPath,
					"--progress-bar",
					downloadInfo.url,
				],
				"Download failed",
				300000,
				(text) => {
					onOutput?.(text);
					// Parse curl progress: ######## 45.2% (stderr line)
					const match = text.match(/(\d+\.?\d*)%/);
					if (match && !this.aborted) {
						this.report(
							"downloading",
							10 + Math.round(parseFloat(match[1])) * 0.4,
							`Downloading... ${match[1]}%`,
						);
					}
				},
			);
			if (!downloadOk) return false;

			// 2. Verify the pinned digest before any archive tool sees the payload.
			this.report("downloading", 45, "Verifying downloaded OpenVSP package...");
			if (!/^[0-9a-fA-F]{64}$/.test(downloadInfo.sha256)) {
				this.reportError("Integrity check failed", "Pinned SHA-256 is invalid");
				return false;
			}
			const expectedSha256 = Buffer.from(downloadInfo.sha256, "hex");
			const actualSha256 = await sha256File(downloadPath, this.abortController.signal);
			if (!timingSafeEqual(actualSha256, expectedSha256)) {
				this.reportError(
					"Integrity check failed",
					`SHA-256 mismatch: expected ${downloadInfo.sha256}, got ${actualSha256.toString("hex")}`,
				);
				return false;
			}

			const debHandle = await fsPromises.open(downloadPath, "r");
			try {
				const magic = Buffer.alloc(8);
				const { bytesRead } = await debHandle.read(magic, 0, magic.length, 0);
				if (bytesRead !== magic.length || magic.toString("ascii") !== "!<arch>\n") {
					this.reportError("Archive rejected", "Downloaded payload is not a Debian package");
					return false;
				}
			} finally {
				await debHandle.close();
			}

			// 3. Preflight both archive layers, then extract into the transaction stage.
			this.report("extracting", 50, "Extracting files...");
			onOutput?.("Extracting archive...\n");

			const arListing = await this.runInstallArgvText(
				["ar", "t", downloadPath],
				"Archive inspection failed",
				30000,
			);
			if (arListing === null) return false;
			const arMembers = parseSafeArchiveMembers(arListing);
			if (arMembers === null) {
				this.reportError("Archive rejected", "Unsafe archive member path in Debian package");
				return false;
			}
			const dataMembers = arMembers.filter((member) => /^data\.tar(?:\.(?:gz|xz|zst|bz2|lzma))?$/.test(member));
			if (dataMembers.length !== 1) {
				this.reportError("Archive rejected", "Debian package must contain exactly one data archive");
				return false;
			}
			const dataMember = dataMembers[0];
			if (
				!(await this.runInstallArgv(
					["ar", "x", downloadPath, dataMember],
					"Debian package extraction failed",
					30000,
					onOutput,
					stageRoot,
				))
			) {
				return false;
			}

			const dataArchive = join(stageRoot, dataMember);
			const tarListing = await this.runInstallArgvText(
				["bsdtar", "-tf", dataArchive],
				"Archive inspection failed",
				120000,
			);
			if (tarListing === null) return false;
			if (parseSafeArchiveMembers(tarListing) === null) {
				this.reportError("Archive rejected", "Unsafe archive member path in OpenVSP data archive");
				return false;
			}
			const verboseTarListing = await this.runInstallArgvText(
				["bsdtar", "-tvf", dataArchive],
				"Archive inspection failed",
				120000,
			);
			if (verboseTarListing === null) return false;
			if (archiveListingContainsUnsupportedEntries(verboseTarListing)) {
				this.reportError("Archive rejected", "OpenVSP data archive contains an unsupported archive entry type");
				return false;
			}
			if (
				!(await this.runInstallArgv(
					[
						"bsdtar",
						"-xf",
						dataArchive,
						"-C",
						stageRoot,
						"--no-same-owner",
						"--no-same-permissions",
					],
					"Extraction failed",
					120000,
					onOutput,
				))
			) {
				return false;
			}

			// 4. VERIFY the staged payload BEFORE mutating anything.
			const stagedVsp = join(stagedPayload, "vsp");
			if (!existsSync(stagedVsp)) {
				this.reportError("Extraction failed", "Extracted directory not found or incomplete");
				return false;
			}
			const smokeResult = await runCommandTreeArgv({
				args: [stagedVsp, "-h"],
				timeout: 30000,
				signal: this.abortController.signal,
				stdin: "ignore",
				maxOutputBytes: VSP_SMOKE_OUTPUT_LIMIT,
			});
			if (!smokeResult.success) {
				if (this.aborted) return false;
				this.reportError("Verification failed", `Staged vsp could not start: ${smokeResult.error ?? "command failed"}`);
				return false;
			}

			// 5. BACKUP the existing install + every pre-existing bin link/file.
			if (existsSync(this.installDir)) {
				await fsPromises.rename(this.installDir, join(backupDir, "previous"));
			}
			for (const exe of executables) {
				const link = join(binDir, exe);
				if (existsSync(link)) {
					const backup = join(backupDir, `${exe}.bak`);
					await fsPromises.rename(link, backup);
					backedUpLinks.push({ link, backup });
				}
			}

			// 6. SWAP: rename the verified payload into place (no in-place merge).
			this.report("installing", 70, "Installing to system...");
			onOutput?.(`Installing to ${this.installDir}\n`);
			await fsPromises.rename(stagedPayload, this.installDir);
			swappedIn = true;

			// 7. Create links (async fs; a failure rolls the whole swap back).
			this.report("configuring", 85, "Creating symlinks...");
			if (!existsSync(binDir)) {
				await fsPromises.mkdir(binDir, { recursive: true });
			}
			for (const exe of executables) {
				const srcPath = join(this.installDir, exe);
				const linkPath = join(binDir, exe);
				if (existsSync(srcPath)) {
					try {
						await fsPromises.symlink(srcPath, linkPath);
						onOutput?.(`Symlinked ${exe}\n`);
					} catch {
						// fallback: a real copy (async)
						await fsPromises.copyFile(srcPath, linkPath);
						await fsPromises.chmod(linkPath, 0o755);
						onOutput?.(`Copied ${exe}\n`);
					}
				}
			}

			// 8. FINAL verify (post-swap).
			this.report("verifying", 95, "Verifying installation...");
			if (!existsSync(join(this.installDir, "vsp"))) {
				this.reportError("Verification failed", "vsp executable not found");
				return false;
			}

			// COMMIT: the backups are dropped by the finally cleanup.
			committed = true;
			this.report("complete", 100, "Installation complete!", this.installDir);
			onOutput?.(`OpenVSP installed to ${this.installDir}\n`);
			return true;
		} catch (err) {
			if (!this.aborted) {
				this.reportError("Installation failed", err instanceof Error ? err.message : String(err));
			}
			return false;
		} finally {
			// ROLLBACK (failure/abort): restore the prior install + links
			// byte-for-byte; rollback errors are reported but never mask the
			// primary failure.
			if (!committed) {
				for (const { link, backup } of backedUpLinks) {
					try {
						if (existsSync(backup)) await fsPromises.rename(backup, link);
					} catch (e) {
						onOutput?.(`Rollback failed restoring ${link}: ${e}\n`);
					}
				}
				try {
					if (swappedIn && existsSync(this.installDir)) {
						await fsPromises.rm(this.installDir, { recursive: true, force: true });
					}
					if (existsSync(join(backupDir, "previous"))) {
						await fsPromises.rename(join(backupDir, "previous"), this.installDir);
					}
				} catch (e) {
					onOutput?.(`Rollback failed restoring install dir: ${e}\n`);
				}
			}
			// CLEANUP on every path: unique download workspace + stage + backup.
			try {
				await fsPromises.rm(downloadRoot, { recursive: true, force: true });
			} catch {
				/* best-effort */
			}
			try {
				await fsPromises.rm(stageRoot, { recursive: true, force: true });
			} catch {
				/* best-effort */
			}
			try {
				await fsPromises.rm(backupDir, { recursive: true, force: true });
			} catch {
				/* best-effort */
			}
		}
	}

/**
	 * Create symlinks under <installDir-parent>/bin (default ~/.local/openvsp ->
	 * ~/.local/bin — the historical target). Returns the links actually created
	 * so a failed install can undo exactly those.
	 */
	private async createSymlinks(): Promise<string[]> {
		const binDir = join(dirname(this.installDir), "bin");
		if (!existsSync(binDir)) {
			mkdirSync(binDir, { recursive: true });
		}

		const executables = ["vsp", "vspscript", "vspaero", "vsploads", "vspviewer"];
		const created: string[] = [];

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
					created.push(linkPath);
				} catch {
					/* symlink creation failed (permissions, filesystem) — fallback to file copy */
					copyFileSync(srcPath, linkPath);
					chmodSync(linkPath, 0o755);
					created.push(linkPath);
				}
			}
		}
		return created;
	}

	/**
	 * Install Python API by building from source using SuperProject
	 */
	async installPythonAPI(onOutput?: (line: string) => void): Promise<boolean> {
		// Abort resolves as a FAILURE (never throws): the report() calls throw
		// "Installation aborted" when the abort flag is set mid-pipeline.
		try {
			return await this.runPythonApiInstall(onOutput);
		} catch (err) {
			if (this.aborted) return false;
			this.reportError("Installation failed", err instanceof Error ? err.message : String(err));
			return false;
		}
	}

	private async runPythonApiInstall(onOutput?: (line: string) => void): Promise<boolean> {
		this.report("building_python", 5, "Finding compatible Python...", "Checking mise, pyenv, and system Python");

		// Check dependencies — async bounded lookups (the sync spawnSync twins
		// would block the TUI's install flow).
		const deps = ["cmake", "swig", "git", "make"];
		for (const dep of deps) {
			if (!(await resolveCommandPathAsync(dep))) {
				this.reportError(`Missing dependency: ${dep}`, `Install ${dep} and try again`);
				return false;
			}
		}

		// Find compatible Python (3.8-3.12) — async twin, same semantics.
		const compatiblePython = await findCompatiblePythonAsync();

		if (!compatiblePython) {
			const sysVersion = await probeCommandText("python3", ["--version"], 5000);
			const currentVersion = sysVersion?.trim() || "unknown";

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

		// Get Python library and include paths — bounded async probes.
		const pythonPrefix = await probeCommandText(pythonPath, ["-c", "import sys; print(sys.prefix)"], 15000);
		const pythonInclude = await probeCommandText(pythonPath, ["-c", "import sysconfig; print(sysconfig.get_path('include'))"], 15000);

		if (pythonPrefix === null || pythonInclude === null) {
			this.reportError("Failed to detect Python paths", "Could not determine Python library and include paths");
			return false;
		}

		const prefix = pythonPrefix.trim();
		const includePath = pythonInclude.trim();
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
		if (!existsSync(this.sourceDir)) {
			this.report("downloading", 15, "Cloning OpenVSP source...");
			onOutput?.("Cloning OpenVSP repository...\n");

			const cloneOk = await this.runInstallArgv(
				["git", "clone", "--depth", "1", "--branch", `OpenVSP_${VSP_VERSION}`, VSP_GITHUB_URL, this.sourceDir],
				"Clone failed",
				600000,
				onOutput,
			);
			if (!cloneOk) return false;
		}

		// Build using SuperProject (includes all dependencies)
		const buildDir = join(this.sourceDir, "build-libs");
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
		const cmakeVersion = await probeCommandText("cmake", ["--version"], 5000);
		if (cmakeVersion?.includes("4.")) {
			cmakeArgs.push("-DCMAKE_POLICY_VERSION_MINIMUM=3.5");
			onOutput?.("Using CMake 4.x compatibility mode\n");
		}

		const cmakeOk = await this.runInstallArgv(
			["cmake", ...cmakeArgs],
			"CMake configuration failed",
			300000,
			onOutput,
			buildDir,
		);
		if (!cmakeOk) return false;

		// Build
		this.report("building_python", 40, "Building OpenVSP...", "This may take 15-30 minutes");
		onOutput?.("Building (this takes a while)...\n");

		const ncpus = await probeCommandText("nproc", [], 5000);
		const jobs = ncpus?.trim() || "4";
		onOutput?.(`Building with ${jobs} parallel jobs...\n`);

		const makeOk = await this.runInstallArgv(
			["make", `-j${jobs}`],
			"Build failed",
			3600000,
			onOutput,
			buildDir,
		);
		if (!makeOk) return false;

		// Install Python packages in correct dependency order
		this.report("building_python", 85, "Installing Python packages...");
		onOutput?.("Installing Python packages in dependency order...\n");

		const pseudoDir = join(buildDir, "OpenVSP-prefix", "src", "OpenVSP-build", "python_pseudo");
		// Always invoke pip AS `<python> -m pip` (see the sync path for the
		// version-suffixed-interpreter bug this avoids).
		const pipCmd = pythonPath;
		const packages = ["utilities", "openvsp_config", "degen_geom", "openvsp"];

		for (const pkg of packages) {
			const pkgDir = join(pseudoDir, pkg);
			if (!existsSync(pkgDir)) {
				onOutput?.(`Package directory not found: ${pkgDir}\n`);
				continue;
			}

			onOutput?.(`Installing ${pkg}...\n`);
			const pipResult = await runCommandTreeArgv({
				args: [pipCmd, "-m", "pip", "install", pkgDir],
				timeout: 120000,
				signal: this.abortController.signal,
				onOutput,
				onProgress: onOutput,
			});
			if (!pipResult.success) {
				// pip failures are warnings on the sync path — keep that leniency.
				if (this.aborted) return false;
				onOutput?.(`Warning: Failed to install ${pkg}: ${pipResult.error}\n`);
			}
		}

		// Create symlinks for binaries
		this.report("building_python", 95, "Creating symlinks...");
		const cpackDir = join(buildDir, "OpenVSP-prefix", "src", "OpenVSP-build", "_CPack_Packages", "Linux", "ZIP");
		const vspDirs = existsSync(cpackDir) ? readdirSync(cpackDir).filter((d: string) => d.startsWith("OpenVSP-")) : [];

		if (vspDirs.length > 0) {
			const vspPkgDir = join(cpackDir, vspDirs[0]);
			// Bin dir derives from the INSTALL dir (default: ~/.local/openvsp ->
			// ~/.local/bin — the historical target) so an isolated installDir
			// (tests/headless) never writes into the real home.
			const binDir = join(dirname(this.installDir), "bin");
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
		const verifyResult = await spawnBoundedText(
			pythonPath,
			["-c", "import openvsp; print(openvsp.GetVSPVersion())"],
			{ timeoutMs: 60000 },
		);

		if (verifyResult?.status === 0) {
			// The dependency probe memoised a pre-install "missing" — drop it so
			// the next deps report / VSP tab refresh sees the installed API.
			invalidateOpenVSPProbe();
			this.report("complete", 100, "Python API installed!", verifyResult.stdout.trim());
			return true;
		} else {
			this.reportError("Verification failed", `Python API not working after install: ${verifyResult?.stderr ?? "unknown"}`);
			return false;
		}
	}

	/** Run one bounded argv command and return its captured stdout. */
	private async runInstallArgvText(
		args: string[],
		failMessage: string,
		timeoutMs: number,
	): Promise<string | null> {
		const result = await runCommandTreeArgv({
			args,
			timeout: timeoutMs,
			signal: this.abortController.signal,
			maxOutputBytes: ARCHIVE_LIST_OUTPUT_LIMIT,
		});
		if (result.success) return result.output;
		if (!this.aborted) this.reportError(failMessage, result.error ?? "command failed");
		return null;
	}

	/** Run one build/install command (argv form — no shell interpolation of
	 * paths) through the shared tree-killing runner. */
	private async runInstallArgv(
		args: string[],
		failMessage: string,
		timeoutMs: number,
		onOutput?: (line: string) => void,
		cwd?: string,
	): Promise<boolean> {
		const result = await runCommandTreeArgv({
			args,
			timeout: timeoutMs,
			cwd,
			signal: this.abortController.signal,
			onOutput,
			onProgress: onOutput,
		});
		if (result.success) return true;
		if (this.aborted) return false;
		// The build dir is transient state produced by this run — drop it so a
		// failed build doesn't leave a half-built tree behind (the source clone
		// is kept for reuse, matching the previous behavior).
		if (cwd) {
			try {
				rmSync(cwd, { recursive: true, force: true });
			} catch {
				/* best-effort */
			}
		}
		this.reportError(failMessage, result.error ?? "command failed");
		return false;
	}

/**
	 * Full installation: OpenVSP + Python API
	 */
	async install(options: InstallOptions = {}): Promise<boolean> {
		// Resolve the platform async (never sync-probed in the constructor).
		if (!this.platform) {
			this.platform = platformFromDetected(await detectPlatformAsync());
		}
		const plat = this.platform;
		const method = this.getRecommendedMethod();

		this.report("detecting", 5, "Detecting platform...", `${plat.distro || plat.os} (${plat.arch})`);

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
			return await this.installPythonAPI(options.installPythonApi === true ? (msg) => {} : undefined);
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
