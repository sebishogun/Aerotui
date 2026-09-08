import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fchmodSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { getDataDir } from "../../core/paths";
import { CfdError } from "./errors";
import type { CfdBackendId } from "./types";

export const CASE_MARKER_FILE = ".aerotui-run.json";
export const RETAINED_CASE_COUNT = 8;
export const RETAINED_CASE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

const MAX_MARKER_BYTES = 4 * 1_024;
const CASE_CREATION_ATTEMPTS = 3;

interface CaseMarker {
	readonly backend?: CfdBackendId;
	readonly pid: number;
	readonly token: string;
	readonly createdAt: number;
}

export interface CfdCaseStoreOptions {
	readonly backend: CfdBackendId;
	readonly casePrefix: string;
	/** Defaults to the explicit-preset root at <dataDir>/cfd/runs/<backend>. */
	readonly root?: string;
	readonly retainedCaseCount?: number;
	readonly retainedCaseMaxAgeMs?: number;
	readonly now?: () => number;
	readonly ownerPid?: number;
	readonly isPidAlive?: (pid: number) => boolean;
}

export interface CfdCaseStore {
	readonly backend: CfdBackendId;
	readonly casePrefix: string;
	readonly root: string;
	createCase(): string;
	completeCase(caseDir: string): boolean;
	pruneCases(): number;
	assertCallerOwnedCaseDir(caseDir: string): string;
}

