/**
 * XFOIL native polar file (`.plr`) reader/writer.
 *
 * XFOIL's PACC accumulates a polar to a canonical text file; reading/writing it
 * lets AeroTUI interoperate with other XFOIL workflows (pyXFOIL, XFLR5, scripts).
 * Both directions are pure + unit-tested.
 *
 * Format (XFOIL 6.99):
 *
 *        XFOIL         Version 6.99
 *
 *   Calculated polar for: NACA 2412
 *
 *   1 1 Reynolds number fixed          Mach number fixed
 *
 *   xtrf =   1.000 (top)        1.000 (bottom)
 *   Mach =   0.000     Re =     1.000 e 6     Ncrit =   9.000  9.000
 *
 *      alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr
 *     ------ -------- --------- --------- -------- -------- --------
 *      0.000   0.2411   0.00563   0.00036  -0.0517   0.6570   0.6818
 */

import type { AeroResult } from "./types";

export interface ParsedPolarFile {
	airfoilName: string;
	Re: number;
	Mach: number;
	Ncrit: number;
	xtrf: { top: number; bottom: number };
	points: AeroResult[];
}

/** Render Re the way XFOIL does: `<mantissa> e <exp>` (e.g. `1.000 e 6`). */
function formatReXfoil(Re: number): string {
	if (Re <= 0) return "0.000 e 0";
	const exp = Math.floor(Math.log10(Re));
	const mantissa = Re / 10 ** exp;
	return `${mantissa.toFixed(3)} e ${exp}`;
}

/**
 * Write a polar as an XFOIL `.plr` file. Matches XFOIL's column layout so XFOIL
 * (and XFLR5 / pyXFOIL) can read it back.
 */
export function formatPolarFile(polar: {
	airfoil: { name: string };
	Re: number;
	Mach: number;
	Ncrit: number;
	points: AeroResult[];
	xtrTop?: number;
	xtrBot?: number;
}): string {
	const xtrTop = polar.xtrTop ?? 1.0;
	const xtrBot = polar.xtrBot ?? 1.0;
	const lines = [
		"",
		"       XFOIL         Version 6.99",
		"",
		` Calculated polar for: ${polar.airfoil.name}`,
		"",
		" 1 1 Reynolds number fixed          Mach number fixed",
		"",
		` xtrf =   ${xtrTop.toFixed(3)} (top)        ${xtrBot.toFixed(3)} (bottom)`,
		` Mach =   ${polar.Mach.toFixed(3)}     Re =     ${formatReXfoil(polar.Re)}     Ncrit =   ${polar.Ncrit.toFixed(3)}  ${polar.Ncrit.toFixed(3)}`,
		"",
		"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr",
		"  ------ -------- --------- --------- -------- -------- --------",
	];
	const f = (v: number | undefined, d: number, w: number): string =>
		(v != null && Number.isFinite(v) ? v.toFixed(d) : "---").padStart(w);
	for (const p of polar.points) {
		lines.push(
			`  ${f(p.alpha, 3, 6)} ${f(p.CL, 4, 8)} ${f(p.CD, 5, 9)} ${f(p.CDp, 5, 9)} ${f(p.CM, 4, 8)} ${f(p.Top_Xtr, 4, 8)} ${f(p.Bot_Xtr, 4, 8)}`,
		);
	}
	return `${lines.join("\n")}\n`;
}

/** Parse `Re =     1.000 e 6` (spaced) or a plain `1.0e6` / `1000000`. */
function parseRe(token: string): number {
	const spaced = token.match(/([\d.]+)\s*e\s*([+-]?\d+)/i);
	if (spaced) return Number.parseFloat(spaced[1]) * 10 ** Number.parseInt(spaced[2], 10);
	return Number.parseFloat(token.replace(/\s+/g, ""));
}

/**
 * Parse an XFOIL `.plr` polar file. Tolerates the spaced `1.000 e 6` Reynolds
 * form, extra Top_Itr/Bot_Itr columns, and missing optional fields.
 */
export function parsePolarFile(text: string): ParsedPolarFile {
	const lines = text.split(/\r?\n/);

	let airfoilName = "imported";
	let Re = 0;
	let Mach = 0;
	let Ncrit = 9;
	let xtrTop = 1;
	let xtrBot = 1;

	for (const line of lines) {
		const nameM = line.match(/Calculated polar for:\s*(.+?)\s*$/i);
		if (nameM) airfoilName = nameM[1].trim();

		const xtrM = line.match(/xtrf\s*=\s*([\d.]+)\s*\(top\)\s*([\d.]+)\s*\(bottom\)/i);
		if (xtrM) {
			xtrTop = Number.parseFloat(xtrM[1]);
			xtrBot = Number.parseFloat(xtrM[2]);
		}

		if (/Mach\s*=/.test(line) && /Re\s*=/.test(line)) {
			const machM = line.match(/Mach\s*=\s*([\d.]+)/i);
			if (machM) Mach = Number.parseFloat(machM[1]);
			const reM = line.match(/Re\s*=\s*([\d.]+(?:\s*e\s*[+-]?\d+)?)/i);
			if (reM) Re = parseRe(reM[1]);
			const ncM = line.match(/Ncrit\s*=\s*([\d.]+)/i);
			if (ncM) Ncrit = Number.parseFloat(ncM[1]);
		}
	}

	// Data rows: skip header/text and the dashed separator; a row needs at least
	// the 5 core columns (alpha, CL, CD, CDp, CM) finite. XFOIL writes "---" for
	// missing transition columns, which parse to NaN (kept as-is).
	const points: AeroResult[] = [];
	for (const line of lines) {
		// Skip header/text lines — but NOT on 'e'/'E' alone: those are valid in
		// exponential coefficients (e.g. XFLR5/pyXFOIL write CD as "1.5e-3"). The
		// numeric validation below is the real filter; this just cheaply drops
		// obvious prose ("alpha", "Calculated polar for:", the dashed rule).
		if (/[a-df-zA-DF-Z]/.test(line)) continue;
		const toks = line.trim().split(/\s+/);
		if (toks.length < 5) continue;
		const nums = toks.map((t) => (/^-+$/.test(t) ? Number.NaN : Number(t)));
		const [alpha, CL, CD, CDp, CM, topXtr, botXtr] = nums;
		// Core aero columns must be real numbers (filters the "------" separator).
		if (![alpha, CL, CD, CM].every(Number.isFinite)) continue;
		points.push({
			alpha,
			CL,
			CD,
			CDp: Number.isFinite(CDp) ? CDp : undefined,
			CM,
			Top_Xtr: topXtr ?? Number.NaN,
			Bot_Xtr: botXtr ?? Number.NaN,
			source: "xfoil",
			converged: true,
		});
	}

	return { airfoilName, Re, Mach, Ncrit, xtrf: { top: xtrTop, bottom: xtrBot }, points };
}
