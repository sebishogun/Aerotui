/**
 * NeuralFoil persistent-subprocess start race — single-flight + generations.
 *
 * The old start() spawned unconditionally: N concurrent analyze()/start()
 * callers produced N children (all but the last orphaned), and stop() during
 * startup never rejected the in-flight start — callers hung until the 20s
 * timeout. Worse, frames from a killed child could still land: a late READY
 * marked a stopped instance ready (a subsequent analyze then crashed on the
 * null process) and a late stream-end aborted a RESTARTED child's start.
 *
 * These tests drive real python fake servers whose behavior is timed
 * deterministically (marker files count spawns; SIGTERM handlers delay death
 * to make "late" events land at a known time). No real signals, no real
 * neuralfoil import.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	NeuralFoilSubprocess,
	getNeuralFoil,
	shutdownNeuralFoil,
	setNeuralFoilInstanceFactoryForTests,
	type NeuralFoilInput,
} from "../../analysis/neuralfoil/python-bridge";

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

const ANSWER = (result: unknown): string =>
	`print(json.dumps({"id": req["id"], "result": ${JSON.stringify(result)}}), flush=True)`;

/** Every fake server writes one marker line at startup — the spawn counter. */
function server(body: string, marker: string): string {
	return `
import sys, json, time
with open(${JSON.stringify(marker)}, "a") as f:
    f.write("spawned\\n")
${body}
`;
}

/** Answers every request after a short delay. */
const ECHO_BODY = `
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    time.sleep(0.01)
    ${ANSWER(HAPPY_RESULT)}
`;

/** Dies before READY. */
const DYING_BODY = `
sys.exit(1)
`;

/** READY after a fixed delay, then answers. */
const DELAYED_READY_BODY = (readyDelay: number): string => `
time.sleep(${readyDelay})
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    time.sleep(0.3)
    ${ANSWER(HAPPY_RESULT)}
`;

/**
 * Prints a LATE "READY" when it receives SIGTERM (the frame lands in the pipe
 * after the parent's stop()), then lingers briefly before dying. Answers
 * requests normally while alive.
 */
const LATE_READY_ON_TERM_BODY = `
import signal, os
def on_term(sig, frame):
    print("READY", flush=True)
    time.sleep(0.2)
signal.signal(signal.SIGTERM, on_term)
print("READY", flush=True)
for line in sys.stdin:
    req = json.loads(line)
    ${ANSWER(HAPPY_RESULT)}
`;

/**
 * READY only after 0.8s, and SIGTERM death is DELAYED 0.5s. Used to land a
 * stale stream-end from a killed child while a NEW child's start is in flight.
 */
const TERM_DELAYED_READY_BODY = `
import signal, os
def on_term(sig, frame):
    time.sleep(0.5)
    os._exit(0)
signal.signal(signal.SIGTERM, on_term)
time.sleep(0.8)
print("READY", flush=True)
time.sleep(60)
`;

let markerCounter = 0;
const createdMarkers: string[] = [];

function uniqueMarker(): string {
	const marker = join(tmpdir(), `aerotui-nf-race-${process.pid}-${markerCounter++}.marker`);
	createdMarkers.push(marker);
	return marker;
}

function spawnCount(marker: string): number {
	try {
		return readFileSync(marker, "utf8").split("\n").filter((l) => l === "spawned").length;
	} catch {
		return 0;
	}
}

afterEach(() => {
	setNeuralFoilInstanceFactoryForTests(null);
	shutdownNeuralFoil();
	for (const marker of createdMarkers.splice(0)) rmSync(marker, { force: true });
});

