import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { getDataDir } from "../../../core/paths";
import {
	inspectSetupPrivateFile,
	inspectSetupPrivateTree,
	setupFileMetadata,
	sha256,
	snapshotSetupFile,
	validSetupPath,
	type SetupFileSnapshot,
} from "../../deps/setup-files";
import type { OpenFOAMCapabilityProbeResult, OpenFOAMEnvironmentFacts } from "./probe";

export const OPENFOAM_SETUP_TOOLS = ["foamRun", "gmsh", "gmshToFoam", "checkMesh", "foamToVTK"] as const;
export type OpenFOAMSetupTools = Readonly<Record<(typeof OPENFOAM_SETUP_TOOLS)[number], SetupFileSnapshot>>;
export interface OpenFOAMActivation {
	readonly schemaVersion: 1;
	readonly generation: string;
	readonly activatedAt: string;
	readonly planDigest: string;
	readonly qualified: false;
	readonly activation: SetupFileSnapshot;
	readonly tools: OpenFOAMSetupTools;
	readonly facts: OpenFOAMEnvironmentFacts;
	/** Historical operation receipt; detection never reuses it as current operational proof. */
	readonly verification: OpenFOAMCapabilityProbeResult;
}
export interface OpenFOAMSelection {
	readonly revision: string;
	readonly active?: OpenFOAMActivation;
	readonly error?: string;
}
export const openFOAMSelectionPath = (dataDir = getDataDir()): string =>
	join(resolve(dataDir), "setups", "openfoam", "active.json");
