import { expect, spyOn, test } from "bun:test";
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import * as builder from "../../../scripts/native-supervisor";
import { fileHash } from "../../../scripts/native-opentui";
import { ZIG_HOSTS } from "../../../scripts/native-opentui-manifest";

const root = resolve(import.meta.dir, "../../..");
const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
interface CompilerSpawn {
	pid: number;
	executable: string;
	staging: string;
	lock: string;
	directory: string;
	output: string;
}
function api() {
	expect(builder.prepareSupervisorBuildLifecycleTest, "missing real-compiler lifecycle entry").toBeFunction();
	return builder.prepareSupervisorBuildLifecycleTest;
}
async function deadline<T>(operation: Promise<T>, milliseconds: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([operation, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Compiler fixture deadline expired")), milliseconds);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}
async function exists(path: string) {
	try { await lstat(path); return true; }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
async function processState(pid: number) {
	try {
		const text = await readFile(`/proc/${pid}/stat`, "utf8");
		const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
		return { state: fields[0], group: Number(fields[2]), start: fields[19] };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}
async function compilerStopped(event: CompilerSpawn) {
	const end = performance.now() + 1000;
	for (;;) {
		const state = await processState(event.pid);
		if (state?.state === "T") {
			expect(state.group).toBe(event.pid);
			const [expected, actual] = await Promise.all([stat(event.executable), stat(`/proc/${event.pid}/exe`)]);
			expect([actual.dev, actual.ino]).toEqual([expected.dev, expected.ino]);
			return state;
		}
		if (!state || performance.now() >= end) throw new Error("Actual pinned compiler did not reach stopped barrier");
		await Bun.sleep(5);
	}
}
async function privateCache() {
	const workspace = await mkdtemp(join(tmpdir(), "aerotui-compiler-lifecycle-"));
	const cache = join(workspace, "cache");
	await mkdir(cache, { mode: 0o700 });
	await mkdir(join(cache, "downloads"), { mode: 0o700 });
	const spec = ZIG_HOSTS["linux-x64"];
	const archive = join(root, "node_modules/.cache/aerotui-native/downloads", spec.sha256);
	expect(await fileHash(archive), "verified compiler archive must already be cached; no test download").toBe(spec.sha256);
	await copyFile(archive, join(cache, "downloads", spec.sha256));
	return { workspace, cache };
}
function assertGroupGone(pid: number, kill = process.kill.bind(process)) {
	try { kill(-pid, 0); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
		throw error;
	}
	throw new Error(`Compiler group ${pid} still exists`);
}

linux("compiler lifecycle pre-abort rejects exact reason before private-cache access", async () => {
	const prepare = api(), reason = Object.freeze({ kind: "pre-abort compiler fixture" });
	await expect(prepare("bun-linux-x64", { cacheDirectory: "/must-not-access-pre-aborted-cache",
		signal: AbortSignal.abort(reason), onCompilerSpawn() { throw new Error("must not spawn"); } }))
		.rejects.toBe(reason);
});

linux("compiler lifecycle refuses a symlinked private test cache", async () => {
	const prepare = api();
	const workspace = await mkdtemp(join(tmpdir(), "aerotui-compiler-cache-"));
	let accepted = false;
	try {
		const cache = join(workspace, "cache");
		await mkdir(cache, { mode: 0o700 });
		const alias = join(workspace, "alias");
		await symlink(cache, alias);
		await expect(prepare("bun-linux-x64", { cacheDirectory: alias,
			onCompilerSpawn() { throw new Error("must not spawn"); } })).rejects.toThrow(/private.*cache|cache.*private/i);
		expect(await exists(cache)).toBe(true);
		accepted = true;
	} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
}, 10000);

for (const mode of ["cancel", "concurrent", "observer", "observer-then-cancel",
	"cancel-then-observer", "unproved-cleanup"] as const) {
	linux(`actual pinned compiler ${mode} preserves staging and lock ownership`, async () => {
		const prepare = api();
		if (mode === "unproved-cleanup") {
			expect(builder.SupervisorBuildCleanupError, "missing retained build-cleanup error").toBeFunction();
		}
		const { workspace, cache } = await privateCache();
		const controller = new AbortController();
		const reason = Object.freeze({ kind: `actual compiler ${mode}` });
		const ready = Promise.withResolvers<CompilerSpawn>();
		const rawKill = process.kill.bind(process);
		let event: CompilerSpawn | undefined;
		let accepted = false;
		let probe: ReturnType<typeof spyOn> | undefined;
		const observerError = new Error("finite compiler observer failure");
		const unrelated = Bun.spawn(["/usr/bin/sleep", "20"], { stdin: "ignore", stdout: "ignore", stderr: "ignore",
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
				TMPDIR: workspace, AEROTUI_HOME: workspace } });
		const operation = prepare("bun-linux-x64", { cacheDirectory: cache, signal: controller.signal,
			onCompilerSpawn(value: CompilerSpawn) {
				event = value;
				rawKill(-value.pid, "SIGSTOP");
				ready.resolve(value);
				if (mode === "cancel-then-observer") controller.abort(reason);
				if (mode === "observer" || mode === "observer-then-cancel" || mode === "cancel-then-observer") {
					throw observerError;
				}
			} });
		const outcome = operation.then(artifact => ({ artifact, error: null }),
			(error: unknown) => ({ artifact: null, error }));
		try {
			const observed = await deadline(Promise.race([ready.promise, outcome.then(() => {
				throw new Error("Build finished before actual compiler barrier");
			})]), 10000);
			if (mode !== "observer") {
				const stopped = await compilerStopped(observed);
				expect(await exists(observed.staging)).toBe(true);
				expect(await exists(observed.lock)).toBe(true);
				expect(await exists(observed.directory)).toBe(false);
				if (mode === "concurrent") {
					await expect(prepare("bun-linux-x64", { cacheDirectory: cache,
						onCompilerSpawn() { throw new Error("second compiler must not launch"); } })).rejects.toMatchObject({ code: "EEXIST" });
					expect(await exists(observed.lock)).toBe(true);
					expect((await processState(observed.pid))?.start).toBe(stopped.start);
				}
				if (mode === "unproved-cleanup") {
					// Refuse only the empty-group probe, not TERM/KILL. This models
					// unavailable settlement evidence, not kernel permission denial.
					probe = spyOn(process, "kill").mockImplementation((pid, signal) => {
						if (pid === -observed.pid && signal === 0) return true;
						return rawKill(pid, signal);
					});
				}
				controller.abort(reason);
			}
			const result = await deadline(outcome, 7000);
			probe?.mockRestore(); probe = undefined;
			expect(result.artifact).toBeNull();
			expect(await processState(observed.pid)).toBeNull();
			assertGroupGone(observed.pid, rawKill);
			expect(unrelated.exitCode).toBeNull();
			if (mode === "unproved-cleanup") {
				expect(await exists(observed.staging)).toBe(true);
				expect(await exists(observed.lock)).toBe(true);
				expect(result.error).toBeInstanceOf(builder.SupervisorBuildCleanupError);
			} else {
				expect(result.error).toBe(mode === "observer" || mode === "observer-then-cancel" ? observerError : reason);
				expect(await exists(observed.staging)).toBe(false);
				expect(await exists(observed.lock)).toBe(false);
			}
			expect(await exists(observed.directory)).toBe(false);
			console.log(JSON.stringify({ actualCompilerLifecycle: mode, event: observed, helperGroupGone: true,
				preservedReason: result.error === reason, retainedPaths: mode === "unproved-cleanup",
				unrelatedSentinelSurvived: true, productionCacheUsed: false }));
			accepted = true;
		} finally {
			probe?.mockRestore();
			controller.abort(reason);
			if (event && await processState(event.pid)) {
				try { rawKill(-event.pid, "SIGKILL"); } catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
				}
			}
			await deadline(outcome, 7000);
			if (event) assertGroupGone(event.pid, rawKill);
			unrelated.kill("SIGKILL");
			await deadline(unrelated.exited, 3000);
			// Retained fixture paths are removed only by this independent owner
			// after the actual compiler group has been proved absent above.
			if (accepted) await rm(workspace, { recursive: true, force: true });
		}
	}, 30000);
}
