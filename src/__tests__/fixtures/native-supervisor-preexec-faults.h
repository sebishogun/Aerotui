/* Test-build-only child call sites. Never replace global libc/parent calls. */
#ifndef AEROTUI_PREEXEC_FAULT
#error "A fixed pre-exec fault selector is required"
#endif
#if AEROTUI_PREEXEC_FAULT < 1 || AEROTUI_PREEXEC_FAULT > 13
#error "Unsupported pre-exec fault selector"
#endif
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <unistd.h>

static inline int preexec_test_dup2(int source, int target) {
    if ((AEROTUI_PREEXEC_FAULT == 1 && target == 0)
        || (AEROTUI_PREEXEC_FAULT == 2 && target == 1)
        || (AEROTUI_PREEXEC_FAULT == 3 && target == 2)
        || (AEROTUI_PREEXEC_FAULT == 4 && target == 3)) {
        errno = EBADF; return -1;
    }
    return dup2(source, target);
}
static inline int preexec_test_cloexec(int fd) {
    if (AEROTUI_PREEXEC_FAULT == 5) { errno = EBADF; return -1; }
    return fcntl(fd, F_SETFD, FD_CLOEXEC);
}
static inline long preexec_test_close_range(void) {
    if (AEROTUI_PREEXEC_FAULT == 6 || AEROTUI_PREEXEC_FAULT == 8) {
        errno = ENOSYS; return -1;
    }
    return syscall(SYS_close_range, 4u, ~0u, 0);
}
static inline int preexec_test_getrlimit(struct rlimit *limit) {
    if (AEROTUI_PREEXEC_FAULT == 6) { errno = EIO; return -1; }
    return getrlimit(RLIMIT_NOFILE, limit);
}
static inline int preexec_test_sigmask(const sigset_t *mask) {
    if (AEROTUI_PREEXEC_FAULT == 7) { errno = EINVAL; return -1; }
    return sigprocmask(SIG_SETMASK, mask, NULL);
}
#define CHILD_DUP2 preexec_test_dup2
#define CHILD_CLOEXEC preexec_test_cloexec
#define CHILD_CLOSE_RANGE() preexec_test_close_range()
#define CHILD_GETRLIMIT preexec_test_getrlimit
#define CHILD_SIGMASK preexec_test_sigmask

static inline ssize_t preexec_test_report_write(int fd, const void *bytes, size_t size) {
    static unsigned int calls;
    if (AEROTUI_PREEXEC_FAULT == 10) {
        if (!calls++) { errno = EINTR; return -1; }
        ssize_t n = write(fd, bytes, size > 1 ? 1 : size);
        errno = ERANGE; /* Must not replace the captured failure value. */
        return n;
    }
    if (AEROTUI_PREEXEC_FAULT == 11) return 0;
    if (AEROTUI_PREEXEC_FAULT == 12) {
        if (!calls++) return write(fd, bytes, 1);
        errno = EIO; return -1;
    }
    return write(fd, bytes, size);
}
#define CHILD_REPORT_WRITE preexec_test_report_write
