/* Component-only probes. Synthetic root metadata is not process ownership proof. */
#define main included_supervisor_main
#include "../../../native/xfoil-supervisor/main.c"
#undef main

/* State exceeds 1 MiB. Reuse one static allocation, never a per-control heap. */
static State probe;
static unsigned int passed, failed;

static void check(int ok, const char *name) {
    if (ok) passed++;
    else { failed++; fprintf(stderr, "FAIL %s\n", name); }
}
static void reset_probe(void) {
    memset(&probe, 0, sizeof(probe));
    probe.signal_fd = probe.child_input = probe.exec_fd = probe.gate = -1;
    probe.root_fd = probe.scan_fd = -1;
    probe.transient[0] = probe.transient[1] = -1;
    for (unsigned int i = 0; i < OWNER_SLOTS; i++) probe.owned_fd[i] = -1;
    for (unsigned int i = 0; i < 2; i++) {
        probe.out[i].fd = -1;
        probe.out[i].eof = 1;
    }
    probe.root = 1234; /* Fixed synthetic unreaped root, not an actual child. */
}
static int setup_pipe(int *writer) {
    int fds[2] = {-1, -1};
    if (pipe2(fds, O_NONBLOCK | O_CLOEXEC)) {
        fprintf(stderr, "SETUP pipe2 errno=%d\n", errno);
        return -1;
    }
    probe.exec_fd = fds[0]; *writer = fds[1];
    return 0;
}
static int send_bytes(int *writer, const void *bytes, size_t size) {
    /* One bounded write, no retry/wait/poll. All callers write at most 5 bytes. */
    if (write(*writer, bytes, size) == (ssize_t)size) return 0;
    fprintf(stderr, "SETUP write errno=%d\n", errno);
    close_fd(writer); close_fd(&probe.exec_fd);
    return -1;
}
static void synthetic_retire(const char *reason, int status) {
    /* Deliberately supplied metadata, never ECHILD/wait/ownership evidence. */
    stop(&probe, reason);
    probe.root_reaped = 1; probe.root_status = status;
    probe.reaped = 1; probe.quiet = 1; probe.quiet_at = now_ms();
}
static int has_started(void) {
    static const char started[] = "{\"abi\":1,\"event\":\"started\",\"pid\":1234}\n";
    return probe.receipt_size >= sizeof(started) - 1
        && !memcmp(probe.receipts, started, sizeof(started) - 1);
}
static void expect_receipts(const char *expected, const char *name) {
    size_t size = strlen(expected);
    check(probe.receipt_size == size && !memcmp(probe.receipts, expected, size)
        && probe.terminal && !probe.protocol_exit && !probe.receipt_broken, name);
}
static void expect_refusal(int drained, const char *name) {
    char before[sizeof(probe.receipts)];
    size_t size = probe.receipt_size;
    memcpy(before, probe.receipts, size);
    /* Same gating as native main. Never manufacture permission to call terminal. */
    check(probe.quiet && !probe.terminal && (!probe.root || probe.exec_done), "refusal-terminal-gate");
    if (probe.quiet && !probe.terminal && (!probe.root || probe.exec_done)) terminal(&probe, drained);
    check(probe.receipt_size == size && !memcmp(before, probe.receipts, size)
        && probe.terminal && probe.protocol_exit == 1, name);
}
int main(int argc, char **argv) {
    /* Reject before clocks, pipes or any included production entry point. */
    if (argc != 2 || strcmp(argv[1], "exec-collision-state-self-test")) return 70;
    int writer = -1;
    int error = ENOENT;
    unsigned char report[sizeof(error) + 1];
    _Static_assert(sizeof(error) == 4, "errno report controls require four-byte int");
    memcpy(report, &error, sizeof(error)); report[sizeof(error)] = 1;

    reset_probe();
    if (setup_pipe(&writer)) return 71;
    close_fd(&writer); exec_status(&probe);
    synthetic_retire("exit", 7); terminal(&probe, 1);
    expect_receipts("{\"abi\":1,\"event\":\"started\",\"pid\":1234}\n"
        "{\"abi\":1,\"event\":\"settled\",\"reason\":\"exit\",\"exitCode\":7,\"signal\":null,"
        "\"reaped\":1,\"stdoutBytes\":0,\"stderrBytes\":0,\"quiescent\":true,\"drained\":true}\n", "clean-eof-exact-started-settled");
    close_fd(&probe.exec_fd);

    reset_probe();
    if (setup_pipe(&writer) || send_bytes(&writer, report, 4)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    check(!has_started() && probe.exec_error && !strcmp(probe.reason, "exec"), "full-report-no-started-exec");
    synthetic_retire("exit", 127); terminal(&probe, 1);
    expect_receipts("{\"abi\":1,\"event\":\"settled\",\"reason\":\"exec\",\"exitCode\":127,\"signal\":null,"
        "\"reaped\":1,\"stdoutBytes\":0,\"stderrBytes\":0,\"quiescent\":true,\"drained\":true}\n", "full-report-exact-settled-exec");
    close_fd(&probe.exec_fd);

    reset_probe(); stop(&probe, "stop");
    if (setup_pipe(&writer) || send_bytes(&writer, report, 4)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    check(!has_started() && !strcmp(probe.reason, "stop"), "earlier-stop-preserved-no-started");
    synthetic_retire("exit", 127); expect_refusal(1, "earlier-stop-full-report-refusal");
    close_fd(&probe.exec_fd);

    reset_probe();
    if (setup_pipe(&writer) || send_bytes(&writer, report, 5)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    check(!has_started(), "oversized-first-no-false-started");
    synthetic_retire("exit", 127); expect_refusal(1, "oversized-first-sticky-refusal");
    close_fd(&probe.exec_fd);

    reset_probe();
    if (setup_pipe(&writer) || send_bytes(&writer, report, 4)) return 71;
    exec_status(&probe);
    if (send_bytes(&writer, report + 4, 1)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    check(!has_started(), "oversized-split-no-started");
    synthetic_retire("exit", 127); expect_refusal(1, "oversized-split-refusal");
    close_fd(&probe.exec_fd);

    reset_probe();
    if (setup_pipe(&writer) || send_bytes(&writer, report, 1)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    check(!has_started(), "partial-eof-no-started");
    synthetic_retire("exit", 127); expect_refusal(1, "partial-eof-refusal");
    close_fd(&probe.exec_fd);

    reset_probe();
    /* Synthetic invalid/closed descriptor: no live descriptor is owned here.
       Linux's maximum fd is below INT_MAX. No descriptor is reused or closed twice. */
    probe.exec_fd = INT_MAX;
    exec_status(&probe);
    check(!has_started() && !probe.exec_done && probe.exec_fd == -1
        && probe.stopping && !strcmp(probe.reason, "transport"), "hard-read-ebadf-not-clean-eof");
    /* Main's exec_done gate is false: do not call terminal for this control. */

    reset_probe();
    if (setup_pipe(&writer) || send_bytes(&writer, report, 4)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    synthetic_retire("exit", 127);
    probe.out[1].eof = 0;
    /* Exact final-reason assignment used by the native drain-expiry branch. */
    probe.reason = "transport";
    expect_refusal(0, "full-report-final-transport-undrained-refusal");
    check(!has_started() && !probe.out[1].eof, "transport-probe-remains-undrained");
    close_fd(&probe.exec_fd);

    reset_probe();
    if (setup_pipe(&writer) || send_bytes(&writer, report, 4)) return 71;
    exec_status(&probe);
    /* Synthetic existing first exec cause; not a claim this ordering is reachable. */
    stop(&probe, "exec");
    if (send_bytes(&writer, report + 4, 1)) return 71;
    exec_status(&probe); close_fd(&writer); exec_status(&probe);
    check(!has_started() && !strcmp(probe.reason, "exec"), "poisoned-full-report-final-exec");
    synthetic_retire("exit", 127); expect_refusal(1, "poisoned-full-report-no-explicit-exec-exception");
    close_fd(&probe.exec_fd);

    reset_probe();
    char chunk[1025];
    memset(chunk, 'x', sizeof(chunk) - 1); chunk[sizeof(chunk) - 1] = 0;
    for (unsigned int i = 0; i < 4; i++) receipt(&probe, chunk);
    check(probe.receipt_size == sizeof(probe.receipts) && !probe.receipt_broken, "synthetic-queue-full");
    if (setup_pipe(&writer)) return 71;
    close_fd(&writer); exec_status(&probe);
    check(probe.receipt_broken && probe.receipt_size == sizeof(probe.receipts), "started-enqueue-attempt-failed");
    /* Explicit SYNTHETIC component probe only: restore capacity/broken flag.
       This is NOT reachable-runtime admission or ownership/retirement evidence. */
    probe.receipt_size = probe.receipt_offset = 0; probe.receipt_broken = 0;
    synthetic_retire("exit", 127); expect_refusal(1, "failed-started-enqueue-no-backed-settlement");
    close_fd(&probe.exec_fd);

    printf("{\"passed\":%u,\"failed\":%u,\"forked\":false,\"componentOnly\":true}\n", passed, failed);
    return failed ? 70 : 0;
}
