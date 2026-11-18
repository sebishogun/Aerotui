/* MIT. Fixed test-only KILL refusal until the independent owner releases it.
   Actual pidfds, ancestry, procfs, signals, clock and waits otherwise run. */
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdarg.h>
#include <sys/syscall.h>
#include <unistd.h>
static long quarantine_syscall(long number, ...);
#define syscall quarantine_syscall
#include "../../../native/xfoil-supervisor/main.c"
#undef syscall
static pid_t test_fd_pid[512];
static unsigned int test_trace_count;
static void trace_signal(int fd, int sig, long result) {
    if (sig != SIGTERM && sig != SIGKILL) return;
    if (fd < 0 || fd >= 512 || !test_fd_pid[fd] || test_trace_count++ >= 128) _exit(71);
    int trace = open("ownership-signals", O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
    if (trace < 0) _exit(71);
    char line[96];
    int length = snprintf(line, sizeof(line), "%lld %ld %d %ld\n",
        (long long)now_ms(), (long)test_fd_pid[fd], sig, result);
    if (length <= 0 || (size_t)length >= sizeof(line) || write(trace, line, (size_t)length) != length) _exit(71);
    close(trace);
}
static long quarantine_syscall(long number, ...) {
    va_list args;
    va_start(args, number);
    if (number == SYS_pidfd_open) {
        int pid = va_arg(args, int), flags = va_arg(args, int);
        va_end(args);
        long fd = syscall(number, pid, flags);
        if (fd >= 512) { close((int)fd); errno = EMFILE; return -1; }
        if (fd >= 0) test_fd_pid[fd] = pid;
        return fd;
    }
    if (number == SYS_pidfd_send_signal) {
        int fd = va_arg(args, int), sig = va_arg(args, int);
        void *info = va_arg(args, void *);
        int flags = va_arg(args, int);
        va_end(args);
        if (sig == SIGKILL && access("release-ownership-fault", F_OK)) {
            trace_signal(fd, sig, -1); errno = EPERM; return -1;
        }
        long result = syscall(number, fd, sig, info, flags);
        int error = errno;
        trace_signal(fd, sig, result); errno = error; return result;
    }
    if (number == SYS_close_range) {
        unsigned int first = va_arg(args, unsigned int), last = va_arg(args, unsigned int);
        int flags = va_arg(args, int);
        va_end(args); return syscall(number, first, last, flags);
    }
    va_end(args); errno = ENOSYS; return -1;
}
