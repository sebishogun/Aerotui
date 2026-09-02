import { CfdError } from "../errors";
import type { CfdYPlusMetadata } from "../types";

const DEFAULT_MAXIMUM_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAXIMUM_ROWS = 2_000_000;
const ESTIMATED_BYTES_PER_ROW = 80;
const COMMA = 44;
const QUOTE = 34;
const LINE_FEED = 10;
const REQUIRED_COLUMN_COUNT = 5;
const COMPLETE_ROW_MASK = (1 << REQUIRED_COLUMN_COUNT) - 1;

const X_SLOT = 0;
const Y_SLOT = 1;
const Z_SLOT = 2;
const PRESSURE_COEFFICIENT_SLOT = 3;
const Y_PLUS_SLOT = 4;
const REQUIRED_COLUMN_IDS = ["x", "y", "z", "pressureCoefficient", "yPlus"] as const;

export interface Su2SurfaceParseOptions {
	readonly maximumBytes?: number;
	readonly maximumRows?: number;
}

export interface ParsedSu2Surface {
	readonly count: number;
	readonly x: Float64Array;
	readonly y: Float64Array;
	readonly z: Float64Array;
	readonly pressureCoefficient: Float64Array;
	readonly yPlus: Float64Array;
	readonly yPlusSummary: CfdYPlusMetadata;
}

interface HeaderColumns {
	readonly slots: Int8Array;
	readonly nextOffset: number;
	readonly nextLineNumber: number;
}

const headerDecoder = new TextDecoder("utf-8", { fatal: true });

function malformed(message: string, details?: unknown): never {
	throw new CfdError("malformed-output", `malformed SU2 surface: ${message}`, {
		backend: "su2",
		retryable: false,
		details,
	});
}

function requirePositiveSafeInteger(value: number, name: string): void {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new TypeError(`${name} must be a positive safe integer`);
	}
}

function isWhitespace(byte: number): boolean {
	return byte === 9 || byte === LINE_FEED || byte === 13 || byte === 32;
}

function normalizeHeaderCell(bytes: Uint8Array, initialStart: number, initialEnd: number): string {
	let start = initialStart;
	let end = initialEnd;
	while (start < end && isWhitespace(bytes[start])) start++;
	while (end > start && isWhitespace(bytes[end - 1])) end--;
	if (start < end && bytes[start] === QUOTE) {
		if (end - start < 2 || bytes[end - 1] !== QUOTE) malformed("unterminated quoted header");
		start++;
		end--;
	}
	let decoded: string;
	try {
		decoded = headerDecoder.decode(bytes.subarray(start, end));
	} catch (cause) {
		throw new CfdError("malformed-output", "malformed SU2 surface: header is not valid UTF-8", {
			backend: "su2",
			retryable: false,
			cause,
		});
	}
	return decoded.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function requiredSlotForHeader(normalized: string): number {
	switch (normalized) {
		case "X":
		case "XCOORD":
		case "COORDX":
			return X_SLOT;
		case "Y":
		case "YCOORD":
		case "COORDY":
			return Y_SLOT;
		case "Z":
		case "ZCOORD":
		case "COORDZ":
			return Z_SLOT;
		case "CP":
		case "PRESSURECOEFFICIENT":
			return PRESSURE_COEFFICIENT_SLOT;
		case "YPLUS":
			return Y_PLUS_SLOT;
		default:
			return -1;
	}
}

function mapHeader(bytes: Uint8Array): HeaderColumns {
	let cellStart = 0;
	if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		cellStart = 3;
	}
	if (cellStart >= bytes.byteLength) malformed("missing header");

	const positions = new Int32Array(REQUIRED_COLUMN_COUNT);
	positions.fill(-1);
	let columnCount = 0;
	let lineNumber = 1;
	let quoted = false;
	let lineHasContent = false;
	for (let offset = cellStart; offset <= bytes.byteLength; offset++) {
		let atLineEnd = offset === bytes.byteLength;
		if (!atLineEnd) {
			const byte = bytes[offset];
			atLineEnd = byte === LINE_FEED;
			if (atLineEnd && quoted) malformed("unterminated quoted header");
			if (byte === QUOTE) {
				lineHasContent = true;
				if (quoted && offset + 1 < bytes.byteLength && bytes[offset + 1] === QUOTE) {
					offset++;
					continue;
				}
				quoted = !quoted;
				continue;
			}
			if (!isWhitespace(byte)) lineHasContent = true;
			if (!atLineEnd && (byte !== COMMA || quoted)) continue;
		} else if (quoted) {
			malformed("unterminated quoted header");
		}

		if (atLineEnd && !lineHasContent) {
			if (offset === bytes.byteLength) malformed("missing header");
			cellStart = offset + 1;
			lineNumber++;
			continue;
		}

		const slot = requiredSlotForHeader(normalizeHeaderCell(bytes, cellStart, offset));
		if (slot >= 0) {
			if (positions[slot] >= 0) malformed(`ambiguous required column ${REQUIRED_COLUMN_IDS[slot]}`);
			positions[slot] = columnCount;
		}
		columnCount++;
		cellStart = offset + 1;
		if (!atLineEnd) continue;

		for (let requiredSlot = 0; requiredSlot < REQUIRED_COLUMN_COUNT; requiredSlot++) {
			if (positions[requiredSlot] < 0) {
				malformed(`missing required column ${REQUIRED_COLUMN_IDS[requiredSlot]}`);
			}
		}
		const slots = new Int8Array(columnCount);
		slots.fill(-1);
		for (let requiredSlot = 0; requiredSlot < REQUIRED_COLUMN_COUNT; requiredSlot++) {
			slots[positions[requiredSlot]] = requiredSlot;
		}
		return {
			slots,
			nextOffset: offset < bytes.byteLength ? offset + 1 : bytes.byteLength,
			nextLineNumber: lineNumber + 1,
		};
	}
	malformed("missing header");
}

