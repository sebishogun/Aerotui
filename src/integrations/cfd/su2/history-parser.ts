import { CfdError } from "../errors";

const DEFAULT_MAXIMUM_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAXIMUM_ROWS = 2_000_000;
const ESTIMATED_BYTES_PER_ROW = 96;
const COMMA = 44;
const QUOTE = 34;
const LINE_FEED = 10;
const REQUIRED_COLUMN_COUNT = 9;
const COMPLETE_ROW_MASK = (1 << REQUIRED_COLUMN_COUNT) - 1;

const ITERATION_SLOT = 0;
const CL_SLOT = 1;
const CD_SLOT = 2;
const CM_SLOT = 3;
const PRESSURE_SLOT = 4;
const VELOCITY_X_SLOT = 5;
const VELOCITY_Y_SLOT = 6;
const VELOCITY_Z_SLOT = 7;
const NU_TILDA_SLOT = 8;

const REQUIRED_COLUMN_IDS = ["iteration", "CL", "CD", "CM", "p", "U", "V", "W", "nuTilda"] as const;

export const SU2_HISTORY_RESIDUAL_IDS = Object.freeze(["p", "U", "V", "W", "nuTilda"] as const);
export const SU2_COMPRESSIBLE_RESIDUAL_IDS = Object.freeze(["rho", "U", "V", "W", "e", "nuTilda"] as const);
export const SU2_TRANSITION_RESIDUAL_IDS = Object.freeze([
	"p",
	"U",
	"V",
	"W",
	"k",
	"omega",
	"gammaInt",
	"ReThetat",
] as const);

export type Su2HistoryResidualId = (typeof SU2_HISTORY_RESIDUAL_IDS)[number];
export type Su2AnyResidualId =
	| Su2HistoryResidualId
	| (typeof SU2_COMPRESSIBLE_RESIDUAL_IDS)[number]
	| (typeof SU2_TRANSITION_RESIDUAL_IDS)[number];

export interface ParsedSu2RegimeHistory {
	readonly count: number;
	readonly iteration: Float64Array;
	readonly CL: Float64Array;
	readonly CD: Float64Array;
	readonly CM: Float64Array;
	readonly residualIds: readonly Su2AnyResidualId[];
	readonly residuals: Readonly<Record<string, Float64Array>>;
	readonly final: Readonly<{ iteration: number; CL: number; CD: number; CM: number }>;
}

export interface Su2HistoryParseOptions {
	readonly maximumBytes?: number;
	readonly maximumRows?: number;
}

export interface ParsedSu2History {
	readonly count: number;
	readonly iteration: Float64Array;
	readonly CL: Float64Array;
	readonly CD: Float64Array;
	readonly CM: Float64Array;
	readonly residuals: Readonly<Record<Su2HistoryResidualId, Float64Array>>;
	readonly final: Readonly<{ iteration: number; CL: number; CD: number; CM: number }>;
}

interface HeaderColumns {
	readonly slots: Int8Array;
	readonly nextOffset: number;
	readonly nextLineNumber: number;
}

const headerDecoder = new TextDecoder("utf-8", { fatal: true });

