import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getGitDiff } from "../../core/git-diff";

/**
 * Quality finding 3: getGitDiff must run under a TOTAL wall-clock budget and/or
 * caller AbortSignal, with the untracked per-file diffs at small bounded
 * concurrency, deterministic output order, no launches after cancel/deadline,
 * killed/reaped in-flight children, and an explicit truncation marker instead
 * of 100× the per-command timeout. These tests drive a fake `git` binary so the
 * budget, concurrency, ordering, cancellation and output-cap semantics are
 * observable (trace log + atomic slot dirs).
 */

const FAKE_GIT_SH = `#!/bin/sh
case " $* " in
  *" --no-index "*)
    for last; do :; done
    mode="\${FAKE_GIT_MODE:-plain}"
    if [ -n "$FAKE_GIT_TRACE" ]; then
      i=0
      while ! mkdir "$FAKE_GIT_SLOTS/$i" 2>/dev/null; do i=$((i + 1)); done
      echo "start $i $*" >> "$FAKE_GIT_TRACE"
    fi
    if [ "$mode" = "ordered" ]; then
      n=\${last##*/}; n=\${n#f}; n=\${n%%.*}
      sleep "$(awk "BEGIN{print (200 - 2*$n)/1000}")"
    elif [ "$mode" = "slow" ]; then
      sleep "$FAKE_GIT_SLEEP"
    fi
    if [ -n "$FAKE_GIT_TRACE" ]; then
      echo "diff --git a/$last b/$last"
      echo "new file mode 100644"
      echo "--- /dev/null"
      echo "+++ b/$last"
      echo "@@ -0,0 +1 @@"
      echo "+fake content $last"
      if [ "$mode" = "big" ] || [ "$mode" = "huge" ]; then
        yes "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" | head -c "$FAKE_GIT_BIG_BYTES"
      fi
      echo "end $i $*" >> "$FAKE_GIT_TRACE"
      rmdir "$FAKE_GIT_SLOTS/$i"
    fi
    exit 0
    ;;
  *" ls-files "*)
    find . -type f -not -path './.git/*' | sed 's|^\\./||' | sort
    exit 0
    ;;
esac
exit 0
`;

interface FakeGitEnv {
	dir: string;
	fakeGit: string;
	trace: string;
	slots: string;
}

const roots: string[] = [];

