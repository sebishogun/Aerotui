/* MIT. Fixed test-only Bun-process owner. Never signals the native helper. */
#include <sys/prctl.h>
#include <sys/stat.h>
#include <limits.h>
#define main included_fixture_main
#include "../../../native/xfoil-supervisor/fixture.c"
#undef main

#define CO_MAX_SAFE UINT64_C(9007199254740991)
#define CO_HANDSHAKE 4096
#define CO_LOG 8192
enum { CO_PREPARED, CO_ARMED, CO_INJECTED, CO_FAILED, CO_RETAINED, CO_RETIRED };
typedef struct {
    unsigned char bytes[CO_HANDSHAKE];
    size_t size, consumed;
    unsigned records, token;
    int invalid, finished;
    const char *failure;
    uint64_t outer, prepared, injected, caught, published, retired;
    uint64_t value[11];
    pid_t pid[3];
    uint64_t start[3];
    char workspace[385];
    unsigned ends, premature, errors;
} CaseParser;

static void co_invalid(CaseParser *p, const char *reason) {
    if (!p->invalid) { p->invalid = 1; p->failure = reason; }
}
static int co_decimal(const char *text, uint64_t max, uint64_t *value) {
    if (!*text || (*text == '0' && text[1])) return -1;
    uint64_t result = 0;
    for (; *text; text++) {
        unsigned digit = (unsigned char)*text - '0';
        if (digit > 9 || result > (max - digit) / 10 || digit > max) return -1;
        result = result * 10 + digit;
    }
    *value = result; return 0;
}
static int co_hex_path(const char *hex, char path[385]) {
    size_t length = strlen(hex);
    if (!length || (length & 1) || length > 768) return -1;
    for (size_t i = 0; i < length; i += 2) {
        unsigned value = 0;
        for (unsigned j = 0; j < 2; j++) {
            unsigned char c = (unsigned char)hex[i + j];
            unsigned nibble = c >= '0' && c <= '9' ? c - '0'
                : c >= 'a' && c <= 'f' ? c - 'a' + 10 : 16;
            if (nibble == 16) return -1;
            value = value * 16 + nibble;
        }
        if (!value) return -1;
        path[i / 2] = (char)value;
    }
    path[length / 2] = 0;
    return path[0] == '/' ? 0 : -1;
}
/* Parse one complete frame. No token allocations and no unbounded conversions. */
static int co_frame(CaseParser *p, const unsigned char *bytes, size_t length, uint64_t observed) {
    static const char *const names[] = {"PREPARED", "ARMED", "INJECTED", "FAILED", "RETAINED", "RETIRED"};
    static const unsigned counts[] = {6, 7, 3, 6, 9, 12};
    if (!length || length + 1 > 1024 || p->finished || p->records >= 6) goto malformed;
    char line[1024], *fields[12];
    memcpy(line, bytes, length); line[length] = 0;
    unsigned count = 1;
    fields[0] = line;
    for (size_t i = 0; i < length; i++) {
        unsigned char c = (unsigned char)line[i];
        if (c < 32 || c > 126) goto malformed;
        if (c == ' ') {
            if (!i || i + 1 == length || line[i - 1] == 0 || count == 12) goto malformed;
            line[i] = 0; fields[count++] = line + i + 1;
        }
    }
    unsigned kind = p->records;
    if (p->token == 0 && kind == CO_RETAINED) kind = CO_RETIRED;
    if (kind > CO_RETIRED || strcmp(fields[0], names[kind]) || count != counts[kind]) goto malformed;
    uint64_t *v = p->value;
    memset(v, 0, sizeof p->value);
    for (unsigned i = 1; i < count; i++) {
        if (kind == CO_PREPARED && i == 5) continue;
        uint64_t max = CO_MAX_SAFE;
        if (i == 1) max = 1;
        else if ((kind == CO_PREPARED && i == 2) || (kind == CO_ARMED && (i == 2 || i == 4))) max = INT32_MAX;
        else if (kind == CO_FAILED && i >= 3) max = 1;
        else if (kind == CO_RETAINED) {
            if (i == 3) max = 5;
            else if (i == 4 || i == 5) max = 1;
            else if (i >= 6) max = 7;
        } else if (kind == CO_RETIRED) {
            if (i == 3) max = 5;
            else if (i == 4) max = 255;
            else if (i == 5) max = 64;
            else if (i == 6 || i >= 10) max = 1;
            else if (i >= 7) max = 7;
        }
        if (co_decimal(fields[i], max, &v[i - 1])) goto malformed;
        if (((kind == CO_PREPARED && i >= 2) || (kind == CO_ARMED && i >= 2)
            || ((kind >= CO_INJECTED) && i == 2)) && !v[i - 1]) goto malformed;
    }
    if (v[0] != p->token) goto malformed;
    uint64_t stamp = 0;
    if (kind == CO_PREPARED) {
        if (co_hex_path(fields[5], p->workspace)) goto malformed;
        p->pid[0] = (pid_t)v[1]; p->start[0] = v[2]; p->prepared = v[3];
        if (p->prepared < p->outer || p->prepared > observed || observed - p->prepared >= 250) {
            co_invalid(p, "PREPARED clock gate"); return -1;
        }
    } else if (kind == CO_ARMED) {
        if (v[5] != p->outer) { co_invalid(p, "ARMED late time origin"); return -1; }
        p->pid[1] = (pid_t)v[1]; p->start[1] = v[2];
        p->pid[2] = (pid_t)v[3]; p->start[2] = v[4];
        if (p->pid[0] == p->pid[1] || p->pid[0] == p->pid[2] || p->pid[1] == p->pid[2]) goto malformed;
    } else {
        stamp = v[1];
        uint64_t previous = kind == CO_INJECTED ? p->prepared
            : kind == CO_FAILED ? p->injected : kind == CO_RETAINED ? p->caught
            : p->token ? p->published : p->caught;
        if (stamp < previous || stamp > observed) goto malformed;
        if (kind == CO_INJECTED) p->injected = stamp;
        if (kind == CO_FAILED) p->caught = stamp;
        if (kind == CO_RETAINED || kind == CO_RETIRED) {
            unsigned offset = kind == CO_RETAINED ? 5 : 6;
            unsigned ends = (unsigned)v[offset], premature = (unsigned)v[offset + 1], errors = (unsigned)v[offset + 2];
            if ((p->ends & ~ends) || (p->premature & ~premature) || (p->errors & ~errors)) goto malformed;
            p->ends = ends; p->premature = premature; p->errors = errors;
            if (kind == CO_RETAINED) p->published = stamp;
            else { p->retired = stamp; p->finished = 1; }
        }
    }
    p->records++;
    return (int)kind;
malformed:
    co_invalid(p, "handshake grammar/order/range"); return -1;
}

