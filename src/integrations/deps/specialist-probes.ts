/**
 * Specialist dependency probes covering desktop OpenVSP GUI, X11 fonts, Python
 * pip, local and cloud AI providers (with strict credential redaction), and
 * C/C++ build libraries used by the OpenVSP source-build route.
 *
 * Every probe is bounded, cancellation-aware, read-only (never installs tools
 * or starts background services), and injectable for deterministic testing.
 */
import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	pythonExecutable,
	resolveCommandPathEvidenceAsync,
	type CommandPathAsyncOptions,
	type CommandPathEvidence,
} from "../../core/paths";
import {
	runCommandTreeArgv,
	type RunCommandTreeArgvOptions,
	type RunCommandTreeResult,
} from "../process-runner";
import type { DependencyId } from "./catalog";
import type { DependencyProbe, DependencyProbeContext } from "./collector";
import {
	createDependencyObservation,
	type DependencyCheck,
	type DependencyObservation,
	type DependencyState,
} from "./report";

export interface LocalProviderProbeResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly hasModels?: boolean;
}

export interface SpecialistProbeOptions {
	readonly platform?: NodeJS.Platform;
	readonly env?: NodeJS.ProcessEnv;
	readonly resolve?: (name: string, options: CommandPathAsyncOptions) => Promise<CommandPathEvidence>;
	readonly run?: (options: RunCommandTreeArgvOptions) => Promise<RunCommandTreeResult>;
	readonly includeRoots?: readonly string[];
	readonly libRoots?: readonly string[];
	readonly fontRoots?: readonly string[];
	readonly openvspCandidates?: readonly string[];
	readonly fetchLocal?: (url: string, signal: AbortSignal) => Promise<LocalProviderProbeResponse>;
}

const VERSION_RE = /\b(\d+\.\d+(?:\.\d+)?)\b/;

interface CloudProviderSpec {
	readonly label: string;
	readonly envVars: readonly string[];
}

const CLOUD_PROVIDERS: Readonly<Record<string, CloudProviderSpec>> = {
	"ai-provider:anthropic": { label: "Anthropic", envVars: ["ANTHROPIC_API_KEY"] },
	"ai-provider:openai": { label: "OpenAI", envVars: ["OPENAI_API_KEY"] },
	"ai-provider:gemini": { label: "Google Gemini", envVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] },
};

interface LocalProviderSpec {
	readonly label: string;
	readonly executable: string;
	readonly endpoints: readonly string[];
}

const LOCAL_PROVIDERS: Readonly<Record<string, LocalProviderSpec>> = {
	"ai-provider:ollama": {
		label: "Ollama",
		executable: "ollama",
		endpoints: ["http://127.0.0.1:11434/api/tags", "http://127.0.0.1:11434/v1/models"],
	},
	"ai-provider:llamacpp": {
		label: "llama.cpp",
		executable: "llama-server",
		endpoints: ["http://127.0.0.1:8080/v1/models"],
	},
	"ai-provider:lmstudio": {
		label: "LM Studio",
		executable: "lms",
		endpoints: ["http://127.0.0.1:1234/v1/models"],
	},
	"ai-provider:vllm": {
		label: "vLLM",
		executable: "vllm",
		endpoints: ["http://127.0.0.1:8000/v1/models"],
	},
};

interface LibrarySpec {
	readonly pkgConfigNames: readonly string[];
	readonly headers: readonly string[];
	readonly sharedLibs?: readonly string[];
}

const BUILD_LIBRARIES: Readonly<Record<string, LibrarySpec>> = {
	fltk: { pkgConfigNames: ["fltk"], headers: ["FL/Fl.H"] },
	glew: { pkgConfigNames: ["glew"], headers: ["GL/glew.h"] },
	glm: { pkgConfigNames: ["glm"], headers: ["glm/glm.hpp"] },
	eigen: { pkgConfigNames: ["eigen3"], headers: ["eigen3/Eigen/Dense", "Eigen/Dense"] },
	cminpack: { pkgConfigNames: ["cminpack"], headers: ["cminpack.h", "cminpack-1/cminpack.h"] },
	libxml2: { pkgConfigNames: ["libxml-2.0"], headers: ["libxml2/libxml/parser.h", "libxml/parser.h"] },
	mesa: { pkgConfigNames: ["gl", "egl"], headers: ["GL/gl.h"] },
	libglvnd: {
		pkgConfigNames: ["glvnd", "opengl"],
		headers: [],
		sharedLibs: ["libGLdispatch.so.0", "libGLdispatch.so"],
	},
};