async function withFakeGit(
	options: { mode: string; files: number; sleep?: string; bigBytes?: string },
	fn: (env: FakeGitEnv) => Promise<void>,
): Promise<void> {
	const root = mkdtempSync(join(tmpdir(), "aerotui-fakegit-"));
	roots.push(root);
	const binDir = join(root, "bin");
	mkdirSync(binDir);
	const fakeGit = join(binDir, "git");
	writeFileSync(fakeGit, FAKE_GIT_SH);
	chmodSync(fakeGit, 0o755);
	const dir = join(root, "work");
	mkdirSync(dir);
	for (let i = 0; i < options.files; i++) {
		writeFileSync(join(dir, `f${String(i).padStart(3, "0")}.dat`), `content ${i}\n`);
	}
	const trace = join(root, "trace.log");
	const slots = join(root, "slots");
	mkdirSync(slots);
	const prev = {
		mode: process.env.FAKE_GIT_MODE,
		sleep: process.env.FAKE_GIT_SLEEP,
		bigBytes: process.env.FAKE_GIT_BIG_BYTES,
		traceEnv: process.env.FAKE_GIT_TRACE,
		slotsEnv: process.env.FAKE_GIT_SLOTS,
	};
	process.env.FAKE_GIT_MODE = options.mode;
	process.env.FAKE_GIT_SLEEP = options.sleep ?? "";
	process.env.FAKE_GIT_BIG_BYTES = options.bigBytes ?? "";
	process.env.FAKE_GIT_TRACE = trace;
	process.env.FAKE_GIT_SLOTS = slots;
	try {
		await fn({ dir, fakeGit, trace, slots });
	} finally {
		for (const [k, v] of Object.entries(prev)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}

afterAll(() => {
	for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function traceLines(trace: string): string[] {
	if (!existsSync(trace)) return [];
	return readFileSync(trace, "utf8").split("\n").filter(Boolean);
}

/** Max concurrently-active --no-index git processes, from start/end events. */
function maxNoIndexConcurrency(trace: string): number {
	let active = 0;
	let max = 0;
	for (const line of traceLines(trace)) {
		if (line.startsWith("end ")) active--;
		else if (line.startsWith("start ")) {
			active++;
			max = Math.max(max, active);
		}
	}
	return max;
}

function noIndexStarts(trace: string): number {
	return traceLines(trace).filter((l) => l.startsWith("start ")).length;
}

function noIndexEnds(trace: string): number {
	return traceLines(trace).filter((l) => l.startsWith("end ")).length;
}

/** Files in the ORDER the fake git completed them (end events). */
function completionOrder(trace: string): number[] {
	return traceLines(trace)
		.filter((l) => l.startsWith("end "))
		.map((l) => Number((l.match(/f(\d{3})\.dat/) ?? ["f000.dat"])[1]!));
}

const stanzaFiles = (out: string): string[] =>
	[...out.matchAll(/\+fake content (f\d{3}\.dat)/g)].map((m) => m[1]!);

describe("getGitDiff total budget", () => {
	test("100 slow untracked files all complete under the total budget, in order", async () => {
		await withFakeGit({ mode: "slow", files: 100, sleep: "0.15" }, async ({ dir, fakeGit }) => {
			const started = Date.now();
			const out = await getGitDiff(dir, { command: fakeGit, timeoutMs: 10000 });
			const elapsed = Date.now() - started;
			expect(elapsed).toBeLessThan(9000);
			expect(out).not.toContain("diff truncated");
			const files = stanzaFiles(out);
			expect(files).toHaveLength(100);
			expect(files).toEqual(Array.from({ length: 100 }, (_, i) => `f${String(i).padStart(3, "0")}.dat`));
		});
	});

	test("slow files are cut by the total budget with an explicit truncation marker", async () => {
		await withFakeGit({ mode: "slow", files: 100, sleep: "1.0" }, async ({ dir, fakeGit }) => {
			const started = Date.now();
			const out = await getGitDiff(dir, { command: fakeGit, timeoutMs: 2500 });
			const elapsed = Date.now() - started;
			// the budget bounds the wall clock: past the deadline, nothing waits
			expect(elapsed).toBeGreaterThanOrEqual(2400);
			expect(elapsed).toBeLessThan(6000);
			// the deadline keeps its own label — never mislabeled as a cap or cancel
			expect(out).toContain("diff truncated — timeout after");
			expect(out).not.toContain("output exceeds");
			expect(out).not.toContain("cancelled");
			// at least one full wave completed; nowhere near all 100
			const files = stanzaFiles(out);
			expect(files.length).toBeGreaterThanOrEqual(8);
			expect(files.length).toBeLessThan(100);
		});
	});
});

describe("getGitDiff concurrency + ordering", () => {
	test("untracked per-file diffs run at bounded concurrency (<= 8)", async () => {
		await withFakeGit({ mode: "slow", files: 30, sleep: "0.3" }, async ({ dir, fakeGit, trace }) => {
			await getGitDiff(dir, { command: fakeGit, timeoutMs: 30000 });
			const max = maxNoIndexConcurrency(trace);
			expect(max).toBeGreaterThanOrEqual(2); // concurrency actually happened
			expect(max).toBeLessThanOrEqual(8); // and stayed bounded
			expect(noIndexStarts(trace)).toBe(30);
		});
	});

	test("output order is deterministic despite out-of-order completion", async () => {
		await withFakeGit({ mode: "ordered", files: 10 }, async ({ dir, fakeGit, trace }) => {
			const out = await getGitDiff(dir, { command: fakeGit, timeoutMs: 30000 });
			expect(out).not.toContain("diff truncated");
			// output is in input order …
			expect(stanzaFiles(out)).toEqual(
				Array.from({ length: 10 }, (_, i) => `f${String(i).padStart(3, "0")}.dat`),
			);
			// … even though the fake git finished the HIGH-numbered files first
			const done = completionOrder(trace);
			expect(done.some((n, i) => i > 0 && n < done[i - 1]!)).toBe(true);
		});
	});
});

describe("getGitDiff cancellation", () => {
	test("abort kills in-flight children and launches nothing afterwards", async () => {
		await withFakeGit({ mode: "slow", files: 30, sleep: "10" }, async ({ dir, fakeGit, trace, slots }) => {
			const controller = new AbortController();
			const abortTimer = setTimeout(() => controller.abort(), 300);
			const started = Date.now();
			const out = await getGitDiff(dir, {
				command: fakeGit,
				signal: controller.signal,
				timeoutMs: 30000,
			});
			const elapsed = Date.now() - started;
			clearTimeout(abortTimer);

			expect(elapsed).toBeLessThan(3000);
			// the caller cancel keeps its own label — never mislabeled as a timeout or cap
			expect(out).toContain("diff truncated — cancelled");
			expect(out).not.toContain("timeout after");
			expect(out).not.toContain("output exceeds");

			// only the first wave (bounded) launched — never all 30
			const starts = noIndexStarts(trace);
			expect(starts).toBeGreaterThan(0);
			expect(starts).toBeLessThanOrEqual(16);

			// in-flight children were killed, not waited on: their slot dirs are
			// still held (the fake git never ran its rmdir)
			expect(readdirSync(slots).length).toBe(starts - noIndexEnds(trace));

			// nothing new launched after the abort settled
			await new Promise((r) => setTimeout(r, 400));
			expect(noIndexStarts(trace)).toBe(starts);
		});
	});

	test("an already-aborted signal returns an immediate truncated diff", async () => {
		await withFakeGit({ mode: "slow", files: 10, sleep: "0.2" }, async ({ dir, fakeGit }) => {
			const controller = new AbortController();
			controller.abort();
			const started = Date.now();
			const out = await getGitDiff(dir, { command: fakeGit, signal: controller.signal });
			expect(Date.now() - started).toBeLessThan(1000);
			expect(out).toContain("diff truncated — cancelled");
			expect(out).not.toContain("timeout after");
		});
	});
});

describe("getGitDiff output caps", () => {
	test("aggregate output cap truncates with an explicit marker", async () => {
		await withFakeGit({ mode: "big", files: 4, bigBytes: String(1024 * 1024) }, async ({ dir, fakeGit }) => {
			const out = await getGitDiff(dir, {
				command: fakeGit,
				// This test pins the cap boundary; pool scheduling is covered above.
				concurrency: 1,
				maxOutputBytes: 2_621_440, // 2.5 MiB
				perCommandMaxBytes: 2 * 1024 * 1024,
			});
			// the output cap keeps its own label — the pool's abort must not
			// surface as a timeout (it shares the internal controller)
			expect(out).toContain("diff truncated — output exceeds 2621440 bytes");
			expect(out).not.toContain("timeout after");
			expect(out).not.toContain("cancelled");
			// three ~1 MiB stanzas fit; the fourth is cut
			expect(out).toContain("+fake content f000.dat");
			expect(out).toContain("+fake content f001.dat");
			expect(out).toContain("+fake content f002.dat");
			expect(out).not.toContain("f003.dat");
			expect(out.length).toBeLessThan(2_621_440 + 2_097_152 + 4096);
		});
	});

	test("per-command byte cap cuts a single huge diff with a per-file marker", async () => {
		await withFakeGit({ mode: "huge", files: 1, bigBytes: String(3 * 1024 * 1024) }, async ({ dir, fakeGit }) => {
			const out = await getGitDiff(dir, {
				command: fakeGit,
				perCommandMaxBytes: 1024 * 1024,
			});
			expect(out).toContain("shown truncated");
			expect(out).not.toContain("diff truncated —");
			expect(out.length).toBeLessThan(1_500_000);
		});
	});
});
