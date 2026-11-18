/** Explicit build-time preparation; importing does not build or download. */
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileHash, NativeCommandCancelledError, NativeCommandCleanupError, prepareZig, run, sha256 } from "./native-opentui";
import { ZIG_HOSTS, ZIG_VERSION } from "./native-opentui-manifest";
import { SUPERVISOR_ABI, SUPERVISOR_FLAGS, SUPERVISOR_LIMITS, SUPERVISOR_TARGETS } from "./native-supervisor-manifest";

const ROOT = resolve(import.meta.dir, "..");
const CACHE = join(ROOT, "node_modules/.cache/aerotui-native");
type Target = keyof typeof SUPERVISOR_TARGETS;
function targetSpec(target: string) {
	if (!Object.hasOwn(SUPERVISOR_TARGETS, target)) throw new Error(`Unsupported supervisor target: ${target}`);
	return SUPERVISOR_TARGETS[target as Target];
}
export function supervisorRecipe(target: string, sourceSha256: string) {
	const spec = targetSpec(target);
	const host = ZIG_HOSTS[`${process.platform}-${process.arch}` as keyof typeof ZIG_HOSTS];
	if (!host || !/^[a-f0-9]{64}$/.test(sourceSha256)) throw new Error("Invalid supervisor source/compiler identity");
	return {
		format: 1, abi: SUPERVISOR_ABI, sourceSha256, target: spec.zig,
		compiler: { version: ZIG_VERSION, ...host }, flags: SUPERVISOR_FLAGS, limits: SUPERVISOR_LIMITS,
	};
}
const PREEXEC_FAULTS = {
	"stdin-dup2": 1, "stdout-dup2": 2, "stderr-dup2": 3, "error-dup2": 4,
	cloexec: 5, "fallback-getrlimit": 6, "signal-mask": 7, "fallback-success": 8,
	"report-normal": 9, "report-eintr-short": 10, "report-zero": 11,
	"report-partial-refusal": 12, "report-readerless": 13,
} as const;
const PREEXEC_SHIM = "src/__tests__/fixtures/native-supervisor-preexec-faults.h";
const PREEXEC_REPORTER = "src/__tests__/fixtures/native-supervisor-preexec-report.c";
function preexecFault(name: string) {
	if (!Object.hasOwn(PREEXEC_FAULTS, name)) throw new Error(`Unsupported pre-exec test fault: ${name}`);
	return { name, selector: PREEXEC_FAULTS[name as keyof typeof PREEXEC_FAULTS] };
}
const OWNERSHIP_FAULTS = {
	"proc-open-denied": 1, "proc-read-denied": 2, "pidfd-open-denied": 3,
	"pidfd-open-esrch-once": 4, "pidfd-open-eintr-once": 5, "signal-term-denied": 6,
} as const;
const OWNERSHIP_SHIM = "src/__tests__/fixtures/native-supervisor-ownership-faults.h";
const OWNERSHIP_WRAPPER = "src/__tests__/fixtures/native-supervisor-ownership-primitive.c";
function ownershipFault(name: string) {
	if (!Object.hasOwn(OWNERSHIP_FAULTS, name)) throw new Error(`Unsupported ownership primitive fault: ${name}`);
	return { name, selector: OWNERSHIP_FAULTS[name as keyof typeof OWNERSHIP_FAULTS] };
}
export function supervisorOwnershipFaultRecipe(target: string, sourceSha256: string, shimSha256: string, fault: string) {
	if (!/^[a-f0-9]{64}$/.test(shimSha256)) throw new Error("Invalid ownership primitive shim identity");
	return { ...supervisorRecipe(target, sourceSha256), purpose: "test-only-ownership-primitive",
		ownershipShimSha256: shimSha256, ownershipFault: ownershipFault(fault) };
}
export function supervisorPreexecRecipe(target: string, sourceSha256: string, shimSha256: string, fault: string) {
	if (!/^[a-f0-9]{64}$/.test(shimSha256)) throw new Error("Invalid pre-exec test shim identity");
	return { ...supervisorRecipe(target, sourceSha256), purpose: "test-only-preexec",
		shimSha256, fault: preexecFault(fault) };
}
const EXEC_COLLISION_CASES = {
	"clean-exit7": 1, "exec-enoent": 2, "exec-eacces": 3, "stop-enoent": 4, "stop-eacces": 5,
	"timeout-enoent": 6, "timeout-eacces": 7, "partial-report": 8, "oversized-first": 9,
	"oversized-split": 10, "late-cleanup": 11, "drain-expiry": 12, "setup-mask-stop": 13,
	"setup-mask-timeout": 14, "setup-mask-normal": 15, "report-zero": 16,
} as const;
const EXEC_COLLISION_WRAPPER = "src/__tests__/fixtures/native-supervisor-exec-collision.c";
const EXEC_COLLISION_OWNER = "src/__tests__/fixtures/native-supervisor-exec-collision-owner.c";
const EXEC_COLLISION_STATE = "src/__tests__/fixtures/native-supervisor-exec-collision-state.c";
const CALLER_READY_ONLY = "src/__tests__/fixtures/native-supervisor-caller-ready-only.c";
type ExecCollisionTest = { kind: "helper"; caseName: string } | { kind: "owner" } | { kind: "state" };
function execCollisionCase(name: string) {
	if (!Object.hasOwn(EXEC_COLLISION_CASES, name)) throw new Error(`Unsupported exec collision test case: ${name}`);
	return { name, selector: EXEC_COLLISION_CASES[name as keyof typeof EXEC_COLLISION_CASES] };
}
function validateCollisionIdentity(hash: string) {
	if (hash.length !== 64 || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid exec collision source identity");
}
export function supervisorExecCollisionRecipe(target: string, wrapperSha256: string, mainSha256: string, caseName: string) {
	validateCollisionIdentity(wrapperSha256);
	validateCollisionIdentity(mainSha256);
	return { ...supervisorRecipe(target, wrapperSha256), purpose: "test-only-exec-collision",
		includedMainSha256: mainSha256, collisionCase: execCollisionCase(caseName) };
}
export function supervisorExecCollisionOwnerRecipe(target: string, ownerSha256: string, fixtureSha256: string) {
	validateCollisionIdentity(ownerSha256);
	validateCollisionIdentity(fixtureSha256);
	return { ...supervisorRecipe(target, ownerSha256), purpose: "test-only-exec-collision-owner",
		includedFixtureSha256: fixtureSha256 };
}
export function supervisorExecCollisionStateRecipe(target: string, stateSha256: string, mainSha256: string) {
	validateCollisionIdentity(stateSha256);
	validateCollisionIdentity(mainSha256);
	return { ...supervisorRecipe(target, stateSha256), purpose: "test-only-exec-collision-state",
		includedMainSha256: mainSha256 };
}
export function supervisorCallerReadyOnlyRecipe(target: string, sourceSha256: string) {
	if (sourceSha256.length !== 64 || !/^[a-f0-9]{64}$/.test(sourceSha256)) {
		throw new Error("Invalid caller ready-only source identity");
	}
	return { ...supervisorRecipe(target, sourceSha256), purpose: "test-only-caller-ready-only" };
}
export function validateSupervisorElf(bytes: Uint8Array, target: string): void {
	const spec = targetSpec(target), data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 64 || bytes[0] !== 127 || bytes[1] !== 69 || bytes[2] !== 76 || bytes[3] !== 70
		|| bytes[4] !== 2 || bytes[5] !== 1 || bytes[6] !== 1 || data.getUint16(18, true) !== spec.machine
		|| data.getUint16(16, true) !== 2 || data.getUint32(20, true) !== 1 || data.getUint16(52, true) !== 64) {
		throw new Error("Invalid supervisor ELF architecture/header");
	}
	const offset = data.getBigUint64(32, true), count = data.getUint16(56, true), size = data.getUint16(54, true);
	if (size !== 56 || count === 0 || offset < 64n || offset + BigInt(count * size) > BigInt(bytes.length)) {
		throw new Error("Invalid supervisor ELF program header bounds");
	}
	let load = false;
	for (let i = 0; i < count; i++) {
		const p = Number(offset) + i * size, type = data.getUint32(p, true);
		if (type === 3) throw new Error("Supervisor ELF contains an interpreter");
		// A static helper has no dynamic segment, including DT_NEEDED.
		if (type === 2) throw new Error("Supervisor ELF contains dynamic dependencies");
		const fileOffset = data.getBigUint64(p + 8, true), fileSize = data.getBigUint64(p + 32, true);
		if (fileOffset + fileSize > BigInt(bytes.length)) throw new Error("Invalid ELF segment bounds");
		if (type === 1) load = true;
	}
	if (!load) throw new Error("Supervisor ELF lacks a load segment");
}
export interface SupervisorArtifact { executable: string; key: string; sha256: string; target: string }
export interface SupervisorCompilerSpawn {
	pid: number;
	executable: string;
	staging: string;
	lock: string;
	directory: string;
	output: string;
}
interface BuildLifecycleTestOptions {
	cacheDirectory: string;
	signal?: AbortSignal;
	onCompilerSpawn: (event: SupervisorCompilerSpawn) => void;
}
export class SupervisorBuildCleanupError extends Error {
	constructor(readonly staging: string | undefined, readonly lock: string, cause: unknown,
		readonly originalReason?: unknown) {
		super(`Supervisor build cleanup unproved; retain staging ${staging ?? "(not created)"} and lock ${lock}`, { cause });
		this.name = "SupervisorBuildCleanupError";
	}
}
async function prepare(target: string, fixture: boolean, signal?: AbortSignal, fault?: string,
	lifecycle?: BuildLifecycleTestOptions, ownershipTest?: "kernel" | "family" | "quarantine",
	primitiveFault?: string, caseOwnerTest = false, collision?: ExecCollisionTest,
	callerReadyOnly = false): Promise<SupervisorArtifact> {
	signal?.throwIfAborted();
	targetSpec(target);
	if (callerReadyOnly && (fixture || fault !== undefined || lifecycle || ownershipTest
		|| primitiveFault !== undefined || caseOwnerTest || collision)) {
		throw new Error("Conflicting supervisor test purposes");
	}
	if (collision) {
		if (fixture || fault !== undefined || lifecycle || ownershipTest || primitiveFault !== undefined || caseOwnerTest) {
			throw new Error("Conflicting supervisor test purposes");
		}
		if (collision.kind === "helper") execCollisionCase(collision.caseName);
	}
	if (fault !== undefined) preexecFault(fault);
	if (primitiveFault !== undefined) {
		ownershipFault(primitiveFault);
		if (fixture || fault !== undefined || lifecycle || ownershipTest) throw new Error("Conflicting supervisor test purposes");
	}
	const source = callerReadyOnly ? CALLER_READY_ONLY : collision ? (collision.kind === "helper" ? EXEC_COLLISION_WRAPPER
		: collision.kind === "state" ? EXEC_COLLISION_STATE : EXEC_COLLISION_OWNER)
		: caseOwnerTest ? "src/__tests__/fixtures/native-supervisor-case-owner.c"
		: ownershipTest ? `src/__tests__/fixtures/native-supervisor-ownership-${ownershipTest}.c`
		: `native/xfoil-supervisor/${fixture ? "fixture" : "main"}.c`;
	const sourceSha256 = await fileHash(join(ROOT, source));
	const base = callerReadyOnly ? supervisorCallerReadyOnlyRecipe(target, sourceSha256) : collision ? (collision.kind === "helper"
		? supervisorExecCollisionRecipe(target, sourceSha256, await fileHash(join(ROOT, "native/xfoil-supervisor/main.c")), collision.caseName)
		: collision.kind === "state"
		? supervisorExecCollisionStateRecipe(target, sourceSha256, await fileHash(join(ROOT, "native/xfoil-supervisor/main.c")))
		: supervisorExecCollisionOwnerRecipe(target, sourceSha256, await fileHash(join(ROOT, "native/xfoil-supervisor/fixture.c"))))
		: primitiveFault !== undefined ? supervisorOwnershipFaultRecipe(target, sourceSha256,
		await fileHash(join(ROOT, OWNERSHIP_SHIM)), primitiveFault)
		: fault === undefined ? supervisorRecipe(target, sourceSha256)
		: supervisorPreexecRecipe(target, sourceSha256, await fileHash(join(ROOT, PREEXEC_SHIM)), fault);
	const reporter = fault !== undefined && preexecFault(fault).selector >= 9;
	const recipe = { ...base,
		builderSha256: await fileHash(import.meta.path),
		resolverSha256: await fileHash(join(ROOT, "scripts/native-opentui.ts")),
		manifestSha256: await fileHash(join(ROOT, "scripts/native-supervisor-manifest.ts")), fixture,
		...(reporter ? { reporterSha256: await fileHash(join(ROOT, PREEXEC_REPORTER)) } : {}),
		...(lifecycle ? { purpose: "test-only-build-lifecycle" } : {}),
		...(caseOwnerTest ? { purpose: "test-only-case-owner",
			includedFixtureSha256: await fileHash(join(ROOT, "native/xfoil-supervisor/fixture.c")) } : {}),
		...(ownershipTest ? { purpose: `test-only-ownership-${ownershipTest}`,
			ownershipSourceSha256: await fileHash(join(ROOT,
				`native/xfoil-supervisor/${ownershipTest === "family" ? "fixture" : "main"}.c`)) } : {}),
		...(primitiveFault !== undefined ? { ownershipWrapperSha256: await fileHash(join(ROOT, OWNERSHIP_WRAPPER)) } : {}) };
	const key = sha256(JSON.stringify(recipe));
	const cache = lifecycle?.cacheDirectory ?? CACHE;
	await mkdir(cache, { recursive: true });
	if ((await lstat(cache)).isSymbolicLink()) throw new Error("Unsafe native build cache");
	const purpose = callerReadyOnly ? "supervisor-caller-ready-only-test" : collision ? (collision.kind === "helper" ? "supervisor-exec-collision-test"
		: collision.kind === "state" ? "supervisor-exec-collision-state-test" : "supervisor-exec-collision-owner-test")
		: caseOwnerTest ? "supervisor-case-owner-test"
		: primitiveFault !== undefined ? "supervisor-ownership-primitive-test"
		: ownershipTest ? `supervisor-ownership-${ownershipTest}-test` : lifecycle ? "supervisor-build-lifecycle-test"
		: fault === undefined ? (fixture ? "supervisor-fixture" : "supervisor") : "supervisor-preexec-test";
	const directory = join(cache, `${purpose}-${target}-${key}`);
	const executable = join(directory, "helper");
	async function cached(): Promise<SupervisorArtifact | null> {
		try {
			for (const path of [directory, executable, join(directory, "manifest.json")]) {
				if ((await lstat(path)).isSymbolicLink()) return null;
			}
			const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
			const bytes = await readFile(executable);
			validateSupervisorElf(bytes, target);
			if (manifest.key !== key || JSON.stringify(manifest.recipe) !== JSON.stringify(recipe)
				|| manifest.sha256 !== sha256(bytes)) return null;
			return { executable, key, sha256: manifest.sha256, target };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
			throw error;
		}
	}
	const found = await cached();
	signal?.throwIfAborted();
	if (found) return found;
	const lock = `${directory}.lock`;
	await mkdir(lock); // Never steal another build's lock.
	let staging: string | undefined;
	let cleanupUnproved = false;
	try {
		staging = await mkdtemp(join(cache, ".supervisor-building-"));
		const compilerStaging = staging;
		const zig = await prepareZig(cache, staging, signal);
		const result = join(staging, "result");
		await mkdir(result);
		const output = join(result, "helper");
		const testFlags = collision ? (collision.kind === "helper"
			? [`-DAEROTUI_EXEC_COLLISION_CASE=${execCollisionCase(collision.caseName).selector}`] : [])
			: primitiveFault !== undefined ? [`-DAEROTUI_OWNERSHIP_FAULT=${ownershipFault(primitiveFault).selector}`]
			: fault === undefined ? [] : [
			"-include", PREEXEC_SHIM, `-DAEROTUI_PREEXEC_FAULT=${preexecFault(fault).selector}`,
		];
		await run([zig, "cc", "-target", recipe.target, ...recipe.flags.map(flag =>
			flag.replace("-prefix-map=.=.", `-prefix-map=${ROOT}=.`)), ...testFlags,
			primitiveFault !== undefined ? OWNERSHIP_WRAPPER : reporter ? PREEXEC_REPORTER : source, "-o", output], ROOT, signal, 120_000,
			lifecycle ? pid => lifecycle.onCompilerSpawn({
				pid, executable: zig, staging: compilerStaging, lock, directory, output,
			}) : undefined);
		signal?.throwIfAborted();
		validateSupervisorElf(await readFile(output), target);
		await chmod(output, 0o700);
		const hash = await fileHash(output);
		await writeFile(join(result, "manifest.json"), JSON.stringify({ key, recipe, sha256: hash }, null, 2) + "\n");
		signal?.throwIfAborted();
		await rm(directory, { recursive: true, force: true });
		await rename(result, directory);
		signal?.throwIfAborted();
		return { executable, key, sha256: hash, target };
	} catch (error) {
		if (error instanceof NativeCommandCleanupError) {
			cleanupUnproved = true;
			throw new SupervisorBuildCleanupError(staging, lock, error, signal?.aborted ? signal.reason : undefined);
		}
		if (error instanceof NativeCommandCancelledError) throw error.reason;
		throw error;
	} finally {
		if (!cleanupUnproved) {
			try {
				if (staging) await rm(staging, { recursive: true, force: true });
				await rm(lock, { recursive: true, force: true });
			} catch (error) {
				throw new SupervisorBuildCleanupError(staging, lock, error, signal?.aborted ? signal.reason : undefined);
			}
		}
	}
}
export const prepareSupervisor = (target: string, signal?: AbortSignal) => prepare(target, false, signal);
export const prepareSupervisorFixture = async (target: string, signal?: AbortSignal) => (await prepare(target, true, signal)).executable;
/** Development-only fault build. Not reachable through the production preparation CLI. */
export const prepareSupervisorPreexecFault = (target: string, fault: string, signal?: AbortSignal) =>
	prepare(target, false, signal, fault);
