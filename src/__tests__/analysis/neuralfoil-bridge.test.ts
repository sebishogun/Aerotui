/**
 * NeuralFoil bridge protocol regressions.
 *
 * Finding 3: Python json.dumps emitted NaN/Infinity barewords (not strict
 * JSON); the subprocess client silently dropped the unparseable frame and the
 * pending request only failed at the 15s per-request timeout, after which the
 * whole polar silently degraded to the analytical estimate.
 *   → strict JSON on the wire (non-finite → null), parse failures reject the
 *     pending request PROMPTLY (proved by a test timeout far below 15s), and
 *     per-point nulls survive so good points can be preserved.
 *
 * Finding 4: the socket client processed only ONE newline frame per data
 * event (a coalesced second frame was stranded forever) and had no per-request
 * timeout, and disconnect/error left pending requests hanging.
 *   → drain ALL complete frames per event; per-request timeout; reject pending
 *     on disconnect/error/timeout.
 *
 * Subprocess tests run a fake python server (no neuralfoil import) injected
 * via the constructor; socket tests use an injected fake connector.
 */

import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import {
	NeuralFoilSocketClient,
	NeuralFoilSubprocess,
	type NeuralFoilInput,
	type SocketHandlers,
} from "../../analysis/neuralfoil/python-bridge";
import { buildNeuralFoilPolarPoints } from "../../analysis/router";

const INPUT: NeuralFoilInput = {
	kulfan_parameters: {
		upper_weights: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
		lower_weights: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
		leading_edge_weight: 0.1,
		TE_thickness: 0.002,
	},
	alpha: 5,
	Re: 1e6,
};

const HAPPY_RESULT = {
	CL: 0.82,
	CD: 0.008,
	CM: -0.04,
	Top_Xtr: 0.6,
	Bot_Xtr: 0.6,
	analysis_confidence: 0.98,
};

const FAKE_ECHO_SERVER = `
import sys, json
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    print(json.dumps({'id': req['id'], 'result': ${JSON.stringify(HAPPY_RESULT)}}), flush=True)
`;

const FAKE_NAN_SERVER = `
import sys, json
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    print(json.dumps({'id': req['id'], 'result': {'CL': float('nan'), 'CD': 0.01, 'CM': 0.0, 'Top_Xtr': 0.5, 'Bot_Xtr': 0.5, 'analysis_confidence': 1.0}}), flush=True)
`;

const FAKE_ERROR_SERVER = `
import sys, json
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    print(json.dumps({'id': req['id'], 'error': 'boom: fake failure'}), flush=True)
`;

const FAKE_NULL_SERVER = `
import sys, json
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    print(json.dumps({'id': req['id'], 'result': {'CL': [0.5, None, 0.6], 'CD': [0.01, 0.01, 0.01], 'CM': [0.0, 0.0, 0.0], 'Top_Xtr': [0.5, 0.5, 0.5], 'Bot_Xtr': [0.5, 0.5, 0.5], 'analysis_confidence': [1.0, 1.0, 1.0]}}), flush=True)
`;

function fakeSubprocess(code: string): NeuralFoilSubprocess {
	return new NeuralFoilSubprocess(["python3", "-u", "-c", code]);
}

describe("NeuralFoilSubprocess protocol (fake server)", () => {
	test("resolves a strict-JSON response", async () => {
		const nf = fakeSubprocess(FAKE_ECHO_SERVER);
		try {
			const r = await nf.analyze(INPUT);
			expect(r.CL).toBeCloseTo(0.82, 3);
		} finally {
			nf.stop();
		}
	});

	test(
		"rejects PROMPTLY on a non-strict-JSON NaN frame — no 15s timeout",
		async () => {
			// Test timeout (4s) is far below the old 15s per-request timeout:
			// if the parse failure ever degrades back to "drop the line and wait",
			// this test fails by timing out.
			const nf = fakeSubprocess(FAKE_NAN_SERVER);
			try {
				await expect(nf.analyze(INPUT)).rejects.toThrow(/Invalid (response|JSON)/);
			} finally {
				nf.stop();
			}
		},
		4000,
	);

	test("rejects with the server's explicit error frame", async () => {
		const nf = fakeSubprocess(FAKE_ERROR_SERVER);
		try {
			await expect(nf.analyze(INPUT)).rejects.toThrow("boom: fake failure");
		} finally {
			nf.stop();
		}
	});

	test("null (non-finite) values round-trip through strict JSON", async () => {
		const nf = fakeSubprocess(FAKE_NULL_SERVER);
		try {
			const r = await nf.analyze(INPUT);
			expect(Array.isArray(r.CL)).toBe(true);
			expect((r.CL as (number | null)[])[1]).toBeNull();
			expect((r.CL as (number | null)[])[0]).toBe(0.5);
		} finally {
			nf.stop();
		}
	});
});

