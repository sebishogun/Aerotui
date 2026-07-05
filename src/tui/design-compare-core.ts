/**
 * Design Compare — pure logic for the side-by-side design-state screen.
 *
 * Geometry parameters are measured from the snapshot's stored coordinates
 * (not from saved metadata), so every snapshot ever taken — including ones
 * from before this screen existed — compares correctly.
 *
 * Pure + unit-tested; the overlay component only renders what this returns.
 */

import { extractThicknessCamber } from "../core/geometry";
import type { AirfoilCoordinates } from "../core/types";

export interface GeometrySummary {
	/** Max thickness, % chord (full thickness, not half). */
	thicknessPct: number;
	/** x/c of max thickness. */
	thicknessAt: number;
	/** Max camber, % chord. */
	camberPct: number;
	/** x/c of max camber. */
	camberAt: number;
	/** Trailing-edge gap, % chord. */
	teGapPct: number;
}

/** Measure the headline geometry parameters from raw coordinates. */
export function geometrySummary(coords: AirfoilCoordinates): GeometrySummary {
	const dist = extractThicknessCamber(coords);
	let tMax = 0;
	let tAt = 0;
	let cMax = 0;
	let cAt = 0;
	for (let i = 0; i < dist.x.length; i++) {
		const t = dist.thickness[i] * 2; // distribution stores half-thickness
		if (t > tMax) {
			tMax = t;
			tAt = dist.x[i];
		}
		if (Math.abs(dist.camber[i]) > Math.abs(cMax)) {
			cMax = dist.camber[i];
			cAt = dist.x[i];
		}
	}
	const n = coords.x.length;
	const teGap = Math.abs(coords.y[0] - coords.y[n - 1]);
	return {
		thicknessPct: tMax * 100,
		thicknessAt: tAt,
		camberPct: cMax * 100,
		camberAt: cAt,
		teGapPct: teGap * 100,
	};
}

export type RowTone = "good" | "bad" | "neutral";

export interface CompareRow {
	label: string;
	a: string;
	b: string;
	delta: string;
	/** Coloring for the delta cell: is B an improvement over A? */
	tone: RowTone;
	/** Section separator rows render as headings. */
	heading?: boolean;
}

const fmt = (v: number, digits: number, unit = ""): string =>
	`${v.toFixed(digits)}${unit}`;

const signed = (v: number, digits: number, unit = ""): string =>
	`${v >= 0 ? "+" : ""}${v.toFixed(digits)}${unit}`;

/** Delta tone for a metric where HIGHER is better (CL, L/D). */
const higherBetter = (d: number): RowTone => (Math.abs(d) < 1e-9 ? "neutral" : d > 0 ? "good" : "bad");
/** Delta tone for a metric where LOWER is better (CD). */
const lowerBetter = (d: number): RowTone => (Math.abs(d) < 1e-9 ? "neutral" : d < 0 ? "good" : "bad");

export interface CompareResult {
	alpha: number;
	CL: number;
	CD: number;
	CM: number;
	source: string;
}

/** Build the parameter + numbers diff table between two design states. */
export function compareRows(
	aGeom: GeometrySummary,
	bGeom: GeometrySummary,
	aRes?: CompareResult,
	bRes?: CompareResult,
): CompareRow[] {
	const rows: CompareRow[] = [];
	rows.push({ label: "Geometry", a: "", b: "", delta: "", tone: "neutral", heading: true });
	const geo: Array<[string, number, number, number, string]> = [
		["t/c max", aGeom.thicknessPct, bGeom.thicknessPct, 2, "%"],
		["  at x/c", aGeom.thicknessAt, bGeom.thicknessAt, 2, ""],
		["camber", aGeom.camberPct, bGeom.camberPct, 2, "%"],
		["  at x/c", aGeom.camberAt, bGeom.camberAt, 2, ""],
		["TE gap", aGeom.teGapPct, bGeom.teGapPct, 3, "%"],
	];
	for (const [label, a, b, digits, unit] of geo) {
		rows.push({
			label,
			a: fmt(a, digits, unit),
			b: fmt(b, digits, unit),
			delta: signed(b - a, digits, unit),
			tone: "neutral",
		});
	}

	if (aRes && bRes) {
		const sameCond = aRes.alpha === bRes.alpha && aRes.source === bRes.source;
		rows.push({
			label: sameCond
				? `Analysis (α=${bRes.alpha}°, ${bRes.source})`
				: `Analysis (A: α=${aRes.alpha}° ${aRes.source} · B: α=${bRes.alpha}° ${bRes.source})`,
			a: "",
			b: "",
			delta: "",
			tone: "neutral",
			heading: true,
		});
		const dCL = bRes.CL - aRes.CL;
		const dCD = bRes.CD - aRes.CD;
		const aLD = aRes.CD !== 0 ? aRes.CL / aRes.CD : 0;
		const bLD = bRes.CD !== 0 ? bRes.CL / bRes.CD : 0;
		const dLD = bLD - aLD;
		const pct = (d: number, base: number): string =>
			base !== 0 ? ` (${signed((d / Math.abs(base)) * 100, 1, "%")})` : "";
		rows.push({
			label: "CL",
			a: fmt(aRes.CL, 4),
			b: fmt(bRes.CL, 4),
			delta: signed(dCL, 4) + pct(dCL, aRes.CL),
			tone: higherBetter(dCL),
		});
		rows.push({
			label: "CD",
			a: fmt(aRes.CD, 5),
			b: fmt(bRes.CD, 5),
			delta: signed(dCD, 5) + pct(dCD, aRes.CD),
			tone: lowerBetter(dCD),
		});
		rows.push({
			label: "L/D",
			a: fmt(aLD, 1),
			b: fmt(bLD, 1),
			delta: signed(dLD, 1) + pct(dLD, aLD),
			tone: higherBetter(dLD),
		});
		rows.push({
			label: "CM",
			a: fmt(aRes.CM, 4),
			b: fmt(bRes.CM, 4),
			delta: signed(bRes.CM - aRes.CM, 4),
			tone: "neutral",
		});
	} else {
		rows.push({
			label: "Analysis",
			a: aRes ? fmt(aRes.CL, 3) : "—",
			b: bRes ? fmt(bRes.CL, 3) : "—",
			delta: "analyze both states (a) to compare numbers",
			tone: "neutral",
			heading: true,
		});
	}
	return rows;
}