typedef struct {
    CaseParser parser;
    const char *failure;
    int workspace_fd, root_fd;
    pid_t child;
    int child_status, child_reaped, echild, adopted, live_before_release;
    uint64_t release_at;
    unsigned char output[2][CO_LOG];
    size_t output_size[2];
} CaseOwner;
static void co_fail(CaseOwner *o, const char *reason) { if (!o->failure) o->failure = reason; }

static int co_alive(pid_t pid, uint64_t expected) {
    char path[64], proc[4096];
    int n = snprintf(path, sizeof path, "/proc/%ld/stat", (long)pid);
    if (n <= 0 || (size_t)n >= sizeof path) return 0;
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return 0;
    ssize_t size = driver_read(fd, (unsigned char *)proc, sizeof proc - 1);
    close(fd);
    if (size <= 0 || size >= (ssize_t)sizeof proc - 1) return 0;
    proc[size] = 0;
    char *field = strrchr(proc, ')');
    if (!field || field[1] != ' ' || field[2] == 'Z' || field[2] == 'X') return 0;
    field += 2;
    for (int i = 0; i < 19; i++) {
        field = strchr(field, ' ');
        if (!field) return 0;
        field++;
    }
    char *end = strchr(field, ' ');
    if (!end) return 0;
    *end = 0;
    uint64_t actual;
    return !co_decimal(field, CO_MAX_SAFE, &actual) && actual == expected;
}
static int co_workspace_present(CaseOwner *o) {
    struct stat held, named;
    return o->workspace_fd >= 0 && !fstat(o->workspace_fd, &held)
        && !lstat(o->parser.workspace, &named) && S_ISDIR(named.st_mode)
        && held.st_ino == named.st_ino && held.st_dev == named.st_dev;
}
static int co_live(CaseOwner *o) {
    for (unsigned i = 0; i < 3; i++)
        if (!co_alive(o->parser.pid[i], o->parser.start[i])) return 0;
    return co_workspace_present(o);
}
static int co_file(CaseOwner *o, const char *name, const char *data, size_t length) {
    if (!co_workspace_present(o)) return -1;
    int fd = openat(o->workspace_fd, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return -1;
    int result = driver_write_all(fd, data, length);
    if (close(fd)) result = -1;
    return result;
}
static int co_open_workspace(CaseOwner *o) {
    char cwd[PATH_MAX];
    if (!getcwd(cwd, sizeof cwd)) return -1;
    size_t length = strlen(cwd);
    const char *path = o->parser.workspace;
    if (strncmp(path, cwd, length) || path[length] != '/'
        || strncmp(path + length + 1, "aerotui-native-supervisor-", 26)) return -1;
    const char *name = path + length + 1;
    if (strchr(name, '/') || !name[26]) return -1;
    o->root_fd = open(cwd, O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (o->root_fd < 0) return -1;
    o->workspace_fd = openat(o->root_fd, name, O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    struct stat info;
    if (o->workspace_fd < 0 || fstat(o->workspace_fd, &info)
        || info.st_uid != getuid() || (info.st_mode & 0777) != 0700) return -1;
    char record[96];
    int size = snprintf(record, sizeof record, "%llu %llu\n",
        (unsigned long long)o->parser.outer, (unsigned long long)(o->parser.outer + 8000));
    return size > 0 && (size_t)size < sizeof record
        ? co_file(o, "outer-family-deadline", record, (size_t)size) : -1;
}
static void co_release(CaseOwner *o, uint64_t now) {
    if (o->release_at) return;
    if (!co_live(o)) co_fail(o, "family/workspace not live before release");
    else o->live_before_release = 1;
    if (co_file(o, "release-ownership-fault", "release\n", 8)) co_fail(o, "release file creation failed");
    else o->release_at = (uint64_t)driver_now();
    (void)now;
}
static void co_observe(CaseOwner *o, int kind, uint64_t now) {
    CaseParser *p = &o->parser;
    uint64_t *v = p->value;
    if (kind == CO_PREPARED) {
        if (!co_alive(p->pid[0], p->start[0])) co_fail(o, "helper not live at PREPARED");
        if (co_open_workspace(o)) co_fail(o, "unsafe/missing owned workspace");
    } else if (kind == CO_ARMED) {
        if (!co_live(o)) co_fail(o, "family not live at ARMED");
    } else if (kind == CO_INJECTED && !p->token) {
        co_release(o, now);
        if (o->release_at && o->release_at - p->injected >= 250) co_fail(o, "cleanup release late");
    } else if (kind == CO_FAILED) {
        if ((!v[2] && !v[3]) || v[4] != (p->token ? 0u : 1u))
            co_fail(o, "failure identity/cleanup barrier mismatch");
    } else if (kind == CO_RETAINED) {
        uint64_t delta = p->published - p->injected;
        if (delta < 5000 || delta >= 5250 || v[2] != 1 || v[3] || v[4]
            || p->ends || p->premature || p->errors || !co_live(o))
            co_fail(o, "retained publication/state mismatch");
    } else if (kind == CO_RETIRED) {
        if (p->retired >= p->outer + 7000 || v[2] != 3 || v[3] || v[4] || v[5] != 1
            || p->ends != 7 || p->premature || p->errors || v[9] != 1 || v[10] != 1
            || !co_workspace_present(o) || !o->release_at)
            co_fail(o, "retirement proof/state mismatch");
        struct stat marker;
        if (o->workspace_fd >= 0 && (!fstatat(o->workspace_fd, "worker-expired", &marker, AT_SYMLINK_NOFOLLOW)
            || errno != ENOENT)) co_fail(o, "family expiry assistance");
    }
}
/* Bounded stream accumulator, preserving exact raw handshake on parser failure. */
static void co_feed(CaseOwner *o, const unsigned char *bytes, size_t size, uint64_t now) {
    CaseParser *p = &o->parser;
    size_t available = sizeof p->bytes - p->size;
    size_t keep = size < available ? size : available;
    memcpy(p->bytes + p->size, bytes, keep); p->size += keep;
    if (size > available) co_invalid(p, "handshake total overflow");
    while (!p->invalid && p->consumed < p->size) {
        unsigned char *start = p->bytes + p->consumed;
        size_t remaining = p->size - p->consumed;
        unsigned char *end = memchr(start, '\n', remaining);
        if (!end) {
            if (remaining >= 1024) co_invalid(p, "handshake frame overflow");
            break;
        }
        size_t length = (size_t)(end - start);
        int kind = co_frame(p, start, length, now);
        p->consumed += length + 1;
        if (kind >= 0) co_observe(o, kind, now);
    }
    if (p->invalid) co_fail(o, p->failure);
}
static void co_handshake_eof(CaseOwner *o) {
    CaseParser *p = &o->parser;
    if (p->consumed != p->size || !p->finished) {
        co_invalid(p, "truncated/missing handshake"); co_fail(o, p->failure);
    }
}

static void co_child(int pipes[3][2], char **argv, int delayed) {
    int input = open("/dev/null", O_RDONLY | O_CLOEXEC);
    if (input < 0) _exit(126);
    int sources[] = {input, pipes[0][1], pipes[1][1], pipes[2][1]};
    /* Preserve all sources before replacing fd3 or any existing low fd. */
    int copies[4];
    for (int i = 0; i < 4; i++) {
        copies[i] = fcntl(sources[i], F_DUPFD_CLOEXEC, 10);
        if (copies[i] < 0) _exit(126);
    }
    for (int i = 0; i < 4; i++) if (dup2(copies[i], i) < 0) _exit(126);
    if (syscall(SYS_close_range, 4u, ~0u, 0) < 0) {
        struct rlimit limit;
        if (getrlimit(RLIMIT_NOFILE, &limit)) _exit(126);
        for (rlim_t fd = 4; fd < limit.rlim_cur; fd++) close((int)fd);
    }
    sigset_t empty; sigemptyset(&empty);
    for (int i = 1; i <= 64; i++) if (i != SIGKILL && i != SIGSTOP) signal(i, SIG_DFL);
    if (sigprocmask(SIG_SETMASK, &empty, NULL)) _exit(126);
    if (delayed) {
        struct timespec delay = {.tv_sec = 1, .tv_nsec = 500000000};
        while (nanosleep(&delay, &delay) && errno == EINTR) {}
    }
    execv(argv[0], argv); _exit(127);
}
static int co_report(CaseOwner *o, uint64_t now) {
    char hex[CO_LOG * 2 + 1];
    int exit_code = o->child_reaped && WIFEXITED(o->child_status) ? WEXITSTATUS(o->child_status) : -1;
    int sig = o->child_reaped && WIFSIGNALED(o->child_status) ? WTERMSIG(o->child_status) : 0;
    /* All failure strings are fixed ASCII literals without JSON metacharacters. */
    dprintf(1, "{\"outerStartedAtMs\":%llu,\"childExitCode\":%d,\"childSignal\":%d,"
        "\"childReaped\":%s,\"outerEchild\":%s,\"adopted\":%d,\"observationsLiveBeforeRelease\":%s,"
        "\"releaseAtMs\":%llu,\"elapsedMs\":%llu,\"protocolValid\":%s,\"firstFailure\":",
        (unsigned long long)o->parser.outer, exit_code, sig, o->child_reaped ? "true" : "false",
        o->echild ? "true" : "false", o->adopted, o->live_before_release ? "true" : "false",
        (unsigned long long)o->release_at, (unsigned long long)(now - o->parser.outer),
        !o->parser.invalid && o->parser.finished ? "true" : "false");
    if (o->failure) dprintf(1, "\"%s\"", o->failure); else dprintf(1, "null");
    driver_hex_encode(o->parser.bytes, o->parser.size, hex);
    dprintf(1, ",\"handshakeHex\":\"%s\"", hex);
    for (unsigned i = 0; i < 2; i++) {
        driver_hex_encode(o->output[i], o->output_size[i], hex);
        dprintf(1, ",\"%s\":\"%s\"", i ? "childStderrHex" : "childStdoutHex", hex);
    }
    return driver_write_all(1, "}\n", 2);
}
/* Shared by the runtime loop and no-fork ownership-decision controls. */
static int co_turn_complete(CaseOwner *o, const int eof[3], uint64_t now) {
    if (now >= o->parser.outer + 9000) co_fail(o, "outer drain/reap deadline");
    /* Deadline failure is not retirement: preserve ownership and keep draining.
       Only actual direct-child reaping, ECHILD and all EOF permit a return. */
    return o->child > 0 && o->child_reaped && o->echild && eof[0] && eof[1] && eof[2];
}
static void co_note_echild(CaseOwner *o) {
    if (o->child <= 0 || !o->child_reaped) co_fail(o, "ECHILD without direct-child accounting");
    else o->echild = 1;
}
static void co_reap_turn(CaseOwner *o) {
    for (unsigned waits = 0; waits < 64; waits++) {
        int status;
        pid_t child = waitpid(-1, &status, WNOHANG);
        if (child > 0) {
            if (child == o->child) { o->child_reaped = 1; o->child_status = status; }
            else { o->adopted++; co_fail(o, "adopted escaped family"); }
            continue;
        }
        if (child < 0 && errno == EINTR) continue;
        if (child < 0 && errno == ECHILD) co_note_echild(o);
        else if (child < 0) co_fail(o, "outer wait failed");
        break;
    }
}
static void co_watchdog(int sig) {
    (void)sig;
    static const char failure[] = "case-owner outer 10s watchdog failure\n";
    (void)!write(2, failure, sizeof failure - 1);
    _exit(124); /* Explicit backstop failure, never normal ownership retirement. */
}
static int co_run(const char *bun, const char *scenario, const char *mode) {
    CaseOwner o; memset(&o, 0, sizeof o);
    o.workspace_fd = o.root_fd = -1;
    int delayed = !strcmp(mode, "delayed-negative");
    if (strcmp(mode, "cleanup") && strcmp(mode, "budget") && !delayed) return 2;
    if (strcmp(bun, "/home/sebishogun/.local/share/mise/installs/bun/1.3.14/bin/bun") || scenario[0] != '/') return 2;
    o.parser.token = !strcmp(mode, "budget");
    if (prctl(PR_SET_CHILD_SUBREAPER, 1) || signal(SIGPIPE, SIG_IGN) == SIG_ERR) return 2;
    int pipes[3][2];
    for (unsigned i = 0; i < 3; i++) {
        if (pipe2(pipes[i], O_CLOEXEC)) return 2;
        if (driver_nonblock(pipes[i][0])) return 2;
    }
    if (fcntl(pipes[2][1], F_SETPIPE_SZ, 4096) != 4096) return 2;
    char *args[] = {(char *)bun, "--no-env-file", "--no-install", "--config=/dev/null",
        "test", "--isolate", "--timeout", "8500", (char *)scenario, "-t",
        o.parser.token ? "case-owner child budget" : "case-owner child cleanup", NULL};
    int64_t started = driver_now();
    if (started <= 0) return 2;
    o.parser.outer = (uint64_t)started;
    if (signal(SIGALRM, co_watchdog) == SIG_ERR) return 2;
    alarm(10);
    o.child = fork();
    if (o.child < 0) return 2;
    if (!o.child) co_child(pipes, args, delayed);
    for (unsigned i = 0; i < 3; i++) close(pipes[i][1]);
    int eof[3] = {0};
    for (;;) {
        uint64_t now = (uint64_t)driver_now();
        for (unsigned i = 0; i < 3; i++) {
            if (eof[i]) continue;
            /* Limit each turn to four reads: child output cannot starve reaping. */
            for (unsigned turn = 0; turn < 4; turn++) {
                unsigned char buffer[4096];
                ssize_t size = driver_read(pipes[i][0], buffer, sizeof buffer);
                if (size > 0) {
                    if (i == 2) co_feed(&o, buffer, (size_t)size, (uint64_t)driver_now());
                    else {
                        size_t available = CO_LOG - o.output_size[i], keep = (size_t)size < available ? (size_t)size : available;
                        memcpy(o.output[i] + o.output_size[i], buffer, keep); o.output_size[i] += keep;
                        if ((size_t)size > available) co_fail(&o, "child log overflow");
                    }
                } else if (!size) {
                    eof[i] = 1;
                    if (i == 2) co_handshake_eof(&o);
                    break;
                } else {
                    if (errno != EAGAIN && errno != EWOULDBLOCK) {
                        co_fail(&o, "child pipe read failed"); eof[i] = 1;
                        if (i == 2) co_invalid(&o.parser, "handshake pipe read failed");
                    }
                    break;
                }
            }
        }
        if (o.parser.token && o.parser.published && !o.release_at && !o.parser.invalid
            && now >= o.parser.injected + 5300) {
            co_release(&o, now);
            if (o.release_at >= o.parser.injected + 5500) co_fail(&o, "budget release late");
        }
        co_reap_turn(&o);
        if (co_turn_complete(&o, eof, (uint64_t)driver_now())) break;
        struct pollfd pollers[3];
        for (unsigned i = 0; i < 3; i++) {
            pollers[i].fd = eof[i] ? -1 : pipes[i][0]; pollers[i].events = POLLIN; pollers[i].revents = 0;
        }
        if (poll(pollers, 3, 5) < 0 && errno != EINTR) co_fail(&o, "outer poll failed");
    }
    if (!o.child_reaped || !o.echild) co_fail(&o, "missing actual child reap/ECHILD");
    if (!o.child_reaped || !WIFEXITED(o.child_status) || WEXITSTATUS(o.child_status)) co_fail(&o, "Bun child failed");
    if (!o.parser.finished || o.parser.invalid) co_fail(&o, "incomplete/invalid protocol");
    if (!o.live_before_release) co_fail(&o, "missing live release observation");
    if (delayed) co_fail(&o, "delayed-negative cannot qualify positive");
    for (unsigned i = 0; i < 3; i++) close(pipes[i][0]);
    if (o.workspace_fd >= 0) close(o.workspace_fd);
    if (o.root_fd >= 0) close(o.root_fd);
    int failed = o.failure != NULL;
    if (co_report(&o, (uint64_t)driver_now())) failed = 1;
    alarm(0);
    return failed;
}

/* Fixed real-time loop control, not a family/transport qualification. The guard
   deliberately does NOT use co_turn_complete: an early-return mutant of that
   shared predicate must not also release the independent guard's ownership. */
typedef struct {
    uint64_t magic, outer, returned, worker_start;
    int64_t inner_pid, worker_pid;
    int deadline_failed, child_reaped, echild, worker_exit, worker_signal;
} DeadlineRecord;
#define CO_DEADLINE_MAGIC UINT64_C(0x434f444541444c31)

static uint64_t co_control_start(pid_t pid) {
    char path[64], proc[4096];
    int n = snprintf(path, sizeof path, "/proc/%ld/stat", (long)pid);
    if (n <= 0 || (size_t)n >= sizeof path) return 0;
    int fd = open(path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0) return 0;
    ssize_t size = driver_read(fd, (unsigned char *)proc, sizeof proc - 1);
    close(fd);
    if (size <= 0 || size >= (ssize_t)sizeof proc - 1) return 0;
    proc[size] = 0;
    char *field = strrchr(proc, ')');
    if (!field || field[1] != ' ') return 0;
    field += 2;
    for (unsigned i = 0; i < 19; i++) {
        field = strchr(field, ' ');
        if (!field) return 0;
        field++;
    }
    char *end = strchr(field, ' ');
    if (!end) return 0;
    *end = 0;
    uint64_t value = 0;
    return co_decimal(field, CO_MAX_SAFE, &value) ? 0 : value;
}
static int co_control_absent(pid_t pid) {
    char path[64];
    int n = snprintf(path, sizeof path, "/proc/%ld/stat", (long)pid);
    return pid > 0 && n > 0 && (size_t)n < sizeof path && access(path, F_OK) < 0 && errno == ENOENT;
}
static int co_control_timer(uint64_t deadline, void (*handler)(int)) {
    if (signal(SIGALRM, handler) == SIG_ERR) return -1;
    struct sigevent event = {.sigev_notify = SIGEV_SIGNAL, .sigev_signo = SIGALRM};
    timer_t timer;
    if (timer_create(CLOCK_MONOTONIC, &event, &timer)) return -1;
    struct itimerspec value = {0};
    value.it_value.tv_sec = (time_t)(deadline / 1000);
    value.it_value.tv_nsec = (long)(deadline % 1000) * 1000000;
    return timer_settime(timer, TIMER_ABSTIME, &value, NULL);
}
static void co_control_worker_backup(int sig) { (void)sig; _exit(125); }
static void co_control_worker(uint64_t outer, int report_fd) {
    close(report_fd); /* Worker cannot withhold the inner owner's report EOF. */
    if (co_control_timer(outer + 9500, co_control_worker_backup)) _exit(126);
    struct timespec deadline = {
        .tv_sec = (time_t)((outer + 9100) / 1000),
        .tv_nsec = (long)((outer + 9100) % 1000) * 1000000
    };
    int result;
    do { result = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &deadline, NULL); } while (result == EINTR);
    _exit(result ? 126 : 0);
}
static void co_control_inner(uint64_t outer, int report_fd) {
    if (co_control_timer(outer + 10000, co_watchdog)) _exit(126);
    CaseOwner owner; memset(&owner, 0, sizeof owner); owner.parser.outer = outer;
    owner.child = fork();
    if (owner.child < 0) _exit(126);
    if (!owner.child) co_control_worker(outer, report_fd);
    uint64_t worker_start = co_control_start(owner.child);
    const int eof[3] = {1, 1, 1}; /* No worker transport is created by this control. */
    for (;;) {
        co_reap_turn(&owner);
        if (co_turn_complete(&owner, eof, (uint64_t)driver_now())) break;
        (void)poll(NULL, 0, 2);
    }
    DeadlineRecord record; memset(&record, 0, sizeof record);
    record.magic = CO_DEADLINE_MAGIC; record.outer = outer;
    record.returned = (uint64_t)driver_now(); record.worker_start = worker_start;
    record.inner_pid = getpid(); record.worker_pid = owner.child;
    record.deadline_failed = owner.failure && !strcmp(owner.failure, "outer drain/reap deadline");
    record.child_reaped = owner.child_reaped; record.echild = owner.echild;
    record.worker_exit = owner.child_reaped && WIFEXITED(owner.child_status) ? WEXITSTATUS(owner.child_status) : -1;
    record.worker_signal = owner.child_reaped && WIFSIGNALED(owner.child_status) ? WTERMSIG(owner.child_status) : 0;
    int valid = record.deadline_failed && record.child_reaped && record.echild && worker_start
        && record.worker_exit == 0 && !record.worker_signal && !owner.adopted
        && record.returned >= outer + 9100 && record.returned < outer + 9500;
    if (driver_write_all(report_fd, &record, sizeof record)) valid = 0;
    close(report_fd);
    _exit(valid ? 0 : 1);
}
static int co_deadline_control(void) {
    if (prctl(PR_SET_CHILD_SUBREAPER, 1) || signal(SIGPIPE, SIG_IGN) == SIG_ERR) return 2;
    int report_pipe[2];
    if (pipe2(report_pipe, O_CLOEXEC) || driver_nonblock(report_pipe[0])) return 2;
    int64_t started = driver_now();
    if (started <= 0) return 2;
    uint64_t outer = (uint64_t)started;
    if (co_control_timer(outer + 10000, co_watchdog)) return 2;
    CaseOwner guard; memset(&guard, 0, sizeof guard);
    guard.child = fork();
    if (guard.child < 0) return 2;
    if (!guard.child) {
        close(report_pipe[0]);
        co_control_inner(outer, report_pipe[1]);
    }
    close(report_pipe[1]);
    uint64_t inner_start = co_control_start(guard.child);
    unsigned char raw[sizeof(DeadlineRecord) + 1];
    size_t size = 0;
    int eof = 0, overflow = 0, read_failed = 0;
    for (;;) {
        if (!eof) {
            unsigned char buffer[256];
            ssize_t amount = driver_read(report_pipe[0], buffer, sizeof buffer);
            if (amount > 0) {
                size_t keep = (size_t)amount < sizeof raw - size ? (size_t)amount : sizeof raw - size;
                memcpy(raw + size, buffer, keep); size += keep;
                if (keep != (size_t)amount) overflow = 1;
            } else if (!amount) eof = 1;
            else if (errno != EAGAIN && errno != EWOULDBLOCK) { read_failed = 1; eof = 1; }
        }
        co_reap_turn(&guard);
        /* Independent guard never uses the mutated inner completion predicate. */
        if (guard.child > 0 && guard.child_reaped && guard.echild && eof) break;
        struct pollfd fd = {.fd = eof ? -1 : report_pipe[0], .events = POLLIN};
        (void)poll(&fd, 1, 2);
    }
    close(report_pipe[0]);
    DeadlineRecord record; memset(&record, 0, sizeof record);
    if (size == sizeof record) memcpy(&record, raw, sizeof record);
    int report_valid = !overflow && !read_failed && size == sizeof record
        && record.magic == CO_DEADLINE_MAGIC && record.outer == outer
        && record.inner_pid == guard.child && record.worker_pid > 0 && record.worker_pid <= INT32_MAX
        && record.worker_start > 0 && record.worker_start <= CO_MAX_SAFE
        && record.returned >= outer && record.returned <= (uint64_t)driver_now()
        && (record.deadline_failed == 0 || record.deadline_failed == 1)
        && (record.child_reaped == 0 || record.child_reaped == 1)
        && (record.echild == 0 || record.echild == 1);
    int inner_absent = inner_start && co_control_absent(guard.child);
    int worker_absent = report_valid && co_control_absent((pid_t)record.worker_pid);
    int exit_code = guard.child_reaped && WIFEXITED(guard.child_status) ? WEXITSTATUS(guard.child_status) : -1;
    int sig = guard.child_reaped && WIFSIGNALED(guard.child_status) ? WTERMSIG(guard.child_status) : 0;
    uint64_t elapsed = (uint64_t)driver_now() - outer;
    int valid = report_valid && inner_absent && worker_absent && guard.child_reaped && guard.echild
        && !guard.adopted && !guard.failure && exit_code == 0 && !sig
        && record.deadline_failed && record.child_reaped && record.echild
        && record.worker_exit == 0 && !record.worker_signal && record.returned >= outer + 9100
        && elapsed < 9500;
    dprintf(1, "{\"outerStartedAtMs\":%llu,\"innerPid\":%ld,\"innerStart\":%llu,"
        "\"workerPid\":%lld,\"workerStart\":%llu,\"innerReturnAtMs\":%llu,"
        "\"innerDeadlineFailed\":%s,\"innerChildReaped\":%s,\"innerEchild\":%s,"
        "\"innerWorkerExitCode\":%d,\"innerWorkerSignal\":%d,\"guardChildReaped\":%s,"
        "\"guardExitCode\":%d,\"guardSignal\":%d,\"guardEchild\":%s,\"adopted\":%d,"
        "\"innerIdentityAbsent\":%s,\"workerIdentityAbsent\":%s,\"elapsedMs\":%llu,\"reportValid\":%s}\n",
        (unsigned long long)outer, (long)guard.child, (unsigned long long)inner_start,
        (long long)record.worker_pid, (unsigned long long)record.worker_start, (unsigned long long)record.returned,
        record.deadline_failed ? "true" : "false", record.child_reaped ? "true" : "false", record.echild ? "true" : "false",
        record.worker_exit, record.worker_signal, guard.child_reaped ? "true" : "false", exit_code, sig,
        guard.echild ? "true" : "false", guard.adopted, inner_absent ? "true" : "false",
        worker_absent ? "true" : "false", (unsigned long long)elapsed, report_valid ? "true" : "false");
    return valid ? 0 : 1;
}

/* Pure parser qualification: never forks, opens a workspace or launches Bun. */
static int co_test_parse(const char *text, unsigned token, unsigned fragment, uint64_t observed) {
    CaseParser p; memset(&p, 0, sizeof p); p.token = token; p.outer = 1000;
    size_t length = strlen(text), offset = 0;
    while (offset < length && !p.invalid) {
        size_t amount = length - offset;
        if (amount > fragment) amount = fragment;
        if (amount > sizeof p.bytes - p.size) { co_invalid(&p, "overflow"); break; }
        memcpy(p.bytes + p.size, text + offset, amount); p.size += amount; offset += amount;
        while (p.consumed < p.size) {
            unsigned char *start = p.bytes + p.consumed;
            size_t remaining = p.size - p.consumed;
            unsigned char *end = memchr(start, '\n', remaining);
            if (!end) { if (remaining >= 1024) co_invalid(&p, "frame overflow"); break; }
            size_t size = (size_t)(end - start);
            /* PREPARED must be observed promptly; later records use test time. */
            uint64_t receipt = p.records ? observed : 1100;
            if (co_frame(&p, start, size, receipt) < 0) break;
            p.consumed += size + 1;
        }
    }
    return !p.invalid && p.finished && p.consumed == p.size && offset == length;
}
static int co_self_test(void) {
    static const char cleanup[] =
        "PREPARED 0 10 100 1050 2f746d702f78\n"
        "ARMED 0 11 101 12 102 1000\n"
        "INJECTED 0 1200\nFAILED 0 1201 0 1 1\n"
        "RETIRED 0 1300 3 0 0 1 7 0 0 1 1\n";
    static const char budget[] =
        "PREPARED 1 10 100 1050 2f746d702f78\n"
        "ARMED 1 11 101 12 102 1000\n"
        "INJECTED 1 1200\nFAILED 1 6200 0 1 0\n"
        "RETAINED 1 6201 1 0 0 0 0 0\n"
        "RETIRED 1 6600 3 0 0 1 7 0 0 1 1\n";
    unsigned passed = 0, failed = 0;
#define CO_CHECK(expression) do { if (expression) passed++; else { failed++; dprintf(2, "self-test line %d\n", __LINE__); } } while (0)
    for (unsigned fragment = 1; fragment <= 16; fragment++) {
        CO_CHECK(co_test_parse(cleanup, 0, fragment, 7000));
        CO_CHECK(co_test_parse(budget, 1, fragment, 7000));
    }
    static const struct { const char *from, *to; } mutations[] = {
        {"PREPARED", "UNKNOWN"}, {"PREPARED 0", "PREPARED 1"},
        {" 10 ", " 0 "}, {" 10 ", " 2147483648 "}, {" 100 ", " 9007199254740992 "},
        {" 1050 ", " 1101 "}, {" 1050 ", " 850 "}, {" 1050 ", " 0999 "},
        {"2f746d702f78", "2F746d702f78"}, {"2f746d702f78", "2f00"},
        {"2f746d702f78", "746d70"}, {"2f746d702f78", "2f7"},
        {"ARMED 0", "ARMED  0"}, {"12 102 1000", "12 102 1001"},
        {"12 102 1000", "12 102 0"}, {"11 101 12", "10 101 12"},
        {"INJECTED 0 1200", "INJECTED 0 0"}, {"INJECTED 0 1200", "INJECTED 0 9007199254740992"},
        {"FAILED 0 1201", "FAILED 0 1199"}, {"0 1 1\nRETIRED", "0 2 1\nRETIRED"},
        {"1300 3", "1300 6"}, {"3 0 0 1 7", "3 256 0 1 7"},
        {"3 0 0 1 7", "3 0 65 1 7"}, {"3 0 0 1 7", "3 0 0 2 7"},
        {"1 7 0 0 1 1", "1 8 0 0 1 1"}, {"1 7 0 0 1 1", "1 7 0 0 2 1"},
        {"1 7 0 0 1 1", "1 7 0 0 1 2"}, {"INJECTED", "FAILED"},
        {"PREPARED ", " PREPARED "}, {"\nARMED", "\r\nARMED"},
        {"\nARMED", "\n\nARMED"}, {"1050 ", "+1050 "}, {"1050 ", "-1050 "},
        {"1050 ", "1e3 "}, {"1050 ", "1050  "},
        {"INJECTED 0 1200", "INJECTED 0 1200 1"},
        {"INJECTED 0 1200", "INJECTED 0"},
        {"ARMED 0", "PREPARED 0"},
        {"FAILED 0 1201", "FAILED 0 7001"},
        {"FAILED 0 1201", "FAILED 00 1201"},
    };
    for (unsigned i = 0; i < sizeof mutations / sizeof mutations[0]; i++) {
        char changed[2048];
        const char *at = strstr(cleanup, mutations[i].from);
        if (!at) { CO_CHECK(0); continue; }
        size_t prefix = (size_t)(at - cleanup);
        memcpy(changed, cleanup, prefix);
        snprintf(changed + prefix, sizeof changed - prefix, "%s%s", mutations[i].to, at + strlen(mutations[i].from));
        CO_CHECK(!co_test_parse(changed, 0, 1, 7000));
    }
    char extra[2048]; snprintf(extra, sizeof extra, "%s%s", cleanup, "INJECTED 0 1400\n");
    CO_CHECK(!co_test_parse(extra, 0, 3, 7000));
    memcpy(extra, cleanup, sizeof cleanup); extra[strlen(extra) - 1] = 0;
    CO_CHECK(!co_test_parse(extra, 0, 2, 7000));
    CO_CHECK(!co_test_parse(cleanup, 1, 10, 7000));
    CO_CHECK(!co_test_parse(budget, 0, 10, 7000));
    CO_CHECK(!co_test_parse(cleanup, 0, 10, 1250));
    /* Sticky masks cannot disappear between RETAINED and RETIRED. */
    const char *at = strstr(budget, "1 0 0 0 0 0\n");
    CO_CHECK(at != NULL);
    if (at) {
        size_t prefix = (size_t)(at - budget);
        memcpy(extra, budget, prefix);
        snprintf(extra + prefix, sizeof extra - prefix, "1 0 0 0 1 0\n%s", at + strlen("1 0 0 0 0 0\n"));
        CO_CHECK(!co_test_parse(extra, 1, 1, 7000));
    }
    uint64_t value;
    CO_CHECK(co_decimal("9007199254740991", CO_MAX_SAFE, &value) == 0 && value == CO_MAX_SAFE);
    CO_CHECK(co_decimal("18446744073709551616", CO_MAX_SAFE, &value) < 0);
    CaseParser clock; memset(&clock, 0, sizeof clock); clock.outer = 1000;
    const char *prepared = "PREPARED 0 10 100 1050 2f746d702f78";
    CO_CHECK(co_frame(&clock, (const unsigned char *)prepared, strlen(prepared), 1300) < 0);
    memset(&clock, 0, sizeof clock); clock.outer = 1000;
    CO_CHECK(co_frame(&clock, (const unsigned char *)prepared, strlen(prepared), 1299) == CO_PREPARED);
    char pathhex[773], path[385];
    memset(pathhex, '1', sizeof pathhex); pathhex[0] = '2'; pathhex[1] = 'f'; pathhex[768] = 0;
    CO_CHECK(co_hex_path(pathhex, path) == 0 && strlen(path) == 384);
    pathhex[768] = '1'; pathhex[769] = '1'; pathhex[770] = 0;
    CO_CHECK(co_hex_path(pathhex, path) < 0);
    char longframe[1100]; memset(longframe, '1', sizeof longframe);
    memset(&clock, 0, sizeof clock); clock.outer = 1000;
    CO_CHECK(co_frame(&clock, (unsigned char *)longframe, 1024, 1100) < 0);
    /* Runtime accumulation keeps its fixed bound even after an oversized input. */
    CaseOwner overflow; memset(&overflow, 0, sizeof overflow);
    unsigned char huge[4097]; memset(huge, 'x', sizeof huge);
    co_feed(&overflow, huge, sizeof huge, 1100);
    CO_CHECK(overflow.parser.invalid && overflow.parser.size == CO_HANDSHAKE);
    CaseOwner truncated; memset(&truncated, 0, sizeof truncated);
    truncated.parser.outer = 1000;
    co_feed(&truncated, (const unsigned char *)"PRE", 3, 1100);
    co_handshake_eof(&truncated);
    CO_CHECK(truncated.parser.invalid && truncated.failure != NULL);
    /* Semantic observer controls, not just accepted parser field ranges. */
    CaseOwner semantic; memset(&semantic, 0, sizeof semantic);
    semantic.parser.token = 1;
    semantic.parser.value[3] = 1;
    semantic.parser.value[4] = 1;
    co_observe(&semantic, CO_FAILED, 6200);
    CO_CHECK(semantic.failure != NULL); /* budget flag describes injection state */
    semantic.failure = NULL; semantic.parser.value[4] = 0;
    co_observe(&semantic, CO_FAILED, 6200);
    CO_CHECK(semantic.failure == NULL);
    semantic.parser.token = 0; semantic.parser.value[4] = 1;
    co_observe(&semantic, CO_FAILED, 1300);
    CO_CHECK(semantic.failure == NULL);
    semantic.parser.value[4] = 0;
    co_observe(&semantic, CO_FAILED, 1300);
    CO_CHECK(semantic.failure != NULL);
    /* Pure decision controls: no child exists and no runtime ownership claim. */
    CaseOwner decision; memset(&decision, 0, sizeof decision); decision.parser.outer = 1000;
    decision.child = 42; /* synthetic identity; these controls never fork */
    const int all_eof[3] = {1, 1, 1};
    CO_CHECK(!co_turn_complete(&decision, all_eof, 9999) && decision.failure == NULL);
    CO_CHECK(!co_turn_complete(&decision, all_eof, 10000) && decision.failure != NULL);
    decision.failure = NULL;
    co_note_echild(&decision);
    CO_CHECK(!decision.echild && decision.failure != NULL);
    decision.failure = NULL; decision.child_reaped = 1; decision.echild = 0;
    co_note_echild(&decision);
    CO_CHECK(decision.echild && decision.failure == NULL);
    CO_CHECK(co_turn_complete(&decision, all_eof, 10001) && decision.failure != NULL);
    decision.failure = NULL; decision.child_reaped = 0;
    CO_CHECK(!co_turn_complete(&decision, all_eof, 10001) && decision.failure != NULL);
    decision.failure = NULL; decision.child_reaped = 1; decision.echild = 0;
    CO_CHECK(!co_turn_complete(&decision, all_eof, 10001) && decision.failure != NULL);
    decision.failure = NULL; decision.echild = 1;
    const int missing_eof[3] = {1, 1, 0};
    CO_CHECK(!co_turn_complete(&decision, missing_eof, 10001) && decision.failure != NULL);
    decision.failure = NULL; decision.child = 0; decision.echild = 0;
    co_note_echild(&decision);
    CO_CHECK(!decision.echild && decision.failure != NULL);
    dprintf(1, "{\"passed\":%u,\"failed\":%u}\n", passed, failed);
    return failed ? 1 : 0;
#undef CO_CHECK
}
int main(int argc, char **argv) {
    if (argc == 2 && !strcmp(argv[1], "case-owner-self-test")) return co_self_test();
    if (argc == 2 && !strcmp(argv[1], "case-owner-deadline-control")) return co_deadline_control();
    if (argc == 5 && !strcmp(argv[1], "case-owner")) return co_run(argv[2], argv[3], argv[4]);
    return 2;
}
