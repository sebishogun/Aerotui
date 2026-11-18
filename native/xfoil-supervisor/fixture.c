/* MIT. Finite test executable; never embedded in the application. */
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

/* ---- Finite transport driver (test-only) ---------------------------------- */

#define DRIVER_DEADLINE_MS 5000
#define DRIVER_TURN_MS 20
#define DRIVER_PIPE_BYTES 4096
#define DRIVER_FLOOD_BYTES 262144u
#define DRIVER_RECEIPT_BYTES 4096u
#define DRIVER_REPORT_BYTES 16384u
/* A short helper timeout could make an ignored STOP exit 70 on the helper's
   own solver deadline and look like a completed stall barrier. The 24h helper
   timeout leaves the driver's 5s deadline as the only ordinary bound. */
#define DRIVER_HELPER_TIMEOUT "86400000"

enum DriverMode {
    DRIVER_STDOUT, DRIVER_STDERR, DRIVER_RECEIPTS, DRIVER_RECEIPTS_PREFILLED
};

typedef struct { int read_end; int write_end; } DriverPipe;

typedef struct {
    enum DriverMode mode;
    DriverPipe pipe[5];
    int selected;
    int opposite;
    pid_t helper;
    int helper_status;
    int helper_reaped;
    int capacity;
    int buffered_at_stop;
    int stop_sent;
    int start_sent;
    size_t prefill_bytes;
    int prefill_writer;
    int prefill_done;
    unsigned char receipts[DRIVER_RECEIPT_BYTES];
    size_t receipt_size;
    int receipt_eof;
    int output_eof[2];
    int ready_seen;
    int64_t deadline;
} Driver;

static int64_t driver_now(void) {
    struct timespec value;
    if (clock_gettime(CLOCK_MONOTONIC, &value)) return -1;
    return (int64_t)value.tv_sec * 1000 + value.tv_nsec / 1000000;
}

static int driver_write_all(int fd, const void *data, size_t size) {
    const unsigned char *bytes = data;
    size_t offset = 0;
    while (offset < size) {
        ssize_t written = write(fd, bytes + offset, size - offset);
        if (written > 0) { offset += (size_t)written; continue; }
        if (written < 0 && errno == EINTR) continue;
        return -1;
    }
    return 0;
}

static ssize_t driver_read(int fd, unsigned char *buffer, size_t capacity) {
    for (;;) {
        ssize_t size = read(fd, buffer, capacity);
        if (size >= 0) return size;
        if (errno == EINTR) continue;
        return -1;
    }
}

static int driver_nonblock(int fd) {
    int flags = fcntl(fd, F_GETFL);
    if (flags < 0) return -1;
    return fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0 ? -1 : 0;
}

static int driver_block(int fd) {
    int flags = fcntl(fd, F_GETFL);
    if (flags < 0) return -1;
    return fcntl(fd, F_SETFL, flags & ~O_NONBLOCK) < 0 ? -1 : 0;
}

static int driver_contains(const unsigned char *haystack, size_t length, const char *needle) {
    size_t needle_length = strlen(needle);
    if (needle_length > length) return 0;
    for (size_t index = 0; index + needle_length <= length; index++)
        if (!memcmp(haystack + index, needle, needle_length)) return 1;
    return 0;
}

/* READY is only real once its complete canonical line has arrived. */
static int driver_has_ready(const unsigned char *data, size_t size) {
    static const char needle[] = "\"event\":\"ready\"";
    size_t start = 0;
    for (size_t index = 0; index < size; index++) {
        if (data[index] != '\n') continue;
        if (index > start && driver_contains(data + start, index - start, needle)) return 1;
        start = index + 1;
    }
    return 0;
}

static unsigned char driver_filler_byte(size_t index) {
    return (unsigned char)(index * 131u + 7u);
}

static unsigned char driver_flood_byte(size_t index) {
    return (unsigned char)(index * 31u + 17u);
}

