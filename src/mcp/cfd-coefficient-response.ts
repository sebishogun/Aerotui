import type { AeroResult, Polar } from "../core/types";
import { CFD_MCP_RESPONSE_BYTES } from "./cfd-resources";

/** Keeps every point and result ID in the reply, including the default 41-point polar. */
export const CFD_MCP_MAX_POINTS = 64;
type Range = { start: number; end: number; step: number };
type Reply = { content: { type: "text"; text: string }[]; isError?: boolean };

export function cfdMcpAlphas(range: Range, custom?: readonly number[], sweeps = 1): number[] {
	const excessive = () => new Error(`CFD MCP requests allow at most ${CFD_MCP_MAX_POINTS} total points. Split the sweep into smaller requests; every completed point has a result resource.`);
	if (!Number.isSafeInteger(sweeps) || sweeps < 1 || sweeps > CFD_MCP_MAX_POINTS) throw excessive();
	if (custom !== undefined) {
		if (!custom.length || custom.some(alpha => !Number.isFinite(alpha))) throw new Error("CFD alphas must contain finite numbers and cannot be empty");
		if (custom.length * sweeps > CFD_MCP_MAX_POINTS) throw excessive();
		return [...custom];
	}
	if (![range.start, range.end, range.step].every(Number.isFinite) || range.step <= 0 || range.end < range.start) {
		throw new Error("CFD alpha range requires finite values, end >= start, and a positive step");
	}
	const alphas: number[] = [];
	for (let alpha = range.start; alpha <= range.end;) {
		if ((alphas.length + 1) * sweeps > CFD_MCP_MAX_POINTS) throw excessive();
		alphas.push(alpha);
		const next = alpha + range.step;
		if (next <= alpha) throw new Error("CFD alpha step is too small to advance the sweep");
		alpha = next;
	}
	return alphas;
}

/** Multi-point replies refer to the full, independently bounded stored summary. */
export function cfdMcpMetadata(info: AeroResult["cfd"]) {
	if (!info) return undefined;
	return { resultId: info.resultId, status: info.status, support: info.support, convergence: info.convergence,
		reasonCount: info.reasons.length, summaryUri: `cfd-result://${info.resultId}/summary` };
}

function shortError(error: string): string {
	// Budget encoded JSON bytes, including escaped control characters and Unicode.
	let bytes = 0, result = "";
	for (const char of error) {
		bytes += Buffer.byteLength(JSON.stringify(char)) - 2;
		if (bytes > 128) return `${result}…`;
		result += char;
	}
	return result;
}

export function cfdMcpAccounting(accounting: NonNullable<Polar["cfd"]>) {
	return { ...accounting, failures: accounting.failures.map(failure => {
		const error = shortError(failure.error);
		return { ...failure, error, ...(error === failure.error ? {} : { errorTruncated: true }) };
	}) };
}

export function boundedCfdCoefficientReply(reply: Reply): Reply {
	if (Buffer.byteLength(JSON.stringify(reply)) > CFD_MCP_RESPONSE_BYTES) throw new Error("CFD response exceeds 64 KiB; request fewer points");
	return reply;
}

export function cfdCoefficientReply(data: unknown, text: string, format: unknown, isError: boolean, style?: "polar" | "batch"): Reply {
	const json = JSON.stringify(data);
	const structured = style === "batch" ? `\`\`\`json\n${json}\n\`\`\`` : style === "polar" && format !== "json" ? `\n---\nStructured Data:\n${json}` : json;
	return boundedCfdCoefficientReply({ ...(isError ? { isError: true } : {}), content:
		(format === "json" ? [structured] : format === "text" ? [text] : [text, structured]).map(value => ({ type: "text", text: value })) });
}

export function cfdMcpError(error: unknown): Reply {
	return { isError: true, content: [{ type: "text", text: `Error: ${String(error).slice(0, 4000)}` }] };
}
