import { mkdtemp, open, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { getDataDir, resolveCommandPathEvidenceAsync } from "../../../core/paths";
import { AEROTUI_VERSION } from "../../../version";
import { createSessionFileLock } from "../../openvsp/session-lock";
import {
	canonicalSetupDataDir,
	inspectSetupPrivateFile,
	inspectSetupPrivateTree,
	sha256,
	snapshotSetupFile,
	type SetupFileSnapshot,
} from "../../deps/setup-files";
import { openFOAMDetectionFingerprint, invalidateOpenFOAMDetection } from "./detection-cache";
import {
	createOwnedOpenFOAMProbeRequest,
	inspectOpenFOAMEnvironmentRaw,
	runOpenFOAMOwnedCapabilityProbe,
	type OpenFOAMEnvironmentFacts,
} from "./probe";
import { createOpenFOAMLowSpeedCaseDefinition, renderOpenFOAMLowSpeedCase } from "./case";
import { renderGmshAirfoilGeo } from "../mesh/gmsh-template";
import { runCommandTreeArgv } from "../../process-runner";
import { CfdError } from "../errors";
import {
	OPENFOAM_SETUP_TOOLS,
	openFOAMSelectionPath,
	readOpenFOAMActivation,
	validOpenFOAMSetupVerification,
	validateOpenFOAMActivation,
	type OpenFOAMActivation,
	type OpenFOAMSetupTools,
} from "./selection";

export interface OpenFOAMSetupPlan {
	readonly schemaVersion: 1;
	readonly route: "existing-foundation13";
	readonly applicationVersion: string;
	readonly platform: string;
	readonly architecture: string;
	readonly dataDir: string;
	readonly destination: string;
	readonly previousRevision: string;
	readonly environmentDigest: string;
	readonly configurationFingerprint: string;
	readonly activation: SetupFileSnapshot;
	readonly projectDir: string;
	readonly tools: OpenFOAMSetupTools;
	readonly operation: ReturnType<typeof openFOAMSetupOperation>;
	readonly timeoutMs: 120000;
	readonly digest: string;
}
function environmentDigest(environment: NodeJS.ProcessEnv): string {
	return sha256(JSON.stringify([process.cwd(), Object.entries(environment).sort(([a], [b]) => a.localeCompare(b))]));
}
export function openFOAMSetupOperation() {
	const request = createOwnedOpenFOAMProbeRequest(true);
	return Object.freeze({
		revision: "foundation13-owned-fields-v2",
		casePathPolicy: "owned-compatible-alias-v1",
		solverVersion: "13",
		gmshVersion: "4.15.2",
		iterations: 1,
		geometryDigest: request.geometry.digest,
		gmshDigest: renderGmshAirfoilGeo(request.geometry, request.mesh, request.chord).digest,
		caseDigest: sha256(
			JSON.stringify(renderOpenFOAMLowSpeedCase(createOpenFOAMLowSpeedCaseDefinition(request, "foundation"))),
		),
		fields: ["p", "U"] as const,
	});
}
function plannedFacts(
	projectDir: string,
	activation: SetupFileSnapshot,
	tools: OpenFOAMSetupTools,
): OpenFOAMEnvironmentFacts {
	return {
		activationScript: activation.realPath,
		project: "OpenFOAM",
		projectDir,
		version: "13",
		tutorialsDir: join(projectDir, "tutorials"),
		executablePaths: Object.fromEntries(OPENFOAM_SETUP_TOOLS.map((key) => [key, tools[key].realPath])),
	};
}
/** Read-only: hashes selected files and configuration metadata without sourcing a script. */
export async function planOpenFOAMSetup(options: {
	activationScript: string;
	executable?: string;
	gmshExecutable?: string;
	dataDir?: string;
	signal?: AbortSignal;
}): Promise<OpenFOAMSetupPlan> {
	if (process.platform !== "linux" || process.arch !== "x64")
		throw new Error("This existing OpenFOAM route currently has native acceptance only on Linux x64");
	const input = { ...options },
		environment = Object.freeze({ ...process.env }),
		signal = AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(30_000)]);
	const dataDir = await canonicalSetupDataDir(input.dataDir ?? getDataDir()),
		previous = await readOpenFOAMActivation(dataDir);
	const activation = await snapshotSetupFile(input.activationScript, signal, true, false),
		projectDir = dirname(dirname(activation.realPath));
	if (
		basename(activation.realPath) !== "bashrc" ||
		basename(dirname(activation.realPath)) !== "etc" ||
		activation.bytes > 8 * 1024 * 1024
	)
		throw new Error("Select the installation's etc/bashrc activation file");
	let executable = input.executable;
	if (!executable) {
		const entries = await readdir(join(projectDir, "platforms"), { withFileTypes: true });
		if (entries.length > 128)
			throw new Error("Too many OpenFOAM build variants; select the foamRun executable explicitly");
		const candidates = await Promise.all(
			entries
				.filter((entry) => entry.isDirectory())
				.map(async (entry) => {
					const path = join(projectDir, "platforms", entry.name, "bin", "foamRun");
					try {
						return (await snapshotSetupFile(path, signal, false)).path;
					} catch {
						return null;
					}
				}),
		);
		const found = candidates.filter((path): path is string => path !== null);
		if (found.length !== 1) throw new Error("Select one Foundation 13 foamRun executable with --executable");
		executable = found[0];
	}
	let gmshPath = input.gmshExecutable;
	if (!gmshPath) {
		const found = await resolveCommandPathEvidenceAsync("gmsh", { signal });
		if (found.state !== "found") throw new Error("Select a Gmsh executable before reviewing this setup plan");
		gmshPath = found.path;
	}
	const solver = await snapshotSetupFile(executable, signal),
		binaryDir = dirname(solver.realPath);
	const entries = await Promise.all(
		OPENFOAM_SETUP_TOOLS.map(
			async (key) =>
				[
					key,
					key === "foamRun"
						? solver
						: await snapshotSetupFile(key === "gmsh" ? gmshPath! : join(binaryDir, key), signal),
				] as const,
		),
	);
	const tools = Object.freeze(Object.fromEntries(entries)) as OpenFOAMSetupTools;
	const configurationFingerprint = await openFOAMDetectionFingerprint(plannedFacts(projectDir, activation, tools));
	if (
		previous.revision !== (await readOpenFOAMActivation(dataDir)).revision ||
		environmentDigest(environment) !== environmentDigest(process.env)
	)
		throw new Error("OpenFOAM setup or environment changed during planning");
	signal.throwIfAborted();
	const plan = {
		schemaVersion: 1 as const,
		route: "existing-foundation13" as const,
		applicationVersion: AEROTUI_VERSION,
		platform: process.platform,
		architecture: process.arch,
		dataDir,
		destination: openFOAMSelectionPath(dataDir),
		previousRevision: previous.revision,
		environmentDigest: environmentDigest(environment),
		configurationFingerprint,
		activation,
		projectDir,
		tools,
		operation: openFOAMSetupOperation(),
		timeoutMs: 120000 as const,
	};
	return Object.freeze({ ...plan, digest: sha256(JSON.stringify(plan)) });
}
export async function verifyOpenFOAMSetup(
	plan: OpenFOAMSetupPlan,
	signal: AbortSignal,
	environment: NodeJS.ProcessEnv,
	directory: string,
	onProgress?: (message: string) => void,
) {
	let step = 0;
	const run: typeof runCommandTreeArgv = async (command) => {
		signal.throwIfAborted();
		const result = await runCommandTreeArgv({
			...command,
			env: environment,
			signal,
			timeout: Math.min(command.timeout ?? 30_000, 30_000),
			killGraceMs: 200,
		});
		await writeFile(
			join(directory, `step-${++step}.json`),
			JSON.stringify({ args: command.args, cwd: command.cwd, ...result }, null, 2),
			{ mode: 0o600 },
		);
		if (result.cancelled || signal.aborted)
			throw new CfdError("cancellation", "OpenFOAM setup verification was cancelled");
		if (result.timedOut) throw new CfdError("timeout", "OpenFOAM setup verification reached its command deadline");
		return result;
	};
	onProgress?.("Checking selected OpenFOAM activation and tools");
	const inspected = await inspectOpenFOAMEnvironmentRaw(plan.activation.realPath, signal, run);
	if (
		!inspected ||
		inspected.version !== plan.operation.solverVersion ||
		inspected.project !== "OpenFOAM" ||
		(await realpath(inspected.projectDir)) !== plan.projectDir
	)
		throw new Error("This route requires the selected Foundation 13 installation");
	for (const key of OPENFOAM_SETUP_TOOLS.filter((key) => key !== "gmsh")) {
		const path = inspected.executablePaths[key];
		if (!path || (await realpath(path)) !== plan.tools[key].realPath)
			throw new Error("OpenFOAM activation selected different tools; review the installation");
	}
	const gmsh = await run({
		args: [plan.tools.gmsh.realPath, "--version"],
		stdin: "ignore",
		timeout: 5000,
		maxOutputBytes: 32 * 1024,
	});
	if (!gmsh.success || `${gmsh.stdout}\n${gmsh.stderr}`.trim() !== plan.operation.gmshVersion)
		throw new Error(`Setup verification requires Gmsh ${plan.operation.gmshVersion}`);
	const facts = Object.freeze({
		...inspected,
		activationScript: plan.activation.realPath,
		projectDir: plan.projectDir,
		executablePaths: Object.freeze({
			...inspected.executablePaths,
			...plannedFacts(plan.projectDir, plan.activation, plan.tools).executablePaths,
		}),
	});
	const fingerprint = await openFOAMDetectionFingerprint(facts);
	onProgress?.("Meshing, solving one step and checking pressure/velocity export");
	const verification = await runOpenFOAMOwnedCapabilityProbe(facts, {
		run,
		signal,
		verifyFields: true,
		temporaryRoot: join(directory, "owned"),
	});
	signal.throwIfAborted();
	if (!validOpenFOAMSetupVerification(verification))
		throw new Error("OpenFOAM setup did not produce complete model and field evidence");
	if (fingerprint !== (await openFOAMDetectionFingerprint(facts)))
		throw new Error("OpenFOAM configuration changed during verification");
	await writeFile(join(directory, "verification.json"), JSON.stringify({ facts, verification }, null, 2), {
		mode: 0o600,
	});
	return { facts, verification };
}
export interface ActivateOpenFOAMSetupOptions {
	readonly approvedDigest: string;
	readonly signal?: AbortSignal;
	readonly onProgress?: (message: string) => void;
	readonly verify?: typeof verifyOpenFOAMSetup;
	readonly publish?: typeof rename;
}
/** The atomic selection rename is the cancellation commit point. */
export async function activateOpenFOAMSetup(
	input: OpenFOAMSetupPlan,
	options: ActivateOpenFOAMSetupOptions,
): Promise<OpenFOAMActivation> {
	const plan: OpenFOAMSetupPlan = structuredClone(input);
	if (!/^[a-f0-9]{64}$/.test(options.approvedDigest) || options.approvedDigest !== plan.digest)
		throw new Error("Activation requires consent for the reviewed plan digest");
	const environment = Object.freeze({ ...process.env }),
		signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(plan.timeoutMs)]);
	const check = async () => {
		const fresh = await planOpenFOAMSetup({
			activationScript: plan.activation.path,
			executable: plan.tools.foamRun.path,
			gmshExecutable: plan.tools.gmsh.path,
			dataDir: plan.dataDir,
			signal,
		});
		if (
			fresh.digest !== plan.digest ||
			JSON.stringify(fresh) !== JSON.stringify(plan) ||
			environmentDigest(environment) !== environmentDigest(process.env)
		)
			throw new Error("OpenFOAM setup, executable or environment changed; review a new plan");
		return fresh;
	};
	await check();
	await inspectSetupPrivateTree(plan.dataDir, "openfoam", true);
	const directory = dirname(plan.destination),
		lockPath = join(directory, "activation.lock.sqlite");
	for (const path of [lockPath, `${lockPath}-journal`, `${lockPath}-wal`, `${lockPath}-shm`])
		await inspectSetupPrivateFile(path);
	const file = await open(lockPath, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "EEXIST") return null;
		throw error;
	});
	await file?.close();
	await inspectSetupPrivateFile(lockPath);
	const lock = createSessionFileLock({
		lockPath,
		waitTotalMs: 5000,
		busyError: "OpenFOAM setup is busy in another AeroTUI process; retry after it finishes",
	});
	return lock.withLock(async () => {
		const fresh = await check(),
			attempt = await mkdtemp(join(directory, "check-"));
		try {
			const result = structuredClone(
				await (options.verify ?? verifyOpenFOAMSetup)(fresh, signal, environment, attempt, options.onProgress),
			);
			if (!validOpenFOAMSetupVerification(result.verification))
				throw new Error("OpenFOAM setup verification did not produce the required model and field evidence");
			const active: OpenFOAMActivation = Object.freeze({
				schemaVersion: 1,
				generation: randomUUID(),
				activatedAt: new Date().toISOString(),
				planDigest: fresh.digest,
				qualified: false,
				activation: fresh.activation,
				tools: fresh.tools,
				facts: result.facts,
				verification: result.verification,
			});
			validateOpenFOAMActivation(active);
			if (active.facts.projectDir !== fresh.projectDir)
				throw new Error("OpenFOAM setup verification selected a different installation");
			await check();
			const temporary = join(directory, `active-${active.generation}.tmp`);
			try {
				const handle = await open(temporary, "wx", 0o600);
				try {
					await handle.writeFile(`${JSON.stringify(active, null, 2)}\n`);
					await handle.sync();
				} finally {
					await handle.close();
				}
				await check();
				signal.throwIfAborted();
				await (options.publish ?? rename)(temporary, fresh.destination);
				// Selection revision is also in persistent cache identity, even if clearing old cache files fails.
				await invalidateOpenFOAMDetection();
				return active;
			} finally {
				await rm(temporary, { force: true }).catch(() => {});
			}
		} catch (error) {
			await writeFile(
				join(attempt, "failure.json"),
				JSON.stringify({ error: error instanceof Error ? error.message : String(error), planDigest: plan.digest }),
				{ mode: 0o600 },
			);
			throw error;
		}
	}, signal);
}
