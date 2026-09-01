/**
 * Pure XFOIL output parsers — extracted from the wrapper so the parsing logic
 * (the part that silently breaks when XFOIL's text format shifts) is unit-
 * tested against golden fixtures captured from the real binary. The subprocess
 * shell in wrapper.ts stays thin and calls these.
 */

import type {
	XfoilFlowConditions,
	XfoilHingeMomentResult,
	XfoilPolarResult,
	XfoilResult,
} from "./wrapper";

/**
 * Parse inviscid output (CL and CM only, no drag)
 */
export function parseInviscidOutput(
	output: string,
	requestedAlpha: number,
): { alpha: number; CL: number; CM: number } {
	// In inviscid mode, output shows:
	// alpha =  5.000    CL =  0.6543    CM = -0.0890
	const alphaMatch = output.match(/alpha\s*=\s*([-\d.]+)/i);
	const clMatch = output.match(/CL\s*=\s*([-\d.]+)/i);
	const cmMatch = output.match(/CM\s*=\s*([-\d.]+)/i);
	if (clMatch) {
		return {
			alpha: alphaMatch ? Number.parseFloat(alphaMatch[1]) : requestedAlpha,
			CL: Number.parseFloat(clMatch[1]),
			CM: cmMatch ? Number.parseFloat(cmMatch[1]) : Number.NaN,
		};
	}

	// Real xfoil (6.99, piped stdin) never prints the inviscid result line —
	// the wrapper accumulates the point with PACC and prints it via PLIS, so
	// fall back to the polar table.
	const table = parsePolarOutput(output, 0, {});
	const pt = table.points[0];
	return {
		alpha: pt?.alpha ?? requestedAlpha,
		CL: pt?.CL ?? Number.NaN,
		CM: pt?.CM ?? Number.NaN,
	};
}

/** Last occurrence of a global regex in output (the converged iteration). */
const lastMatch = (output: string, re: RegExp): RegExpMatchArray | undefined => {
	const all = [...output.matchAll(re)];
	return all.length ? all[all.length - 1] : undefined;
};

/**
 * Parse the current-format transition pair (XFOIL 6.99 prints it per Newton
 * iteration):
 *   Side 1  free  transition at x/c =  0.3155   46
 *   Side 2 forced transition at x/c =  1.0000   73
 * Side 1 = upper/Top, Side 2 = lower/Bot. Returns the LAST pair (the
 * converged iteration); a side that is absent yields NaN. Shared by the
 * batch parser and the persistent session so both read the same format.
 */
export function parseSideTransition(output: string): {
	Top_Xtr: number;
	Bot_Xtr: number;
} {
	const side1 = lastMatch(
		output,
		/Side\s+1\s+(?:free|forced)\s+transition at x\/c\s*=\s*([\d.]+)/gi,
	);
	const side2 = lastMatch(
		output,
		/Side\s+2\s+(?:free|forced)\s+transition at x\/c\s*=\s*([\d.]+)/gi,
	);
	return {
		Top_Xtr: side1 ? Number.parseFloat(side1[1]) : Number.NaN,
		Bot_Xtr: side2 ? Number.parseFloat(side2[1]) : Number.NaN,
	};
}

/**
 * Parse the legacy (pre-6.99) transition line, printed once per Newton
 * iteration:
 *   Xtr =  0.3155 (Top)    Xtr =  1.0000 (Bot)
 * Returns the LAST occurrence of each side (the converged iteration); a side
 * that is absent yields NaN. Shared by the batch parser and the persistent
 * session so both read the same format.
 */
export function parseLegacyTransition(output: string): {
	Top_Xtr: number;
	Bot_Xtr: number;
} {
	const top = lastMatch(output, /Xtr\s*=\s*([\d.]+)\s*\(Top\)/gi);
	const bot = lastMatch(output, /Xtr\s*=\s*([\d.]+)\s*\(Bot\)/gi);
	return {
		Top_Xtr: top ? Number.parseFloat(top[1]) : Number.NaN,
		Bot_Xtr: bot ? Number.parseFloat(bot[1]) : Number.NaN,
	};
}

/** True when XFOIL explicitly reports viscous-solver non-convergence. */
export function hasExplicitViscousFailure(output: string): boolean {
	return output.includes("VISCAL:  Convergence failed");
}