describe("NeuralFoilSocketClient (fake connector)", () => {
	interface FakeSocket {
		write(data: string): void;
		end(): void;
		writes: string[];
	}

	function fakeClient(
		onConnected: (fake: FakeSocket, handlers: SocketHandlers) => void,
		requestTimeoutMs = 60,
	): NeuralFoilSocketClient {
		return new NeuralFoilSocketClient({
			manageProcess: false,
			requestTimeoutMs,
			connector: async (_path, handlers) => {
				const fake: FakeSocket = {
					writes: [],
					write(data) {
						this.writes.push(data);
					},
					end() {},
				};
				handlers.open(fake);
				onConnected(fake, handlers);
				return fake;
			},
		});
	}

	test("drains ALL complete frames from a single data event", async () => {
		const frames = [
			`${JSON.stringify({ success: true, result: { ...HAPPY_RESULT, CL: 0.5 } })}\n`,
			`${JSON.stringify({ success: true, result: { ...HAPPY_RESULT, CL: 0.7 } })}\n`,
		];
		let fire: (data: string) => void = () => {};
		const client = fakeClient((fake, handlers) => {
			fire = (data) => handlers.data(fake, data);
		});
		// Pre-connect so both analyze() calls push their pending entries in call
		// order (first-call analyzes take the async start path and land after).
		await client.start();

		const p1 = client.analyze(INPUT);
		const p2 = client.analyze(INPUT);
		// Both responses coalesced into ONE chunk — the old client handled only
		// the first frame and stranded the second forever.
		fire(frames[0] + frames[1]);

		const [r1, r2] = await Promise.all([p1, p2]);
		expect(r1.CL).toBe(0.5);
		expect(r2.CL).toBe(0.7);
		client.stop();
	});

	test("a stalled request rejects at the per-request timeout", async () => {
		const client = fakeClient(() => {}, 60);
		await client.start();
		const t0 = performance.now();
		await expect(client.analyze(INPUT)).rejects.toThrow(/timed out/);
		expect(performance.now() - t0).toBeGreaterThanOrEqual(40);
		client.stop();
	});

	test("disconnect rejects pending requests instead of hanging them", async () => {
		let fireClose: () => void = () => {};
		const client = fakeClient((fake, handlers) => {
			fireClose = () => handlers.close(fake);
		});
		await client.start();
		const p = client.analyze(INPUT);
		fireClose();
		await expect(p).rejects.toThrow(/closed|disconnect/i);
		client.stop();
	});
});

