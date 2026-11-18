/* MIT. Finite ancestry fixtures and independent outer subreaper.
   No failure path kills a live helper or removes its workspace. */
#include <sys/prctl.h>
#include <sys/stat.h>
#define main basic_fixture_main
#include "../../../native/xfoil-supervisor/fixture.c"
#undef main

static int64_t family_outer_entry, family_outer_deadline;
static int family_deadline_read(void) {
    char bytes[128];
    int fd = open("outer-family-deadline", O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -1;
    struct stat status;
    if (fstat(fd, &status) || !S_ISREG(status.st_mode)) { close(fd); return -1; }
    ssize_t size = read(fd, bytes, sizeof(bytes) - 1);
    unsigned char extra;
    ssize_t tail = size > 0 ? read(fd, &extra, 1) : -1;
    close(fd);
    if (size <= 0 || size >= (ssize_t)sizeof(bytes) - 1 || tail != 0) return -1;
    bytes[size] = '\0';
    uint64_t values[2] = {0, 0};
    size_t offset = 0;
    for (unsigned int field = 0; field < 2; field++) {
        if (bytes[offset] < '1' || bytes[offset] > '9') return -1;
        unsigned int digits = 0;
        while (bytes[offset] >= '0' && bytes[offset] <= '9') {
            unsigned int digit = (unsigned int)(bytes[offset++] - '0');
            if (++digits > 16 || values[field] > (9007199254740991ull - digit) / 10) return -1;
            values[field] = values[field] * 10 + digit;
        }
        if (bytes[offset++] != (field ? '\n' : ' ')) return -1;
    }
    if (offset != (size_t)size || values[0] > 9007199254740991ull - 8000
        || values[1] != values[0] + 8000) return -1;
    int64_t now = driver_now();
    if (now < (int64_t)values[0] || now >= (int64_t)values[1]) return -1;
    family_outer_entry = (int64_t)values[0]; family_outer_deadline = (int64_t)values[1];
    return 0;
}
static int family_deadline_arm(timer_t *timer) {
    struct sigevent event = {.sigev_notify = SIGEV_SIGNAL, .sigev_signo = SIGALRM};
    struct itimerspec expiry = {0};
    expiry.it_value.tv_sec = family_outer_deadline / 1000;
    expiry.it_value.tv_nsec = (family_outer_deadline % 1000) * 1000000;
    if (timer_create(CLOCK_MONOTONIC, &event, timer)) return -1;
    alarm(0);
    if (timer_settime(*timer, TIMER_ABSTIME, &expiry, NULL)) {
        timer_delete(*timer); return -1;
    }
    return 0;
}
static int family_fork_deadline(void) {
    if (!family_outer_deadline) return 0;
    timer_t timer;
    /* POSIX timers are not inherited across fork. Each process owns this timer
       until exit; every child explicitly arms the same absolute outer expiry. */
    return family_deadline_arm(&timer);
}
static volatile sig_atomic_t family_timer_fired;
static void family_timer_signal(int signal_number) { (void)signal_number; family_timer_fired = 1; }
static int family_timer_control(void) {
    if (family_deadline_read()) return 134;
    sigset_t blocked, previous;
    sigemptyset(&blocked); sigaddset(&blocked, SIGALRM);
    if (sigprocmask(SIG_BLOCK, &blocked, &previous)
        || signal(SIGALRM, family_timer_signal) == SIG_ERR) return 135;
    timer_t timer;
    if (family_deadline_arm(&timer)) return 135;
    while (!family_timer_fired) sigsuspend(&previous);
    int64_t expired = driver_now();
    timer_delete(timer);
    if (sigprocmask(SIG_SETMASK, &previous, NULL)) return 135;
    printf("{\"outerStartedAtMs\":%lld,\"deadlineAtMs\":%lld,\"expiredAtMs\":%lld}\n",
        (long long)family_outer_entry, (long long)family_outer_deadline, (long long)expired);
    return 0;
}

static int family_identity(const char *path) {
    char proc[4096];
    int fd = open("/proc/self/stat", O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    ssize_t size = read(fd, proc, sizeof(proc) - 1);
    close(fd);
    if (size <= 0 || size >= (ssize_t)sizeof(proc) - 1) return -1;
    proc[size] = '\0';
    char *token = strrchr(proc, ')');
    if (!token || token[1] != ' ') return -1;
    token += 2;
    for (int field = 0; field < 19; field++) {
        token = strchr(token, ' ');
        if (!token) return -1;
        token++;
    }
    char *end = strchr(token, ' ');
    if (!end) return -1;
    *end = '\0';
    fd = open(path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (fd < 0) return -1;
    char line[192];
    int length = snprintf(line, sizeof(line), "{\"pid\":%ld,\"group\":%ld,\"start\":\"%s\"}\n",
        (long)getpid(), (long)getpgrp(), token);
    int result = length <= 0 || (size_t)length >= sizeof(line)
        ? -1 : driver_write_all(fd, line, (size_t)length);
    close(fd); return result;
}
static int family_root(int nested) {
    int ready[2];
    if (pipe2(ready, O_CLOEXEC)) return 110;
    pid_t intermediate = fork();
    if (intermediate < 0) return 111;
    if (!intermediate) {
        close(ready[0]);
        signal(SIGALRM, SIG_DFL); alarm(8); /* fork does not inherit alarms */
        if (family_fork_deadline()) _exit(112);
        if (setsid() < 0 || (nested && prctl(PR_SET_CHILD_SUBREAPER, 1))
            || family_identity("intermediate.identity")) _exit(112);
        if (nested && signal(SIGTERM, SIG_IGN) == SIG_ERR) _exit(113);
        pid_t worker = fork();
        if (worker < 0) _exit(114);
        if (!worker) {
            signal(SIGALRM, fixture_worker_expired); alarm(8);
            if (family_fork_deadline()) _exit(115);
            if (setsid() < 0 || signal(SIGTERM, fixture_worker_term) == SIG_ERR
                || family_identity("worker.identity")) _exit(115);
            if (driver_write_all(ready[1], "r", 1)) _exit(116);
            close(ready[1]);
            for (;;) pause();
        }
        close(ready[1]);
        if (!nested) _exit(8);
        for (;;) pause(); /* Keeps its own worker until the job-wide KILL. */
    }
    close(ready[1]);
    unsigned char byte;
    ssize_t count;
    do { count = read(ready[0], &byte, 1); } while (count < 0 && errno == EINTR);
    close(ready[0]);
    return count == 1 && byte == 'r' ? 7 : 117;
}
static int family_running_root(int workers, int hold_root) {
    if (family_identity("running-root.identity")) return 118;
    pid_t factory = fork();
    if (factory < 0) return 119;
    if (!factory) {
        signal(SIGALRM, SIG_DFL); alarm(8);
        if (family_identity("intermediate.identity")) _exit(120);
        for (int i = 0; i < workers; i++) {
            char path[64];
            snprintf(path, sizeof(path), "running-worker-%d.identity", i);
            pid_t worker = fork();
            if (worker < 0) _exit(121);
            if (!worker) {
                signal(SIGALRM, SIG_DFL); alarm(8);
                if (!hold_root && signal(SIGTERM, SIG_IGN) == SIG_ERR) _exit(122);
                if (family_identity(path)) _exit(122);
                if (hold_root) _exit(0);
                for (;;) pause();
            }
        }
        _exit(0); /* Its children are adopted while the root remains alive. */
    }
    struct timespec delay = {.tv_sec = 0, .tv_nsec = 1000000};
    for (;;) {
        siginfo_t info = {0};
        if (waitid(P_PID, (id_t)factory, &info, WEXITED | WNOHANG | WNOWAIT) < 0) return 123;
        int ready = info.si_pid == factory && info.si_code == CLD_EXITED && info.si_status == 0;
        for (int i = 0; ready && i < workers; i++) {
            char path[64];
            snprintf(path, sizeof(path), "running-worker-%d.identity", i);
            if (access(path, F_OK)) ready = 0;
        }
        if (ready) break;
        nanosleep(&delay, NULL);
    }
    if (!hold_root) return 7;
    int fd = open("running-ready", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (fd < 0) return 124;
    close(fd);
    while (access("release-running-root", F_OK)) {
        if (errno != ENOENT) return 125;
        nanosleep(&delay, NULL);
    }
    return 7;
}
static int family_absent_identity(const char *path) {
    char record[192], proc_path[64];
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 0;
    ssize_t size = read(fd, record, sizeof(record) - 1); close(fd);
    if (size <= 0) return 0;
    record[size] = '\0';
    long pid;
    if (sscanf(record, "{\"pid\":%ld,", &pid) != 1 || pid <= 0 || pid > INT32_MAX) return 0;
    int length = snprintf(proc_path, sizeof(proc_path), "/proc/%ld", pid);
    return length > 0 && (size_t)length < sizeof(proc_path) && access(proc_path, F_OK) < 0 && errno == ENOENT;
}
static int family_cumulative_root(void) {
    if (signal(SIGTERM, SIG_IGN) == SIG_ERR || family_identity("cumulative-root.identity")) return 126;
    struct timespec delay = {.tv_sec = 0, .tv_nsec = 1000000};
    /* Fixed 32-wide waves plus one final child: at most 32 workers are live
       together, and exactly 1025 completed children are adopted by the helper.
       This root reaps its own 33 factories; their counts must not masquerade as
       the helper's cumulative worker threshold. */
    for (int wave = 0; wave < 33; wave++) {
        int count = wave == 32 ? 1 : 32;
        pid_t factory = fork();
        if (factory < 0) return 127;
        if (!factory) {
            signal(SIGALRM, SIG_DFL); alarm(8);
            char path[80];
            snprintf(path, sizeof(path), "cumulative-factory-%d.identity", wave);
            if (family_identity(path)) _exit(128);
            for (int i = 0; i < count; i++) {
                snprintf(path, sizeof(path), "cumulative-worker-%d.identity", wave * 32 + i);
                pid_t worker = fork();
                if (worker < 0) _exit(129);
                if (!worker) {
                    signal(SIGALRM, SIG_DFL); alarm(8);
                    _exit(family_identity(path) ? 130 : 0);
                }
            }
            _exit(0);
        }
        int status = 0;
        pid_t waited;
        do { waited = waitpid(factory, &status, 0); } while (waited < 0 && errno == EINTR);
        if (waited != factory || !WIFEXITED(status) || WEXITSTATUS(status)) return 131;
        for (;;) {
            int retired = 1;
            for (int i = 0; retired && i < count; i++) {
                char path[80];
                snprintf(path, sizeof(path), "cumulative-worker-%d.identity", wave * 32 + i);
                if (!family_absent_identity(path)) retired = 0;
            }
            if (retired) break;
            nanosleep(&delay, NULL);
        }
    }
    return 7;
}
static int family_live_identity(const char *path) {
    char record[192], proc[4096], proc_path[64];
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 0;
    ssize_t size = read(fd, record, sizeof(record) - 1); close(fd);
    if (size <= 0) return 0;
    record[size] = '\0';
    long pid, group;
    unsigned long long start;
    if (sscanf(record, "{\"pid\":%ld,\"group\":%ld,\"start\":\"%llu\"}", &pid, &group, &start) != 3
        || pid <= 0 || pid > INT32_MAX) return 0;
    int length = snprintf(proc_path, sizeof(proc_path), "/proc/%ld/stat", pid);
    if (length < 0 || (size_t)length >= sizeof(proc_path)) return 0;
    fd = open(proc_path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 0;
    size = read(fd, proc, sizeof(proc) - 1); close(fd);
    if (size <= 0) return 0;
    proc[size] = '\0';
    char *token = strrchr(proc, ')');
    if (!token || token[1] != ' ' || token[2] == 'Z' || token[2] == 'X') return 0;
    token += 2;
    for (int field = 0; field < 19; field++) {
        token = strchr(token, ' ');
        if (!token) return 0;
        token++;
    }
    char *end;
    errno = 0;
    unsigned long long actual = strtoull(token, &end, 10);
    return !errno && end != token && *end == ' ' && start == actual;
}
static int family_driver(const char *self, const char *helper, const char *mode) {
    int broken_receipts = !strcmp(mode, "quarantine-broken-receipts");
    int blocked_receipts = !strcmp(mode, "quarantine-blocked-receipts");
    int receipt_fault = broken_receipts || blocked_receipts;
    int quarantine = !strcmp(mode, "quarantine") || receipt_fault;
    int running_reap = !strcmp(mode, "running-reap");
    int resource_case = !strcmp(mode, "registry-overflow") || !strcmp(mode, "cumulative-reaps");
    if (self[0] != '/' || helper[0] != '/' || (!quarantine && !running_reap && !resource_case
        && strcmp(mode, "double-fork") && strcmp(mode, "nested-subreaper")))
        return driver_report_failure("invalid fixed family driver arguments");
    if (prctl(PR_SET_CHILD_SUBREAPER, 1) || signal(SIGPIPE, SIG_IGN) == SIG_ERR)
        return driver_report_failure("outer subreaper setup failed");
    alarm(10);
    Driver driver;
    memset(&driver, 0, sizeof(driver)); driver.prefill_writer = -1;
    for (int i = 0; i < 5; i++) driver.pipe[i].read_end = driver.pipe[i].write_end = -1;
    const char *failure = NULL;
    for (int i = 0; i < 5; i++) {
        int ends[2];
        if (pipe2(ends, O_CLOEXEC)) { failure = "family pipes failed"; goto before_fork; }
        driver.pipe[i].read_end = ends[0]; driver.pipe[i].write_end = ends[1];
    }
    if (driver_nonblock(driver.pipe[1].read_end) || driver_nonblock(driver.pipe[2].read_end)
        || driver_nonblock(driver.pipe[4].read_end)) { failure = "family nonblocking setup failed"; goto before_fork; }
    if (blocked_receipts) {
        (void)fcntl(driver.pipe[4].read_end, F_SETPIPE_SZ, DRIVER_PIPE_BYTES);
        driver.capacity = fcntl(driver.pipe[4].read_end, F_GETPIPE_SZ);
        driver.prefill_writer = fcntl(driver.pipe[4].write_end, F_DUPFD_CLOEXEC, 5);
        if (driver.capacity <= 0 || driver.prefill_writer < 0) { failure = "post-fork prefill setup failed"; goto before_fork; }
    }
    char *arguments[] = { (char *)helper, "--abi", "1", "--timeout-ms", DRIVER_HELPER_TIMEOUT,
        "--inactivity-ms", "0", "--", (char *)self, quarantine ? "nested-subreaper" : (char *)mode, NULL };
    driver.helper = fork();
    if (driver.helper < 0) { failure = "family helper fork failed"; goto before_fork; }
    if (!driver.helper) driver_child(driver.pipe, arguments);
    for (int i = 0; i < 5; i++) {
        int *end = i == 0 || i == 3 ? &driver.pipe[i].read_end : &driver.pipe[i].write_end;
        close(*end); *end = -1;
    }
    int64_t began = driver_now();
    driver.deadline = began + 9000;
    unsigned int adopted = 0;
    int quiet = 0, released = 0, live[2] = {0, 0}, retained = 0, reader_closed = 0, fault_started = 0;
    int running_retired = 0, running_released = 0;
    int64_t quarantine_at = 0, receipt_fault_at = 0, released_at = 0;
    if (driver_write_all(driver.pipe[0].write_end, "fixture\n", 8)) failure = "family input failed";
    close(driver.pipe[0].write_end); driver.pipe[0].write_end = -1;
    while (!quiet || (!reader_closed && !driver.receipt_eof) || !driver.output_eof[0] || !driver.output_eof[1]) {
        if (driver_now() >= driver.deadline) {
            /* This is unresolved external backstop destruction, never successful
               teardown or permission for the parent test to remove evidence. */
            driver_report_failure("family owner deadline; external fixture backstop required");
            for (;;) pause();
        }
        if (!reader_closed && !driver.receipt_eof && !fault_started && driver_drain_receipts(&driver, 0))
            failure = "family receipt read failed";
        if (running_reap && !running_released && !access("running-ready", F_OK)) {
            running_retired = family_live_identity("running-root.identity");
            for (int i = 0; running_retired && i < 32; i++) {
                char path[64];
                snprintf(path, sizeof(path), "running-worker-%d.identity", i);
                if (!family_absent_identity(path)) running_retired = 0;
            }
            if (running_retired || driver_now() - began >= 4500) {
                int release = open("release-running-root", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
                if (release < 0) failure = "running root release failed";
                if (release >= 0) close(release);
                running_released = 1;
            }
        }
        if (receipt_fault && !fault_started && driver.start_sent
            && driver_contains(driver.receipts, driver.receipt_size, "\"event\":\"started\"")
            && family_live_identity("intermediate.identity") && family_live_identity("worker.identity")) {
            if (blocked_receipts) {
                if (driver_prefill(&driver, driver.prefill_writer, driver.capacity, 0)) failure = "post-fork prefill failed";
                driver_close_prefill_writer(&driver);
            } else {
                close(driver.pipe[4].read_end); driver.pipe[4].read_end = -1; reader_closed = 1;
            }
            close(driver.pipe[3].write_end); driver.pipe[3].write_end = -1;
            receipt_fault_at = driver_now(); fault_started = 1;
        }
        if (quarantine && !quarantine_at
            && driver_contains(driver.receipts, driver.receipt_size, "\"event\":\"cleanup-failed\""))
            quarantine_at = driver_now();
        if (quarantine && !released && ((quarantine_at && driver_now() - quarantine_at >= 1100)
            || (receipt_fault_at && driver_now() - receipt_fault_at >= 4200))) {
            live[0] = family_live_identity("intermediate.identity");
            live[1] = family_live_identity("worker.identity");
            retained = !driver.helper_reaped && live[0] && live[1];
            if (!retained) failure = "quarantine did not retain the live family";
            released_at = driver_now();
            int release = open("release-ownership-fault", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
            if (release < 0 || driver_write_all(release, "release\n", 8)) failure = "quarantine release failed";
            if (release >= 0) close(release);
            released = 1;
        }
        for (int i = 1; i <= 2; i++)
            if (!driver.output_eof[i - 1] && driver_drain_output(&driver, i, 0)) failure = "family output read failed";
        if (failure && driver.pipe[3].write_end >= 0) {
            close(driver.pipe[3].write_end); driver.pipe[3].write_end = -1;
        }
        if (!failure && driver.ready_seen && !driver.start_sent) {
            if (driver_write_all(driver.pipe[3].write_end, "START\n", 6)) failure = "family START failed";
            else driver.start_sent = 1;
        }
        for (int i = 0; i < 64 && !quiet; i++) {
            int status;
            pid_t pid = waitpid(-1, &status, WNOHANG);
            if (pid == driver.helper) {
                driver.helper_status = status; driver.helper_reaped = 1;
                if (quarantine && !released) failure = "helper exited before quarantine release";
            }
            else if (pid > 0) adopted++;
            else if (!pid) break;
            else if (errno == ECHILD && driver.helper_reaped) quiet = 1;
            else if (errno == EINTR) break;
            else { failure = "family outer wait failed"; break; }
        }
        if (blocked_receipts && fault_started && driver.helper_reaped && !driver.receipt_eof
            && driver_drain_prefilled_receipts(&driver)) failure = "post-fork filler drain failed";
        struct pollfd wait[] = {
            {driver.receipt_eof || fault_started ? -1 : driver.pipe[4].read_end, POLLIN, 0},
            {driver.output_eof[0] ? -1 : driver.pipe[1].read_end, POLLIN, 0},
            {driver.output_eof[1] ? -1 : driver.pipe[2].read_end, POLLIN, 0},
        };
        if (poll(wait, 3, DRIVER_TURN_MS) < 0 && errno != EINTR) failure = "family poll failed";
    }
    if (!driver.helper_reaped || adopted) failure = "helper lost family ownership to outer subreaper";
    if (quarantine && ((!quarantine_at && !receipt_fault_at) || !released || !retained))
        failure = "quarantine barrier not established";
    if (failure) { driver_close_pipes(&driver); return driver_report_failure(failure); }
    char hex[DRIVER_RECEIPT_BYTES * 2 + 1];
    driver_hex_encode(driver.receipts, driver.receipt_size, hex);
    char report[DRIVER_REPORT_BYTES];
    int length = snprintf(report, sizeof(report),
        "{\"helperPid\":%ld,\"helperExitCode\":%d,\"helperReaped\":true,\"driverEchild\":true,"
        "\"driverAdopted\":%u,\"outputEof\":[true,true],\"receiptEof\":%s,\"elapsedMs\":%lld,"
        "\"quarantineObserved\":%s,\"liveAtRelease\":[%s,%s],\"retainedDuringFault\":%s,"
        "\"quarantineObservedAtMs\":%lld,\"releasedAtMs\":%lld,\"receiptReaderClosed\":%s,"
        "\"postForkReceiptFault\":%s,\"controlClosed\":%s,\"prefillBytes\":%zu,\"capacity\":%d,"
        "\"runningOrphansRetired\":%s,\"receiptHex\":\"%s\"}\n",
        (long)driver.helper, WIFEXITED(driver.helper_status) ? WEXITSTATUS(driver.helper_status) : -1,
        adopted, driver.receipt_eof ? "true" : "false", (long long)(driver_now() - began),
        quarantine_at ? "true" : "false", live[0] ? "true" : "false", live[1] ? "true" : "false",
        retained ? "true" : "false", (long long)quarantine_at, (long long)released_at,
        reader_closed ? "true" : "false", fault_started ? "true" : "false",
        driver.pipe[3].write_end < 0 ? "true" : "false", driver.prefill_bytes, driver.capacity,
        running_retired ? "true" : "false", hex);
    int result = length < 0 || (size_t)length >= sizeof(report) ? -1
        : driver_write_all(1, report, (size_t)length);
    driver_close_pipes(&driver);
    return result ? driver_report_failure("family report failed") : 0;
before_fork:
    driver_close_prefill_writer(&driver);
    driver_close_pipes(&driver);
    return driver_report_failure(failure);
}
int main(int argc, char **argv) {
    signal(SIGALRM, SIG_DFL); alarm(8);
    if (argc == 2 && !strcmp(argv[1], "anchored-timer-self-test")) return family_timer_control();
    if (argc == 2 && !strcmp(argv[1], "nested-subreaper-anchored")) {
        if (family_deadline_read() || family_fork_deadline()) return 134;
        return family_root(1);
    }
    if (argc == 4 && !strcmp(argv[1], "ownership-driver")) return family_driver(argv[0], argv[2], argv[3]);
    if (argc == 2 && (!strcmp(argv[1], "double-fork") || !strcmp(argv[1], "nested-subreaper")))
        return family_root(!strcmp(argv[1], "nested-subreaper"));
    if (argc == 2 && !strcmp(argv[1], "running-reap")) return family_running_root(32, 1);
    if (argc == 2 && !strcmp(argv[1], "registry-overflow")) return family_running_root(257, 0);
    if (argc == 2 && !strcmp(argv[1], "cumulative-reaps")) return family_cumulative_root();
    return basic_fixture_main(argc, argv);
}