/**
 * Parse single-point analysis output
 */
export function parseAnalysisOutput(
	output: string,
	conditions: XfoilFlowConditions,
): XfoilResult {
	// XFOIL prints a result block for EVERY Newton iteration; only the LAST
	// block holds the converged coefficients. Taking the first match here used
	// to report first-iteration values (caught by the golden-fixture test:
	// CL 0.8446 instead of the converged 0.8094) — always take the last.
	const alphaMatch = lastMatch(output, /alpha\s*=\s*([-\d.]+)/gi);
	const clMatch = lastMatch(output, /CL\s*=\s*([-\d.]+)/gi);
	const cdMatch = lastMatch(output, /CD\s*=\s*([-\d.]+)/gi);
	const cdpMatch = lastMatch(output, /CDp\s*=\s*([-\d.]+)/gi);
	const cmMatch = lastMatch(output, /CM\s*=\s*([-\d.]+)/gi);

	// Transition points: current XFOIL 6.99 format ("Side 1/Side 2 …
	// transition at x/c = …") wins; the legacy pre-6.99 line
	// ("Xtr =  0.3155 (Top)    Xtr =  1.0000 (Bot)") is the fallback. Both
	// extractors are shared with the persistent session, so the two parsers
	// cannot drift. Take the LAST iteration's pair to match the last result
	// block above.
	const { Top_Xtr: sideTop, Bot_Xtr: sideBot } = parseSideTransition(output);
	const { Top_Xtr: legacyTop, Bot_Xtr: legacyBot } =
		parseLegacyTransition(output);

	const cl = clMatch ? Number.parseFloat(clMatch[1]) : Number.NaN;
	const cd = cdMatch ? Number.parseFloat(cdMatch[1]) : Number.NaN;

	// Converged = a COMPLETE finite viscous result and no explicit failure.
	// Merely lacking the failure text is not enough: garbage/error/inviscid
	// output (no CD — drag only exists in viscous mode) used to pass as
	// converged, which silenced the retry/NeuralFoil fallback on broken runs.
	const converged =
		!hasExplicitViscousFailure(output) &&
		Number.isFinite(cl) &&
		Number.isFinite(cd);

	return {
		alpha: alphaMatch
			? Number.parseFloat(alphaMatch[1])
			: (conditions.alpha ?? Number.NaN),
		CL: cl,
		CD: cd,
		CDp: cdpMatch ? Number.parseFloat(cdpMatch[1]) : Number.NaN,
		CM: cmMatch ? Number.parseFloat(cmMatch[1]) : Number.NaN,
		Top_Xtr: Number.isFinite(sideTop) ? sideTop : legacyTop,
		Bot_Xtr: Number.isFinite(sideBot) ? sideBot : legacyBot,
		converged,
	};
}

/**
 * Parse polar output from PLIS command
 */
