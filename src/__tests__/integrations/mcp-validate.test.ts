/**
 * F4 — validateMCPSetup must distinguish an early exit (zero OR non-zero) from
 * a server that stays alive through the health window:
 *
 * - early exit (any code): FAIL — a stdio MCP server must stay up; the error
 *   carries the code + stderr tail;
 * - alive through the window: OK — then kill AND await ONLY the live probe and
 *   clean every timer/listener.
 *
 * Uses fake server scripts via an injected serverPath — no real MCP config.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validateMCPSetup } from "../../integrations/ai-cli/context";

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function fakeServer(body: string): { path: string; cleanup: () => void } {
	const dir = mkdtempSync(join(tmpdir(), "mcp-probe-"));
	const p = join(dir, "server.mjs");
	writeFileSync(p, body);
	return { path: p, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("validateMCPSetup", () => {
	test("a server alive through the health window validates ok, and the probe is killed and awaited", async () => {
		const pidDir = mkdtempSync(join(tmpdir(), "mcp-pid-"));
		const pidfile = join(pidDir, "pid");
		const server = fakeServer(
			`import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidfile)}, String(process.pid));\nsetInterval(() => {}, 1000);`,
		);
		try {
			// A saturated CI runner can take hundreds of milliseconds to schedule a
			// freshly spawned Bun process. Keep the probe window long enough for the
			// fixture body to run before validating its cleanup marker.
			const result = await validateMCPSetup({ serverPath: server.path, healthWindowMs: 3000, killGraceMs: 500 });
			expect(result.ok).toBe(true);
			const pid = Number(readFileSync(pidfile, "utf-8").trim());
			// the live probe was killed, not left behind
			await Bun.sleep(100);
			expect(isAlive(pid)).toBe(false);
		} finally {
			server.cleanup();
			rmSync(pidDir, { recursive: true, force: true });
		}
	}, 10000);

	test("an early NON-zero exit fails with the code and stderr", async () => {
		const server = fakeServer(`console.error("boom");\nprocess.exit(3);`);
		try {
			const result = await validateMCPSetup({ serverPath: server.path, healthWindowMs: 2000 });
			expect(result.ok).toBe(false);
			expect(result.error).toContain("3");
			expect(result.error).toContain("boom");
		} finally {
			server.cleanup();
		}
	}, 10000);

	test("an early ZERO exit is ALSO a failure (a stdio server must stay alive)", async () => {
		const server = fakeServer(`process.exit(0);`);
		try {
			const result = await validateMCPSetup({ serverPath: server.path, healthWindowMs: 2000 });
			expect(result.ok).toBe(false);
			expect(result.error).toContain("0");
		} finally {
			server.cleanup();
		}
	}, 10000);

	test("a missing server path fails cleanly before any spawn", async () => {
		const result = await validateMCPSetup({ serverPath: "/nonexistent/mcp-server.ts" });
		expect(result.ok).toBe(false);
		expect(result.error).toContain("not found");
	});

	test("early exit is detected promptly even when a descendant holds stderr open", async () => {
		// The server exits 0 immediately, but spawns a child that INHERITS the
		// probe's stderr fd — so the stderr pipe never closes. Exit detection
		// must race on proc.exited, not on draining stderr, or this would be
		// misread as "alive through the health window".
		const server = fakeServer(
			`import { spawn } from "node:child_process";\nconst held = spawn("sleep", ["3"], { stdio: ["ignore", "inherit", "inherit"] });\nprocess.exit(0);`,
		);
		try {
			const t0 = Date.now();
			const result = await validateMCPSetup({ serverPath: server.path, healthWindowMs: 2000, killGraceMs: 200 });
			const elapsed = Date.now() - t0;
			expect(result.ok).toBe(false);
			expect(result.error).toContain("0");
			// Promptly — well inside the health window, not after it.
			expect(elapsed).toBeLessThan(1500);
		} finally {
			server.cleanup();
		}
	}, 10000);
});
