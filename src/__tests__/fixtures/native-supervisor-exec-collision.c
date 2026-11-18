/* MIT. Fixed test-only native helper instrumentation. Not an independent owner.
 * Self-test is synthetic parser evidence only; it never enters native main. */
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
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#if !defined(AEROTUI_EXEC_COLLISION_CASE) || AEROTUI_EXEC_COLLISION_CASE < 1 || AEROTUI_EXEC_COLLISION_CASE > 16
#error "AEROTUI_EXEC_COLLISION_CASE must be 1..16"
#endif
#define XC_CASE AEROTUI_EXEC_COLLISION_CASE
#define XC_SAFE UINT64_C(9007199254740991)
#define XC_FRAME 96u
typedef struct { uint32_t pid; uint64_t start; } XcIdentity;
typedef struct {
    XcIdentity outer, helper, root;
    uint64_t origin, expiry, timeout;
    unsigned char launch[XC_FRAME];
    unsigned int helper_seq, root_seq, reads, writes, consumed, root_consumed;
    int invalid, helper_fd, root_fd, release_fd, root_pidfd;
    int capture, kill_logged, eof_logged, echild_logged, split_positive;
} XcContext;
static XcContext xc = { .helper_fd = -1, .root_fd = -1, .release_fd = -1, .root_pidfd = -1 };
static uint64_t xc_u64(const unsigned char *p) {
    uint64_t v = 0;
    for (unsigned int i = 0; i < 8; i++) v |= (uint64_t)p[i] << (8 * i);
    return v;
}
static uint32_t xc_u32(const unsigned char *p) {
    uint32_t v = 0;
    for (unsigned int i = 0; i < 4; i++) v |= (uint32_t)p[i] << (8 * i);
    return v;
}
static void xc_put(unsigned char *p, uint64_t v, unsigned int n) {
    for (unsigned int i = 0; i < n; i++) { p[i] = (unsigned char)v; v >>= 8; }
}
static int xc_zero(const unsigned char *p, size_t n) {
    for (size_t i = 0; i < n; i++) if (p[i]) return 0;
    return 1;
}
static int xc_identity_valid(XcIdentity id) {
    return id.pid > 0 && id.pid <= INT32_MAX && id.start > 0 && id.start <= XC_SAFE;
}
static int xc_same(XcIdentity a, XcIdentity b) { return a.pid == b.pid && a.start == b.start; }
static XcIdentity xc_pair(const unsigned char *p, int subject) {
    XcIdentity id = { xc_u32(p + (subject ? 20 : 16)), xc_u64(p + (subject ? 32 : 24)) };
    return id;
}
static uint64_t xc_clock(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) { xc.invalid = 1; return 0; }
    return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000;
}
static uint64_t xc_timeout(void) { return XC_CASE == 6 || XC_CASE == 7 || XC_CASE == 14 ? 1000 : 86400000; }
static void xc_frame(unsigned char *p, unsigned int role, unsigned int kind, unsigned int seq,
    XcIdentity emitter, XcIdentity subject, uint64_t timestamp,
    uint64_t a, uint64_t b, uint64_t c, uint64_t d) {
    memset(p, 0, XC_FRAME); memcpy(p, "XEC1", 4);
    p[4] = 1; p[5] = (unsigned char)role; p[6] = (unsigned char)kind; p[7] = XC_CASE;
    xc_put(p + 8, seq, 4); xc_put(p + 12, XC_FRAME, 4);
    xc_put(p + 16, emitter.pid, 4); xc_put(p + 20, subject.pid, 4);
    xc_put(p + 24, emitter.start, 8); xc_put(p + 32, subject.start, 8);
    xc_put(p + 40, timestamp, 8);
    xc_put(p + 48, a, 8); xc_put(p + 56, b, 8); xc_put(p + 64, c, 8); xc_put(p + 72, d, 8);
}
/* These pure validators are shared by synthetic controls and the live hold.
 * Exact size includes EOF validation by the caller, not just a parsed prefix. */
