/*
 * AeroTUI — programmatic research example (C, POSIX).
 *
 * Drives the AeroTUI CLI to:
 *   1. get single-point data for a model,
 *   2. generate a polar and write it to a file,
 *   3. explore many configurations concurrently (a fork pool) with an estimate.
 *
 * The response shape is fixed and small, so JSON fields are pulled out with a
 * tiny scanner rather than a full parser (for real work, link a JSON library).
 *
 * Build & run:
 *   cc -O2 research_example.c -o research_example && ./research_example
 *   # from a source checkout (no installed binary):
 *   AEROTUI="bun run src/cli/index.ts" cc -O2 examples/c/research_example.c -o /tmp/re && /tmp/re
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/wait.h>

/* `aerotui` once installed; override with $AEROTUI for a checkout. */
static const char *aerotui(void) {
	const char *v = getenv("AEROTUI");
	return (v && *v) ? v : "aerotui";
}

/* Run `<aerotui> '<args>...' --json` via the shell; return malloc'd stdout. */
static char *run(int argc, const char **argv) {
	char cmd[2048];
	size_t n = 0;
	n += (size_t)snprintf(cmd + n, sizeof cmd - n, "%s", aerotui());
	for (int i = 0; i < argc && n < sizeof cmd; i++)
		n += (size_t)snprintf(cmd + n, sizeof cmd - n, " '%s'", argv[i]); /* args here are single-quote-safe */
	snprintf(cmd + n, sizeof cmd - n, " --json");

	FILE *fp = popen(cmd, "r");
	if (!fp) return NULL;
	size_t cap = 1 << 16, len = 0;
	char *buf = malloc(cap);
	if (!buf) { pclose(fp); return NULL; }
	size_t r;
	while ((r = fread(buf + len, 1, cap - len - 1, fp)) > 0) {
		len += r;
		if (len + 1 >= cap) { cap *= 2; buf = realloc(buf, cap); if (!buf) { pclose(fp); return NULL; } }
	}
	buf[len] = '\0';
	if (pclose(fp) != 0) { free(buf); return NULL; }
	return buf;
}

/* --- Minimal JSON scalar scanners (response shape is fixed; not a real parser) --- */
static double jnum(const char *j, const char *key) {
	char pat[64];
	snprintf(pat, sizeof pat, "\"%s\":", key);
	const char *p = strstr(j, pat);
	return p ? strtod(p + strlen(pat), NULL) : 0.0;
}
static void jstr(const char *j, const char *key, char *out, size_t n) {
	char pat[64];
	snprintf(pat, sizeof pat, "\"%s\":", key);
	const char *p = strstr(j, pat);
	if (!p) { out[0] = '\0'; return; }
	p += strlen(pat);
	while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++; /* skip ws after colon */
	if (*p != '"') { out[0] = '\0'; return; }
	p++;
	const char *e = strchr(p, '"');
	size_t len = e ? (size_t)(e - p) : 0;
	if (len >= n) len = n - 1;
	memcpy(out, p, len);
	out[len] = '\0';
}
static int jcount(const char *j, const char *needle) {
	int c = 0;
	for (const char *p = j; (p = strstr(p, needle)); p += strlen(needle)) c++;
	return c;
}

/* 1. Single-point data for a model. */
static void single_analysis(void) {
	const char *a[] = {"analyze", "NACA 2412", "-a", "5", "-r", "1e6"};
	char *j = run(6, a);
	if (!j) { fprintf(stderr, "error: analyze failed (is aerotui installed?)\n"); exit(1); }
	double cl = jnum(j, "CL"), cd = jnum(j, "CD");
	char src[32];
	jstr(j, "source", src, sizeof src);
	printf("NACA 2412 @ a=5, Re=1e6 -> CL=%.3f CD=%.4f L/D=%.1f  (source: %s)\n",
	       cl, cd, cl / cd, src);
	free(j);
}