/** Internal syscall-substituted invariant binary, never the production helper. */
export const prepareSupervisorOwnershipKernelTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, "kernel");
/** Finite family fixture plus independent outer subreaper; not an embedded asset. */
export const prepareSupervisorOwnershipFamilyTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, "family");
/** Fixed KILL-refusal fault binary, never reachable through the preparation CLI. */
export const prepareSupervisorOwnershipQuarantineTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, "quarantine");
/** Fixed independent fixture-process owner; no production CLI selector. */
export const prepareSupervisorCaseOwnerTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, undefined, undefined, true);
/** Fixed exec-report collision helper; never reachable through the production CLI. */
export const prepareSupervisorExecCollisionTest = (target: string, caseName: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, undefined, undefined, false, { kind: "helper", caseName });
/** Independent finite collision owner, with no compile-time case selector. */
export const prepareSupervisorExecCollisionOwnerTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, undefined, undefined, false, { kind: "owner" });
/** Fixed no-fork state-component controls; no runtime or compiler selector. */
export const prepareSupervisorExecCollisionStateTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, undefined, undefined, false, { kind: "state" });
/** Standalone ready-only responder; fixed test purpose, never a production CLI option. */
export const prepareSupervisorCallerReadyOnlyTest = (target: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, undefined, undefined, false, undefined, true);
/** Fixed parent-primitive faults; no selector is exposed through the production CLI. */
export const prepareSupervisorOwnershipFaultTest = (target: string, fault: string, signal?: AbortSignal) =>
	prepare(target, false, signal, undefined, undefined, undefined, fault);
