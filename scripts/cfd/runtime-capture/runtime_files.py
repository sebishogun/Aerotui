"""Held mmap backing objects for exclusively supervised diagnostic operations.

Only the parent owns these descriptors. Path strings are diagnostic hints;
identity comes from the tracee's original descriptor at syscall entry, the
successful syscall result, and the current mapped ranges. Initial kernel ELF
loads are deliberately outside this module's proof until a held launch profile
is supplied. This does not establish complete execution identity.
"""
import ctypes
import hashlib
import os
import stat
import struct
from dataclasses import dataclass

MAX_FILE = 512 * 1024 * 1024
MAX_TOTAL = 2 * 1024 * 1024 * 1024
MAX_FILES = 512
MAX_REGIONS = 4096
U64_MAX = (1 << 64) - 1
PAGE = os.sysconf("SC_PAGE_SIZE")
ELF_HEADER = struct.Struct("<16sHHIQQQIHHHHHH")
PROGRAM_HEADER = struct.Struct("<IIQQQQQQ")
_libc = ctypes.CDLL(None, use_errno=True)
_libc.fstatfs.argtypes = [ctypes.c_int, ctypes.c_void_p]
_libc.fstatfs.restype = ctypes.c_int


class RuntimeFileError(Exception):
    pass


def metadata(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_size,
            value.st_mtime_ns, value.st_ctime_ns, value.st_nlink)


def exact_read(fd, size, offset):
    data = os.pread(fd, size, offset)
    if len(data) != size:
        raise RuntimeFileError("short backing-file read")
    return data


@dataclass(frozen=True)
class Segment:
    kind: int
    flags: int
    offset: int
    address: int
    file_size: int
    memory_size: int


def read_segments(fd, size):
    header = ELF_HEADER.unpack(exact_read(fd, ELF_HEADER.size, 0))
    ident, kind, machine, version, _entry, phoff, _shoff, _flags, ehsize, phsize, count, *_rest = header
    if (ident[:7] != b"\x7fELF\x02\x01\x01" or kind not in (2, 3) or machine != 62
            or version != 1 or ehsize != ELF_HEADER.size or phsize != PROGRAM_HEADER.size
            or not 0 < count <= 256 or phoff > 65536 or phoff + count * phsize > size):
        raise RuntimeFileError("unsupported or invalid mapped ELF header")
    segments = []
    for i in range(count):
        kind, flags, offset, address, _physical, file_size, memory_size, alignment = PROGRAM_HEADER.unpack(
            exact_read(fd, phsize, phoff + i * phsize))
        if kind not in (1, 2):
            continue
        if (file_size > memory_size or offset > size or file_size > size - offset
                or address > U64_MAX - memory_size):
            raise RuntimeFileError("invalid mapped ELF segment bounds")
        if kind == 1 and (address % PAGE != offset % PAGE
                          or (alignment > 1 and alignment & (alignment - 1))):
            raise RuntimeFileError("unsupported mapped ELF segment alignment")
        segments.append(Segment(kind, flags, offset, address, file_size, memory_size))
    if not any(segment.kind == 1 for segment in segments):
        raise RuntimeFileError("mapped ELF has no load segment")
    return tuple(segments)


@dataclass
class BackingFile:
    fd: int
    before: os.stat_result
    digest: str
    path: bytes
    segments: tuple
    identifier: int = 0

    def unchanged(self):
        return metadata(os.fstat(self.fd)) == metadata(self.before)

    def close(self):
        if self.fd >= 0:
            os.close(self.fd)
            self.fd = -1


def capture_backing(fd, path):
    """Snapshot a caller-owned regular ELF; ownership transfers on success."""
    before = os.fstat(fd)
    if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= MAX_FILE:
        raise RuntimeFileError("invalid regular ELF backing file or size limit")
    filesystem = (ctypes.c_long * 15)()
    if _libc.fstatfs(fd, ctypes.byref(filesystem)) or filesystem[0] == 0x958458f6:
        raise RuntimeFileError("unsupported backing filesystem")
    if not 0 < len(path) <= 4095:
        raise RuntimeFileError("backing file path hint limit")
    segments = read_segments(fd, before.st_size)
    digest = hashlib.sha256()
    for offset in range(0, before.st_size, 65536):
        digest.update(exact_read(fd, min(65536, before.st_size - offset), offset))
    if metadata(before) != metadata(os.fstat(fd)):
        raise RuntimeFileError("backing file changed while hashing")
    return BackingFile(fd, before, digest.hexdigest(), path, segments)


@dataclass(frozen=True)
class Region:
    start: int
    end: int
    offset: int
    backing: BackingFile


def checked_range(start, length):
    if not 0 <= start <= U64_MAX or not 0 < length <= U64_MAX - start:
        raise RuntimeFileError("invalid mapping range")
    rounded = (length + PAGE - 1) // PAGE * PAGE
    if start % PAGE or rounded > U64_MAX - start:
        raise RuntimeFileError("unaligned or overflowing mapping range")
    return start, start + rounded


