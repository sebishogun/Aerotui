import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCommandTreeArgv } from "../../integrations/process-runner";
import { parseCfdThreadedRuntimeTrace } from "../../integrations/cfd/qualification/runtime-threaded";

const enabled = process.env.AEROTUI_RUN_CFD_RUNTIME_INTEGRATION === "1" && process.platform === "linux" && process.arch === "x64";
const directory = resolve(import.meta.dir, "../../../scripts/cfd/runtime-capture");
let root = "";
let sequence = 0;

async function run(mode = "normal", wrapper?: string, signal?: AbortSignal) {
	const destination = join(root, `capture-${sequence++}`);
	const result = await runCommandTreeArgv({
		args: ["python3", ...(wrapper ? [join(root, "wrapper.py"), wrapper] : []), join(directory, "supervise.py"), "--observer", join(root, "observer.so"),
			"--trace", `${destination}.trace`, "--runtime-files", "--launch-dir", destination, "--threads", "--",
			join(root, "solver"), join(root, "plugin.so"), mode],
		env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" },
		timeout: 8000, killGraceMs: 200, maxOutputBytes: 64 * 1024, stdin: "ignore", signal,
	});
	const trace = await readFile(`${destination}.trace`).catch((error: NodeJS.ErrnoException) => {
		if (!result.success && error.code === "ENOENT") return Buffer.alloc(0);
		throw error;
	});
	await writeFile(`${destination}.result.json`, JSON.stringify(result, null, 2));
	return { result, trace };
}