const SPECIALIST_IDS = new Set<DependencyId>([
	"openvsp",
	"xfonts",
	"python-pip",
	"ai-provider:aerotui-cloud",
	...(Object.keys(CLOUD_PROVIDERS) as DependencyId[]),
	...(Object.keys(LOCAL_PROVIDERS) as DependencyId[]),
	...(Object.keys(BUILD_LIBRARIES) as DependencyId[]),
]);

export function isSpecialistDependency(id: DependencyId): boolean {
	return SPECIALIST_IDS.has(id);
}

function observation(
	id: DependencyId,
	state: DependencyState,
	reason: string,
	checks: readonly DependencyCheck[] = [],
	path?: string,
	version?: string,
): DependencyObservation {
	return createDependencyObservation({
		id,
		state,
		reason,
		checks,
		checkedAt: new Date().toISOString(),
		path,
		version,
	});
}

function check(
	name: string,
	level: DependencyCheck["level"],
	outcome: DependencyCheck["outcome"],
	detail: string,
): DependencyCheck {
	return { name, level, outcome, detail };
}

function defaultIncludeRoots(platform: NodeJS.Platform): readonly string[] {
	if (platform === "darwin") {
		return ["/opt/homebrew/include", "/usr/local/include", "/usr/include"];
	}
	if (platform === "win32") return [];
	return ["/usr/include", "/usr/local/include"];
}

function defaultLibRoots(platform: NodeJS.Platform): readonly string[] {
	if (platform !== "linux") return [];
	return [
		"/usr/lib",
		"/usr/lib64",
		"/usr/lib/x86_64-linux-gnu",
		"/usr/lib/aarch64-linux-gnu",
		"/usr/local/lib",
	];
}

function defaultFontRoots(): readonly string[] {
	return [
		"/usr/share/fonts/X11/misc",
		"/usr/share/fonts/X11/75dpi",
		"/usr/share/fonts/X11/100dpi",
		"/usr/share/fonts/misc",
		"/usr/share/fonts/75dpi",
		"/usr/share/fonts/100dpi",
	];
}

function defaultOpenVspGuiCandidates(platform: NodeJS.Platform): readonly string[] {
	const home = homedir();
	if (platform === "win32") {
		const localApp = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
		return [
			join(localApp, "OpenVSP", "vsp.exe"),
			"C:\\OpenVSP\\vsp.exe",
			join(home, ".aerotui", "openvsp", "vsp.exe"),
		];
	}
	if (platform === "darwin") {
		return [
			"/opt/homebrew/bin/vsp",
			"/usr/local/bin/vsp",
			"/Applications/OpenVSP/vsp",
			join(home, ".aerotui", "openvsp", "vsp"),
		];
	}
	return [
		"/usr/local/bin/vsp",
		"/opt/OpenVSP/vsp",
		join(home, ".local", "bin", "vsp"),
		join(home, ".aerotui", "openvsp", "vsp"),
	];
}

