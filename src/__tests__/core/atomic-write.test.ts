/**
 * Atomic write helper — pass-9 #5 (data-loss family). A crash mid-write must never
 * leave a torn file; rename(2) guarantees the reader sees old-or-new, never partial.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atomicWrite, atomicWriteFileSync } from "../../core/atomic-write";

async function withTmp(fn: (dir: string) => void | Promise<void>) {
	const dir = mkdtempSync(join(tmpdir(), "aerotui-atomic-"));
	try {
		await fn(dir); // await so the finally cleanup never races an async write
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("atomicWriteFileSync", () => {
	test("writes the whole file and leaves no temp behind", () => {
		return withTmp((dir) => {
			const p = join(dir, "x.json");
			atomicWriteFileSync(p, JSON.stringify({ a: 1 }));
			expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ a: 1 });
			expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
		});
	});

	test("overwrites atomically (final content is the last full write)", () => {
		return withTmp((dir) => {
			const p = join(dir, "x.json");
			atomicWriteFileSync(p, "OLD");
			atomicWriteFileSync(p, "NEW");
			expect(readFileSync(p, "utf8")).toBe("NEW");
			expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
		});
	});

	test("creates parent directories", () => {
		return withTmp((dir) => {
			const p = join(dir, "nested", "deep", "x.json");
			atomicWriteFileSync(p, "{}");
			expect(existsSync(p)).toBe(true);
		});
	});
});

describe("atomicWrite (async)", () => {
	test("writes the whole file, no temp behind", async () => {
		await withTmp(async (dir) => {
			const p = join(dir, "y.json");
			await atomicWrite(p, JSON.stringify({ b: 2 }));
			expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ b: 2 });
			expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
		});
	});

	test("concurrent writes to the same path don't collide on the temp name", async () => {
		await withTmp(async (dir) => {
			const p = join(dir, "z.json");
			// Distinct temp names (pid+seq) → both complete; final is one full write.
			await Promise.all([atomicWrite(p, "AAAA"), atomicWrite(p, "BBBB")]);
			const got = readFileSync(p, "utf8");
			expect(["AAAA", "BBBB"]).toContain(got); // never torn/interleaved
			expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
		});
	});
});
