/* MIT. Independent, fixed, finite test owner. Never a production entry point.
 * Only the clock, bounded I/O and hex utilities of fixture.c are used below.
 * In particular its transport driver, process cleanup and validators are not
 * the oracle for this owner. No included supervisor implementation. */
#define main collision_unused_fixture_main
#include "../../../native/xfoil-supervisor/fixture.c"
#undef main
#include <limits.h>
#include <sys/prctl.h>
#include <sys/stat.h>

#define OW_SAFE UINT64_C(9007199254740991)
#define OW_FRAME 96u
#define OW_WITNESS 1728u
typedef struct { uint32_t pid; uint64_t start; } OwIdentity;
typedef struct {
    unsigned char data[OW_WITNESS];
    size_t size, parsed;
    int overflow;
} OwWitness;
typedef struct {
    unsigned int which, seq[3], count[3], seen[17], reads, writes, read_eof;
    uint64_t last[3], origin, timeout, stopped, entry, release, first, final;
    uint64_t root_status, helper_result, flags, output[4], capture_errno;
    uint64_t report_bytes, read_bytes, exit_request, capture_phase;
    uint64_t report_time, ack_time, exit_time, kill_time;
    uint64_t read_count[3], read_request[3], write_count[3];
    unsigned char report_raw[8], read_raw[8];
    OwIdentity identity[3];
    int invalid;
} OwParser;
typedef struct {
    OwParser parser;
    OwWitness witness[3]; /* outer, helper, root; combined retained cap 1728 */
    DriverPipe pipe[5];
    unsigned char output[2][8192], receipts[4096], release_frame[96];
    size_t output_size[2], receipt_size, witness_total;
    uint64_t output_total[2], cleanup_delivery, receipt_observed_at, release_completed_at;
    int eof[3], errors[3], helper_reaped, helper_status, echild, adopted;
    int start_sent, stop_sent, fifo, helper_file, root_file, failure, backstop;
    pid_t helper;
    struct stat fifo_stat;
    char cwd[4096];
} OwRun;
static const char *const ow_cases[16] = {
    "clean-exit7", "exec-enoent", "exec-eacces", "stop-enoent",
    "stop-eacces", "timeout-enoent", "timeout-eacces", "partial-report",
    "oversized-first", "oversized-split", "late-cleanup", "drain-expiry",
    "setup-mask-stop", "setup-mask-timeout", "setup-mask-normal", "report-zero"
};
static uint32_t ow_u32(const unsigned char *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}
static uint64_t ow_u64(const unsigned char *p) {
    return (uint64_t)ow_u32(p) | (uint64_t)ow_u32(p + 4) << 32;
}
static void ow_put32(unsigned char *p, uint32_t n) {
    for (unsigned int i = 0; i < 4; i++) p[i] = (unsigned char)(n >> (i * 8));
}
static void ow_put64(unsigned char *p, uint64_t n) {
    for (unsigned int i = 0; i < 8; i++) p[i] = (unsigned char)(n >> (i * 8));
}
static int ow_zero(const unsigned char *p, size_t n) {
    for (size_t i = 0; i < n; i++) if (p[i]) return 0;
    return 1;
}
static int ow_id_valid(OwIdentity id) {
    return id.pid && id.pid <= INT32_MAX && id.start && id.start <= OW_SAFE;
}
static int ow_same(OwIdentity a, OwIdentity b) { return a.pid == b.pid && a.start == b.start; }
static int ow_holding(unsigned int c) {
    return c == 4 || c == 5 || c == 6 || c == 7 || c == 11 || c == 13 || c == 14;
}
static int ow_timeout_case(unsigned int c) { return c == 6 || c == 7 || c == 14; }
static int ow_reject(OwParser *p) { p->invalid = 1; return -1; }
static void ow_frame(unsigned char f[96], unsigned int role, unsigned int kind,
    unsigned int which, unsigned int sequence, OwIdentity emitter, OwIdentity subject,
    uint64_t at, uint64_t a, uint64_t b, uint64_t c, uint64_t d) {
    memset(f, 0, 96); memcpy(f, "XEC1", 4);
    f[4] = 1; f[5] = (unsigned char)role; f[6] = (unsigned char)kind; f[7] = (unsigned char)which;
    ow_put32(f + 8, sequence); ow_put32(f + 12, 96);
    ow_put32(f + 16, emitter.pid); ow_put32(f + 20, subject.pid);
    ow_put64(f + 24, emitter.start); ow_put64(f + 32, subject.start);
    ow_put64(f + 40, at); ow_put64(f + 48, a); ow_put64(f + 56, b);
    ow_put64(f + 64, c); ow_put64(f + 72, d);
}
/* Entire validation is independent of the helper's validation implementation.
 * A return of 1 means defer: only ROOT_REGISTERED may establish R. */