static int xc_base(const unsigned char *p, size_t n, unsigned int kind, unsigned int seq,
    XcIdentity outer, XcIdentity subject) {
    return n == XC_FRAME && !memcmp(p, "XEC1", 4) && p[4] == 1 && p[5] == 0
        && p[6] == kind && p[7] == XC_CASE && xc_u32(p + 8) == seq
        && xc_u32(p + 12) == XC_FRAME && xc_identity_valid(outer) && xc_identity_valid(subject)
        && xc_same(xc_pair(p, 0), outer) && xc_same(xc_pair(p, 1), subject)
        && xc_u64(p + 40) > 0 && xc_u64(p + 40) <= XC_SAFE && xc_zero(p + 80, 16);
}
static int xc_launch_valid(const unsigned char *p, size_t n, XcIdentity outer, uint64_t timeout, uint64_t now) {
    if (!xc_base(p, n, 1, 1, outer, outer)) return 0;
    uint64_t origin = xc_u64(p + 48), expiry = xc_u64(p + 56);
    return origin > 0 && origin <= XC_SAFE - 8000 && expiry == origin + 8000
        && xc_u64(p + 40) == origin && origin <= now && now < expiry
        && now <= XC_SAFE && xc_u64(p + 64) == timeout && timeout == xc_timeout()
        && xc_u64(p + 72) == XC_CASE;
}
static int xc_release_valid(const unsigned char *p, size_t n, const unsigned char *launch,
    size_t launch_n, XcIdentity outer, XcIdentity root, uint64_t timeout, uint64_t now) {
    if (!xc_launch_valid(launch, launch_n, outer, timeout, now)
        || !xc_base(p, n, 13, 2, outer, root)) return 0;
    uint64_t origin = xc_u64(launch + 48), expiry = xc_u64(launch + 56);
    uint64_t release = xc_u64(p + 56), stopped = xc_u64(p + 64);
    return xc_u64(p + 48) == origin && xc_u64(p + 40) == release
        && origin <= stopped && stopped <= release && release <= now
        && release < expiry && xc_u64(p + 72) == 0;
}
static int xc_selftest(void) {
    const XcIdentity outer = { 101, 10001 }, helper = { 102, 10002 }, root = { 103, 10003 };
    unsigned char launch[XC_FRAME], release[XC_FRAME], damaged[XC_FRAME + 1];
    unsigned int passed = 0, failed = 0;
#define XC_CHECK(expression) do { if (expression) passed++; else failed++; } while (0)
    xc_frame(launch, 0, 1, 1, outer, outer, 1000, 1000, 9000, xc_timeout(), XC_CASE);
    xc_frame(release, 0, 13, 2, outer, root, 2100, 1000, 2100, 2000, 0);
    XC_CHECK(xc_launch_valid(launch, 96, outer, xc_timeout(), 1000));
    XC_CHECK(xc_release_valid(release, 96, launch, 96, outer, root, xc_timeout(), 2100));
    /* Single-field corruptions of both transports, including every identity
     * component, length/sequence/version, payload and unused byte regions. */
    const unsigned int offsets[] = {0,4,5,6,7,8,12,16,20,24,32,40,48,56,64,72,80,87,88,95};
    for (size_t i = 0; i < sizeof(offsets) / sizeof(offsets[0]); i++) {
        memcpy(damaged, launch, 96); damaged[offsets[i]] ^= 1;
        XC_CHECK(!xc_launch_valid(damaged, 96, outer, xc_timeout(), 1500));
        memcpy(damaged, release, 96); damaged[offsets[i]] ^= 1;
        if (offsets[i] == 64) xc_put(damaged + 64, 2101, 8);
        XC_CHECK(!xc_release_valid(damaged, 96, launch, 96, outer, root, xc_timeout(), 2100));
    }
    XC_CHECK(!xc_launch_valid(launch, 95, outer, xc_timeout(), 1500));
    XC_CHECK(!xc_launch_valid(launch, 97, outer, xc_timeout(), 1500));
    XC_CHECK(!xc_launch_valid(launch, 0, outer, xc_timeout(), 1500));
    XC_CHECK(!xc_launch_valid(launch, 96, outer, xc_timeout(), 999));
    XC_CHECK(!xc_launch_valid(launch, 96, outer, xc_timeout(), 9000));
    XC_CHECK(!xc_release_valid(release, 95, launch, 96, outer, root, xc_timeout(), 2100));
    XC_CHECK(!xc_release_valid(release, 97, launch, 96, outer, root, xc_timeout(), 2100));
    XC_CHECK(!xc_release_valid(release, 0, launch, 96, outer, root, xc_timeout(), 2100));
    XC_CHECK(!xc_release_valid(release, 96, launch, 95, outer, root, xc_timeout(), 2100));
    XC_CHECK(!xc_release_valid(release, 96, launch, 96, outer, root, xc_timeout(), 2099));
    XC_CHECK(!xc_release_valid(release, 96, launch, 96, outer, root, xc_timeout(), 9000));
    memcpy(damaged, release, 96); xc_put(damaged + 64, 999, 8);
    XC_CHECK(!xc_release_valid(damaged, 96, launch, 96, outer, root, xc_timeout(), 2100));
    memcpy(damaged, release, 96); xc_put(damaged + 64, 2101, 8);
    XC_CHECK(!xc_release_valid(damaged, 96, launch, 96, outer, root, xc_timeout(), 2100));
    XcIdentity wrong = { 103, 10004 };
    XC_CHECK(!xc_release_valid(release, 96, launch, 96, outer, wrong, xc_timeout(), 2100));
    XC_CHECK(!xc_release_valid(release, 96, launch, 96, outer, helper, xc_timeout(), 2100));
    /* Frame cap rejects duplicate frames, missing/truncated EOF and extras. */
    XC_CHECK(!xc_release_valid(release, 192, launch, 96, outer, root, xc_timeout(), 2100));
    XC_CHECK(!xc_launch_valid(launch, 192, outer, xc_timeout(), 1500));
    printf("{\"passed\":%u,\"failed\":%u,\"forked\":false,\"compiledCase\":%d}\n", passed, failed, XC_CASE);
#undef XC_CHECK
    return failed ? 71 : 0;
}
/* Live-only bounded identity lookup, before consuming wait. Never used by the
 * self-test or argument rejection. Parse starttime after the final ')' safely. */