describe("NeuralFoilSocketClient timeout ownership (spec gap 2)", () => {
	test("a timeout rejects ALL pending and quarantines the socket so late frames cannot satisfy later requests", async () => {
		interface Conn {
			write(d: string): void;
			fireData(d: string): void;
		}
		const conns: Conn[] = [];
		let connections = 0;

		const client = new NeuralFoilSocketClient({
			manageProcess: false,
			requestTimeoutMs: 60,
			connector: async (_path, handlers) => {
				const fake = {
					writes: [] as string[],
					write(data: string) {
						this.writes.push(data);
					},
					end() {},
				};
				const idx = connections++;
				handlers.open(fake);
				conns.push({
					write: (d) => fake.write(d),
					fireData: (d) => handlers.data(fake, d),
				});
				return fake;
			},
		});
		await client.start();

		// Two requests in flight on connection 0; the server never answers.
		const p1 = client.analyze(INPUT);
		const p2 = client.analyze(INPUT);
		// Mark handled NOW: the 60ms timers fire during the sleep below, and an
		// un-attached rejection at that point is an unhandled-error test failure.
		p1.catch(() => {});
		p2.catch(() => {});
		await Bun.sleep(150); // both 60ms timers fire → first triggers teardown
		await expect(p1).rejects.toThrow(/timed out/);
		await expect(p2).rejects.toThrow(/timed out/);

		// The late frame for request 1 arrives on the OLD (quarantined) socket
		// AFTER a new request is already pending on a fresh connection — it must
		// be ignored, not attributed to the new request.
		const lateFrame = `${JSON.stringify({ success: true, result: { ...HAPPY_RESULT, CL: 0.123 } })}\n`;
		conns[0].fireData(lateFrame);

		const p3 = client.analyze(INPUT);
		await Bun.sleep(0); // start() → fresh connection + queue p3
		expect(connections).toBe(2); // a subsequent request REQUIRES a fresh connection

		const goodFrame = `${JSON.stringify({ success: true, result: { ...HAPPY_RESULT, CL: 0.456 } })}\n`;
		conns[1].fireData(goodFrame);
		const r3 = await p3;
		expect(r3.CL).toBe(0.456); // NOT 0.123 — the late frame was quarantined
		client.stop();
	});

	test("a late frame arriving while nothing is pending is dropped (queue stays clean)", async () => {
		const conns: { fireData(d: string): void }[] = [];
		const client = new NeuralFoilSocketClient({
			manageProcess: false,
			requestTimeoutMs: 60,
			connector: async (_path, handlers) => {
				const fake = {
					writes: [] as string[],
					write(data: string) {
						this.writes.push(data);
					},
					end() {},
				};
				handlers.open(fake);
				conns.push({ fireData: (d) => handlers.data(fake, d) });
				return fake;
			},
		});
		await client.start();

		const p = client.analyze(INPUT);
		p.catch(() => {}); // handled now; asserted below
		await expect(p).rejects.toThrow(/timed out/);
		// Late response frame for the timed-out request on the quarantined socket:
		// nothing pending → dropped silently, no throw, no state corruption.
		const lateFrame = `${JSON.stringify({ success: true, result: { ...HAPPY_RESULT, CL: 0.9 } })}\n`;
		conns[0].fireData(lateFrame);

		// A fresh request on a NEW connection still round-trips normally.
		const p2 = client.analyze(INPUT);
		await Bun.sleep(0);
		conns[1].fireData(`${JSON.stringify({ success: true, result: { ...HAPPY_RESULT, CL: 0.7 } })}\n`);
		expect((await p2).CL).toBe(0.7);
		client.stop();
	});
});

