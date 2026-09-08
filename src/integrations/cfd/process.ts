import {
	runCommandTreeArgv,
	type RunCommandTreeArgvOptions,
	type RunCommandTreeResult,
} from "../process-runner";
import { CfdError } from "./errors";
import type { CfdBackendId } from "./types";

export interface RunCfdCommandOptions
	extends Omit<RunCommandTreeArgvOptions, "timeout" | "maxOutputBytes"> {
	readonly backend: CfdBackendId;
	readonly timeout: number;
	readonly maxOutputBytes: number;
}

function invalidBound(value: number): boolean {
	return !Number.isSafeInteger(value) || value <= 0;
}

/** Run one solver argv and map lifecycle fields to stable CFD failure codes. */
export async function runCfdCommand(options: RunCfdCommandOptions): Promise<RunCommandTreeResult> {
	if (invalidBound(options.timeout)) {
		throw new CfdError("unsupported-request", "CFD timeout must be a finite positive integer", {
			backend: options.backend,
			retryable: false,
		});
	}
	if (invalidBound(options.maxOutputBytes)) {
		throw new CfdError(
			"unsupported-request",
			"CFD output limit must be a finite positive integer",
			{ backend: options.backend, retryable: false },
		);
	}
	if (options.args.length === 0) {
		throw new CfdError("unsupported-request", "CFD command argv must not be empty", {
			backend: options.backend,
			retryable: false,
		});
	}

	const { backend, ...processOptions } = options;
	const result = await runCommandTreeArgv(processOptions);
	if (result.success) return result;
	if (result.cancelled) {
		throw new CfdError("cancellation", "CFD process was cancelled", {
			backend,
			retryable: true,
		});
	}
	if (result.timedOut) {
		throw new CfdError("timeout", "CFD process timed out", { backend, retryable: true });
	}
	if (result.outputLimitExceeded) {
		throw new CfdError("malformed-output", "CFD process output exceeded its safe limit", {
			backend,
			retryable: false,
		});
	}
	if (result.spawnFailed && result.spawnErrorCode === "ENOENT") {
		throw new CfdError("missing-dependency", `${backend} executable was not found`, {
			backend,
			retryable: false,
		});
	}
	if (result.signal) {
		throw new CfdError("divergence", `CFD process terminated with ${result.signal}`, {
			backend,
			retryable: true,
		});
	}
	throw new CfdError("launch-failure", `CFD process exited with code ${result.code}`, {
		backend,
		retryable: true,
	});
}
