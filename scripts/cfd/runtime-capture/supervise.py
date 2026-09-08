#!/usr/bin/env python3
"""Linux x64 diagnostic notification transport, NOT runtime qualification.

Run only through an owned process runner with a deadline. Default mode supports
one thread; the optional seized mode supports one shared-memory thread group.
Process creation and job-control stops fail. Complete identity is not claimed.
"""
import argparse
import ctypes
import fcntl
import os
import platform
import re
import signal
import stat
import struct
import sys
from runtime_files import MappingLedger, RuntimeFileError
from held_launch import HeldLaunch

TAG = 0x4145524F54554931
MAX_EVENT = 8448
MAX_TRACE = 16 * 1024 * 1024
MAX_RECORDS = 100_000
TRACEME, CONT, SYSCALL = 0, 7, 24
SETOPTIONS, GET_SYSCALL_INFO = 0x4200, 0x420E
OPTIONS = 0x1 | 0x10 | 0x00100000  # TRACESYSGOOD, TRACEEXEC, EXITKILL
ARCH_X64 = 0xC000003E
libc = ctypes.CDLL(None, use_errno=True)
libc.ptrace.restype = ctypes.c_long
libc.ptrace.argtypes = [ctypes.c_uint, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p]
libc.prctl.restype = ctypes.c_int
libc.prctl.argtypes = [ctypes.c_int, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]


class Iovec(ctypes.Structure):
    _fields_ = [("base", ctypes.c_void_p), ("length", ctypes.c_size_t)]


libc.process_vm_readv.restype = ctypes.c_ssize_t
libc.process_vm_readv.argtypes = [ctypes.c_int, ctypes.POINTER(Iovec), ctypes.c_ulong,
                                ctypes.POINTER(Iovec), ctypes.c_ulong, ctypes.c_ulong]


class CaptureError(Exception):
    pass


def ptrace(request, pid, address=0, data=0):
    ctypes.set_errno(0)
    result = libc.ptrace(request, pid, address, data)
    if result == -1 and ctypes.get_errno():
        raise CaptureError(f"ptrace {request:#x}: {os.strerror(ctypes.get_errno())}")
    return result


class Trace:
    def __init__(self, path, limit):
        self.fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC | os.O_NOFOLLOW, 0o600)
        self.limit, self.size, self.sequence = limit, 0, 0

    def write(self, line):
        data = (line + "\n").encode("ascii")
        if self.size + len(data) > self.limit or self.sequence > MAX_RECORDS:
            raise CaptureError("trace limit exceeded")
        offset = 0
        while offset < len(data):
            count = os.write(self.fd, data[offset:])
            if count <= 0:
                raise CaptureError("short trace write")
            offset += count
        self.size += len(data)

    def record(self, pid, kind, *fields):
        self.sequence += 1
        self.write("\t".join(map(str, (self.sequence, pid, kind, *fields))))


def read_memory(pid, address, size):
    if not 0 < size <= MAX_EVENT or not 0 < address < (1 << 64) - size:
        raise CaptureError("invalid notification bounds")
    buffer = ctypes.create_string_buffer(size)
    local, remote = Iovec(ctypes.addressof(buffer), size), Iovec(address, size)
    count = libc.process_vm_readv(pid, ctypes.byref(local), 1, ctypes.byref(remote), 1, 0)
    if count != size:
        raise CaptureError("short notification read")
    return buffer.raw


def read_event(pid, address, size):
    try:
        text = read_memory(pid, address, size).decode("ascii")
    except UnicodeDecodeError as error:
        raise CaptureError("non-ASCII notification") from error
    if any(ord(c) < 32 and c != "\t" for c in text) or any(ord(c) > 126 for c in text):
        raise CaptureError("invalid notification character")
    return text