static int xc_live(pid_t pid, XcIdentity *id) {
    char path[64], bytes[4096];
    int count = snprintf(path, sizeof(path), "/proc/%ld/stat", (long)pid);
    if (count < 0 || (size_t)count >= sizeof(path) || pid <= 0) return -1;
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -1;
    ssize_t n = read(fd, bytes, sizeof(bytes) - 1); int saved = errno;
    close(fd); errno = saved;
    if (n <= 0 || (size_t)n >= sizeof(bytes) - 1) return -1;
    bytes[n] = 0;
    char *p = strrchr(bytes, ')');
    if (!p || p[1] != ' ') return -1;
    p += 2;
    for (unsigned int field = 3; field < 22; field++) {
        p = strchr(p, ' '); if (!p) return -1; p++;
    }
    uint64_t value = 0;
    if (*p < '0' || *p > '9') return -1;
    while (*p >= '0' && *p <= '9') {
        unsigned int digit = (unsigned int)(*p++ - '0');
        if (value > (XC_SAFE - digit) / 10) return -1;
        value = value * 10 + digit;
    }
    if (*p != ' ' || !value) return -1;
    id->pid = (uint32_t)pid; id->start = value;
    return xc_identity_valid(*id) ? 0 : -1;
}
static int xc_file(const char *name, int flags, int fifo) {
    int fd = open(name, flags | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK, 0600);
    if (fd < 0) return -1;
    struct stat st;
    if (fstat(fd, &st) || st.st_uid != getuid() || (st.st_mode & 07777) != 0600
        || (fifo ? !S_ISFIFO(st.st_mode) : !S_ISREG(st.st_mode)) || st.st_nlink != 1) {
        close(fd); return -1;
    }
    return fd;
}
static int xc_load_launch(unsigned char *p) {
    int fd = xc_file("collision.launch", O_RDONLY, 0);
    if (fd < 0) return -1;
    unsigned char bytes[97]; size_t used = 0; int ok = 0;
    for (;;) {
        ssize_t n = read(fd, bytes + used, sizeof(bytes) - used);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) break;
        if (!n) { ok = used == XC_FRAME; break; }
        used += (size_t)n; if (used == sizeof(bytes)) break;
    }
    close(fd);
    if (!ok) return -1;
    memcpy(p, bytes, XC_FRAME); return 0;
}
static void xc_emit(unsigned int role, unsigned int kind, uint64_t a, uint64_t b,
    uint64_t c, uint64_t d, const unsigned char *raw, size_t raw_size) {
    int saved = errno;
    unsigned int *seq = role == 1 ? &xc.helper_seq : &xc.root_seq;
    int fd = role == 1 ? xc.helper_fd : xc.root_fd;
    unsigned char bytes[XC_FRAME];
    XcIdentity emitter = role == 1 ? xc.helper : xc.root;
    XcIdentity subject = kind == 2 ? xc.helper : xc.root;
    if (++*seq > (role == 1 ? 11u : 5u) || fd < 0 || raw_size > 8
        || !xc_identity_valid(emitter) || !xc_identity_valid(subject)) xc.invalid = 1;
    else {
        xc_frame(bytes, role, kind, *seq, emitter, subject, xc_clock(), a, b, c, d);
        if (raw_size) memcpy(bytes + 80, raw, raw_size);
        ssize_t n;
        do { n = write(fd, bytes, sizeof(bytes)); } while (n < 0 && errno == EINTR);
        if (n != sizeof(bytes)) xc.invalid = 1;
    }
    errno = saved;
}
static int xc_holding(void) {
    return XC_CASE == 4 || XC_CASE == 5 || XC_CASE == 6 || XC_CASE == 7
        || XC_CASE == 11 || XC_CASE == 13 || XC_CASE == 14;
}
static int xc_arm_expiry(void) {
    struct sigaction ignore = {0}, alarm_default = {0};
    ignore.sa_handler = SIG_IGN; alarm_default.sa_handler = SIG_DFL;
    if (sigemptyset(&ignore.sa_mask) || sigemptyset(&alarm_default.sa_mask)
        || sigaction(SIGTERM, &ignore, NULL) || sigaction(SIGALRM, &alarm_default, NULL)) return -1;
    timer_t timer;
    struct sigevent event = {0}; event.sigev_notify = SIGEV_SIGNAL; event.sigev_signo = SIGALRM;
    struct itimerspec bound = {0};
    bound.it_value.tv_sec = (time_t)(xc.expiry / 1000);
    bound.it_value.tv_nsec = (long)(xc.expiry % 1000) * 1000000;
    if (timer_create(CLOCK_MONOTONIC, &event, &timer) || timer_settime(timer, TIMER_ABSTIME, &bound, NULL)) return -1;
    return xc_clock() >= xc.expiry ? -1 : 0;
}
static int xc_arm_hold(void) {
    if (xc_arm_expiry()) return -1;
    xc.release_fd = xc_file("collision.release", O_RDONLY, 1);
    return xc.release_fd < 0 || xc_clock() >= xc.expiry ? -1 : 0;
}
static int xc_hold(void) {
    unsigned char bytes[97], launch[XC_FRAME]; size_t used = 0;
    for (;;) {
        uint64_t now = xc_clock();
        if (!now || now >= xc.expiry) return -1;
        struct pollfd pfd = { xc.release_fd, POLLIN, 0 };
        int ready = poll(&pfd, 1, (int)(xc.expiry - now));
        if (ready < 0 && errno == EINTR) continue;
        if (ready <= 0) return -1;
        ssize_t n = read(xc.release_fd, bytes + used, sizeof(bytes) - used);
        if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
        if (n < 0) return -1;
        if (!n) {
            if (used != XC_FRAME || xc_load_launch(launch) || memcmp(launch, xc.launch, XC_FRAME)
                || !xc_release_valid(bytes, used, launch, XC_FRAME, xc.outer, xc.root, xc.timeout, xc_clock())) return -1;
            xc_emit(2, 14, xc_u64(bytes + 56), xc_u64(bytes + 64), 96, 0, NULL, 0);
            return xc.invalid ? -1 : 0;
        }
        used += (size_t)n;
        if (used == sizeof(bytes)) return -1;
    }
}
static ssize_t xc_report(int fd, const void *buffer, size_t requested) {
    int entry_errno = errno;
    if (!xc.capture) {
        xc.capture = 1;
        if (xc_live(getpid(), &xc.root)) _exit(124);
        xc.root_fd = xc_file("collision.root-witness", O_WRONLY | O_CREAT | O_EXCL | O_APPEND, 0);
        if (xc.root_fd < 0) _exit(124);
        int original = 0;
        if (requested != sizeof(original)) _exit(124);
        memcpy(&original, buffer, sizeof(original));
        xc_emit(2, 4, (unsigned int)original, XC_CASE >= 13 && XC_CASE <= 15 ? 2 : 1, 0, 0, NULL, 0);
        if (xc_holding()) {
            if (xc_arm_hold()) _exit(124);
        } else if ((XC_CASE == 9 || XC_CASE == 10) && xc_arm_expiry()) _exit(124);
    }
    if (++xc.writes > 3) { xc.invalid = 1; errno = EIO; return -1; }
    unsigned char oversized[5];
    ssize_t result;
    errno = entry_errno;
    if (XC_CASE == 16) result = 0;
    else if (XC_CASE == 8 && xc.writes > 1) { result = -1; errno = EIO; }
    else if (XC_CASE == 9 || XC_CASE == 10) {
        memcpy(oversized, buffer, 4); oversized[4] = 0xa5;
        result = write(fd, oversized, 5);
    } else result = write(fd, buffer, XC_CASE == 8 ? 1 : requested);
    int saved = errno;
    const unsigned char *raw = XC_CASE == 9 || XC_CASE == 10 ? oversized : buffer;
    xc_emit(2, 5, requested, result < 0 ? XC_SAFE : (uint64_t)result,
        result < 0 ? (unsigned int)saved : 0, xc.writes, raw, result > 0 ? (size_t)result : 0);
    if (xc_holding() && (result <= 0 || xc.invalid || xc_hold())) _exit(124);
    errno = saved; return result;
}
static _Noreturn void xc_exit(int status) {
    int saved = errno;
    if (xc.capture) {
        xc_emit(2, 6, (unsigned int)status, 0, 0, 0, NULL, 0);
        if (xc.invalid) status = 124;
    }
    errno = saved; _exit(status);
}
static int xc_sigmask(const sigset_t *mask) {
    if (XC_CASE >= 13 && XC_CASE <= 15) { errno = EINVAL; return -1; }
    return sigprocmask(SIG_SETMASK, mask, NULL);
}
static ssize_t xc_exec_read(int fd, void *buffer, size_t requested) {
    size_t actual = requested;
    if (XC_CASE == 10 && !xc.split_positive && actual > 4) actual = 4;
    ssize_t n = read(fd, buffer, actual); int saved = errno;
    if (n < 0 && (saved == EAGAIN || saved == EINTR)) return n;
    if (n > 0) xc.split_positive = 1;
    if (++xc.reads > 3) xc.invalid = 1;
    else xc_emit(1, 7, requested, n < 0 ? XC_SAFE : (uint64_t)n,
        n < 0 ? (unsigned int)saved : 0, ((uint64_t)actual << 32) | xc.reads,
        buffer, n > 0 ? (size_t)n : 0);
    errno = saved; return n;
}
static int xc_wait(idtype_t type, id_t id, siginfo_t *info, int options) {
    int n = waitid(type, id, info, options); int saved = errno;
    if (!(options & WNOWAIT)) {
        if (!n && info->si_pid) {
            xc.consumed++;
            if ((uint32_t)info->si_pid == xc.root.pid) {
                xc.root_consumed++;
                xc_emit(1, 9, (unsigned int)info->si_code, (unsigned int)info->si_status,
                    xc.root_consumed, xc.consumed, NULL, 0);
            }
        } else if (n < 0 && saved == ECHILD && !xc.echild_logged) {
            xc.echild_logged = 1;
            xc_emit(1, 10, ECHILD, xc.root_consumed, xc.consumed, 0, NULL, 0);
        }
    }
    errno = saved; return n;
}
/* Only the native main's three fixed syscall shapes reach this wrapper. */
static long xc_syscall(long call, ...) {
    va_list args; va_start(args, call);
    long result;
    if (call == SYS_pidfd_open) {
        int pid = va_arg(args, int), flags = va_arg(args, int);
        result = syscall(call, pid, flags);
    } else if (call == SYS_pidfd_send_signal) {
        int fd = va_arg(args, int), sig = va_arg(args, int);
        void *info = va_arg(args, void *); int flags = va_arg(args, int);
        if (XC_CASE == 11 && !xc.root_consumed && fd == xc.root_pidfd && sig == SIGKILL) {
            if (!xc.kill_logged) {
                xc.kill_logged = 1; xc_emit(1, 15, (unsigned int)fd, SIGKILL, EPERM, 11, NULL, 0);
            }
            errno = EPERM; result = -1;
        } else result = syscall(call, fd, sig, info, flags);
    } else if (call == SYS_close_range) {
        unsigned int first = va_arg(args, unsigned int), last = va_arg(args, unsigned int);
        int flags = va_arg(args, int);
        result = syscall(call, first, last, flags);
    } else { errno = ENOSYS; result = -1; xc.invalid = 1; }
    va_end(args); return result;
}
static void xc_registered(void *state);
static void xc_stopped(void *state);
static void xc_finished(void *state, int result);
static ssize_t xc_relay(void *state, void *relay, void *buffer, size_t capacity);
#define CHILD_DUP2 dup2
#define CHILD_CLOEXEC(fd) fcntl(fd, F_SETFD, FD_CLOEXEC)
#define CHILD_CLOSE_RANGE() syscall(SYS_close_range, 4u, ~0u, 0)
#define CHILD_GETRLIMIT(limit) getrlimit(RLIMIT_NOFILE, limit)
#define CHILD_SIGMASK(mask) xc_sigmask(mask)
#define CHILD_REPORT_WRITE xc_report
#define EXEC_STATUS_READ xc_exec_read
#define RELAY_READ(state, relay, buffer, capacity) xc_relay(state, relay, buffer, capacity)
#define OWNERSHIP_ROOT_OBSERVER(state) xc_registered(state)
#define OWNERSHIP_STOP_OBSERVER(timestamp) xc_stopped(s)
#define OWNERSHIP_FINISH_OBSERVER(state, result) xc_finished(state, result)
#define waitid xc_wait
#define syscall xc_syscall
#define _exit xc_exit
#define main xc_native_main
#include "../../../native/xfoil-supervisor/main.c"
#undef main
#undef _exit
#undef syscall
#undef waitid

