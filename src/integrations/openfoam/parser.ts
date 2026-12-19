export interface OpenFoamForceSample {
	iter: number;
	Cl: number;
	Cd: number;
	Cm: number;
}

export interface ParsedOpenFoamForces {
	Cl: number;
	Cd: number;
	Cm: number;
	iterations: number;
	history: OpenFoamForceSample[];
}

export interface OpenFoamResidualTracker {
	residuals: Record<string, number>;
}

export function createOpenFoamResidualTracker(): OpenFoamResidualTracker {
	return { residuals: {} };
}

const TIME_LINE = /^\s*Time\s*=\s*\S+/;
const RESIDUAL_LINE = /Solving for\s+([^,\s]+),\s*Initial residual\s*=\s*([^,\s]+)/;

/** Retain only residuals from the latest iteration and collapse U components by worst value. */
export function updateOpenFoamResiduals(tracker: OpenFoamResidualTracker, line: string): void {
	if (TIME_LINE.test(line)) {
		tracker.residuals = {};
		return;
	}
	const match = line.match(RESIDUAL_LINE);
	if (!match) return;
	const parsed = Number(match[2]);
	// Poison a solved field on malformed evidence. A later finite corrector must
	// never erase a NaN/negative residual and manufacture convergence.
	const value = Number.isFinite(parsed) && parsed >= 0 ? parsed : Number.NaN;
	const rawField = match[1];
	if (/^U(?:x|y|z)?$/i.test(rawField)) {
		const previous = tracker.residuals.U;
		tracker.residuals.U = previous === undefined ? value : Math.max(previous, value);
	} else if (["p", "nuTilda", "k", "omega", "h", "e", "rho", "gammaInt", "ReThetat"].includes(rawField)) {
		const previous = tracker.residuals[rawField];
		tracker.residuals[rawField] = previous === undefined ? value : Math.max(previous, value);
	}
}

export interface OpenFoamResidualSample {
	readonly iteration: number;
	readonly residuals: Readonly<Record<string, number>>;
}

/** Keep a dense bounded tail of actual outer iterations, including the final
 * iteration. A postprocessing time marker without solves adds no empty sample.
 */
export function createOpenFoamResidualHistoryTracker(maximumSamples = 100_000) {
	if (!Number.isSafeInteger(maximumSamples) || maximumSamples < 1) throw new Error("Residual history limit must be a positive safe integer");
	const tracker = createOpenFoamResidualTracker();
	const samples: OpenFoamResidualSample[] = [];
	let first = 0, iteration: number | undefined;
	const commit = (): void => {
		if (iteration === undefined || Object.keys(tracker.residuals).length === 0) return;
		const sample = Object.freeze({ iteration, residuals: Object.freeze({ ...tracker.residuals }) });
		if (samples.length < maximumSamples) samples.push(sample);
		else { samples[first] = sample; first = (first + 1) % maximumSamples; }
		iteration = undefined;
	};
	return {
		tracker,
		push(line: string): void {
			if (TIME_LINE.test(line)) {
				commit();
				const time = line.match(/^\s*Time\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*s)?\s*$/);
				const value = time ? Number(time[1]) : Number.NaN;
				iteration = Number.isSafeInteger(value) && value >= 0 ? value : undefined;
			}
			updateOpenFoamResiduals(tracker, line);
		},
		finish(): readonly OpenFoamResidualSample[] {
			commit();
			return Object.freeze([...samples.slice(first), ...samples.slice(0, first)]);
		},
	};
}

/** Parse forceCoeffs.dat once; all final coefficients come from the same accepted row. */
export function parseForceCoeffText(text: string): ParsedOpenFoamForces {
	const history: OpenFoamForceSample[] = [];
	let iterationColumn = 0;
	let momentColumn = 1;
	let dragColumn = 2;
	let liftColumn = 3;
	let requiredColumns = 4;
	let lastIter = 0;
	let lastCm = 0;
	let lastCd = 0;
	let lastCl = 0;
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const cells = (trimmed.startsWith("#") ? trimmed.slice(1).trim() : trimmed).split(/\s+/);
		if (cells[0] === "Time") {
			iterationColumn = 0;
			dragColumn = cells.indexOf("Cd");
			liftColumn = cells.indexOf("Cl");
			momentColumn = cells.indexOf("Cm");
			if (momentColumn < 0) momentColumn = cells.indexOf("CmPitch");
			if (dragColumn < 0 || liftColumn < 0 || momentColumn < 0) {
				throw new Error("malformed output: force-coefficient header omits Cd, Cl, or Cm");
			}
			requiredColumns = Math.max(iterationColumn, momentColumn, dragColumn, liftColumn) + 1;
			continue;
		}
		if (trimmed.startsWith("#") || cells.length < requiredColumns) continue;
		const iteration = Number(cells[iterationColumn]);
		if (!Number.isFinite(iteration)) {
			if (/^[+-]?(?:nan|infinity)$/i.test(cells[iterationColumn])) {
				throw new Error("malformed output: non-finite force coefficient");
			}
			continue;
		}
		for (let i = 1; i < cells.length; i++) {
			if (!Number.isFinite(Number(cells[i]))) {
				throw new Error("malformed output: non-finite force coefficient");
			}
		}
		const Cm = Number(cells[momentColumn]);
		const Cd = Number(cells[dragColumn]);
		const Cl = Number(cells[liftColumn]);
		history.push({ iter: iteration, Cl, Cd, Cm });
		lastIter = iteration;
		lastCm = Cm;
		lastCd = Cd;
		lastCl = Cl;
	}
	if (history.length === 0) throw new Error("force-coefficient file was empty");
	return { Cl: lastCl, Cd: lastCd, Cm: lastCm, iterations: lastIter, history };
}
