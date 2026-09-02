import { lstatSync, opendirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CfdError } from "../errors";
import type { CfdArtifactDescriptor } from "../types";
import { SU2_LOW_SPEED_STEADY_PRESET } from "./presets";

export const DEFAULT_SU2_ARTIFACT_FILE_LIMIT = 256;
const MAXIMUM_SU2_ARTIFACT_FILE_LIMIT = 4_096;

export interface Su2ArtifactDiscoveryOptions {
	readonly ownedRoot: string;
	readonly caseDir: string;
	/** Maximum direct directory entries scanned, including unrelated input files. */
	readonly maximumFiles?: number;
}

const OUTPUT_NAMES = SU2_LOW_SPEED_STEADY_PRESET.files;

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const HISTORY_FILENAME = `${OUTPUT_NAMES.history}.csv`;
const HISTORY_VARIANT = new RegExp(`^${escapeRegExp(OUTPUT_NAMES.history)}_\\d+\\.csv$`);
const SURFACE_FILE = new RegExp(`^${escapeRegExp(OUTPUT_NAMES.surface)}(?:_\\d+)?\\.csv$`);
const RESTART_FILE = new RegExp(`^${escapeRegExp(OUTPUT_NAMES.restart)}(?:_\\d+)?\\.(?:csv|dat)$`);
const VOLUME_FILE = new RegExp(`^${escapeRegExp(OUTPUT_NAMES.volume)}(?:_\\d+)?\\.vtu$`);

function malformedArtifacts(message: string, cause?: unknown): CfdError {
	return new CfdError("malformed-output", message, {
		backend: "su2",
		cause,
		retryable: false,
	});
}

function canonicalOwnedCase(ownedRoot: string, caseDir: string): string {
	const absoluteRoot = resolve(ownedRoot);
	const absoluteCase = resolve(caseDir);
	let rootStat: ReturnType<typeof lstatSync>;
	let caseStat: ReturnType<typeof lstatSync>;
	try {
		rootStat = lstatSync(absoluteRoot);
		caseStat = lstatSync(absoluteCase);
	} catch (error) {
		throw malformedArtifacts("SU2 artifact root or case directory does not exist", error);
	}
	if (rootStat.isSymbolicLink()) {
		throw malformedArtifacts(`Refusing SU2 artifact root '${absoluteRoot}' because it is a symbolic link`);
	}
	if (!rootStat.isDirectory()) {
		throw malformedArtifacts(`SU2 artifact root '${absoluteRoot}' is not a directory`);
	}
	if (caseStat.isSymbolicLink()) {
		throw malformedArtifacts(`Refusing SU2 case '${absoluteCase}' because it is a symbolic link`);
	}
	if (!caseStat.isDirectory()) {
		throw malformedArtifacts(`SU2 case '${absoluteCase}' is not a directory`);
	}

	let canonicalRoot: string;
	let canonicalCase: string;
	try {
		canonicalRoot = realpathSync(absoluteRoot);
		canonicalCase = realpathSync(absoluteCase);
	} catch (error) {
		throw malformedArtifacts("Could not canonicalize the SU2 artifact paths", error);
	}
	if (dirname(canonicalCase) !== canonicalRoot) {
		throw malformedArtifacts(`SU2 case '${absoluteCase}' is outside its owned root '${absoluteRoot}'`);
	}
	return canonicalCase;
}

function compareArtifactPaths(left: CfdArtifactDescriptor, right: CfdArtifactDescriptor): number {
	return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
}

export function discoverSu2Artifacts(
	options: Su2ArtifactDiscoveryOptions,
): readonly CfdArtifactDescriptor[] {
	const maximumFiles = options.maximumFiles ?? DEFAULT_SU2_ARTIFACT_FILE_LIMIT;
	if (
		!Number.isInteger(maximumFiles) ||
		maximumFiles <= 0 ||
		maximumFiles > MAXIMUM_SU2_ARTIFACT_FILE_LIMIT
	) {
		throw new CfdError(
			"unsupported-request",
			`maximumFiles must be an integer from 1 to ${MAXIMUM_SU2_ARTIFACT_FILE_LIMIT}`,
			{ backend: "su2", retryable: false },
		);
	}

	const canonicalCase = canonicalOwnedCase(options.ownedRoot, options.caseDir);
	const surfaces: CfdArtifactDescriptor[] = [];
	const restarts: CfdArtifactDescriptor[] = [];
	const volumes: CfdArtifactDescriptor[] = [];
	let history: CfdArtifactDescriptor | undefined;
	let historyVariants = 0;
	let entriesScanned = 0;
	let directory: ReturnType<typeof opendirSync>;
	try {
		directory = opendirSync(canonicalCase);
	} catch (error) {
		throw malformedArtifacts(`Could not open SU2 case '${canonicalCase}' for artifact discovery`, error);
	}

	try {
		for (let entry = directory.readSync(); entry !== null; entry = directory.readSync()) {
			entriesScanned++;
			if (entriesScanned > maximumFiles) {
				throw malformedArtifacts(`SU2 case contains more than ${maximumFiles} files`);
			}

			const { name } = entry;
			const isHistory = name === HISTORY_FILENAME;
			const isHistoryVariant = HISTORY_VARIANT.test(name);
			let kind: CfdArtifactDescriptor["kind"];
			let format: string;
			let destination: CfdArtifactDescriptor[] | undefined;
			if (isHistory) {
				kind = "log";
				format = "su2-history-csv";
			} else if (isHistoryVariant) {
				historyVariants++;
				continue;
			} else if (SURFACE_FILE.test(name)) {
				kind = "surface";
				format = "csv";
				destination = surfaces;
			} else if (RESTART_FILE.test(name)) {
				kind = "restart";
				format = name.endsWith(".csv") ? "su2-restart-ascii" : "su2-restart-binary";
				destination = restarts;
			} else if (VOLUME_FILE.test(name)) {
				kind = "volume";
				format = "vtu";
				destination = volumes;
			} else {
				continue;
			}

			const path = join(canonicalCase, name);
			let artifactStat: ReturnType<typeof lstatSync>;
			try {
				artifactStat = lstatSync(path);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
				throw malformedArtifacts(`Could not inspect SU2 artifact '${path}'`, error);
			}
			if (artifactStat.isSymbolicLink() || !artifactStat.isFile()) continue;

			const descriptor: CfdArtifactDescriptor = Object.freeze({
				kind,
				path,
				format,
				bytes: artifactStat.size,
			});
			if (isHistory) history = descriptor;
			else destination?.push(descriptor);
		}
	} catch (error) {
		if (error instanceof CfdError) throw error;
		throw malformedArtifacts(`Could not scan SU2 case '${canonicalCase}'`, error);
	} finally {
		try {
			directory.closeSync();
		} catch {
			// Preserve discovery errors and descriptors.
		}
	}

	if (!history) {
		throw malformedArtifacts(`Required SU2 history file '${HISTORY_FILENAME}' was not found`);
	}
	if (historyVariants > 0) {
		throw malformedArtifacts(`Ambiguous SU2 history output alongside '${HISTORY_FILENAME}'`);
	}

	surfaces.sort(compareArtifactPaths);
	restarts.sort(compareArtifactPaths);
	volumes.sort(compareArtifactPaths);
	return Object.freeze([history, ...surfaces, ...restarts, ...volumes]);
}
