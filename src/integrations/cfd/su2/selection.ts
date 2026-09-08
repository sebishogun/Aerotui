import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { inspectSetupPrivateTree, inspectSetupPrivateFile as inspectSu2PrivateFile, snapshotSetupFile as snapshotSu2Executable, validSetupPath as validPath, setupFileMetadata as metadata, sha256 } from "../../deps/setup-files";
export { sha256 } from "../../deps/setup-files";
import { join, resolve } from "node:path";
import { getDataDir, resolveCommandPathEvidenceAsync, type CommandPathAsyncOptions, type CommandPathEvidence } from "../../../core/paths";

export interface Su2ExecutableSnapshot {
	readonly path: string;
	readonly realPath: string;
	readonly metadata: string;
	readonly bytes: number;
	readonly sha256: string;
}
export interface Su2SetupVerification {
	readonly version: string;
	readonly iterations: number;
	readonly lastIteration: number;
	readonly CL: number;
	readonly CD: number;
	readonly CM: number;
	readonly residuals: Readonly<Record<string, number>>;
	readonly surfacePoints: number;
	readonly maximumYPlus: number;
}
export interface Su2Activation {
	readonly schemaVersion: 1;
	readonly generation: string;
	readonly activatedAt: string;
	readonly planDigest: string;
	readonly qualified: false;
	readonly solver: Su2ExecutableSnapshot;
	readonly gmsh: Su2ExecutableSnapshot;
	/** Historical operation receipt. It does not certify the current loaded runtime. */
	readonly verification: Su2SetupVerification;
}
export const su2SelectionPath = (dataDir = getDataDir()): string => join(resolve(dataDir), "setups", "su2", "active.json");

export { canonicalSetupDataDir as canonicalSu2DataDir, inspectSetupPrivateFile as inspectSu2PrivateFile, snapshotSetupFile as snapshotSu2Executable } from "../../deps/setup-files";
export const inspectSu2PrivateTree = (dataDir: string, create = false): Promise<void> => inspectSetupPrivateTree(dataDir, "su2", create);

function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function validSnapshot(value: unknown): value is Su2ExecutableSnapshot {
	return record(value) && validPath(value.path) && validPath(value.realPath) && typeof value.metadata === "string"
		&& value.metadata.length < 512 && typeof value.bytes === "number" && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 512 * 1024 * 1024
		&& typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
}
export function validSu2Verification(value: unknown): value is Su2SetupVerification {
	if (!record(value) || value.version !== "8.5.0" || value.iterations !== 1 || value.lastIteration !== 0
		|| ![value.CL, value.CD, value.CM, value.maximumYPlus].every(item => typeof item === "number" && Number.isFinite(item))
		|| Number(value.maximumYPlus) < 0 || !Number.isSafeInteger(value.surfacePoints) || Number(value.surfacePoints) <= 0 || !record(value.residuals)) return false;
	const residuals = value.residuals;
	return ["p", "U", "V", "W", "nuTilda"].every(name => typeof residuals[name] === "number" && Number.isFinite(residuals[name]) && residuals[name] >= 0);
}

export async function readSu2Activation(dataDir = getDataDir()): Promise<{ revision: string; active?: Su2Activation; error?: string }> {
	await inspectSu2PrivateTree(dataDir);
	await inspectSu2PrivateFile(su2SelectionPath(dataDir));
	let bytes: Buffer;
	try {
		const handle = await open(su2SelectionPath(dataDir), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
		try {
			const info = await handle.stat({ bigint: true });
			if (!info.isFile() || info.size > 32 * 1024) throw new Error("Invalid SU2 selection file");
			bytes = Buffer.alloc(Number(info.size));
			const result = await handle.read(bytes, 0, bytes.length, 0);
			if (result.bytesRead !== bytes.length || metadata(info) !== metadata(await handle.stat({ bigint: true }))) throw new Error("SU2 selection changed while reading");
		} finally { await handle.close(); }
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { revision: "absent" };
		throw error;
	}
	const revision = sha256(bytes);
	try {
		const value: unknown = JSON.parse(bytes.toString("utf8"));
		if (!record(value) || value.schemaVersion !== 1 || value.qualified !== false
			|| typeof value.generation !== "string" || !/^[a-f0-9-]{36}$/.test(value.generation)
			|| typeof value.activatedAt !== "string" || !Number.isFinite(Date.parse(value.activatedAt))
			|| typeof value.planDigest !== "string" || !/^[a-f0-9]{64}$/.test(value.planDigest)
			|| !validSnapshot(value.solver) || !validSnapshot(value.gmsh) || !validSu2Verification(value.verification)) throw new Error("Invalid selection record");
		return { revision, active: Object.freeze(value) as unknown as Su2Activation };
	} catch { return { revision, error: "The selected SU2 setup record is invalid; select and verify an installation again" }; }
}

export interface Su2ToolSelection {
	readonly revision: string;
	readonly solver: CommandPathEvidence;
	readonly gmsh: CommandPathEvidence;
}
/** Selected tools are authoritative. A broken selection never silently uses PATH. */
export async function resolveSu2Tools(options: {
	dataDir?: string; signal?: AbortSignal;
	resolve?: (name: string, options: CommandPathAsyncOptions) => Promise<CommandPathEvidence>;
} = {}): Promise<Su2ToolSelection> {
	const unchecked = (reason: string): CommandPathEvidence => ({ state: "not-checked", reason });
	try {
		options.signal?.throwIfAborted();
		const selected = await readSu2Activation(options.dataDir);
		if (selected.error) return { revision: selected.revision, solver: unchecked(selected.error), gmsh: unchecked(selected.error) };
		if (!selected.active) {
			const resolver = options.resolve ?? resolveCommandPathEvidenceAsync;
			const [solver, gmsh] = await Promise.all([resolver("SU2_CFD", { signal: options.signal }), resolver("gmsh", { signal: options.signal })]);
			if ((await readSu2Activation(options.dataDir)).revision !== selected.revision) throw new Error("SU2 setup changed during inspection");
			return { revision: selected.revision, solver, gmsh };
		}
		const inspect = async (expected: Su2ExecutableSnapshot): Promise<CommandPathEvidence> => {
			try {
				const actual = await snapshotSu2Executable(expected.path, options.signal, false);
				if (expected.realPath !== actual.realPath || expected.metadata !== actual.metadata) return unchecked("Selected SU2/Gmsh executable changed; verify the setup again");
				return { state: "found", path: expected.realPath };
			} catch { return unchecked("Selected SU2/Gmsh executable is unavailable or changed; verify the setup again"); }
		};
		const [solver, gmsh] = await Promise.all([inspect(selected.active.solver), inspect(selected.active.gmsh)]);
		if ((await readSu2Activation(options.dataDir)).revision !== selected.revision) throw new Error("SU2 setup changed during inspection");
		options.signal?.throwIfAborted();
		return { revision: selected.revision, solver, gmsh };
	} catch { return { revision: "unreadable", solver: unchecked("SU2 setup could not be inspected; retry or repair the selection"), gmsh: unchecked("SU2 setup could not be inspected; retry or repair the selection") }; }
}
