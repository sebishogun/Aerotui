import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { CfdError } from "../errors";
import type { CfdArtifactDescriptor, CfdYPlusMetadata } from "../types";

export const OPENFOAM_Y_PLUS_BYTE_LIMIT = 16 * 1024 * 1024;

export interface OpenFOAMYPlusSample {
	readonly time: number;
	readonly summary: CfdYPlusMetadata;
}

function malformed(message: string, cause?: unknown): never {
	throw new CfdError("malformed-output", `OpenFOAM y-plus output ${message}`, {
		backend: "openfoam", retryable: false, cause,
	});
}

/** Foundation/OpenCFD yPlus.dat: Time, patch, min, max, average. */
export function parseOpenFOAMYPlus(
	text: string,
	expectedTime: number,
	timeTolerance = 0,
): OpenFOAMYPlusSample {
	if (!Number.isFinite(expectedTime) || expectedTime < 0) throw new TypeError("Expected y-plus time must be finite and >= 0");
	if (!Number.isFinite(timeTolerance) || timeTolerance < 0) throw new TypeError("Expected y-plus time tolerance must be finite and >= 0");
	let last: OpenFOAMYPlusSample | undefined;
	let start = 0;
	let lines = 0;
	while (start < text.length) {
		const end = text.indexOf("\n", start);
		const line = text.slice(start, end < 0 ? text.length : end).trim();
		start = end < 0 ? text.length : end + 1;
		if (++lines > 1_000_010 || line.length > 512) malformed("exceeds its line limit");
		if (!line || line.startsWith("#")) continue;
		const columns = line.split(/\s+/);
		if (columns.length !== 5) malformed("has a malformed measurement row");
		const time = Number(columns[0]);
		const minimum = Number(columns[2]);
		const maximum = Number(columns[3]);
		const average = Number(columns[4]);
		if (![time, minimum, maximum, average].every((value) => Number.isFinite(value) && value >= 0)) {
			malformed("contains a non-finite or negative measurement");
		}
		if (minimum > average || average > maximum) malformed("has inconsistent min/max/average values");
		if (columns[1] !== "airfoil-wall") continue;
		if (last && time <= last.time) malformed("has duplicate or unordered airfoil-wall samples");
		last = Object.freeze({ time, summary: Object.freeze({ minimum, maximum, average }) });
	}
	if (!last) malformed("has no airfoil-wall measurement");
	if (Math.abs(last.time - expectedTime) > timeTolerance) {
		malformed("does not match the final force sample time");
	}
	return last;
}

export async function readOpenFOAMYPlus(
	caseDir: string,
	expectedTime: number,
	timeTolerance = 0,
): Promise<OpenFOAMYPlusSample & { readonly artifact: CfdArtifactDescriptor }> {
	const path = join(caseDir, "postProcessing", "yPlus", "0", "yPlus.dat");
	try {
		const canonicalCase = await realpath(caseDir);
		const canonicalPath = await realpath(path);
		if (!canonicalPath.startsWith(`${canonicalCase}${sep}`)) malformed("escapes the owned case");
		// A FIFO must not block before we can inspect the opened file type.
		const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const metadata = await file.stat();
			if (!metadata.isFile() || metadata.size <= 0 || metadata.size > OPENFOAM_Y_PLUS_BYTE_LIMIT) {
				malformed("is not a bounded nonempty regular file");
			}
			// Read one extra byte to catch growth without allocating an unbounded file.
			const buffer = new Uint8Array(metadata.size + 1);
			let length = 0;
			while (length < buffer.length) {
				const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
				if (bytesRead === 0) break;
				length += bytesRead;
			}
			if (length !== metadata.size) malformed("changed size while being read");
			const bytes = buffer.subarray(0, length);
			const sample = parseOpenFOAMYPlus(new TextDecoder("utf-8", { fatal: true }).decode(bytes), expectedTime, timeTolerance);
			return Object.freeze({
				...sample,
				artifact: Object.freeze({
					kind: "log", format: "openfoam-y-plus", path, bytes: length,
					sha256: createHash("sha256").update(bytes).digest("hex"),
				}),
			});
		} finally {
			await file.close();
		}
	} catch (cause) {
		if (cause instanceof CfdError) throw cause;
		malformed("could not be read as an owned measurement file", cause);
	}
}
