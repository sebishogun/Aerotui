import { mkdtemp, open, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { getDataDir, resolveCommandPathEvidenceAsync } from "../../../core/paths";
import { AEROTUI_VERSION } from "../../../version";
import { createSessionFileLock } from "../../openvsp/session-lock";
import { readSu2Activation, sha256, snapshotSu2Executable, su2SelectionPath, validSu2Verification,
	canonicalSu2DataDir, inspectSu2PrivateTree, inspectSu2PrivateFile,
	type Su2Activation, type Su2ExecutableSnapshot, type Su2SetupVerification } from "./selection";
import { su2SetupOperation, verifySu2Setup } from "./setup-verification";

export type { Su2SetupVerification } from "./selection";
export interface Su2SetupPlan {
	readonly schemaVersion: 1;
	readonly route: "existing-installation";
	readonly applicationVersion: string;
	readonly platform: string;
	readonly architecture: string;
	readonly dataDir: string;
	readonly destination: string;
	readonly previousRevision: string;
	readonly environmentDigest: string;
	readonly solver: Su2ExecutableSnapshot;
	readonly gmsh: Su2ExecutableSnapshot;
	readonly operation: ReturnType<typeof su2SetupOperation>;
	readonly timeoutMs: 120000;
	readonly digest: string;
}
function environmentSnapshot(): NodeJS.ProcessEnv { return Object.freeze({ ...process.env }); }
function environmentDigest(environment: NodeJS.ProcessEnv): string {
	return sha256(JSON.stringify([process.cwd(), Object.entries(environment).sort(([a], [b]) => a.localeCompare(b))]));
}
/** No commands, downloads, directory creation or selection writes occur here. */
export async function planSu2Setup(options: { executable: string; gmshExecutable?: string; dataDir?: string; signal?: AbortSignal }): Promise<Su2SetupPlan> {
	const input = { ...options }, environment = environmentSnapshot();
	const signal = AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(30_000)]);
	const dataDir = await canonicalSu2DataDir(input.dataDir ?? getDataDir());
	const previous = await readSu2Activation(dataDir);
	let gmshPath = input.gmshExecutable;
	if (!gmshPath) {
		const found = await resolveCommandPathEvidenceAsync("gmsh", { signal });
		if (found.state !== "found") throw new Error("Select a Gmsh executable before reviewing this setup plan");
		gmshPath = found.path;
	}
	const [solver, gmsh] = await Promise.all([snapshotSu2Executable(input.executable, signal), snapshotSu2Executable(gmshPath, signal)]);
	const operation = su2SetupOperation();
	if (previous.revision !== (await readSu2Activation(dataDir)).revision || environmentDigest(environment) !== environmentDigest(process.env)) throw new Error("SU2 setup or environment changed during planning");
	signal.throwIfAborted();
	const plan = { schemaVersion: 1 as const, route: "existing-installation" as const, applicationVersion: AEROTUI_VERSION,
		platform: process.platform, architecture: process.arch, dataDir, destination: su2SelectionPath(dataDir), previousRevision: previous.revision,
		environmentDigest: environmentDigest(environment), solver, gmsh, operation, timeoutMs: 120000 as const };
	return Object.freeze({ ...plan, digest: sha256(JSON.stringify(plan)) });
}

export interface ActivateSu2SetupOptions {
	readonly approvedDigest: string;
	readonly signal?: AbortSignal;
	readonly onProgress?: (message: string) => void;
	/** Dependency injection for tests; the CLI uses the real owned operation. */
	readonly verify?: typeof verifySu2Setup;
	readonly publish?: typeof rename;
}
/** Exact-plan activation; the atomic rename is the cancellation commit point. */
export async function activateSu2Setup(input: Su2SetupPlan, options: ActivateSu2SetupOptions): Promise<Su2Activation> {
	const plan: Su2SetupPlan = structuredClone(input);
	if (!/^[a-f0-9]{64}$/.test(options.approvedDigest) || options.approvedDigest !== plan.digest) throw new Error("Activation requires consent for the reviewed plan digest");
	const environment = environmentSnapshot();
	const signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(120_000)]);
	const check = async (): Promise<Su2SetupPlan> => {
		const fresh = await planSu2Setup({ executable: plan.solver.path, gmshExecutable: plan.gmsh.path, dataDir: plan.dataDir, signal });
		if (fresh.digest !== plan.digest || JSON.stringify(fresh) !== JSON.stringify(plan)
			|| environmentDigest(environment) !== environmentDigest(process.env)) throw new Error("SU2 setup, executable or environment changed; review a new plan");
		return fresh;
	};
	await check();
	const directory = dirname(plan.destination);
	await inspectSu2PrivateTree(plan.dataDir, true);
	const lockPath = join(directory, "activation.lock.sqlite");
	for (const path of [lockPath, `${lockPath}-journal`, `${lockPath}-wal`, `${lockPath}-shm`]) await inspectSu2PrivateFile(path);
	// SQLite's default create mode follows umask. Create its owned file explicitly.
	const lockFile = await open(lockPath, "wx", 0o600).catch((error: NodeJS.ErrnoException) => { if (error.code === "EEXIST") return null; throw error; });
	await lockFile?.close();
	await inspectSu2PrivateFile(lockPath);
	const lock = createSessionFileLock({ lockPath, waitTotalMs: 5000,
		busyError: "SU2 setup is busy in another AeroTUI process; retry after it finishes" });
	return lock.withLock(async () => {
		const fresh = await check();
		const attempt = await mkdtemp(join(directory, "check-"));
		try {
			const result = await (options.verify ?? verifySu2Setup)(fresh, signal, environment, attempt, options.onProgress);
			if (!validSu2Verification(result)) throw new Error("SU2 setup verification did not produce the required solver and surface evidence");
			const verification = Object.freeze({ ...result, residuals: Object.freeze({ ...result.residuals }) });
			await check();
			const active: Su2Activation = Object.freeze({ schemaVersion: 1, generation: randomUUID(), activatedAt: new Date().toISOString(),
				planDigest: fresh.digest, qualified: false, solver: fresh.solver, gmsh: fresh.gmsh, verification });
			const temporary = join(directory, `active-${active.generation}.tmp`);
			try {
				const handle = await open(temporary, "wx", 0o600);
				try { await handle.writeFile(`${JSON.stringify(active, null, 2)}\n`); await handle.sync(); } finally { await handle.close(); }
				await check();
				signal.throwIfAborted();
				await (options.publish ?? rename)(temporary, fresh.destination);
				// Once publication succeeds, late cancellation cannot undo or mask it.
				return active;
			} finally {
				// Preserve the original failure or the applied result. A leftover
				// private staging file never becomes the active selection.
				await rm(temporary, { force: true }).catch(() => {});
			}
		} catch (error) {
			await writeFile(join(attempt, "failure.json"), JSON.stringify({ error: error instanceof Error ? error.message : String(error), planDigest: plan.digest }), { mode: 0o600 });
			throw error;
		}
	}, signal);
}