describe("buildNeuralFoilPolarPoints (router per-point handling)", () => {
	test("keeps good points and skips null (non-finite) points", () => {
		const { points, skipped } = buildNeuralFoilPolarPoints([0, 5, 10], {
			CL: [0.2, null, 0.6],
			CD: [0.01, 0.01, 0.01],
			CM: [0, 0, 0],
			Top_Xtr: [0.5, 0.5, 0.5],
			Bot_Xtr: [0.5, 0.5, 0.5],
			analysis_confidence: [1, 1, 1],
		});

		expect(skipped).toBe(1);
		expect(points.map((p) => p.alpha)).toEqual([0, 10]);
		expect(points.map((p) => p.CL)).toEqual([0.2, 0.6]);
		expect(points.every((p) => p.source === "neuralfoil")).toBe(true);
	});

	test("an all-failed request yields zero points (whole-request failure)", () => {
		const { points, skipped } = buildNeuralFoilPolarPoints([0, 5], {
			CL: [null, null],
			CD: [null, null],
			CM: [null, null],
			Top_Xtr: [null, null],
			Bot_Xtr: [null, null],
			analysis_confidence: [null, null],
		});

		expect(skipped).toBe(2);
		expect(points.length).toBe(0);
	});
});
describe("socket startup deadline lifecycle", () => {
	for (const outcome of ["ready", "failed", "timed out"] as const) {
		test(`${outcome} startup does not hold a finished process open`, async () => {
			const modulePath = fileURLToPath(new URL("../../analysis/neuralfoil/python-bridge.ts", import.meta.url));
			const script = `
				import { NeuralFoilSocketClient } from ${JSON.stringify(modulePath)};
				// Accelerate the real startup deadline in this isolated process.
				// The hung-connector case must still fail, rather than losing its bound.
				const schedule = globalThis.setTimeout;
				if (${JSON.stringify(outcome)} === "timed out") {
					globalThis.setTimeout = (callback, delay, ...args) => schedule(callback, delay === 20000 ? 50 : delay, ...args);
				}
				const client = new NeuralFoilSocketClient({
					manageProcess: false,
					connector: async (_path, handlers) => {
						if (${JSON.stringify(outcome)} === "failed") throw new Error("startup fixture refused connection");
						if (${JSON.stringify(outcome)} === "timed out") return new Promise(() => {});
						const socket = { write() {}, end() {} };
						handlers.open(socket);
						return socket;
					}
				});
				try {
					await client.start();
					console.log("ready");
				} catch (error) {
					const expected = ${JSON.stringify(outcome)} === "timed out"
						? "NeuralFoil server not ready within 20s" : "startup fixture refused connection";
					if (error.message !== expected) throw error;
					console.log(${JSON.stringify(outcome)});
				} finally { client.stop(); }
			`;
			const child = Bun.spawn([process.execPath, "--eval", script], { stdout: "pipe", stderr: "pipe" });
			let expired = false;
			// A finished client must exit on its own, well before the 20 s startup
			// deadline. This catches a leaked event-loop handle without inspecting
			// internal timer variables. Always reap the owned fixture on failure.
			const deadline = setTimeout(() => { expired = true; child.kill(); }, 2000);
			try {
				const [code, stdout, stderr] = await Promise.all([
					child.exited,
					new Response(child.stdout).text(),
					new Response(child.stderr).text(),
				]);
				expect(stdout.trim()).toBe(outcome);
				expect(expired, `${outcome} startup settled but its process stayed alive: ${stderr}`).toBe(false);
				expect(code).toBe(0);
			} finally {
				clearTimeout(deadline);
				child.kill();
				await child.exited;
			}
		});
	}
});