static unsigned int xc_reason(const char *reason) {
    static const char *const names[] = {"", "exit", "stop", "timeout", "inactivity", "input",
        "output-limit", "protocol", "exec", "transport", "resource"};
    for (unsigned int i = 1; i < sizeof(names) / sizeof(names[0]); i++)
        if (reason && !strcmp(reason, names[i])) return i;
    return 0;
}
static void xc_registered(void *state) {
    int saved = errno; State *s = state;
    if (xc_live(s->root, &xc.root) || s->root_fd < 0 || s->root_fd > 511) xc.invalid = 1;
    xc.root_pidfd = s->root_fd;
    xc_emit(1, 3, s->root_fd >= 0 ? 1 : 0, 0, 0, 0, NULL, 0);
    errno = saved;
}
static void xc_stopped(void *state) {
    State *s = state;
    xc_emit(1, 8, xc_reason(s->reason), (uint64_t)s->entry, (uint64_t)s->stopped_at, (uint64_t)s->timeout, NULL, 0);
}
static void xc_finished(void *state, int result) {
    State *s = state;
    int drained = s->out[0].eof && s->out[1].eof && !s->out[0].size && !s->out[1].size;
    unsigned int flags = (s->quiet ? 1u : 0u) | (s->root_reaped ? 2u : 0u)
        | (drained ? 4u : 0u) | (s->terminal ? 8u : 0u) | (s->cleanup_failed ? 16u : 0u);
    unsigned char raw[8] = {0}; raw[0] = (unsigned char)xc_reason(s->reason);
    xc_emit(1, 11, s->out[0].total, s->out[1].total, s->out[0].size, s->out[1].size, NULL, 0);
    xc_emit(1, 12, (unsigned int)result, s->root_status < 0 ? (uint64_t)(256 - s->root_status)
        : (uint64_t)s->root_status, s->reaped, flags, raw, sizeof(raw));
}
static ssize_t xc_relay(void *state, void *relay, void *buffer, size_t capacity) {
    State *s = state; Relay *r = relay;
    ssize_t n = read(r->fd, buffer, capacity); int saved = errno;
    if (XC_CASE == 12 && r == &s->out[1] && n == 0) {
        if (!xc.eof_logged) {
            xc.eof_logged = 1; xc_emit(1, 16, 2, 0, XC_SAFE, EAGAIN, NULL, 0);
        }
        errno = EAGAIN; return -1;
    }
    errno = saved; return n;
}
/* No filesystem/procfs/native effects before this complete fixed grammar check. */
static int xc_arguments(int argc, char **argv) {
    int expected = XC_CASE == 1 ? 10 : 9;
    if (argc != expected || strcmp(argv[1], "--abi") || strcmp(argv[2], "1")
        || strcmp(argv[3], "--timeout-ms")
        || strcmp(argv[4], xc_timeout() == 1000 ? "1000" : "86400000")
        || strcmp(argv[5], "--inactivity-ms") || strcmp(argv[6], "0")
        || strcmp(argv[7], "--") || argv[8][0] != '/' || !argv[8][1]
        || strlen(argv[8]) > 4095 || (XC_CASE == 1 && strcmp(argv[9], "exit7"))) return -1;
    return 0;
}
int main(int argc, char **argv) {
    if (argc == 2 && !strcmp(argv[1], "exec-collision-self-test")) return xc_selftest();
    if (xc_arguments(argc, argv)) return 70;
    struct stat directory;
    if (stat(".", &directory) || !S_ISDIR(directory.st_mode) || directory.st_uid != getuid()
        || (directory.st_mode & 07777) != 0700) return 71;
    pid_t parent = getppid();
    if (parent <= 1 || xc_live(parent, &xc.outer) || xc_live(getpid(), &xc.helper)
        || xc_load_launch(xc.launch)) return 71;
    uint64_t now = xc_clock(); xc.timeout = xc_timeout();
    if (!xc_launch_valid(xc.launch, XC_FRAME, xc.outer, xc.timeout, now) || getppid() != parent) return 71;
    xc.origin = xc_u64(xc.launch + 48); xc.expiry = xc_u64(xc.launch + 56);
    xc.helper_fd = xc_file("collision.helper-witness", O_WRONLY | O_APPEND, 0);
    if (xc.helper_fd < 0) return 71;
    struct stat witness;
    if (fstat(xc.helper_fd, &witness) || witness.st_size != 0) { close(xc.helper_fd); return 71; }
    int release = xc_file("collision.release", O_RDONLY, 1);
    if (release < 0) { close(xc.helper_fd); return 71; }
    close(release);
    xc_emit(1, 2, XC_CASE, 0, 0, 0, NULL, 0);
    int result = xc_native_main(argc, argv);
    close(xc.helper_fd);
    return xc.invalid ? 71 : result;
}
