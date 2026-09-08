import type { CfdBackendId } from "./types";

export const CFD_FAILURE_CODES = [
	"missing-dependency",
	"unsupported-request",
	"invalid-geometry",
	"invalid-mesh",
	"launch-failure",
	"timeout",
	"cancellation",
	"divergence",
	"unconverged-completion",
	"malformed-output",
	"field-conversion-failure",
] as const;

export type CfdFailureCode = (typeof CFD_FAILURE_CODES)[number];

export interface CfdErrorOptions {
	readonly backend?: CfdBackendId;
	readonly cause?: unknown;
	readonly retryable?: boolean;
	readonly details?: unknown;
}

export class CfdError extends Error {
	readonly code: CfdFailureCode;
	readonly backend?: CfdBackendId;
	readonly retryable: boolean;
	readonly details?: unknown;

	constructor(code: CfdFailureCode, message: string, options: CfdErrorOptions = {}) {
		super(message, { cause: options.cause });
		this.name = "CfdError";
		this.code = code;
		this.backend = options.backend;
		this.retryable = options.retryable ?? (code === "timeout" || code === "launch-failure");
		this.details = options.details;
	}
}
