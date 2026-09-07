import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCfdRuntimeAuditTrace } from "../../integrations/cfd/qualification/runtime-audit";
import { runCommandTreeArgv } from "../../integrations/process-runner";

const enabled = process.env.AEROTUI_RUN_CFD_RUNTIME_INTEGRATION === "1" && process.platform === "linux" && process.arch === "x64";
const source = resolve(import.meta.dir, "../../../scripts/cfd/runtime-capture/audit.c");
const supervisor = resolve(source, "../supervise.py");
let root = "";
let observer = "";
let executable = "";
let plugin = "";
let captureIndex = 0;

async function capture(mode = "normal", options: { binary?: string; audit?: string; signal?: AbortSignal; limit?: number } = {}) {
	const tracePath = join(root, `runtime-${captureIndex++}.trace`);
	const result = await runCommandTreeArgv({
		args: ["python3", supervisor, "--observer", options.audit ?? observer, "--trace", tracePath,
			"--max-trace-bytes", String(options.limit ?? 16 * 1024 * 1024), "--", options.binary ?? executable, plugin, mode, tracePath],
		env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" },
		timeout: 5000, killGraceMs: 100, maxOutputBytes: 64 * 1024, stdin: "ignore", signal: options.signal,
	});
	return { result, trace: await readFile(tracePath), tracePath };
}

async function compile(args: string[]): Promise<void> {
	const compiler = Bun.which("cc");
	if (!compiler) throw new Error("The opt-in runtime transport test requires a C compiler");
	const result = await runCommandTreeArgv({ args: [compiler, ...args], timeout: 30_000, maxOutputBytes: 64 * 1024, stdin: "ignore" });
	if (!result.success) throw new Error(`Native fixture compilation failed: ${result.stderr}`);
}

function processExists(pid: number): boolean {
	try { process.kill(pid, 0); return true; } catch { return false; }
}
function tracePid(bytes: Uint8Array): number {
	return Number(new TextDecoder().decode(bytes).split("\n")[0].split("\t")[2]);
}

