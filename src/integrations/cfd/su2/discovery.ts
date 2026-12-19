import { realpath, stat } from "node:fs/promises";
import { setupFileMetadata } from "../../deps/setup-files";
import { resolveSu2Tools, type Su2ToolSelection } from "./selection";
import {
	runCommandTreeArgv,
	type RunCommandTreeArgvOptions,
	type RunCommandTreeResult,
} from "../../process-runner";
import type { CfdCapabilityReport } from "../backend";
import {
	loadBundledSupportManifest,
	resolveBundledCfdManifestSupport,
	type CfdManifestQuery,
	type ResolvedCfdManifestSupport,
} from "../qualification/manifest";

const VERSION_PROBE_TIMEOUT_MS = 10_000;
const VERSION_PROBE_OUTPUT_LIMIT = 64 * 1024;
const VERSION_PATTERN = /(?:^|\s)SU2(?:_CFD)?(?:\s+version)?\s+v?(\d+\.\d+\.\d+)(?=$|\s|["'])/im;
const BUNDLED_MANIFEST_REVISION = loadBundledSupportManifest().revision;

type Su2ArgvRunner = (options: RunCommandTreeArgvOptions) => Promise<RunCommandTreeResult>;
type Su2SupportResolver = (query: CfdManifestQuery) => Promise<ResolvedCfdManifestSupport>;

export interface Su2DiscoveryHooks {
	readonly findExecutable?: (name: string) => string | null;
	readonly canonicalizePath?: (path: string) => string;
	readonly run?: Su2ArgvRunner;
	readonly resolveSupport?: Su2SupportResolver;
	readonly platform?: NodeJS.Platform;
	readonly architecture?: string;
	readonly selectTools?: (signal?: AbortSignal) => Promise<Su2ToolSelection>;
}

const reportCache = new Map<string, CfdCapabilityReport>();

async function canonicalPath(path: string): Promise<string> {
	try {
		return await realpath(path);
	} catch {
		return path;
	}
}

async function fileMetadataFingerprint(path: string | undefined): Promise<string> {
	if (!path) return "absent";
	try {
		const [resolved, info] = await Promise.all([canonicalPath(path), stat(path, { bigint: true })]);
		return `${resolved}\0${setupFileMetadata(info)}`;
	} catch {
		return "missing";
	}
}

function unsupportedReport(
	reason: string,
	platform: NodeJS.Platform,
	architecture: string,
	executable?: string,
	detected = false,
): CfdCapabilityReport {
	const paths: Record<string, string> = {};
	if (executable) paths.SU2_CFD = executable;
	const executablePaths: Readonly<Record<string, string>> = Object.freeze(paths);
	return Object.freeze({
		backend: "su2",
		detected,
		available: false,
		distributionFamily: "su2",
		version: null,
		executablePaths,
		solverFamilies: Object.freeze([]),
		turbulenceModels: Object.freeze([]),
		transitionModels: Object.freeze([]),
		meshUtilities: Object.freeze([]),
		fieldConverters: Object.freeze([]),
		platform,
		architecture,
		support: "unsupported",
		testedVersionRange: null,
		supportManifestRevision: BUNDLED_MANIFEST_REVISION,
		unsupportedReasons: Object.freeze([reason]),
	});
}

function probeFailureReason(result: RunCommandTreeResult): string {
	if (result.cancelled) return "SU2 discovery was cancelled";
	if (result.timedOut) return "SU2_CFD version probe timed out";
	if (result.outputLimitExceeded) return "SU2_CFD version output exceeded its safe limit";
	if (result.spawnFailed) return "SU2_CFD version probe could not be launched";
	return "SU2_CFD version probe failed";
}

function parseVersion(result: RunCommandTreeResult): string | null {
	const match = `${result.stdout}\n${result.stderr}`.match(VERSION_PATTERN);
	return match?.[1] ?? null;
}

export async function probeSu2Capabilities(
	hooks: Su2DiscoveryHooks = {},
	signal?: AbortSignal,
): Promise<CfdCapabilityReport> {
	const platform = hooks.platform ?? process.platform;
	const architecture = hooks.architecture ?? process.arch;
	if (signal?.aborted) {
		return unsupportedReport("SU2 discovery was cancelled", platform, architecture);
	}

	const select = hooks.selectTools ?? (signal => resolveSu2Tools({ signal }));
	const selected = hooks.findExecutable ? undefined : await select(signal);
	const located = hooks.findExecutable ? hooks.findExecutable("SU2_CFD") : selected?.solver.path;
	if (!located) {
		return unsupportedReport(selected?.solver.reason ?? "SU2_CFD executable was not found", platform, architecture);
	}
	const executable = selected ? located : await (hooks.canonicalizePath ?? canonicalPath)(located);
	const [beforeExecutableFingerprint, beforeGmshFingerprint] = await Promise.all([
		fileMetadataFingerprint(executable),
		fileMetadataFingerprint(selected?.gmsh.path),
	]);
	const result = await (hooks.run ?? runCommandTreeArgv)({
		// Official SU2 8.5.0 prints its version in help; --version is rejected.
		args: [executable, "--help"],
		stdin: "ignore",
		stdio: "pipe",
		timeout: VERSION_PROBE_TIMEOUT_MS,
		maxOutputBytes: VERSION_PROBE_OUTPUT_LIMIT,
		signal,
	});
	if (!result.success) {
		return unsupportedReport(probeFailureReason(result), platform, architecture, executable, true);
	}
	if (signal?.aborted) {
		return unsupportedReport("SU2 discovery was cancelled", platform, architecture, executable, true);
	}
	const version = parseVersion(result);
	if (!version) {
		return unsupportedReport(
			"SU2_CFD returned a malformed version",
			platform,
			architecture,
			executable,
			true,
		);
	}

	let support: ResolvedCfdManifestSupport;
	try {
		support = await (hooks.resolveSupport ?? resolveBundledCfdManifestSupport)({
			backend: "su2",
			distributionFamily: "su2",
			backendVersion: version,
			platform,
			architecture,
			preset: "low-speed-steady",
		});
	} catch {
		support = {
			support: "unsupported",
			testedVersionRange: null,
			manifestRevision: "invalid",
			reasons: ["Support manifest resolution failed"],
		};
	}
	if (signal?.aborted) {
		return unsupportedReport("SU2 discovery was cancelled", platform, architecture, executable, true);
	}
	// Manifest resolution is cheap; never reuse qualification from another
	// platform, architecture, resolver, revision, or replaced binary at the same path.
	if (selected) {
		const current = await select(signal);
		if (current.revision !== selected.revision || current.solver.path !== selected.solver.path || current.gmsh.path !== selected.gmsh.path || signal?.aborted) {
			return unsupportedReport("SU2 setup changed during discovery; check again", platform, architecture, executable, true);
		}
	}
	const [afterExecutableFingerprint, afterGmshFingerprint] = await Promise.all([
		fileMetadataFingerprint(executable),
		fileMetadataFingerprint(selected?.gmsh.path),
	]);
	if (
		beforeExecutableFingerprint !== afterExecutableFingerprint
		|| beforeGmshFingerprint !== afterGmshFingerprint
	) {
		return unsupportedReport("SU2 executable changed during discovery; check again", platform, architecture, executable, true);
	}
	const cacheKey = JSON.stringify([
		executable,
		beforeExecutableFingerprint,
		version,
		platform,
		architecture,
		support,
		selected?.revision,
		selected?.gmsh.path,
		beforeGmshFingerprint,
	]);
	const cached = reportCache.get(cacheKey);
	if (cached) return cached;
	const report: CfdCapabilityReport = Object.freeze({
		backend: "su2",
		detected: true,
		available: true,
		distributionFamily: "su2",
		version,
		executablePaths: Object.freeze({ SU2_CFD: executable, ...(selected?.gmsh.path ? { gmsh: selected.gmsh.path } : {}) }),
		...(selected ? { setupRevision: selected.revision } : {}),
		solverFamilies: Object.freeze([]),
		turbulenceModels: Object.freeze([]),
		transitionModels: Object.freeze([]),
		meshUtilities: Object.freeze([]),
		fieldConverters: Object.freeze([]),
		platform,
		architecture,
		support: support.support,
		testedVersionRange: support.testedVersionRange,
		supportManifestRevision: support.manifestRevision,
		unsupportedReasons: Object.freeze([...support.reasons]),
	});
	if (reportCache.size >= 64) reportCache.delete(reportCache.keys().next().value!);
	reportCache.set(cacheKey, report);
	return report;
}

export function clearSu2DiscoveryCacheForTests(): void {
	reportCache.clear();
}