static int ow_parse(OwParser *p, const unsigned char *f, size_t n, unsigned int source) {
    if (p->invalid) return -1;
    if (n != 96 || memcmp(f, "XEC1", 4) || f[4] != 1 || f[5] > 2
        || f[7] != p->which || ow_u32(f + 12) != 96 || !ow_zero(f + 88, 8)) return ow_reject(p);
    unsigned int role = f[5], kind = f[6], sequence = ow_u32(f + 8);
    if (role != source || kind < 1 || kind > 16) return ow_reject(p);
    unsigned int expected_role = kind == 1 || kind == 13 ? 0
        : kind == 4 || kind == 5 || kind == 6 || kind == 14 ? 2 : 1;
    if (role != expected_role) return ow_reject(p);
    OwIdentity emitter = { ow_u32(f + 16), ow_u64(f + 24) };
    OwIdentity subject = { ow_u32(f + 20), ow_u64(f + 32) };
    uint64_t at = ow_u64(f + 40), a = ow_u64(f + 48), b = ow_u64(f + 56);
    uint64_t c = ow_u64(f + 64), d = ow_u64(f + 72);
    if (!ow_id_valid(emitter) || !ow_id_valid(subject) || !at || at > OW_SAFE
        || a > OW_SAFE || b > OW_SAFE || c > OW_SAFE || d > OW_SAFE
        || at < p->origin || !sequence || sequence != p->seq[role] + 1 || at < p->last[role]
        || p->count[role] >= (role == 0 ? 2u : role == 1 ? 11u : 5u)
        || (kind != 5 && kind != 7 && p->seen[kind])) return ow_reject(p);
    if (role == 2 && !p->seen[3]) return 1;
    if (!ow_same(emitter, p->identity[role])) return ow_reject(p);
    if (kind != 1 && !p->seen[1]) return ow_reject(p);
    if (kind == 3) {
        if (!p->seen[2] || a != 1 || b || c || d || !ow_zero(f + 80, 8)) return ow_reject(p);
        p->identity[2] = subject; /* H's gated registration, never R's self record. */
    } else {
        unsigned int target = kind == 1 ? 0 : kind == 2 ? 1 : 2;
        if (!ow_same(subject, p->identity[target])) return ow_reject(p);
    }
    if (role == 1 && kind != 2 && kind != 3 && !p->seen[3]) return ow_reject(p);
    if (role == 1 && p->seen[11] && kind != 12) return ow_reject(p);
    if (role == 2 && p->seen[6]) return ow_reject(p);
    if (kind != 5 && kind != 7 && kind != 12 && !ow_zero(f + 80, 8)) return ow_reject(p);
    switch (kind) {
    case 1:
        if (sequence != 1 || at != a || a != p->origin || b != a + 8000
            || c != p->timeout || d != p->which) return ow_reject(p);
        break;
    case 2:
        if (sequence != 1 || a != p->which || b || c || d) return ow_reject(p);
        break;
    case 3: break;
    case 4:
        if (sequence != 1 || !a || a > 4095 || (b != 1 && b != 2) || c || d) return ow_reject(p);
        p->capture_errno = a; p->capture_phase = b; break;
    case 5: case 7: {
        if ((kind == 5 && !p->seen[4]) || (kind == 7 && p->read_eof)) return ow_reject(p);
        unsigned int index = (unsigned int)d;
        uint64_t actual_request = kind == 7 ? d >> 32 : a;
        if (a < 1 || a > 5 || actual_request < 1 || actual_request > 5
            || (kind == 7 && actual_request > a) || index < 1 || index > 3
            || index != (kind == 5 ? p->writes : p->reads) + 1) return ow_reject(p);
        if (kind == 5 && d != index) return ow_reject(p);
        if (b == OW_SAFE) {
            if (!c || c > 4095 || !ow_zero(f + 80, 8)) return ow_reject(p);
        } else if (b > 5 || (kind == 7 && b > actual_request) || c
            || !ow_zero(f + 80 + (size_t)b, 8 - (size_t)b)) return ow_reject(p);
        if (kind == 5) {
            if (a != (p->which == 8 && index == 2 ? 3u : 4u)
                || (p->which == 8 ? index == 1 ? b != 1 : index != 2 || b != OW_SAFE || c != EIO
                    : index != 1 || b != (p->which == 16 ? 0u : p->which == 9 || p->which == 10 ? 5u : 4u)))
                return ow_reject(p);
            p->write_count[p->writes] = b;
            p->writes++; p->report_time = at;
            if (b != OW_SAFE) {
                if (p->report_bytes + b > 8) return ow_reject(p);
                memcpy(p->report_raw + p->report_bytes, f + 80, (size_t)b); p->report_bytes += b;
            }
        } else {
            p->read_count[p->reads] = b; p->read_request[p->reads] = actual_request;
            p->reads++; if (!b) p->read_eof = 1;
            if (b != OW_SAFE) {
                if (p->read_bytes + b > 8) return ow_reject(p);
                memcpy(p->read_raw + p->read_bytes, f + 80, (size_t)b); p->read_bytes += b;
            }
        }
        break;
    }
    case 6:
        if (!p->seen[5] || a > 255 || b || c || d
            || (ow_holding(p->which) && !p->seen[14])) return ow_reject(p);
        p->exit_request = a; p->exit_time = at; break;
    case 8:
        if (a < 1 || a > 10 || b < p->origin || c < b || c > at || d != p->timeout
            || (ow_timeout_case(p->which) && c < b + d)) return ow_reject(p);
        p->first = a; p->entry = b; p->stopped = c; break;
    case 9:
        if ((a != CLD_EXITED && a != CLD_KILLED && a != CLD_DUMPED)
            || b > (a == CLD_EXITED ? 255u : 64u) || (a != CLD_EXITED && !b)
            || c != 1 || d != 1) return ow_reject(p);
        p->root_status = a == CLD_EXITED ? b : 256 + b; break;
    case 10:
        if (!p->seen[9] || a != 10 || b != 1 || c != 1 || d) return ow_reject(p);
        break;
    case 11:
        if (!p->seen[10] || !p->seen[8] || c > 65536 || d > 65536) return ow_reject(p);
        p->output[0] = a; p->output[1] = b; p->output[2] = c; p->output[3] = d; break;
    case 12:
        if (!p->seen[11] || a > 255 || b > 320 || c != 1 || d > 31
            || !(d & 1) || !(d & 2) || b != p->root_status
            || ((d & 4) && (p->output[2] || p->output[3]))
            || (p->which == 11 ? (d & 24) != 24 : (d & 16) != 0)
            || f[80] < 1 || f[80] > 10 || !ow_zero(f + 81, 7)) return ow_reject(p);
        p->helper_result = a; p->flags = d; p->final = f[80]; break;
    case 13:
        if (sequence != 2 || !p->seen[8] || a != p->origin || at != b
            || b < p->stopped || b >= p->origin + 8000 || c != p->stopped || d) return ow_reject(p);
        p->release = b; break;
    case 14:
        if (!p->seen[5] || !p->seen[13] || a != p->release || b != p->stopped
            || c != 96 || d || at < a) return ow_reject(p);
        p->ack_time = at; break;
    case 15:
        if (p->which != 11 || !p->seen[8] || a > 511 || b != 9 || c != 1
            || d != 11 || at < p->stopped + 1000) return ow_reject(p);
        p->kill_time = at; break;
    case 16:
        if (p->which != 12 || a != 2 || b || c != OW_SAFE || d != 11) return ow_reject(p);
        break;
    default: return ow_reject(p);
    }
    p->seq[role] = sequence; p->last[role] = at; p->count[role]++; p->seen[kind]++;
    return 0;
}
static int ow_process(OwParser *p, OwWitness *w, unsigned int role) {
    if (w->overflow || w->size > (role == 0 ? 192u : role == 1 ? 1056u : 480u)) return ow_reject(p);
    while (w->parsed + 96 <= w->size) {
        int result = ow_parse(p, w->data + w->parsed, 96, role);
        if (result) return result;
        w->parsed += 96;
    }
    return p->invalid ? -1 : 0;
}
static int ow_finalize(OwParser *p, const OwWitness w[3]) {
    if (p->invalid) return 0;
    size_t total = 0;
    for (int i = 0; i < 3; i++) {
        total += w[i].size;
        if (w[i].overflow || w[i].size % 96 || w[i].parsed != w[i].size) return !ow_reject(p);
    }
    if (total > 1728 || !p->seen[1] || !p->seen[2] || !p->seen[3]
        || !p->seen[8] || !p->seen[9] || !p->seen[10] || !p->seen[11] || !p->seen[12]
        || (!p->read_eof && p->which != 11)) { ow_reject(p); return 0; }
    if (p->which == 1) {
        if (w[2].size || p->root_status != 7 || p->read_bytes) { ow_reject(p); return 0; }
    } else {
        uint64_t expected = p->which == 16 ? 0 : p->which == 8 ? 1 : p->which == 9 || p->which == 10 ? 5 : 4;
        if (!p->seen[4] || !p->seen[5] || !p->seen[6] || p->report_bytes != expected
            || p->read_bytes != expected || memcmp(p->read_raw, p->report_raw, (size_t)expected)
            || p->exit_request != (p->which >= 13 && p->which <= 15 ? 126u : 127u)
            || p->root_status != p->exit_request
            || p->capture_phase != (p->which >= 13 && p->which <= 15 ? 2u : 1u)
            || p->capture_errno != (p->capture_phase == 2 ? 22u : p->which == 3 || p->which == 5 || p->which == 7 ? 13u : 2u))
            { ow_reject(p); return 0; }
        /* A partial byte is never decoded as a complete errno. */
        if (expected >= 4 && ow_u32(p->report_raw) != p->capture_errno) { ow_reject(p); return 0; }
    }
    if (ow_holding(p->which)) {
        if (!p->seen[13] || !p->seen[14] || p->first != (ow_timeout_case(p->which) ? 3u : 2u)
            || p->report_time > p->stopped || p->ack_time > p->exit_time
            || (p->which != 11 && p->release - p->stopped >= 250)
            || (ow_timeout_case(p->which) && p->report_time >= p->entry + p->timeout))
            { ow_reject(p); return 0; }
    } else if (p->seen[13] || p->seen[14]) { ow_reject(p); return 0; }
    if ((p->which == 11) != !!p->seen[15] || (p->which == 12) != !!p->seen[16])
        { ow_reject(p); return 0; }
    if ((p->which == 9 && (p->reads != 2 || p->read_count[0] != 5 || p->read_request[0] != 5))
        || (p->which == 10 && (p->reads != 3 || p->read_count[0] != 4 || p->read_count[1] != 1
            || p->read_request[0] != 4 || p->read_request[1] != 5 || p->read_request[2] != 5))
        || (p->which == 8 && p->writes != 2)) { ow_reject(p); return 0; }
    return 1;
}
/* Timeouts only latch failure. They are not inputs to the ownership predicate. */
static int ow_complete(int helper_reaped, int echild, const int eof[3]) {
    return helper_reaped && echild && eof[0] && eof[1] && eof[2];
}
static int ow_deadline(uint64_t origin, uint64_t now) { return now >= origin + 9000; }
/* Post-close observation is a conservative upper bound on completion, not the
 * instant of a kernel write. A pre-write frame timestamp alone cannot qualify. */