static void driver_hex_encode(const unsigned char *bytes, size_t size, char *text) {
    static const char digits[] = "0123456789abcdef";
    for (size_t index = 0; index < size; index++) {
        text[index * 2] = digits[bytes[index] >> 4];
        text[index * 2 + 1] = digits[bytes[index] & 15u];
    }
    text[size * 2] = '\0';
}

static void driver_close_pipes(Driver *driver) {
    for (int index = 0; index < 5; index++) {
        if (driver->pipe[index].read_end >= 0) {
            (void)close(driver->pipe[index].read_end);
            driver->pipe[index].read_end = -1;
        }
        if (driver->pipe[index].write_end >= 0) {
            (void)close(driver->pipe[index].write_end);
            driver->pipe[index].write_end = -1;
        }
    }
}

static int driver_report_failure(const char *detail) {
    static const char prefix[] = "fixture transport-driver: ";
    (void)driver_write_all(2, prefix, sizeof prefix - 1);
    (void)driver_write_all(2, detail, strlen(detail));
    (void)driver_write_all(2, "\n", 1);
    return 1;
}

/* Discard one output descriptor through actual EOF. Never used on the stalled
   descriptor before the helper has exited and been reaped. */
static int driver_drain_output(Driver *driver, int index, int until_eof) {
    unsigned char buffer[DRIVER_PIPE_BYTES];
    int fd = driver->pipe[index].read_end;
    if (driver->output_eof[index - 1]) return 0;
    for (;;) {
        ssize_t size = driver_read(fd, buffer, sizeof buffer);
        if (size > 0) continue;
        if (!size) { driver->output_eof[index - 1] = 1; return 0; }
        if (errno != EAGAIN) return -1;
        if (!until_eof) return 0;
        if (driver_now() >= driver->deadline) return -1;
        struct pollfd descriptor = { fd, POLLIN, 0 };
        if (poll(&descriptor, 1, DRIVER_TURN_MS) < 0 && errno != EINTR) return -1;
    }
}

static int driver_drain_receipts(Driver *driver, int until_eof) {
    unsigned char buffer[DRIVER_RECEIPT_BYTES];
    if (driver->receipt_eof) return 0;
    for (;;) {
        ssize_t size = driver_read(driver->pipe[4].read_end, buffer, sizeof buffer);
        if (size > 0) {
            if ((size_t)size > DRIVER_RECEIPT_BYTES - driver->receipt_size) return -1;
            memcpy(driver->receipts + driver->receipt_size, buffer, (size_t)size);
            driver->receipt_size += (size_t)size;
            if (!driver->ready_seen
                && driver_has_ready(driver->receipts, driver->receipt_size))
                driver->ready_seen = 1;
            continue;
        }
        if (!size) { driver->receipt_eof = 1; return 0; }
        if (errno != EAGAIN) return -1;
        if (!until_eof) return 0;
        if (driver_now() >= driver->deadline) return -1;
        struct pollfd descriptor = { driver->pipe[4].read_end, POLLIN, 0 };
        if (poll(&descriptor, 1, DRIVER_TURN_MS) < 0 && errno != EINTR) return -1;
    }
}

/* The receipts pipe holds only known test filler plus, if the helper managed to
   flush before exiting, real receipt bytes. Verify and strip the filler prefix,
   then append new receipt bytes after any prefix already retained (for example
   the READY line drained before the post-READY prefill). */
