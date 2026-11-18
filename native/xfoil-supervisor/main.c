/* MIT. Linux ABI1 owned batch transport. No solver-specific commands. */
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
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

/* Only explicit test builds replace these child-local call sites. */
#ifndef CHILD_DUP2
#define CHILD_DUP2 dup2
#define CHILD_CLOEXEC(fd) fcntl(fd, F_SETFD, FD_CLOEXEC)
#define CHILD_CLOSE_RANGE() syscall(SYS_close_range, 4u, ~0u, 0)
#define CHILD_GETRLIMIT(limit) getrlimit(RLIMIT_NOFILE, limit)
#define CHILD_SIGMASK(mask) sigprocmask(SIG_SETMASK, mask, NULL)
#endif
#ifndef CHILD_REPORT_WRITE
#define CHILD_REPORT_WRITE write
#endif
#ifndef EXEC_STATUS_READ
#define EXEC_STATUS_READ read
#endif
#ifndef RELAY_READ
#define RELAY_READ(state, relay, buffer, capacity) read((relay)->fd, buffer, capacity)
#endif
#ifndef OWNERSHIP_ROOT_OBSERVER
#define OWNERSHIP_ROOT_OBSERVER(state) ((void)0)
#endif
#ifndef OWNERSHIP_FINISH_OBSERVER
#define OWNERSHIP_FINISH_OBSERVER(state, result) ((void)0)
#endif
#ifndef OWNERSHIP_STOP_OBSERVER
#define OWNERSHIP_STOP_OBSERVER(timestamp) ((void)0)
#endif

#define COMMAND_CAP 1048576u
#define OUTPUT_CAP 33554432u
#define RELAY_CAP 65536u
#define TURN_BYTES 16384u
#define OWNER_SLOTS 256u
#define OWNER_TERM 1u
#define OWNER_KILL 2u
typedef struct { unsigned char bytes[RELAY_CAP]; size_t offset, size; int fd, eof, broken; uint64_t total; } Relay;
typedef struct {
    unsigned char commands[COMMAND_CAP];
    size_t command_size, command_offset;
    char control[64], receipts[4096];
    size_t control_size, control_total, receipt_size, receipt_offset;
    Relay out[2];
    int input_eof, start, stopping, terminal, receipt_broken, protocol_exit;
    int signal_fd, child_input, exec_fd, gate, root_fd;
    pid_t root;
    int root_status, root_reaped, exec_done, exec_error;
    int started_enqueued, exec_report_invalid;
    pid_t owned_pid[OWNER_SLOTS];
    int owned_fd[OWNER_SLOTS], transient[2];
    unsigned char owned_flags[OWNER_SLOTS];
    unsigned int sweep_cursor, sweep_remaining;
    int scan_fd, scan_complete, scan_error, child_event, control_closed, cleanup_failed;
    unsigned char scan_bytes[4096];
    size_t scan_offset, scan_size;
    unsigned int scan_token, scan_digits;
    uint64_t scan_generation;
    char children_path[64];
    int64_t next_scan, next_sweep, terminal_at;
    unsigned char exec_bytes[sizeof(int)];
    size_t exec_size;
    uint32_t reaped;
    int quiet;
    int64_t entry, timeout, inactivity, last_output, stopped_at, quiet_at;
    const char *reason;
    char **argv;
} State;