class Handshake:
    def __init__(self):
        self.version = self.preinit = self.end = False
        self.objects = 0
        self.active = set()
        self.main = None

    def accept(self, message):
        if self.end:
            raise CaptureError("notification after observer finalization")
        fields = message.split("\t")
        kind = fields[0]
        integer = r"(?:0|[1-9][0-9]{0,19})"
        if kind == "VERSION" and fields == ["VERSION", "2"] and not self.version:
            self.version = True
        elif not self.version:
            raise CaptureError("missing supported observer handshake")
        elif kind == "OPEN" and len(fields) == 6:
            if any(not re.fullmatch(integer, value) or int(value) >= 1 << 64 for value in fields[1:5]):
                raise CaptureError("invalid object notification")
            if not re.fullmatch(r"(?:[a-f0-9]{2}){0,4095}", fields[5]):
                raise CaptureError("invalid object path")
            if fields[1] == "0" or fields[3] == "0" or fields[1] in self.active:
                raise CaptureError("invalid or duplicate active object")
            try:
                path = bytes.fromhex(fields[5]).decode("utf-8")
            except UnicodeDecodeError as error:
                raise CaptureError("invalid object path encoding") from error
            if "\0" in path:
                raise CaptureError("NUL in object path")
            self.objects += 1
            if self.objects > 512:
                raise CaptureError("object limit exceeded")
            if not path:
                if self.main is not None:
                    raise CaptureError("duplicate main object")
                self.main = fields[1]
            self.active.add(fields[1])
        elif kind in ("PREINIT", "CLOSE") and len(fields) == 2 and re.fullmatch(integer, fields[1]):
            if int(fields[1]) == 0 or int(fields[1]) >= 1 << 64:
                raise CaptureError("invalid object cookie")
            if fields[1] not in self.active:
                raise CaptureError("unknown object cookie")
            if kind == "PREINIT":
                if self.preinit or fields[1] != self.main:
                    raise CaptureError("invalid observer preinit")
                self.preinit = True
            else:
                self.active.remove(fields[1])
        elif kind == "END" and fields == ["END"] and self.preinit:
            self.end = True
        else:
            raise CaptureError("invalid observer notification")


def child_main(parent, command, environment, launch=None, bootstrap_fd=None):
    try:
        # Protect the fork-to-ptrace window as well as later tracer death.
        if libc.prctl(1, signal.SIGKILL, 0, 0, 0) or os.getppid() != parent:
            os._exit(126)
        if launch is not None and bootstrap_fd == 198:
            # The pipe can occupy the launch profile's interpreter slot in a
            # valid descriptor layout. Move it before that slot is replaced.
            bootstrap_fd = fcntl.fcntl(bootstrap_fd, fcntl.F_DUPFD_CLOEXEC, 3)
            os.close(198)
        retained = launch.child_descriptors() if launch is not None else ()
        # This post-fork child is single-threaded. Snapshot actual descriptors;
        # Python builds without close_range otherwise loop over billions of
        # numbers in closerange(3, INT_MAX). listdir closes its own handle.
        for name in os.listdir("/proc/self/fd"):
            descriptor = int(name)
            if descriptor >= 3 and descriptor not in retained and descriptor != bootstrap_fd:
                try:
                    os.close(descriptor)
                except OSError as error:
                    if error.errno != 9:  # The listdir handle is already closed.
                        raise
        if bootstrap_fd is None:
            ptrace(TRACEME, 0)
            os.kill(os.getpid(), signal.SIGSTOP)
        else:
            if os.read(bootstrap_fd, 1) != b"R":
                os._exit(126)
            os.close(bootstrap_fd)
        # Match subprocess restore_signals: Python ignores these signals,
        # and exec preserves ignored dispositions in the solver otherwise.
        for name in ("SIGPIPE", "SIGXFZ", "SIGXFSZ"):
            number = getattr(signal, name, None)
            if number is not None:
                signal.signal(number, signal.SIG_DFL)
        if launch is not None:
            os.execve(retained[0], [launch.path, *command[1:]], environment)
        else:
            os.execvpe(command[0], command, environment)
    except BaseException:
        os._exit(126)


def terminate_and_reap(pid):
    try:
        os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    while True:
        try:
            waited, status = os.waitpid(pid, 0)
        except ChildProcessError:
            return
        except InterruptedError:
            continue
        if waited == pid and (os.WIFEXITED(status) or os.WIFSIGNALED(status)):
            return
        try:
            ptrace(CONT, pid, 0, signal.SIGKILL)
        except CaptureError:
            pass


