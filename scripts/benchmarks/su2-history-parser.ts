import {
	parseSu2History,
	type ParsedSu2History,
} from "../../src/integrations/cfd/su2/history-parser";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const header = encoder.encode("Inner_Iter,rms[P],rms[U],rms[V],rms[W],rms[nu],CL,CD,CMy\n");
const rowTemplate = encoder.encode(
	"0000000,-5.000000e+00,-5.100000e+00,-5.200000e+00,-5.300000e+00,-5.400000e+00,2.000000e-01,1.000000e-02,-2.000000e-02\n",
);
const typedColumnCount = 9;
const maximumRows = 2_000_000;

interface ParseSummary {
	readonly count: number;
	readonly final: Readonly<{ iteration: number; CL: number; CD: number; CM: number }>;
	readonly capacityRows: number;
	readonly typedBytes: number;
}

interface TimedSample extends ParseSummary {
	readonly milliseconds: number;
}

function readIntegerFlag(name: string, fallback: number): number {
	const exactIndex = process.argv.indexOf(name);
	const inline = process.argv.find((argument) => argument.startsWith(`${name}=`));
	const raw = exactIndex >= 0 ? process.argv[exactIndex + 1] : inline?.slice(name.length + 1);
	if (raw === undefined) return fallback;
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
	return value;
}

function generateHistory(rows: number): Uint8Array {
	if (rows > maximumRows) throw new Error(`--rows must be <= ${maximumRows}`);
	const bytes = new Uint8Array(header.byteLength + rowTemplate.byteLength * rows);
	bytes.set(header);
	let offset = header.byteLength;
	for (let row = 0; row < rows; row++) {
		bytes.set(rowTemplate, offset);
		let iteration = row;
		for (let digit = 6; digit >= 0; digit--) {
			bytes[offset + digit] = 48 + (iteration % 10);
			iteration = Math.floor(iteration / 10);
		}
		offset += rowTemplate.byteLength;
	}
	return bytes;
}

function summarizeCandidate(history: ParsedSu2History): ParseSummary {
	const columns = [
		history.iteration,
		history.CL,
		history.CD,
		history.CM,
		...Object.values(history.residuals),
	];
	let capacityRows = 0;
	let typedBytes = 0;
	for (const column of columns) {
		capacityRows = Math.max(capacityRows, column.buffer.byteLength / Float64Array.BYTES_PER_ELEMENT);
		typedBytes += column.buffer.byteLength;
	}
	return { count: history.count, final: history.final, capacityRows, typedBytes };
}

function parseSplitBaseline(bytes: Uint8Array): ParseSummary {
	const lines = decoder.decode(bytes).split("\n");
	const names = lines[0].split(",");
	const required = ["Inner_Iter", "CL", "CD", "CMy", "rms[P]", "rms[U]", "rms[V]", "rms[W]", "rms[nu]"];
	const indices = required.map((name) => names.indexOf(name));
	if (indices.some((index) => index < 0)) throw new Error("baseline header mismatch");
	const capacityRows = lines.length - 2;
	const columns = new Array<Float64Array>(typedColumnCount);
	for (let column = 0; column < typedColumnCount; column++) columns[column] = new Float64Array(capacityRows);

	let count = 0;
	for (let lineIndex = 1; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex];
		if (line.length === 0) continue;
		const cells = line.split(",");
		for (let column = 0; column < typedColumnCount; column++) {
			const value = Number(cells[indices[column]]);
			if (!Number.isFinite(value)) throw new Error(`baseline malformed row ${lineIndex}`);
			columns[column][count] = value;
		}
		count++;
	}
	const finalIndex = count - 1;
	return {
		count,
		final: {
			iteration: columns[0][finalIndex],
			CL: columns[1][finalIndex],
			CD: columns[2][finalIndex],
			CM: columns[3][finalIndex],
		},
		capacityRows,
		typedBytes: capacityRows * typedColumnCount * Float64Array.BYTES_PER_ELEMENT,
	};
}

function verify(summary: ParseSummary, rows: number): void {
	if (
		summary.count !== rows ||
		summary.final.iteration !== rows - 1 ||
		summary.final.CL !== 0.2 ||
		summary.final.CD !== 0.01 ||
		summary.final.CM !== -0.02
	) {
		throw new Error(`incorrect final row: ${JSON.stringify(summary.final)}, count=${summary.count}`);
	}
}

function timed(parse: () => ParseSummary, rows: number): TimedSample {
	Bun.gc(true);
	const started = performance.now();
	const summary = parse();
	const milliseconds = performance.now() - started;
	verify(summary, rows);
	return { ...summary, milliseconds };
}

function throughput(milliseconds: number, amount: number): number {
	return amount / (milliseconds / 1000);
}

function median(values: readonly number[]): number {
	const sorted = [...values].sort((left, right) => left - right);
	const middle = sorted.length >> 1;
	return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function report(label: string, samples: readonly TimedSample[], rows: number, mebibytes: number): void {
	const rowRates = samples.map((sample) => throughput(sample.milliseconds, rows));
	const byteRates = samples.map((sample) => throughput(sample.milliseconds, mebibytes));
	console.log(
		`${label.padEnd(22)} min ${Math.min(...rowRates).toFixed(0)} rows/s, ${Math.min(...byteRates).toFixed(1)} MiB/s; ` +
			`median ${median(rowRates).toFixed(0)} rows/s, ${median(byteRates).toFixed(1)} MiB/s`,
	);
}

const rows = readIntegerFlag("--rows", 1_000_000);
const sampleCount = readIntegerFlag("--samples", 6);
if (sampleCount < 6) throw new Error("--samples must be at least 6");
const bytes = generateHistory(rows);
const mebibytes = bytes.byteLength / (1024 * 1024);
const baseline = () => parseSplitBaseline(bytes);
const candidate = () => summarizeCandidate(parseSu2History(bytes, { maximumBytes: bytes.byteLength }));

// Warm both JIT paths before alternating their timed order.
verify(baseline(), rows);
verify(candidate(), rows);
const baselineSamples: TimedSample[] = [];
const candidateSamples: TimedSample[] = [];
for (let sample = 0; sample < sampleCount; sample++) {
	if ((sample & 1) === 0) {
		baselineSamples.push(timed(baseline, rows));
		candidateSamples.push(timed(candidate, rows));
	} else {
		candidateSamples.push(timed(candidate, rows));
		baselineSamples.push(timed(baseline, rows));
	}
}

const candidateCapacity = Math.max(...candidateSamples.map((sample) => sample.capacityRows));
const candidateTypedBytes = Math.max(...candidateSamples.map((sample) => sample.typedBytes));
if (candidateCapacity > rows * 2) throw new Error(`typed-buffer capacity regression: ${candidateCapacity} for ${rows} rows`);

console.log(`SU2 history parser: ${rows.toLocaleString()} rows, ${mebibytes.toFixed(1)} MiB, ${sampleCount} samples/parser`);
report("split baseline", baselineSamples, rows, mebibytes);
report("byte scanner", candidateSamples, rows, mebibytes);
console.log(
	`peak typed-buffer capacity: ${candidateCapacity.toLocaleString()} rows/column, ` +
		`${(candidateTypedBytes / (1024 * 1024)).toFixed(1)} MiB total`,
);
