/** Cached installation facts only: never an execution or qualification verdict. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { getDataDir } from "../../../core/paths";
import type { OpenFOAMEnvironmentFacts } from "./probe";
import { openFOAMSelectionRevision } from "./selection";
import { SharedInspection } from "../../shared-inspection";

const MAX_BYTES = 64 * 1024;
const TTL_MS = 5 * 60 * 1000;
interface RecordEntry {
	format: 2;
	checkedAt: number;
	context: string;
	epoch: string;
	fingerprint: string;
	facts: OpenFOAMEnvironmentFacts;
}
export interface DetectionCacheOptions {
	find: (signal?: AbortSignal) => Promise<string | null>;
	inspect: (activation: string, signal?: AbortSignal) => Promise<OpenFOAMEnvironmentFacts | null>;
	cacheDir?: () => string;
	now?: () => number;
}
const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function environmentKey(): string {
	// Store a digest, never the environment values themselves.
	const relevant = Object.entries(process.env).filter(([key]) =>
		/^(WM_|FOAM_|BASH_FUNC_)/.test(key) || ["PATH", "HOME", "USERPROFILE", "AEROTUI_HOME", "OPENFOAM_BASHRC", "BASH_ENV", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"].includes(key),
	).sort(([left], [right]) => left.localeCompare(right));
	return digest([process.platform, process.arch, process.cwd(), relevant]);
}
async function detectionContextKey(): Promise<string> { return digest([environmentKey(), await openFOAMSelectionRevision()]); }
async function metadata(path: string): Promise<unknown> {
	try {
		const info = await stat(path, { bigint: true });
		return [path, info.dev.toString(), info.ino.toString(), info.mode.toString(), info.size.toString(), info.mtimeNs.toString(), info.ctimeNs.toString()];
	} catch { return [path, "missing"]; }
}
async function directoryEntries(path: string): Promise<string[]> {
	try { return (await readdir(path)).sort().slice(0, 1024).map((name) => join(path, name)); }
	catch { return []; }
}
/** Revalidate actual files and search directories before accepting a cached hit. */
export async function openFOAMDetectionFingerprint(facts: OpenFOAMEnvironmentFacts): Promise<string> {
	// foamEtcFile searches user, versioned user, site and shipped settings.
	// Include each version's immediate settings, without walking case templates.
	const user = join(process.env.HOME || homedir(), `.${facts.project || "OpenFOAM"}`);
	const site = facts.siteDir || process.env.WM_PROJECT_SITE || join(dirname(facts.projectDir), "site");
	const [userVersions, siteVersions] = await Promise.all([directoryEntries(user), directoryEntries(site)]);
	const roots = [...new Set([user, ...userVersions, join(site, "etc"), ...siteVersions.map((path) => join(path, "etc")), join(facts.projectDir, "etc")])];
	const directories = [...roots, ...roots.map((path) => join(path, "config.sh"))];
	const entries = (await Promise.all(directories.map(directoryEntries))).flat();
	const binaries = Object.values(facts.executablePaths);
	const paths = [...new Set([
		facts.activationScript, dirname(facts.activationScript), facts.projectDir,
		site, join(facts.projectDir, "bin", "foamEtcFile"), process.env.BASH_ENV || join(facts.projectDir, "etc", "bashrc"),
		...directories, ...entries, ...binaries, ...binaries.map(dirname),
		...(process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":").filter(Boolean).map((path) => resolve(path)),
	])].sort();
	return digest(await Promise.all(paths.map(metadata)));
}
async function readBounded(path: string): Promise<string | null> {
	let handle: Awaited<ReturnType<typeof open>> | undefined;
	try {
		handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
		const info = await handle.stat();
		if (!info.isFile() || info.size > MAX_BYTES) return null;
		const buffer = Buffer.alloc(MAX_BYTES + 1);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		return bytesRead <= MAX_BYTES ? buffer.subarray(0, bytesRead).toString("utf8") : null;
	} catch { return null; }
	finally { await handle?.close().catch(() => {}); }
}
async function writeAtomic(path: string, value: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		const file = await open(temporary, "wx", 0o600);
		try { await file.writeFile(value); } finally { await file.close(); }
		await rename(temporary, path);
	} finally { await rm(temporary, { force: true }).catch(() => {}); }
}
function parseRecord(raw: string | null): RecordEntry | null {
	if (!raw) return null;
	try {
		const record = JSON.parse(raw) as RecordEntry;
		const facts = record.facts;
		if (record.format !== 2 || !Number.isFinite(record.checkedAt) || typeof record.context !== "string" || typeof record.epoch !== "string" || typeof record.fingerprint !== "string" || !facts) return null;
		if (facts.siteDir !== undefined && (typeof facts.siteDir !== "string" || !isAbsolute(facts.siteDir) || facts.siteDir.length > 4096 || /[\r\n\0]/.test(facts.siteDir))) return null;
		for (const field of [facts.activationScript, facts.projectDir, facts.project, facts.version, facts.tutorialsDir]) if (typeof field !== "string" || field.length > 4096 || field.includes("\r") || field.includes("\n") || field.includes("\0")) return null;
		if (!isAbsolute(facts.activationScript) || !isAbsolute(facts.projectDir) || !facts.version || !facts.executablePaths || typeof facts.executablePaths !== "object" || Array.isArray(facts.executablePaths)) return null;
		if (!facts.executablePaths.foamRun && !facts.executablePaths.simpleFoam) return null;
		const executables = Object.values(facts.executablePaths);
		if (executables.length > 32 || executables.some((path) => typeof path !== "string" || path.length > 4096 || !isAbsolute(path) || path.includes("\r") || path.includes("\n") || path.includes("\0"))) return null;
		return record;
	} catch { return null; }
}
function freezeFacts(facts: OpenFOAMEnvironmentFacts): OpenFOAMEnvironmentFacts {
	return Object.freeze({ ...facts, executablePaths: Object.freeze({ ...facts.executablePaths }) });
}

