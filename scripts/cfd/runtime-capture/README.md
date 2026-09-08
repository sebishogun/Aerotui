# Diagnostic loader and mapped-file capture

This is an opt-in development tool for Linux x86-64 and glibc, requiring a C
compiler, Python 3, procfs access and `PTRACE_GET_SYSCALL_INFO` support. It is not
installed or invoked by normal AeroTUI startup, dependency detection or solves.
It does not create qualification evidence or complete execution identity.
The default mode records loader notifications. The optional `--runtime-files`
mode also hashes the original backing files of observed userspace ELF mappings.
Adding `--launch-dir` prepares and verifies the initial executable and interpreter
through a held launch profile as well. `--threads` adds supervision of a single
shared-memory thread group with that held profile. Every mode remains diagnostic-only.

Build the observer in a private temporary directory:

```bash
capture_root=$(mktemp -d)
cc -O2 -fPIC -shared -nostdlib -fno-builtin -fno-stack-protector \
  -Wl,-z,defs -Wall -Wextra -Werror \
  scripts/cfd/runtime-capture/audit.c -o "$capture_root/observer.so"
timeout 30s python3 scripts/cfd/runtime-capture/supervise.py \
  --observer "$capture_root/observer.so" --trace "$capture_root/runtime.trace" \
  -- /absolute/path/to/a/single-threaded-program its-arguments
```

Program arguments are passed directly, without shell interpolation. Run the
supervisor through AeroTUI's owned process runner with a deadline in integrations.
The trace destination must not exist. An existing `LD_AUDIT` profile is rejected.
The observer is selected through the parent's held `/proc/PID/fd/N` path, so a
space or colon in its installation path does not split glibc's audit list.

## Ownership and limits

The C observer uses callback-local bounded memory and a tagged `getpid` syscall
to notify its parent supervisor. It never opens, reads, writes or closes files,
retains no application file descriptors, and has no dynamic library dependencies.
Without the supervisor the notifications have no effect beyond calling `getpid`.
The tag is a transport identifier, not authentication of the sender.

The Python supervisor owns the trace descriptor and sequence numbers. It copies
each notification at syscall entry before resuming the reporting thread and
rejects partial reads. Its descriptors are closed in the child before exec.
`PR_SET_PDEATHSIG` plus a parent recheck protects startup; `PTRACE_O_EXITKILL`
protects the attached process. Handled signals are forwarded. Python's ignored
SIGPIPE/SIGXFZ/SIGXFSZ dispositions are restored before exec, as in Python's
`subprocess` default. Exit and observer finalization are separate records.

The default transport accepts a single process and thread. It rejects fork,
vfork, clone and clone3 before those syscalls execute; this also excludes
`CLONE_UNTRACED`. Re-exec and job-control stops are unsupported and terminate the
owned diagnostic command with a capture error. Only the launcher's own bootstrap
SIGSTOP is suppressed. The optional threaded transport below supports a bounded
OpenMP-style thread group; process trees and MPI remain unsupported.

Limits are 8,448 bytes per notification, 4,095 bytes per encoded path, 512 object
opens, 100,000 trace records and 16 MiB total trace output. A lower output cap can
be selected with `--max-trace-bytes`. Exhaustion or transport failure kills and
reaps the owned command, retains available diagnostics and returns 125. A native
nonzero exit is preserved as a nonzero wrapper status; native signal exits use
128 plus the signal number. A successful solver exit without the required
observer handshake/finalization also fails capture.

## Original mmap backing files

Add `--runtime-files` before `--` to enable mapped-file capture. The parent
retains `/proc/PID/fd/N` while the sole tracee thread is stopped at the original
`mmap` entry. It checks regular-file metadata, reads bounded ELF headers and
hashes through positional reads, preserving the application's file position.
The observation is published only after the kernel reports a successful mapping.
The parent retains the descriptor until process exit and checks metadata again.
Paths are diagnostic hints; within-run identity uses the held device and inode.
This works with this host's Btrfs libraries, whose pathname-stat and proc-maps
device numbers differ. Dropping the device comparison is not a valid fallback.

The ledger follows successful `mmap`, `munmap`, `mremap` and actual `brk` results,
including anonymous replacements and heap shrinkage. Each loader OPEN is bound
to a held ELF only if its dynamic section and every file-backed PT_LOAD extent
still have that backing object at the expected offset. Anonymous BSS after the
file-backed extent is outside this check. Changed backing metadata, missing
ranges and unsupported mapping operations invalidate capture.