type MarkerState = "absent" | "active" | "stale" | "malformed";

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
	try {
		return lstatSync(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

function isAtOrWithin(root: string, candidate: string): boolean {
	const pathFromRoot = relative(root, candidate);
	return (
		pathFromRoot === "" ||
		(pathFromRoot !== ".." && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot))
	);
}

function validatePrefix(prefix: string, backend: CfdBackendId): void {
	if (
		prefix.length === 0 ||
		prefix.length > 64 ||
		prefix === "." ||
		prefix === ".." ||
		prefix.includes("\0") ||
		prefix.includes("/") ||
		prefix.includes("\\") ||
		basename(prefix) !== prefix
	) {
		throw new CfdError("unsupported-request", `Invalid case prefix '${prefix}'`, {
			backend,
			retryable: false,
		});
	}
}

function validateRetentionOptions(
	backend: CfdBackendId,
	retainedCaseCount: number,
	retainedCaseMaxAgeMs: number,
	ownerPid: number,
): void {
	if (!Number.isInteger(retainedCaseCount) || retainedCaseCount < 0) {
		throw new CfdError("unsupported-request", "retainedCaseCount must be a non-negative integer", {
			backend,
			retryable: false,
		});
	}
	if (!Number.isFinite(retainedCaseMaxAgeMs) || retainedCaseMaxAgeMs < 0) {
		throw new CfdError("unsupported-request", "retainedCaseMaxAgeMs must be finite and non-negative", {
			backend,
			retryable: false,
		});
	}
	if (!Number.isInteger(ownerPid) || ownerPid <= 0) {
		throw new CfdError("unsupported-request", "ownerPid must be a positive integer", {
			backend,
			retryable: false,
		});
	}
}

function defaultPidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function makeDirectoryOwnerPrivate(path: string): void {
	if (process.platform === "win32") return;
	const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
	try {
		fchmodSync(fd, 0o700);
	} finally {
		closeSync(fd);
	}
}

export function getCfdCaseRoot(backend: CfdBackendId): string {
	return resolve(getDataDir(), "cfd", "runs", backend);
}

export function createCfdCaseStore(options: CfdCaseStoreOptions): CfdCaseStore {
	const { backend, casePrefix } = options;
	validatePrefix(casePrefix, backend);
	const root = resolve(options.root ?? getCfdCaseRoot(backend));
	const retainedCaseCount = options.retainedCaseCount ?? RETAINED_CASE_COUNT;
	const retainedCaseMaxAgeMs = options.retainedCaseMaxAgeMs ?? RETAINED_CASE_MAX_AGE_MS;
	const ownerPid = options.ownerPid ?? process.pid;
	const now = options.now ?? Date.now;
	const isPidAlive = options.isPidAlive ?? defaultPidAlive;
	validateRetentionOptions(backend, retainedCaseCount, retainedCaseMaxAgeMs, ownerPid);

	const pathError = (message: string, cause?: unknown): CfdError =>
		new CfdError("unsupported-request", message, { backend, cause, retryable: false });

	const existingCanonicalRoot = (): string | null => {
		try {
			const rootStat = lstatOrNull(root);
			if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return null;
			return realpathSync(root);
		} catch {
			return null;
		}
	};

	const ensureRoot = (): string => {
		let rootStat = lstatOrNull(root);
		if (rootStat?.isSymbolicLink()) {
			throw pathError(`Refusing CFD case root '${root}' because it is a symbolic link`);
		}
		if (rootStat && !rootStat.isDirectory()) {
			throw pathError(`Refusing CFD case root '${root}' because it is not a directory`);
		}
		if (!rootStat) {
			mkdirSync(root, { recursive: true, mode: 0o700 });
			rootStat = lstatSync(root);
		}
		if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
			throw pathError(`Refusing unsafe CFD case root '${root}'`);
		}
		makeDirectoryOwnerPrivate(root);
		return realpathSync(root);
	};

	const ownedCasePath = (caseDir: string, canonicalRoot: string): string | null => {
		const absoluteCaseDir = resolve(caseDir);
		if (dirname(absoluteCaseDir) !== canonicalRoot || !basename(absoluteCaseDir).startsWith(casePrefix)) {
			return null;
		}
		try {
			const caseStat = lstatSync(absoluteCaseDir);
			if (caseStat.isSymbolicLink() || !caseStat.isDirectory()) return null;
			const canonicalCaseDir = realpathSync(absoluteCaseDir);
			return dirname(canonicalCaseDir) === canonicalRoot ? canonicalCaseDir : null;
		} catch {
			return null;
		}
	};

	const markerState = (caseDir: string): MarkerState => {
		const markerPath = join(caseDir, CASE_MARKER_FILE);
		let markerStat: ReturnType<typeof lstatSync> | null;
		try {
			markerStat = lstatOrNull(markerPath);
		} catch {
			return "malformed";
		}
		if (!markerStat) return "absent";
		if (markerStat.isSymbolicLink() || !markerStat.isFile() || markerStat.size > MAX_MARKER_BYTES) {
			return "malformed";
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(markerPath, "utf8"));
		} catch (error) {
			return (error as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "malformed";
		}
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			("backend" in parsed && (parsed as CaseMarker).backend !== backend) ||
			!Number.isInteger((parsed as CaseMarker).pid) ||
			(parsed as CaseMarker).pid <= 0 ||
			typeof (parsed as CaseMarker).token !== "string" ||
			(parsed as CaseMarker).token.length === 0 ||
			!Number.isFinite((parsed as CaseMarker).createdAt)
		) {
			return "malformed";
		}
		try {
			return isPidAlive((parsed as CaseMarker).pid) ? "active" : "stale";
		} catch {
			return "stale";
		}
	};

	const writeMarker = (caseDir: string): void => {
		const marker: CaseMarker = {
			backend,
			pid: ownerPid,
			token: randomUUID(),
			createdAt: now(),
		};
		const markerPath = join(caseDir, CASE_MARKER_FILE);
		const temporaryPath = `${markerPath}.${marker.token}.tmp`;
		try {
			writeFileSync(temporaryPath, JSON.stringify(marker), {
				encoding: "utf8",
				flag: "wx",
				mode: 0o600,
			});
			renameSync(temporaryPath, markerPath);
		} catch (error) {
			try {
				rmSync(temporaryPath, { force: true });
			} catch {
				// Preserve the marker publication error.
			}
			throw error;
		}
	};

	const createCase = (): string => {
		for (let attempt = 0; attempt < CASE_CREATION_ATTEMPTS; attempt++) {
			const canonicalRoot = ensureRoot();
			const caseDir = mkdtempSync(join(canonicalRoot, casePrefix));
			try {
				makeDirectoryOwnerPrivate(caseDir);
				writeMarker(caseDir);
				return caseDir;
			} catch (error) {
				try {
					rmSync(caseDir, { recursive: true, force: true });
				} catch {
					// Preserve the creation error.
				}
				if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
				throw error;
			}
		}
		throw new CfdError("launch-failure", "Could not create an owned CFD case directory", {
			backend,
		});
	};

	const completeCase = (caseDir: string): boolean => {
		const canonicalRoot = existingCanonicalRoot();
		if (!canonicalRoot) return false;
		const owned = ownedCasePath(caseDir, canonicalRoot);
		if (!owned) return false;
		const markerPath = join(owned, CASE_MARKER_FILE);
		try {
			const markerStat = lstatOrNull(markerPath);
			if (!markerStat || markerStat.isSymbolicLink() || !markerStat.isFile()) return false;
			rmSync(markerPath);
			return true;
		} catch {
			return false;
		}
	};

	const pruneCases = (): number => {
		const canonicalRoot = existingCanonicalRoot();
		if (!canonicalRoot) return 0;
		let names: string[];
		try {
			names = readdirSync(canonicalRoot);
		} catch {
			return 0;
		}

		const unconditional: string[] = [];
		const candidates: { readonly dir: string; readonly mtimeMs: number }[] = [];
		for (const name of names) {
			if (!name.startsWith(casePrefix)) continue;
			const candidate = ownedCasePath(join(canonicalRoot, name), canonicalRoot);
			if (!candidate) continue;
			let mtimeMs: number;
			try {
				mtimeMs = lstatSync(candidate).mtimeMs;
			} catch {
				continue;
			}
			const state = markerState(candidate);
			if (state === "active") continue;
			if (state === "stale" || state === "malformed") unconditional.push(candidate);
			else candidates.push({ dir: candidate, mtimeMs });
		}

		const currentTime = now();
		const agedOut = candidates.filter(
			(candidate) => currentTime - candidate.mtimeMs > retainedCaseMaxAgeMs,
		);
		const countExcess = candidates
			.filter((candidate) => currentTime - candidate.mtimeMs <= retainedCaseMaxAgeMs)
			.sort((left, right) => right.mtimeMs - left.mtimeMs || right.dir.localeCompare(left.dir))
			.slice(retainedCaseCount);
		const prunable = [...unconditional, ...agedOut.map((candidate) => candidate.dir), ...countExcess.map((candidate) => candidate.dir)];

		let removed = 0;
		for (const candidate of prunable) {
			try {
				const owned = ownedCasePath(candidate, canonicalRoot);
				if (!owned || markerState(owned) === "active") continue;
				rmSync(owned, { recursive: true, force: true });
				removed++;
			} catch {
				// Another pruner or an external cleanup won the race.
			}
		}
		return removed;
	};

	const assertCallerOwnedCaseDir = (caseDir: string): string => {
		const absoluteCaseDir = resolve(caseDir);
		if (isAtOrWithin(root, absoluteCaseDir)) {
			throw pathError(`Caller-owned CFD case directories must be outside the managed root '${root}'`);
		}

		const caseStat = lstatOrNull(absoluteCaseDir);
		if (!caseStat) return absoluteCaseDir;
		if (caseStat.isSymbolicLink()) {
			throw pathError(`Refusing caller-owned CFD case directory '${absoluteCaseDir}' because it is a symbolic link`);
		}
		if (!caseStat.isDirectory()) {
			throw pathError(`Refusing caller-owned CFD case path '${absoluteCaseDir}' because it is not a directory`);
		}

		const canonicalCaseDir = realpathSync(absoluteCaseDir);
		const canonicalRoot = existingCanonicalRoot();
		if (canonicalRoot && isAtOrWithin(canonicalRoot, canonicalCaseDir)) {
			throw pathError(`Caller-owned CFD case directories must be outside the managed root '${root}'`);
		}
		return canonicalCaseDir;
	};

	return Object.freeze({
		backend,
		casePrefix,
		root,
		createCase,
		completeCase,
		pruneCases,
		assertCallerOwnedCaseDir,
	});
}