async function isReadableFile(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

async function isUsableExecutable(path: string, platform: NodeJS.Platform): Promise<boolean> {
	try {
		if (!(await stat(path)).isFile()) return false;
		await access(path, platform === "win32" ? constants.F_OK : constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

async function defaultFetchLocal(url: string, signal: AbortSignal): Promise<LocalProviderProbeResponse> {
	try {
		const response = await fetch(url, {
			method: "GET",
			signal: AbortSignal.any([AbortSignal.timeout(2000), signal]),
		});
		if (!response.ok) return { ok: false, status: response.status };
		try {
			const data = (await response.json()) as { data?: unknown[]; models?: unknown[] };
			if (Array.isArray(data.data)) return { ok: true, status: response.status, hasModels: data.data.length > 0 };
			if (Array.isArray(data.models)) return { ok: true, status: response.status, hasModels: data.models.length > 0 };
		} catch {
			/* minimal OpenAI-compatible servers may return non-JSON 200 */
		}
		return { ok: true, status: response.status, hasModels: true };
	} catch {
		return { ok: false, status: 0 };
	}
}

function interruption(result: RunCommandTreeResult): string | undefined {
	if (result.cancelled) return "Dependency check cancelled";
	if (result.timedOut) return "Dependency check timed out";
	if (result.outputLimitExceeded) return "Dependency check exceeded the output limit";
	if (result.spawnFailed) return "Dependency executable could not be started";
	return undefined;
}

export function createSpecialistDependencyProbe(options: SpecialistProbeOptions = {}): DependencyProbe {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const resolve = options.resolve ?? resolveCommandPathEvidenceAsync;
	const run = options.run ?? runCommandTreeArgv;
	const includeRoots = options.includeRoots ?? defaultIncludeRoots(platform);
	const libRoots = options.libRoots ?? defaultLibRoots(platform);
	const fontRoots = options.fontRoots ?? defaultFontRoots();
	const openvspCandidates = options.openvspCandidates ?? defaultOpenVspGuiCandidates(platform);
	const fetchLocal = options.fetchLocal ?? defaultFetchLocal;

	const exec = (
		path: string,
		args: string[],
		context: DependencyProbeContext,
		timeout = 5000,
	): Promise<RunCommandTreeResult> =>
		run({
			args: [path, ...args],
			signal: context.signal,
			stdin: "ignore",
			timeout,
			killGraceMs: 150,
			maxOutputBytes: 32 * 1024,
		});

	return async (id, context) => {
		if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");

		// 1. AeroTUI Cloud (explicitly unavailable)
		if (id === "ai-provider:aerotui-cloud") {
			return observation(
				id,
				"incompatible",
				"AeroTUI Cloud is not yet available; configure Anthropic, OpenAI, Google Gemini, or a local provider",
				[check("Cloud service availability", "compatibility", "failed", "Service is not yet published")],
			);
		}

		// 2. Cloud LLM providers — inspect env var presence only, NEVER echo key values.
		const cloud = CLOUD_PROVIDERS[id];
		if (cloud) {
			const matchedVar = cloud.envVars.find((name) => {
				const raw = env[name];
				return typeof raw === "string" && raw.trim().length > 0;
			});
			if (matchedVar) {
				return observation(
					id,
					"detected",
					`${matchedVar} is configured; live API calls are not made by doctor`,
					[check("API key configuration", "detection", "passed", `${matchedVar} is set in environment`)],
				);
			}
			const hint = cloud.envVars.join(" or ");
			return observation(
				id,
				"missing",
				`Set ${hint} to enable ${cloud.label}`,
				[check("API key configuration", "detection", "failed", `${hint} is not set`)],
			);
		}

		// 3. Local OpenAI-compatible LLM providers
		const local = LOCAL_PROVIDERS[id];
		if (local) {
			const checks: DependencyCheck[] = [];
			const located = await resolve(local.executable, { signal: context.signal, timeoutMs: 5000 });
			if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
			const path = located.state === "found" ? located.path : undefined;
			if (path) {
				checks.push(check(`${local.executable} lookup`, "detection", "passed", "Executable found on runtime PATH"));
			}
			if (context.mode === "detect") {
				if (path) {
					return observation(id, "detected", `${local.label} executable found; server reachability has not been verified`, checks, path);
				}
				return observation(
					id,
					located.state === "not-checked" ? "not-checked" : "missing",
					located.state === "not-checked" ? located.reason : `${local.label} (${local.executable}) not found on PATH`,
					checks,
				);
			}
			// Verify mode: bounded localhost API check
			for (const url of local.endpoints) {
				if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled", checks, path);
				const probe = await fetchLocal(url, context.signal);
				if (probe.ok && probe.hasModels !== false) {
					checks.push(check("Local server response", "operation", "passed", "Local provider API responded with available models"));
					return observation(id, "operational", `${local.label} server responded locally`, checks, path);
				}
				if (probe.ok && probe.hasModels === false) {
					checks.push(check("Local server response", "activation", "failed", "Server responded with an empty model list"));
					return observation(id, "activation-required", `${local.label} server is running, but no models are loaded`, checks, path);
				}
			}
			if (path) {
				checks.push(check("Local server response", "activation", "failed", "Local server endpoint did not respond"));
				return observation(id, "activation-required", `${local.label} is installed, but the local server is not running`, checks, path);
			}
			return observation(id, "missing", `${local.label} is neither on PATH nor responding locally`, checks);
		}

		// 4. Desktop OpenVSP GUI application (`vsp` / `vsp.exe`)
		if (id === "openvsp") {
			const checks: DependencyCheck[] = [];
			const located = await resolve("vsp", { signal: context.signal, timeoutMs: 5000 });
			if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
			let path: string | undefined = located.state === "found" ? located.path : undefined;
			if (!path) {
				for (const candidate of openvspCandidates) {
					if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
					if (await isUsableExecutable(candidate, platform)) {
						path = candidate;
						break;
					}
				}
			}
			if (!path) {
				if (located.state === "not-checked") return observation(id, "not-checked", located.reason);
				return observation(id, "missing", "OpenVSP desktop executable (vsp) was not found");
			}
			checks.push(check("OpenVSP GUI executable", "detection", "passed", "Desktop OpenVSP executable located"));
			if (context.mode === "detect") {
				return observation(id, "detected", "Desktop OpenVSP executable found; GUI launch requires a display session", checks, path);
			}
			if (!(await isUsableExecutable(path, platform))) {
				checks.push(check("Executable permissions", "activation", "failed", "OpenVSP executable is not accessible"));
				return observation(id, "broken", "Selected OpenVSP desktop executable is not runnable", checks, path);
			}
			checks.push(check("Executable permissions", "activation", "passed", "OpenVSP desktop executable is readable and runnable"));
			return observation(id, "detected", "Desktop OpenVSP executable is runnable; interactive GUI launch requires a desktop display", checks, path);
		}

		// 5. X11 fonts for XFOIL graphics
		if (id === "xfonts") {
			if (platform !== "linux") {
				const isVerify = context.mode === "verify";
				return observation(
					id,
					isVerify ? "operational" : "detected",
					"X11 bitmap fonts are only required on Linux",
					[
						check(
							"Platform display fonts",
							isVerify ? "operation" : "compatibility",
							"passed",
							"Native platform does not require X11 bitmap fonts",
						),
					],
				);
			}
			const checks: DependencyCheck[] = [];
			let matchedDir: string | undefined;
			let nonEmptyFontsDir = false;
			for (const dir of fontRoots) {
				if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
				const fontsDir = join(dir, "fonts.dir");
				try {
					const st = await stat(fontsDir);
					if (st.isFile()) {
						matchedDir = dir;
						nonEmptyFontsDir = st.size > 0;
						break;
					}
				} catch {
					/* try next standard X11 font root */
				}
			}
			if (!matchedDir) {
				// Also accept a non-empty standard X11 font directory even before mkfontdir
				for (const dir of fontRoots) {
					if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
					try {
						const entries = await readdir(dir);
						if (entries.length > 0) {
							matchedDir = dir;
							break;
						}
					} catch {
						/* missing dir */
					}
				}
			}
			if (!matchedDir) {
				return observation(
					id,
					"missing",
					"X11 bitmap fonts not found; XFOIL plotting works headless without them, or install xfonts-base",
					[check("X11 font directories", "detection", "failed", "No populated X11 bitmap font directory found")],
				);
			}
			checks.push(check("X11 font directories", "detection", "passed", "Populated X11 font directory found"));
			if (context.mode === "verify" && nonEmptyFontsDir) {
				checks.push(check("X11 fonts.dir index", "operation", "passed", "Non-empty fonts.dir index is present"));
				return observation(id, "operational", "X11 bitmap fonts index is present", checks, matchedDir);
			}
			return observation(id, "detected", "X11 font directory found", checks, matchedDir);
		}

		// 6. Python pip (`python-pip`)
		if (id === "python-pip") {
			const checks: DependencyCheck[] = [];
			if (context.mode === "detect") {
				let inconclusive: CommandPathEvidence | undefined;
				for (const name of ["pip3", "pip"]) {
					const located = await resolve(name, { signal: context.signal, timeoutMs: 5000 });
					if (located.state === "found") {
						checks.push(check(`${name} lookup`, "detection", "passed", "Executable found on runtime PATH"));
						return observation(id, "detected", "pip executable found; module operation has not been verified", checks, located.path);
					}
					if (located.state === "not-checked") inconclusive = located;
				}
				return observation(
					id,
					inconclusive ? "not-checked" : "missing",
					inconclusive?.reason ?? "pip executable not found on PATH; run with --verify to check python -m pip",
				);
			}
			const py = await resolve(pythonExecutable(platform), { signal: context.signal, timeoutMs: 5000 });
			if (py.state !== "found") return observation(id, py.state, py.reason);
			checks.push(check("Python interpreter", "detection", "passed", "Python interpreter found on PATH"));
			const res = await exec(py.path, ["-m", "pip", "--version"], context);
			const interrupted = context.signal.aborted ? "Dependency check cancelled" : interruption(res);
			if (interrupted) return observation(id, "not-checked", interrupted, checks, py.path);
			if (!res.success) {
				checks.push(check("python -m pip", "operation", "failed", "pip module is not available in the selected Python environment"));
				return observation(id, "missing", "Python pip module is not installed", checks, py.path);
			}
			const version = res.stdout.match(VERSION_RE)?.[1];
			if (!version) {
				checks.push(check("python -m pip", "operation", "failed", "pip returned an unexpected version output"));
				return observation(id, "broken", "pip did not return a recognizable version", checks, py.path);
			}
			checks.push(check("python -m pip", "operation", "passed", "pip module responded with version"));
			return observation(id, "operational", "Python pip module responded", checks, py.path, version);
		}

		// 7. C/C++ build libraries (`fltk`, `glew`, `glm`, `eigen`, `cminpack`, `libxml2`, `mesa`, `libglvnd`)
		const lib = BUILD_LIBRARIES[id];
		if (lib) {
			const checks: DependencyCheck[] = [];
			let foundPath: string | undefined;

			// Positive header check (fast, zero subprocesses)
			for (const rootDir of includeRoots) {
				if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
				for (const rel of lib.headers) {
					const full = join(rootDir, rel);
					if (await isReadableFile(full)) {
						foundPath = full;
						checks.push(check("Header presence", "detection", "passed", `Development header found (${rel})`));
						break;
					}
				}
				if (foundPath) break;
			}

			// Positive shared-library check for runtime/link-only libraries (e.g. libglvnd)
			if (!foundPath && lib.sharedLibs?.length) {
				for (const rootDir of libRoots) {
					if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled");
					for (const name of lib.sharedLibs) {
						const full = join(rootDir, name);
						if (await isReadableFile(full)) {
							foundPath = full;
							checks.push(check("Library presence", "detection", "passed", `Shared library found (${name})`));
							break;
						}
					}
					if (foundPath) break;
				}
			}

			if (context.mode === "detect" && foundPath) {
				return observation(id, "detected", "Development files found in standard system paths", checks, foundPath);
			}

			// Try pkg-config for authoritative package version (or to detect non-standard prefixes)
			const pkgConfig = await resolve("pkg-config", { signal: context.signal, timeoutMs: 5000 });
			if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled", checks, foundPath);
			if (pkgConfig.state === "not-checked" && !foundPath) {
				return observation(id, "not-checked", pkgConfig.reason, checks);
			}
			if (pkgConfig.state === "found") {
				for (const pcName of lib.pkgConfigNames) {
					if (context.signal.aborted) return observation(id, "not-checked", "Dependency check cancelled", checks, foundPath);
					const res = await exec(pkgConfig.path, ["--modversion", pcName], context);
					const interrupted = interruption(res);
					if (interrupted) return observation(id, "not-checked", interrupted, checks, foundPath);
					if (res.success) {
						const version = res.stdout.trim().match(VERSION_RE)?.[1];
						checks.push(check("pkg-config metadata", "operation", "passed", `pkg-config resolved ${pcName}`));
						return observation(
							id,
							context.mode === "verify" ? "operational" : "detected",
							`Resolved via pkg-config (${pcName})`,
							checks,
							foundPath ?? pkgConfig.path,
							version,
						);
					}
				}
			}

			if (foundPath) {
				return observation(
					id,
					"detected",
					"Development files found; pkg-config metadata not available for version verification",
					checks,
					foundPath,
				);
			}
			return observation(
				id,
				"missing",
				`Development library (${id}) was not found via standard paths or pkg-config`,
				checks,
			);
		}

		return observation(id, "not-checked", "No specialist dependency probe registered");
	};
}