static int driver_drain_prefilled_receipts(Driver *driver) {
    unsigned char buffer[DRIVER_PIPE_BYTES];
    size_t consumed = 0;
    size_t base = driver->receipt_size;
    if (driver->receipt_eof) return 0;
    for (;;) {
        ssize_t size = driver_read(driver->pipe[4].read_end, buffer, sizeof buffer);
        if (size > 0) {
            size_t count = (size_t)size;
            for (size_t offset = 0; offset < count; offset++) {
                size_t position = consumed + offset;
                if (position < driver->prefill_bytes) {
                    if (buffer[offset] != driver_filler_byte(position)) return -1;
                } else {
                    size_t target = base + (position - driver->prefill_bytes);
                    if (target >= DRIVER_RECEIPT_BYTES) return -1;
                    driver->receipts[target] = buffer[offset];
                    if (target + 1 > driver->receipt_size) driver->receipt_size = target + 1;
                }
            }
            consumed += count;
            continue;
        }
        if (!size) {
            driver->receipt_eof = 1;
            return consumed < driver->prefill_bytes ? -1 : 0;
        }
        if (errno != EAGAIN) return -1;
        if (driver_now() >= driver->deadline) return -1;
        struct pollfd descriptor = { driver->pipe[4].read_end, POLLIN, 0 };
        if (poll(&descriptor, 1, DRIVER_TURN_MS) < 0 && errno != EINTR) return -1;
    }
}

/* Fill through an explicitly owned writer. The post-READY duplicate shares its
   O_NONBLOCK state with the helper's fd4, so the caller must not clear it there;
   the pre-fork writer may restore blocking before the helper exists. */
static int driver_prefill(Driver *driver, int writer_fd, int capacity, int restore_blocking) {
    unsigned char buffer[DRIVER_PIPE_BYTES];
    if (writer_fd < 0) return -1;
    if (driver_nonblock(writer_fd)) return -1;
    while (driver->prefill_bytes < (size_t)capacity) {
        size_t amount = (size_t)capacity - driver->prefill_bytes;
        if (amount > sizeof buffer) amount = sizeof buffer;
        for (size_t index = 0; index < amount; index++)
            buffer[index] = driver_filler_byte(driver->prefill_bytes + index);
        ssize_t size = write(writer_fd, buffer, amount);
        if (size > 0) { driver->prefill_bytes += (size_t)size; continue; }
        if (size < 0 && errno == EINTR) continue;
        return -1;
    }
    /* The barrier is only real if the pipe refuses one more byte. */
    unsigned char probe = driver_filler_byte(driver->prefill_bytes);
    ssize_t size;
    do { size = write(writer_fd, &probe, 1); } while (size < 0 && errno == EINTR);
    if (size >= 0 || errno != EAGAIN) return -1;
    return restore_blocking ? driver_block(writer_fd) : 0;
}

static void driver_close_prefill_writer(Driver *driver) {
    if (driver->prefill_writer >= 0) {
        (void)close(driver->prefill_writer);
        driver->prefill_writer = -1;
    }
}

static void driver_child(const DriverPipe pipe[5], char *const arguments[]) {
    int sources[5] = { pipe[0].read_end, pipe[1].write_end, pipe[2].write_end,
        pipe[3].read_end, pipe[4].write_end };
    /* Pipe ends are allocated in increasing order, so a source below 5 is only
       ever the first read end and is consumed before its target is reused. */
    for (int target = 0; target < 5; target++) {
        if (sources[target] == target) {
            if (fcntl(target, F_SETFD, 0) < 0) _exit(126);
        } else if (dup2(sources[target], target) < 0) {
            _exit(126);
        }
    }
    /* close_range is optional on the minimum supported kernel. */
    if (syscall(SYS_close_range, 5u, ~0u, 0) < 0) {
        struct rlimit limit;
        if (getrlimit(RLIMIT_NOFILE, &limit)) _exit(126);
        for (rlim_t fd = 5; fd < limit.rlim_cur; fd++) (void)close((int)fd);
    }
    sigset_t empty;
    sigemptyset(&empty);
    for (int number = 1; number < 65; number++)
        if (number != SIGKILL && number != SIGSTOP) signal(number, SIG_DFL);
    if (sigprocmask(SIG_SETMASK, &empty, NULL)) _exit(126);
    execv(arguments[0], arguments);
    _exit(127);
}

