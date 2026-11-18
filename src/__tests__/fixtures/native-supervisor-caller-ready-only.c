/*
 * Standalone caller-boundary responder, not a supervisor/descendant proof.
 * Invalid argv: silent 70 before clock/FD effects. Valid invocation:
 * 71 setup/I/O/bounded-attempt failure; 72 unexpected control; 73 deadline.
 * Only exact STOP plus control EOF, followed by both sentinels, qualifies 70.
 */
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
#include <stddef.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

enum { SETUP = 71, CONTROL = 72, EXPIRED = 73, ATTEMPTS = 4096 };
static struct timespec deadline;

/* Relative poll timeout rounded up; the absolute deadline is never renewed. */
static int remaining(int *milliseconds) {
	struct timespec now;
	if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return SETUP;
	time_t seconds = deadline.tv_sec - now.tv_sec;
	long nanos = deadline.tv_nsec - now.tv_nsec;
	if (nanos < 0) { seconds--; nanos += 1000000000L; }
	if (seconds < 0 || (seconds == 0 && nanos == 0)) return EXPIRED;
	if (seconds > 3) return SETUP;
	*milliseconds = (int)(seconds * 1000 + (nanos + 999999L) / 1000000L);
	return 0;
}

static int wait_fd(int fd, short events) {
	for (unsigned attempt = 0; attempt < ATTEMPTS; attempt++) {
		int milliseconds, failure = remaining(&milliseconds);
		if (failure) return failure;
		struct pollfd entry = { .fd = fd, .events = events, .revents = 0 };
		int result = poll(&entry, 1, milliseconds);
		if (result < 0) { if (errno == EINTR) continue; return SETUP; }
		if (result == 0) continue;
		if (entry.revents & POLLNVAL) return SETUP;
		/* HUP is read to observe actual EOF, never substituted for EOF. */
		if (entry.revents & (events | POLLHUP | POLLERR)) return 0;
	}
	return SETUP;
}

static int bounded_write(int fd, const char *bytes, size_t size) {
	size_t offset = 0;
	for (unsigned attempt = 0; attempt < ATTEMPTS; attempt++) {
		int milliseconds, failure = remaining(&milliseconds);
		if (failure) return failure;
		ssize_t count = write(fd, bytes + offset, size - offset);
		if (count > 0) {
			offset += (size_t)count;
			if (offset == size) return remaining(&milliseconds);
		} else if (count < 0 && errno == EINTR) {
			continue;
		} else if (count < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
			failure = wait_fd(fd, POLLOUT);
			if (failure) return failure;
		} else return SETUP;
	}
	return SETUP;
}

static int stop_and_eof(void) {
	static const char expected[] = "STOP\n";
	char bytes[sizeof(expected)]; /* at most five expected bytes plus one extra */
	size_t used = 0;
	for (unsigned attempt = 0; attempt < ATTEMPTS; attempt++) {
		int milliseconds, failure = remaining(&milliseconds);
		if (failure) return failure;
		ssize_t count = read(3, bytes, sizeof(bytes));
		if (count > 0) {
			if ((size_t)count > sizeof(expected) - 1 - used) return CONTROL;
			if (memcmp(bytes, expected + used, (size_t)count) != 0) return CONTROL;
			used += (size_t)count;
		} else if (count == 0) {
			if (used != sizeof(expected) - 1) return CONTROL;
			return remaining(&milliseconds);
		} else if (errno == EINTR) {
			continue;
		} else if (errno == EAGAIN || errno == EWOULDBLOCK) {
			failure = wait_fd(3, POLLIN);
			if (failure) return failure;
		} else return SETUP;
	}
	return SETUP;
}

int main(int argc, char **argv) {
	static const char *const arguments[] = {
		"--abi", "1", "--timeout-ms", "3000", "--inactivity-ms", "0", "--",
		"/aerotui-test/never-executed", "echo"
	};
	if (argc != 10) return 70;
	for (unsigned index = 0; index < sizeof(arguments) / sizeof(arguments[0]); index++) {
		if (strcmp(argv[index + 1], arguments[index]) != 0) return 70;
	}
	if (clock_gettime(CLOCK_MONOTONIC, &deadline) != 0) return SETUP;
	deadline.tv_sec += 3;
	struct sigaction action;
	memset(&action, 0, sizeof(action));
	action.sa_handler = SIG_IGN;
	if (sigemptyset(&action.sa_mask) != 0 || sigaction(SIGPIPE, &action, NULL) != 0) return SETUP;
	for (int fd = 1; fd <= 4; fd++) {
		int flags = fcntl(fd, F_GETFL);
		if (flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0) return SETUP;
	}
	static const char ready[] = "{\"abi\":1,\"event\":\"ready\"}\n";
	static const char out[] = "caller-ready-only stdout sentinel\n";
	static const char err[] = "caller-ready-only stderr sentinel\n";
	int failure = bounded_write(4, ready, sizeof(ready) - 1);
	if (!failure) failure = stop_and_eof();
	if (!failure) failure = bounded_write(1, out, sizeof(out) - 1);
	if (!failure) failure = bounded_write(2, err, sizeof(err) - 1);
	return failure ? failure : 70;
}
