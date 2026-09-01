/**
 * Docker Fallback
 *
 * Provides containerized fallback for running XFOIL and OpenVSP
 * when native installation fails or is not available.
 */

import { spawn, spawnSync } from "node:child_process";
import { resolveCommandPathAsync } from "../../core/paths";
import { readStreamTextSafe } from "../../core/streams";

// Monotonic suffix for unique per-run container names (so a timeout can target one).
let dockerRunSeq = 0;
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { getDataDir } from "../../core/paths";

// Command that resolves an executable on PATH: `where` on Windows, `which` on
// POSIX. Bare "which" doesn't exist on Windows, so docker/podman detection there
// always failed (reported no runtime even with Docker Desktop installed).
const WHICH_CMD = process.platform === "win32" ? "where" : "which";

// =============================================================================
// Types
// =============================================================================

export interface DockerConfig {
	available: boolean;
	runtime: "docker" | "podman" | null;
	runtimePath?: string;
	version?: string;
}

export interface ContainerOptions {
	/** Mount paths for data access */
	mounts?: { host: string; container: string }[];
	/** Environment variables */
	env?: Record<string, string>;
	/** Working directory inside container */
	workdir?: string;
	/** Enable X11 forwarding for GUI apps */
	x11?: boolean;
	/** Remove container after exit */
	remove?: boolean;
	/** Timeout in ms */
	timeout?: number;
	/** Callback for output */
	onOutput?: (line: string) => void;
}

export interface ContainerResult {
	success: boolean;
	output: string;
	error?: string;
	exitCode?: number;
}

// =============================================================================
// Constants
// =============================================================================

// AeroTUI container image with all deps pre-installed
export const AEROTUI_IMAGE = "ghcr.io/aerotui/aerotui-deps:latest";

// Alternative: build from Dockerfile (getDataDir honors AEROTUI_HOME)
export const DOCKERFILE_PATH = join(getDataDir(), "docker");

// Default mounts for data persistence — host side follows AEROTUI_HOME so an
// isolated run mounts ITS data dir, not the real user's.
export const DEFAULT_MOUNTS = [
	{ host: getDataDir(), container: "/home/user/.aerotui" },
	{ host: "/tmp", container: "/tmp" },
];

// =============================================================================
// Docker Detection
// =============================================================================

/**
 * Check if Docker or Podman is available
 */