export class OpenFOAMDetectionCache {
	private generation = 0;
	private memory: RecordEntry | null = null;
	private pending = new Map<string, SharedInspection<OpenFOAMEnvironmentFacts>>();
	private invalidating: Promise<void> = Promise.resolve();
	constructor(private readonly options: DetectionCacheOptions) {}
	private directory(): string { return this.options.cacheDir?.() ?? join(getDataDir(), "cache", "openfoam-detection"); }
	get revision(): number { return this.generation; }
	/** Shared setup identity for explicit capability reports as well as discovery. */
	async setupKey(): Promise<string> {
		await this.invalidating;
		const directory = this.directory();
		const epoch = await readBounded(join(directory, "epoch"));
		return digest([directory, this.generation, await detectionContextKey(), epoch ?? "initial"]);
	}
	/** The token rejects old writes from this or another AeroTUI process. */
	invalidate(): Promise<void> {
		this.generation++;
		this.memory = null;
		for (const inspection of this.pending.values()) inspection.cancel();
		this.pending.clear();
		const directory = this.directory();
		this.invalidating = this.invalidating.then(async () => {
			await writeAtomic(join(directory, "epoch"), randomUUID()).catch(() => {});
			await rm(join(directory, "status.json"), { force: true }).catch(() => {});
		});
		return this.invalidating;
	}
	async detect(signal?: AbortSignal): Promise<OpenFOAMEnvironmentFacts | null> {
		if (signal?.aborted) return null;
		await this.invalidating;
		if (signal?.aborted) return null;
		const directory = this.directory();
		await mkdir(directory, { recursive: true, mode: 0o700 }).catch(() => {});
		const generation = this.generation;
		const context = await detectionContextKey();
		const epoch = (await readBounded(join(directory, "epoch"))) ?? "initial";
		if (signal?.aborted) return null;
		const activation = await this.options.find(signal);
		if (!activation || signal?.aborted) return null;
		const key = digest([directory, generation, context, epoch, activation]);
		const existing = this.pending.get(key);
		if (existing?.active) return existing.read(signal);
		const pending = new SharedInspection<OpenFOAMEnvironmentFacts>(
			sharedSignal => this.collect(directory, generation, context, epoch, activation, sharedSignal),
			() => {
			if (this.pending.get(key) === pending) this.pending.delete(key);
		});
		this.pending.set(key, pending);
		return pending.read(signal);
	}
	private async isCurrent(directory: string, generation: number, context: string, epoch: string, activation: string, signal: AbortSignal): Promise<boolean> {
		if (signal.aborted) return false;
		const [currentEpoch, currentActivation] = await Promise.all([readBounded(join(directory, "epoch")), this.options.find(signal)]);
		return !signal.aborted && generation === this.generation && context === await detectionContextKey() && directory === this.directory() && epoch === (currentEpoch ?? "initial") && activation === currentActivation;
	}
	private async collect(directory: string, generation: number, context: string, epoch: string, activation: string, signal: AbortSignal): Promise<OpenFOAMEnvironmentFacts | null> {
		const now = this.options.now?.() ?? Date.now();
		const record = this.memory ?? parseRecord(await readBounded(join(directory, "status.json")));
		if (record && record.context === context && record.epoch === epoch && record.facts.activationScript === activation && now >= record.checkedAt && now - record.checkedAt < TTL_MS) {
			if (record.fingerprint === await openFOAMDetectionFingerprint(record.facts) && await this.isCurrent(directory, generation, context, epoch, activation, signal)) {
				this.memory = record;
				return freezeFacts(record.facts);
			}
		}
		if (!await this.isCurrent(directory, generation, context, epoch, activation, signal)) return null;
		const before = digest(await metadata(activation));
		if (signal.aborted) return null;
		const facts = await this.options.inspect(activation, signal);
		if (signal.aborted || before !== digest(await metadata(activation)) || activation !== await this.options.find(signal)) return null;
		if (!facts || signal.aborted || generation !== this.generation || context !== await detectionContextKey()) return null;
		const fingerprint = await openFOAMDetectionFingerprint(facts);
		// The first activation discovers effective user/site settings. Inspect
		// again across their fingerprint so facts read before an edit cannot be
		// persisted with the edited files' fingerprint. Never retry indefinitely.
		if (signal.aborted) return null;
		const verified = await this.options.inspect(activation, signal);
		if (!verified || signal.aborted || digest(verified) !== digest(facts) || fingerprint !== await openFOAMDetectionFingerprint(verified)) return null;
		if (generation !== this.generation || epoch !== ((await readBounded(join(directory, "epoch"))) ?? "initial")) return null;
		const next: RecordEntry = { format: 2, checkedAt: this.options.now?.() ?? Date.now(), context, epoch, fingerprint, facts: freezeFacts(facts) };
		const encoded = JSON.stringify(next);
		if (Buffer.byteLength(encoded) > MAX_BYTES || !parseRecord(encoded)) return null;
		const binariesPresent = await Promise.all(Object.values(facts.executablePaths).map(async (path) => {
			try { return (await stat(path)).isFile(); } catch { return false; }
		}));
		if (binariesPresent.some((present) => !present) || !await this.isCurrent(directory, generation, context, epoch, activation, signal)) return null;
		// Cache failures must never prevent the application from using fresh evidence.
		await writeAtomic(join(directory, "status.json"), encoded).catch(() => {});
		if (!await this.isCurrent(directory, generation, context, epoch, activation, signal)) return null;
		this.memory = next;
		return next.facts;
	}
}

const cache = new OpenFOAMDetectionCache({
	find: async (signal) => (await import("./probe")).findOpenFOAMActivationScriptAsync(signal),
	inspect: async (activation, signal) => (await import("./probe")).inspectOpenFOAMEnvironment(activation, signal),
});
export const detectCachedOpenFOAMInstallation = (signal?: AbortSignal): Promise<OpenFOAMEnvironmentFacts | null> => cache.detect(signal);
export const invalidateOpenFOAMDetection = (): Promise<void> => cache.invalidate();
export const openFOAMSetupKey = (): Promise<string> => cache.setupKey();
