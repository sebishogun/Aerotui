import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCfdRuntimeAuditTrace } from "../../integrations/cfd/qualification/runtime-audit";
import { parseCfdMappedRuntimeTrace } from "../../integrations/cfd/qualification/runtime-mapped";
import { runCommandTreeArgv } from "../../integrations/process-runner";

const enabled = process.env.AEROTUI_RUN_CFD_RUNTIME_INTEGRATION === "1" && process.platform === "linux" && process.arch === "x64";
const source = resolve(import.meta.dir, "../../../scripts/cfd/runtime-capture/audit.c");
const supervisor = resolve(source, "../supervise.py");
let root = "";
let observer = "";
let executable = "";
let plugin = "";
let captureIndex = 0;

async function capture(mode = "normal", options: { binary?: string; library?: string; audit?: string; signal?: AbortSignal; limit?: number; files?: boolean; launchDir?: string } = {}) {
	const tracePath = join(root, `runtime-${captureIndex++}.trace`);
	const result = await runCommandTreeArgv({
		args: ["python3", supervisor, "--observer", options.audit ?? observer, "--trace", tracePath,
			"--max-trace-bytes", String(options.limit ?? 16 * 1024 * 1024), ...(options.files ? ["--runtime-files"] : []),
			...(options.launchDir ? ["--launch-dir", options.launchDir] : []),
			"--", options.binary ?? executable, options.library ?? plugin, mode, tracePath],
		env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" },
		timeout: 5000, killGraceMs: 100, maxOutputBytes: 64 * 1024, stdin: "ignore", signal: options.signal,
	});
	const trace = await readFile(tracePath).catch((error: NodeJS.ErrnoException) => {
		if (!result.success && error.code === "ENOENT") return Buffer.alloc(0);
		throw error;
	});
	return { result, trace, tracePath };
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
supervisor, observer, solver, plugin, trace, phase, *extra = sys.argv[1:]
profile = ['--runtime-files', '--launch-dir', trace + '.launch'] if extra == ['held'] else []
marker = trace + '.bootstrap'
if phase == 'child-bootstrap':
    sys.path.insert(0, str(pathlib.Path(supervisor).parent))
    spec = importlib.util.spec_from_file_location('capture', supervisor)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    original = module.ptrace
    def gate(request, *args):
        if request == module.TRACEME:
            pathlib.Path(marker).write_text('protected-before-ptrace')
            while True: time.sleep(1)
        return original(request, *args)
    module.ptrace = gate
    sys.argv = [supervisor, '--observer', observer, '--trace', trace, *profile, '--', solver, plugin, 'hang']
    sys.exit(module.main())
if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0): raise RuntimeError('subreaper setup failed')
command = [sys.executable, supervisor, '--observer', observer, '--trace', trace, *profile, '--', solver, plugin, 'hang']
if phase == 'bootstrap': command = [sys.executable, __file__, supervisor, observer, solver, plugin, trace, 'child-bootstrap', *extra]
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
#include <errno.h>
#include <fcntl.h>
#include <linux/sched.h>
#include <link.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/stat.h>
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
    if (!strcmp(mode, "held-launch")) {
        char path[4096]; ssize_t size = readlink("/proc/self/exe", path, sizeof(path) - 1);
        if (size < 0 || size == sizeof(path) - 1) return 40;
        path[size] = 0;
        for (int fd = 198; fd <= 200; fd += 2) {
            errno = 0;
            if (fcntl(fd, F_GETFD) != -1 || errno != EBADF) return 41;
        }
        printf("executable=%s\\nlaunch descriptors closed\\n", path);
    }
    if (!strcmp(mode, "finalizer")) { finalizer_path = argv[1]; return 0; }
    void *module = load(argv[1]);
    if (!module) return 3;
    if (!strcmp(mode, "change-launch-source")) {
        char path[4096]; snprintf(path, sizeof(path), "%s.source", argv[1]);
        int fd = open(path, O_WRONLY | O_APPEND);
        if (fd < 0 || write(fd, "X", 1) != 1 || close(fd)) return 42;
    }
    if (!strcmp(mode, "brk-shrink")) {
        int fd = open(argv[1], O_RDONLY); Elf64_Ehdr header; Elf64_Phdr segments[256];
        if (fd < 0 || pread(fd, &header, sizeof(header), 0) != sizeof(header)
            || !header.e_phnum || header.e_phnum > 256 || header.e_phentsize != sizeof(Elf64_Phdr)
            || pread(fd, segments, header.e_phnum * sizeof(Elf64_Phdr), header.e_phoff) != header.e_phnum * sizeof(Elf64_Phdr)) return 35;
        uintptr_t old_break = (uintptr_t)syscall(SYS_brk, 0);
        uintptr_t page = (uintptr_t)sysconf(_SC_PAGESIZE);
        uintptr_t base = ((old_break + page - 1) & ~(page - 1)) + 0x10000, dynamic = 0;
        if ((uintptr_t)syscall(SYS_brk, base + 0x20000) != base + 0x20000) return 36;
        for (int i = 0; i < header.e_phnum; i++) {
            Elf64_Phdr *segment = &segments[i];
            if (segment->p_type == PT_DYNAMIC) dynamic = base + segment->p_vaddr;
            if (segment->p_type != PT_LOAD || !segment->p_filesz) continue;
            uintptr_t start = segment->p_vaddr & ~(page - 1), offset = segment->p_offset & ~(page - 1);
            size_t size = (size_t)(segment->p_vaddr - start + segment->p_filesz);
            if (mmap((void *)(base + start), size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_FIXED, fd, (off_t)offset) == MAP_FAILED) return 37;
        }
        if (!dynamic || (uintptr_t)syscall(SYS_brk, old_break) != old_break) return 38;
        unsigned char residency;
        if (mincore((void *)base, (size_t)page, &residency) == 0 || errno != ENOMEM) return 39;
        char message[256];
        snprintf(message, sizeof(message), "OPEN\\t999999\\t%lu\\t%lu\\t0\\t66697874757265", (unsigned long)base, (unsigned long)dynamic);
        syscall(SYS_getpid, 0x4145524f54554931ULL, message, strlen(message));
        close(fd);
    }
    if (!strcmp(mode, "uring-setup")) syscall(SYS_io_uring_setup, 2, 0);
    if (!strcmp(mode, "uring-enter")) syscall(SYS_io_uring_enter, -1, 0, 0, 0, 0, 0);
    if (!strcmp(mode, "uring-register")) syscall(SYS_io_uring_register, -1, 0, 0, 0);
    if (!strcmp(mode, "shmat")) syscall(SYS_shmat, -1, 0, 0);
    if (!strcmp(mode, "shmdt")) syscall(SYS_shmdt, 0);
    if (!strcmp(mode, "uselib")) syscall(SYS_uselib, "/nonexistent-legacy-library");
    if (!strcmp(mode, "remap-file-pages")) syscall(SYS_remap_file_pages, 0, 4096, 0, 0, 0);
    if (!strcmp(mode, "map-vdso")) syscall(SYS_arch_prctl, 0x2003, 0);
    if (!strcmp(mode, "map-huge")) mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_HUGETLB, -1, 0);
    if (!strcmp(mode, "file-offset")) {
        char path[4096]; snprintf(path, sizeof(path), "%s.offset-copy", argv[1]);
        int fd = open(path, O_RDONLY); struct stat info;
        if (fd < 0 || fstat(fd, &info) || lseek(fd, 73, SEEK_SET) != 73) return 25;
        void *mapped = mmap(0, (size_t)info.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
        if (mapped == MAP_FAILED || lseek(fd, 0, SEEK_CUR) != 73) return 26;
        printf("file offset=73\\n");
        if (munmap(mapped, (size_t)info.st_size) || close(fd)) return 27;
    }
    if (!strcmp(mode, "changed-library")) {
        FILE *file = fopen(argv[1], "ab");
        if (!file || fputc('X', file) == EOF || fclose(file)) return 28;
    }
    if (!strcmp(mode, "replace-library")) {
        char path[4096]; snprintf(path, sizeof(path), "%s.replacement", argv[1]);
        if (rename(path, argv[1])) return 29;
    }
    if (!strcmp(mode, "replace-load-segment") || !strcmp(mode, "unmap-dynamic")) {
        struct link_map *map = 0;
        if (dlinfo(module, RTLD_DI_LINKMAP, &map)) return 30;
        char message[256];
        snprintf(message, sizeof(message), "OPEN\\t999999\\t%lu\\t%lu\\t0\\t66697874757265", (unsigned long)map->l_addr, (unsigned long)map->l_ld);
        long page = sysconf(_SC_PAGESIZE);
        if (!strcmp(mode, "unmap-dynamic")) {
            if (munmap((void *)((uintptr_t)map->l_ld & ~((uintptr_t)page - 1)), (size_t)page)) return 31;
        } else {
            if (mmap((void *)map->l_addr, (size_t)page, PROT_READ | PROT_WRITE,
                MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0) == MAP_FAILED) return 32;
        }
        syscall(SYS_getpid, 0x4145524f54554931ULL, message, strlen(message));
        _exit(33);  /* The parent must reject the false association first. */
    }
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

	test.each(["solver", "solver-non-pie", "solver-unusual"])("retains the original mapped library objects for %s", async (name) => {
		const { result, trace } = await capture("normal", { files: true, binary: join(root, name) });
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("answer=42\n");
		expect(result.stderr).toBe("");
		const text = trace.toString();
		expect(text).toContain("AEROTUI-AUDIT-MAPPED\t1\t");
		expect(text).toContain(createHash("sha256").update(await readFile(plugin)).digest("hex"));
		expect(text).toContain("\tOBJECT_FILE\t");
		expect(text).toContain("\tFILE_CHECK\t");
		const parsed = parseCfdMappedRuntimeTrace(trace);
		expect(parsed.executionVerified).toBe(false);
		expect(parsed.unverifiedObjects.map(({ reason }) => reason)).toEqual(["executable", "loader"]);
		expect(parsed.associations).toHaveLength(2);
		for (const file of parsed.files) {
			expect(file.sha256).toBe(createHash("sha256").update(await readFile(file.pathHint)).digest("hex"));
		}
	});

	test.each(["solver", "solver-non-pie", "solver-unusual"])("verifies the held initial ELF objects for %s", async (name) => {
		const binary = join(root, name), launchDir = join(root, `launch-${name}`);
		const { result, trace } = await capture("held-launch", { files: true, binary, launchDir });
		expect(result.success).toBe(true);
		expect(result.stderr).toBe("");
		expect(result.stdout).toBe(`executable=${join(launchDir, "solver")}\nlaunch descriptors closed\nanswer=42\n`);
		const parsed = parseCfdMappedRuntimeTrace(trace);
		expect(parsed.executionVerified).toBe(false);
		expect(parsed.unverifiedObjects).toEqual([]);
		expect(parsed.initialObjects.map(({ role }) => role)).toEqual(["executable", "loader"]);
		const launch = parsed.launch!;
		expect(launch.method).toBe("pt-interp-fd198-cloexec-v1");
		const original = await readFile(binary), prepared = await readFile(join(launchDir, "solver"));
		const before = Buffer.from(launch.beforeHex, "hex"), after = Buffer.from(launch.afterHex, "hex");
		expect(before.length).toBe(after.length);
		expect(original.subarray(launch.interpOffset, launch.interpOffset + before.length)).toEqual(before);
		expect(prepared.subarray(launch.interpOffset, launch.interpOffset + after.length)).toEqual(after);
		expect(prepared.subarray(0, launch.interpOffset)).toEqual(original.subarray(0, launch.interpOffset));
		expect(prepared.subarray(launch.interpOffset + after.length)).toEqual(original.subarray(launch.interpOffset + before.length));
		for (const [fileId, bytes] of [[launch.sourceFileId, original], [launch.executableFileId, prepared],
			[launch.loaderFileId, await readFile(before.subarray(0, -1).toString())]] as const) {
			expect(parsed.files.find(({ id }) => id === fileId)?.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
		}
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test.each(["file-offset", "reuse-descriptors", "finalizer"])("mapped-file collection preserves %s", async (mode) => {
		if (mode === "file-offset") await copyFile(plugin, `${plugin}.offset-copy`);
		const { result, trace } = await capture(mode, { files: true });
		expect(result.success).toBe(true);
		expect(result.stdout).toBe(mode === "file-offset" ? "answer=42\nfile offset=73\n" : "answer=42\n");
		expect(parseCfdMappedRuntimeTrace(trace).executionVerified).toBe(false);
		if (mode === "reuse-descriptors") expect(await readFile(`${plugin}.student-output`, "utf8")).toBe("student output\n");
	});

	test.each(["missing", "duplicate", "short", "header-overlap", "unterminated", "relative"])("rejects %s PT_INTERP before launching student code", async (mode) => {
		const bytes = await readFile(executable);
		const phoff = Number(bytes.readBigUInt64LE(32)), size = bytes.readUInt16LE(54), count = bytes.readUInt16LE(56);
		const entries = Array.from({ length: count }, (_, index) => phoff + index * size);
		const interp = entries.find((offset) => bytes.readUInt32LE(offset) === 3)!;
		const offset = Number(bytes.readBigUInt64LE(interp + 8)), length = Number(bytes.readBigUInt64LE(interp + 32));
		if (mode === "missing") bytes.writeUInt32LE(0, interp);
		if (mode === "duplicate") bytes.copy(bytes, entries.find((entry) => bytes.readUInt32LE(entry) === 4)!, interp, interp + size);
		if (mode === "short") bytes.writeBigUInt64LE(8n, interp + 32);
		if (mode === "header-overlap") bytes.writeBigUInt64LE(0n, interp + 8);
		if (mode === "unterminated") bytes[offset + length - 1] = 1;
		if (mode === "relative") bytes[offset] = 46;
		const binary = join(root, `invalid-interp-${mode}`);
		await writeFile(binary, bytes); await chmod(binary, 0o700);
		const { result, trace } = await capture("normal", { files: true, binary, launchDir: `${binary}.launch` });
		expect(result.code).toBe(125);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain("PT_INTERP");
		expect(trace.toString()).not.toContain("\tEXEC\n");
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
	});

	test("held launch rejects source changes while retaining the captured hash", async () => {
		const binary = `${plugin}.source`;
		await copyFile(executable, binary);
		const digest = createHash("sha256").update(await readFile(binary)).digest("hex");
		const { result, trace } = await capture("change-launch-source", { files: true, binary, launchDir: `${binary}.launch` });
		expect(result.code).toBe(125);
		expect(result.stderr).toContain("held launch backing file changed");
		expect(trace.toString()).toContain(digest);
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test("held launch leaves an existing output directory intact", async () => {
		const launchDir = join(root, "existing-launch");
		await mkdir(launchDir);
		await writeFile(join(launchDir, "solver"), "student data\n");
		const { result } = await capture("normal", { files: true, launchDir });
		expect(result.code).toBe(125);
		expect(result.stdout).toBe("");
		expect(await readFile(join(launchDir, "solver"), "utf8")).toBe("student data\n");
	});

	test("held launch rejects a different actual kernel executable", async () => {
		const wrapper = join(root, "mismatched-exec.py"), tracePath = join(root, "mismatched-exec.trace");
		await writeFile(wrapper, `import os, pathlib, sys
supervisor, observer, solver, replacement, plugin, trace, launch = sys.argv[1:]
sys.path.insert(0, str(pathlib.Path(supervisor).parent))
import held_launch, supervise
original = held_launch.HeldLaunch.child_descriptors
def mismatched(self):
    executable, interpreter = original(self)
    other = os.open(replacement, os.O_RDONLY | os.O_CLOEXEC)
    os.dup2(other, executable, inheritable=False)
    if other != executable: os.close(other)
    return executable, interpreter
held_launch.HeldLaunch.child_descriptors = mismatched
sys.argv = [supervisor, '--observer', observer, '--trace', trace, '--runtime-files', '--launch-dir', launch, '--', solver, plugin, 'normal']
sys.exit(supervise.main())
`);
		const result = await runCommandTreeArgv({
			args: ["python3", wrapper, supervisor, observer, executable, join(root, "solver-non-pie"), plugin, tracePath, join(root, "mismatched-launch")],
			env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" }, timeout: 5000, maxOutputBytes: 4096, stdin: "ignore",
		});
		expect(result.code).toBe(125);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain("executing ELF differs from held prepared object");
		const trace = await readFile(tracePath);
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test.each(["changed-library", "replace-library"])("retains the loaded hash and rejects %s", async (mode) => {
		const library = join(root, `${mode}.so`);
		await copyFile(plugin, library);
		if (mode === "replace-library") await writeFile(`${library}.replacement`, "replacement object\n");
		const loaded = createHash("sha256").update(await readFile(library)).digest("hex");
		const { result, trace } = await capture(mode, { files: true, library });
		expect(result.success).toBe(false);
		expect(result.code).toBe(125);
		expect(trace.toString()).toContain(loaded);
		expect(result.stderr).toContain("backing file changed");
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test.each([["replace-load-segment", "load segment differs"], ["unmap-dynamic", "no current backing mapping"],
		["brk-shrink", "no current backing mapping"]] as const)("rejects stale mapping association after %s", async (mode, error) => {
		const { result, trace } = await capture(mode, { files: true });
		expect(result.code).toBe(125);
		expect(result.stderr).toContain(error);
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test.each(["uring-setup", "uring-enter", "uring-register"])("rejects kernel worker FD operations before %s executes", async (mode) => {
		const { result, trace } = await capture(mode, { files: true });
		expect(result.code).toBe(125);
		expect(result.stderr).toContain("io_uring is unsupported");
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
	});

	test.each([["shmat", "legacy mapping"], ["shmdt", "legacy mapping"], ["uselib", "legacy mapping"],
		["remap-file-pages", "legacy mapping"], ["map-vdso", "vDSO remapping"], ["map-huge", "huge-page mapping"]] as const)("rejects unsupported mapping route %s", async (mode, error) => {
		const { result, trace } = await capture(mode, { files: true });
		expect(result.code).toBe(125);
		expect(result.stderr).toContain(error);
		expect(() => parseCfdMappedRuntimeTrace(trace)).toThrow();
		expect(processExists(tracePid(trace))).toBe(false);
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

	test.each([["bootstrap", false], ["active", false], ["bootstrap", true], ["active", true]] as const)("solver dies when its supervisor dies during %s (held=%s)", async (phase, held) => {
		const tracePath = join(root, `parent-death-${phase}-${held}.trace`);
		const result = await runCommandTreeArgv({
			args: ["python3", join(root, "parent-death.py"), supervisor, observer, executable, plugin, tracePath, phase, ...(held ? ["held"] : [])],
			env: { ...process.env, LD_AUDIT: "", PYTHONDONTWRITEBYTECODE: "1" },
			timeout: 7000, maxOutputBytes: 4096, stdin: "ignore",
		});
		expect(result.success).toBe(true);
		expect(result.stdout).toBe("owned child killed and reaped\n");
		expect(result.stderr).toBe("");
		const trace = await readFile(tracePath);
		expect(() => held ? parseCfdMappedRuntimeTrace(trace) : parseCfdRuntimeAuditTrace(trace)).toThrow();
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