static int ow_release_timely(uint64_t origin, uint64_t base, uint64_t sample, uint64_t completed) {
    return origin && origin <= OW_SAFE - 8000 && base >= origin && base <= OW_SAFE
        && sample >= base && sample <= OW_SAFE && completed >= sample && completed <= OW_SAFE
        && completed - base < 250 && completed < origin + 8000;
}
/* Do not inherit SIG_IGN/SA_NOCLDWAIT: direct consuming waits are mandatory. */
static int ow_prepare_signals(void) {
    struct sigaction child = {0};
    child.sa_handler = SIG_DFL;
    child.sa_flags = 0;
    if (sigemptyset(&child.sa_mask) || sigaction(SIGCHLD, &child, NULL)) return -1;
    return signal(SIGPIPE, SIG_IGN) == SIG_ERR ? -1 : 0;
}

/* Synthetic fixtures use the SAME streaming parser/finalizer as the runtime.
 * Static synthetic identities, byte arrays and times: no FS, procfs or fork. */
typedef struct { unsigned char f[18][96]; unsigned int n, role[18]; } OwSynthetic;
static void ow_synthetic_init(OwParser *p, unsigned int which) {
    memset(p, 0, sizeof(*p)); p->which = which; p->origin = 10000;
    p->timeout = ow_timeout_case(which) ? 1000 : 86400000;
    p->identity[0] = (OwIdentity){101, 1001}; p->identity[1] = (OwIdentity){102, 1002};
}
static void ow_synth_add(OwSynthetic *s, unsigned int role, unsigned int kind,
    unsigned int which, uint64_t at, uint64_t a, uint64_t b, uint64_t c, uint64_t d) {
    unsigned int seq = 1;
    for (unsigned int i = 0; i < s->n; i++) if (s->role[i] == role) seq++;
    OwIdentity ids[3] = {{101,1001},{102,1002},{103,1003}};
    s->role[s->n] = role;
    ow_frame(s->f[s->n++], role, kind, which, seq, ids[role],
        ids[kind == 1 ? 0 : kind == 2 ? 1 : 2], at, a, b, c, d);
}
static void ow_synthetic(OwSynthetic *s, unsigned int which) {
    memset(s, 0, sizeof(*s));
    uint64_t timeout = ow_timeout_case(which) ? 1000 : 86400000;
    uint64_t stopped = ow_timeout_case(which) ? 11010 : 10030;
    uint64_t released = which == 11 ? stopped + 3010 : stopped + 10;
    uint64_t end = ow_holding(which) ? released + 10 : 10050;
    unsigned int status = which == 1 ? 7 : which >= 13 && which <= 15 ? 126 : 127;
    unsigned int err = which >= 13 && which <= 15 ? 22 : which == 3 || which == 5 || which == 7 ? 13 : 2;
    unsigned int bytes = which == 1 || which == 16 ? 0 : which == 8 ? 1 : which == 9 || which == 10 ? 5 : 4;
    ow_synth_add(s, 0, 1, which, 10000, 10000, 18000, timeout, which);
    ow_synth_add(s, 1, 2, which, 10001, which, 0, 0, 0);
    ow_synth_add(s, 1, 3, which, 10002, 1, 0, 0, 0);
    if (which != 1) {
        ow_synth_add(s, 2, 4, which, 10010, err, which >= 13 && which <= 15 ? 2 : 1, 0, 0);
        ow_synth_add(s, 2, 5, which, 10020, 4, bytes, 0, 1);
        if (bytes) { s->f[s->n - 1][80] = (unsigned char)err; if (bytes == 5) s->f[s->n - 1][84] = 0xa5; }
        if (which == 8) ow_synth_add(s, 2, 5, which, 10021, 3, OW_SAFE, EIO, 2);
    }
    ow_synth_add(s, 1, 8, which, stopped, ow_holding(which) ? ow_timeout_case(which) ? 3 : 2 : 1, 10010, stopped, timeout);
    if (which == 11) ow_synth_add(s, 1, 15, which, stopped + 1000, 20, 9, 1, 11);
    if (ow_holding(which)) {
        ow_synth_add(s, 0, 13, which, released, 10000, released, stopped, 0);
        ow_synth_add(s, 2, 14, which, released + 1, released, stopped, 96, 0);
    }
    if (which != 1) ow_synth_add(s, 2, 6, which, end, status, 0, 0, 0);
    if (bytes) {
        unsigned int first = which == 10 ? 4 : bytes;
        ow_synth_add(s, 1, 7, which, end + 1, 5, first, 0, ((uint64_t)(which == 10 ? 4 : 5) << 32) | 1);
        s->f[s->n - 1][80] = (unsigned char)err;
        if (first == 5) s->f[s->n - 1][84] = 0xa5;
        if (which == 10) {
            ow_synth_add(s, 1, 7, which, end + 2, 5, 1, 0, (UINT64_C(5) << 32) | 2);
            s->f[s->n - 1][80] = 0xa5;
        }
    }
    ow_synth_add(s, 1, 7, which, end + 3, 5, 0, 0,
        (UINT64_C(5) << 32) | (which == 10 ? 3u : bytes ? 2u : 1u));
    ow_synth_add(s, 1, 9, which, end + 4, CLD_EXITED, status, 1, 1);
    ow_synth_add(s, 1, 10, which, end + 5, 10, 1, 1, 0);
    if (which == 12) ow_synth_add(s, 1, 16, which, end + 6, 2, 0, OW_SAFE, 11);
    ow_synth_add(s, 1, 11, which, end + 1006, 0, 0, 0, 0);
    ow_synth_add(s, 1, 12, which, end + 1007, 0, status, 1, which == 11 ? 31 : which == 12 ? 11 : 15);
    s->f[s->n - 1][80] = which == 12 ? 9 : which == 1 || which == 16 ? 1 : 8;
}
static int ow_synthetic_run(const OwSynthetic *s, unsigned int which) {
    OwParser p; OwWitness w[3] = {0}; ow_synthetic_init(&p, which);
    for (unsigned int i = 0; i < s->n; i++) {
        unsigned int r = s->role[i]; if (r > 2 || w[r].size + 96 > sizeof(w[r].data)) return 0;
        memcpy(w[r].data + w[r].size, s->f[i], 96); w[r].size += 96;
        /* Stream scheduling may be arbitrary; cached root registration governs. */
        for (unsigned int role = 0; role < 3; role++) if (ow_process(&p, &w[role], role) < 0) return 0;
    }
    return ow_finalize(&p, w);
}
/* Component-only regression fixtures. Shift every post-stop observation and
 * embedded release/ack time together; no unrelated grammar defect is added. */
static void ow_synthetic_stop_at(OwSynthetic *s, uint64_t stopped) {
    uint64_t previous = 0;
    for (unsigned int i = 0; i < s->n; i++)
        if (s->f[i][6] == 8) previous = ow_u64(s->f[i] + 64);
    for (unsigned int i = 0; i < s->n; i++) {
        unsigned char *f = s->f[i];
        uint64_t at = ow_u64(f + 40);
        if (at >= previous) ow_put64(f + 40, stopped + at - previous);
        if (f[6] == 8) ow_put64(f + 64, stopped);
        else if (f[6] == 13) {
            ow_put64(f + 56, stopped + ow_u64(f + 56) - previous);
            ow_put64(f + 64, stopped);
        } else if (f[6] == 14) {
            ow_put64(f + 48, stopped + ow_u64(f + 48) - previous);
            ow_put64(f + 56, stopped);
        }
    }
}
static unsigned char *ow_synthetic_kind(OwSynthetic *s, unsigned int kind) {
    for (unsigned int i = 0; i < s->n; i++) if (s->f[i][6] == kind) return s->f[i];
    return NULL; /* Only fixed fixture kinds are requested by the controls. */
}
static int ow_synthetic_omit(OwSynthetic *s, unsigned int kind) {
    for (unsigned int i = 0; i < s->n; i++) {
        if (s->f[i][6] != kind || (kind == 7 && ow_u64(s->f[i] + 56))) continue;
        memmove(s->f + i, s->f + i + 1, (s->n - i - 1) * sizeof(s->f[0]));
        memmove(s->role + i, s->role + i + 1, (s->n - i - 1) * sizeof(s->role[0]));
        s->n--;
        unsigned int sequence[3] = {0};
        for (unsigned int j = 0; j < s->n; j++) ow_put32(s->f[j] + 8, ++sequence[s->role[j]]);
        return 1;
    }
    return 0;
}
/* Approved real no-fork kernel-disposition component control, NOT a child-wait
 * control. Both original dispositions are restored, without short circuit. */