static int driver_run(const char *fixture_path, const char *helper_path, const char *mode_name) {
    Driver driver;
    const char *failure = NULL;
    memset(&driver, 0, sizeof driver);
    driver.prefill_writer = -1;
    for (int index = 0; index < 5; index++) {
        driver.pipe[index].read_end = -1;
        driver.pipe[index].write_end = -1;
    }
    if (!strcmp(mode_name, "stdout")) driver.mode = DRIVER_STDOUT;
    else if (!strcmp(mode_name, "stderr")) driver.mode = DRIVER_STDERR;
    else if (!strcmp(mode_name, "receipts")) driver.mode = DRIVER_RECEIPTS;
    else if (!strcmp(mode_name, "receipts-prefilled")) driver.mode = DRIVER_RECEIPTS_PREFILLED;
    else return driver_report_failure("unknown transport mode");
    if (fixture_path[0] != '/' || helper_path[0] != '/')
        return driver_report_failure("absolute fixture and helper paths are required");
    if (signal(SIGPIPE, SIG_IGN) == SIG_ERR) return driver_report_failure("signal setup failed");
    const char *root_mode = driver.mode == DRIVER_STDERR ? "flood-stderr" : "flood-stdout";
    char *arguments[] = {
        (char *)helper_path, "--abi", "1", "--timeout-ms", DRIVER_HELPER_TIMEOUT,
        "--inactivity-ms", "0", "--", (char *)fixture_path, (char *)root_mode, NULL
    };
    int64_t started_at = driver_now();
    if (started_at < 0) return driver_report_failure("monotonic clock unavailable");
    driver.deadline = started_at + DRIVER_DEADLINE_MS;

    for (int index = 0; index < 5; index++) {
        int ends[2];
        if (pipe2(ends, O_CLOEXEC) < 0) { failure = "pipe creation failed"; goto cleanup; }
        driver.pipe[index].read_end = ends[0];
        driver.pipe[index].write_end = ends[1];
    }
    driver.selected = driver.mode == DRIVER_STDOUT ? 1 : driver.mode == DRIVER_STDERR ? 2 : 4;
    driver.opposite = driver.mode == DRIVER_STDOUT ? 2 : driver.mode == DRIVER_STDERR ? 1 : -1;
    if (driver_nonblock(driver.pipe[1].read_end) || driver_nonblock(driver.pipe[2].read_end)
        || driver_nonblock(driver.pipe[4].read_end)) {
        failure = "nonblocking readers failed"; goto cleanup;
    }
    (void)fcntl(driver.pipe[driver.selected].read_end, F_SETPIPE_SZ, DRIVER_PIPE_BYTES);
    driver.capacity = fcntl(driver.pipe[driver.selected].read_end, F_GETPIPE_SZ);
    if (driver.capacity <= 0) { failure = "actual pipe capacity unavailable"; goto cleanup; }
    if (driver.mode == DRIVER_RECEIPTS) {
        /* The responsive receipts mode fills only after the helper's real READY.
           This duplicate is the sole intentional test prefill writer: it is made
           before fork, tracked here, and closed before STOP and any EOF wait. */
        driver.prefill_writer = fcntl(driver.pipe[4].write_end, F_DUPFD_CLOEXEC, 5);
        if (driver.prefill_writer < 0) {
            failure = "test prefill writer duplicate failed"; goto cleanup;
        }
    } else if (driver.mode == DRIVER_RECEIPTS_PREFILLED) {
        /* Blocked-delivery failure control: prefill before the helper exists. */
        if (driver_prefill(&driver, driver.pipe[4].write_end, driver.capacity, 1)) {
            failure = "receipt prefill failed"; goto cleanup;
        }
        if (driver.prefill_bytes != (size_t)driver.capacity) {
            failure = "receipt prefill did not reach capacity"; goto cleanup;
        }
    }

    pid_t helper = fork();
    if (helper < 0) { failure = "helper fork failed"; goto cleanup; }
    if (!helper) driver_child(driver.pipe, arguments);
    driver.helper = helper;
    /* Own only the parent ends; close every child copy so no alias can withhold
       EOF from the parent readers. */
    (void)close(driver.pipe[0].read_end); driver.pipe[0].read_end = -1;
    (void)close(driver.pipe[1].write_end); driver.pipe[1].write_end = -1;
    (void)close(driver.pipe[2].write_end); driver.pipe[2].write_end = -1;
    (void)close(driver.pipe[3].read_end); driver.pipe[3].read_end = -1;
    (void)close(driver.pipe[4].write_end); driver.pipe[4].write_end = -1;

    if (driver_write_all(driver.pipe[0].write_end, "fixture\n", 8)) {
        failure = "input write failed"; goto cleanup;
    }
    (void)close(driver.pipe[0].write_end); driver.pipe[0].write_end = -1;

    for (;;) {
        if (driver_now() >= driver.deadline) { failure = "driver deadline expired"; goto cleanup; }
        int drain_receipts = driver.mode == DRIVER_STDOUT || driver.mode == DRIVER_STDERR
            || (driver.mode == DRIVER_RECEIPTS && !driver.prefill_done);
        if (drain_receipts && driver_drain_receipts(&driver, 0)) {
            failure = "receipt read failed"; goto cleanup;
        }
        if (driver.opposite >= 0 && driver_drain_output(&driver, driver.opposite, 0)) {
            failure = "opposite output read failed"; goto cleanup;
        }
        if (!driver.helper_reaped) {
            int status = 0;
            pid_t result = waitpid(driver.helper, &status, WNOHANG);
            if (result < 0) {
                if (errno == EINTR) continue;
                failure = "helper wait failed"; goto cleanup;
            }
            if (result == driver.helper) { driver.helper_reaped = 1; driver.helper_status = status; }
        }
        if (driver.helper_reaped) break;
        if (driver.mode == DRIVER_STDOUT || driver.mode == DRIVER_STDERR) {
            if (!driver.start_sent && driver.ready_seen) {
                if (driver_write_all(driver.pipe[3].write_end, "START\n", 6)) {
                    failure = "control START write failed"; goto cleanup;
                }
                driver.start_sent = 1;
            }
            if (driver.start_sent && !driver.stop_sent) {
                int queued = 0;
                if (ioctl(driver.pipe[driver.selected].read_end, FIONREAD, &queued) < 0) {
                    failure = "queued byte observation failed"; goto cleanup;
                }
                if (queued == driver.capacity) {
                    driver.buffered_at_stop = queued;
                    if (driver_write_all(driver.pipe[3].write_end, "STOP\n", 5)) {
                        failure = "control STOP write failed"; goto cleanup;
                    }
                    driver.stop_sent = 1;
                }
            }
        } else if (driver.mode == DRIVER_RECEIPTS) {
            /* Wait for READY before creating any barrier. Never START. */
            if (driver.ready_seen && !driver.prefill_done) {
                if (driver.prefill_writer < 0) {
                    failure = "test prefill writer is missing"; goto cleanup;
                }
                if (driver_prefill(&driver, driver.prefill_writer, driver.capacity, 0)) {
                    failure = "receipt pipe prefill failed"; goto cleanup;
                }
                if (driver.prefill_bytes != (size_t)driver.capacity) {
                    failure = "receipt pipe prefill did not reach capacity"; goto cleanup;
                }
                driver_close_prefill_writer(&driver); /* before STOP and EOF waits */
                driver.prefill_done = 1;
            }
            if (driver.prefill_done && !driver.stop_sent) {
                int queued = 0;
                if (ioctl(driver.pipe[driver.selected].read_end, FIONREAD, &queued) < 0) {
                    failure = "queued byte observation failed"; goto cleanup;
                }
                if (queued == driver.capacity) {
                    driver.buffered_at_stop = queued;
                    if (driver_write_all(driver.pipe[3].write_end, "STOP\n", 5)) {
                        failure = "control STOP write failed"; goto cleanup;
                    }
                    driver.stop_sent = 1;
                }
            }
        } else if (!driver.stop_sent) {
            /* receipts-prefilled: the blocked-delivery failure control. */
            int queued = 0;
            if (ioctl(driver.pipe[driver.selected].read_end, FIONREAD, &queued) < 0) {
                failure = "queued byte observation failed"; goto cleanup;
            }
            if (queued == driver.capacity) {
                driver.buffered_at_stop = queued;
                if (driver_write_all(driver.pipe[3].write_end, "STOP\n", 5)) {
                    failure = "control STOP write failed"; goto cleanup;
                }
                driver.stop_sent = 1;
            }
        }
        struct pollfd wait[2];
        nfds_t count = 0;
        int wait_receipts = driver.mode == DRIVER_STDOUT || driver.mode == DRIVER_STDERR
            || (driver.mode == DRIVER_RECEIPTS && !driver.prefill_done);
        if (wait_receipts && !driver.receipt_eof) {
            wait[count].fd = driver.pipe[4].read_end;
            wait[count].events = POLLIN;
            wait[count].revents = 0;
            count++;
        }
        if (driver.opposite >= 0 && !driver.output_eof[driver.opposite - 1]) {
            wait[count].fd = driver.pipe[driver.opposite].read_end;
            wait[count].events = POLLIN;
            wait[count].revents = 0;
            count++;
        }
        int64_t remaining = driver.deadline - driver_now();
        if (remaining < 0) remaining = 0;
        int turn = remaining < DRIVER_TURN_MS ? (int)remaining : DRIVER_TURN_MS;
        if (poll(wait, count, turn) < 0 && errno != EINTR) {
            failure = "driver poll failed"; goto cleanup;
        }
    }

    int exit_code = -1;
    int signal_number = -1;
    if (WIFEXITED(driver.helper_status)) exit_code = WEXITSTATUS(driver.helper_status);
    else if (WIFSIGNALED(driver.helper_status)) signal_number = WTERMSIG(driver.helper_status);
    if (driver.mode == DRIVER_RECEIPTS && !driver.ready_seen) {
        failure = "receipt readiness was never observed"; goto cleanup;
    }
    if (!driver.stop_sent || driver.buffered_at_stop != driver.capacity) {
        failure = "stall barrier was not established"; goto cleanup;
    }
    if (driver.mode == DRIVER_RECEIPTS || driver.mode == DRIVER_RECEIPTS_PREFILLED) {
        if (driver.start_sent) { failure = "receipt mode never launches a solver"; goto cleanup; }
        if (exit_code != 70) { failure = "receipt helper did not exit 70"; goto cleanup; }
        if (driver.prefill_bytes != (size_t)driver.capacity) {
            failure = "receipt prefill does not match capacity"; goto cleanup;
        }
        if (driver_drain_output(&driver, 1, 1) || driver_drain_output(&driver, 2, 1)) {
            failure = "output drain failed"; goto cleanup;
        }
        if (driver_drain_prefilled_receipts(&driver)) {
            failure = "receipt filler drain failed"; goto cleanup;
        }
    } else {
        if (!driver.start_sent) { failure = "data helper never started"; goto cleanup; }
        if (exit_code != 0) { failure = "data helper did not exit 0"; goto cleanup; }
        if (driver_drain_output(&driver, driver.selected, 1)) {
            failure = "stalled output drain failed"; goto cleanup;
        }
        if (driver_drain_output(&driver, driver.opposite, 1)) {
            failure = "opposite output drain failed"; goto cleanup;
        }
        if (driver_drain_receipts(&driver, 1)) {
            failure = "receipt drain failed"; goto cleanup;
        }
    }
    if (!driver.output_eof[0] || !driver.output_eof[1] || !driver.receipt_eof) {
        failure = "actual EOF was not observed on every stream"; goto cleanup;
    }

    char exit_text[16] = "null";
    char signal_text[16] = "null";
    if (exit_code >= 0) (void)snprintf(exit_text, sizeof exit_text, "%d", exit_code);
    if (signal_number >= 0) (void)snprintf(signal_text, sizeof signal_text, "%d", signal_number);
    char hex[DRIVER_RECEIPT_BYTES * 2u + 1u];
    driver_hex_encode(driver.receipts, driver.receipt_size, hex);
    char report[DRIVER_REPORT_BYTES];
    int length = snprintf(report, sizeof report,
        "{\"mode\":\"%s\",\"capacity\":%d,\"bufferedAtStop\":%d,\"stopSent\":%s,"
        "\"helperPid\":%ld,\"helperReaped\":%s,\"helperExitCode\":%s,\"helperSignal\":%s,"
        "\"outputEof\":[%s,%s],\"receiptEof\":%s,\"prefillBytes\":%zu,\"receiptHex\":\"%s\"}\n",
        mode_name, driver.capacity, driver.buffered_at_stop, driver.stop_sent ? "true" : "false",
        (long)driver.helper, driver.helper_reaped ? "true" : "false", exit_text, signal_text,
        driver.output_eof[0] ? "true" : "false", driver.output_eof[1] ? "true" : "false",
        driver.receipt_eof ? "true" : "false", driver.prefill_bytes, hex);
    if (length < 0 || (size_t)length >= sizeof report) {
        failure = "report encoding failed"; goto cleanup;
    }
    if (driver_write_all(1, report, (size_t)length)) { failure = "report write failed"; goto cleanup; }
    driver_close_prefill_writer(&driver);
    driver_close_pipes(&driver);
    return 0;

cleanup:
    if (!driver.helper_reaped && driver.helper > 0) {
        (void)kill(driver.helper, SIGKILL);
        int status;
        while (waitpid(driver.helper, &status, 0) < 0 && errno == EINTR) {}
    }
    driver_close_prefill_writer(&driver);
    driver_close_pipes(&driver);
    return driver_report_failure(failure ? failure : "unspecified driver failure");
}

