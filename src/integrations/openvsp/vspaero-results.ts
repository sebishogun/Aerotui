import type { VSPAeroConfig, VSPAeroPolar, VSPAeroResult } from "./types";
import { parseVspaeroEffectiveConfig } from "./vspaero-config";

/** Python only transports named evidence. Non-finite values remain unavailable;
 * the TypeScript validator decides which fields are required. */
export const VSPAERO_RESULT_CAPTURE = `
import math
def _capture(rid):
    columns = {}
    for name in ["Alpha", "AoA", "Beta", "Mach", "CLtot", "CL", "CDi", "CDtot", "CD", "CStot", "CS", "CY",
                 "CMxtot", "CMx", "CMytot", "CMy", "CMztot", "CMz", "CFxtot", "CFx", "CFytot", "CFy", "CFztot", "CFz",
                 "E", "log10( L2Residual )", "log10( MaxResidual )"]:
        if vsp.GetNumData(rid, name) > 0:
            columns[name] = [v if math.isfinite(v) else None for v in vsp.GetDoubleResults(rid, name, 0)]
    if vsp.GetNumData(rid, "WakeIter") > 0:
        columns["WakeIter"] = list(vsp.GetIntResults(rid, "WakeIter", 0))
    return columns
polar_id = vsp.FindLatestResultsID("VSPAERO_Polar")
raw_polar = _capture(polar_id) if polar_id else None
raw_histories = [_capture(vsp.FindResultsID("VSPAERO_History", i)) for i in range(vsp.GetNumResults("VSPAERO_History"))]
result["data"] = {"polar": raw_polar, "histories": raw_histories, "analysisTime": time.time() - start_time, "effectiveConfig": effective_config}
`;

type Columns = Record<string, unknown>;
const fields = {
	alpha: ["Alpha", "AoA"], beta: ["Beta"], mach: ["Mach"], CL: ["CLtot", "CL"],
	CDi: ["CDi"], CDtot: ["CDtot", "CD"], CY: ["CStot", "CS", "CY"],
	CMx: ["CMxtot", "CMx"], CMy: ["CMytot", "CMy"], CMz: ["CMztot", "CMz"],
} as const;

function object(value: unknown, label: string): Columns {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`VSPAERO ${label} is missing or malformed`);
	return value as Columns;
}
function finite(value: unknown, label: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`VSPAERO ${label} is missing or non-finite`);
	return value;
}
function column(columns: Columns, aliases: readonly string[], count: number, optional = false): unknown[] | undefined {
	const name = aliases.find(key => Object.hasOwn(columns, key));
	if (!name && optional) return undefined;
	const values = name ? columns[name] : undefined;
	if (!Array.isArray(values) || values.length !== count) throw new Error(`VSPAERO ${name ?? aliases[0]} must contain exactly ${count} values`);
	return values;
}
function rowCount(columns: Columns): number {
	const alpha = columns.Alpha ?? columns.AoA;
	if (!Array.isArray(alpha) || alpha.length === 0) throw new Error("VSPAERO contains no alpha samples");
	return alpha.length;
}
function rows(columns: Columns, count: number): VSPAeroResult[] {
	const required = Object.fromEntries(Object.entries(fields).map(([key, aliases]) => [key, column(columns, aliases, count)!]));
	const optional = { CFx: column(columns, ["CFxtot", "CFx"], count, true), CFy: column(columns, ["CFytot", "CFy"], count, true),
		CFz: column(columns, ["CFztot", "CFz"], count, true), E: column(columns, ["E"], count, true) };
	return Array.from({ length: count }, (_, i) => {
		const values = Object.fromEntries(Object.entries(required).map(([key, values]) => [key, finite(values[i], `${key}[${i}]`)])) as Record<keyof typeof fields, number>;
		const unavailable = Object.fromEntries(Object.entries(optional).map(([key, values]) => [key, values?.[i] == null ? null : finite(values[i], `${key}[${i}]`)])) as Record<keyof typeof optional, number | null>;
		return { ...values, ...unavailable, converged: null, convergence: { status: "unverified", reason: "Solver completion does not establish convergence; a reviewed convergence criterion is required." } };
	});
}
function same(actual: number, expected: number): boolean { return Math.abs(actual - expected) <= 1e-6; }
function conditions(row: VSPAeroResult, alpha: number, config: VSPAeroConfig): void {
	if (!same(row.alpha, alpha) || !same(row.mach, config.mach) || !same(row.beta, config.beta ?? 0)) {
		throw new Error("VSPAERO returned different alpha/Mach/beta conditions than requested");
	}
}

/** Validate full sweep evidence before publishing a result. No zero-filling,
 * shortest-array truncation, last-point substitution or convergence inference. */
export function parseVspaeroResults(value: unknown, config: VSPAeroConfig): VSPAeroPolar {
	const raw = object(value, "result");
	const alphas = Array.isArray(config.alpha) ? config.alpha : [config.alpha];
	if (!alphas.length || alphas.some(alpha => !Number.isFinite(alpha)) || new Set(alphas).size !== alphas.length) throw new Error("VSPAERO requires distinct finite alpha points");
	const analysisTime = finite(raw.analysisTime, "analysis time");
	if (analysisTime < 0) throw new Error("VSPAERO analysis time is negative");
	if (!Array.isArray(raw.histories)) throw new Error("VSPAERO history collection is malformed");
	const histories = raw.histories.map((value, i) => {
		const columns = object(value, `history ${i}`);
		const count = rowCount(columns);
		const samples = rows(columns, count);
		for (const sample of samples) conditions(sample, samples[0].alpha, config);
		const iterations = column(columns, ["WakeIter"], count, true)?.map((value, j) => {
			const iteration = finite(value, `WakeIter[${j}]`);
			if (!Number.isSafeInteger(iteration) || iteration !== j + 1) throw new Error("VSPAERO wake iteration history is incomplete");
			return iteration;
		});
		const residual = (name: string): number | undefined => column(columns, [name], count, true)?.map((value, j) => finite(value, `${name}[${j}]`)).at(-1);
		const last = samples.at(-1)!;
		last.convergence = { ...last.convergence!, wakeIterations: iterations?.at(-1), log10L2Residual: residual("log10( L2Residual )"), log10MaxResidual: residual("log10( MaxResidual )") };
		return last;
	});
	if (histories.length && histories.length !== alphas.length) throw new Error("VSPAERO returned an incomplete history sweep");
	const results = raw.polar == null ? histories : rows(object(raw.polar, "polar"), alphas.length);
	if (results.length !== alphas.length) throw new Error("VSPAERO returned an incomplete sweep");
	const consumed = new Set<VSPAeroResult>();
	for (let i = 0; i < results.length; i++) {
		conditions(results[i], alphas[i], config);
		if (histories.length) {
			const matches = histories.filter(history => same(history.alpha, alphas[i]));
			if (matches.length !== 1 || consumed.has(matches[0])) throw new Error("VSPAERO contains duplicate or mismatched histories");
			const history = matches[0];
			consumed.add(history);
			for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
				if (!same(results[i][key]!, history[key]!)) throw new Error(`VSPAERO polar and final history disagree on ${key}`);
			}
			results[i].convergence = history.convergence;
		}
	}
	return { config, results, analysisTime, effectiveConfig: parseVspaeroEffectiveConfig(raw.effectiveConfig, config) };
}