describe.skipIf(!enabled)("Linux x64 CFD runtime notification transport (diagnostic only)", () => {
	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "aerotui runtime-µ-"));
		observer = join(root, "observer.so");
		executable = join(root, "solver");
		plugin = join(root, "late-plugin.so");
		await writeFile(join(root, "plugin.c"), "int answer(void) { return 42; }\n");
		await writeFile(join(root, "parent-death.py"), `import ctypes, importlib.util, os, pathlib, signal, subprocess, sys, time
supervisor, observer, solver, plugin, trace, phase = sys.argv[1:]
marker = trace + '.bootstrap'
if phase == 'child-bootstrap':
    spec = importlib.util.spec_from_file_location('capture', supervisor)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    original = module.ptrace
    def gate(request, *args):
        if request == module.TRACEME:
            pathlib.Path(marker).write_text('protected-before-ptrace')
            while True: time.sleep(1)
        return original(request, *args)
    module.ptrace = gate
    sys.argv = [supervisor, '--observer', observer, '--trace', trace, '--', solver, plugin, 'hang']
    sys.exit(module.main())
if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0): raise RuntimeError('subreaper setup failed')
command = [sys.executable, supervisor, '--observer', observer, '--trace', trace, '--', solver, plugin, 'hang']
if phase == 'bootstrap': command = [sys.executable, __file__, supervisor, observer, solver, plugin, trace, 'child-bootstrap']
process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
child = None
try:
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        if pathlib.Path(trace).exists():
            content = pathlib.Path(trace).read_text()
            if '\\n' in content: child = int(content.split('\\n')[0].split('\\t')[2])
            ready = pathlib.Path(marker).exists() if phase == 'bootstrap' else 'PREINIT' in content
            if child and ready: break
        if process.poll() is not None: raise RuntimeError('supervisor exited before gate')
        time.sleep(.01)
    else: raise RuntimeError('startup gate timed out')
    process.kill()  # Only the supervisor; the solver must die via ownership.
    process.communicate(timeout=2)
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        waited, status = os.waitpid(child, os.WNOHANG)
        if waited:
            child = None
            if not os.WIFSIGNALED(status) or os.WTERMSIG(status) != signal.SIGKILL: raise RuntimeError('unexpected child exit')
            print('owned child killed and reaped'); break
        time.sleep(.01)
    else: raise RuntimeError('solver survived supervisor death')
finally:
    if process.poll() is None: process.kill(); process.wait()
    if child is not None:
        try: os.kill(child, signal.SIGKILL); os.waitpid(child, 0)
        except (ProcessLookupError, ChildProcessError): pass
`);
		await writeFile(join(root, "solver.c"), `#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <linux/sched.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <unistd.h>
static const char *finalizer_path;
static void *load(const char *path) {
    void *module = dlopen(path, RTLD_NOW);
    if (!module) return 0;
    int (*answer)(void) = (int (*)(void))dlsym(module, "answer");
    if (!answer) return 0;
    printf("answer=%d\\n", answer());
    return module;
}
__attribute__((destructor)) static void finalize(void) {
    if (finalizer_path) { void *module = load(finalizer_path); if (module) dlclose(module); }
}
static void handled(int number) { (void)number; if (write(1, "signal\\n", 7) != 7) _exit(19); }
int main(int argc, char **argv) {
    if (argc < 3) return 2;
    struct rlimit core_limit = {0, 0};
    if (setrlimit(RLIMIT_CORE, &core_limit)) return 20;
    const char *mode = argv[2];
    if (!strcmp(mode, "finalizer")) { finalizer_path = argv[1]; return 0; }
    void *module = load(argv[1]);
    if (!module) return 3;
    if (!strcmp(mode, "object-limit")) {
        if (dlclose(module)) return 22;
        for (int i = 0; i < 512; i++) {
            module = load(argv[1]);
            if (!module || dlclose(module)) return 23;
        }
        return 0;
    }
    if (!strcmp(mode, "reuse-descriptors")) {
        char key[64], target[4096], output[4096];
        for (int fd = 3; fd < 1024; fd++) {
            snprintf(key, sizeof(key), "/proc/self/fd/%d", fd);
            ssize_t n = readlink(key, target, sizeof(target) - 1);
            if (n >= 0) { target[n] = 0; if (argc > 3 && !strcmp(target, argv[3])) return 11; }
        }
        close_range(3, ~0U, 0);
        snprintf(output, sizeof(output), "%s.student-output", argv[1]);
        int replacement = open(output, O_WRONLY | O_CREAT | O_TRUNC, 0600);
        if (replacement != 3) return 12;
        for (int fd = 4; fd < 64; fd++) if (dup2(replacement, fd) != fd) return 13;
        if (write(4, "student output\\n", 15) != 15) return 14;
    }
    if (!strcmp(mode, "bad-pointer")) syscall(SYS_getpid, 0x4145524f54554931ULL, (void *)1, 64);
    if (!strcmp(mode, "bad-length")) syscall(SYS_getpid, 0x4145524f54554931ULL, "END", 8449);
    if (!strcmp(mode, "bad-event")) syscall(SYS_getpid, 0x4145524f54554931ULL, "OPEN\\tbad", 8);
    if (!strcmp(mode, "partial-read")) {
        long page = sysconf(_SC_PAGESIZE);
        char *memory = mmap(0, (size_t)page * 2, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
        if (memory == MAP_FAILED || mprotect(memory + page, (size_t)page, PROT_NONE)) return 21;
        memcpy(memory + page - 8, "ENDxxxxx", 8);
        syscall(SYS_getpid, 0x4145524f54554931ULL, memory + page - 8, 16);
    }
    if (!strcmp(mode, "handled-signal")) { signal(SIGUSR1, handled); fflush(stdout); raise(SIGUSR1); }
    if (!strcmp(mode, "signal-exit")) { fflush(stdout); raise(SIGTERM); }
    if (!strcmp(mode, "signal-pipe")) { fflush(stdout); raise(SIGPIPE); puts("signal wrongly ignored"); }
    if (!strcmp(mode, "signal-xfsz")) { fflush(stdout); raise(SIGXFSZ); puts("signal wrongly ignored"); }
    if (!strcmp(mode, "stop")) raise(SIGSTOP);
    if (!strcmp(mode, "fork") || !strcmp(mode, "clone-untraced") || !strcmp(mode, "clone3")) {
        long child = !strcmp(mode, "fork") ? fork() : !strcmp(mode, "clone3") ? syscall(SYS_clone3, 0, 0)
            : syscall(SYS_clone, SIGCHLD | CLONE_UNTRACED, 0, 0, 0, 0);
        if (child == 0) { puts("escaped child"); _exit(0); }
    }
    if (!strcmp(mode, "re-exec")) execl("/bin/true", "true", (char *)0);
    if (!strcmp(mode, "immediate-exit")) _exit(0);
    if (!strcmp(mode, "hang")) { fflush(stdout); for (;;) pause(); }
    return dlclose(module) == 0 ? 0 : 5;
}
`);
		await compile(["-O2", "-fPIC", "-shared", "-nostdlib", "-fno-builtin", "-fno-stack-protector", "-Wl,-z,defs", "-Wall", "-Wextra", "-Werror", source, "-o", observer]);
		await compile(["-shared", "-fPIC", join(root, "plugin.c"), "-o", plugin]);
		for (const [name, flags] of [["solver", []], ["solver-non-pie", ["-no-pie"]],
			["solver-unusual", ["-no-pie", "-Wl,-Ttext-segment=0x600000"]]] as const) {
			await compile([...flags, join(root, "solver.c"), "-ldl", "-o", join(root, name)]);
		}
	}, 30_000);

	afterAll(async () => {
		if (process.env.AEROTUI_RETAIN_CFD_RUNTIME_EVIDENCE === "1") console.info(`Retained native runtime fixtures: ${root}`);
		else if (root) await rm(root, { recursive: true, force: true });
	});

	test.each(["solver", "solver-non-pie", "solver-unusual"])("captures actual loader callbacks for %s, including a late library", async (name) => {
		const { result, trace } = await capture("normal", { binary: join(root, name) });
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("answer=42\n");
		expect(result.stderr).toBe("");
		const parsed = parseCfdRuntimeAuditTrace(trace);
		expect(parsed.executionVerified).toBe(false);
		const preinit = parsed.notifications.find(({ kind }) => kind === "PREINIT");
		const late = parsed.notifications.find((event) => event.kind === "OPEN" && event.path === plugin);
		expect(late?.sequence).toBeGreaterThan(preinit!.sequence);
		expect(processExists(parsed.processId)).toBe(false);
	});

	test("observer cannot overwrite output through application-reused descriptors", async () => {
		const { result, trace } = await capture("reuse-descriptors");
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("answer=42\n");
		expect(await readFile(`${plugin}.student-output`, "utf8")).toBe("student output\n");
		expect(parseCfdRuntimeAuditTrace(trace).executionVerified).toBe(false);
	});

	test("observer is harmless without a supervisor", async () => {
		const result = await runCommandTreeArgv({
			args: ["bash", "-c", 'exec 3<"$1"; shift; export LD_AUDIT=/proc/self/fd/3; exec "$@"', "audit-test", observer, executable, plugin, "reuse-descriptors"],
			timeout: 5000, maxOutputBytes: 4096, stdin: "ignore",
		});
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("answer=42\n");
		expect(result.stderr).toBe("");
		expect(await readFile(`${plugin}.student-output`, "utf8")).toBe("student output\n");
	});

	test("records libraries loaded by application finalizers", async () => {
		const { result, trace } = await capture("finalizer");
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("answer=42\n");
		expect(parseCfdRuntimeAuditTrace(trace).notifications.some((event) => event.kind === "OPEN" && event.path === plugin)).toBe(true);
	});

	test("preserves a handled application signal", async () => {
		const { result, trace } = await capture("handled-signal");
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("answer=42\nsignal\n");
		expect(parseCfdRuntimeAuditTrace(trace).executionVerified).toBe(false);
	});

	test.each(["bad-pointer", "partial-read", "bad-length", "bad-event", "object-limit", "stop", "fork", "clone-untraced", "clone3", "re-exec", "immediate-exit", "signal-exit"])("rejects %s and reaps its owned process", async (mode) => {
		const { result, trace } = await capture(mode);
		expect(result.success).toBe(false);
		expect(result.stdout).not.toContain("escaped child");
		expect(() => parseCfdRuntimeAuditTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test.each([["signal-pipe", "SIGPIPE", 13], ["signal-xfsz", "SIGXFSZ", 25]] as const)("preserves the native %s exit disposition", async (mode, signal, number) => {
		const direct = await runCommandTreeArgv({ args: [executable, plugin, mode], timeout: 3000, maxOutputBytes: 4096, stdin: "ignore" });
		expect(direct.signal).toBe(signal);
		const { result, trace } = await capture(mode);
		expect(result.success).toBe(false);
		expect(result.code).toBe(128 + number);
		expect(result.stdout).toBe(direct.stdout);
		expect(result.stdout).not.toContain("wrongly ignored");
		expect(trace.toString()).toContain(`\tSIGNAL_EXIT\t${number}\n`);
		expect(() => parseCfdRuntimeAuditTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test("a missing loader handshake cannot be mistaken for capture success", async () => {
		const invalid = join(root, "not-an-observer.so");
		await writeFile(invalid, "not ELF\n");
		const { result, trace } = await capture("normal", { audit: invalid });
		expect(result.success).toBe(false);
		expect(result.stdout).toBe("answer=42\n");
		expect(result.stderr).toContain("incomplete observer");
		expect(() => parseCfdRuntimeAuditTrace(trace)).toThrow();
	});

	test("caps trace output and cleans up on exhaustion", async () => {
		const { result, trace } = await capture("normal", { limit: 128 });
		expect(result.success).toBe(false);
		expect(trace.byteLength).toBeGreaterThan(0);
		expect(trace.byteLength).toBeLessThanOrEqual(128);
		expect(() => parseCfdRuntimeAuditTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test("does not overwrite an existing trace destination", async () => {
		const destination = join(root, "existing-student-output");
		await writeFile(destination, "student output\n");
		const result = await runCommandTreeArgv({
			args: ["python3", supervisor, "--observer", observer, "--trace", destination, "--", executable, plugin, "normal"],
			timeout: 3000, maxOutputBytes: 4096, stdin: "ignore",
		});
		expect(result.success).toBe(false);
		expect(result.stdout).toBe("");
		expect(await readFile(destination, "utf8")).toBe("student output\n");
	});

	test.each(["bootstrap", "active"])("solver dies when its supervisor dies during %s", async (phase) => {
		const tracePath = join(root, `parent-death-${phase}.trace`);
		const result = await runCommandTreeArgv({
			args: ["python3", join(root, "parent-death.py"), supervisor, observer, executable, plugin, tracePath, phase],
			env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" },
			timeout: 7000, maxOutputBytes: 4096, stdin: "ignore",
		});
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("owned child killed and reaped\n");
		expect(result.stderr).toBe("");
		const trace = await readFile(tracePath);
		expect(() => parseCfdRuntimeAuditTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	}, 10_000);

	test("cancellation preserves process ownership and leaves capture unverified", async () => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 250);
		try {
			const { result, trace } = await capture("hang", { signal: controller.signal });
			expect(result.cancelled).toBe(true);
			expect(() => parseCfdRuntimeAuditTrace(trace)).toThrow();
			expect(processExists(tracePid(trace))).toBe(false);
		} finally { clearTimeout(timer); }
	});

	test("the compiled observer has no dynamic dependencies or undefined helpers", async () => {
		const dynamic = await runCommandTreeArgv({ args: ["readelf", "-d", observer], timeout: 5000, maxOutputBytes: 16 * 1024 });
		expect(dynamic.success).toBe(true);
		expect(dynamic.stdout).not.toContain("NEEDED");
		const undefinedSymbols = await runCommandTreeArgv({ args: ["nm", "-u", observer], timeout: 5000, maxOutputBytes: 16 * 1024 });
		expect(undefinedSymbols.success).toBe(true);
		expect(undefinedSymbols.stdout).toBe("");
	});
});
