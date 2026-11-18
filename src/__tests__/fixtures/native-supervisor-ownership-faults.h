/* MIT. Fixed test-only ownership primitive interposition; no runtime selector.
   A trace error never exits the owner. The wrapper reports it after retirement. */
#ifndef AEROTUI_OWNERSHIP_FAULT
#error "A fixed ownership primitive selector is required"
#endif
#if AEROTUI_OWNERSHIP_FAULT < 1 || AEROTUI_OWNERSHIP_FAULT > 6
#error "Unsupported ownership primitive selector"
#endif
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/signalfd.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static int ownership_trace_fd = -1, ownership_trace_failed, ownership_trace_records;
static int ownership_scan_fd = -1, ownership_proc_opens, ownership_once, ownership_reuse_done;
static pid_t ownership_root_pid, ownership_fd_pid[512];

static int64_t ownership_trace_clock(void) {
    struct timespec value;
    if (clock_gettime(CLOCK_MONOTONIC, &value)) { ownership_trace_failed = 1; return 0; }
    return (int64_t)value.tv_sec * 1000 + value.tv_nsec / 1000000;
}
static int ownership_trace(uint32_t operation, int error, pid_t pid, int fd, int64_t timestamp) {
    if (ownership_trace_failed) return -1;
    if (ownership_trace_records >= 256) { ownership_trace_failed = 1; return -1; }
    if (timestamp < 0) timestamp = ownership_trace_clock();
    if (ownership_trace_failed) return -1;
    if (ownership_trace_fd < 0) {
        ownership_trace_fd = open("ownership-fault-trace", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
        if (ownership_trace_fd < 0) { ownership_trace_failed = 1; return -1; }
    }
    /* Admitted test targets are little-endian. Sequence and selector share
       one word, leaving an exact 64-bit monotonic timestamp in the fixed row. */
    uint32_t row[8] = {0xa3e00101u,
        ((uint32_t)(ownership_trace_records + 1) << 16) | AEROTUI_OWNERSHIP_FAULT,
        operation, (uint32_t)error, (uint32_t)pid, (uint32_t)fd,
        (uint32_t)(uint64_t)timestamp, (uint32_t)((uint64_t)timestamp >> 32)};
    size_t offset = 0;
    while (offset < sizeof(row)) {
        ssize_t size = write(ownership_trace_fd, (const unsigned char *)row + offset, sizeof(row) - offset);
        if (size > 0) offset += (size_t)size;
        else if (size < 0 && errno == EINTR) continue;
        else { ownership_trace_failed = 1; return -1; }
    }
    ownership_trace_records++;
    return 0;
}
static inline void ownership_trace_stop(int64_t timestamp) {
    (void)ownership_trace(0, 0, getpid(), -1, timestamp);
}
static int ownership_trace_finish(int result) {
    (void)ownership_trace(7, result, getpid(), ownership_trace_fd, -1);
    if (ownership_trace_fd >= 0 && close(ownership_trace_fd)) ownership_trace_failed = 1;
    ownership_trace_fd = -1;
    return ownership_trace_failed ? -1 : 0;
}
static int ownership_fault_active(void) { return access("release-ownership-fault", F_OK) != 0; }
static int ownership_test_open(const char *path, int flags, ...) {
    /* The production source only opens its own children file. Keeping the
       wrapper path-specific also prevents unrelated descriptors being faulted. */
    int children = !strncmp(path, "/proc/self/task/", 16) && strstr(path, "/children") != NULL;
    int scanner = children && ++ownership_proc_opens > 1;
    if (scanner && AEROTUI_OWNERSHIP_FAULT == 1 && ownership_fault_active()) {
        (void)ownership_trace(1, EACCES, getpid(), -1, -1); errno = EACCES; return -1;
    }
    int fd = open(path, flags);
    int error = errno;
    if (scanner && fd >= 0) ownership_scan_fd = fd;
    if (scanner && AEROTUI_OWNERSHIP_FAULT == 1)
        (void)ownership_trace(1, fd < 0 ? error : 0, getpid(), fd, -1);
    errno = error; return fd;
}
static ssize_t ownership_test_read(int fd, void *bytes, size_t size) {
    int scanner = fd == ownership_scan_fd;
    if (scanner && AEROTUI_OWNERSHIP_FAULT == 2 && ownership_fault_active()) {
        (void)ownership_trace(2, EIO, getpid(), fd, -1); errno = EIO; return -1;
    }
    ssize_t result = read(fd, bytes, size);
    int error = errno;
    if (scanner && AEROTUI_OWNERSHIP_FAULT == 2)
        (void)ownership_trace(2, result < 0 ? error : 0, getpid(), fd, -1);
    errno = error; return result;
}
static int ownership_test_close(int fd) {
    int scanner = fd == ownership_scan_fd;
    int result = close(fd), error = errno;
    if (fd >= 0 && fd < 512) ownership_fd_pid[fd] = 0;
    if (scanner) {
        ownership_scan_fd = -1;
        if (AEROTUI_OWNERSHIP_FAULT == 2 && !ownership_reuse_done) {
            ownership_reuse_done = 1;
            int unrelated = open("/dev/null", O_RDONLY | O_CLOEXEC);
            int probe_error = 0;
            if (unrelated < 0) probe_error = errno;
            else {
                if (unrelated != fd) {
                    if (dup2(unrelated, fd) < 0) probe_error = errno;
                    close(unrelated);
                }
                if (!probe_error) {
                    unsigned char byte;
                    ssize_t size = ownership_test_read(fd, &byte, 1);
                    if (size != 0) probe_error = size < 0 ? errno : EIO;
                }
                close(fd);
            }
            (void)ownership_trace(5, probe_error, getpid(), fd, -1);
        }
    }
    errno = error; return result;
}
static long ownership_test_syscall(long number, ...) {
    va_list args;
    va_start(args, number);
    if (number == SYS_pidfd_open) {
        int pid = va_arg(args, int), flags = va_arg(args, int);
        va_end(args);
        if (pid != getpid() && !ownership_root_pid) ownership_root_pid = pid;
        int descendant = pid != getpid() && pid != ownership_root_pid;
        if (descendant) {
            int refused = 0;
            if (AEROTUI_OWNERSHIP_FAULT == 3 && ownership_fault_active()) refused = EACCES;
            if ((AEROTUI_OWNERSHIP_FAULT == 4 || AEROTUI_OWNERSHIP_FAULT == 5) && !ownership_once) {
                ownership_once = 1;
                refused = AEROTUI_OWNERSHIP_FAULT == 4 ? ESRCH : EINTR;
            }
            if (refused) {
                (void)ownership_trace(3, refused, (pid_t)pid, -1, -1); errno = refused; return -1;
            }
        }
        long fd = syscall(number, pid, flags);
        int error = errno;
        if (fd >= 512) { close((int)fd); fd = -1; error = EMFILE; }
        if (fd >= 0) ownership_fd_pid[fd] = (pid_t)pid;
        if (descendant && AEROTUI_OWNERSHIP_FAULT >= 3 && AEROTUI_OWNERSHIP_FAULT <= 5)
            (void)ownership_trace(3, fd < 0 ? error : 0, (pid_t)pid, (int)fd, -1);
        errno = error; return fd;
    }
    if (number == SYS_pidfd_send_signal) {
        int fd = va_arg(args, int), sig = va_arg(args, int);
        void *info = va_arg(args, void *);
        int flags = va_arg(args, int);
        va_end(args);
        pid_t pid = fd >= 0 && fd < 512 ? ownership_fd_pid[fd] : 0;
        if (AEROTUI_OWNERSHIP_FAULT == 6 && sig == SIGTERM) {
            (void)ownership_trace(4, EPERM, pid, fd, -1); errno = EPERM; return -1;
        }
        long result = syscall(number, fd, sig, info, flags);
        int error = errno;
        if (AEROTUI_OWNERSHIP_FAULT == 6 && sig == SIGKILL)
            (void)ownership_trace(6, result < 0 ? error : 0, pid, fd, -1);
        errno = error; return result;
    }
    if (number == SYS_close_range) {
        unsigned int first = va_arg(args, unsigned int), last = va_arg(args, unsigned int);
        int flags = va_arg(args, int);
        va_end(args); return syscall(number, first, last, flags);
    }
    va_end(args); errno = ENOSYS; return -1;
}
#define OWNERSHIP_STOP_OBSERVER(timestamp) ownership_trace_stop(timestamp)
#define open ownership_test_open
#define read ownership_test_read
#define close ownership_test_close
#define syscall ownership_test_syscall
