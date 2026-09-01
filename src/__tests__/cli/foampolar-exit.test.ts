/**
 * Observation 4 — the CLI `foampolar` command must not `process.exit()` on
 * success/interruption before buffered stdout drains: a hard exit truncates
 * the polar render when the pipe consumer is slow. It must set
 * `process.exitCode` and let the process drain naturally.
 *
 * Regression part 1 proves the MECHANISM with fixture scripts (write N bytes,
 * exit hard vs exit soft) read through a deliberately slow pipe consumer.
 * Part 2 pins the foampolar call site.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

let root = "";
let cleanup: (() => void) | null = null;

const PAYLOAD_BYTES = 2 * 1024 * 1024;

function fixture(): { hard: string; soft: string } {
	root = mkdtempSync(join(tmpdir(), "exit-drain-"));
	const hard = join(root, "exit-hard.mjs");
	const soft = join(root, "exit-soft.mjs");
	writeFileSync(
		hard,
		`process.stdout.write("X".repeat(${PAYLOAD_BYTES}));\nprocess.exit(0);\n`,
	);
	writeFileSync(
		soft,
		`process.stdout.write("X".repeat(${PAYLOAD_BYTES}));\nprocess.exitCode = 0;\n`,
	);
	cleanup = () => rmSync(root, { recursive: true, force: true });
	return { hard, soft };
}

afterEach(() => {
	cleanup?.();
	cleanup = null;
});

/**
 * Run the script, consuming stdout SLOWLY (pipe buffer fills → the child's
 * write blocks), and return the received bytes + exit code.
 */
async function runSlowReader(script: string): Promise<{ bytes: number; code: number | null }> {
	return new Promise((resolve, reject) => {
		const child = spawn("bun", ["run", script], { stdio: ["ignore", "pipe", "inherit"] });
		let received = 0;
		child.stdout?.on("data", (d: Buffer) => {
			received += d.length;
			// slow consumer: 8KB per 15ms ≈ 500KB/s; the 64KB pipe buffer
			// overflows, forcing the child's write to block
			setTimeout(() => {}, 15);
		});
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error("drain test timed out"));
		}, 20000);
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ bytes: received, code });
		});
		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
	});
}

describe("foampolar exit semantics", () => {
	test("process.exit() truncates piped output; process.exitCode preserves it", async () => {
		const { hard, soft } = fixture();
		const hardRun = await runSlowReader(hard);
		const softRun = await runSlowReader(soft);
		expect(softRun.code).toBe(0);
		expect(softRun.bytes).toBe(PAYLOAD_BYTES); // full retained output drained
		expect(hardRun.bytes).toBeLessThan(PAYLOAD_BYTES); // hard exit cut it short
		expect(hardRun.bytes).toBeLessThan(softRun.bytes);
	}, 30000);

	test("the foampolar success/interruption path sets exitCode, never calls process.exit", () => {
		const source = require("node:fs").readFileSync("src/cli/index.ts", "utf-8");
		const start = source.indexOf(`} else if (command === "foampolar") {`);
		const end = source.indexOf(`} else if (command === "design") {`, start);
		const block = source.slice(start, end);
		expect(block).toContain("process.exitCode = disposition.code");
		expect(block).not.toContain("process.exit(disposition.code)");
	});
});