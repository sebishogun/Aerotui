/**
 * Finding 5: scripts/neuralfoil_server.py used a shared world-writable socket
 * path, unlinked another live instance's socket, grew an unbounded no-newline
 * buffer, and cleaned up paths it no longer owned.
 *
 * The ownership/protocol rules live in scripts/neuralfoil_socket_utils.py
 * (pure stdlib — no neuralfoil import), exercised by a python self-test that
 * this suite shells out to. Also syntax-compiles the real server so a broken
 * edit cannot hide behind its heavy import.
 */

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

const SCRIPT = resolve(
	import.meta.dir,
	"../../../scripts/test_neuralfoil_socket_utils.py",
);
const SERVER = resolve(import.meta.dir, "../../../scripts/neuralfoil_server.py");

describe("neuralfoil socket server ownership/protocol", () => {
	test("all python self-test checks pass (refuse steal, owned cleanup, frame cap, strict JSON)", () => {
		let result: { exitCode: number | null; stdout: Uint8Array; stderr: Uint8Array };
		try {
			result = Bun.spawnSync(["python3", SCRIPT]);
		} catch (e) {
			throw new Error(`python3 not available: ${e}`);
		}
		const out = new TextDecoder().decode(result.stdout);
		const err = new TextDecoder().decode(result.stderr);
		expect(
			result.exitCode,
			`python self-test failed\nSTDOUT:\n${out}\nSTDERR:\n${err}`,
		).toBe(0);
		expect(out).toContain("ALL PASS");
	});

	test("neuralfoil_server.py still syntax-compiles (imports happen at runtime)", () => {
		const result = Bun.spawnSync(["python3", "-m", "py_compile", SERVER]);
		expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
	});
});