This temporary profile rejects io_uring operations, shared-memory attachment
and detachment, legacy `uselib`, `remap_file_pages`, the x86 vDSO mapping commands,
huge-page mappings (including implicit hugetlbfs mappings), and moving an observed
ELF mapping with `mremap`. Those routes need explicit support before extending
the profile. Native regressions reproduced stale associations through SHM_REMAP
and heap shrinkage; they now fail capture. The io_uring restriction also prevents
kernel workers from changing the shared descriptor table while userspace stops.

File bounds are 512 ELF files, 512 MiB per file, 2 GiB in total, 256 program
headers per ELF and 4,096 current mapped regions. All descriptors remain in the
parent. Neither mapped mode nor default mode changes the memory-only observer.

## Held executable and interpreter

An optional launch profile accepts an absolute ELF executable and a new absolute
output directory. It retains a prepared copy and a `launch.json` report there:

```bash
timeout 30s python3 scripts/cfd/runtime-capture/supervise.py \
  --observer "$capture_root/observer.so" --trace "$capture_root/held.trace" \
  --runtime-files --launch-dir "$capture_root/managed" \
  -- /absolute/path/to/a/single-threaded-program its-arguments
```

Preparation changes only the single validated PT_INTERP field to
`/proc/self/fd/198`, with zero padding. It records the original bytes, replacement
bytes, offset, and source/prepared/interpreter hashes. The original slot must be
large enough and at most 4,096 bytes, with one terminal NUL and an absolute path.
The profile requires ELF64 little-endian x86-64, an ET_DYN interpreter, bounded
program headers and unambiguous file-backed program-header placement.

The child executes the prepared ELF through a held read-only descriptor. Its
interpreter descriptor is also close-on-exec: the kernel opens PT_INTERP before
closing these descriptors. Both reserved launch handles are closed before
application code runs. The parent compares `/proc/PID/exe` with its held prepared
file at the initial EXEC stop, before any userspace instruction. It derives the
executable load bias from the complete program-header table and AT_PHDR, checks
AT_PHENT/AT_PHNUM/AT_ENTRY, and uses AT_BASE for the interpreter. Every expected
file-backed load range must match the kernel's current offsets and ranges.
Those exact ranges seed the normal mapping ledger for later callback checks.

A one-page parent mapping of each held file supplies its kernel maps device/inode
as an additional consistency check. That tuple is not globally unique across
Btrfs subvolumes; it never selects files or unrelated ranges. Identity comes from
the owned executable/interpreter descriptor route. The parent retains source,
prepared and interpreter handles and checks them through process completion.

This is a managed relocation: argv[0], `/proc/self/exe`, `$ORIGIN` and executable-
relative resource lookup may change. The eventual installer must supply and
qualify the complete managed layout. This development option does not install
or activate a production CFD setup.

## Formats and remaining work

### Shared thread group

Add `--threads` together with `--runtime-files --launch-dir /new/absolute/path`
to use the seized transport. A parent-owned bootstrap pipe prevents exec before
attachment. The read handle is moved if it collides with reserved interpreter
descriptor 198. The child closes it before exec; no collector handles remain
inside application code.

The parent tracks actual clone events and inherited newborn stops, including
either delivery order. Every child must belong to the owned thread group and
share its VM, descriptor table and signal handlers. Before inspecting a mapping
entry, mutable clone3 arguments or a loader notification, the parent stops all
other live threads. Only that operation's owner resumes until its syscall result
is observed. Interrupted peer stops remain queued and cannot consume the owner's
pending mapping operation. Backing descriptors are retained through the stopped
owner's `/proc/TID/fd/N`, including after the original leader calls pthread_exit.

Each thread has both an exit-stop record and an actual terminal wait. Normal
exit_group can invalidate a peer's already-reported syscall stop: ptrace may
return ESRCH, or syscall inspection may return NONE at the newer exit stop.
The collector then discards that thread's stale queued stop and waits for fresh
exit evidence before treating it as quiescent. Later ordinary activity fails
capture. An exclusive mapping owner dying without its syscall result still
fails; no mapping result is invented to accept shutdown. Cancellation and parent
death kill the owned group, and cleanup drains actual terminal waits.

Limits are 256 active threads and 4,096 births, with no TID reuse. Nonsharing
clones, process creation, re-exec, descriptor-table unshare and job control are
unsupported, in addition to the mapping restrictions above. The observer and
held launch semantics are unchanged.

