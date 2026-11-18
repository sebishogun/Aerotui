/* MIT. Internal invariant controls with compile-time syscall substitutes.
   This binary never forks or signals a real process; not family qualification. */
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

static long test_syscall(long number, ...);
static int test_open(const char *path, int flags, ...);
static ssize_t test_read(int fd, void *dst, size_t size);
static int test_close(int fd);
static int test_wait(idtype_t type, id_t id, siginfo_t *info, int options);
#define syscall test_syscall
#define open test_open
#define read test_read
#define close test_close
#define waitid test_wait
#define main unused_supervisor_main
#include "../../../native/xfoil-supervisor/main.c"
#undef main
#undef syscall
#undef open
#undef read
#undef close
#undef waitid

static State state;
static const char *scan_text;
static size_t text_offset, read_chunk;
static int pause_read, split_reads, opened, closed, next_fd, exhaust_once, deny_open;
static int wait_count, wait_cursor, wait_empty, wait_calls, fair_tail, fairness, require_fresh_pass;
static pid_t waits[128], fd_pid[2048], signal_pid[2048];
static unsigned char fd_live[2048];
static int signal_number[2048], signal_count, lookup_count;
static uint64_t consumed_generation;
static int consumed, check_consumed, reuse_fd;
static int nonconsuming_ready;
static pid_t consumed_pid;
#define CHECK(condition) do { if (!(condition)) { \
    fprintf(stderr, "ownership invariant failed line %d: %s\n", __LINE__, #condition); exit(1); \
} } while (0)