function malformed(message: string, details?: unknown): never {
	throw new CfdError("malformed-output", `malformed SU2 history: ${message}`, {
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
		throw new CfdError("malformed-output", "malformed SU2 history: header is not valid UTF-8", {
			backend: "su2",
			retryable: false,
			cause,
		});
	}
	return decoded.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function requiredSlotForHeader(normalized: string): number {
	switch (normalized) {
		case "ITER":
		case "ITERATION":
		case "INNERITER":
		case "OUTERITER":
		case "TIMEITER":
			return ITERATION_SLOT;
		case "CL":
		case "LIFT":
		case "LIFTCOEFFICIENT":
			return CL_SLOT;
		case "CD":
		case "DRAG":
		case "DRAGCOEFFICIENT":
			return CD_SLOT;
		case "CM":
		case "CMY":
		case "MOMENTY":
		case "MOMENTCOEFFICIENT":
			return CM_SLOT;
		case "RMSP":
		case "RMSPRESSURE":
			return PRESSURE_SLOT;
		case "RMSU":
		case "RMSVELOCITYX":
			return VELOCITY_X_SLOT;
		case "RMSV":
		case "RMSVELOCITYY":
			return VELOCITY_Y_SLOT;
		case "RMSW":
		case "RMSVELOCITYZ":
			return VELOCITY_Z_SLOT;
		case "RMSNU":
		case "RMSNUTILDA":
		case "RMSNUTILDE":
			return NU_TILDA_SLOT;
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
		matchesAscii(bytes, offset, end, "nan") ||
		matchesAscii(bytes, offset, end, "inf") ||
		matchesAscii(bytes, offset, end, "infinity")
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

/** Parse required SU2 history columns once without allocating per-row objects or strings. */
export function parseSu2History(
	bytes: Uint8Array,
	options: Su2HistoryParseOptions = {},
): ParsedSu2History {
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
		count++;
		lineNumber++;
	}

	if (count === 0) malformed("no complete data rows");
	const iteration = columns[ITERATION_SLOT].subarray(0, count);
	const CL = columns[CL_SLOT].subarray(0, count);
	const CD = columns[CD_SLOT].subarray(0, count);
	const CM = columns[CM_SLOT].subarray(0, count);
	const residuals = Object.freeze({
		p: columns[PRESSURE_SLOT].subarray(0, count),
		U: columns[VELOCITY_X_SLOT].subarray(0, count),
		V: columns[VELOCITY_Y_SLOT].subarray(0, count),
		W: columns[VELOCITY_Z_SLOT].subarray(0, count),
		nuTilda: columns[NU_TILDA_SLOT].subarray(0, count),
	});
	const finalIndex = count - 1;
	return Object.freeze({
		count,
		iteration,
		CL,
		CD,
		CM,
		residuals,
		final: Object.freeze({
			iteration: iteration[finalIndex],
			CL: CL[finalIndex],
			CD: CD[finalIndex],
			CM: CM[finalIndex],
		}),
	});
}

function normalizedHeaderToRegimeId(normalized: string, rawCell?: string): string | null {
	if (rawCell && /\brms\[\s*w\s*\]/i.test(rawCell) && rawCell.includes("w") && !rawCell.includes("W")) {
		return "omega";
	}
	switch (normalized) {
		case "ITER":
		case "ITERATION":
		case "INNERITER":
		case "OUTERITER":
		case "TIMEITER":
			return "iteration";
		case "CL":
		case "LIFT":
		case "LIFTCOEFFICIENT":
			return "CL";
		case "CD":
		case "DRAG":
		case "DRAGCOEFFICIENT":
			return "CD";
		case "CM":
		case "CMY":
		case "MOMENTY":
		case "MOMENTCOEFFICIENT":
			return "CM";
		case "RMSP":
		case "RMSPRESSURE":
			return "p";
		case "RMSRHO":
		case "RMSDENSITY":
			return "rho";
		case "RMSU":
		case "RMSRHOU":
		case "RMSVELOCITYX":
		case "RMSMOMENTUMX":
			return "U";
		case "RMSV":
		case "RMSRHOV":
		case "RMSVELOCITYY":
		case "RMSMOMENTUMY":
			return "V";
		case "RMSW":
		case "RMSRHOW":
		case "RMSVELOCITYZ":
		case "RMSMOMENTUMZ":
			return "W";
		case "RMSE":
		case "RMSRHOE":
		case "RMSENERGY":
			return "e";
		case "RMSNU":
		case "RMSNUTILDA":
		case "RMSNUTILDE":
			return "nuTilda";
		case "RMSK":
		case "RMSTKE":
		case "RMSTURBKINENERGY":
			return "k";
		case "RMSOMEGA":
		case "RMSDISSIPATION":
		case "RMSSPECIFICDISSIPATION":
			return "omega";
		case "RMSGAMMA":
		case "RMSGAMMAINT":
		case "RMSINTERMITTENCY":
			return "gammaInt";
		case "RMSRETHETAT":
		case "RMSRETHETA":
			return "ReThetat";
		default:
			return null;
	}
}

/**
 * Parse SU2 CSV history for any owned regime (incompressible SA, compressible
 * RANS SA, Langtry-Menter transition SST-LM, or unsteady URANS) without
 * allocating per-row objects or strings.
 */
export function parseSu2RegimeHistory(
	bytes: Uint8Array,
	residualIds: readonly Su2AnyResidualId[] = SU2_HISTORY_RESIDUAL_IDS,
	options: Su2HistoryParseOptions = {},
): ParsedSu2RegimeHistory {
	const maximumBytes = options.maximumBytes ?? DEFAULT_MAXIMUM_BYTES;
	const maximumRows = options.maximumRows ?? DEFAULT_MAXIMUM_ROWS;
	requirePositiveSafeInteger(maximumBytes, "maximumBytes");
	requirePositiveSafeInteger(maximumRows, "maximumRows");
	if (bytes.byteLength > maximumBytes) {
		malformed(`byte limit exceeded: ${bytes.byteLength} > ${maximumBytes}`);
	}

	const requiredIds = ["iteration", "CL", "CD", "CM", ...residualIds];
	const slotCount = requiredIds.length;
	const completeMask = (1 << slotCount) - 1;
	const slotByName = new Map<string, number>();
	for (let i = 0; i < slotCount; i++) slotByName.set(requiredIds[i], i);

	// Map header line once.
	let cellStart = 0;
	if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		cellStart = 3;
	}
	if (cellStart >= bytes.byteLength) malformed("missing header");
	const positions = new Int32Array(slotCount);
	positions.fill(-1);
	let columnCount = 0;
	let lineNumber = 1;
	let quoted = false;
	let lineHasContent = false;
	let nextOffset = bytes.byteLength;
	let headerMapped = false;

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
		const rawCell = headerDecoder.decode(bytes.subarray(cellStart, offset));
		const mappedName = normalizedHeaderToRegimeId(normalizeHeaderCell(bytes, cellStart, offset), rawCell);
		const slot = mappedName !== null ? (slotByName.get(mappedName) ?? -1) : -1;
		if (slot >= 0) {
			if (positions[slot] >= 0) malformed(`ambiguous required column ${requiredIds[slot]}`);
			positions[slot] = columnCount;
		}
		columnCount++;
		cellStart = offset + 1;
		if (!atLineEnd) continue;
		for (let requiredSlot = 0; requiredSlot < slotCount; requiredSlot++) {
			if (positions[requiredSlot] < 0) malformed(`missing required column ${requiredIds[requiredSlot]}`);
		}
		nextOffset = offset < bytes.byteLength ? offset + 1 : bytes.byteLength;
		lineNumber++;
		headerMapped = true;
		break;
	}
	if (!headerMapped) malformed("missing header");

	const slots = new Int8Array(columnCount);
	slots.fill(-1);
	for (let requiredSlot = 0; requiredSlot < slotCount; requiredSlot++) {
		slots[positions[requiredSlot]] = requiredSlot;
	}

	let capacity = Math.min(maximumRows, Math.max(1, Math.ceil(bytes.byteLength / ESTIMATED_BYTES_PER_ROW)));
	const columns: Float64Array[] = [];
	for (let slot = 0; slot < slotCount; slot++) columns.push(new Float64Array(capacity));
	const rowValues = new Float64Array(slotCount);
	let count = 0;
	let cursor = nextOffset;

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

		let cellStartRow = cursor;
		let column = 0;
		let foundMask = 0;
		let rowQuoted = false;
		let terminated = false;
		let offset = cursor;
		for (; offset < bytes.byteLength; offset++) {
			const byte = bytes[offset];
			if (byte === QUOTE) {
				if (rowQuoted && offset + 1 < bytes.byteLength && bytes[offset + 1] === QUOTE) {
					offset++;
					continue;
				}
				rowQuoted = !rowQuoted;
				continue;
			}
			if (byte !== COMMA && byte !== LINE_FEED) continue;
			if (rowQuoted) {
				if (byte === LINE_FEED) malformed(`unterminated quoted cell on line ${lineNumber}`);
				continue;
			}
			const slot = column < slots.length ? slots[column] : -1;
			if (slot >= 0) {
				rowValues[slot] = parseFiniteNumber(bytes, cellStartRow, offset, requiredIds[slot], lineNumber);
				foundMask |= 1 << slot;
			}
			column++;
			cellStartRow = offset + 1;
			if (byte === LINE_FEED) {
				terminated = true;
				break;
			}
		}
		if (!terminated) {
			if (rowQuoted) foundMask = -1;
			else {
				const slot = column < slots.length ? slots[column] : -1;
				if (slot >= 0) {
					rowValues[slot] = parseFiniteNumber(bytes, cellStartRow, bytes.byteLength, requiredIds[slot], lineNumber);
					foundMask |= 1 << slot;
				}
			}
		}
		cursor = terminated ? offset + 1 : bytes.byteLength;
		if (foundMask === -1 || foundMask !== completeMask) {
			if (!terminated) break;
			malformed(`incomplete data row on line ${lineNumber}`);
		}
		if (count >= maximumRows) malformed(`row limit exceeded: more than ${maximumRows} rows`);
		if (count === capacity) {
			const nextCapacity = Math.min(maximumRows, Math.max(capacity + 1, capacity * 2));
			for (let slot = 0; slot < slotCount; slot++) {
				const grown = new Float64Array(nextCapacity);
				grown.set(columns[slot]);
				columns[slot] = grown;
			}
			capacity = nextCapacity;
		}
		for (let slot = 0; slot < slotCount; slot++) columns[slot][count] = rowValues[slot];
		count++;
		lineNumber++;
	}

	if (count === 0) malformed("no complete data rows");
	const iteration = columns[0].subarray(0, count);
	const CL = columns[1].subarray(0, count);
	const CD = columns[2].subarray(0, count);
	const CM = columns[3].subarray(0, count);
	const residuals: Record<string, Float64Array> = {};
	for (let i = 0; i < residualIds.length; i++) {
		residuals[residualIds[i]] = columns[4 + i].subarray(0, count);
	}
	const finalIndex = count - 1;
	return Object.freeze({
		count,
		iteration,
		CL,
		CD,
		CM,
		residualIds: Object.freeze([...residualIds]),
		residuals: Object.freeze(residuals),
		final: Object.freeze({
			iteration: iteration[finalIndex],
			CL: CL[finalIndex],
			CD: CD[finalIndex],
			CM: CM[finalIndex],
		}),
	});
}
