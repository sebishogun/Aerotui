import { describe, expect, test } from "bun:test";
import { collectDependencyReport } from "../../integrations/deps/collector";
import type { DependencyId } from "../../integrations/deps/catalog";
import type { DependencyObservation } from "../../integrations/deps/report";
import { runCommandTreeArgv, type RunCommandTreeResult } from "../../integrations/process-runner";

const platform = { os: "linux", architecture: "x64" };
const passed = (id: DependencyId): DependencyObservation => ({ id, state: "operational", checkedAt: new Date().toISOString(), checks: [{ name: "controlled probe", level: "operation", outcome: "passed", detail: "fixture passed" }] });

describe("bounded asynchronous dependency collection", () => {
	test("routine collection requests detection and verification must be explicit", async () => {
		const modes: unknown[] = [];
		const probe = async (id: DependencyId, context: { mode?: string }): Promise<DependencyObservation> => {
			modes.push(context.mode);
			return passed(id);
		};
		await collectDependencyReport({ platform, dependencies: ["git"] }, probe);
		await collectDependencyReport({ platform, dependencies: ["git"], mode: "verify" }, probe);
		expect(modes).toEqual(["detect", "verify"]);
	});
	test("bounds concurrent probes while keeping the event loop responsive", async () => {
		let active = 0;
		let maximum = 0;
		let ticked = false;
		const timer = setTimeout(() => { ticked = true; }, 5);
		const report = await collectDependencyReport({ platform, dependencies: ["git", "hunk", "xfoil", "gmsh"], concurrency: 2 }, async (id) => {
			active++;
			maximum = Math.max(maximum, active);
			await Bun.sleep(25);
			active--;
			return passed(id);
		});
		clearTimeout(timer);
		expect(ticked).toBe(true);
		expect(maximum).toBe(2);
		expect(report.dependencies.git.state).toBe("operational");
		expect(report.collection.status).toBe("completed");
		expect(report.collection.unsettledDependencies).toEqual([]);
	});
	test("holds the worker slot until a timed-out probe finishes cooperative cleanup", async () => {
		let active = 0;
		let maximum = 0;
		const report = await collectDependencyReport({ platform, dependencies: ["git", "hunk", "xfoil", "gmsh", "su2"], concurrency: 1, probeTimeoutMs: 5 }, async (id, { signal }) => {
			active++;
			maximum = Math.max(maximum, active);
			return new Promise<DependencyObservation>((resolve) => {
				signal.addEventListener("abort", () => {
					setTimeout(() => { active--; resolve(passed(id)); }, 80);
				}, { once: true });
			});
		});
		expect(maximum).toBe(1);
		expect(active).toBe(0);
		expect(report.dependencies.git.state).toBe("not-checked");
		expect(report.dependencies.su2.state).toBe("not-checked");
		expect(report.collection.unsettledDependencies).toEqual([]);
	});
	test("checks the selected feature before unrelated optional inventory", async () => {
		const seen: DependencyId[] = [];
		const report = await collectDependencyReport({ platform, features: ["git"], concurrency: 1, timeoutMs: 25, probeTimeoutMs: 10 }, async (id, { signal }) => {
			seen.push(id);
			if (id === "git") return passed(id);
			return new Promise<DependencyObservation>((resolve) => {
				signal.addEventListener("abort", () => resolve(passed(id)), { once: true });
			});
		});
		expect(seen[0]).toBe("git");
		expect(report.features.git.ready).toBe(true);
		expect(report.collection.status).toBe("timed-out");
	});
	test.skipIf(process.platform === "win32")("waits for an owned process that requires TERM-to-KILL escalation", async () => {
		const controller = new AbortController();
		let pid = 0;
		let settled = false;
		let running: Promise<RunCommandTreeResult> | undefined;
		try {
			const report = await collectDependencyReport({ platform, dependencies: ["git"], signal: controller.signal }, async (id, { signal }) => {
				running = runCommandTreeArgv({
					args: ["/bin/sh", "-c", "trap '' TERM; echo $$; while :; do sleep 1; done"],
					signal, timeout: 4000, maxOutputBytes: 4096, stdin: "ignore",
					onOutput: (output) => {
						const match = output.match(/^([0-9]+)\s*$/);
						if (match) { pid = Number(match[1]); controller.abort(); }
					},
				});
				await running;
				settled = true;
				return passed(id);
			});
			expect(pid).toBeGreaterThan(0);
			expect(settled).toBe(true);
			expect(() => process.kill(pid, 0)).toThrow();
			expect(report.collection.status).toBe("cancelled");
			expect(report.collection.unsettledDependencies).toEqual([]);
			expect(report.dependencies.git.state).toBe("not-checked");
		} finally {
			controller.abort();
			await running;
		}
	}, 8000);
	test("probes ordinary tools but leaves route-only libraries unchecked by default", async () => {
		const seen: DependencyId[] = [];
		const report = await collectDependencyReport({ platform }, async (id) => { seen.push(id); return passed(id); });
		expect(seen).toContain("neuralfoil");
		expect(seen).toContain("su2");
		expect(seen).not.toContain("glm");
		expect(report.dependencies.glm.state).toBe("not-checked");
	});
	test("adds every selected feature requirement and deduplicates explicit IDs", async () => {
		const seen: DependencyId[] = [];
		const report = await collectDependencyReport({ platform, dependencies: ["glm", "glm"], features: ["containers"] }, async (id) => { seen.push(id); return passed(id); });
		expect(seen.sort()).toEqual(["docker", "glm", "podman"]);
		expect(report.ready).toBe(true);
	});
	test("rejects unknown identifiers and invalid limits before probing", async () => {
		let calls = 0;
		const probe = async (id: DependencyId) => { calls++; return passed(id); };
		await expect(collectDependencyReport({ platform, dependencies: ["unknown"] }, probe)).rejects.toThrow(/unknown dependency/i);
		await expect(collectDependencyReport({ platform, features: ["unknown"] }, probe)).rejects.toThrow(/unknown feature/i);
		await expect(collectDependencyReport({ platform, concurrency: 0 }, probe)).rejects.toThrow(/concurrency/i);
		await expect(collectDependencyReport({ platform, probeTimeoutMs: Number.NaN }, probe)).rejects.toThrow(/probeTimeoutMs/);
		const invalidMode = { platform, dependencies: ["git"] };
		Reflect.set(invalidMode, "mode", "install");
		await expect(collectDependencyReport(invalidMode, probe)).rejects.toThrow(/probe mode/);
		expect(calls).toBe(0);
	});
	test("a hung probe becomes inconclusive and receives cancellation at its deadline", async () => {
		let aborted = false;
		const start = Date.now();
		const report = await collectDependencyReport({ platform, dependencies: ["su2"], features: ["su2"], probeTimeoutMs: 25 }, async (id, { signal }) => {
			if (id !== "su2") return passed(id);
			signal.addEventListener("abort", () => { aborted = true; }, { once: true });
			return new Promise<DependencyObservation>(() => {});
		});
		expect(aborted).toBe(true);
		expect(Date.now() - start).toBeLessThan(3500);
		expect(report.dependencies.su2.state).toBe("not-checked");
		expect(report.dependencies.su2.reason).toContain("timed out");
		expect(report.ready).toBe(false);
		expect(report.collection.status).toBe("incomplete");
		expect(report.collection.unsettledDependencies).toEqual(["su2"]);
	});
	test("unfinished cleanup stops queued work instead of exceeding concurrency", async () => {
		const seen: DependencyId[] = [];
		const report = await collectDependencyReport({ platform, dependencies: ["git", "gmsh", "hunk"], concurrency: 1, probeTimeoutMs: 5 }, async (id) => {
			seen.push(id);
			return new Promise<DependencyObservation>(() => {});
		});
		expect(seen).toEqual(["git"]);
		expect(report.collection.status).toBe("incomplete");
		expect(report.collection.unsettledDependencies).toEqual(["git"]);
		expect(report.dependencies.gmsh.checkedAt).toBeUndefined();
		expect(report.dependencies.gmsh.reason).toContain("cleanup");
		expect(report.ready).toBe(true); // Core readiness is independent of scan completion.
	});
	test("the total deadline stops queued probes and preserves unchecked entries", async () => {
		const seen: DependencyId[] = [];
		const report = await collectDependencyReport({ platform, dependencies: ["su2", "gmsh", "git"], concurrency: 1, timeoutMs: 25, probeTimeoutMs: 1000 }, async (id) => {
			seen.push(id);
			return new Promise<DependencyObservation>(() => {});
		});
		expect(seen).toEqual(["su2"]);
		expect(report.dependencies.gmsh.state).toBe("not-checked");
		expect(report.dependencies.git.reason).toContain("deadline");
		expect(report.collection.status).toBe("timed-out");
		expect(report.collection.unsettledDependencies).toEqual(["su2"]);
	});
	test("user cancellation aborts active work and never launches queued work", async () => {
		const controller = new AbortController();
		let calls = 0;
		let signalAborted = false;
		const report = await collectDependencyReport({ platform, dependencies: ["git", "gmsh"], concurrency: 1, signal: controller.signal }, async (_id, { signal }) => {
			calls++;
			signal.addEventListener("abort", () => { signalAborted = true; }, { once: true });
			controller.abort("private user cancellation detail");
			return new Promise<DependencyObservation>(() => {});
		});
		expect(calls).toBe(1);
		expect(signalAborted).toBe(true);
		expect(report.dependencies.git.reason).toContain("cancelled");
		expect(JSON.stringify(report)).not.toContain("private user");
		expect(report.collection.status).toBe("cancelled");
		expect(report.collection.unsettledDependencies).toEqual(["git"]);
	});
	test("a pre-cancelled request launches nothing", async () => {
		let calls = 0;
		const report = await collectDependencyReport({ platform, dependencies: ["git"], signal: AbortSignal.abort() }, async (id) => { calls++; return passed(id); });
		expect(calls).toBe(0);
		expect(report.dependencies.git.state).toBe("not-checked");
		expect(report.collection.status).toBe("cancelled");
		expect(report.collection.unsettledDependencies).toEqual([]);
	});
	test("cancellation prevents already scheduled workers from starting more probes", async () => {
		const controller = new AbortController();
		const called: DependencyId[] = [];
		await collectDependencyReport({ platform, dependencies: ["git", "gmsh", "hunk"], concurrency: 3, signal: controller.signal }, async (id) => {
			called.push(id);
			controller.abort();
			return passed(id);
		});
		expect(called).toEqual(["git"]);
	});
	test("invalid or throwing probes cannot produce readiness or leak raw errors", async () => {
		const report = await collectDependencyReport({ platform, dependencies: ["git", "gmsh", "su2"] }, async (id) => {
			if (id === "git") throw new Error("secret-test-credential");
			if (id === "gmsh") return passed("git");
			return { ...passed(id), checks: [] };
		});
		for (const id of ["git", "gmsh", "su2"] as const) expect(report.dependencies[id].state).toBe("not-checked");
		expect(JSON.stringify(report)).not.toContain("secret-test-credential");
	});
});