static int64_t now_ms(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) _exit(70);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}
static void close_fd(int *fd) { if (*fd >= 0) { close(*fd); *fd = -1; } }
static int nonblock(int fd) {
    int flags = fcntl(fd, F_GETFL);
    return flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0 ? -1 : 0;
}
static void stop(State *s, const char *reason) {
    if (!s->stopping) {
        s->stopping = 1; s->reason = reason; s->stopped_at = now_ms();
        OWNERSHIP_STOP_OBSERVER(s->stopped_at);
        close_fd(&s->gate);
    } else if (!strcmp(s->reason, "exit") && strcmp(reason, "exit")) s->reason = reason;
}
static void scan_reset(State *s) {
    close_fd(&s->scan_fd);
    s->scan_offset = s->scan_size = 0;
    s->scan_token = s->scan_digits = 0;
    s->scan_complete = s->scan_error = 0;
    if (s->scan_generation != UINT64_MAX) s->scan_generation++;
    else { s->scan_error = 1; stop(s, "resource"); }
}
static int owner_slot(State *s, pid_t pid) {
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) if (s->owned_pid[i] == pid) return (int)i;
    return -1;
}
static void owner_forget(State *s, pid_t pid) {
    int slot = owner_slot(s, pid);
    if (slot < 0) return;
    if (s->owned_fd[slot] == s->root_fd) s->root_fd = -1;
    close_fd(&s->owned_fd[slot]);
    s->owned_pid[slot] = 0; s->owned_flags[slot] = 0;
}
static int owner_open(State *s, pid_t pid) {
    int fd = (int)syscall(SYS_pidfd_open, pid, 0);
    if (fd < 0 && (errno == EMFILE || errno == ENFILE)) {
        for (unsigned int i = 0; i < OWNER_SLOTS; i++) {
            if (s->owned_pid[i] && s->owned_pid[i] != s->root && s->owned_fd[i] >= 0) {
                /* The unreaped PID and escalation state remain persistent. */
                close_fd(&s->owned_fd[i]);
                break;
            }
        }
        fd = (int)syscall(SYS_pidfd_open, pid, 0);
    }
    if (fd < 0 && errno != ESRCH && errno != EINTR) stop(s, "resource");
    return fd;
}
static int owner_signal(State *s, int fd, unsigned char *flags, int64_t now) {
    unsigned char phase = now - s->stopped_at >= 1000 ? OWNER_KILL : OWNER_TERM;
    if (flags && (*flags & phase)) return 0;
    int result = (int)syscall(SYS_pidfd_send_signal, fd, phase == OWNER_KILL ? SIGKILL : SIGTERM, NULL, 0);
    if (!result || errno == ESRCH) {
        if (flags) *flags |= phase;
        return 0; /* A handled signal result is not reaping/quiescence. */
    }
    stop(s, "resource"); return -1;
}
static void owner_escalate(State *s, int64_t now) {
    if (s->cleanup_failed && !s->sweep_remaining) {
        if (!s->child_event && now < s->next_sweep) return;
        s->sweep_remaining = OWNER_SLOTS;
    }
    for (unsigned int visited = 0; visited < 32; visited++) {
        unsigned int slot = s->sweep_cursor++ % OWNER_SLOTS;
        if (s->cleanup_failed && s->sweep_remaining) s->sweep_remaining--;
        if (!s->owned_pid[slot]) continue;
        unsigned char phase = now - s->stopped_at >= 1000 ? OWNER_KILL : OWNER_TERM;
        if (s->owned_flags[slot] & phase) continue;
        if (s->owned_fd[slot] >= 0) owner_signal(s, s->owned_fd[slot], &s->owned_flags[slot], now);
        else {
            /* No consuming wait occurs in this sweep: the recorded PID is
               still unreaped, even while its persistent descriptor is borrowed. */
            s->transient[1] = owner_open(s, s->owned_pid[slot]);
            if (s->transient[1] >= 0) owner_signal(s, s->transient[1], &s->owned_flags[slot], now);
            close_fd(&s->transient[1]);
        }
    }
    if (s->cleanup_failed && !s->sweep_remaining) s->next_sweep = now + 1000;
}
static int owner_discover(State *s, pid_t pid, int64_t now) {
    int slot = owner_slot(s, pid);
    if (slot >= 0) {
        if (s->owned_fd[slot] >= 0) owner_signal(s, s->owned_fd[slot], &s->owned_flags[slot], now);
        return 0; /* Dormant identities have an independent escalation cursor. */
    }
    int empty = -1;
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) if (!s->owned_pid[i]) { empty = (int)i; break; }
    if (empty < 0) stop(s, "resource");
    s->transient[0] = owner_open(s, pid);
    if (s->transient[0] < 0) return -1;
    if (empty >= 0) {
        s->owned_pid[empty] = pid;
        s->owned_fd[empty] = s->transient[0]; s->transient[0] = -1;
        s->owned_flags[empty] = 0;
        if (pid == s->root) s->root_fd = s->owned_fd[empty];
        owner_signal(s, s->owned_fd[empty], &s->owned_flags[empty], now);
    } else {
        owner_signal(s, s->transient[0], NULL, now);
        close_fd(&s->transient[0]);
    }
    return 0;
}
static void owner_scan(State *s, int64_t now) {
    if (s->scan_complete || s->scan_error) return;
    if (s->scan_fd < 0) {
        if (s->cleanup_failed && !s->child_event && now < s->next_scan) return;
        s->scan_fd = open(s->children_path, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
        s->child_event = 0;
        if (s->scan_fd < 0) { s->scan_error = 1; stop(s, "resource"); return; }
    }
    unsigned int identities = 0, bytes = 0;
    while (identities < 32 && bytes < sizeof(s->scan_bytes)) {
        if (s->scan_offset == s->scan_size) {
            ssize_t count = read(s->scan_fd, s->scan_bytes, sizeof(s->scan_bytes) - bytes);
            if (count < 0) {
                if (errno == EINTR || errno == EAGAIN) return;
                s->scan_error = 1; stop(s, "resource"); return;
            }
            s->scan_offset = 0; s->scan_size = (size_t)count;
            if (!count) {
                if (s->scan_digits) {
                    if (!s->scan_token) { s->scan_error = 1; stop(s, "resource"); }
                    else if (owner_discover(s, (pid_t)s->scan_token, now)) s->scan_error = 1;
                }
                s->scan_token = s->scan_digits = 0; s->scan_complete = 1;
                close_fd(&s->scan_fd); return;
            }
        }
        unsigned char value = s->scan_bytes[s->scan_offset++]; bytes++;
        if (value >= '0' && value <= '9') {
            if (++s->scan_digits > 10 || s->scan_token > ((unsigned int)INT_MAX - (value - '0')) / 10) {
                s->scan_error = 1; stop(s, "resource"); return;
            }
            s->scan_token = s->scan_token * 10 + value - '0';
        } else if (value == ' ' || value == '\n' || value == '\t') {
            if (!s->scan_digits) continue;
            if (!s->scan_token) { s->scan_error = 1; stop(s, "resource"); return; }
            if (owner_discover(s, (pid_t)s->scan_token, now)) {
                s->scan_error = 1; return;
            }
            identities++; s->scan_token = s->scan_digits = 0;
        } else { s->scan_error = 1; stop(s, "resource"); return; }
    }
}
static void owner_close(State *s) {
    scan_reset(s);
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) close_fd(&s->owned_fd[i]);
    close_fd(&s->transient[0]); close_fd(&s->transient[1]);
    /* root_fd aliases its persistent entry and must not be closed twice. */
    s->root_fd = -1;
}
static int receipt(State *s, const char *line) {
    size_t n = strlen(line);
    if (n > 1024 || n > sizeof(s->receipts) - s->receipt_size) {
        s->receipt_broken = 1; stop(s, "protocol"); return 0;
    }
    memcpy(s->receipts + s->receipt_size, line, n); s->receipt_size += n;
    return 1;
}
static void flush_receipts(State *s) {
    if (s->receipt_broken || s->receipt_offset == s->receipt_size) return;
    ssize_t n = write(4, s->receipts + s->receipt_offset, s->receipt_size - s->receipt_offset);
    if (n > 0) s->receipt_offset += (size_t)n;
    else if (n < 0 && errno != EAGAIN && errno != EINTR) { s->receipt_broken = 1; stop(s, "protocol"); }
}
static void control(State *s) {
    if (s->control_closed) return;
    char data[64];
    ssize_t n = read(3, data, sizeof(data));
    if (!n) { s->control_closed = 1; close(3); stop(s, "stop"); return; }
    if (n < 0) { if (errno != EAGAIN && errno != EINTR) stop(s, "protocol"); return; }
    if ((size_t)n > 64 - s->control_total) { stop(s, "protocol"); return; }
    s->control_total += (size_t)n;
    for (ssize_t i = 0; i < n; i++) {
        if (data[i] == '\n') {
            if (s->control_size == 4 && !memcmp(s->control, "STOP", 4)) stop(s, "stop");
            else if (s->control_size == 5 && !memcmp(s->control, "START", 5) && !s->start) s->start = 1;
            else stop(s, "protocol");
            s->control_size = 0;
        } else if (s->control_size < sizeof(s->control)) s->control[s->control_size++] = data[i];
        else stop(s, "protocol");
    }
}
static void input(State *s) {
    unsigned char data[TURN_BYTES];
    ssize_t n = read(0, data, sizeof(data));
    if (n == 0) {
        s->input_eof = 1;
        if (!s->command_size || s->commands[s->command_size - 1] != '\n') stop(s, "input");
    } else if (n > 0) {
        if ((size_t)n > COMMAND_CAP - s->command_size) stop(s, "input");
        else { memcpy(s->commands + s->command_size, data, (size_t)n); s->command_size += (size_t)n; }
    } else if (errno != EAGAIN && errno != EINTR) stop(s, "input");
}
static void signals(State *s) {
    struct signalfd_siginfo info;
    for (int i = 0; i < 64; i++) {
        ssize_t n = read(s->signal_fd, &info, sizeof(info));
        if (n < 0 && (errno == EAGAIN || errno == EINTR)) break;
        if (n != sizeof(info)) { stop(s, "transport"); break; }
        if (info.ssi_signo == SIGCHLD) s->child_event = 1;
        else stop(s, "stop");
    }
}
static void relay_read(State *s, Relay *r) {
    if (r->fd < 0 || r->eof) return;
    if (!r->size) r->offset = 0;
    size_t free_bytes = RELAY_CAP - r->offset - r->size;
    if (!free_bytes) return;
    size_t amount = free_bytes < TURN_BYTES ? free_bytes : TURN_BYTES;
    ssize_t n = RELAY_READ(s, r, r->bytes + r->offset + r->size, amount);
    if (n > 0) {
        r->size += (size_t)n; r->total += (uint64_t)n; s->last_output = now_ms();
        if (s->out[0].total + s->out[1].total > OUTPUT_CAP) stop(s, "output-limit");
    } else if (!n) { r->eof = 1; close_fd(&r->fd); }
    else if (errno != EAGAIN && errno != EINTR) { r->broken = 1; r->eof = 1; close_fd(&r->fd); stop(s, "transport"); }
}
static void relay_write(State *s, Relay *r, int destination) {
    if (!r->size) return;
    if (r->broken || (s->stopping && strcmp(s->reason, "exit"))) { r->size = r->offset = 0; return; }
    size_t amount = r->size < TURN_BYTES ? r->size : TURN_BYTES;
    ssize_t n = write(destination, r->bytes + r->offset, amount);
    if (n > 0) { r->offset += (size_t)n; r->size -= (size_t)n; }
    else if (n < 0 && errno != EAGAIN && errno != EINTR) { r->broken = 1; stop(s, "transport"); }
}
static void child_input(State *s) {
    if (s->child_input < 0) return;
    if (s->stopping || s->command_offset == s->command_size) { close_fd(&s->child_input); return; }
    size_t amount = s->command_size - s->command_offset;
    if (amount > TURN_BYTES) amount = TURN_BYTES;
    ssize_t n = write(s->child_input, s->commands + s->command_offset, amount);
    if (n > 0) s->command_offset += (size_t)n;
    else if (n < 0 && errno != EAGAIN && errno != EINTR) {
        close_fd(&s->child_input);
        if (errno != EPIPE) stop(s, "transport"); /* Early solver exit may not read its input. */
    }
}
_Noreturn static void child_failure(int report_fd, int error, int status) {
    /* Late failures follow signal reset. A closed reader must not turn the
       captured setup/exec failure into SIGPIPE. This path never returns. */
    struct sigaction ignore = {0};
    ignore.sa_handler = SIG_IGN;
    if (sigemptyset(&ignore.sa_mask) || sigaction(SIGPIPE, &ignore, NULL)) _exit(status);
    const unsigned char *bytes = (const unsigned char *)&error;
    size_t offset = 0;
    while (offset < sizeof(error)) {
        ssize_t n = CHILD_REPORT_WRITE(report_fd, bytes + offset, sizeof(error) - offset);
        if (n > 0) offset += (size_t)n;
        else if (n < 0 && errno == EINTR) continue;
        else break; /* Missing/partial reporting remains missing/partial proof. */
    }
    _exit(status);
}
static void child_exec(State *s, int in, int out, int err, int gate, int error_fd) {
    unsigned char token;
    ssize_t n;
    do { n = read(gate, &token, 1); } while (n < 0 && errno == EINTR);
    if (n != 1 || token != 1) _exit(125);
    if (CHILD_DUP2(in, 0) < 0) child_failure(error_fd, errno, 126);
    if (CHILD_DUP2(out, 1) < 0) child_failure(error_fd, errno, 126);
    if (CHILD_DUP2(err, 2) < 0) child_failure(error_fd, errno, 126);
    if (error_fd != 3 && CHILD_DUP2(error_fd, 3) < 0) child_failure(error_fd, errno, 126);
    if (CHILD_CLOEXEC(3) < 0) child_failure(3, errno, 126);
    /* close_range is optional on the minimum supported kernel. */
    if (CHILD_CLOSE_RANGE() < 0) {
        struct rlimit limit;
        if (CHILD_GETRLIMIT(&limit)) child_failure(3, errno, 126);
        for (rlim_t fd = 4; fd < limit.rlim_cur; fd++) close((int)fd);
    }
    sigset_t empty;
    sigemptyset(&empty);
    for (int sig = 1; sig < 65; sig++) if (sig != SIGKILL && sig != SIGSTOP) signal(sig, SIG_DFL);
    if (CHILD_SIGMASK(&empty)) child_failure(3, errno, 126);
    execv(s->argv[0], s->argv);
    child_failure(3, errno, 127);
}
static void launch(State *s) {
    int pipes[5][2];
    for (int i = 0; i < 5; i++) pipes[i][0] = pipes[i][1] = -1;
    for (int i = 0; i < 5; i++) {
        if (pipe2(pipes[i], O_CLOEXEC) < 0) {
            for (int j = 0; j < 5; j++) { close_fd(&pipes[j][0]); close_fd(&pipes[j][1]); }
            stop(s, "resource"); return;
        }
    }
    pid_t pid = fork();
    if (!pid) child_exec(s, pipes[0][0], pipes[1][1], pipes[2][1], pipes[3][0], pipes[4][1]);
    if (pid < 0) {
        for (int j = 0; j < 5; j++) { close_fd(&pipes[j][0]); close_fd(&pipes[j][1]); }
        stop(s, "resource"); return;
    }
    s->root = pid;
    close_fd(&pipes[0][0]); close_fd(&pipes[1][1]); close_fd(&pipes[2][1]);
    close_fd(&pipes[3][0]); close_fd(&pipes[4][1]);
    s->child_input = pipes[0][1]; s->out[0].fd = pipes[1][0]; s->out[1].fd = pipes[2][0];
    s->gate = pipes[3][1]; s->exec_fd = pipes[4][0];
    /* The child cannot pass the gate until persistent identity registration.
       Even a failed pidfd open keeps the unreaped root identity recorded. */
    s->owned_pid[0] = pid;
    s->root_fd = s->owned_fd[0] = owner_open(s, pid);
    if (s->root_fd < 0 || nonblock(s->child_input) || nonblock(s->out[0].fd)
        || nonblock(s->out[1].fd) || nonblock(s->gate) || nonblock(s->exec_fd)) stop(s, "resource");
    else OWNERSHIP_ROOT_OBSERVER(s);
}
static void exec_status(State *s) {
    if (s->exec_fd < 0) return;
    unsigned char bytes[sizeof(int) + 1];
    ssize_t n = EXEC_STATUS_READ(s->exec_fd, bytes, sizeof(bytes));
    if (n > 0) {
        if ((size_t)n > sizeof(int) - s->exec_size) { s->exec_report_invalid = 1; stop(s, "protocol"); return; }
        memcpy(s->exec_bytes + s->exec_size, bytes, (size_t)n); s->exec_size += (size_t)n;
    } else if (!n) {
        close_fd(&s->exec_fd); s->exec_done = 1;
        if (s->exec_report_invalid) stop(s, "protocol");
        else if (s->exec_size == sizeof(int)) { s->exec_error = 1; stop(s, "exec"); }
        else if (s->exec_size) { s->exec_report_invalid = 1; stop(s, "protocol"); }
        else if (!s->terminal) {
            char line[96];
            snprintf(line, sizeof(line), "{\"abi\":1,\"event\":\"started\",\"pid\":%ld}\n", (long)s->root);
            if (receipt(s, line)) s->started_enqueued = 1;
        }
    } else if (errno != EAGAIN && errno != EINTR) { s->exec_report_invalid = 1; close_fd(&s->exec_fd); stop(s, "transport"); }
}
static void root_observe(State *s) {
    if (!s->root || s->root_reaped || s->stopping) return;
    siginfo_t info = {0};
    if (waitid(P_PID, (id_t)s->root, &info, WEXITED | WNOHANG | WNOWAIT) < 0) {
        if (errno != EINTR) stop(s, "transport");
    } else if (info.si_pid) stop(s, "exit");
}
static void reap(State *s, int64_t now) {
    int running = !s->stopping;
    for (int i = 0; i < 64; i++) {
        siginfo_t info;
        memset(&info, 0, sizeof(info));
        if (waitid(P_ALL, 0, &info, WEXITED | WNOHANG) < 0) {
            if (errno == ECHILD) {
                if (!s->root || s->root_reaped) {
                    if (!s->quiet) { s->quiet = 1; s->quiet_at = now; }
                } else stop(s, "transport"); /* Missing root status is not proof. */
            } else if (errno != EINTR) stop(s, "transport");
            break;
        }
        if (!info.si_pid) break;
        /* This is the only consuming wait. No old token or transient handle
           may survive it into a PID lookup after this PID becomes reusable. */
        scan_reset(s);
        owner_forget(s, info.si_pid);
        if (s->reaped < UINT32_MAX) s->reaped++;
        if (s->reaped > 1024) stop(s, "resource");
        if (info.si_pid == s->root) {
            s->root_reaped = 1;
            s->root_status = info.si_code == CLD_EXITED ? info.si_status : -info.si_status;
            stop(s, "exit");
        }
        if (running && s->stopping) break;
    }
    /* EOF authorizes this bounded wait batch, not another batch or success.
       A fresh advancing pass must precede any further consuming waits. */
    scan_reset(s);
    s->next_scan = now + (s->cleanup_failed ? 1000 : 0);
}
static void terminal(State *s, int drained) {
    if (s->root_reaped && !s->started_enqueued
        && (strcmp(s->reason, "exec") || !s->exec_done || !s->exec_error
            || s->exec_size != sizeof(int) || s->exec_report_invalid)) {
        s->protocol_exit = 1; s->terminal = 1; s->terminal_at = now_ms();
        return;
    }
    char line[512], code[16] = "null", sig[16] = "null";
    if (s->root_reaped) {
        if (s->root_status >= 0) snprintf(code, sizeof(code), "%d", s->root_status);
        else snprintf(sig, sizeof(sig), "%d", -s->root_status);
    }
    snprintf(line, sizeof(line),
        "{\"abi\":1,\"event\":\"settled\",\"reason\":\"%s\",\"exitCode\":%s,\"signal\":%s,"
        "\"reaped\":%u,\"stdoutBytes\":%llu,\"stderrBytes\":%llu,\"quiescent\":true,\"drained\":%s}\n",
        s->reason, code, sig, s->reaped, (unsigned long long)s->out[0].total,
        (unsigned long long)s->out[1].total, drained ? "true" : "false");
    receipt(s, line); s->terminal = 1; s->terminal_at = now_ms();
}
static void cleanup_failure(State *s, int64_t now) {
    char line[256];
    snprintf(line, sizeof(line),
        "{\"abi\":1,\"event\":\"cleanup-failed\",\"reason\":\"%s\","
        "\"reaped\":%u,\"remainingDirect\":null,\"quiescent\":false}\n", s->reason, s->reaped);
    receipt(s, line);
    s->terminal = s->cleanup_failed = 1; s->terminal_at = now;
    s->sweep_remaining = OWNER_SLOTS;
    s->next_sweep = now;
}
static void owner_turn(State *s, int64_t now) {
    if (!s->stopping) {
        if (s->root) reap(s, now);
        /* A running wait batch may initiate stop. Defer discovery and further
           consumption to the next turn, preserving the shared 64-status cap. */
        return;
    }
    if (s->quiet) return;
    owner_escalate(s, now);
    if (s->root) owner_scan(s, now);
    /* Advancing enumeration has priority over consuming wait batches.
       Signals, deadlines and registry escalation still run each turn. */
    if (!s->root || s->scan_complete || s->scan_error) reap(s, now);
    if (!s->quiet && !s->terminal && now - s->stopped_at >= 3000) cleanup_failure(s, now);
}
static int finish(State *s, int result) {
    OWNERSHIP_FINISH_OBSERVER(s, result);
    owner_close(s);
    close_fd(&s->signal_fd); close_fd(&s->child_input);
    close_fd(&s->exec_fd); close_fd(&s->gate);
    for (int i = 0; i < 2; i++) close_fd(&s->out[i].fd);
    free(s); return result;
}
static int number(const char *text, int zero, int64_t *value) {
    if (!*text) return -1;
    int64_t n = 0;
    for (; *text; text++) { if (*text < '0' || *text > '9' || n > 86400000) return -1; n = n * 10 + *text - '0'; }
    if (n < (zero ? 0 : 1) || n > 86400000) return -1;
    *value = n; return 0;
}
int main(int argc, char **argv) {
    int64_t entry = now_ms(), timeout, inactivity;
    pid_t parent = getppid();
    if (argc < 9 || strcmp(argv[1], "--abi") || strcmp(argv[2], "1") || strcmp(argv[3], "--timeout-ms")
        || number(argv[4], 0, &timeout) || strcmp(argv[5], "--inactivity-ms")
        || number(argv[6], 1, &inactivity) || strcmp(argv[7], "--") || argv[8][0] != '/' || argc - 8 > 64) return 70;
    size_t argv_bytes = 0;
    for (int i = 8; i < argc; i++) { argv_bytes += strlen(argv[i]) + 1; if (argv_bytes > 65536) return 70; }
    struct rlimit limit;
    if (getrlimit(RLIMIT_NOFILE, &limit) || limit.rlim_cur < 288) return 70;
    sigset_t mask;
    sigemptyset(&mask); sigaddset(&mask, SIGCHLD); sigaddset(&mask, SIGTERM); sigaddset(&mask, SIGINT); sigaddset(&mask, SIGHUP);
    if (sigprocmask(SIG_BLOCK, &mask, NULL)) return 70;
    signal(SIGCHLD, SIG_DFL); signal(SIGPIPE, SIG_IGN);
    if (prctl(PR_SET_PDEATHSIG, SIGTERM) || prctl(PR_SET_CHILD_SUBREAPER, 1)) return 70;
    int self = (int)syscall(SYS_pidfd_open, getpid(), 0);
    if (self < 0) return 70;
    int check = (int)syscall(SYS_pidfd_send_signal, self, 0, NULL, 0);
    close(self);
    if (check) return 70;
    State *s = calloc(1, sizeof(*s));
    if (!s) return 70;
    s->entry = entry; s->timeout = timeout; s->inactivity = inactivity; s->argv = argv + 8;
    s->child_input = s->exec_fd = s->gate = s->root_fd = s->scan_fd = -1;
    s->transient[0] = s->transient[1] = -1;
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) s->owned_fd[i] = -1;
    int length = snprintf(s->children_path, sizeof(s->children_path),
        "/proc/self/task/%ld/children", (long)getpid());
    if (length < 0 || (size_t)length >= sizeof(s->children_path)) { free(s); return 70; }
    int proc = open(s->children_path, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    if (proc < 0) { free(s); return 70; }
    close(proc);
    s->out[0].fd = s->out[1].fd = -1;
    s->out[0].eof = s->out[1].eof = 1;
    s->signal_fd = signalfd(-1, &mask, SFD_NONBLOCK | SFD_CLOEXEC);
    for (int fd = 0; fd < 5; fd++) if (nonblock(fd)) { free(s); return 70; }
    if (s->signal_fd < 0) { free(s); return 70; }
    if (getppid() != parent || parent == 1) stop(s, "stop");
    receipt(s, "{\"abi\":1,\"event\":\"ready\"}\n");
    for (;;) {
        signals(s);
        control(s); /* STOP wins before any gate release in this event turn. */
        int64_t now = now_ms();
        if (now - s->entry >= s->timeout || (!s->root && now - s->entry >= 5000)) stop(s, "timeout");
        if (!s->input_eof && !s->stopping) input(s);
        if (!s->stopping && !s->root && s->input_eof && s->start) {
            launch(s); s->out[0].eof = s->out[1].eof = s->root ? 0 : 1;
            continue; /* Revisit control/signals/deadlines after registration. */
        }
        if (s->gate >= 0 && !s->stopping) {
            unsigned char token = 1;
            if (write(s->gate, &token, 1) != 1) stop(s, "transport");
            close_fd(&s->gate); s->last_output = now_ms();
        }
        exec_status(s); child_input(s);
        for (int i = 0; i < 2; i++) { relay_write(s, &s->out[i], i + 1); relay_read(s, &s->out[i]); }
        if (s->root && s->inactivity && !s->stopping && now - s->last_output >= s->inactivity) stop(s, "inactivity");
        root_observe(s);
        owner_turn(s, now);
        if (s->quiet && !s->terminal && (!s->root || s->exec_done)) {
            int drained = s->out[0].eof && s->out[1].eof && !s->out[0].size && !s->out[1].size;
            if (drained) terminal(s, 1);
            else if (now_ms() - s->quiet_at >= 1000) { s->reason = "transport"; terminal(s, 0); }
        }
        flush_receipts(s);
        if (s->terminal && s->receipt_offset != s->receipt_size && !s->receipt_broken
            && now_ms() - s->terminal_at >= 250) {
            s->receipt_broken = 1; close(4); stop(s, "protocol");
        }
        int drained = s->out[0].eof && s->out[1].eof && !s->out[0].size && !s->out[1].size;
        if (s->quiet && s->terminal && drained && (s->receipt_offset == s->receipt_size || s->receipt_broken)) {
            int result = s->receipt_broken || s->protocol_exit ? 70 : 0;
            return finish(s, result);
        }
        if (s->quiet && now_ms() - s->quiet_at >= 1000) return finish(s, 70);
        struct pollfd fds[] = {
            {s->control_closed ? -1 : 3, POLLIN, 0}, {s->signal_fd, POLLIN, 0},
            {s->input_eof || s->stopping ? -1 : 0, POLLIN, 0},
            {s->out[0].fd, POLLIN, 0}, {s->out[1].fd, POLLIN, 0}, {s->exec_fd, POLLIN, 0},
            {s->out[0].size ? 1 : -1, POLLOUT, 0}, {s->out[1].size ? 2 : -1, POLLOUT, 0},
            {!s->receipt_broken && s->receipt_offset != s->receipt_size ? 4 : -1, POLLOUT, 0},
            {s->child_input, POLLOUT, 0},
        };
        if (poll(fds, sizeof(fds) / sizeof(fds[0]), 20) < 0 && errno != EINTR) stop(s, "transport");
    }
}
