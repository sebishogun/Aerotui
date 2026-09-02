import { describe, expect, test } from "bun:test";
import { getEventListeners } from "node:events";
import { runCfdCommand } from "../../../integrations/cfd/process";
import { CfdError, type CfdFailureCode } from "../../../integrations/cfd/errors";

async function expectCfdError(promise: Promise<unknown>, code: CfdFailureCode): Promise<CfdError> {
	try {
		await promise;
		throw new Error("expected CFD command to fail");
	} catch (error) {
		expect(error).toBeInstanceOf(CfdError);
		expect((error as CfdError).code).toBe(code);
		return error as CfdError;
	}
}

describe("bounded CFD argv process", () => {
	test("returns separate stdout, stderr, code, and signal on normal exit", async () => {
		const result = await runCfdCommand({
			backend: "su2",
			args: ["sh", "-c", "printf out; printf err >&2"],
			timeout: 5_000,
			maxOutputBytes: 1024,
		});
		expect(result.stdout).toBe("out");
		expect(result.stderr).toBe("err");
		expect(result.code).toBe(0);
		expect(result.signal).toBeNull();
		expect(result.timedOut).toBe(false);
		expect(result.cancelled).toBe(false);
	});

	test("maps a nonzero exit without parsing stderr text", async () => {
		const error = await expectCfdError(
			runCfdCommand({
				backend: "openfoam",
				args: ["sh", "-c", "printf arbitrary >&2; exit 7"],
				timeout: 5_000,
				maxOutputBytes: 1024,
			}),
			"launch-failure",
		);
		expect(error.backend).toBe("openfoam");
	});

	test("maps absent executables to missing-dependency", async () => {
		await expectCfdError(
			runCfdCommand({
				backend: "su2",
				args: [`aerotui-command-that-does-not-exist-${process.pid}`],
				timeout: 5_000,
				maxOutputBytes: 1024,
			}),
			"missing-dependency",
		);
	});

	test("distinguishes timeout from cancellation and removes abort listeners", async () => {
		await expectCfdError(
			runCfdCommand({
				backend: "su2",
				args: ["sh", "-c", "sleep 10"],
				timeout: 50,
				killGraceMs: 50,
				maxOutputBytes: 1024,
			}),
			"timeout",
		);

		const controller = new AbortController();
		const pending = runCfdCommand({
			backend: "su2",
			args: ["sh", "-c", "printf started; sleep 10"],
			timeout: 5_000,
			killGraceMs: 50,
			maxOutputBytes: 1024,
			signal: controller.signal,
		});
		await Bun.sleep(30);
		controller.abort();
		await expectCfdError(pending, "cancellation");
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	});

	test("pre-abort never launches", async () => {
		const controller = new AbortController();
		controller.abort();
		await expectCfdError(
			runCfdCommand({
				backend: "openfoam",
				args: ["sh", "-c", "exit 0"],
				timeout: 5_000,
				maxOutputBytes: 1024,
				signal: controller.signal,
			}),
			"cancellation",
		);
	});

	test("fails closed when either output stream exceeds its bound", async () => {
		await expectCfdError(
			runCfdCommand({
				backend: "su2",
				args: ["sh", "-c", "printf 123456789"],
				timeout: 5_000,
				killGraceMs: 50,
				maxOutputBytes: 4,
			}),
			"malformed-output",
		);
	});

	test("requires finite lifecycle bounds before launch", async () => {
		for (const options of [
			{ timeout: 0, maxOutputBytes: 1024 },
			{ timeout: Number.POSITIVE_INFINITY, maxOutputBytes: 1024 },
			{ timeout: 1000, maxOutputBytes: Number.POSITIVE_INFINITY },
		]) {
			await expectCfdError(
				runCfdCommand({
					backend: "su2",
					args: ["sh", "-c", "exit 0"],
					...options,
				}),
				"unsupported-request",
			);
		}
	});
});
