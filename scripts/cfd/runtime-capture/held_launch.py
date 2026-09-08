"""Explicit managed ELF launch for the Linux x64 diagnostic collector.

Only PT_INTERP changes. Relocating the executable changes $ORIGIN and
exe-relative lookup; this is a declared managed profile, not transparent exec.
"""
import ctypes
import fcntl
import json
import mmap
import os
import re
import stat
from runtime_files import (ELF_HEADER, PROGRAM_HEADER, PAGE, U64_MAX,
                           RuntimeFileError, capture_backing, exact_read, metadata)

METHOD = "pt-interp-fd198-cloexec-v1"
INTERPRETER_FD = 198
INTERPRETER_PATH = b"/proc/self/fd/198\0"


def read_maps(pid):
    with open(f"/proc/{pid}/maps", "rb") as source:
        data = source.read(1024 * 1024 + 1)
    lines = data.splitlines()
    if len(data) > 1024 * 1024 or len(lines) > 4096 or not data.endswith(b"\n"):
        raise RuntimeFileError("initial mapping inventory limit")
    result = []
    previous = 0
    for line in lines:
        if len(line) > 16384:
            raise RuntimeFileError("mapping record limit")
        match = re.match(rb"^([0-9a-f]+)-([0-9a-f]+) ([r-][w-][x-][ps]) ([0-9a-f]+) ([0-9a-f]+):([0-9a-f]+) ([0-9]+)(?:\s|$)", line)
        if match is None:
            raise RuntimeFileError("invalid mapping record")
        start, end = int(match[1], 16), int(match[2], 16)
        if start < previous or end <= start or end > U64_MAX or start % PAGE or end % PAGE:
            raise RuntimeFileError("invalid initial mapping range")
        previous = end
        result.append((start, end, int(match[4], 16),
                       (int(match[5], 16), int(match[6], 16), int(match[7])), match[3]))
    return result


def kernel_mapping_key(backing):
    # A consistency check derived from this held FD, not pathname stat. Btrfs
    # maps dev/inode omits subvolume identity: never use this tuple to discover
    # objects or seed unrelated VMAs. The owned kernel launch proves identity.
    with mmap.mmap(backing.fd, min(PAGE, backing.before.st_size),
                   flags=mmap.MAP_PRIVATE, prot=mmap.PROT_READ | mmap.PROT_WRITE) as sample:
        address = ctypes.addressof(ctypes.c_char.from_buffer(sample))
        matches = [region for region in read_maps("self") if region[0] == address and region[2] == 0]
        if len(matches) != 1 or not matches[0][3][2]:
            raise RuntimeFileError("could not identify held-file kernel mapping")
        return matches[0][3]


def held_file(path):
    fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC | os.O_NONBLOCK)
    try:
        backing = capture_backing(fd, os.readlink(os.fsencode(f"/proc/self/fd/{fd}")))
        fd = -1
        return backing
    finally:
        if fd >= 0:
            os.close(fd)