def collect(args, trace, observer_fd, launch=None):
    environment = dict(os.environ)
    if environment.get("LD_AUDIT"):
        raise CaptureError("an existing LD_AUDIT profile is unsupported")
    # Keep the only observer descriptor in the parent. The child closes its
    # inherited copy; glibc opens this magic link using an independent handle.
    parent = os.getpid()
    environment["LD_AUDIT"] = f"/proc/{parent}/fd/{observer_fd}"
    child = os.fork()
    if child == 0:
        child_main(parent, args.command, environment, launch)
    reaped = False
    ledger = None
    auxiliary = {}
    try:
        header = "AEROTUI-AUDIT-MAPPED" if args.runtime_files else "AEROTUI-AUDIT-NOTIFICATIONS"
        trace.write(f"{header}\t{2 if launch is not None else 1}\t{child}")
        waited, status = os.waitpid(child, 0)
        if waited != child or not os.WIFSTOPPED(status) or os.WSTOPSIG(status) != signal.SIGSTOP:
            if os.WIFEXITED(status) or os.WIFSIGNALED(status):
                reaped = True
            raise CaptureError("missing owned bootstrap stop")
        ptrace(SETOPTIONS, child, 0, OPTIONS)
        ptrace(SYSCALL, child)
        exec_seen = False
        handshake = Handshake()
        while True:
            waited, status = os.waitpid(child, 0)
            if os.WIFEXITED(status):
                reaped = True
                code = os.WEXITSTATUS(status)
                trace.record(child, "EXIT", code)
                if code == 0:
                    if not (exec_seen and handshake.version and handshake.preinit and handshake.end):
                        raise CaptureError("incomplete observer handshake/finalization")
                    if ledger is not None:
                        if launch is not None:
                            launch.check()
                        ledger.finish()
                    trace.record(child, "COMPLETE")
                return code
            if os.WIFSIGNALED(status):
                reaped = True
                number = os.WTERMSIG(status)
                trace.record(child, "SIGNAL_EXIT", number)
                return 128 + number
            if waited != child or not os.WIFSTOPPED(status):
                raise CaptureError("unexpected wait status")
            stop = os.WSTOPSIG(status)
            event = status >> 16
            if event == 4:  # PTRACE_EVENT_EXEC
                if exec_seen:
                    raise CaptureError("re-exec is unsupported by this transport")
                exec_seen = True
                trace.record(child, "EXEC")
                if args.runtime_files:
                    with open(f"/proc/{child}/auxv", "rb") as source:
                        data = source.read(65537)
                    if not data or len(data) > 65536 or len(data) % 16:
                        raise CaptureError("invalid auxiliary vector")
                    for kind, value in struct.iter_unpack("<QQ", data):
                        if kind == 0:
                            break
                        if kind in auxiliary:
                            raise CaptureError("duplicate auxiliary vector entry")
                        auxiliary[kind] = value
                    if not auxiliary.get(7) or not auxiliary.get(33):
                        raise CaptureError("missing interpreter or vDSO auxiliary address")
                    ledger = MappingLedger(child, lambda *fields: trace.record(child, *fields))
                    if launch is not None:
                        launch.bind(ledger, auxiliary)
            elif event:
                raise CaptureError("unsupported ptrace event")
            elif stop == (signal.SIGTRAP | 0x80):
                info = ctypes.create_string_buffer(128)
                size = ptrace(GET_SYSCALL_INFO, child, len(info), ctypes.addressof(info))
                if size < 24 or struct.unpack_from("<I", info.raw, 4)[0] != ARCH_X64:
                    raise CaptureError("unsupported syscall ABI")
                if info.raw[0] == 1:  # Kernel-classified syscall entry.
                    if size < 80:
                        raise CaptureError("short syscall-entry information")
                    number, *arguments = struct.unpack_from("<7Q", info.raw, 24)
                    # Reject *before* execution, including clone3's mutable
                    # argument block and CLONE_UNTRACED. No descendant escapes.
                    if number in (56, 57, 58, 435):
                        raise CaptureError("process/thread creation is unsupported by this transport")
                    if number & 0x40000000:
                        raise CaptureError("x32 syscalls are unsupported")
                    if ledger is not None:
                        # io_uring can install/close descriptors from kernel
                        # workers while the userspace thread is ptrace-stopped.
                        if number in (425, 426, 427):
                            raise CaptureError("io_uring is unsupported by the mapped-file collector")
                        if number in (30, 67, 134, 216):  # shmat, shmdt, uselib, remap_file_pages
                            raise CaptureError("legacy mapping operation is unsupported by the mapped-file collector")
                        if number == 158 and arguments[0] in (0x2001, 0x2002, 0x2003):
                            raise CaptureError("vDSO remapping is unsupported by the mapped-file collector")
                        ledger.enter(number, arguments)
                    if number == 39 and arguments[0] == TAG:
                        message = read_event(child, arguments[1], arguments[2])
                        if not exec_seen:
                            raise CaptureError("notification before exec")
                        handshake.accept(message)
                        trace.record(child, "NOTIFY", message)
                        fields = message.split("\t")
                        if ledger is not None and fields[0] == "OPEN":
                            cookie, base, dynamic = map(int, fields[1:4])
                            if fields[5] == "":
                                if launch is None:
                                    trace.record(child, "UNVERIFIED_OBJECT", cookie, "executable")
                                else:
                                    backing = launch.object("executable", base, dynamic, ledger)
                                    trace.record(child, "INITIAL_OBJECT", cookie, backing.identifier, "executable")
                            elif base == auxiliary[7]:
                                if launch is None:
                                    trace.record(child, "UNVERIFIED_OBJECT", cookie, "loader")
                                else:
                                    backing = launch.object("loader", base, dynamic, ledger)
                                    trace.record(child, "INITIAL_OBJECT", cookie, backing.identifier, "loader")
                            elif base == auxiliary[33]:
                                trace.record(child, "VDSO_OBJECT", cookie)
                            else:
                                backing = ledger.object_file(base, dynamic)
                                trace.record(child, "OBJECT_FILE", cookie, backing.identifier)
                elif info.raw[0] == 2 and size >= 33:
                    if info.raw[32] not in (0, 1):
                        raise CaptureError("invalid syscall-exit status")
                    if ledger is not None:
                        ledger.leave(struct.unpack_from("<q", info.raw, 24)[0], bool(info.raw[32]))
                else:
                    raise CaptureError("missing syscall entry/exit classification")
            elif stop in (signal.SIGSTOP, signal.SIGTSTP, signal.SIGTTIN, signal.SIGTTOU):
                raise CaptureError("job-control stop is unsupported by this transport")
            else:
                # Only the owned bootstrap stop is suppressed. Preserve real
                # signal delivery, including application SIGTRAP and SIGTERM.
                trace.record(child, "SIGNAL", stop)
                ptrace(SYSCALL, child, 0, stop)
                continue
            ptrace(SYSCALL, child)
    finally:
        try:
            if not reaped:
                terminate_and_reap(child)
        finally:
            if ledger is not None:
                ledger.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--observer", required=True)
    parser.add_argument("--trace", required=True)
    parser.add_argument("--max-trace-bytes", type=int, default=MAX_TRACE)
    parser.add_argument("--runtime-files", action="store_true", help="retain original mmap backing files (diagnostic, initial ELF loads unverified)")
    parser.add_argument("--launch-dir", help="prepare and verify held initial ELF objects in this new directory (requires --runtime-files)")
    parser.add_argument("--threads", action="store_true", help="capture a shared-memory thread group (requires --runtime-files and --launch-dir)")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.command[:1] == ["--"]:
        args.command = args.command[1:]
    if sys.platform != "linux" or platform.machine() != "x86_64":
        parser.error("this transport requires Linux x86-64")
    if not args.command or not 1 <= args.max_trace_bytes <= MAX_TRACE:
        parser.error("a command and a trace limit in 1..16777216 are required")
    if args.launch_dir and not args.runtime_files:
        parser.error("--launch-dir requires --runtime-files")
    if args.threads and (not args.runtime_files or not args.launch_dir):
        parser.error("--threads requires --runtime-files and --launch-dir")

    def interrupted(number, _frame):
        raise CaptureError(f"supervisor interrupted by signal {number}")

    trace, observer_fd, launch = None, None, None
    try:
        for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(number, interrupted)
        observer_fd = os.open(args.observer, os.O_RDONLY | os.O_CLOEXEC | os.O_NONBLOCK | os.O_NOFOLLOW)
        if not stat.S_ISREG(os.fstat(observer_fd).st_mode):
            raise CaptureError("observer must be a regular file")
        trace = Trace(args.trace, args.max_trace_bytes)
        if args.launch_dir:
            launch = HeldLaunch(args.command[0], args.launch_dir)
        if args.threads:
            from thread_capture import collect_threaded
            return collect_threaded(args, trace, observer_fd, launch, sys.modules[__name__])
        return collect(args, trace, observer_fd, launch)
    except (CaptureError, RuntimeFileError, OSError, UnicodeError) as error:
        if trace is not None:
            try:
                # ASCII hex keeps error details inside one bounded record.
                detail = str(error).encode("utf-8")[:2048].hex()
                trace.record(os.getpid(), "ERROR", detail)
            except (CaptureError, OSError):
                pass
        print(f"CFD runtime capture failed: {error}", file=sys.stderr)
        return 125
    finally:
        if launch is not None:
            launch.close()
        if trace is not None:
            os.close(trace.fd)
        if observer_fd is not None:
            os.close(observer_fd)


if __name__ == "__main__":
    sys.exit(main())