static int ow_signal_control(int no_child_wait) {
    struct sigaction original_child, original_pipe, seeded = {0}, observed;
    if (sigaction(SIGCHLD, NULL, &original_child) || sigaction(SIGPIPE, NULL, &original_pipe)) return 0;
    seeded.sa_handler = no_child_wait ? SIG_DFL : SIG_IGN;
    seeded.sa_flags = no_child_wait ? SA_NOCLDWAIT : 0;
    int good = !sigemptyset(&seeded.sa_mask) && !sigaddset(&seeded.sa_mask, SIGUSR1);
    if (good) good = !sigaction(SIGCHLD, &seeded, NULL);
    if (good) good = !ow_prepare_signals();
    if (good) good = !sigaction(SIGCHLD, NULL, &observed);
    if (good) {
        good = observed.sa_handler == SIG_DFL && !(observed.sa_flags & SA_NOCLDWAIT);
        for (int number = 1; number <= 64; number++)
            if (sigismember(&observed.sa_mask, number) != 0) good = 0;
    }
    int child_restored = sigaction(SIGCHLD, &original_child, NULL);
    int pipe_restored = sigaction(SIGPIPE, &original_pipe, NULL);
    return good && !child_restored && !pipe_restored;
}
static int ow_selftest(void) {
    unsigned int passed = 0, failed = 0;
#define OW_CHECK(x) do { if (x) passed++; else failed++; } while (0)
    OwSynthetic valid, altered;
    for (unsigned int which = 1; which <= 16; which++) {
        ow_synthetic(&valid, which); OW_CHECK(ow_synthetic_run(&valid, which));
        for (unsigned int i = 0; i < valid.n; i++) {
            /* Single-field changes, across every kind including optional seams. */
            static const unsigned int fields[] = {0,4,5,6,7,8,12,16,20,24,32,40,88};
            for (unsigned int j = 0; j < sizeof(fields)/sizeof(fields[0]); j++) {
                altered = valid;
                unsigned int field = fields[j];
                if (field == 6) altered.f[i][field] = 255;
                else if (field == 40) memset(altered.f[i] + 40, 0, 8);
                else altered.f[i][field] ^= field == 5 ? 3 : 0x80;
                OW_CHECK(!ow_synthetic_run(&altered, which));
            }
            altered = valid; altered.f[i][87] = 1;
            OW_CHECK(!ow_synthetic_run(&altered, which));
            for (unsigned int field = 48; field <= 72; field += 8) {
                if (!ow_u64(valid.f[i] + field)) {
                    unsigned int k = valid.f[i][6];
                    /* OUTPUT's zero totals/relay sizes are legitimately variable.
                     * RELEASE/FINISH/WAIT and error counts have semantic ranges. */
                    if (k == 11 || k == 5 || k == 7 || k == 9 || k == 12 || k == 15) continue;
                    altered = valid; ow_put64(altered.f[i] + field, 1);
                    OW_CHECK(!ow_synthetic_run(&altered, which));
                }
            }
            for (unsigned int previous = i; previous > 0; previous--) {
                if (valid.role[previous - 1] != valid.role[i]) continue;
                altered = valid; ow_put64(altered.f[i] + 40, ow_u64(valid.f[previous - 1] + 40) - 1);
                OW_CHECK(!ow_synthetic_run(&altered, which)); break;
            }
        }
        altered = valid; altered.n--; OW_CHECK(!ow_synthetic_run(&altered, which));
        altered = valid; memcpy(altered.f[altered.n], altered.f[altered.n - 1], 96);
        altered.role[altered.n] = altered.role[altered.n - 1]; altered.n++;
        OW_CHECK(!ow_synthetic_run(&altered, which));
    }
    /* Buffer root publication ahead of H's registration; never invent R. */
    ow_synthetic(&valid, 4);
    OwParser p; OwWitness w[3] = {0}; ow_synthetic_init(&p, 4);
    for (unsigned int i = 0; i < valid.n; i++) {
        unsigned int r = valid.role[i];
        memcpy(w[r].data + w[r].size, valid.f[i], 96); w[r].size += 96;
    }
    OW_CHECK(ow_process(&p, &w[2], 2) == 1 && !p.invalid && !p.identity[2].pid);
    /* Outer RELEASE must wait for FIRST_STOP; stream each outer record separately. */
    w[0].size = 96; OW_CHECK(ow_process(&p, &w[0], 0) == 0);
    OW_CHECK(ow_process(&p, &w[1], 1) == 0);
    w[0].size = 192; OW_CHECK(ow_process(&p, &w[0], 0) == 0);
    OW_CHECK(ow_process(&p, &w[2], 2) == 0 && ow_finalize(&p, w));
    OW_CHECK(p.first == 2 && p.final == 8); /* final does not replace first-stop */
    OwWitness broken[3]; memcpy(broken, w, sizeof(w)); broken[2].size--;
    OW_CHECK(!ow_finalize(&p, broken));
    ow_synthetic_init(&p, 4); w[1].overflow = 1; OW_CHECK(ow_process(&p, &w[1], 1) < 0);
    ow_synthetic_init(&p, 4); OW_CHECK(ow_parse(&p, valid.f[0], 95, 0) < 0);
    ow_synthetic_init(&p, 4); w[1].overflow = 0; w[1].size = 1057;
    OW_CHECK(ow_process(&p, &w[1], 1) < 0);
    ow_synthetic_init(&p, 4); w[2].size = 481;
    OW_CHECK(ow_process(&p, &w[2], 2) < 0);
    for (unsigned int mask = 0; mask < 32; mask++) {
        int eof[3] = {!!(mask & 4), !!(mask & 8), !!(mask & 16)};
        OW_CHECK(ow_complete(!!(mask & 1), !!(mask & 2), eof) == (mask == 31));
        OW_CHECK(ow_deadline(10000, 19000)); /* independently cannot complete */
    }
    ow_synthetic(&valid, 8); OW_CHECK(ow_synthetic_run(&valid, 8));
    /* These names identify independently reproducible SPEC regressions. */
#define OW_NAMED(name, x) do { if (x) passed++; else { failed++; fprintf(stderr, "owner regression: %s\n", name); } } while (0)
    static const struct {
        unsigned int which;
        const char *early, *boundary, *before_report, *late_report;
    } timeout_controls[] = {
        {6, "timeout-6-early-stop", "timeout-6-equality", "timeout-6-report-before-deadline", "timeout-6-report-at-deadline"},
        {7, "timeout-7-early-stop", "timeout-7-equality", "timeout-7-report-before-deadline", "timeout-7-report-at-deadline"},
        {14, "timeout-14-early-stop", "timeout-14-equality", "timeout-14-report-before-deadline", "timeout-14-report-at-deadline"}
    };
    for (unsigned int i = 0; i < sizeof(timeout_controls)/sizeof(timeout_controls[0]); i++) {
        unsigned int which = timeout_controls[i].which;
        ow_synthetic(&valid, which);
        uint64_t deadline = ow_u64(ow_synthetic_kind(&valid, 8) + 56) + 1000;
        altered = valid; ow_synthetic_stop_at(&altered, deadline - 1);
        OW_NAMED(timeout_controls[i].early, !ow_synthetic_run(&altered, which));
        altered = valid; ow_synthetic_stop_at(&altered, deadline);
        OW_NAMED(timeout_controls[i].boundary, ow_synthetic_run(&altered, which));
        ow_put64(ow_synthetic_kind(&altered, 5) + 40, deadline - 1);
        OW_NAMED(timeout_controls[i].before_report, ow_synthetic_run(&altered, which));
        ow_put64(ow_synthetic_kind(&altered, 5) + 40, deadline);
        OW_NAMED(timeout_controls[i].late_report, !ow_synthetic_run(&altered, which));
    }
    ow_synthetic(&valid, 12);
    OW_NAMED("hidden-eof-zero-relay-not-drained", ow_synthetic_run(&valid, 12));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 11) + 64, 65537);
    OW_NAMED("stdout-relay-over-cap", !ow_synthetic_run(&altered, 12));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 11) + 72, 65537);
    OW_NAMED("stderr-relay-over-cap", !ow_synthetic_run(&altered, 12));
    ow_synthetic(&valid, 1);
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 11) + 64, 1);
    OW_NAMED("stdout-nonempty-but-drained", !ow_synthetic_run(&altered, 1));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 11) + 72, 1);
    OW_NAMED("stderr-nonempty-but-drained", !ow_synthetic_run(&altered, 1));
    ow_synthetic(&valid, 11);
    OW_NAMED("late-cleanup-both-flags", ow_synthetic_run(&valid, 11));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 12) + 72, 15);
    OW_NAMED("late-cleanup-missing-cleanup-flag", !ow_synthetic_run(&altered, 11));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 12) + 72, 23);
    OW_NAMED("late-cleanup-missing-terminal-flag", !ow_synthetic_run(&altered, 11));
    ow_synthetic(&valid, 4);
    ow_put64(ow_synthetic_kind(&valid, 12) + 72, 31);
    OW_NAMED("ordinary-unexpected-cleanup-flag", !ow_synthetic_run(&valid, 4));
    ow_synthetic(&valid, 11);
    OW_NAMED("quality-case11-intact", ow_synthetic_run(&valid, 11));
    OW_NAMED("quality-case11-omit-exec-eof", ow_synthetic_omit(&valid, 7) && ow_synthetic_run(&valid, 11));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 7) + 56, 3);
    OW_NAMED("quality-case11-no-eof-incomplete-read", !ow_synthetic_run(&altered, 11));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 5) + 56, 3);
    OW_NAMED("quality-case11-no-eof-incomplete-report", !ow_synthetic_run(&altered, 11));
    altered = valid; ow_synthetic_kind(&altered, 7)[80] ^= 1;
    OW_NAMED("quality-case11-no-eof-wire-mismatch", !ow_synthetic_run(&altered, 11));
    altered = valid;
    ow_put64(ow_synthetic_kind(&altered, 9) + 56, 126);
    ow_put64(ow_synthetic_kind(&altered, 12) + 56, 126);
    OW_NAMED("quality-case11-no-eof-wrong-status", !ow_synthetic_run(&altered, 11));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 12) + 72, 15);
    OW_NAMED("quality-case11-no-eof-missing-cleanup", !ow_synthetic_run(&altered, 11));
    altered = valid; ow_put64(ow_synthetic_kind(&altered, 12) + 72, 23);
    OW_NAMED("quality-case11-no-eof-missing-terminal", !ow_synthetic_run(&altered, 11));
    altered = valid;
    OW_NAMED("quality-case11-no-eof-missing-ack", ow_synthetic_omit(&altered, 14) && !ow_synthetic_run(&altered, 11));
    static const char *const no_eof_names[16] = {
        "quality-case1-missing-exec-eof", "quality-case2-missing-exec-eof",
        "quality-case3-missing-exec-eof", "quality-case4-missing-exec-eof",
        "quality-case5-missing-exec-eof", "quality-case6-missing-exec-eof",
        "quality-case7-missing-exec-eof", "quality-case8-missing-exec-eof",
        "quality-case9-missing-exec-eof", "quality-case10-missing-exec-eof",
        "unused-case11", "quality-case12-missing-exec-eof",
        "quality-case13-missing-exec-eof", "quality-case14-missing-exec-eof",
        "quality-case15-missing-exec-eof", "quality-case16-missing-exec-eof"
    };
    for (unsigned int which = 1; which <= 16; which++) {
        if (which == 11) continue;
        ow_synthetic(&altered, which);
        OW_NAMED(no_eof_names[which - 1], ow_synthetic_omit(&altered, 7) && !ow_synthetic_run(&altered, which));
    }
    /* Synthetic clock fixtures, NOT measured write/close pauses. */
    static const struct { uint64_t base; const char *name[8]; } completion_controls[] = {
        {10030, {"quality-ordinary-sample-write-gap", "quality-ordinary-write-close-gap",
            "quality-ordinary-completion-249", "quality-ordinary-completion-250",
            "quality-ordinary-completion-zero", "quality-ordinary-completion-backward",
            "quality-ordinary-sample-before-base", "quality-ordinary-sample-zero"}},
        {13030, {"quality-case11-sample-write-gap", "quality-case11-write-close-gap",
            "quality-case11-completion-249", "quality-case11-completion-250",
            "quality-case11-completion-zero", "quality-case11-completion-backward",
            "quality-case11-sample-before-base", "quality-case11-sample-zero"}}
    };
    for (unsigned int i = 0; i < sizeof(completion_controls)/sizeof(completion_controls[0]); i++) {
        uint64_t base = completion_controls[i].base;
        OW_NAMED(completion_controls[i].name[0], !ow_release_timely(10000, base, base + 10, base + 300));
        OW_NAMED(completion_controls[i].name[1], !ow_release_timely(10000, base, base + 10, base + 300));
        OW_NAMED(completion_controls[i].name[2], ow_release_timely(10000, base, base + 10, base + 249));
        OW_NAMED(completion_controls[i].name[3], !ow_release_timely(10000, base, base + 10, base + 250));
        OW_NAMED(completion_controls[i].name[4], !ow_release_timely(10000, base, base + 10, 0));
        OW_NAMED(completion_controls[i].name[5], !ow_release_timely(10000, base, base + 10, base + 9));
        OW_NAMED(completion_controls[i].name[6], !ow_release_timely(10000, base, base - 1, base + 10));
        OW_NAMED(completion_controls[i].name[7], !ow_release_timely(10000, base, 0, base + 10));
    }
    OW_NAMED("quality-completion-over-safe", !ow_release_timely(10000, 10030, 10040, OW_SAFE + 1));
    OW_NAMED("quality-completion-base-zero", !ow_release_timely(10000, 0, 10, 20));
    OW_NAMED("quality-completion-origin-zero", !ow_release_timely(0, 10030, 10040, 10041));
    OW_NAMED("quality-completion-at-expiry", !ow_release_timely(10000, 17900, 17910, 18000));
    OW_NAMED("quality-completion-before-expiry", ow_release_timely(10000, 17900, 17910, 17999));
    OW_NAMED("quality-completion-equals-sample-base", ow_release_timely(10000, 10030, 10030, 10030));