describe.skipIf(!enabled)("Linux x64 threaded CFD runtime capture", () => {
	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "aerotui-threads-"));
		await writeFile(join(root, "wrapper.py"), `import collections, ctypes, os, runpy, sys
mode, supervisor = sys.argv[1:3]
sys.path.insert(0, os.path.dirname(supervisor))
if mode == 'exit-inspect':
    import struct, supervise, thread_capture
    original = thread_capture.ThreadCapture.syscall
    original_wait = os.waitpid
    pending = collections.deque()
    leader = None
    forced = False
    def wait(pid, flags):
        return pending.popleft() if pending else original_wait(pid, flags)
    def controlled(self, tid):
        global leader, forced
        if forced: return original(self, tid)
        info = ctypes.create_string_buffer(128)
        self.api.ptrace(self.api.GET_SYSCALL_INFO, tid, 128, ctypes.addressof(info))
        if tid == self.child and info.raw[0] == 1 and struct.unpack_from('<Q', info.raw, 24)[0] == 231:
            leader = tid
            return
        if leader is not None and tid != self.child:
            parent, leader, forced = leader, None, True
            self.resume(parent)
            # Keep the old syscall event in the collector while the real kernel
            # advances this peer to EXIT_STOP. Deliver that fresh event next.
            event = original_wait(tid, 0x40000000)
            if not os.WIFSTOPPED(event[1]) or event[1] >> 16 != 6: raise RuntimeError('missing real exit stop')
            pending.append(event)
            print('forced stale syscall inspection', file=sys.stderr)
        return original(self, tid)
    os.waitpid = wait
    thread_capture.ThreadCapture.syscall = controlled
    sys.argv = [supervisor, *sys.argv[3:]]
    sys.exit(supervise.main())
elif mode in ('bootstrap-gate', 'bootstrap-delayed'):
    import pathlib, time, supervise
    original = supervise.ptrace
    if mode == 'bootstrap-delayed':
        original_child = supervise.child_main
        def delayed_child(*args):
            time.sleep(.1)
            return original_child(*args)
        supervise.child_main = delayed_child
    marker = sys.argv[sys.argv.index('--trace') + 1] + '.gate'
    def gate(request, pid, *args):
        if request == 0x4206:
            pathlib.Path(marker).write_text(str(pid))
            while True: time.sleep(1)
        return original(request, pid, *args)
    supervise.ptrace = gate
    sys.argv = [supervisor, *sys.argv[3:]]
    sys.exit(supervise.main())
elif mode == 'bootstrap198':
    original = os.pipe2
    def pipe(flags):
        read, write = original(flags)
        if write == 198:
            replacement = os.dup(write); os.close(write); write = replacement
        if read != 198: os.dup2(read, 198, inheritable=False); os.close(read)
        return 198, write
    os.pipe2 = pipe
elif mode == 'reordered':
    original = os.waitpid
    pending = collections.deque()
    seen = set()
    libc = ctypes.CDLL(None, use_errno=True)
    libc.ptrace.argtypes = [ctypes.c_uint, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p]
    libc.ptrace.restype = ctypes.c_long
    def wait(pid, flags):
        if pending: return pending.popleft()
        tid, status = original(pid, flags)
        if os.WIFSTOPPED(status) and status >> 16 == 128: seen.add(tid)
        if os.WIFSTOPPED(status) and status >> 16 == 3:
            child = ctypes.c_ulong()
            if libc.ptrace(0x4201, tid, None, ctypes.byref(child)) != 0: raise RuntimeError('GETEVENTMSG failed')
            if child.value not in seen:
                pending.append((tid, status))
                result = original(child.value, 0x40000000)
                seen.add(child.value)
                return result
        return tid, status
    os.waitpid = wait
sys.argv = [supervisor, *sys.argv[3:]]
runpy.run_path(supervisor, run_name='__main__')
`);
		await writeFile(join(root, "parent-death.py"), `import ctypes, os, pathlib, signal, subprocess, sys, time
supervisor, wrapper, observer, solver, plugin, trace, phase = sys.argv[1:]
if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0): raise RuntimeError('subreaper setup failed')
command = [sys.executable, *([wrapper, 'bootstrap-gate' if phase == 'bootstrap' else phase] if phase != 'active' else []), supervisor,
           '--observer', observer, '--trace', trace, '--runtime-files', '--launch-dir', trace + '.launch',
           '--threads', '--', solver, plugin, 'hang']
process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
child = None
known = []
try:
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        if phase != 'active' and pathlib.Path(trace + '.gate').exists():
            child = int(pathlib.Path(trace + '.gate').read_text()); known = [child]; break
        if phase == 'active' and pathlib.Path(trace).exists():
            lines = [line.split('\\t') for line in pathlib.Path(trace).read_text().splitlines()]
            births = [int(fields[3]) for fields in lines if len(fields) > 3 and fields[2] == 'THREAD_START']
            if len(births) == 4:
                child = int(lines[0][2]); known = [child, *births]; break
        if process.poll() is not None: raise RuntimeError('supervisor exited before gate')
        time.sleep(.01)
    else: raise RuntimeError('thread startup gate timed out')
    process.kill()  # Kill only the supervisor; kernel ownership must kill its group.
    stdout, stderr = process.communicate(timeout=2)
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        waited, status = os.waitpid(child, os.WNOHANG)
        if waited:
            child = None
            killed = os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGKILL
            # Before attachment, a child not yet scheduled can instead observe
            # its dead parent and exit126 before any application code executes.
            refused = phase != 'active' and os.WIFEXITED(status) and os.WEXITSTATUS(status) == 126
            if not (killed or refused): raise RuntimeError('unexpected child status')
            if phase != 'active' and (stdout or stderr): raise RuntimeError('output before bootstrap completed')
            for tid in known:
                try: os.kill(tid, 0)
                except ProcessLookupError: continue
                raise RuntimeError('thread survived supervisor death')
            print('owned command stopped and reaped'); break
        time.sleep(.01)
    else: raise RuntimeError('owned thread group survived')
finally:
    if process.poll() is None: process.kill(); process.wait()
    if child:
        try: os.kill(child, signal.SIGKILL); os.waitpid(child, 0)
        except (ProcessLookupError, ChildProcessError): pass
`);
		await writeFile(join(root, "plugin.c"), "int answer(void) { return 42; }\n");
		await writeFile(join(root, "solver.c"), `#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>
static const char *plugin;
static const char *mode;
static pthread_barrier_t ready;
static atomic_int answers;
static int channel[2];
static void report(void) { printf("answers=%d\\n", atomic_load(&answers)); }
static void handled(int number) { (void)number; if (write(1, "signal\\n", 7) != 7) _exit(15); }
static void *worker(void *argument) {
    long index = (long)argument;
    pthread_barrier_wait(&ready);
    if (!strcmp(mode, "leader-exit")) {
        char path[128]; struct stat info;
        snprintf(path, sizeof(path), "/proc/%d/fd/1", getpid());
        while (stat(path, &info) == 0) usleep(1000);
        if (errno != ENOENT) _exit(14);
    }
    if (!strcmp(mode, "blocked-read") && index == 3) {
        char value;
        if (read(channel[0], &value, 1) != 1 || value != 'R') _exit(12);
        puts("read resumed");
    }
    if (!strcmp(mode, "signal") && index == 3) raise(SIGUSR1);
    if (!strcmp(mode, "unshare") && index == 0) syscall(SYS_unshare, 0x400);
    if (!strcmp(mode, "close-unshare") && index == 0) syscall(SYS_close_range, 1000, 1001, 2);
    if (!strcmp(mode, "nonsharing-clone") && index == 0) {
        if (syscall(SYS_clone, 0, 0, 0, 0, 0) == 0) _exit(0);
    }
    if (!strcmp(mode, "re-exec") && index == 0) execl("/bin/true", "true", (char *)0);
    if (!strcmp(mode, "hang")) for (;;) pause();
    if (!strcmp(mode, "pool-exit")) for (;;) __asm__ volatile("" ::: "memory");
    if (!strcmp(mode, "pool-stale")) for (;;) syscall(SYS_getpid);
    if (!strcmp(mode, "fork") && index == 0) {
        if (fork() == 0) { puts("escaped child"); _exit(0); }
    }
    for (int i = 0; i < 12; i++) {
        if (index < 2) {
            void *handle = dlopen(plugin, RTLD_NOW);
            if (!handle) _exit(3);
            int (*answer)(void) = dlsym(handle, "answer");
            if (!answer || answer() != 42 || dlclose(handle)) _exit(4);
            atomic_fetch_add(&answers, 1);
        } else {
            int fd = open(plugin, O_RDONLY | O_CLOEXEC);
            struct stat info;
            if (fd < 0 || fstat(fd, &info)) _exit(5);
            void *region = mmap(0, info.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
            if (region == MAP_FAILED || close(fd) || munmap(region, info.st_size)) _exit(6);
        }
    }
    if (!strcmp(mode, "blocked-read") && index == 2 && write(channel[1], "R", 1) != 1) _exit(13);
    return 0;
}
int main(int argc, char **argv) {
    if (argc != 3) return 2;
    plugin = argv[1]; mode = argv[2];
    signal(SIGUSR1, handled);
    if (pipe(channel)) return 16;
    pthread_t threads[4];
    if (pthread_barrier_init(&ready, 0, 5)) return 7;
    for (long i = 0; i < 4; i++) if (pthread_create(&threads[i], 0, worker, (void *)i)) return 8;
    pthread_barrier_wait(&ready);
    if (!strcmp(mode, "leader-exit")) { if (atexit(report)) return 17; pthread_exit(0); }
    if (!strcmp(mode, "pool-exit") || !strcmp(mode, "pool-stale")) { usleep(1000); puts("worker pool finished"); return 0; }
    for (int i = 0; i < 4; i++) if (pthread_join(threads[i], 0)) return 9;
    if (pthread_barrier_destroy(&ready)) return 10;
    printf("answers=%d\\n", atomic_load(&answers));
    return atomic_load(&answers) == 24 ? 0 : 11;
}
`);
		for (const args of [
			["cc", "-shared", "-fPIC", join(root, "plugin.c"), "-o", join(root, "plugin.so")],
			["cc", "-O2", "-pthread", join(root, "solver.c"), "-ldl", "-o", join(root, "solver")],
			["cc", "-O2", "-fPIC", "-shared", "-nostdlib", "-fno-builtin", "-fno-stack-protector", "-Wl,-z,defs", "-Wall", "-Wextra", "-Werror", join(directory, "audit.c"), "-o", join(root, "observer.so")],
		]) {
			const result = await runCommandTreeArgv({ args, timeout: 30_000, maxOutputBytes: 16 * 1024, stdin: "ignore" });
			if (!result.success) throw new Error(`Thread fixture compilation: ${result.stderr}`);
		}
	}, 30_000);

	afterAll(async () => {
		if (process.env.AEROTUI_RETAIN_CFD_RUNTIME_EVIDENCE === "1") console.info(`Retained threaded runtime fixtures: ${root}`);
		else if (root) await rm(root, { recursive: true, force: true });
	});

	test.each(["normal", "reordered", "bootstrap198", "leader-exit", "blocked-read", "signal"])("captures thread activity and preserves output: %s", async (scenario) => {
		const { result, trace } = await run(["reordered", "bootstrap198"].includes(scenario) ? "normal" : scenario,
			["reordered", "bootstrap198"].includes(scenario) ? scenario : undefined);
		expect(result.success).toBe(true);
		expect(result.stdout).toBe(`${scenario === "blocked-read" ? "read resumed\n" : scenario === "signal" ? "signal\n" : ""}answers=24\n`);
		expect(result.stderr).toBe("");
		expect(trace.toString()).toContain("AEROTUI-AUDIT-THREADED\t1\t");
		expect(trace.toString().match(/\tTHREAD_START\t/g)).toHaveLength(4);
		expect(trace.toString().match(/\tTHREAD_EXIT\t/g)).toHaveLength(5);
		expect(trace.toString()).toContain("\tCOMPLETE\n");
		const parsed = parseCfdThreadedRuntimeTrace(trace);
		expect(parsed.executionVerified).toBe(false);
		expect(parsed.threads).toHaveLength(5);
		expect(parsed.notifications.some((event) => event.kind === "OPEN" && event.threadId !== parsed.processId)).toBe(true);
		expect(parsed.mapped.initialObjects).toHaveLength(2);
		for (const thread of parsed.threads) {
			expect(() => process.kill(thread.threadId, 0)).toThrow();
		}
	}, 10_000);

	test.each(["fork", "unshare", "close-unshare", "nonsharing-clone", "re-exec"])("rejects unsupported thread-group operation %s", async (mode) => {
		const { result, trace } = await run(mode);
		expect(result.code).toBe(125);
		expect(result.stdout).not.toContain("escaped child");
		expect(result.stderr).toMatch(/unsupported|zero exit signal/);
		expect(() => parseCfdThreadedRuntimeTrace(trace)).toThrow();
		const tids = new Set(trace.toString().split("\n").flatMap((line) => {
			const fields = line.split("\t");
			return fields[2] === "THREAD_START" ? [Number(fields[1]), Number(fields[3])] : [];
		}));
		for (const tid of tids) expect(() => process.kill(tid, 0)).toThrow();
	}, 10_000);

	test.each(["pool-exit", "pool-stale"])("captures group exit with an unjoined worker pool: %s", async (mode) => {
		const { result, trace } = await run(mode, mode === "pool-stale" ? "exit-inspect" : undefined);
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("worker pool finished\n");
		expect(result.stderr).toBe(mode === "pool-stale" ? "forced stale syscall inspection\n" : "");
		const parsed = parseCfdThreadedRuntimeTrace(trace);
		expect(parsed.threads).toHaveLength(5);
		for (const thread of parsed.threads) expect(() => process.kill(thread.threadId, 0)).toThrow();
	});

	test("rejects corrupted thread ownership and lifecycle records", async () => {
		const { result, trace } = await run();
		expect(result.success).toBe(true);
		const lines = trace.toString().trimEnd().split("\n").map((line) => line.split("\t"));
		const pristine = lines.map((fields) => [...fields]);
		const leader = lines[0][2];
		const open = lines.findIndex((fields) => fields[1] !== leader && fields[2] === "NOTIFY" && fields[3] === "OPEN");
		expect(open).toBeGreaterThan(0);
		expect(lines[open + 1][2]).toBe("OBJECT_FILE");
		const separated = lines.map((fields) => [...fields]);
		const flags = lines.find((fields) => fields[2] === "THREAD_START")![4];
		separated.splice(open + 1, 0, ["0", leader, "THREAD_START", "2147483646", flags]);
		const terminal = separated.findIndex((fields) => fields[2] === "EXIT");
		separated.splice(terminal, 0, ["0", "2147483646", "THREAD_EXIT_STOP", "0"], ["0", "2147483646", "THREAD_EXIT", "0"]);
		lines[open + 1][1] = leader;
		const accepted: Array<readonly [string, string[][]]> = [["wrong owner", lines], ["intervening lifecycle", separated]];
		const mutate = (name: string, change: (records: string[][]) => void) => {
			const records = pristine.map((fields) => [...fields]);
			change(records); accepted.push([name, records]);
		};
		mutate("missing birth", (records) => records.splice(records.findIndex((fields) => fields[2] === "THREAD_START"), 1));
		mutate("duplicate birth", (records) => {
			const birth = records.findIndex((fields) => fields[2] === "THREAD_START");
			records.splice(birth + 1, 0, [...records[birth]]);
		});
		mutate("unknown creator", (records) => { records.find((fields) => fields[2] === "THREAD_START")![1] = "2147483645"; });
		mutate("unshared descriptor table", (records) => {
			const birth = records.find((fields) => fields[2] === "THREAD_START")!;
			birth[4] = String(BigInt(birth[4]) & ~0x400n);
		});
		mutate("missing exit stop", (records) => records.splice(records.findIndex((fields) => fields[2] === "THREAD_EXIT_STOP"), 1));
		mutate("duplicate exit stop", (records) => {
			const exit = records.findIndex((fields) => fields[2] === "THREAD_EXIT_STOP");
			records.splice(exit + 1, 0, [...records[exit]]);
		});
		mutate("activity after exit stop", (records) => {
			const exit = records.findIndex((fields) => fields[2] === "THREAD_EXIT_STOP");
			records.splice(exit + 1, 0, ["0", records[exit][1], "SIGNAL", "10"]);
		});
		mutate("missing final thread exit", (records) => records.splice(records.findIndex((fields) => fields[2] === "THREAD_EXIT"), 1));
		mutate("failed worker exit", (records) => { records.find((fields) => fields[2] === "THREAD_EXIT")![3] = "1"; });
		mutate("early completion", (records) => records.splice(records.findIndex((fields) => fields[2] === "EXIT"), 0, ["0", leader, "COMPLETE"]));
		expect(accepted.filter(([_name, records]) => {
			const bytes = Buffer.from(`${records.map((fields, index) => (index ? [String(index), ...fields.slice(1)] : fields).join("\t")).join("\n")}\n`);
			try { parseCfdThreadedRuntimeTrace(bytes); return true; } catch { return false; }
		}).map(([name]) => name)).toEqual([]);
	});

	test("cancellation kills and reaps the whole observed thread group", async () => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 300);
		try {
			const { result, trace } = await run("hang", undefined, controller.signal);
			expect(result.cancelled).toBe(true);
			expect(() => parseCfdThreadedRuntimeTrace(trace)).toThrow();
			const lines = trace.toString().trimEnd().split("\n").map((line) => line.split("\t"));
			const tids = [Number(lines[0][2]), ...lines.filter((fields) => fields[2] === "THREAD_START").map((fields) => Number(fields[3]))];
			expect(tids).toHaveLength(5);
			for (const tid of tids) expect(() => process.kill(tid, 0)).toThrow();
		} finally { clearTimeout(timer); }
	});

	test.each(["bootstrap", "bootstrap-delayed", "active"])("supervisor death stops its owned command during %s", async (phase) => {
		const tracePath = join(root, `death-${phase}.trace`);
		const result = await runCommandTreeArgv({
			args: ["python3", join(root, "parent-death.py"), join(directory, "supervise.py"), join(root, "wrapper.py"),
				join(root, "observer.so"), join(root, "solver"), join(root, "plugin.so"), tracePath, phase],
			env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" }, timeout: 7000, maxOutputBytes: 4096, stdin: "ignore",
		});
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("owned command stopped and reaped\n");
		expect(result.stderr).toBe("");
		const trace = await readFile(tracePath);
		expect(() => parseCfdThreadedRuntimeTrace(trace)).toThrow();
	}, 10_000);
});