describe("socket startup attempt ownership", () => {
	for (const scenario of ["post-READY failure", "failed reconnect probe"] as const) {
	test.skipIf(process.platform === "win32")(`${scenario} terminates its owned server`, async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-socket-failed-start-"));
		const quote = (value: string): string => "'" + value.replaceAll("'", "'\\''") + "'";
		let fixtureProcess: Subprocess | undefined;
		let watchdog: ReturnType<typeof setTimeout> | undefined;
		try {
			const interpreter = join(root, "neuralfoil-venv", "bin", "python");
			await mkdir(join(root, "neuralfoil-venv", "bin"), { recursive: true });
			const fixture = 'console.log("READY"); setTimeout(() => {}, 6000);';
			await writeFile(interpreter, `#!/bin/sh\nexec ${quote(process.execPath)} --eval ${quote(fixture)}\n`, { mode: 0o700 });
			const modulePath = fileURLToPath(new URL("../../analysis/neuralfoil/python-bridge.ts", import.meta.url));
			// Import in a fresh process: managed-interpreter selection belongs to
			// that process's AEROTUI_HOME and is cached at module initialization.
			const script = `
				import { NeuralFoilSocketClient } from ${JSON.stringify(modulePath)};
				let owned;
				let connects = 0;
				let closeConnection;
				const reconnect = ${JSON.stringify(scenario)} === "failed reconnect probe";
				const client = new NeuralFoilSocketClient({
					socketPath: ${JSON.stringify(join(root, "test.sock"))},
					connector: async (_path, handlers) => {
						connects++;
						if (reconnect && (connects === 2 || connects === 4)) {
							const socket = { write() {}, end() {} };
							closeConnection = () => handlers.close(socket);
							handlers.open(socket);
							return socket;
						}
						// Observe the actual owned process without replacing it.
						if (connects === 2) owned = client.pythonProcess;
						throw new Error("controlled connection failure");
					}
				});
				let guard;
				try {
					if (reconnect) {
						await client.start();
						owned = client.pythonProcess;
						closeConnection();
						await client.start();
					} else {
						try { await client.start(); } catch (error) {
							if (error.message !== "controlled connection failure") throw error;
						}
					}
					if (connects !== (reconnect ? 4 : 2) || !owned) throw new Error("fixture did not reach the expected managed connection");
					let expired = false;
					guard = setTimeout(() => { expired = true; owned.kill(); }, 1500);
					await owned.exited;
					console.log(expired ? "orphaned" : "cleaned");
				} finally {
					clearTimeout(guard);
					const current = client.pythonProcess;
					client.stop();
					if (owned) { owned.kill(); await owned.exited; }
					if (current) await current.exited;
				}
			`;
			const child = Bun.spawn([process.execPath, "--eval", script], {
				env: { ...process.env, AEROTUI_HOME: root }, stdout: "pipe", stderr: "pipe", detached: true,
			});
			fixtureProcess = child;
			watchdog = setTimeout(() => { if (child.exitCode === null) process.kill(-child.pid, "SIGKILL"); }, 4000);
			const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
			expect(stdout.trim(), stderr).toBe("cleaned");
			expect(code).toBe(0);
		} finally {
			if (watchdog !== undefined) clearTimeout(watchdog);
			if (fixtureProcess?.exitCode === null) process.kill(-fixtureProcess.pid, "SIGKILL");
			await fixtureProcess?.exited;
			await rm(root, { recursive: true, force: true });
		}
	});

	}

	test("concurrent and repeated starts share one connection", async () => {
		let connections = 0;
		let open: (() => void) | undefined;
		const client = new NeuralFoilSocketClient({
			manageProcess: false,
			connector: async (_path, handlers) => {
				connections++;
				const socket = { write() {}, end() {} };
				open = () => handlers.open(socket);
				return socket;
			},
		});
		try {
			const starts = [client.start(), client.start(), client.start()];
			for (const start of starts) void start.catch(() => {});
			await Bun.sleep(0);
			expect(connections).toBe(1);
			open!();
			await Promise.all(starts);
			await client.start();
			expect(connections).toBe(1);
		} finally { client.stop(); }
	});

	test("stop cancels a pending start and late open cannot replace its successor", async () => {
		const callbacks: { open(): void; ended: boolean; writes: number }[] = [];
		const client = new NeuralFoilSocketClient({
			manageProcess: false,
			connector: async (_path, handlers) => {
				const connection = { open: () => handlers.open(socket), ended: false, writes: 0 };
				const socket = {
					write() {
						connection.writes++;
						handlers.data(socket, JSON.stringify({ success: true, result: HAPPY_RESULT }) + "\n");
					},
					end() { connection.ended = true; },
				};
				callbacks.push(connection);
				return socket;
			},
		});
		try {
			const stopped = client.start().then(() => "ready", (error: Error) => error.message);
			client.stop();
			// Parent watchdog catches a start that stays pending until 20 seconds.
			let deadline: ReturnType<typeof setTimeout> | undefined;
			try {
				expect(await Promise.race([stopped, new Promise((resolve) => { deadline = setTimeout(() => resolve("still pending"), 300); })])).toContain("stopped");
			} finally { if (deadline !== undefined) clearTimeout(deadline); }
			const fresh = client.start();
			callbacks[1].open();
			await fresh;
			callbacks[0].open();
			expect(callbacks[0].ended).toBe(true);
			const result = await client.analyze(INPUT);
			expect(result.CL).toBe(HAPPY_RESULT.CL);
			expect(callbacks[0].writes).toBe(0);
			expect(callbacks[1].writes).toBe(1);
		} finally { client.stop(); }
	});
});