class HeldLaunch:
    def __init__(self, executable, directory):
        self.files = []
        self.path = os.path.join(directory, "solver")
        self.initial = {}
        try:
            if not os.path.isabs(executable) or not os.path.isabs(directory):
                raise RuntimeFileError("held launch requires absolute executable and launch directory")
            self.source = held_file(executable)
            self.files.append(self.source)
            if self.source.before.st_mode & (stat.S_ISUID | stat.S_ISGID) or not self.source.before.st_mode & 0o111:
                raise RuntimeFileError("unsupported executable permissions")
            header = ELF_HEADER.unpack(exact_read(self.source.fd, ELF_HEADER.size, 0))
            self.phoff, self.phsize, self.phcount = header[5], header[9], header[10]
            self.entry = header[4]
            entries = [PROGRAM_HEADER.unpack(exact_read(self.source.fd, self.phsize, self.phoff + i * self.phsize))
                       for i in range(self.phcount)]
            interps = [segment for segment in entries if segment[0] == 3]
            if len(interps) != 1:
                raise RuntimeFileError("held launch requires exactly one PT_INTERP")
            self.offset, size = interps[0][2], interps[0][5]
            if (not len(INTERPRETER_PATH) <= size <= 4096 or self.offset < ELF_HEADER.size
                    or self.offset > self.source.before.st_size - size
                    or (self.offset < self.phoff + self.phcount * self.phsize and self.offset + size > self.phoff)):
                raise RuntimeFileError("invalid or short PT_INTERP bounds")
            self.before = exact_read(self.source.fd, size, self.offset)
            if self.before[-1:] != b"\0" or self.before.count(b"\0") != 1 or not self.before.startswith(b"/"):
                raise RuntimeFileError("invalid PT_INTERP pathname")
            self.before[:-1].decode("utf-8", errors="strict")
            self.after = INTERPRETER_PATH.ljust(size, b"\0")
            self.loader = held_file(self.before[:-1])
            self.files.append(self.loader)
            loader_header = ELF_HEADER.unpack(exact_read(self.loader.fd, ELF_HEADER.size, 0))
            if loader_header[1] != 3:
                raise RuntimeFileError("held launch requires an ET_DYN interpreter")

            os.mkdir(directory, 0o700)
            directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
            try:
                writer = os.open("solver", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC | os.O_NOFOLLOW,
                                 0o500, dir_fd=directory_fd)
                try:
                    for offset in range(0, self.source.before.st_size, 65536):
                        chunk = bytearray(exact_read(self.source.fd, min(65536, self.source.before.st_size - offset), offset))
                        start, end = max(offset, self.offset), min(offset + len(chunk), self.offset + size)
                        if start < end:
                            chunk[start - offset:end - offset] = self.after[start - self.offset:end - self.offset]
                        cursor = 0
                        while cursor < len(chunk):
                            count = os.write(writer, chunk[cursor:])
                            if count <= 0:
                                raise RuntimeFileError("short managed ELF write")
                            cursor += count
                    written = os.fstat(writer)
                finally:
                    os.close(writer)  # A writable handle would cause ETXTBSY.
                reader = os.open("solver", os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW, dir_fd=directory_fd)
                try:
                    if metadata(os.fstat(reader)) != metadata(written):
                        raise RuntimeFileError("managed ELF replaced during preparation")
                    self.prepared = capture_backing(reader, os.readlink(os.fsencode(f"/proc/self/fd/{reader}")))
                    self.files.append(self.prepared)
                    reader = -1
                finally:
                    if reader >= 0:
                        os.close(reader)
                self.check()
                self.keys = {id(backing): kernel_mapping_key(backing) for backing in (self.prepared, self.loader)}
                report = {"method": METHOD, "source": os.fsdecode(self.source.path), "prepared": self.path,
                          "interpreter": os.fsdecode(self.loader.path), "sourceSha256": self.source.digest,
                          "preparedSha256": self.prepared.digest, "interpreterSha256": self.loader.digest,
                          "interpOffset": self.offset, "beforeHex": self.before.hex(), "afterHex": self.after.hex()}
                report_fd = os.open("launch.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC | os.O_NOFOLLOW,
                                    0o600, dir_fd=directory_fd)
                with os.fdopen(report_fd, "w") as output:
                    json.dump(report, output, indent=2)
                    output.write("\n")
            finally:
                os.close(directory_fd)
        except BaseException:
            self.close()
            raise

    def child_descriptors(self):
        executable_fd = fcntl.fcntl(self.prepared.fd, fcntl.F_DUPFD_CLOEXEC, 200)
        os.dup2(self.loader.fd, INTERPRETER_FD, inheritable=False)
        return executable_fd, INTERPRETER_FD

    def check(self):
        if any(not backing.unchanged() for backing in self.files):
            raise RuntimeFileError("held launch backing file changed")

    def bind(self, ledger, auxiliary):
        self.check()
        if metadata(os.stat(f"/proc/{ledger.pid}/exe")) != metadata(self.prepared.before):
            raise RuntimeFileError("executing ELF differs from held prepared object")
        if os.path.exists(f"/proc/{ledger.pid}/fd/{INTERPRETER_FD}"):
            raise RuntimeFileError("interpreter launch descriptor survived exec")
        if auxiliary.get(4) != self.phsize or auxiliary.get(5) != self.phcount or auxiliary.get(23, 0):
            raise RuntimeFileError("initial ELF auxiliary metadata differs")
        candidates = [segment.address + self.phoff - segment.offset for segment in self.prepared.segments
                      if segment.kind == 1 and segment.offset <= self.phoff
                      and self.phoff + self.phcount * self.phsize <= segment.offset + segment.file_size]
        if len(candidates) != 1 or auxiliary.get(3, 0) < candidates[0]:
            raise RuntimeFileError("ambiguous or unmapped ELF program-header table")
        base = auxiliary[3] - candidates[0]
        loader_base = auxiliary[7]
        if base > U64_MAX - self.entry or auxiliary.get(9) != base + self.entry or base % PAGE or loader_base % PAGE:
            raise RuntimeFileError("initial ELF load bias differs")
        mappings = read_maps(ledger.pid)
        for backing in (self.source, self.prepared, self.loader):
            ledger.register(backing)
        ledger.record("LAUNCH", METHOD, self.source.identifier, self.prepared.identifier, self.loader.identifier,
                      self.offset, self.before.hex(), self.after.hex(), base, loader_base)
        for role, backing, bias in (("executable", self.prepared, base), ("loader", self.loader, loader_base)):
            for segment in backing.segments:
                if segment.kind != 1 or not segment.file_size:
                    continue
                start = (bias + segment.address) // PAGE * PAGE
                end = (bias + segment.address + segment.file_size + PAGE - 1) // PAGE * PAGE
                if end > U64_MAX:
                    raise RuntimeFileError("initial ELF segment range overflow")
                offset, cursor = segment.offset // PAGE * PAGE, start
                for region in mappings:
                    if region[1] <= cursor:
                        continue
                    if (region[0] > cursor or region[3] != self.keys[id(backing)]
                            or region[2] + cursor - region[0] != offset + cursor - start):
                        break
                    finish = min(end, region[1])
                    ledger.seed(backing, cursor, finish, offset + cursor - start)
                    cursor = finish
                    if cursor == end:
                        break
                if cursor != end:
                    raise RuntimeFileError("initial ELF load segment differs from kernel mappings")
            dynamics = [segment for segment in backing.segments if segment.kind == 2]
            if len(dynamics) != 1 or ledger.object_file(bias, bias + dynamics[0].address) is not backing:
                raise RuntimeFileError("initial ELF dynamic mapping differs")
            self.initial[role] = (backing, bias)

    def object(self, role, base, dynamic, ledger):
        backing, expected_base = self.initial[role]
        if base != expected_base or ledger.object_file(base, dynamic) is not backing:
            raise RuntimeFileError("initial loader callback differs from held ELF")
        return backing

    def close(self):
        for backing in self.files:
            backing.close()
