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
	const value = Number(match[2]);
	if (!Number.isFinite(value) || value < 0) return;
	const rawField = match[1];
	if (/^U(?:x|y|z)?$/i.test(rawField)) {
		const previous = tracker.residuals.U;
		tracker.residuals.U = previous === undefined ? value : Math.max(previous, value);
	} else if (rawField === "p") {
		tracker.residuals.p = value;
	}
}

/** Parse forceCoeffs.dat once; all final coefficients come from the same accepted row. */
export function parseForceCoeffText(text: string): ParsedOpenFoamForces {
	const history: OpenFoamForceSample[] = [];
	let lastIter = 0;
	let lastCm = 0;
	let lastCd = 0;
	let lastCl = 0;
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const cells = trimmed.split(/\s+/);
		if (cells.length < 4) continue;
		const iteration = Number(cells[0]);
		if (!Number.isFinite(iteration)) {
			if (/^[+-]?(?:nan|infinity)$/i.test(cells[0])) {
				throw new Error("malformed output: non-finite force coefficient");
			}
			continue;
		}
		for (let i = 1; i < cells.length; i++) {
			if (!Number.isFinite(Number(cells[i]))) {
				throw new Error("malformed output: non-finite force coefficient");
			}
		}
		const Cm = Number(cells[1]);
		const Cd = Number(cells[2]);
		const Cl = Number(cells[3]);
		history.push({ iter: iteration, Cl, Cd, Cm });
		lastIter = iteration;
		lastCm = Cm;
		lastCd = Cd;
		lastCl = Cl;
	}
	if (history.length === 0) throw new Error("force-coefficient file was empty");
	return { Cl: lastCl, Cd: lastCd, Cm: lastCm, iterations: lastIter, history };
}