export function checkDocker(): DockerConfig {
	// Try Docker first
	const docker = spawnSync(WHICH_CMD, ["docker"], { encoding: "utf-8" });
	if (docker.status === 0) {
		const version = spawnSync("docker", ["--version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/Docker version ([\d.]+)/);

		// Check if docker daemon is running
		const info = spawnSync("docker", ["info"], {
			encoding: "utf-8",
			timeout: 5000,
			stdio: ["pipe", "pipe", "pipe"],
		});

		if (info.status === 0) {
			return {
				available: true,
				runtime: "docker",
				runtimePath: docker.stdout.trim(),
				version: verMatch ? verMatch[1] : undefined,
			};
		}
	}

	// Try Podman
	const podman = spawnSync(WHICH_CMD, ["podman"], { encoding: "utf-8" });
	if (podman.status === 0) {
		const version = spawnSync("podman", ["--version"], { encoding: "utf-8" });
		const verMatch = version.stdout.match(/podman version ([\d.]+)/);

		return {
			available: true,
			runtime: "podman",
			runtimePath: podman.stdout.trim(),
			version: verMatch ? verMatch[1] : undefined,
		};
	}

	return { available: false, runtime: null };
}

/**
 * Async bounded docker/podman probe (Bun.spawn — never blocks the TUI's event
 * loop; every spawn carries a timeout). Parallel where safe. Command
 * resolution goes through the SHARED async resolver (where/which via
 * Bun.spawn — no spawnSync anywhere on this path).
 */
export async function checkDockerAsync(): Promise<DockerConfig> {
	const dockerPath = await resolveCommandPathAsync("docker");
	if (dockerPath) {
		const [version, info] = await Promise.all([
			probeText("docker", ["--version"], 5000),
			probeText("docker", ["info"], 5000),
		]);
		if (info !== null) {
			const verMatch = version?.match(/Docker version ([\d.]+)/);
			return {
				available: true,
				runtime: "docker",
				runtimePath: dockerPath,
				version: verMatch ? verMatch[1] : undefined,
			};
		}
	}

	const podmanPath = await resolveCommandPathAsync("podman");
	if (podmanPath) {
		const version = await probeText("podman", ["--version"], 5000);
		const verMatch = version?.match(/podman version ([\d.]+)/);
		return {
			available: true,
			runtime: "podman",
			runtimePath: podmanPath,
			version: verMatch ? verMatch[1] : undefined,
		};
	}

	return { available: false, runtime: null };
}

async function probeText(cmd: string, args: string[], timeoutMs: number): Promise<string | null> {
	try {
		// env passed explicitly so runtime PATH changes are honored.
		const proc = Bun.spawn([cmd, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env } });
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<null>((resolve) => {
			timer = setTimeout(() => {
				try {
					proc.kill();
				} catch {
					/* already gone */
				}
				void proc.exited.catch(() => {}).then(() => resolve(null));
			}, timeoutMs);
		});
		try {
			const out = await Promise.race([
				(async () => {
					const [stdout, stderr] = await Promise.all([
						readStreamTextSafe(proc.stdout),
						readStreamTextSafe(proc.stderr),
					]);
					const status = await proc.exited;
					return status === 0 ? stdout || stderr : null;
				})(),
				deadline,
			]);
			return out;
		} finally {
			clearTimeout(timer);
		}
	} catch {
		return null;
	}
}

/**
 * Check if the AeroTUI image is available locally
 */
export function isImageAvailable(config: DockerConfig): boolean {
	if (!config.available || !config.runtime) return false;

	const result = spawnSync(config.runtime, ["image", "inspect", AEROTUI_IMAGE], {
		encoding: "utf-8",
		stdio: ["pipe", "pipe", "pipe"],
	});

	return result.status === 0;
}

// =============================================================================
// Image Management
// =============================================================================

/**
 * Pull the AeroTUI container image
 */
export async function pullImage(
	config: DockerConfig,
	options: { onProgress?: (msg: string) => void } = {}
): Promise<{ success: boolean; error?: string }> {
	if (!config.available || !config.runtime) {
		return { success: false, error: "No container runtime available" };
	}

	const { onProgress } = options;
	onProgress?.(`Pulling ${AEROTUI_IMAGE}...`);

	return new Promise((resolve) => {
		const proc = spawn(config.runtime!, ["pull", AEROTUI_IMAGE], {
			stdio: ["pipe", "pipe", "pipe"],
		});

		let stderr = "";

		proc.stdout?.on("data", (data) => {
			const line = data.toString().trim();
			if (line) onProgress?.(line);
		});

		proc.stderr?.on("data", (data) => {
			stderr += data.toString();
		});

		proc.on("close", (code) => {
			if (code === 0) {
				onProgress?.("Image pulled successfully!");
				resolve({ success: true });
			} else {
				resolve({ success: false, error: stderr || `Exit code: ${code}` });
			}
		});

		proc.on("error", (err) => {
			resolve({ success: false, error: err.message });
		});
	});
}

// =============================================================================
// Container Execution
// =============================================================================

/**
 * Run a command inside the AeroTUI container
 */
export async function runInContainer(
	config: DockerConfig,
	command: string[],
	options: ContainerOptions = {}
): Promise<ContainerResult> {
	if (!config.available || !config.runtime) {
		return { success: false, output: "", error: "No container runtime available" };
	}

	const { mounts = DEFAULT_MOUNTS, env = {}, workdir, x11 = false, remove = true, timeout = 60000, onOutput } = options;

	// Build docker run command. Give the container a name so a timeout can force-kill
	// IT — `proc.kill` alone only signals the `docker run` client (which detaches
	// without -i), leaving the container solving unmonitored.
	const containerName = `aerotui-dep-${process.pid}-${dockerRunSeq++}`;
	const args: string[] = ["run", "--name", containerName];

	if (remove) args.push("--rm");

	// Add mounts
	for (const mount of mounts) {
		if (existsSync(mount.host)) {
			args.push("-v", `${mount.host}:${mount.container}`);
		}
	}

	// Add environment variables
	for (const [key, value] of Object.entries(env)) {
		args.push("-e", `${key}=${value}`);
	}

	// X11 forwarding for GUI apps
	if (x11) {
		const display = process.env.DISPLAY || ":0";
		args.push("-e", `DISPLAY=${display}`);
		args.push("-e", "FLTK_BACKEND=x11"); // For OpenVSP
		args.push("-v", "/tmp/.X11-unix:/tmp/.X11-unix:rw");

		// For Wayland with XWayland
		if (process.env.WAYLAND_DISPLAY) {
			args.push("-e", `WAYLAND_DISPLAY=${process.env.WAYLAND_DISPLAY}`);
			const uid = process.getuid?.() ?? 1000;
			args.push("-v", `/run/user/${uid}/wayland-0:/run/user/1000/wayland-0:rw`);
		}

		// Share X authority
		const xauth = process.env.XAUTHORITY || join(homedir(), ".Xauthority");
		if (existsSync(xauth)) {
			args.push("-v", `${xauth}:/home/user/.Xauthority:ro`);
			args.push("-e", "XAUTHORITY=/home/user/.Xauthority");
		}
	}

	// Working directory
	if (workdir) {
		args.push("-w", workdir);
	}

	// Image and command
	args.push(AEROTUI_IMAGE);
	args.push(...command);

	return new Promise((resolve) => {
		const proc = spawn(config.runtime!, args, {
			stdio: ["pipe", "pipe", "pipe"],
		});

		let stdout = "";
		let stderr = "";

		const timeoutId = setTimeout(() => {
			proc.kill("SIGTERM");
			// Force-remove the container itself — killing the client isn't enough.
			try {
				spawnSync(config.runtime!, ["rm", "-f", containerName], { timeout: 10000 });
			} catch {
				/* best-effort container cleanup */
			}
			resolve({ success: false, output: stdout, error: "Command timed out" });
		}, timeout);

		proc.stdout?.on("data", (data) => {
			const line = data.toString();
			stdout += line;
			onOutput?.(line.trim());
		});

		proc.stderr?.on("data", (data) => {
			stderr += data.toString();
		});

		proc.on("close", (code) => {
			clearTimeout(timeoutId);
			resolve({
				success: code === 0,
				output: stdout,
				exitCode: code ?? undefined,
				error: code !== 0 ? stderr || `Exit code: ${code}` : undefined,
			});
		});

		proc.on("error", (err) => {
			clearTimeout(timeoutId);
			resolve({ success: false, output: stdout, error: err.message });
		});
	});
}

// =============================================================================
// Application-Specific Launchers
// =============================================================================

/**
 * Run XFOIL in container
 */
export async function runXfoilContainer(
	config: DockerConfig,
	args: string[] = [],
	options: ContainerOptions = {}
): Promise<ContainerResult> {
	return runInContainer(config, ["xfoil", ...args], {
		...options,
		x11: true,
	});
}

/**
 * Launch OpenVSP GUI in container
 */
export async function launchVSPContainer(config: DockerConfig, modelPath?: string, options: ContainerOptions = {}): Promise<void> {
	if (!config.available || !config.runtime) {
		throw new Error("No container runtime available");
	}

	const args: string[] = ["run", "--rm", "-d"]; // Detached

	// X11 forwarding
	const display = process.env.DISPLAY || ":0";
	args.push("-e", `DISPLAY=${display}`);
	args.push("-e", "FLTK_BACKEND=x11");
	args.push("-v", "/tmp/.X11-unix:/tmp/.X11-unix:rw");

	// X authority
	const xauth = process.env.XAUTHORITY || join(homedir(), ".Xauthority");
	if (existsSync(xauth)) {
		args.push("-v", `${xauth}:/home/user/.Xauthority:ro`);
		args.push("-e", "XAUTHORITY=/home/user/.Xauthority");
	}

	// Mount model directory if provided
	if (modelPath) {
		const modelDir = join(modelPath, "..");
		args.push("-v", `${modelDir}:${modelDir}:rw`);
	}

	// Default mounts
	for (const mount of DEFAULT_MOUNTS) {
		if (existsSync(mount.host)) {
			args.push("-v", `${mount.host}:${mount.container}`);
		}
	}

	args.push(AEROTUI_IMAGE);
	args.push("vsp");
	if (modelPath) args.push(modelPath);

	// Launch detached
	const result = spawnSync(config.runtime, args, { encoding: "utf-8" });

	if (result.status !== 0) {
		throw new Error(result.stderr || `Failed to launch VSP container`);
	}
}

/**
 * Run vspscript in container
 */
export async function runVspscriptContainer(
	config: DockerConfig,
	scriptPath: string,
	options: ContainerOptions = {}
): Promise<ContainerResult> {
	// Mount the script directory
	const mounts = [...(options.mounts || DEFAULT_MOUNTS)];
	const scriptDir = join(scriptPath, "..");
	mounts.push({ host: scriptDir, container: scriptDir });

	return runInContainer(config, ["vspscript", "-script", scriptPath], {
		...options,
		mounts,
	});
}

/**
 * Run vspaero in container
 */
export async function runVspaeroContainer(
	config: DockerConfig,
	modelPath: string,
	analysisArgs: string[] = [],
	options: ContainerOptions = {}
): Promise<ContainerResult> {
	const mounts = [...(options.mounts || DEFAULT_MOUNTS)];
	const modelDir = join(modelPath, "..");
	mounts.push({ host: modelDir, container: modelDir });

	return runInContainer(config, ["vspaero", ...analysisArgs, modelPath], {
		...options,
		mounts,
		timeout: options.timeout || 300000, // 5 min default for analysis
	});
}

// =============================================================================
// Setup Helpers
// =============================================================================

/**
 * Ensure the AeroTUI container setup directory exists
 */
export function ensureDockerSetup(): void {
	if (!existsSync(DOCKERFILE_PATH)) {
		mkdirSync(DOCKERFILE_PATH, { recursive: true });
	}
}

/**
 * Get docker/podman install instructions
 */
export function getInstallInstructions(platform: "linux" | "macos" | "windows"): string {
	switch (platform) {
		case "linux":
			return `Install Docker:
  curl -fsSL https://get.docker.com | sh
  sudo usermod -aG docker $USER
  # Log out and back in

Or install Podman:
  # Arch: sudo pacman -S podman
  # Ubuntu: sudo apt install podman
  # Fedora: sudo dnf install podman`;

		case "macos":
			return `Install Docker Desktop:
  brew install --cask docker
  # Or download from https://docker.com/products/docker-desktop

Or install Podman:
  brew install podman
  podman machine init
  podman machine start`;

		case "windows":
			return `Install Docker Desktop:
  # Download from https://docker.com/products/docker-desktop
  # Enable WSL 2 backend

Or install Podman:
  winget install RedHat.Podman`;
	}
}

export default {
	checkDocker,
	isImageAvailable,
	pullImage,
	runInContainer,
	runXfoilContainer,
	launchVSPContainer,
	runVspscriptContainer,
	runVspaeroContainer,
	ensureDockerSetup,
	getInstallInstructions,
	AEROTUI_IMAGE,
};