const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
function snapshot(value: unknown): value is SetupFileSnapshot {
	return (
		record(value) &&
		validSetupPath(value.path) &&
		validSetupPath(value.realPath) &&
		typeof value.metadata === "string" &&
		value.metadata.length < 512 &&
		Number.isSafeInteger(value.bytes) &&
		Number(value.bytes) > 0 &&
		Number(value.bytes) <= 512 * 1024 * 1024 &&
		typeof value.sha256 === "string" &&
		/^[a-f0-9]{64}$/.test(value.sha256)
	);
}
export function validOpenFOAMSetupVerification(value: unknown): value is OpenFOAMCapabilityProbeResult {
	if (
		!record(value) ||
		value.executableProbePassed !== true ||
		value.modelProbePassed !== true ||
		value.fieldExportPassed !== true ||
		!record(value.modelEvidence) ||
		!record(value.fieldEvidence)
	)
		return false;
	const model = value.modelEvidence,
		fields = value.fieldEvidence;
	return (
		model.iterations === 1 &&
		[model.CL, model.CD, model.CM].every((v) => typeof v === "number" && Number.isFinite(v)) &&
		fields.iteration === 1 &&
		Array.isArray(fields.fields) &&
		fields.fields.length === 2 &&
		fields.fields[0] === "p" &&
		fields.fields[1] === "U" &&
		[fields.surfacePoints, fields.surfaceElements, fields.volumePoints, fields.volumeElements].every(
			(v) => Number.isSafeInteger(v) && Number(v) > 0 && Number(v) <= 1_000_000,
		)
	);
}
function decode(bytes: Buffer): OpenFOAMSelection {
	const revision = sha256(bytes);
	try {
		const value: unknown = JSON.parse(bytes.toString("utf8"));
		if (
			!record(value) ||
			value.schemaVersion !== 1 ||
			value.qualified !== false ||
			typeof value.generation !== "string" ||
			!/^[a-f0-9-]{36}$/.test(value.generation) ||
			typeof value.activatedAt !== "string" ||
			!Number.isFinite(Date.parse(value.activatedAt)) ||
			typeof value.planDigest !== "string" ||
			!/^[a-f0-9]{64}$/.test(value.planDigest) ||
			!snapshot(value.activation) ||
			!record(value.tools) ||
			!OPENFOAM_SETUP_TOOLS.every((key) => snapshot((value.tools as Record<string, unknown>)[key])) ||
			!record(value.facts) ||
			value.facts.version !== "13" ||
			value.facts.project !== "OpenFOAM" ||
			!validSetupPath(value.facts.activationScript) ||
			!validSetupPath(value.facts.projectDir) ||
			!validSetupPath(value.facts.tutorialsDir) ||
			!record(value.facts.executablePaths) ||
			!validOpenFOAMSetupVerification(value.verification)
		)
			throw new Error("Invalid selection");
		const active = value as unknown as OpenFOAMActivation;
		if (
			active.facts.activationScript !== active.activation.realPath ||
			!OPENFOAM_SETUP_TOOLS.every((key) => active.facts.executablePaths[key] === active.tools[key].realPath)
		)
			throw new Error("Mismatched selection");
		return { revision, active: Object.freeze(active) };
	} catch {
		return {
			revision,
			error: "The selected OpenFOAM setup record is invalid; select and verify an installation again",
		};
	}
}
export async function readOpenFOAMActivation(dataDir = getDataDir()): Promise<OpenFOAMSelection> {
	await inspectSetupPrivateTree(dataDir, "openfoam");
	const path = openFOAMSelectionPath(dataDir);
	await inspectSetupPrivateFile(path);
	try {
		const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
		try {
			const before = await file.stat({ bigint: true });
			if (!before.isFile() || before.size > 32 * 1024) throw new Error("Invalid OpenFOAM selection file");
			const bytes = Buffer.alloc(Number(before.size)),
				{ bytesRead } = await file.read(bytes, 0, bytes.length, 0);
			if (
				bytesRead !== bytes.length ||
				setupFileMetadata(before) !== setupFileMetadata(await file.stat({ bigint: true }))
			)
				throw new Error("OpenFOAM selection changed while reading");
			return decode(bytes);
		} finally {
			await file.close();
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { revision: "absent" };
		throw error;
	}
}
export function validateOpenFOAMActivation(active: OpenFOAMActivation): void {
	const bytes = Buffer.from(JSON.stringify(active));
	if (bytes.length > 32 * 1024 || !decode(bytes).active)
		throw new Error("OpenFOAM setup verification returned inconsistent installation evidence");
}
export async function resolveOpenFOAMSelection(
	dataDir = getDataDir(),
	signal?: AbortSignal,
): Promise<OpenFOAMSelection> {
	try {
		signal?.throwIfAborted();
		const selected = await readOpenFOAMActivation(dataDir);
		if (!selected.active || selected.error) return selected;
		for (const [expected, executable] of [
			[selected.active.activation, false],
			...Object.values(selected.active.tools).map((tool) => [tool, true] as const),
		] as const) {
			const actual = await snapshotSetupFile(expected.path, signal, false, executable);
			if (actual.metadata !== expected.metadata || actual.realPath !== expected.realPath)
				return { revision: selected.revision, error: "Selected OpenFOAM files changed; verify the setup again" };
		}
		if ((await readOpenFOAMActivation(dataDir)).revision !== selected.revision) throw new Error("Selection changed");
		signal?.throwIfAborted();
		return selected;
	} catch {
		return {
			revision: "unreadable",
			error: "Selected OpenFOAM setup could not be inspected; retry or repair the selection",
		};
	}
}
export async function openFOAMSelectionRevision(): Promise<string> {
	try {
		return (await readOpenFOAMActivation()).revision;
	} catch {
		return "unreadable";
	}
}
/** Only the legacy synchronous API uses this; application flows use the async reader. */
export function resolveOpenFOAMSelectionSync(dataDir = getDataDir()): OpenFOAMSelection {
	let recordRead = false;
	try {
		for (const path of [join(dataDir, "setups"), join(dataDir, "setups", "openfoam")]) {
			const info = lstatSync(path);
			if (
				!info.isDirectory() ||
				info.isSymbolicLink() ||
				(process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0))
			)
				throw new Error("Invalid private setup directory");
		}
		const path = openFOAMSelectionPath(dataDir),
			info = lstatSync(path);
		if (
			!info.isFile() ||
			info.isSymbolicLink() ||
			info.nlink !== 1 ||
			(process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0))
		)
			throw new Error("Invalid private setup file");
		const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
		let selected: OpenFOAMSelection;
		try {
			const before = fstatSync(file, { bigint: true });
			if (!before.isFile() || before.size > 32 * 1024) throw new Error("Invalid selection file");
			const bytes = Buffer.alloc(Number(before.size));
			if (
				readSync(file, bytes, 0, bytes.length, 0) !== bytes.length ||
				setupFileMetadata(before) !== setupFileMetadata(fstatSync(file, { bigint: true }))
			)
				throw new Error("Selection changed");
			selected = decode(bytes);
		} finally {
			closeSync(file);
		}
		if (!selected.active) return selected;
		recordRead = true;
		for (const expected of [selected.active.activation, ...Object.values(selected.active.tools)]) {
			if (
				realpathSync(expected.path) !== expected.realPath ||
				setupFileMetadata(statSync(expected.path, { bigint: true })) !== expected.metadata
			)
				return { revision: selected.revision, error: "Selected OpenFOAM files changed; verify the setup again" };
		}
		return selected;
	} catch (error) {
		return !recordRead && (error as NodeJS.ErrnoException).code === "ENOENT"
			? { revision: "absent" }
			: {
					revision: "unreadable",
					error: "Selected OpenFOAM setup could not be inspected; retry or repair the selection",
				};
	}
}

