import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, realpath, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { getDataDir } from "../../core/paths";
import { CFD_BACKEND_IDS, CFD_PRESET_IDS, CFD_PROCESS_STATUSES, CFD_SUPPORT_STATES, toCfdJsonSummary, type CfdResult } from "./types";

export const CFD_RESULT_FILE_BYTES = 512 * 1024;
export const CFD_RESULT_SUMMARY_BYTES = 16 * 1024;
export const CFD_RETAINED_HISTORY_SAMPLES = 1000;
const idSchema = z.string().regex(/^[a-f0-9]{32}$/);
const text = z.string().max(4096);
const finite = z.number().finite();
const count = finite.int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const reasons = z.array(text).max(64);
const vector = z.tuple([finite, finite, finite]);
const coefficients = z.object({ CL: finite, CD: finite, CM: finite }).strict();
const residualName = z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_:[\]().-]*$/);
const residuals = z.record(residualName, finite).refine(value => Object.keys(value).length <= 32);
const convergencePolicy = z.object({ minimumSamples: count, windowSamples: count, residualLimits: residuals, maximumWindowSpan: coefficients }).strict();
const wallPolicy = z.object({ maximumYPlus: finite.positive() }).strict();

// A read boundary, not a type assertion over client-editable JSON. Unknown fields
// are rejected so a stored record cannot smuggle file contents into a response.
const summarySchema = z.object({
	requestId: text, backend: z.enum(CFD_BACKEND_IDS), status: z.enum(CFD_PROCESS_STATUSES), support: z.enum(CFD_SUPPORT_STATES),
	CL: finite, CD: finite, CM: finite,
	topTransition: finite.min(0).max(1).nullable(), bottomTransition: finite.min(0).max(1).nullable(),
	convergence: z.object({ state: z.enum(["converged", "unconverged", "periodic", "indeterminate"]), residuals,
		residualWindow: z.object({ samples: count, requiredSamples: count.positive(), firstIteration: count.optional(), lastIteration: count.optional(), maxima: residuals, limits: residuals }).strict().optional(),
		forceWindowSamples: count, windowSpan: coefficients, reasons }).strict(),
	wallResolution: z.object({ state: z.enum(["passed", "failed", "not-applicable"]), maximumYPlus: finite.optional(), measuredMaximumYPlus: finite.optional(), reasons }).strict(),
	yPlus: z.object({ minimum: finite.nonnegative(), maximum: finite.nonnegative(), average: finite.nonnegative() }).strict().optional(),
	mesh: z.object({ cellCount: count, dimensionality: z.enum(["2d", "3d"]), generator: text, digest: text,
		physicalChord: finite.optional(), span: finite.optional(), firstCellHeight: finite.optional(),
		minimumQuality: finite.optional(), maximumSkewness: finite.optional(), maximumNonOrthogonality: finite.optional() }).strict().optional(),
	artifacts: z.array(z.object({ kind: z.enum(["surface", "volume", "restart", "log", "case"]), path: text, format: text,
		bytes: count.optional(), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict()).max(32),
	provenance: z.object({
		aerotuiVersion: text, aerotuiCommit: text, backend: z.enum(CFD_BACKEND_IDS), backendFamily: z.enum(["foundation", "opencfd", "su2", "unknown"]),
		backendVersion: text, executable: text, preset: z.enum(CFD_PRESET_IDS), schemaVersion: count, physicalContract: text,
		model: z.object({ physicalModel: text, numericalModel: text, turbulenceModel: text, transitionModel: text.optional(), wallTreatment: text.optional(),
			wallResolution: wallPolicy.optional(), solverFamily: text, spatialOrder: count, convergence: convergencePolicy,
			referenceConvention: z.object({ coordinates: text, dragDirection: vector, liftDirection: vector, pitchAxis: vector, coefficientSigns: coefficients }).strict() }).strict().optional(),
		configDigest: text, geometryDigest: text, meshDigest: text, meshGenerator: text,
		conditions: z.object({ alpha: finite, reynolds: finite.positive(), mach: finite.nonnegative(), actualMach: finite.nonnegative().optional() }).strict(),
		reference: z.object({ chord: finite.positive(), area: finite.positive(), momentCenter: vector }).strict(),
		platform: text, startedAt: text, finishedAt: text, command: z.array(text).max(128), exitCode: finite.int().nullable(), exitSignal: text.nullable(), supportManifestRevision: text,
	}).strict(),
	historySamples: z.object({ coefficient: count, residual: count }).strict(),
}).strict();

const historySchema = z.object({
	columns: z.array(residualName).min(1).max(33), totalSamples: count, offset: count,
	rows: z.array(z.array(finite).min(1).max(33)).max(CFD_RETAINED_HISTORY_SAMPLES),
}).strict().superRefine((value, context) => {
	if (value.columns[0] !== "sample" || new Set(value.columns).size !== value.columns.length
		|| value.offset + value.rows.length !== value.totalSamples
		|| value.rows.some(row => row.length !== value.columns.length)) {
		context.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid CFD history columns, counts or rows" });
	}
});

const recordSchema = z.object({
	schemaVersion: z.literal(1), id: idSchema, createdAt: text, summary: summarySchema,
	history: z.object({ coefficient: historySchema, residual: historySchema }).strict(),
}).strict().superRefine((record, context) => {
	if (record.summary.backend !== record.summary.provenance.backend
		|| record.history.coefficient.columns.join(",") !== "sample,CL,CD,CM"
		|| record.summary.historySamples.coefficient !== record.history.coefficient.totalSamples
		|| record.summary.historySamples.residual !== record.history.residual.totalSamples) {
		context.addIssue({ code: z.ZodIssueCode.custom, message: "Inconsistent CFD result metadata" });
	}
});

export type StoredCfdResult = z.infer<typeof recordSchema>;
export interface CfdResultStore {
	save(result: CfdResult, signal?: AbortSignal): Promise<StoredCfdResult>;
	read(id: string, signal?: AbortSignal): Promise<StoredCfdResult>;
}

function requireId(id: string): void {
	if (!idSchema.safeParse(id).success) throw new Error("Invalid CFD result ID");
}
function sameFile(a: Stats, b: Stats): boolean { return a.dev === b.dev && a.ino === b.ino; }
async function directory(path: string): Promise<{ stat: Stats; canonical: string }> {
	const stat = await lstat(path);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("CFD result directory must not be a symlink");
	if (process.platform !== "win32" && ((stat.mode & 0o022) !== 0 || (process.getuid && stat.uid !== process.getuid()))) {
		throw new Error("CFD result directory must be owned by the current user and not writable by others");
	}
	return { stat, canonical: await realpath(path) };
}
async function unchanged(path: string, before: Awaited<ReturnType<typeof directory>>): Promise<void> {
	const after = await directory(path);
	if (!sameFile(before.stat, after.stat) || before.canonical !== after.canonical) throw new Error("CFD result directory changed during access");
}

function projectHistory(columns: string[], arrays: readonly Float64Array[], maximumSamples: number): z.infer<typeof historySchema> {
	const totalSamples = arrays[0].length, offset = Math.max(0, totalSamples - maximumSamples);
	return { columns, totalSamples, offset, rows: Array.from({ length: totalSamples - offset }, (_, i) => arrays.map(column => column[offset + i])) };
}

function recordFor(result: CfdResult): StoredCfdResult {
	const summary = summarySchema.parse(toCfdJsonSummary(result));
	if (Buffer.byteLength(JSON.stringify(summary)) > CFD_RESULT_SUMMARY_BYTES) throw new Error("CFD result metadata exceeds the summary byte limit");
	const fieldNames = Object.keys(result.residualHistory.fields).sort();
	if (fieldNames.length > 32) throw new Error("CFD residual history exceeds the field limit");
	const id = randomUUID().replaceAll("-", ""), createdAt = new Date().toISOString();
	let retained = CFD_RETAINED_HISTORY_SAMPLES;
	for (;;) {
		const record = recordSchema.parse({ schemaVersion: 1, id, createdAt, summary, history: {
			coefficient: projectHistory(["sample", "CL", "CD", "CM"], [result.coefficientHistory.sample, result.coefficientHistory.CL, result.coefficientHistory.CD, result.coefficientHistory.CM], retained),
			residual: projectHistory(["sample", ...fieldNames], [result.residualHistory.sample, ...fieldNames.map(name => result.residualHistory.fields[name])], retained),
		} });
		if (Buffer.byteLength(JSON.stringify(record)) <= CFD_RESULT_FILE_BYTES) return record;
		retained = Math.floor(retained / 2);
		if (retained < 1) throw new Error("CFD result exceeds the stored byte limit");
	}
}

/** The configured parent is trusted configuration, never a resource URI input.
 * Async guards reject static links and detect directory/file replacements. This
 * is not an isolation boundary against a hostile process with the same OS user.
 */
export function createCfdResultStore(root = join(getDataDir(), "cfd", "results")): CfdResultStore {
	root = resolve(root);
	return {
		async save(result, signal) {
			signal?.throwIfAborted();
			const record = recordFor(result);
			const parent = dirname(root);
			await mkdir(parent, { recursive: true, mode: 0o700 });
			const parentBefore = await directory(parent);
			await mkdir(root, { recursive: true, mode: 0o700 });
			const rootBefore = await directory(root);
			await unchanged(parent, parentBefore);
			signal?.throwIfAborted();
			const dir = join(root, record.id);
			await mkdir(dir, { mode: 0o700 });
			const dirBefore = await directory(dir);
			try {
				const file = await open(join(dir, "pending.json"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
				try { await file.writeFile(JSON.stringify(record), { encoding: "utf8", signal }); await file.sync(); }
				finally { await file.close(); }
				signal?.throwIfAborted();
				await unchanged(parent, parentBefore); await unchanged(root, rootBefore); await unchanged(dir, dirBefore);
				await rename(join(dir, "pending.json"), join(dir, "result.json"));
				signal?.throwIfAborted();
				return record;
			} catch (error) {
				// Delete only our unchanged private directory; do not follow a replacement.
				try { await unchanged(root, rootBefore); await unchanged(dir, dirBefore); await rm(dir, { recursive: true }); } catch { /* preserve an uncertain path */ }
				throw error;
			}
		},
		async read(id, signal) {
			requireId(id); signal?.throwIfAborted();
			const parentBefore = await directory(dirname(root)), rootBefore = await directory(root);
			const dir = join(root, id), dirBefore = await directory(dir), path = join(dir, "result.json");
			const before = await lstat(path);
			if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > CFD_RESULT_FILE_BYTES) throw new Error("Invalid or oversized CFD result file");
			const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
			try {
				const opened = await file.stat();
				if (!opened.isFile() || !sameFile(before, opened) || opened.nlink !== 1 || opened.size > CFD_RESULT_FILE_BYTES) throw new Error("CFD result file changed during access");
				const buffer = Buffer.alloc(CFD_RESULT_FILE_BYTES + 1);
				let size = 0;
				while (size < buffer.length) {
					signal?.throwIfAborted();
					const read = await file.read(buffer, size, buffer.length - size, size);
					if (!read.bytesRead) break;
					size += read.bytesRead;
				}
				const after = await file.stat(), current = await lstat(path);
				if (size > CFD_RESULT_FILE_BYTES || size !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs
					|| after.ctimeMs !== opened.ctimeMs || current.isSymbolicLink() || current.nlink !== 1 || !sameFile(opened, current)) throw new Error("CFD result changed or exceeded its byte limit");
				await unchanged(dirname(root), parentBefore); await unchanged(root, rootBefore); await unchanged(dir, dirBefore);
				signal?.throwIfAborted();
				const parsed = recordSchema.safeParse(JSON.parse(buffer.subarray(0, size).toString("utf8")));
				if (!parsed.success) throw new Error(`Invalid stored CFD result: ${parsed.error.issues[0]?.message ?? "malformed metadata or history"}`);
				const record = parsed.data;
				if (record.id !== id) throw new Error("CFD result identity does not match its owned directory");
				if (Buffer.byteLength(JSON.stringify(record.summary)) > CFD_RESULT_SUMMARY_BYTES) throw new Error("CFD result metadata exceeds the summary byte limit");
				return record;
			} finally { await file.close(); }
		},
	};
}