export function parsePolarOutput(
	output: string,
	Re: number,
	options: Partial<XfoilFlowConditions>,
	alphaRange?: { start: number; end: number; step: number },
	// CL sweeps (CSEQ) have no alphaRange, and a CL target that fails to converge
	// is dropped by XFOIL WITHOUT an "alpha = …" failure line — so failedAlphas
	// stays empty and the tool used to report "5/5 converged" while silently
	// missing a requested CL. Pass the requested point count so totalPoints
	// reflects the request and the "converged/total" gap becomes visible.
	expectedPoints?: number,
): XfoilPolarResult {
	const lines = output.split("\n");
	const points: XfoilResult[] = [];

	// Track convergence failures from XFOIL output
	const failedAlphas: number[] = [];
	const convergenceFailPattern =
		/VISCAL.*Convergence failed.*alpha\s*=\s*([-\d.]+)/gi;
	let match: RegExpExecArray | null;
	while ((match = convergenceFailPattern.exec(output)) !== null) {
		failedAlphas.push(Number.parseFloat(match[1]));
	}

	// Also check for "Point not converged" messages
	const pointNotConvergedPattern =
		/Point not converged.*at.*alpha\s*=\s*([-\d.]+)/gi;
	while ((match = pointNotConvergedPattern.exec(output)) !== null) {
		const alpha = Number.parseFloat(match[1]);
		if (!failedAlphas.includes(alpha)) {
			failedAlphas.push(alpha);
		}
	}

	let inTable = false;
	for (const line of lines) {
		// Detect table header
		if (
			line.includes("alpha") &&
			line.includes("CL") &&
			line.includes("CD")
		) {
			inTable = true;
			continue;
		}
		if (line.includes("----")) continue;
		if (!inTable) continue;
		if (line.trim() === "") {
			inTable = false;
			continue;
		}

		const values = line.trim().split(/\s+/).map(Number.parseFloat);
		if (values.length >= 7 && !Number.isNaN(values[0])) {
			points.push({
				alpha: values[0],
				CL: values[1],
				CD: values[2],
				CDp: values[3],
				CM: values[4],
				Top_Xtr: values[5],
				Bot_Xtr: values[6],
				converged: true,
			});
		}
	}

	// The outward-anchored sweep (0→end, INIT, 0→start) accumulates points in
	// RUN order and revisits the anchor — so PLIS lists e.g. 0…11, 0, −2…−5.
	// Plotted as-is that draws a loop stroke back across every chart (verified
	// against the real binary). Sort by alpha and drop duplicate alphas (first
	// occurrence wins) so every consumer gets a clean monotonic polar.
	points.sort((a, b) => a.alpha - b.alpha);
	for (let i = points.length - 1; i > 0; i--) {
		if (points[i].alpha === points[i - 1].alpha) points.splice(i, 1);
	}

	// Calculate expected points from alpha range if provided. Guard step > 0 —
	// a zero/negative step (reachable from the CLI/MCP with --alpha-step 0)
	// divides to Infinity/NaN and poisons totalPoints.
	// NOTE: we intentionally rely on the alpha-anchored failure regexes above, NOT a bare
	// "Convergence failed"/"Sequence halted" marker scan — the outward-anchored ASEQ prints
	// those lines WHILE RECOVERING on a converging sweep, so a marker scan false-flagged
	// real polars (verified against the live binary + golden fixtures).
	let totalPoints = points.length + failedAlphas.length;
	if (alphaRange && alphaRange.step > 0) {
		const expectedCount =
			Math.floor((alphaRange.end - alphaRange.start) / alphaRange.step) + 1;
		if (Number.isFinite(expectedCount)) {
			totalPoints = Math.max(totalPoints, expectedCount);
		}
	}
	if (expectedPoints && Number.isFinite(expectedPoints)) {
		totalPoints = Math.max(totalPoints, expectedPoints);
	}

	// A CL sweep with fewer points than requested has silently-dropped targets
	// (XFOIL non-convergence with no alpha-failure line) — report NOT converged so
	// the gap isn't masked. Scoped to expectedPoints (CL sweep) to leave the
	// alpha-sweep semantics + its golden fixtures unchanged.
	const meetsRequest = expectedPoints ? points.length >= expectedPoints : true;

	return {
		points,
		airfoil: "analyzed",
		Re,
		Mach: options.Mach ?? 0,
		Ncrit: options.Ncrit ?? 9,
		converged: failedAlphas.length === 0 && points.length > 0 && meetsRequest,
		convergenceStats: {
			totalPoints,
			convergedPoints: points.length,
			convergedCount: points.length,
			failedAlphas,
		},
	};
}

/**
 * Parse the FMOM hinge-moment block from XFOIL stdout. Pure + unit-tested.
 * XFOIL prints negatives without a leading zero ("-.0065"), so the number
 * pattern allows a leading dot.
 */
export function parseHingeMomentOutput(
	output: string,
	alpha: number,
	hingeX: number,
): XfoilHingeMomentResult {
	const num = "([-+]?\\.?\\d[\\d.eE+-]*)";
	const ch = output.match(new RegExp(`Hinge moment/span\\s*=\\s*${num}`));
	const fx = output.match(new RegExp(`x-Force\\s*/span\\s*=\\s*${num}`));
	const fy = output.match(new RegExp(`y-Force\\s*/span\\s*=\\s*${num}`));
	return {
		Ch: ch ? Number.parseFloat(ch[1]) : Number.NaN,
		xForce: fx ? Number.parseFloat(fx[1]) : Number.NaN,
		yForce: fy ? Number.parseFloat(fy[1]) : Number.NaN,
		hingeX,
		alpha,
		converged: ch != null,
	};
}