function matchesSelectedFacts(facts: OpenFOAMEnvironmentFacts, active: OpenFOAMActivation): boolean {
	return (
		facts.activationScript === active.activation.realPath && facts.version === "13" && facts.project === "OpenFOAM"
	);
}
function replaceSelectedTools(facts: OpenFOAMEnvironmentFacts, active: OpenFOAMActivation): OpenFOAMEnvironmentFacts {
	return Object.freeze({
		...facts,
		executablePaths: Object.freeze({
			...facts.executablePaths,
			...Object.fromEntries(OPENFOAM_SETUP_TOOLS.map((key) => [key, active.tools[key].realPath])),
		}),
	});
}
export async function selectedOpenFOAMFacts(
	facts: OpenFOAMEnvironmentFacts,
	signal?: AbortSignal,
): Promise<OpenFOAMEnvironmentFacts | null> {
	const selected = await resolveOpenFOAMSelection(undefined, signal);
	if (selected.error) return null;
	if (!selected.active) return facts;
	const active = selected.active;
	if (!matchesSelectedFacts(facts, active)) return null;
	try {
		if ((await realpath(facts.projectDir)) !== active.facts.projectDir) return null;
		for (const key of OPENFOAM_SETUP_TOOLS.filter((key) => key !== "gmsh"))
			if (!facts.executablePaths[key] || (await realpath(facts.executablePaths[key])) !== active.tools[key].realPath)
				return null;
		if ((await readOpenFOAMActivation()).revision !== selected.revision) return null;
		signal?.throwIfAborted();
		return replaceSelectedTools(facts, active);
	} catch {
		return null;
	}
}
export function selectedOpenFOAMFactsSync(facts: OpenFOAMEnvironmentFacts): OpenFOAMEnvironmentFacts | null {
	const selected = resolveOpenFOAMSelectionSync();
	if (selected.error) return null;
	if (!selected.active) return facts;
	const active = selected.active;
	if (!matchesSelectedFacts(facts, active)) return null;
	try {
		if (realpathSync(facts.projectDir) !== active.facts.projectDir) return null;
		for (const key of OPENFOAM_SETUP_TOOLS.filter((key) => key !== "gmsh"))
			if (!facts.executablePaths[key] || realpathSync(facts.executablePaths[key]) !== active.tools[key].realPath)
				return null;
		return replaceSelectedTools(facts, active);
	} catch {
		return null;
	}
}