#undef OW_NAMED
    unsigned int synthetic_passed = passed, synthetic_failed = failed, signal_passed = 0, signal_failed = 0;
    if (ow_signal_control(0)) signal_passed++;
    else { signal_failed++; fprintf(stderr, "owner regression: quality-sigchld-ignored-reset\n"); }
    if (ow_signal_control(1)) signal_passed++;
    else { signal_failed++; fprintf(stderr, "owner regression: quality-sigchld-nocldwait-reset\n"); }
    passed += signal_passed; failed += signal_failed;
    printf("{\"passed\":%u,\"failed\":%u,\"forked\":false,"
        "\"syntheticPassed\":%u,\"syntheticFailed\":%u,\"signalPassed\":%u,\"signalFailed\":%u}\n",
        passed, failed, synthetic_passed, synthetic_failed, signal_passed, signal_failed);
#undef OW_CHECK
    return failed ? 70 : 0;
}

/* Runtime below is deliberately dormant in the foundation execution batch. */
static int ow_live(pid_t pid, OwIdentity *out) {
    char path[64], bytes[4096];
    int n = snprintf(path, sizeof(path), "/proc/%ld/stat", (long)pid);
    if (n < 1 || (size_t)n >= sizeof(path)) return -1;
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -1;
    ssize_t count = driver_read(fd, (unsigned char *)bytes, sizeof(bytes) - 1); close(fd);
    if (count <= 0 || count == (ssize_t)sizeof(bytes) - 1) return -1;
    bytes[count] = 0; char *p = strrchr(bytes, ')');
    if (!p || p[1] != ' ') return -1;
    p += 2;
    for (unsigned int i = 0; i < 19; i++) { p = strchr(p, ' '); if (!p) return -1; p++; }
    char *end; errno = 0; unsigned long long start = strtoull(p, &end, 10);
    if (errno || end == p || *end != ' ') return -1;
    *out = (OwIdentity){ (uint32_t)pid, start }; return ow_id_valid(*out) ? 0 : -1;
}
static int ow_private_fd(int fd, int fifo) {
    struct stat st;
    return fd < 0 || fstat(fd, &st) || st.st_uid != getuid() || st.st_nlink != 1
        || (st.st_mode & 07777) != 0600 || (fifo ? !S_ISFIFO(st.st_mode) : !S_ISREG(st.st_mode)) ? -1 : 0;
}
static void ow_fail(OwRun *r, int reason) { if (!r->failure) r->failure = reason; }
static int ow_new_file(const char *name) {
    int fd = open(name, O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (ow_private_fd(fd, 0)) { if (fd >= 0) close(fd); return -1; } return fd;
}
static void ow_append(OwRun *r, OwWitness *w, const unsigned char *data, size_t size) {
    size_t available = sizeof(w->data) - w->size;
    if (available > OW_WITNESS - r->witness_total) available = OW_WITNESS - r->witness_total;
    size_t keep = size < available ? size : available;
    memcpy(w->data + w->size, data, keep); w->size += keep; r->witness_total += keep;
    if (keep != size) { w->overflow = 1; ow_fail(r, 1); }
}
static void ow_read_witness(OwRun *r, int fd, unsigned int role) {
    if (fd < 0) return;
    for (unsigned int i = 0; i < 4; i++) {
        unsigned char bytes[384]; ssize_t n = driver_read(fd, bytes, sizeof(bytes));
        if (n > 0) ow_append(r, &r->witness[role], bytes, (size_t)n);
        else { if (n < 0 && errno != EAGAIN) ow_fail(r, 2); break; }
    }
    /* Regular-file EOF is transient until the actual writer is retired. */
}
static void ow_drain(OwRun *r, unsigned int stream) {
    unsigned int channel = stream == 2 ? 4 : stream + 1;
    if (r->eof[stream]) return;
    for (unsigned int i = 0; i < 4; i++) {
        unsigned char bytes[2048];
        ssize_t n = driver_read(r->pipe[channel].read_end, bytes, sizeof(bytes));
        if (n > 0 && stream == 2) {
            int64_t observed = driver_now();
            if (observed <= 0) { r->receipt_observed_at = 0; ow_fail(r, 21); }
            else r->receipt_observed_at = (uint64_t)observed;
        }
        if (!n) { r->eof[stream] = 1; break; }
        if (n < 0) {
            if (errno != EAGAIN) { r->errors[stream] = errno; ow_fail(r, 3); }
            break;
        }
        unsigned char *dst = stream == 2 ? r->receipts : r->output[stream];
        size_t *used = stream == 2 ? &r->receipt_size : &r->output_size[stream];
        size_t cap = stream == 2 ? sizeof(r->receipts) : sizeof(r->output[0]);
        size_t keep = (size_t)n < cap - *used ? (size_t)n : cap - *used;
        memcpy(dst + *used, bytes, keep); *used += keep;
        if (stream < 2) r->output_total[stream] += (uint64_t)n;
        if (keep != (size_t)n) ow_fail(r, 4); /* Continue discarding until real EOF. */
    }
}
static int ow_exact_receipts(const OwRun *r, int expected) {
    /* Byte-whitelist independent of the production TS decoder. */
    char bytes[1024]; size_t n = 0;
    static const char ready[] = "{\"abi\":1,\"event\":\"ready\"}\n";
    memcpy(bytes, ready, sizeof(ready) - 1); n = sizeof(ready) - 1;
    if (expected == 1 || expected == 16) {
        int length = snprintf(bytes + n, sizeof(bytes) - n,
            "{\"abi\":1,\"event\":\"started\",\"pid\":%u}\n", r->parser.identity[2].pid);
        if (length < 0 || (size_t)length >= sizeof(bytes) - n) return 0;
        n += (size_t)length;
    }
    if (expected == 1 || expected == 2 || expected == 3 || expected == 15 || expected == 16) {
        int length = snprintf(bytes + n, sizeof(bytes) - n,
            "{\"abi\":1,\"event\":\"settled\",\"reason\":\"%s\",\"exitCode\":%u,\"signal\":null,"
            "\"reaped\":1,\"stdoutBytes\":0,\"stderrBytes\":0,\"quiescent\":true,\"drained\":true}\n",
            expected == 1 || expected == 16 ? "exit" : "exec", expected == 1 ? 7 : expected == 15 ? 126 : 127);
        if (length < 0 || (size_t)length >= sizeof(bytes) - n) return 0;
        n += (size_t)length;
    } else if (expected == 11) {
        static const char cleanup[] = "{\"abi\":1,\"event\":\"cleanup-failed\",\"reason\":\"stop\","
            "\"reaped\":0,\"remainingDirect\":null,\"quiescent\":false}\n";
        memcpy(bytes + n, cleanup, sizeof(cleanup) - 1); n += sizeof(cleanup) - 1;
    }
    return n == r->receipt_size && !memcmp(bytes, r->receipts, n);
}
static int ow_release(OwRun *r, uint64_t now) {
    OwParser *p = &r->parser;
    OwIdentity live;
    /* Only while gated and before any consuming outer wait for this identity. */
    if (ow_live((pid_t)p->identity[2].pid, &live) || !ow_same(live, p->identity[2])) return -1;
    ow_frame(r->release_frame, 0, 13, p->which, 2, p->identity[0], p->identity[2],
        now, p->origin, now, p->stopped, 0);
    if (ow_parse(p, r->release_frame, 96, 0)) return -1;
    ow_append(r, &r->witness[0], r->release_frame, 96);
    r->witness[0].parsed = r->witness[0].size;
    ssize_t n;
    int writer = r->fifo;
    do { n = write(writer, r->release_frame, 96); } while (n < 0 && errno == EINTR);
    r->fifo = -1; /* Never retry close, including EINTR with uncertain fd state. */
    int close_result = close(writer);
    int64_t completed = driver_now();
    if (n != 96 || close_result || completed <= 0) return -1;
    r->release_completed_at = (uint64_t)completed;
    uint64_t base = p->which == 11 ? r->cleanup_delivery : p->stopped;
    if (!ow_release_timely(p->origin, base, now, r->release_completed_at)) {
        ow_fail(r, 13); return -1; /* Release may aid recovery; ownership remains. */
    }
    return 0;
}
static int ow_report(OwRun *r, int witness_valid, int match) {
    char hex[2 * (OW_WITNESS + 4096 + 16384) + 1], report[65536];
    unsigned char all[OW_WITNESS + 4096 + 16384]; size_t offset = 0, lengths[6];
    for (unsigned int i = 0; i < 3; i++) {
        lengths[i] = r->witness[i].size;
        memcpy(all + offset, r->witness[i].data, lengths[i]); offset += lengths[i];
    }
    lengths[3] = r->receipt_size; memcpy(all + offset, r->receipts, lengths[3]); offset += lengths[3];
    for (unsigned int i = 0; i < 2; i++) {
        lengths[i + 4] = r->output_size[i]; memcpy(all + offset, r->output[i], lengths[i + 4]); offset += lengths[i + 4];
    }
    driver_hex_encode(all, offset, hex);
    int n = snprintf(report, sizeof(report),
        "{\"case\":%u,\"witnessValid\":%s,\"qualificationMatch\":%s,\"firstFailure\":%d,"
        "\"helperPid\":%u,\"helperStart\":%llu,\"rootPid\":%u,\"rootStart\":%llu,"
        "\"outerPid\":%u,\"outerStart\":%llu,\"origin\":%llu,\"releaseTime\":%llu,"
        "\"releaseCompletedAt\":%llu,\"cleanupObservedAt\":%llu,"
        "\"nativeStoppedAt\":%llu,\"firstReason\":%llu,\"finalReason\":%llu,"
        "\"helperReaped\":%s,\"nativeHelperWait\":%d,\"outerECHILD\":%s,\"adopted\":%d,"
        "\"eof\":[%d,%d,%d],\"errors\":[%d,%d,%d],\"backstop\":%s,"
        "\"outputCounts\":[%llu,%llu],\"rawLengths\":[%zu,%zu,%zu,%zu,%zu,%zu],\"rawHex\":\"%s\"}\n",
        r->parser.which, witness_valid ? "true" : "false", match ? "true" : "false", r->failure,
        r->parser.identity[1].pid, (unsigned long long)r->parser.identity[1].start,
        r->parser.identity[2].pid, (unsigned long long)r->parser.identity[2].start,
        r->parser.identity[0].pid, (unsigned long long)r->parser.identity[0].start,
        (unsigned long long)r->parser.origin, (unsigned long long)r->parser.release,
        (unsigned long long)r->release_completed_at, (unsigned long long)r->cleanup_delivery,
        (unsigned long long)r->parser.stopped, (unsigned long long)r->parser.first, (unsigned long long)r->parser.final,
        r->helper_reaped ? "true" : "false", r->helper_status, r->echild ? "true" : "false", r->adopted,
        r->eof[0], r->eof[1], r->eof[2], r->errors[0], r->errors[1], r->errors[2], r->backstop ? "true" : "false",
        (unsigned long long)r->output_total[0], (unsigned long long)r->output_total[1],
        lengths[0], lengths[1], lengths[2], lengths[3], lengths[4], lengths[5], hex);
    if (n < 0 || (size_t)n >= sizeof(report)) return 70;
    return driver_write_all(1, report, (size_t)n) ? 70 : match ? 0 : 1;
}
static int ow_runtime(unsigned int which, const char *helper, const char *fixture) {
    OwRun r; memset(&r, 0, sizeof(r)); r.fifo = r.helper_file = r.root_file = -1;
    for (unsigned int i = 0; i < 5; i++) r.pipe[i] = (DriverPipe){-1,-1};
    r.parser.which = which; r.parser.timeout = ow_timeout_case(which) ? 1000 : 86400000;
    struct stat st;
    if (lstat(".", &st) || !S_ISDIR(st.st_mode) || st.st_uid != getuid() || (st.st_mode & 07777) != 0700
        || !getcwd(r.cwd, sizeof(r.cwd)) || ow_live(getpid(), &r.parser.identity[0])) return 70;
    if (!lstat("collision.root-witness", &st) || errno != ENOENT
        || !lstat("missing-executable", &st) || errno != ENOENT) return 70;
    /* All private file/pipe/target preparation precedes the timed launch. */
    int launch = ow_new_file("collision.launch");
    r.helper_file = ow_new_file("collision.helper-witness");
    if (launch < 0 || r.helper_file < 0 || mkfifo("collision.release", 0600)) goto prefailed;
    r.fifo = open("collision.release", O_RDWR | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    if (ow_private_fd(r.fifo, 1) || fstat(r.fifo, &r.fifo_stat)) goto prefailed;
    char target[4096];
    if (which == 1) {
        if (strlen(fixture) >= sizeof(target)) goto prefailed;
        strcpy(target, fixture);
    } else {
        const char *name = which == 3 || which == 5 || which == 7 ? "denied-executable" : "missing-executable";
        if (!strcmp(name, "denied-executable")) {
            int fd = ow_new_file(name); if (fd < 0) goto prefailed; close(fd);
        }
        int n = snprintf(target, sizeof(target), "%s/%s", r.cwd, name);
        if (n < 0 || (size_t)n >= sizeof(target)) goto prefailed;
    }
    for (unsigned int i = 0; i < 5; i++) {
        int ends[2]; if (pipe2(ends, O_CLOEXEC)) goto prefailed;
        r.pipe[i] = (DriverPipe){ends[0],ends[1]};
    }
    for (unsigned int i = 1; i < 5; i++) if (i != 3 && driver_nonblock(r.pipe[i].read_end)) goto prefailed;
    int gate[2]; if (pipe2(gate, O_CLOEXEC)) goto prefailed;
    if (ow_prepare_signals() || prctl(PR_SET_CHILD_SUBREAPER, 1)) { close(gate[0]); close(gate[1]); goto prefailed; }
    char *argv[] = {(char *)helper, "--abi", "1", "--timeout-ms", ow_timeout_case(which) ? "1000" : "86400000",
        "--inactivity-ms", "0", "--", target, which == 1 ? "exit7" : NULL, NULL};
    int64_t clock = driver_now(); if (clock <= 0) { close(gate[0]); close(gate[1]); goto prefailed; }
    r.parser.origin = (uint64_t)clock;
    unsigned char frame[96];
    ow_frame(frame, 0, 1, which, 1, r.parser.identity[0], r.parser.identity[0], (uint64_t)clock,
        (uint64_t)clock, (uint64_t)clock + 8000, r.parser.timeout, which);
    if (ow_parse(&r.parser, frame, 96, 0) || driver_write_all(launch, frame, 96)) {
        close(gate[0]); close(gate[1]); goto prefailed;
    }
    close(launch); launch = -1;
    ow_append(&r, &r.witness[0], frame, 96); r.witness[0].parsed = 96;
    r.helper = fork();
    if (r.helper < 0) { close(gate[0]); close(gate[1]); goto prefailed; }
    if (!r.helper) {
        close(gate[1]); unsigned char go = 0;
        if (driver_read(gate[0], &go, 1) != 1 || go != 1) _exit(126);
        close(gate[0]);
        /* Duplicate sources above 4 first; bootstrap descriptors may occupy 0..4. */
        int source[5] = {r.pipe[0].read_end, r.pipe[1].write_end, r.pipe[2].write_end, r.pipe[3].read_end, r.pipe[4].write_end};
        for (unsigned int i = 0; i < 5; i++) { source[i] = fcntl(source[i], F_DUPFD_CLOEXEC, 5); if (source[i] < 0) _exit(126); }
        for (unsigned int i = 0; i < 5; i++) if (dup2(source[i], (int)i) < 0) _exit(126);
        if (syscall(SYS_close_range, 5u, ~0u, 0)) {
            struct rlimit lim; if (getrlimit(RLIMIT_NOFILE, &lim)) _exit(126);
            for (rlim_t fd = 5; fd < lim.rlim_cur; fd++) close((int)fd);
        }
        execv(helper, argv); _exit(127);
    }
    close(gate[0]);
    /* Direct child blocked in bootstrap: capture H before any consuming wait. */
    if (ow_live(r.helper, &r.parser.identity[1])) ow_fail(&r, 5);
    unsigned char go = 1;
    if (driver_write_all(gate[1], &go, 1)) ow_fail(&r, 6);
    close(gate[1]);
    for (unsigned int i = 0; i < 5; i++) {
        int *fd = i == 0 || i == 3 ? &r.pipe[i].read_end : &r.pipe[i].write_end;
        close(*fd); *fd = -1;
    }
    if (driver_write_all(r.pipe[0].write_end, "fixture\n", 8)) ow_fail(&r, 7);
    close(r.pipe[0].write_end); r.pipe[0].write_end = -1;
    for (;;) {
        uint64_t now = (uint64_t)driver_now();
        if (ow_deadline(r.parser.origin, now)) ow_fail(&r, 8);
        for (unsigned int i = 0; i < 3; i++) ow_drain(&r, i);
        ow_read_witness(&r, r.helper_file, 1);
        if (r.root_file < 0) {
            r.root_file = open("collision.root-witness", O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
            if (r.root_file >= 0 && ow_private_fd(r.root_file, 0)) { ow_fail(&r, 9); close(r.root_file); r.root_file = -1; }
            else if (r.root_file < 0 && errno != ENOENT) ow_fail(&r, 9);
        }
        ow_read_witness(&r, r.root_file, 2);
        if (ow_process(&r.parser, &r.witness[1], 1) < 0 || ow_process(&r.parser, &r.witness[2], 2) < 0) ow_fail(&r, 10);
        now = (uint64_t)driver_now();
        static const char ready[] = "{\"abi\":1,\"event\":\"ready\"}\n";
        if (!r.start_sent && r.receipt_size >= sizeof(ready) - 1
            && !memcmp(r.receipts, ready, sizeof(ready) - 1)) {
            if (driver_write_all(r.pipe[3].write_end, "START\n", 6)) ow_fail(&r, 11);
            r.start_sent = 1;
        }
        if (ow_holding(which) && r.parser.report_bytes == 4 && r.parser.seen[5]) {
            if (!ow_timeout_case(which) && !r.stop_sent) {
                if (driver_write_all(r.pipe[3].write_end, "STOP\n", 5)) ow_fail(&r, 12);
                r.stop_sent = 1;
            }
            if (which == 11 && !r.cleanup_delivery && ow_exact_receipts(&r, 11))
                r.cleanup_delivery = r.receipt_observed_at;
            int release_ready = which != 11 || (r.cleanup_delivery && r.parser.seen[15]
                && r.cleanup_delivery >= r.parser.stopped + 3000 && r.parser.kill_time <= r.cleanup_delivery);
            if (!r.parser.release && r.parser.seen[8] && release_ready) {
                if (ow_release(&r, now)) ow_fail(&r, 14);
            }
        }
        /* At most 64 consuming waits per turn. R identity already cached from H.
         * An adopted child is an escape even if it happens to be R. */
        for (unsigned int i = 0; i < 64; i++) {
            siginfo_t observed = {0};
            if (waitid(P_ALL, 0, &observed, WEXITED | WNOHANG | WNOWAIT)) {
                if (errno == ECHILD) { r.echild = 1; break; }
                if (errno == EINTR) continue;
                ow_fail(&r, 16); break;
            }
            if (!observed.si_pid) break;
            if (observed.si_pid == r.helper) {
                /* Retirement can win the publication race. Read the final H
                 * registration before consuming H; never reacquire R via proc. */
                ow_read_witness(&r, r.helper_file, 1);
                (void)ow_process(&r.parser, &r.witness[1], 1);
            } else {
                OwIdentity adopted_identity;
                if (ow_live(observed.si_pid, &adopted_identity)) ow_fail(&r, 20);
                ow_fail(&r, 15);
            }
            int status = 0; pid_t child = waitpid(observed.si_pid, &status, WNOHANG);
            if (child > 0) {
                if (child == r.helper) { r.helper_reaped = 1; r.helper_status = status; }
                else { r.adopted++; ow_fail(&r, 15); }
            } else if (!child) break;
            else if (errno == ECHILD) { r.echild = 1; break; }
            else if (errno != EINTR) { ow_fail(&r, 16); break; }
        }
        if (ow_complete(r.helper_reaped, r.echild, r.eof)) {
            /* Final regular-file reads only after retirement, including adoption. */
            if (r.root_file < 0) {
                r.root_file = open("collision.root-witness", O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
                if (r.root_file >= 0 && ow_private_fd(r.root_file, 0)) {
                    close(r.root_file); r.root_file = -1; ow_fail(&r, 9);
                } else if (r.root_file < 0 && errno != ENOENT) ow_fail(&r, 9);
            }
            ow_read_witness(&r, r.helper_file, 1); ow_read_witness(&r, r.root_file, 2);
            (void)ow_process(&r.parser, &r.witness[1], 1); (void)ow_process(&r.parser, &r.witness[2], 2);
            break;
        }
        if (now >= r.parser.origin + 10000) { r.backstop = 1; ow_fail(&r, 17); break; }
        if (r.failure && r.pipe[3].write_end >= 0) { close(r.pipe[3].write_end); r.pipe[3].write_end = -1; }
        struct pollfd events[3] = {{r.pipe[1].read_end,POLLIN,0},{r.pipe[2].read_end,POLLIN,0},{r.pipe[4].read_end,POLLIN,0}};
        if (poll(events, 3, 1) < 0 && errno != EINTR) ow_fail(&r, 18);
    }
    {
        int valid = ow_finalize(&r.parser, r.witness);
        if (which == 1 && r.root_file >= 0) valid = 0;
        int positive = which == 1 || which == 2 || which == 3 || which == 11 || which == 15 || which == 16;
        int native_exit = WIFEXITED(r.helper_status) ? WEXITSTATUS(r.helper_status) : -1;
        int expected_reason = which == 12 ? 9 : which == 8 || which == 9 || which == 10 ? 7
            : ow_holding(which) ? ow_timeout_case(which) ? 3 : 2 : which == 1 || which == 16 ? 1 : 8;
        int match = valid && !r.failure && !r.adopted && ow_complete(r.helper_reaped,r.echild,r.eof)
            && native_exit == (positive ? 0 : 70) && r.parser.helper_result == (uint64_t)native_exit
            && r.parser.final == (uint64_t)expected_reason && ow_exact_receipts(&r, (int)which)
            && !r.output_total[0] && !r.output_total[1] && !r.parser.output[0] && !r.parser.output[1]
            && (which == 12 ? !(r.parser.flags & 4) : !!(r.parser.flags & 4))
            && (!ow_holding(which) || ow_release_timely(r.parser.origin,
                which == 11 ? r.cleanup_delivery : r.parser.stopped, r.parser.release, r.release_completed_at))
            && (which != 11 || (r.cleanup_delivery && r.parser.last[1] < r.parser.origin + 7000));
        if (!valid) ow_fail(&r, 19);
        for (unsigned int i = 0; i < 5; i++) {
            if (r.pipe[i].read_end >= 0) close(r.pipe[i].read_end);
            if (r.pipe[i].write_end >= 0) close(r.pipe[i].write_end);
        }
        if (r.fifo >= 0) close(r.fifo);
        if (r.helper_file >= 0) close(r.helper_file);
        if (r.root_file >= 0) close(r.root_file);
        /* Preserve all regular files. FIFO unlink is allowed only after actual
         * ownership retirement and same-inode proof, never at the backstop. */
        if (ow_complete(r.helper_reaped,r.echild,r.eof) && !lstat("collision.release",&st)
            && st.st_dev == r.fifo_stat.st_dev && st.st_ino == r.fifo_stat.st_ino
            && S_ISFIFO(st.st_mode) && st.st_uid == getuid()) (void)unlink("collision.release");
        return ow_report(&r, valid, match);
    }
prefailed:
    if (launch >= 0) close(launch);
    if (r.fifo >= 0) close(r.fifo);
    if (r.helper_file >= 0) close(r.helper_file);
    for (unsigned int i = 0; i < 5; i++) {
        if (r.pipe[i].read_end >= 0) close(r.pipe[i].read_end);
        if (r.pipe[i].write_end >= 0) close(r.pipe[i].write_end);
    }
    return 70; /* No child was created on this path. Regular evidence retained. */
}
int main(int argc, char **argv) {
    if (argc == 2 && !strcmp(argv[1], "exec-collision-self-test")) return ow_selftest();
    /* Argument rejection precedes every file, procfs, clock, subreaper or fork. */
    if (argc != 5 || strcmp(argv[1], "exec-collision") || argv[3][0] != '/' || !argv[3][1]
        || argv[4][0] != '/' || !argv[4][1] || strlen(argv[3]) > 4095 || strlen(argv[4]) > 4095) return 70;
    unsigned int which = 0;
    for (unsigned int i = 0; i < 16; i++) if (!strcmp(argv[2], ow_cases[i])) which = i + 1;
    if (!which) return 70;
    return ow_runtime(which, argv[3], argv[4]);
}