static long test_syscall(long number, ...) {
    va_list args;
    va_start(args, number);
    if (number == SYS_pidfd_open) {
        pid_t pid = va_arg(args, int);
        va_end(args);
        CHECK(pid > 0);
        if (consumed) CHECK(state.scan_generation > consumed_generation);
        if (exhaust_once) { exhaust_once = 0; errno = EMFILE; return -1; }
        if (deny_open) { errno = EMFILE; return -1; }
        int fd = reuse_fd ? reuse_fd : ++next_fd;
        reuse_fd = 0;
        CHECK(fd > 0 && fd < 2048 && !fd_live[fd]);
        fd_pid[fd] = pid; fd_live[fd] = 1; lookup_count++;
        if (pid == 170) fair_tail = 1;
        return fd;
    }
    if (number == SYS_pidfd_send_signal) {
        int fd = va_arg(args, int), sig = va_arg(args, int);
        va_end(args);
        CHECK(fd >= 0 && fd < 2048 && fd_live[fd] && fd_pid[fd] > 0 && signal_count < 2048);
        signal_pid[signal_count] = fd_pid[fd];
        signal_number[signal_count++] = sig;
        return 0;
    }
    va_end(args); errno = ENOSYS; return -1;
}
static int test_open(const char *path, int flags, ...) {
    (void)flags;
    CHECK(!strcmp(path, "test-owned-children"));
    CHECK(!fd_live[50]); fd_live[50] = 1;
    opened++; text_offset = 0; pause_read = 0;
    return 50;
}
static ssize_t test_read(int fd, void *dst, size_t size) {
    CHECK(fd == 50);
    if (split_reads && pause_read) { pause_read = 0; errno = EAGAIN; return -1; }
    size_t remaining = strlen(scan_text) - text_offset;
    size_t count = remaining < size ? remaining : size;
    if (count > read_chunk) count = read_chunk;
    memcpy(dst, scan_text + text_offset, count); text_offset += count;
    pause_read = split_reads;
    return (ssize_t)count;
}
static int test_close(int fd) {
    CHECK(fd >= 0 && fd < 2048 && fd_live[fd]);
    fd_live[fd] = 0; closed++; return 0;
}
static int test_wait(idtype_t type, id_t id, siginfo_t *info, int options) {
    if (options & WNOWAIT) {
        CHECK(type == P_PID && id == (id_t)state.root && options == (WEXITED | WNOHANG | WNOWAIT));
        if (nonconsuming_ready) { info->si_pid = state.root; info->si_code = CLD_EXITED; info->si_status = 7; }
        return 0;
    }
    CHECK(type == P_ALL && id == 0 && options == (WEXITED | WNOHANG));
    if (fairness) CHECK(fair_tail);
    if (require_fresh_pass) { CHECK(opened >= 2 && state.scan_complete); require_fresh_pass = 0; }
    if (check_consumed) {
        /* Inspect BEFORE the next wait, not after end-of-batch cleanup. */
        CHECK(state.scan_generation > consumed_generation && state.scan_fd == -1
            && !state.scan_offset && !state.scan_size && !state.scan_digits && !state.scan_token);
        CHECK(owner_slot(&state, consumed_pid) < 0);
        check_consumed = 0;
    }
    wait_calls++;
    if (wait_cursor < wait_count) {
        consumed_generation = state.scan_generation; consumed = 1;
        info->si_pid = waits[wait_cursor++]; info->si_code = CLD_EXITED; info->si_status = 7;
        consumed_pid = info->si_pid; check_consumed = 1;
        return 0;
    }
    if (wait_empty) { info->si_pid = 0; return 0; }
    errno = ECHILD; return -1;
}
static void reset(const char *text) {
    memset(&state, 0, sizeof(state));
    state.scan_fd = state.root_fd = state.transient[0] = state.transient[1] = -1;
    state.gate = state.child_input = state.exec_fd = state.signal_fd = -1;
    state.out[0].fd = state.out[1].fd = -1;
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) state.owned_fd[i] = -1;
    strcpy(state.children_path, "test-owned-children");
    state.stopping = 1; state.reason = "stop"; state.stopped_at = 0;
    scan_text = text; text_offset = 0; read_chunk = 4096;
    pause_read = split_reads = opened = closed = exhaust_once = deny_open = 0;
    wait_count = wait_cursor = wait_empty = wait_calls = fair_tail = fairness = require_fresh_pass = 0;
    next_fd = 100; signal_count = lookup_count = consumed = check_consumed = reuse_fd = 0;
    nonconsuming_ready = 0;
    consumed_generation = 0;
    memset(fd_pid, 0, sizeof(fd_pid));
    memset(fd_live, 0, sizeof(fd_live));
}
static int signal_calls(pid_t pid, int sig) {
    int count = 0;
    for (int i = 0; i < signal_count; i++) if (signal_pid[i] == pid && signal_number[i] == sig) count++;
    return count;
}
static void finish_pass(int64_t now) {
    for (int turn = 0; turn < 1024 && !state.scan_complete && !state.scan_error; turn++) owner_scan(&state, now);
    CHECK(state.scan_complete && !state.scan_error);
}
int main(void) {
    alarm(4);
    /* 1: decimal tokens survive individual-byte EAGAIN/turn boundaries. */
    reset("12345 67890"); split_reads = 1; read_chunk = 1;
    owner_scan(&state, 10);
    CHECK(state.scan_digits == 1 && lookup_count == 0 && !state.scan_complete);
    finish_pass(10);
    CHECK(owner_slot(&state, 12345) >= 0 && owner_slot(&state, 67890) >= 0 && opened == 1);

    /* 2,3: zero tokens fail at either whitespace or EOF, not pidfd_open(0). */
    for (int i = 0; i < 2; i++) {
        reset(i ? "0" : "0 ");
        state.stopping = 0; state.reason = NULL;
        owner_scan(&state, 10);
        CHECK(state.scan_error && state.stopping && !strcmp(state.reason, "resource") && !lookup_count);
    }

    /* 4: each consuming result invalidates a partial token and closes fd.
       The next lookup sees a strictly newer generation and fresh file. */
    reset("12345 "); split_reads = 1; read_chunk = 1;
    CHECK(!owner_discover(&state, 91, 10) && !owner_discover(&state, 92, 10));
    owner_scan(&state, 10);
    CHECK(state.scan_digits == 1);
    waits[0] = 91; waits[1] = 92; wait_count = 2; wait_empty = 1;
    reap(&state, 20);
    CHECK(state.scan_fd == -1 && !state.scan_digits && !state.scan_token
        && !state.scan_offset && !state.scan_size && state.scan_generation > consumed_generation);
    scan_text = "456 "; split_reads = 0;
    finish_pass(30);
    CHECK(opened == 2 && owner_slot(&state, 456) >= 0 && owner_slot(&state, 12345) < 0);

    /* 5: ready waits cannot reset an advancing pass to its registered prefix. */
    char family[2048]; size_t size = 0;
    for (int pid = 100; pid <= 170; pid++) {
        int n = snprintf(family + size, sizeof(family) - size, "%d ", pid);
        CHECK(n > 0 && (size_t)n < sizeof(family) - size); size += (size_t)n;
    }
    reset(family); fairness = 1; state.root = 170;
    for (int pid = 100; pid < 165; pid++) CHECK(!owner_discover(&state, pid, 10));
    for (int i = 0; i < 65; i++) waits[i] = 100 + i;
    waits[65] = 170; wait_count = 66;
    owner_turn(&state, 10); CHECK(!fair_tail && !state.scan_complete && wait_calls == 0);
    owner_turn(&state, 20); CHECK(!fair_tail && !state.scan_complete && wait_calls == 0);
    owner_turn(&state, 1010);
    CHECK(wait_cursor == 64 && !state.scan_complete && owner_slot(&state, 170) >= 0);
    CHECK(state.scan_generation > consumed_generation && state.scan_fd == -1
        && !state.scan_offset && !state.scan_size && !state.scan_digits
        && !state.scan_token && owner_slot(&state, consumed_pid) < 0);
    check_consumed = 0;
    /* Batch two must again wait for a full advancing pass, while escalation
       remains active after the single global KILL deadline. */
    size = 0;
    for (int pid = 164; pid <= 240; pid++) {
        int n = snprintf(family + size, sizeof(family) - size, "%d ", pid);
        CHECK(n > 0 && (size_t)n < sizeof(family) - size); size += (size_t)n;
    }
    scan_text = family; require_fresh_pass = 1;
    int first_batch_calls = wait_calls;
    owner_turn(&state, 1020); CHECK(wait_calls == first_batch_calls);
    owner_turn(&state, 1030); CHECK(wait_calls == first_batch_calls);
    owner_turn(&state, 1040);
    CHECK(state.quiet && state.root_reaped && state.root_status == 7
        && wait_cursor == 66 && signal_calls(169, SIGKILL) == 1);

    /* 6: signal-call trace, not coalescible handler acknowledgements. */
    reset("");
    CHECK(!owner_discover(&state, 90, 10));
    for (int turn = 0; turn < 16; turn++) { owner_discover(&state, 90, 20); owner_escalate(&state, 20); }
    for (int turn = 0; turn < 16; turn++) { owner_discover(&state, 90, 1010); owner_escalate(&state, 1010); }
    CHECK(signal_calls(90, SIGTERM) == 1 && signal_calls(90, SIGKILL) == 1);
    /* Reused descriptor numbers must not preserve the root alias. */
    reset(""); state.root = 90; CHECK(!owner_discover(&state, 90, 10));
    int old_root_fd = state.root_fd; owner_forget(&state, 90);
    CHECK(state.root_fd == -1 && !fd_live[old_root_fd]);
    reuse_fd = old_root_fd; CHECK(!owner_discover(&state, 91, 10));
    owner_close(&state); CHECK(!fd_live[old_root_fd] && state.root_fd == -1);
    reset(""); state.root = 90; CHECK(!owner_discover(&state, 90, 10));
    old_root_fd = state.root_fd; owner_close(&state);
    CHECK(!fd_live[old_root_fd] && state.root_fd == -1);

    /* 7: borrowing preserves a dormant TERM identity; no scanner rediscovery
       across KILL is needed for its transient escalation. */
    reset("");
    CHECK(!owner_discover(&state, 90, 10));
    int slot = owner_slot(&state, 90);
    exhaust_once = 1; CHECK(!owner_discover(&state, 91, 20));
    CHECK(state.owned_pid[slot] == 90 && state.owned_fd[slot] == -1
        && state.owned_flags[slot] == OWNER_TERM);
    for (int turn = 0; turn < 8; turn++) owner_escalate(&state, 1010);
    CHECK(signal_calls(90, SIGTERM) == 1 && signal_calls(90, SIGKILL) == 1
        && state.owned_pid[slot] == 90 && state.owned_flags[slot] == (OWNER_TERM | OWNER_KILL));

    /* 8: failed borrow recovery does not forget either unreaped identity. */
    reset(""); CHECK(!owner_discover(&state, 90, 10));
    slot = owner_slot(&state, 90); deny_open = 1;
    CHECK(owner_discover(&state, 91, 20) == -1);
    CHECK(state.owned_pid[slot] == 90 && state.owned_flags[slot] == OWNER_TERM && !state.quiet);
    deny_open = 0; owner_escalate(&state, 1010);
    CHECK(signal_calls(90, SIGKILL) == 1);

    /* 9: full persistent registry still signals an overflow identity. */
    reset("");
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) CHECK(!owner_discover(&state, (pid_t)i + 100, 10));
    state.stopping = 0; state.reason = NULL;
    CHECK(!owner_discover(&state, 999, now_ms()));
    CHECK(state.stopping && !strcmp(state.reason, "resource")
        && owner_slot(&state, 999) < 0 && signal_calls(999, SIGTERM) == 1 && state.transient[0] == -1);

    /* 10: crossing/saturating the counter does not stop consuming waits. */
    reset(""); state.reaped = UINT32_MAX - 1;
    waits[0] = 90; waits[1] = 91; wait_count = 2;
    reap(&state, 10);
    CHECK(state.reaped == UINT32_MAX && wait_cursor == 2 && state.quiet);
    reset(""); state.reaped = 1024; state.stopping = 0; state.reason = NULL;
    waits[0] = 90; wait_count = 1; reap(&state, 10);
    CHECK(state.reaped == 1025 && state.stopping && !strcmp(state.reason, "resource"));

    /* 11: no new quarantine pass before maintenance, except SIGCHLD.
       An in-progress escalation sweep may finish across ordinary turns. */
    reset("90 "); state.root = 90; CHECK(!owner_discover(&state, 90, 10));
    state.cleanup_failed = state.terminal = 1; wait_empty = 1;
    state.next_scan = state.next_sweep = 1000;
    int initial_signals = signal_count;
    owner_turn(&state, 200); CHECK(!opened && !wait_calls && signal_count == initial_signals);
    owner_turn(&state, 1000); CHECK(opened == 1 && wait_calls == 1 && !state.quiet);
    for (int turn = 1; turn <= 7; turn++) owner_turn(&state, 1000 + turn * 100);
    CHECK(opened == 1 && signal_calls(90, SIGKILL) == 1);
    owner_turn(&state, 1999); CHECK(opened == 1);
    owner_turn(&state, 2000); CHECK(opened == 2);
    state.child_event = 1; owner_turn(&state, 2050); CHECK(opened == 3);

    /* 12: WNOWAIT may start stop, never commit the root's wait status. */
    reset(""); state.root = 90; CHECK(!owner_discover(&state, 90, 10));
    state.stopping = 0; state.reason = NULL; nonconsuming_ready = 1;
    root_observe(&state);
    CHECK(state.stopping && !strcmp(state.reason, "exit")
        && !state.root_reaped && !state.reaped && !state.quiet);
    waits[0] = 90; wait_count = 1; reap(&state, 20);
    CHECK(state.root_reaped && state.root_status == 7 && state.reaped == 1 && state.quiet);

    /* 13: actual ECHILD without root accounting is still failure. */
    reset(""); state.root = 90; state.stopping = 0; state.reason = NULL;
    reap(&state, 10);
    CHECK(!state.quiet && !state.root_reaped && !state.reaped
        && state.stopping && !strcmp(state.reason, "transport"));

    /* 14: malformed or overflowing tokens never become PID lookups. */
    const char *invalid[] = {"2147483648 ", "123x "};
    for (unsigned int i = 0; i < sizeof(invalid) / sizeof(invalid[0]); i++) {
        reset(invalid[i]); state.stopping = 0; state.reason = NULL;
        owner_scan(&state, 10);
        CHECK(state.scan_error && state.stopping && !lookup_count && !strcmp(state.reason, "resource"));
    }
    /* 15: root exit during a running batch ends consumption immediately.
       A fresh scan precedes the next stopping batch. */
    reset(""); state.root = 90; CHECK(!owner_discover(&state, 90, 10));
    state.stopping = 0; state.reason = NULL;
    waits[0] = 91; waits[1] = 90; waits[2] = 92; wait_count = 3;
    owner_turn(&state, 10);
    CHECK(state.root_reaped && state.root_status == 7 && state.reaped == 2
        && state.stopping && !state.quiet && wait_cursor == 2 && !opened);
    check_consumed = 0;
    owner_turn(&state, 20);
    CHECK(opened == 1 && wait_cursor == 3 && state.quiet && state.reaped == 3);

    /* 16: normal-running consumption is bounded to 64 statuses per turn. */
    reset(""); state.root = 999; state.stopping = 0; state.reason = NULL;
    for (int i = 0; i < 65; i++) waits[i] = 100 + i;
    wait_count = 65; wait_empty = 1;
    owner_turn(&state, 10);
    CHECK(state.reaped == 64 && wait_calls == 64 && !opened && !state.quiet && !state.stopping);
    check_consumed = 0;
    owner_turn(&state, 20);
    CHECK(state.reaped == 65 && wait_cursor == 65 && !state.quiet && !state.stopping);
    puts("{\"internalControls\":16,\"splitTokens\":true,\"consumingReset\":true,"
        "\"advancingPassFairness\":true,\"signalSyscallCounts\":true,\"dormantEscalation\":true,"
        "\"overflowHandled\":true,\"saturatingReaps\":true,\"quarantineCadence\":true,"
        "\"rootAccounting\":true,\"malformedTokens\":true,\"runningReaps\":true,\"kernelFamilyQualification\":false}");
    return 0;
}