The `AEROTUI-AUDIT-THREADED` v1 format retains the actual notification owner TID,
THREAD_START parent/flags, THREAD_EXIT_STOP and THREAD_EXIT. Its bounded parser
checks complete thread lifecycles before projecting the mapped v2 stream. An
OPEN association must be the immediately adjacent raw record from the same
thread, including across lifecycle records. Its result also always returns
`executionVerified: false`.

Native tests cover concurrent dlopen/mmap, descriptor reuse, newborn ordering,
leader-first exit, interrupted reads, handled signals, worker-pool shutdown and
the stale-stop race, unsupported operations, cancellation and supervisor death.
A real two-thread SU2 one-iteration comparison preserves history, surface CSV
and binary restart byte for byte. This is diagnostic mechanics and output
preservation evidence, not numerical qualification or general process coverage.

### Parser contract

The `AEROTUI-AUDIT-NOTIFICATIONS` v1 header contains the owned process ID. Each
line has a contiguous supervisor sequence, process ID and record kind. `EXEC`,
`SIGNAL`, `EXIT`, `SIGNAL_EXIT` and `COMPLETE` describe the owned process.
`NOTIFY` records carry VERSION, OPEN, PREINIT, CLOSE and END callbacks; paths are
hex encoded and addresses remain unsigned 64-bit decimal strings. ERROR records
invalidate the capture. `qualification/runtime-audit.ts` validates this bounded
format and **always returns `executionVerified: false`**.

Mapped mode uses an `AEROTUI-AUDIT-MAPPED` v1 header and adds FILE, MMAP, MUNMAP,
MREMAP, BRK, OBJECT_FILE and terminal FILE_CHECK records. Initial executable and
interpreter callbacks remain explicit UNVERIFIED_OBJECT records; vDSO has its
own association kind. Held launch uses v2, a LAUNCH transformation record and
two INITIAL_OBJECT associations instead of those unverified initial records.
LAUNCH permits fewer than 17,408 characters to retain both bounded hex fields;
all other mapped records remain below 12,288 characters.
`qualification/runtime-mapped.ts` validates the bounded
record stream, replays current ranges and projects the notification lifecycle
through the original parser. Full ELF-segment checks are performed by the parent
against its held file contents; the parser cannot re-read contents from a hash.
It too **always returns `executionVerified: false`**.

Full runtime normalization, process trees, per-solve currentness, cache
invalidation, accepted managed layouts and native packaging remain issue
[#390](https://github.com/sebishogun/Aerotui/issues/390). This format cannot be
substituted for the qualification contract's required runtime identity/capture.

The rejected prototype kept trace/backing descriptors inside the solver. A
real descriptor-reuse fixture caused it to append audit records to application
output. That implementation was removed. The maintained replacement test
closes/reuses descriptors 3–63 and verifies exact output preservation.

Run the native and parser selection:

```bash
AEROTUI_RUN_CFD_RUNTIME_INTEGRATION=1 bun test \
  src/__tests__/integration/cfd-runtime-audit.integration.test.ts \
  src/__tests__/integration/cfd-runtime-threads.integration.test.ts \
  src/__tests__/integrations/cfd/runtime-audit.test.ts \
  src/__tests__/integrations/cfd/runtime-mapped.test.ts
```

Native tests are opt-in and skip outside Linux x64. Set
`AEROTUI_RETAIN_CFD_RUNTIME_EVIDENCE=1` to retain their temporary fixtures.

References: [glibc audit callbacks](https://man7.org/linux/man-pages/man7/rtld-audit.7.html),
[ptrace](https://man7.org/linux/man-pages/man2/ptrace.2.html),
[kernel ptrace stop transitions](https://raw.githubusercontent.com/torvalds/linux/v6.12/kernel/ptrace.c),
[kernel group exit](https://raw.githubusercontent.com/torvalds/linux/v6.12/kernel/exit.c),
[original descriptors](https://man7.org/linux/man-pages/man5/proc_pid_fd.5.html),
[mmap](https://man7.org/linux/man-pages/man2/mmap.2.html),
[filesystem identification](https://man7.org/linux/man-pages/man2/statfs.2.html),
[ELF kernel loading](https://raw.githubusercontent.com/torvalds/linux/v6.12/fs/binfmt_elf.c),
[descriptor execution](https://man7.org/linux/man-pages/man2/execveat.2.html),
[cross-process reads](https://man7.org/linux/man-pages/man2/process_vm_readv.2.html),
[parent-death signals](https://man7.org/linux/man-pages/man2/PR_SET_PDEATHSIG.2const.html),
and [Python signal restoration](https://docs.python.org/3/library/subprocess.html).