function asciiLower(byte: number): number {
	return byte >= 65 && byte <= 90 ? byte + 32 : byte;
}

function matchesAscii(bytes: Uint8Array, start: number, end: number, expected: string): boolean {
	if (end - start !== expected.length) return false;
	for (let offset = 0; offset < expected.length; offset++) {
		if (asciiLower(bytes[start + offset]) !== expected.charCodeAt(offset)) return false;
	}
	return true;
}

function parseFiniteNumber(
	bytes: Uint8Array,
	initialStart: number,
	initialEnd: number,
	field: string,
	lineNumber: number,
): number {
	let start = initialStart;
	let end = initialEnd;
	while (start < end && isWhitespace(bytes[start])) start++;
	while (end > start && isWhitespace(bytes[end - 1])) end--;
	if (start < end && bytes[start] === QUOTE) {
		if (end - start < 2 || bytes[end - 1] !== QUOTE) {
			malformed(`malformed numeric cell for ${field} on line ${lineNumber}`);
		}
		start++;
		end--;
		while (start < end && isWhitespace(bytes[start])) start++;
		while (end > start && isWhitespace(bytes[end - 1])) end--;
	}
	if (start >= end) malformed(`malformed numeric cell for ${field} on line ${lineNumber}`);

	let offset = start;
	let negative = false;
	if (bytes[offset] === 43 || bytes[offset] === 45) {
		negative = bytes[offset] === 45;
		offset++;
	}
	if (
		matchesAscii(bytes, offset, end, "nan")
		|| matchesAscii(bytes, offset, end, "inf")
		|| matchesAscii(bytes, offset, end, "infinity")
	) {
		malformed(`non-finite numeric cell for ${field} on line ${lineNumber}`);
	}

	let value = 0;
	let digits = 0;
	while (offset < end) {
		const digit = bytes[offset] - 48;
		if (digit < 0 || digit > 9) break;
		value = value * 10 + digit;
		digits++;
		offset++;
	}
	let fractionalDigits = 0;
	if (offset < end && bytes[offset] === 46) {
		offset++;
		while (offset < end) {
			const digit = bytes[offset] - 48;
			if (digit < 0 || digit > 9) break;
			value = value * 10 + digit;
			digits++;
			fractionalDigits++;
			offset++;
		}
	}
	if (digits === 0) malformed(`malformed numeric cell for ${field} on line ${lineNumber}`);

	let exponent = 0;
	let exponentNegative = false;
	if (offset < end && (bytes[offset] === 69 || bytes[offset] === 101)) {
		offset++;
		if (offset < end && (bytes[offset] === 43 || bytes[offset] === 45)) {
			exponentNegative = bytes[offset] === 45;
			offset++;
		}
		const exponentStart = offset;
		while (offset < end) {
			const digit = bytes[offset] - 48;
			if (digit < 0 || digit > 9) break;
			exponent = Math.min(10_000, exponent * 10 + digit);
			offset++;
		}
		if (offset === exponentStart) malformed(`malformed numeric cell for ${field} on line ${lineNumber}`);
	}
	if (offset !== end) malformed(`malformed numeric cell for ${field} on line ${lineNumber}`);

	if (value !== 0) {
		const decimalExponent = (exponentNegative ? -exponent : exponent) - fractionalDigits;
		if (decimalExponent < 0) value /= 10 ** -decimalExponent;
		else if (decimalExponent > 0) value *= 10 ** decimalExponent;
	}
	if (negative) value = -value;
	if (!Number.isFinite(value)) malformed(`non-finite numeric cell for ${field} on line ${lineNumber}`);
	return value;
}