class MappingLedger:
    def __init__(self, pid, record):
        self.pid, self.record = pid, record
        self.files = {}
        self.regions = []
        self.total_bytes = 0
        self.pending = None
        if PAGE != 4096:
            raise RuntimeFileError("unsupported base page size")
        with open(f"/proc/{pid}/stat", "rb") as source:
            information = source.read(65537)
        # Field 47 is start_brk. At the initial EXEC stop no userspace brk
        # operation has run, so this is the current kernel break as well.
        fields = information[information.rfind(b")") + 1:].split()
        if len(information) > 65536 or len(fields) < 45:
            raise RuntimeFileError("missing initial program break")
        self.program_break = int(fields[44])
        if not 0 < self.program_break <= U64_MAX:
            raise RuntimeFileError("invalid initial program break")

    def retain(self, descriptor, owner_pid=None):
        # The owner and all peers sharing its descriptor table are stopped
        # before inspection. Other sharing processes are unsupported.
        link = f"/proc/{owner_pid if owner_pid is not None else self.pid}/fd/{descriptor}"
        try:
            before_open = os.stat(link)
        except FileNotFoundError:
            # A bad fd is a normal failing mmap, not a file observation.
            return None
        if not stat.S_ISREG(before_open.st_mode):
            return None  # Do not reopen devices/FIFOs just to inspect them.
        fd = os.open(link, os.O_RDONLY | os.O_CLOEXEC | os.O_NONBLOCK)
        try:
            before = os.fstat(fd)
            if metadata(before_open) != metadata(before):
                raise RuntimeFileError("backing descriptor changed during capture")
            # Linux x64 struct statfs is 120 bytes, starting with f_type.
            # hugetlbfs rounds mapping lengths to its huge page size even
            # without MAP_HUGETLB, so base-page range accounting is invalid.
            filesystem = (ctypes.c_long * 15)()
            if _libc.fstatfs(fd, ctypes.byref(filesystem)) != 0:
                raise RuntimeFileError("could not identify mapped filesystem")
            if filesystem[0] == 0x958458f6:
                raise RuntimeFileError("hugetlbfs mapping is unsupported")
            if os.pread(fd, 4, 0) != b"\x7fELF":
                return None
            if not 0 < before.st_size <= MAX_FILE:
                raise RuntimeFileError("mapped ELF file size limit")
            key = (before.st_dev, before.st_ino)
            previous = self.files.get(key)
            if previous is not None:
                if metadata(before) != metadata(previous.before) or not previous.unchanged():
                    raise RuntimeFileError("mapped backing file changed")
                return previous
            if len(self.files) >= MAX_FILES or self.total_bytes + before.st_size > MAX_TOTAL:
                raise RuntimeFileError("mapped ELF inventory limit")
            path = os.readlink(os.fsencode(link))
            result = capture_backing(fd, path)
            if metadata(before) != metadata(result.before):
                raise RuntimeFileError("backing descriptor changed during capture")
            fd = -1
            return result
        finally:
            if fd >= 0:
                os.close(fd)

    def erase(self, start, end):
        result = []
        for region in self.regions:
            if region.end <= start or region.start >= end:
                result.append(region)
                continue
            if region.start < start:
                result.append(Region(region.start, start, region.offset, region.backing))
            if region.end > end:
                result.append(Region(end, region.end, region.offset + end - region.start, region.backing))
        self.regions = result

    def register(self, backing):
        key = (backing.before.st_dev, backing.before.st_ino)
        if key in self.files or len(self.files) >= MAX_FILES or self.total_bytes + backing.before.st_size > MAX_TOTAL:
            raise RuntimeFileError("duplicate or excessive initial file inventory")
        backing.identifier = len(self.files) + 1
        self.files[key] = backing
        self.total_bytes += backing.before.st_size
        info = backing.before
        self.record("FILE", backing.identifier, info.st_dev, info.st_ino, info.st_size,
                    info.st_mtime_ns, info.st_ctime_ns, info.st_mode, info.st_nlink,
                    backing.digest, backing.path.hex())

    def seed(self, backing, start, end, offset):
        if any(region.start < end and region.end > start for region in self.regions):
            raise RuntimeFileError("overlapping initial ELF mappings")
        self.regions.append(Region(start, end, offset, backing))
        self.regions.sort(key=lambda region: region.start)
        if len(self.regions) > MAX_REGIONS:
            raise RuntimeFileError("mapping region limit")
        self.record("MMAP", start, end - start, backing.identifier, offset)

    def enter(self, number, arguments, owner_pid=None):
        if self.pending is not None:
            raise RuntimeFileError("missing mapping syscall exit")
        if number not in (9, 11, 12, 25):
            return
        if number == 9 and arguments[3] & 0x40000:  # MAP_HUGETLB
            raise RuntimeFileError("huge-page mapping is unsupported")
        backing = None
        if number == 9 and not arguments[3] & 0x20:  # MAP_ANONYMOUS ignores fd.
            backing = self.retain(arguments[4], owner_pid)
        if number == 25:
            start, end = checked_range(arguments[0], arguments[1])
            if any(region.start < end and region.end > start for region in self.regions):
                raise RuntimeFileError("moving an ELF mapping is unsupported")
        self.pending = (number, arguments, backing)

    def leave(self, value, is_error):
        pending, self.pending = self.pending, None
        if pending is None:
            return
        number, arguments, backing = pending
        try:
            if is_error:
                return
            if number == 9:
                start, end = checked_range(value, arguments[1])
                if backing is not None:
                    if not backing.unchanged():
                        raise RuntimeFileError("backing file changed across mmap")
                    if not backing.identifier:
                        backing.identifier = len(self.files) + 1
                        info = backing.before
                        self.files[(info.st_dev, info.st_ino)] = backing
                        self.total_bytes += info.st_size
                        self.record("FILE", backing.identifier, info.st_dev, info.st_ino, info.st_size,
                                    info.st_mtime_ns, info.st_ctime_ns, info.st_mode, info.st_nlink,
                                    backing.digest, backing.path.hex())
                self.erase(start, end)
                if backing is not None:
                    self.regions.append(Region(start, end, arguments[5], backing))
                    self.regions.sort(key=lambda region: region.start)
                    if len(self.regions) > MAX_REGIONS:
                        raise RuntimeFileError("mapping region limit")
                self.record("MMAP", start, end - start, backing.identifier if backing else 0, arguments[5])
            elif number == 11:
                start, end = checked_range(arguments[0], arguments[1])
                self.erase(start, end)
                self.record("MUNMAP", start, end - start)
            elif number == 12:
                if not 0 < value <= U64_MAX:
                    raise RuntimeFileError("invalid program break result")
                before = self.program_break
                self.program_break = value
                start = (min(before, value) + PAGE - 1) // PAGE * PAGE
                end = (max(before, value) + PAGE - 1) // PAGE * PAGE
                if end > U64_MAX:
                    raise RuntimeFileError("program break range overflow")
                if start < end:
                    self.erase(start, end)
                self.record("BRK", before, value)
            else:
                old_start, old_end = checked_range(arguments[0], arguments[1])
                new_start, new_end = checked_range(value, arguments[2])
                self.erase(old_start, old_end)
                self.erase(new_start, new_end)
                self.record("MREMAP", old_start, old_end - old_start, new_start, new_end - new_start)
        finally:
            if backing is not None and not backing.identifier:
                backing.close()

    def object_file(self, base, dynamic):
        region = next((region for region in self.regions if region.start <= dynamic < region.end), None)
        if region is None:
            raise RuntimeFileError("object dynamic section has no current backing mapping")
        backing = region.backing
        dynamics = [segment for segment in backing.segments if segment.kind == 2]
        if (len(dynamics) != 1 or dynamics[0].file_size < 16
                or base > U64_MAX - dynamics[0].address or base + dynamics[0].address != dynamic):
            raise RuntimeFileError("object dynamic section differs from held ELF")
        dynamic_segment = dynamics[0]
        if not any(segment.kind == 1 and segment.address <= dynamic_segment.address
                   and dynamic_segment.address + dynamic_segment.file_size <= segment.address + segment.file_size
                   and dynamic_segment.offset - segment.offset == dynamic_segment.address - segment.address
                   for segment in backing.segments):
            raise RuntimeFileError("dynamic section is outside file-backed load segments")
        # Checking one anchor is insufficient: every byte backed by a PT_LOAD
        # must still map this held file at the expected offset. Anonymous BSS
        # past p_filesz is outside that file-backed extent.
        for segment in backing.segments:
            if segment.kind != 1 or segment.file_size == 0:
                continue
            if base > U64_MAX - segment.address - segment.file_size:
                raise RuntimeFileError("object load range overflow")
            start, end = base + segment.address, base + segment.address + segment.file_size
            cursor = start
            for mapped in self.regions:
                if mapped.end <= cursor:
                    continue
                if mapped.start > cursor or mapped.backing is not backing:
                    break
                if mapped.offset + cursor - mapped.start != segment.offset + cursor - start:
                    break
                cursor = min(end, mapped.end)
                if cursor == end:
                    break
            if cursor != end:
                raise RuntimeFileError("object load segment differs from current backing mappings")
        if not backing.unchanged():
            raise RuntimeFileError("object backing file changed")
        return backing

    def finish(self):
        changed = False
        for backing in self.files.values():
            unchanged = backing.unchanged()
            self.record("FILE_CHECK", backing.identifier, int(unchanged))
            changed |= not unchanged
        if changed:
            raise RuntimeFileError("mapped backing file changed before process completion")

    def close(self):
        if self.pending is not None:
            backing = self.pending[2]
            if backing is not None and not backing.identifier:
                backing.close()
            self.pending = None
        for backing in self.files.values():
            backing.close()