static int fixture_flood(int fd) {
    unsigned char buffer[DRIVER_PIPE_BYTES];
    size_t total = 0;
    while (total < DRIVER_FLOOD_BYTES) {
        size_t amount = DRIVER_FLOOD_BYTES - total;
        if (amount > sizeof buffer) amount = sizeof buffer;
        for (size_t index = 0; index < amount; index++)
            buffer[index] = driver_flood_byte(total + index);
        size_t offset = 0;
        while (offset < amount) {
            ssize_t written = write(fd, buffer + offset, amount - offset);
            if (written > 0) { offset += (size_t)written; continue; }
            if (written < 0 && errno == EINTR) continue;
            return 103;
        }
        total += amount;
    }
    return 0;
}

static void fixture_worker_term(int sig) {
    (void)sig;
    int fd = open("worker-term", O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
    if (fd >= 0) { (void)!write(fd, "t", 1); close(fd); }
}
static void fixture_worker_expired(int sig) {
    (void)sig;
    int fd = open("worker-expired", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (fd >= 0) { (void)!write(fd, "expired\n", 8); close(fd); }
    _exit(99);
}
static int fixture_adopted_worker(void) {
    int ready[2];
    if (pipe2(ready, O_CLOEXEC)) return 110;
    pid_t worker = fork();
    if (worker < 0) return 111;
    if (!worker) {
        close(ready[0]);
        /* Neither the parent's alarm nor its group membership is inherited
           as an ownership mechanism. This child owns its own finite expiry. */
        signal(SIGALRM, fixture_worker_expired);
        alarm(8);
        if (setsid() < 0 || signal(SIGTERM, fixture_worker_term) == SIG_ERR) _exit(112);
        char proc[4096];
        int input = open("/proc/self/stat", O_RDONLY | O_CLOEXEC);
        if (input < 0) _exit(113);
        ssize_t size = read(input, proc, sizeof(proc) - 1);
        close(input);
        if (size <= 0 || size == (ssize_t)sizeof(proc) - 1) _exit(114);
        proc[size] = '\0';
        char *token = strrchr(proc, ')');
        if (!token || token[1] != ' ') _exit(115);
        token += 2;
        for (int field = 0; field < 19; field++) {
            token = strchr(token, ' ');
            if (!token) _exit(116);
            token++;
        }
        char *end = strchr(token, ' ');
        if (!end) _exit(117);
        *end = '\0';
        int record = open("worker.identity", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
        if (record < 0) _exit(118);
        char line[192];
        int length = snprintf(line, sizeof(line), "{\"pid\":%ld,\"group\":%ld,\"start\":\"%s\"}\n",
            (long)getpid(), (long)getpgrp(), token);
        if (length <= 0 || (size_t)length >= sizeof(line)
            || driver_write_all(record, line, (size_t)length)) _exit(119);
        close(record);
        if (driver_write_all(ready[1], "r", 1)) _exit(120);
        close(ready[1]);
        for (;;) pause();
    }
    close(ready[1]);
    unsigned char byte;
    ssize_t size;
    do { size = read(ready[0], &byte, 1); } while (size < 0 && errno == EINTR);
    close(ready[0]);
    return size == 1 && byte == 'r' ? 7 : 121;
}

int main(int argc, char **argv) {
    signal(SIGALRM, SIG_DFL);
    alarm(8); /* Independent of the helper's clocks and parent test. */
    /* Driver reads/writes only its own descriptors and never creates the root
       marker; failure workspaces therefore retain no false execution proof. */
    if (argc == 4 && !strcmp(argv[1], "transport-driver"))
        return driver_run(argv[0], argv[2], argv[3]);
    int marker = open("executed", O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (marker < 0) return 91;
    dprintf(marker, "%ld\n", (long)getpid());
    close(marker);
    if (argc != 2) return 92;
    if (!strcmp(argv[1], "exit7")) return 7;
    if (!strcmp(argv[1], "exit126")) return 126;
    if (!strcmp(argv[1], "adopted-worker")) return fixture_adopted_worker();
    if (!strcmp(argv[1], "signal")) { raise(SIGTERM); return 93; }
    if (!strcmp(argv[1], "flood-stdout")) return fixture_flood(1);
    if (!strcmp(argv[1], "flood-stderr")) return fixture_flood(2);
    if (!strcmp(argv[1], "fds")) {
        for (int fd = 3; fd < 288; fd++) {
            if (fcntl(fd, F_GETFD) != -1 || errno != EBADF) return 94;
        }
        return write(1, "private-fds-closed\n", 19) == 19 ? 0 : 95;
    }
    if (!strcmp(argv[1], "hold")) {
        if (write(1, "holding\n", 8) != 8) return 99;
        while (access("release", F_OK)) {
            if (errno != ENOENT) return 100;
            struct timespec delay = { .tv_sec = 0, .tv_nsec = 20000000 };
            if (nanosleep(&delay, NULL) && errno != EINTR) return 101;
        }
    }
    char buffer[4096];
    ssize_t size;
    while ((size = read(0, buffer, sizeof buffer)) > 0) {
        ssize_t offset = 0;
        while (offset < size) {
            ssize_t written = write(1, buffer + offset, (size_t)(size - offset));
            if (written < 0) { if (errno == EINTR) continue; return 96; }
            offset += written;
        }
    }
    if (size < 0) return 97;
    return write(2, "fixture-tail\n", 13) == 13 ? 0 : 98;
}