/* 2. A polar (alpha sweep), written to a JSON file. */
static void polar_to_file(const char *airfoil, const char *out) {
	/* Negative option values must use `=` (--alpha-start=-4). */
	const char *a[] = {"polar", airfoil, "-r", "1e6",
	                   "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1"};
	char *j = run(9, a);
	if (!j) { fprintf(stderr, "error: polar failed\n"); exit(1); }
	FILE *f = fopen(out, "w");
	if (f) { fputs(j, f); fclose(f); }
	printf("%s: %d points -> %s\n", airfoil, jcount(j, "\"CL\":"), out); /* 1 "CL" per point */
	free(j);
}

typedef struct { char airfoil[32]; double re, lod; } Row;

static int cmp_lod(const void *a, const void *b) {
	double d = ((const Row *)b)->lod - ((const Row *)a)->lod;
	return (d > 0) - (d < 0);
}

/* 3. Explore airfoil x Reynolds combinations concurrently (a bounded fork pool). */
static void concurrent_sweep(const char **airfoils, int na, const double *res, int nr) {
	int ncfg = na * nr;
	long ncpu = sysconf(_SC_NPROCESSORS_ONLN);
	if (ncpu < 1) ncpu = 4;
	int workers = ncfg < ncpu ? ncfg : (int)ncpu;
	double est = ncfg * 0.005 / workers;
	printf("\nExploring %d configs on %d workers (~%.2fs est)...\n", ncfg, workers, est);

	int pfd[2];
	if (pipe(pfd) != 0) { perror("pipe"); return; }
	struct timespec t0;
	clock_gettime(CLOCK_MONOTONIC, &t0);

	int active = 0;
	for (int i = 0; i < na; i++) for (int k = 0; k < nr; k++) {
		if (active >= workers) { wait(NULL); active--; } /* throttle to `workers` */
		pid_t pid = fork();
		if (pid == 0) { /* child: run one config, write a result line, exit */
			close(pfd[0]);
			char rebuf[32];
			snprintf(rebuf, sizeof rebuf, "%g", res[k]);
			const char *a[] = {"analyze", airfoils[i], "-a", "6", "-r", rebuf};
			char *j = run(6, a);
			if (j) {
				double cd = jnum(j, "CD");
				if (cd != 0) {
					char line[96];
					int m = snprintf(line, sizeof line, "%s\t%g\t%.6f\n",
					                 airfoils[i], res[k], jnum(j, "CL") / cd);
					if (write(pfd[1], line, (size_t)m) < 0) { /* ignore */ }
				}
				free(j);
			}
			_exit(0);
		}
		active++;
	}
	while (active > 0) { wait(NULL); active--; }
	close(pfd[1]); /* EOF for the reader once all children are gone */

	FILE *rp = fdopen(pfd[0], "r");
	Row rows[256];
	int n = 0;
	char line[128];
	while (rp && n < 256 && fgets(line, sizeof line, rp))
		if (sscanf(line, "%31[^\t]\t%lf\t%lf", rows[n].airfoil, &rows[n].re, &rows[n].lod) == 3) n++;
	if (rp) fclose(rp);

	struct timespec t1;
	clock_gettime(CLOCK_MONOTONIC, &t1);
	qsort(rows, (size_t)n, sizeof(Row), cmp_lod);
	printf("done in %.2fs. Best L/D:\n",
	       (t1.tv_sec - t0.tv_sec) + (t1.tv_nsec - t0.tv_nsec) / 1e9);
	for (int i = 0; i < n && i < 3; i++)
		printf("  %-12s Re=%.0e  L/D=%.1f\n", rows[i].airfoil, rows[i].re, rows[i].lod);
}

int main(void) {
	single_analysis();
	/* NACA airfoils are generated; named airfoils (clark-y, …) resolve from the
	   embedded database — mix them freely. */
	polar_to_file("NACA 2412", "naca2412_polar.json");
	const char *airfoils[] = {"NACA 0012", "NACA 2412", "clark-y", "NACA 4412"};
	double res[] = {5e5, 1e6, 3e6};
	concurrent_sweep(airfoils, 4, res, 3);
	return 0;
}
