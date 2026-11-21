/**
 * Graceful shutdown coordinator — the F5 state machine.
 *
 * SIGINT/SIGTERM/SIGHUP and the in-app quit ('q') must share ONE re-entrant
 * shutdown path: flush session persistence before the renderer is destroyed,
 * run every cleanup step exactly once, restore the terminal even when a step
 * fails, and set the conventional exit status (130/143/129). Everything here
 * is driven through injected fakes — a fake emitter and a fake renderer —
 * never the test runner's own process.
 */

import { EventEmitter } from "node:events";
import { describe, expect, test } from "bun:test";
import {
	createShutdownCoordinator,
	TERMINAL_SIGNAL_EXIT_CODES,
	wireTerminalSignals,
	type ShutdownCoordinator,
	type ShutdownDeps,
} from "../../tui/shutdown";

function deferred<T = void>(): {
	promise: Promise<T>;
	resolve: (v: T) => void;
	reject: (e: unknown) => void;
} {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

interface FakeDeps {
	deps: ShutdownDeps;
	calls: string[];
}

function fakeDeps(overrides: Partial<ShutdownDeps> = {}): FakeDeps {
	const calls: string[] = [];
	const deps: ShutdownDeps = {
		renderer: {
			destroy: async () => {
				calls.push("destroy");
			},
		},
		flushSession: async () => {
			calls.push("flush");
		},
		cleanup: async () => {
			calls.push("cleanup");
		},
		restoreTerminal: () => {
			calls.push("restore");
		},
		setExitCode: (code) => {
			calls.push(`exit:${code}`);
		},
		...overrides,
	};
	return { deps, calls };
}

describe("createShutdownCoordinator", () => {
	test("orders flush → cleanup → renderer destroy → terminal restore → exit code", async () => {
		const { deps, calls } = fakeDeps();
		const coordinator = createShutdownCoordinator(deps);

		await coordinator.requestShutdown(0);

		expect(calls).toEqual(["flush", "cleanup", "destroy", "restore", "exit:0"]);
	});

	test("starts owned shutdown before flushing and keeps the renderer until handoff", async () => {
		const flush = deferred();
		const handoff = deferred();
		const cleanup = deferred();
		const { deps, calls } = fakeDeps({
			shutdownOwnedWork() {
				calls.push("owned");
				return handoff.promise;
			},
			async flushSession() {
				calls.push("flush");
				await flush.promise;
			},
			async cleanup() {
				calls.push("cleanup");
				cleanup.resolve();
			},
		});
		const coordinator = createShutdownCoordinator(deps);
		const shuttingDown = coordinator.requestShutdown(143);
		await Promise.resolve();
		expect(calls).toEqual(["owned", "flush"]);
		flush.resolve();
		await Promise.race([cleanup.promise, shuttingDown]);
		expect(calls).toEqual(["owned", "flush", "cleanup"]);
		handoff.resolve();
		await shuttingDown;
		expect(calls).toEqual(["owned", "flush", "cleanup", "destroy", "restore", "exit:143"]);
	});

	test("flush completes before the renderer is destroyed even when it is slow", async () => {
		const gate = deferred();
		const { deps, calls } = fakeDeps({
			flushSession: async () => {
				calls.push("flush:start");
				await gate.promise;
				calls.push("flush:done");
			},
		});
		const coordinator = createShutdownCoordinator(deps);

		const shuttingDown = coordinator.requestShutdown(0);
		await Promise.resolve();
		expect(calls.includes("destroy")).toBe(false); // not yet — flush still pending

		gate.resolve();
		await shuttingDown;

		const flushIndex = calls.indexOf("flush:done");
		const destroyIndex = calls.indexOf("destroy");
		expect(flushIndex).toBeGreaterThanOrEqual(0);
		expect(destroyIndex).toBeGreaterThan(flushIndex);
	});

	test("a second request re-enters the in-flight shutdown: cleanup + destroy run once", async () => {
		const gate = deferred();
		const { deps, calls } = fakeDeps({
			flushSession: async () => {
				calls.push("flush");
				await gate.promise;
			},
		});
		const coordinator = createShutdownCoordinator(deps);

		const first = coordinator.requestShutdown(130);
		const second = coordinator.requestShutdown(143); // second signal mid-flight
		expect(second).toBe(first);

		gate.resolve();
		await first;

		expect(calls.filter((c) => c === "cleanup")).toHaveLength(1);
		expect(calls.filter((c) => c === "destroy")).toHaveLength(1);
		expect(calls.filter((c) => c === "restore")).toHaveLength(1);
		expect(calls).toContain("exit:130"); // the FIRST request's code wins
	});

	test("a request after completion cannot re-run cleanup (cleanup once, forever)", async () => {
		const { deps, calls } = fakeDeps();
		const coordinator = createShutdownCoordinator(deps);

		await coordinator.requestShutdown(0);
		await coordinator.requestShutdown(130); // late signal after quit finished

		expect(calls.filter((c) => c === "cleanup")).toHaveLength(1);
		expect(calls.filter((c) => c === "destroy")).toHaveLength(1);
		expect(calls).toContain("exit:0");
		expect(calls).not.toContain("exit:130");
	});

	test("a failing flush never traps the process and cleanup still runs", async () => {
		const { deps, calls } = fakeDeps({
			flushSession: async () => {
				calls.push("flush");
				throw new Error("session write failed");
			},
		});
		const coordinator = createShutdownCoordinator(deps);

		await coordinator.requestShutdown(0);

		expect(calls).toContain("cleanup");
		expect(calls).toContain("restore");
		expect(calls).toContain("exit:0");
	});

	test("failures in one cleanup step do not skip terminal restore or the exit code", async () => {
		const { deps, calls } = fakeDeps({
			cleanup: async () => {
				calls.push("cleanup");
				throw new Error("pool shutdown failed");
			},
			restoreTerminal: () => {
				calls.push("restore");
			},
		});
		const coordinator = createShutdownCoordinator(deps);

		await coordinator.requestShutdown(0);

		expect(calls).toContain("restore");
		expect(calls).toContain("exit:0");
	});
	test.each(["throw", "reject"])("a closed terminal that makes restoration %s still finalizes shutdown once", async (failure) => {
		const closedTerminal = Object.assign(new Error("i/o error, write"), { code: "EIO" });
		const { deps, calls } = fakeDeps({
			restoreTerminal: () => {
				calls.push("restore");
				if (failure === "reject") return Promise.reject(closedTerminal);
				throw closedTerminal;
			},
		});
		const coordinator = createShutdownCoordinator(deps);
		const first = coordinator.requestShutdown(129);
		const repeated = coordinator.requestShutdown(143);
		expect(repeated).toBe(first);
		await expect(first).resolves.toBeUndefined();
		expect(calls).toEqual(["flush", "cleanup", "destroy", "restore", "exit:129"]);
		await coordinator.requestShutdown(0);
		expect(calls.filter((call) => call === "restore")).toHaveLength(1);
		expect(calls.filter((call) => call.startsWith("exit:"))).toEqual(["exit:129"]);
	});

	test("a renderer without destroy falls back to suspend", async () => {
		const { deps, calls } = fakeDeps({
			renderer: {
				suspend: async () => {
					calls.push("suspend");
				},
			},
		});
		const coordinator = createShutdownCoordinator(deps);

		await coordinator.requestShutdown(0);

		expect(calls).toContain("suspend");
		expect(calls).toContain("restore");
	});

	test("a destroying renderer that throws falls back to suspend and still restores", async () => {
		const { deps, calls } = fakeDeps({
			renderer: {
				destroy: async () => {
					calls.push("destroy");
					throw new Error("destroy exploded");
				},
				suspend: async () => {
					calls.push("suspend");
				},
			},
		});
		const coordinator = createShutdownCoordinator(deps);

		await coordinator.requestShutdown(0);

		expect(calls).toContain("destroy");
		expect(calls).toContain("suspend");
		expect(calls).toContain("restore");
		expect(calls).toContain("exit:0");
	});
});

describe("wireTerminalSignals", () => {
	test("maps SIGINT→130, SIGTERM→143, SIGHUP→129", () => {
		expect(TERMINAL_SIGNAL_EXIT_CODES).toEqual({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 });

		const emitter = new EventEmitter();
		const requested: number[] = [];
		const dispose = wireTerminalSignals(emitter, (code) => requested.push(code));

		emitter.emit("SIGINT");
		emitter.emit("SIGTERM");
		emitter.emit("SIGHUP");

		expect(requested).toEqual([130, 143, 129]);
		dispose();
	});

	test("an in-flight SIGINT followed by SIGTERM keeps the first conventional code", async () => {
		const gate = deferred();
		const emitter = new EventEmitter();
		const { deps, calls } = fakeDeps({
			flushSession: async () => {
				calls.push("flush");
				await gate.promise;
			},
		});
		const coordinator = createShutdownCoordinator(deps);
		const dispose = wireTerminalSignals(emitter, (code) => {
			void coordinator.requestShutdown(code);
		});

		emitter.emit("SIGINT");
		emitter.emit("SIGTERM"); // second signal while the first is in flight
		gate.resolve();
		await coordinator.requestShutdown(130);

		expect(calls.filter((c) => c === "destroy")).toHaveLength(1);
		expect(calls).toContain("exit:130");
		expect(calls).not.toContain("exit:143");
		dispose();
	});

	test("dispose removes every signal listener — nothing fires afterwards", () => {
		const emitter = new EventEmitter();
		let requested = 0;
		const dispose = wireTerminalSignals(emitter, () => requested++);

		dispose();
		emitter.emit("SIGINT");
		emitter.emit("SIGTERM");
		emitter.emit("SIGHUP");

		expect(requested).toBe(0);
	});

	test("an unknown signal requests no exit at all", () => {
		const emitter = new EventEmitter();
		let requested = 0;
		const dispose = wireTerminalSignals(emitter, () => requested++);

		emitter.emit("SIGUSR1");

		expect(requested).toBe(0);
		dispose();
	});
});
