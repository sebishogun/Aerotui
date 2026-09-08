"""Owned SEIZE transport with exclusive mapping syscalls for one thread group.

The CLI supplies its transport primitives so exceptions and signal handling stay
shared with the existing single-thread collector. No application descriptors or
registers are injected, and this diagnostic profile does not qualify execution.
"""
import collections
import ctypes
import errno
import os
import signal
import struct
from dataclasses import dataclass
from runtime_files import MappingLedger

SEIZE, INTERRUPT, GETEVENTMSG = 0x4206, 0x4207, 0x4201
WALL = 0x40000000
TRACECLONE, TRACEEXIT = 0x8, 0x40
MAPPING_CALLS = (9, 11, 12, 25)
REQUIRED_CLONE = 0x100 | 0x400 | 0x800 | 0x10000  # VM, FILES, SIGHAND, THREAD
ALLOWED_CLONE = REQUIRED_CLONE | 0x200 | 0x40000 | 0x80000 | 0x100000 | 0x200000 | 0x1000000


@dataclass
class Task:
    state: str = "running"
    ready: bool = False
    signal: int = 0
    parent: int | None = None


class ThreadCapture:
    def __init__(self, args, trace, observer_fd, launch, api):
        self.args, self.trace, self.observer_fd, self.launch, self.api = args, trace, observer_fd, launch, api
        self.tasks = {}
        self.seen = set()
        self.events = collections.deque()
        self.statuses = {}
        self.exclusive = None
        self.operation = None
        self.clone_flags = None
        self.clone_child = None
        self.exec_seen = False
        self.ledger = None
        self.auxiliary = {}
        self.handshake = api.Handshake()
        self.current = None
        self.child = None

    def fail(self, message):
        raise self.api.CaptureError(message)

    def record(self, kind, *fields):
        self.trace.record(self.current, kind, *fields)

    def event_message(self, tid):
        value = ctypes.c_ulong()
        self.api.ptrace(GETEVENTMSG, tid, 0, ctypes.addressof(value))
        return value.value

    def receive(self):
        tid, status = os.waitpid(-1, WALL)
        unassociated = False
        if tid not in self.tasks:
            # A newborn can stop before its creator's CLONE event is delivered.
            if (self.exclusive is None or self.operation not in (56, 435)
                    or not os.WIFSTOPPED(status) or status >> 16 != 128
                    or os.WSTOPSIG(status) != signal.SIGTRAP or tid in self.seen):
                self.fail("unobserved process/thread")
            if len(self.tasks) >= 256 or len(self.seen) >= 4096:
                self.fail("thread inventory limit")
            self.tasks[tid] = Task(parent=None)
            self.seen.add(tid)
            unassociated = True
        task = self.tasks[tid]
        if os.WIFEXITED(status) or os.WIFSIGNALED(status):
            self.current = tid
            if os.WIFEXITED(status):
                self.record("THREAD_EXIT", os.WEXITSTATUS(status))
            else:
                self.record("THREAD_SIGNAL_EXIT", os.WTERMSIG(status))
            self.statuses[tid] = status
            del self.tasks[tid]
            self.events = collections.deque(event for event in self.events if event[0] != tid)
            if self.exclusive == tid:
                self.fail("thread exited before exclusive syscall completion")
            return None
        if not os.WIFSTOPPED(status):
            self.fail("unexpected thread wait status")
        if status >> 16 == 6:  # EXIT stop precedes delayed leader reaping.
            self.current = tid
            self.record("THREAD_EXIT_STOP", self.event_message(tid))
            task.state, task.ready = "exiting", False
            self.events = collections.deque(event for event in self.events if event[0] != tid)
            try:
                self.api.ptrace(self.api.CONT, tid)
            except self.api.CaptureError:
                if ctypes.get_errno() != errno.ESRCH:
                    raise
                # The confirmed exit stop is retained; actual reaping remains
                # mandatory even if a fatal signal already advanced the task.
            if self.exclusive == tid:
                self.fail("thread exited before exclusive syscall completion")
            return None
        if task.state in ("awaiting-exit", "exiting"):
            self.fail("thread resumed activity after its stop became unavailable")
        task.state, task.ready = "stopped", False
        if unassociated:
            self.events.append((tid, status))
            return None
        return tid, status

    def await_exit(self, tid):
        task = self.tasks[tid]
        if task.state != "stopped":
            self.fail("unavailable stop belongs to a non-stopped thread")
        # exit_group can invalidate a peer's already-reported ptrace stop.
        # Neither ESRCH nor syscall-info NONE proves termination: keep the TID
        # non-quiescent until a fresh EXIT stop or actual terminal wait arrives.
        task.state, task.ready, task.signal = "awaiting-exit", False, 0
        self.events = collections.deque(event for event in self.events if event[0] != tid)

    def resume(self, tid, delivered=0):
        task = self.tasks[tid]
        if task.state != "stopped":
            self.fail("attempted to resume a non-stopped thread")
        task.ready, task.signal = True, delivered
        if self.exclusive is None or self.exclusive == tid:
            try:
                self.api.ptrace(self.api.SYSCALL, tid, 0, delivered)
            except self.api.CaptureError:
                if ctypes.get_errno() != errno.ESRCH:
                    raise
                self.await_exit(tid)
                return
            task.state, task.ready, task.signal = "running", False, 0

    def release(self):
        self.exclusive = self.operation = self.clone_flags = self.clone_child = None
        # A peer's queued syscall entry must be inspected before it executes.
        # Only already-processed stops are eligible for immediate resumption.
        for tid, task in list(self.tasks.items()):
            if task.state == "stopped" and task.ready:
                self.resume(tid, task.signal)

    def quiesce(self, owner):
        for tid, task in list(self.tasks.items()):
            if tid != owner and task.state == "running":
                try:
                    self.api.ptrace(INTERRUPT, tid)
                except self.api.CaptureError:
                    if ctypes.get_errno() != errno.ESRCH:
                        raise
        while any(tid != owner and task.state in ("running", "starting", "awaiting-exit") for tid, task in self.tasks.items()):
            event = self.receive()
            if event is not None:
                self.events.append(event)
        if owner not in self.tasks or self.tasks[owner].state != "stopped":
            self.fail("exclusive syscall owner disappeared")

    def clone(self, tid, number, arguments):
        if number == 56:
            flags = arguments[0]
            if flags & 255:
                self.fail("thread clone must have zero exit signal")
        else:
            size = arguments[1]
            if size not in (64, 80, 88):
                self.fail("unsupported clone3 argument size")
            data = self.api.read_memory(tid, arguments[0], size)
            flags = struct.unpack_from("<Q", data)[0]
            if struct.unpack_from("<Q", data, 32)[0] or any(data[64:]):
                self.fail("unsupported clone3 process identity options")
        if flags & REQUIRED_CLONE != REQUIRED_CLONE or flags & ~ALLOWED_CLONE:
            self.fail("nonsharing or untraced thread creation is unsupported")
        self.clone_flags = flags

    def notify(self, tid, arguments):
        message = self.api.read_event(tid, arguments[1], arguments[2])
        self.handshake.accept(message)
        self.record("NOTIFY", message)
        fields = message.split("\t")
        if fields[0] != "OPEN":
            return
        cookie, base, dynamic = map(int, fields[1:4])
        if not fields[5]:
            backing = self.launch.object("executable", base, dynamic, self.ledger)
            self.record("INITIAL_OBJECT", cookie, backing.identifier, "executable")
        elif base == self.auxiliary[7]:
            backing = self.launch.object("loader", base, dynamic, self.ledger)
            self.record("INITIAL_OBJECT", cookie, backing.identifier, "loader")
        elif base == self.auxiliary[33]:
            self.record("VDSO_OBJECT", cookie)
        else:
            backing = self.ledger.object_file(base, dynamic)
            self.record("OBJECT_FILE", cookie, backing.identifier)

    def syscall(self, tid):
        info = ctypes.create_string_buffer(128)
        try:
            size = self.api.ptrace(self.api.GET_SYSCALL_INFO, tid, len(info), ctypes.addressof(info))
        except self.api.CaptureError:
            if ctypes.get_errno() != errno.ESRCH:
                raise
            self.await_exit(tid)
            return
        if size < 24 or struct.unpack_from("<I", info.raw, 4)[0] != self.api.ARCH_X64:
            self.fail("unsupported syscall ABI")
        if size == 24 and info.raw[0] == 0:
            self.await_exit(tid)
            return
        if info.raw[0] == 1 and size >= 80:
            number, *arguments = struct.unpack_from("<7Q", info.raw, 24)
            if number & 0x40000000 or number in (57, 58):
                self.fail("process creation or x32 syscalls are unsupported")
            if self.exec_seen and number in (59, 322):
                self.fail("re-exec is unsupported by the threaded collector")
            if self.ledger is None:
                if number in (56, 435):
                    self.fail("thread creation before initial exec is unsupported")
                self.resume(tid)
                return
            if number in (425, 426, 427, 30, 67, 134, 216, 272):
                self.fail("unsupported mapping or descriptor-table operation")
            if number == 436 and arguments[2] & 2:
                self.fail("descriptor-table unshare is unsupported")
            if number == 158 and arguments[0] in (0x2001, 0x2002, 0x2003):
                self.fail("vDSO remapping is unsupported")
            notification = number == 39 and arguments[0] == self.api.TAG
            if number in (*MAPPING_CALLS, 56, 435) or notification:
                if self.exclusive is not None:
                    self.fail("overlapping exclusive syscall entries")
                self.quiesce(tid)
                self.current, self.exclusive, self.operation = tid, tid, number
                if number in (56, 435):
                    self.clone(tid, number, arguments)
                elif notification:
                    self.notify(tid, arguments)
                else:
                    self.ledger.enter(number, arguments, owner_pid=tid)
            self.resume(tid)
        elif info.raw[0] == 2 and size >= 33 and info.raw[32] in (0, 1):
            if self.exclusive == tid:
                if self.operation in MAPPING_CALLS:
                    self.ledger.leave(struct.unpack_from("<q", info.raw, 24)[0], bool(info.raw[32]))
                elif self.operation in (56, 435):
                    value = struct.unpack_from("<q", info.raw, 24)[0]
                    if (info.raw[32] and self.clone_child is not None) or (not info.raw[32] and value != self.clone_child):
                        self.fail("clone result differs from observed thread birth")
                self.release()
            # A parked peer's interrupted syscall exit never consumes the
            # mapping ledger's pending operation belonging to another TID.
            self.resume(tid)
        else:
            self.fail("missing syscall entry/exit classification")

    def handle(self, tid, status):
        self.current = tid
        event, stop = status >> 16, os.WSTOPSIG(status)
        if event == 4:
            if self.exec_seen or tid != self.child:
                self.fail("unexpected thread exec")
            self.exec_seen = True
            self.record("EXEC")
            with open(f"/proc/{tid}/auxv", "rb") as source:
                data = source.read(65537)
            if not data or len(data) > 65536 or len(data) % 16:
                self.fail("invalid auxiliary vector")
            for kind, value in struct.iter_unpack("<QQ", data):
                if kind == 0:
                    break
                if kind in self.auxiliary:
                    self.fail("duplicate auxiliary vector entry")
                self.auxiliary[kind] = value
            if not self.auxiliary.get(7) or not self.auxiliary.get(33):
                self.fail("missing interpreter or vDSO auxiliary address")
            self.ledger = MappingLedger(tid, self.record)
            self.launch.bind(self.ledger, self.auxiliary)
        elif event == 3:
            if self.exclusive != tid or self.operation not in (56, 435) or self.clone_flags is None:
                self.fail("unobserved clone event")
            child = self.event_message(tid)
            if self.clone_child is not None:
                self.fail("duplicate clone event")
            self.clone_child = child
            if child not in self.tasks:
                if child in self.seen or len(self.tasks) >= 256 or len(self.seen) >= 4096:
                    self.fail("duplicate or excessive thread identity")
                self.seen.add(child)
                self.tasks[child] = Task(state="starting")
            task = self.tasks[child]
            if task.parent is not None:
                self.fail("duplicate thread creation")
            with open(f"/proc/{child}/status", "rb") as source:
                status_data = source.read(65537)
            group = [line.split()[1] for line in status_data.splitlines() if line.startswith(b"Tgid:")]
            if len(status_data) > 65536 or group != [str(self.child).encode()]:
                self.fail("cloned task is outside the owned thread group")
            task.parent = tid
            self.record("THREAD_START", child, self.clone_flags)
        elif event == 128 and stop == signal.SIGTRAP:
            if tid != self.child and self.tasks[tid].parent is None:
                self.fail("unassociated initial thread stop")
        elif event:
            self.fail("unsupported thread ptrace event")
        elif stop == (signal.SIGTRAP | 0x80):
            self.syscall(tid)
            return
        elif stop in (signal.SIGSTOP, signal.SIGTSTP, signal.SIGTTIN, signal.SIGTTOU):
            self.fail("job-control stop is unsupported")
        else:
            self.record("SIGNAL", stop)
            self.resume(tid, stop)
            return
        self.resume(tid)

    def cleanup(self):
        for tid in list(self.tasks):
            try:
                os.kill(tid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        while self.tasks:
            try:
                tid, status = os.waitpid(-1, WALL)
            except ChildProcessError:
                self.tasks.clear()
                break
            except InterruptedError:
                continue
            if os.WIFEXITED(status) or os.WIFSIGNALED(status):
                self.tasks.pop(tid, None)
            elif os.WIFSTOPPED(status):
                try:
                    self.api.ptrace(self.api.CONT, tid, 0, signal.SIGKILL)
                except self.api.CaptureError:
                    pass

    def run(self):
        environment = dict(os.environ)
        if environment.get("LD_AUDIT"):
            self.fail("an existing LD_AUDIT profile is unsupported")
        parent = os.getpid()
        environment["LD_AUDIT"] = f"/proc/{parent}/fd/{self.observer_fd}"
        read_fd, write_fd = os.pipe2(os.O_CLOEXEC)
        try:
            self.child = os.fork()
            if self.child == 0:
                self.api.child_main(parent, self.args.command, environment, self.launch, read_fd)
            self.tasks[self.child] = Task(parent=parent)
            self.seen.add(self.child)
            os.close(read_fd)
            read_fd = -1
            self.api.ptrace(SEIZE, self.child, 0, self.api.OPTIONS | TRACECLONE | TRACEEXIT)
            self.api.ptrace(INTERRUPT, self.child)
            bootstrap = self.receive()
            if bootstrap is None or bootstrap[0] != self.child or bootstrap[1] >> 16 != 128:
                self.fail("missing owned seized bootstrap stop")
            self.trace.write(f"AEROTUI-AUDIT-THREADED\t1\t{self.child}")
            if os.write(write_fd, b"R") != 1:
                self.fail("short bootstrap write")
            os.close(write_fd)
            write_fd = -1
            self.resume(self.child)
            while self.tasks:
                event = self.events.popleft() if self.events and self.exclusive is None else self.receive()
                if event is not None:
                    self.handle(*event)
            self.current = self.child
            status = self.statuses[self.child]
            code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)
            if code:
                self.record("EXIT", code)
                return code
            if any(not os.WIFEXITED(value) or os.WEXITSTATUS(value) for value in self.statuses.values()):
                self.fail("a worker thread terminated unsuccessfully")
            if not (self.exec_seen and self.handshake.version and self.handshake.preinit and self.handshake.end):
                self.fail("incomplete threaded observer handshake/finalization")
            self.record("EXIT", 0)
            self.launch.check()
            self.ledger.finish()
            self.record("COMPLETE")
            return 0
        finally:
            for fd in (read_fd, write_fd):
                if fd >= 0:
                    os.close(fd)
            try:
                self.cleanup()
            finally:
                if self.ledger is not None:
                    self.ledger.close()


def collect_threaded(args, trace, observer_fd, launch, api):
    return ThreadCapture(args, trace, observer_fd, launch, api).run()
