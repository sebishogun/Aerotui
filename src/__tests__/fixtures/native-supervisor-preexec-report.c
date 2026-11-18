/* Direct finite reporter harness: includes the real production function body. */
#define main included_supervisor_main
#include "../../../native/xfoil-supervisor/main.c"
#undef main

int main(void) {
    signal(SIGALRM, SIG_DFL);
    alarm(5);
    printf("{\"selector\":%d,\"reports\":[", AEROTUI_PREEXEC_FAULT);
    for (int index = 0; index < 2; index++) {
        int status = 126 + index, failure = index ? ENOENT : EACCES;
        int pipe[2];
        if (pipe2(pipe, O_CLOEXEC)) return 90;
        if (AEROTUI_PREEXEC_FAULT == 13) { close(pipe[0]); pipe[0] = -1; }
        pid_t child = fork();
        if (!child) {
            if (pipe[0] >= 0) close(pipe[0]);
            /* Model the late failure paths after child_exec resets dispositions. */
            if (signal(SIGPIPE, SIG_DFL) == SIG_ERR) _exit(91);
            sigset_t mask;
            if (sigemptyset(&mask) || sigaddset(&mask, SIGPIPE)
                || sigprocmask(SIG_UNBLOCK, &mask, NULL)) _exit(92);
            child_failure(pipe[1], failure, status);
        }
        if (child < 0) return 93;
        close(pipe[1]);
        unsigned char bytes[sizeof(int) + 1];
        size_t size = 0;
        if (pipe[0] >= 0) {
            for (;;) {
                ssize_t n = read(pipe[0], bytes + size, sizeof(bytes) - size);
                if (n > 0) { size += (size_t)n; if (size == sizeof(bytes)) return 94; }
                else if (!n) break;
                else if (errno != EINTR) return 95;
            }
            close(pipe[0]);
        }
        int waited;
        pid_t reaped;
        do { reaped = waitpid(child, &waited, 0); } while (reaped < 0 && errno == EINTR);
        if (reaped != child) return 96;
        char code[16] = "null", sig[16] = "null", error[16] = "null";
        if (WIFEXITED(waited)) snprintf(code, sizeof(code), "%d", WEXITSTATUS(waited));
        else if (WIFSIGNALED(waited)) snprintf(sig, sizeof(sig), "%d", WTERMSIG(waited));
        if (size == sizeof(int)) {
            int captured;
            memcpy(&captured, bytes, sizeof(captured));
            snprintf(error, sizeof(error), "%d", captured);
        }
        printf("%s{\"exitCode\":%s,\"signal\":%s,\"bytes\":%zu,\"errno\":%s,\"reaped\":true}",
            index ? "," : "", code, sig, size, error);
    }
    puts("]}");
    return 0;
}