describe("NeuralFoilSubprocess single-flight start", () => {
	test("20 concurrent analyses share ONE spawn", async () => {
		const marker = uniqueMarker();
		const nf = new NeuralFoilSubprocess(["python3", "-u", "-c", server(ECHO_BODY, marker)]);
		try {
			const results = await Promise.all(
				Array.from({ length: 20 }, () => nf.analyze(INPUT)),
			);
			expect(results.every((r) => r.CL === 0.82)).toBe(true);
			expect(spawnCount(marker)).toBe(1); // one spawn, one readiness wait
		} finally {
			nf.stop();
		}
	}, 15000);

	test("a failed start clears the latch — the retry spawns a fresh child", async () => {
		const marker = uniqueMarker();
		const nf = new NeuralFoilSubprocess(["python3", "-u", "-c", server(DYING_BODY, marker)]);
		try {
			await expect(nf.start()).rejects.toThrow(/exited before ready/);
			expect(spawnCount(marker)).toBe(1);
			await expect(nf.start()).rejects.toThrow(/exited before ready/);
			expect(spawnCount(marker)).toBe(2); // the latch did NOT stay stuck
		} finally {
			nf.stop();
		}
	}, 15000);

	test(
		"stop during start rejects startup + the pending request and kills the sole child",
		async () => {
			const marker = uniqueMarker();
			const nf = new NeuralFoilSubprocess([
				"python3",
				"-u",
				"-c",
				server(DELAYED_READY_BODY(0.4), marker),
			]);
			try {
				const p = nf.analyze(INPUT); // start in flight (READY at 0.4s)
				p.catch(() => {});
				await Bun.sleep(50);
				nf.stop();
				await expect(p).rejects.toThrow(/stopped/);
				await Bun.sleep(150); // let any late events from the killed child land
				expect(spawnCount(marker)).toBe(1); // no second child spawned anywhere
			} finally {
				nf.stop();
			}
		},
		5000,
	);

	test("restart after stop spawns a fresh child and answers", async () => {
		const marker = uniqueMarker();
		const nf = new NeuralFoilSubprocess([
			"python3",
			"-u",
			"-c",
			server(DELAYED_READY_BODY(0.2), marker),
		]);
		try {
			await nf.start();
			nf.stop();
			await Bun.sleep(50);
			const r = await nf.analyze(INPUT);
			expect(r.CL).toBe(0.82);
			expect(spawnCount(marker)).toBe(2); // a fresh child, not the stopped one
		} finally {
			nf.stop();
		}
	}, 10000);

	test("a late READY from the old child cannot mark a stopped instance ready", async () => {
		const marker = uniqueMarker();
		const nf = new NeuralFoilSubprocess([
			"python3",
			"-u",
			"-c",
			server(LATE_READY_ON_TERM_BODY, marker),
		]);
		try {
			await nf.start(); // gen1 READY processed
			nf.stop(); // SIGTERM → the dying child prints a late READY
			await Bun.sleep(150); // the late frame lands and is processed
			// The stopped instance must NOT trust the stale ready: analyze must
			// spawn a fresh child instead of writing to the null process.
			const r = await nf.analyze(INPUT);
			expect(r.CL).toBe(0.82);
			expect(spawnCount(marker)).toBe(2);
		} finally {
			nf.stop();
		}
	}, 10000);

	test("a stale stream-end from the old child cannot abort the new child's start", async () => {
		const marker = uniqueMarker();
		const nf = new NeuralFoilSubprocess([
			"python3",
			"-u",
			"-c",
			server(TERM_DELAYED_READY_BODY, marker),
		]);
		try {
			const p1 = nf.start(); // gen1 start in flight (READY at 0.8s)
			p1.catch(() => {});
			await Bun.sleep(100);
			nf.stop(); // gen1 killed; its stream ends 0.5s later (delayed TERM death)
			const p2 = nf.start(); // gen2 start in flight (READY at 0.8s after ITS spawn)
			p2.catch(() => {});
			// Gen1's stale stream-end lands ~0.5s after stop — while gen2's
			// start is still waiting. It must not abort gen2.
			await expect(p2).resolves.toBeUndefined();
			expect(spawnCount(marker)).toBe(2);
		} finally {
			nf.stop();
		}
	}, 10000);
});

describe("getNeuralFoil singleton latch", () => {
	test("20 concurrent callers share ONE instance and ONE spawn", async () => {
		const marker = uniqueMarker();
		setNeuralFoilInstanceFactoryForTests(
			() => new NeuralFoilSubprocess(["python3", "-u", "-c", server(ECHO_BODY, marker)]),
		);
		try {
			const instances = await Promise.all(
				Array.from({ length: 20 }, () => getNeuralFoil()),
			);
			expect(instances.every((i) => i === instances[0])).toBe(true);
			expect(spawnCount(marker)).toBe(1);
		} finally {
			setNeuralFoilInstanceFactoryForTests(null);
			shutdownNeuralFoil();
		}
	}, 15000);

	test("a failed singleton startup clears the latch — the retry spawns again and succeeds", async () => {
		const marker = uniqueMarker();
		let factoryCalls = 0;
		setNeuralFoilInstanceFactoryForTests(() => {
			factoryCalls++;
			if (factoryCalls === 1) {
				return new NeuralFoilSubprocess(["python3", "-u", "-c", server(DYING_BODY, marker)]);
			}
			return new NeuralFoilSubprocess(["python3", "-u", "-c", server(ECHO_BODY, marker)]);
		});
		try {
			await expect(getNeuralFoil()).rejects.toThrow(/exited before ready/);
			const instance = await getNeuralFoil(); // must NOT return the broken instance
			expect(instance).toBeDefined();
			expect(spawnCount(marker)).toBe(2); // one dying spawn + one echo spawn
		} finally {
			setNeuralFoilInstanceFactoryForTests(null);
			shutdownNeuralFoil();
		}
	}, 15000);

	test("shutdownNeuralFoil during an in-flight singleton start rejects the callers", async () => {
		const marker = uniqueMarker();
		setNeuralFoilInstanceFactoryForTests(
			() => new NeuralFoilSubprocess(["python3", "-u", "-c", server(DELAYED_READY_BODY(0.4), marker)]),
		);
		try {
			const p = getNeuralFoil(); // start in flight
			p.catch(() => {});
			await Bun.sleep(50);
			shutdownNeuralFoil();
			await expect(p).rejects.toThrow(/stopped/);
			await Bun.sleep(150);
			expect(spawnCount(marker)).toBe(1); // the killed child only — no leak
		} finally {
			setNeuralFoilInstanceFactoryForTests(null);
			shutdownNeuralFoil();
		}
	}, 10000);
});