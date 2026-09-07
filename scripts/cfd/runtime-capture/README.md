# Diagnostic loader notification transport

This is an opt-in development tool for Linux x86-64 and glibc, requiring a C
compiler, Python 3, procfs access and `PTRACE_GET_SYSCALL_INFO` support. It is not
installed or invoked by normal AeroTUI startup, dependency detection or solves.
It does not create qualification evidence or identify loaded file contents.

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

This first transport accepts a single process and thread. It rejects fork,
vfork, clone and clone3 before those syscalls execute; this also excludes
`CLONE_UNTRACED`. Re-exec and job-control stops are unsupported and terminate the
owned diagnostic command with a capture error. Only the launcher's own bootstrap
SIGSTOP is suppressed. OpenMP and MPI runs therefore need later supervision work.

Limits are 8,448 bytes per notification, 4,095 bytes per encoded path, 512 object
opens, 100,000 trace records and 16 MiB total trace output. A lower output cap can
be selected with `--max-trace-bytes`. Exhaustion or transport failure kills and
reaps the owned command, retains available diagnostics and returns 125. A native
nonzero exit is preserved as a nonzero wrapper status; native signal exits use
128 plus the signal number. A successful solver exit without the required
observer handshake/finalization also fails capture.

## Format and remaining work

The `AEROTUI-AUDIT-NOTIFICATIONS` v1 header contains the owned process ID. Each
line has a contiguous supervisor sequence, process ID and record kind. `EXEC`,
`SIGNAL`, `EXIT`, `SIGNAL_EXIT` and `COMPLETE` describe the owned process.
`NOTIFY` records carry VERSION, OPEN, PREINIT, CLOSE and END callbacks; paths are
hex encoded and addresses remain unsigned 64-bit decimal strings. ERROR records
invalidate the capture. `qualification/runtime-audit.ts` validates this bounded
format and **always returns `executionVerified: false`**.

These callbacks do not establish which file contents executed. Original mmap
file descriptors, the kernel-loaded interpreter, mapping/callback association,
runtime normalization, threads/process trees, per-solve currentness, cache
invalidation and accepted native packaging remain issue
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
  src/__tests__/integrations/cfd/runtime-audit.test.ts
```

Native tests are opt-in and skip outside Linux x64. Set
`AEROTUI_RETAIN_CFD_RUNTIME_EVIDENCE=1` to retain their temporary fixtures.

References: [glibc audit callbacks](https://man7.org/linux/man-pages/man7/rtld-audit.7.html),
[ptrace](https://man7.org/linux/man-pages/man2/ptrace.2.html),
[cross-process reads](https://man7.org/linux/man-pages/man2/process_vm_readv.2.html),
[parent-death signals](https://man7.org/linux/man-pages/man2/PR_SET_PDEATHSIG.2const.html),
and [Python signal restoration](https://docs.python.org/3/library/subprocess.html).