/** Parse required SU2 surface columns once without allocating per-row objects or strings. */
export function parseSu2Surface(
	bytes: Uint8Array,
	options: Su2SurfaceParseOptions = {},
): ParsedSu2Surface {
	const maximumBytes = options.maximumBytes ?? DEFAULT_MAXIMUM_BYTES;
	const maximumRows = options.maximumRows ?? DEFAULT_MAXIMUM_ROWS;
	requirePositiveSafeInteger(maximumBytes, "maximumBytes");
	requirePositiveSafeInteger(maximumRows, "maximumRows");
	if (bytes.byteLength > maximumBytes) {
		malformed(`byte limit exceeded: ${bytes.byteLength} > ${maximumBytes}`);
	}

	const header = mapHeader(bytes);
	let capacity = Math.min(maximumRows, Math.max(1, Math.ceil(bytes.byteLength / ESTIMATED_BYTES_PER_ROW)));
	const columns: Float64Array[] = [];
	for (let slot = 0; slot < REQUIRED_COLUMN_COUNT; slot++) columns.push(new Float64Array(capacity));
	const rowValues = new Float64Array(REQUIRED_COLUMN_COUNT);
	let count = 0;
	let cursor = header.nextOffset;
	let lineNumber = header.nextLineNumber;
	let minimumYPlus = Number.POSITIVE_INFINITY;
	let maximumYPlus = Number.NEGATIVE_INFINITY;
	let averageYPlus = 0;

	while (cursor < bytes.byteLength) {
		let contentStart = cursor;
		while (contentStart < bytes.byteLength && isWhitespace(bytes[contentStart])) {
			if (bytes[contentStart] === LINE_FEED) break;
			contentStart++;
		}
		if (contentStart === bytes.byteLength) break;
		if (bytes[contentStart] === LINE_FEED) {
			cursor = contentStart + 1;
			lineNumber++;
			continue;
		}
		cursor = contentStart;

		let cellStart = cursor;
		let column = 0;
		let foundMask = 0;
		let quoted = false;
		let terminated = false;
		let offset = cursor;
		for (; offset < bytes.byteLength; offset++) {
			const byte = bytes[offset];
			if (byte === QUOTE) {
				if (quoted && offset + 1 < bytes.byteLength && bytes[offset + 1] === QUOTE) {
					offset++;
					continue;
				}
				quoted = !quoted;
				continue;
			}
			if (byte !== COMMA && byte !== LINE_FEED) continue;
			if (quoted) {
				if (byte === LINE_FEED) malformed(`unterminated quoted cell on line ${lineNumber}`);
				continue;
			}
			const slot = column < header.slots.length ? header.slots[column] : -1;
			if (slot >= 0) {
				rowValues[slot] = parseFiniteNumber(
					bytes,
					cellStart,
					offset,
					REQUIRED_COLUMN_IDS[slot],
					lineNumber,
				);
				foundMask |= 1 << slot;
			}
			column++;
			cellStart = offset + 1;
			if (byte === LINE_FEED) {
				terminated = true;
				break;
			}
		}
		if (!terminated) {
			if (quoted) foundMask = -1;
			else {
				const slot = column < header.slots.length ? header.slots[column] : -1;
				if (slot >= 0) {
					rowValues[slot] = parseFiniteNumber(
						bytes,
						cellStart,
						bytes.byteLength,
						REQUIRED_COLUMN_IDS[slot],
						lineNumber,
					);
					foundMask |= 1 << slot;
				}
			}
		}

		cursor = terminated ? offset + 1 : bytes.byteLength;
		if (foundMask === -1 || foundMask !== COMPLETE_ROW_MASK) {
			if (!terminated) break;
			malformed(`incomplete data row on line ${lineNumber}`);
		}
		if (rowValues[Y_PLUS_SLOT] < 0) malformed(`negative yPlus on line ${lineNumber}`);
		if (count >= maximumRows) malformed(`row limit exceeded: more than ${maximumRows} rows`);
		if (count === capacity) {
			const nextCapacity = Math.min(maximumRows, Math.max(capacity + 1, capacity * 2));
			for (let slot = 0; slot < REQUIRED_COLUMN_COUNT; slot++) {
				const grown = new Float64Array(nextCapacity);
				grown.set(columns[slot]);
				columns[slot] = grown;
			}
			capacity = nextCapacity;
		}
		for (let slot = 0; slot < REQUIRED_COLUMN_COUNT; slot++) columns[slot][count] = rowValues[slot];
		const yPlus = rowValues[Y_PLUS_SLOT];
		if (yPlus < minimumYPlus) minimumYPlus = yPlus;
		if (yPlus > maximumYPlus) maximumYPlus = yPlus;
		averageYPlus += (yPlus - averageYPlus) / (count + 1);
		count++;
		lineNumber++;
	}

	if (count === 0) malformed("no complete data rows");
	return Object.freeze({
		count,
		x: columns[X_SLOT].subarray(0, count),
		y: columns[Y_SLOT].subarray(0, count),
		z: columns[Z_SLOT].subarray(0, count),
		pressureCoefficient: columns[PRESSURE_COEFFICIENT_SLOT].subarray(0, count),
		yPlus: columns[Y_PLUS_SLOT].subarray(0, count),
		yPlusSummary: Object.freeze({
			minimum: minimumYPlus,
			maximum: maximumYPlus,
			average: averageYPlus,
		}),
	});
}