/** Test-owned private cache and spawn barrier; never a production CLI option. */
export async function prepareSupervisorBuildLifecycleTest(target: string, options: BuildLifecycleTestOptions) {
	options.signal?.throwIfAborted();
	if (typeof options.cacheDirectory !== "string" || resolve(options.cacheDirectory) !== options.cacheDirectory
		|| typeof options.onCompilerSpawn !== "function" || !process.getuid) throw new Error("Invalid private build test cache");
	const info = await lstat(options.cacheDirectory);
	if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid()) {
		throw new Error("Unsafe private build test cache");
	}
	return prepare(target, false, options.signal, undefined, options);
}
export async function supervisorMain(args = Bun.argv.slice(2)): Promise<void> {
	const controller = new AbortController();
	const stop = () => controller.abort(new Error("Supervisor preparation cancelled"));
	process.once("SIGINT", stop); process.once("SIGTERM", stop); process.once("SIGHUP", stop);
	try {
		const { values } = parseArgs({ args, options: { target: { type: "string", default: `bun-${process.platform}-${process.arch}` } } });
		console.log(JSON.stringify(await prepareSupervisor(values.target!, controller.signal)));
	} catch (error) {
		console.error(`[supervisor] ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = controller.signal.aborted ? 130 : 1;
	} finally {
		process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop); process.removeListener("SIGHUP", stop);
	}
}
if (import.meta.main) await supervisorMain();
