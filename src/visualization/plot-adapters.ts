// Adapters: turn AeroTUI domain data (polars, boundary layer, Cp) into the
// generic PlotSeries + KittyPlotOptions consumed by renderGraphPaperPlot /
// renderPlotToBuffer. One spec per XFOIL-style view; the TUI cycles through
// these. Keeping the mapping here keeps the renderer domain-agnostic.
import { computeHingeMoment, extractThicknessCamber } from "../core/geometry";
import type {
	AirfoilCoordinates,
	BoundaryLayerData,
	CpDistribution,
	InverseDesignResult,
	Polar,
} from "../core/types";
import type { VSPAeroResult } from "../integrations/openvsp/types";
import type { KittyPlotOptions, PlotSeries } from "./kitty-airfoil-renderer";

/** A ready-to-render plot: its series, render options, and a short view name. */
export interface PlotSpec {
	id: string; // stable id for view cycling / selection
	title: string; // short human label (e.g. "CL-alpha")
	series: PlotSeries[];
	opts: KittyPlotOptions;
}

const UPPER = "#00d0ff";
const LOWER = "#ff9030";
/** Distinct colours for overlaid polars (e.g. one airfoil across Reynolds). */
const PALETTE = ["#00d0ff", "#ff9030", "#22dd77", "#e85d9c", "#f5d76e", "#a78bfa"];

/** Compact Reynolds label, e.g. 1e6 -> "1M", 5e5 -> "500K". */
export function reLabel(re: number): string {
	if (re >= 1e6) return `${(re / 1e6).toFixed(re % 1e6 === 0 ? 0 : 1)}M`;
	if (re >= 1e3) return `${Math.round(re / 1e3)}K`;
	return `${Math.round(re)}`;
}

// ---------------------------------------------------------------------------
// Polars — one series per polar so several (e.g. Reynolds sweep) overlay.
// ---------------------------------------------------------------------------

function polarSeries(
	polars: Polar[],
	x: (p: Polar["points"][number]) => number,
	y: (p: Polar["points"][number]) => number,
): PlotSeries[] {
	return polars.map((p, i) => ({
		x: p.points.map(x),
		y: p.points.map(y),
		color: PALETTE[i % PALETTE.length],
		label: reLabel(p.Re),
	}));
}

export function clAlphaSpec(polars: Polar[]): PlotSpec {
	return {
		id: "cl-alpha",
		title: "CL-alpha",
		series: polarSeries(polars, (p) => p.alpha, (p) => p.CL),
		opts: { xTitle: "alpha", yTitle: "C_L", zeroLineX: true, zeroLineY: true, legend: polars.length > 1 },
	};
}

export function dragPolarSpec(polars: Polar[]): PlotSpec {
	return {
		id: "drag-polar",
		title: "drag polar",
		series: polarSeries(polars, (p) => p.CD, (p) => p.CL),
		opts: { xTitle: "C_D", yTitle: "C_L", zeroLineY: true, legend: polars.length > 1 },
	};
}

export function cmAlphaSpec(polars: Polar[]): PlotSpec {
	return {
		id: "cm-alpha",
		title: "CM-alpha",
		series: polarSeries(polars, (p) => p.alpha, (p) => p.CM),
		opts: { xTitle: "alpha", yTitle: "C_M", zeroLineX: true, zeroLineY: true, legend: polars.length > 1 },
	};
}

export function ldAlphaSpec(polars: Polar[]): PlotSpec {
	return {
		id: "ld-alpha",
		title: "L/D-alpha",
		series: polarSeries(polars, (p) => p.alpha, (p) => (p.CD !== 0 ? p.CL / p.CD : 0)),
		opts: { xTitle: "alpha", yTitle: "L/D", zeroLineX: true, zeroLineY: true, legend: polars.length > 1 },
	};
}

export function xtrAlphaSpec(polars: Polar[]): PlotSpec {
	// Transition location (x/c) vs alpha — top surface cyan, bottom orange.
	const series: PlotSeries[] = [];
	for (const [i, p] of polars.entries()) {
		const a = p.points.map((pt) => pt.alpha);
		const tag = polars.length > 1 ? `${reLabel(p.Re)} ` : "";
		series.push({ x: a, y: p.points.map((pt) => pt.Top_Xtr), color: i === 0 ? "#00d0ff" : PALETTE[(2 * i) % PALETTE.length], label: `${tag}top` });
		series.push({ x: a, y: p.points.map((pt) => pt.Bot_Xtr), color: i === 0 ? "#ff9030" : PALETTE[(2 * i + 1) % PALETTE.length], label: `${tag}bot` });
	}
	return {
		id: "xtr-alpha",
		title: "Xtr-alpha",
		series,
		opts: { xTitle: "alpha", yTitle: "xtr/c", yRange: [0, 1], zeroLineX: true, legend: true },
	};
}

export function cdBreakdownSpec(polars: Polar[]): PlotSpec {
	// Total drag split into pressure (CDp) and friction (CDf = CD - CDp) vs alpha.
	const series: PlotSeries[] = [];
	for (const [i, p] of polars.entries()) {
		const a = p.points.map((pt) => pt.alpha);
		const tag = polars.length > 1 ? `${reLabel(p.Re)} ` : "";
		series.push({ x: a, y: p.points.map((pt) => pt.CD), color: i === 0 ? "#dddddd" : PALETTE[(3 * i) % PALETTE.length], label: `${tag}CD` });
		series.push({ x: a, y: p.points.map((pt) => pt.CDp ?? Number.NaN), color: i === 0 ? LOWER : PALETTE[(3 * i + 1) % PALETTE.length], label: `${tag}CDp` });
		series.push({ x: a, y: p.points.map((pt) => (pt.CDp != null ? pt.CD - pt.CDp : Number.NaN)), color: i === 0 ? UPPER : PALETTE[(3 * i + 2) % PALETTE.length], label: `${tag}CDf` });
	}
	return {
		id: "cd-breakdown",
		title: "drag breakdown",
		series,
		opts: { xTitle: "alpha", yTitle: "C_D", zeroLineX: true, zeroLineY: true, legend: true },
	};
}

/** True when any point in any polar carries a pressure-drag value. */
function hasCDp(polars: Polar[]): boolean {
	return polars.some((p) => p.points.some((pt) => pt.CDp != null));
}

/**
 * Parametric-sweep views (Reynolds or Mach): CL / CD / L-D / CM vs the swept
 * variable, alpha held fixed. Re is plotted in millions for a readable axis.
 */
export function sweepSpecs(polars: Polar[], variable: "re" | "mach"): PlotSpec[] {
	const xOf =
		variable === "re"
			? (pt: Polar["points"][number]) => (pt.Re ?? 0) / 1e6
			: (pt: Polar["points"][number]) => pt.Mach ?? 0;
	const xTitle = variable === "re" ? "Re [M]" : "Mach";
	const legend = polars.length > 1;
	const mk = (
		id: string,
		title: string,
		yTitle: string,
		y: (pt: Polar["points"][number]) => number,
	): PlotSpec => ({
		id,
		title,
		series: polarSeries(polars, xOf, y),
		opts: { xTitle, yTitle, zeroLineY: true, legend },
	});
	return [
		mk("sweep-cl", `CL-${variable}`, "C_L", (p) => p.CL),
		mk("sweep-cd", `CD-${variable}`, "C_D", (p) => p.CD),
		mk("sweep-ld", `LD-${variable}`, "L/D", (p) => (p.CD !== 0 ? p.CL / p.CD : 0)),
		mk("sweep-cm", `CM-${variable}`, "C_M", (p) => p.CM),
	];
}

/** All polar views available for a set of polars. */
export function polarSpecs(polars: Polar[]): PlotSpec[] {
	if (!polars.length) return [];
	// Re/Mach sweeps plot against the swept variable, not alpha — but ONLY when every
	// polar is the same sweep type. A mixed sweep+alpha comparison forced onto one swept
	// axis rendered degenerate (a vertical line / single point), so fall back to alpha.
	const sv = polars[0].sweepVar;
	if ((sv === "re" || sv === "mach") && polars.every((p) => p.sweepVar === sv)) {
		return sweepSpecs(polars, sv);
	}
	const specs = [
		clAlphaSpec(polars),
		dragPolarSpec(polars),
		cmAlphaSpec(polars),
		ldAlphaSpec(polars),
		xtrAlphaSpec(polars),
	];
	// Pressure/friction split only when XFOIL provided CDp (NeuralFoil omits it).
	if (hasCDp(polars)) specs.push(cdBreakdownSpec(polars));
	return specs;
}

// ---------------------------------------------------------------------------
// Boundary layer — upper/lower distributions vs x/c.
// ---------------------------------------------------------------------------

function blSeries(
	bl: BoundaryLayerData,
	y: (p: BoundaryLayerData["upper"][number]) => number,
): PlotSeries[] {
	return [
		{ x: bl.upper.map((p) => p.x), y: bl.upper.map(y), color: UPPER, label: "UP" },
		{ x: bl.lower.map((p) => p.x), y: bl.lower.map(y), color: LOWER, label: "LO" },
	];
}

export function cfSpec(bl: BoundaryLayerData): PlotSpec {
	return {
		id: "bl-cf",
		title: "Cf",
		series: blSeries(bl, (p) => p.Cf),
		opts: { xTitle: "x/c", yTitle: "C_F", zeroLineY: true, legend: true },
	};
}

export function shapeFactorSpec(bl: BoundaryLayerData): PlotSpec {
	return {
		id: "bl-h",
		title: "shape factor H",
		series: blSeries(bl, (p) => p.H),
		opts: { xTitle: "x/c", yTitle: "H", legend: true },
	};
}

export function thicknessSpec(bl: BoundaryLayerData): PlotSpec {
	// Displacement thickness (delta*) and momentum thickness (theta), upper surface.
	return {
		id: "bl-thickness",
		title: "delta*/theta",
		series: [
			{ x: bl.upper.map((p) => p.x), y: bl.upper.map((p) => p.deltaStar), color: UPPER, label: "D* UP" },
			{ x: bl.upper.map((p) => p.x), y: bl.upper.map((p) => p.theta), color: "#7aa2f7", label: "TH UP" },
		],
		opts: { xTitle: "x/c", yTitle: "delta*", legend: true },
	};
}

export function edgeVelocitySpec(bl: BoundaryLayerData): PlotSpec {
	// Edge velocity Ue/Vinf — the inviscid-ish surface speed driving the BL.
	return {
		id: "bl-ue",
		title: "Ue",
		series: blSeries(bl, (p) => p.Ue),
		opts: { xTitle: "x/c", yTitle: "Ue/V", legend: true },
	};
}

export function nFactorSpec(bl: BoundaryLayerData): PlotSpec {
	// Amplification ratio N(x); transition is where N reaches Ncrit (e^N method).
	return {
		id: "bl-n",
		title: "N",
		series: blSeries(bl, (p) => p.N ?? Number.NaN),
		opts: { xTitle: "x/c", yTitle: "N", legend: true },
	};
}

export function reThetaSpec(bl: BoundaryLayerData): PlotSpec {
	// Reynolds number based on momentum thickness, Re_theta.
	return {
		id: "bl-retheta",
		title: "Reθ",
		series: blSeries(bl, (p) => p.ReTheta ?? Number.NaN),
		opts: { xTitle: "x/c", yTitle: "Re_t", legend: true },
	};
}

export function hStarSpec(bl: BoundaryLayerData): PlotSpec {
	// Kinetic-energy shape factor H* = theta*/theta.
	return {
		id: "bl-hstar",
		title: "H*",
		series: blSeries(bl, (p) => p.Hstar ?? Number.NaN),
		opts: { xTitle: "x/c", yTitle: "H*", legend: true },
	};
}

export function cTauSpec(bl: BoundaryLayerData): PlotSpec {
	// Maximum shear-stress coefficient Ctau (turbulent closure).
	return {
		id: "bl-ctau",
		title: "Cτ",
		series: blSeries(bl, (p) => p.Ctau ?? Number.NaN),
		opts: { xTitle: "x/c", yTitle: "Ctau", legend: true },
	};
}

/** All boundary-layer views (optional ones only when XFOIL provided them). */
export function blSpecs(bl: BoundaryLayerData): PlotSpec[] {
	const specs = [
		cfSpec(bl),
		shapeFactorSpec(bl),
		edgeVelocitySpec(bl),
		thicknessSpec(bl),
	];
	if (bl.upper.some((p) => p.N != null) || bl.lower.some((p) => p.N != null))
		specs.push(nFactorSpec(bl));
	if (
		bl.upper.some((p) => p.ReTheta != null) ||
		bl.lower.some((p) => p.ReTheta != null)
	)
		specs.push(reThetaSpec(bl));
	if (bl.upper.some((p) => p.Hstar != null) || bl.lower.some((p) => p.Hstar != null))
		specs.push(hStarSpec(bl));
	if (bl.upper.some((p) => p.Ctau != null) || bl.lower.some((p) => p.Ctau != null))
		specs.push(cTauSpec(bl));
	return specs;
}

// ---------------------------------------------------------------------------
// Cp — full standalone -Cp plot (suction up), distinct from the on-airfoil overlay.
// ---------------------------------------------------------------------------

export function cpSpec(cp: CpDistribution): PlotSpec {
	return {
		id: "cp",
		title: "Cp",
		series: [
			{ x: cp.x, y: cp.cpUpper.map((v) => -v), color: UPPER, label: "UP" },
			{ x: cp.x, y: cp.cpLower.map((v) => -v), color: LOWER, label: "LO" },
		],
		opts: { xTitle: "x/c", yTitle: "-C_p", zeroLineY: true, legend: true },
	};
}

// ---------------------------------------------------------------------------
// Inverse design (MDES/QDES) — target vs achieved -Cp.
// ---------------------------------------------------------------------------

/** Target-vs-achieved -Cp for an inverse-design result (grey target, coloured achieved). */
export function inverseCpSpec(result: InverseDesignResult): PlotSpec {
	const t = result.targetCp;
	const a = result.achievedCp;
	return {
		id: "inverse-cp",
		title: "target vs achieved Cp",
		series: [
			{ x: t.xUpper, y: t.cpUpper.map((v) => -v), color: "#888888", label: "target" },
			{ x: t.xLower, y: t.cpLower.map((v) => -v), color: "#888888" },
			{ x: a.x, y: a.cpUpper.map((v) => -v), color: UPPER, label: "UP" },
			{ x: a.x, y: a.cpLower.map((v) => -v), color: LOWER, label: "LO" },
		],
		opts: { xTitle: "x/c", yTitle: "-C_p", zeroLineY: true, legend: true },
	};
}

// ---------------------------------------------------------------------------
// Geometry — thickness + camber distribution vs x/c (GDES-style).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Hinge moment — flap load distribution about a hinge, with Ch annotated.
// ---------------------------------------------------------------------------

/** Flap load (Cp_lower − Cp_upper)·(x − hinge) vs x/c, titled with the Ch value. */
export function hingeMomentSpec(cp: CpDistribution, hingeX: number): PlotSpec {
	const hm = computeHingeMoment(cp, hingeX);
	return {
		id: "hinge-moment",
		title: `Ch = ${hm.Ch.toFixed(4)}  (hinge x/c=${hm.hingeX.toFixed(2)})`,
		series: [{ x: hm.x, y: hm.load, color: UPPER, label: "flap load" }],
		opts: { xTitle: "x/c", yTitle: "dCp*arm", zeroLineY: true, legend: false },
	};
}

// ---------------------------------------------------------------------------
// VSPAERO (3D aircraft) sweep results — the same polar views as the 2D airfoil
// polars, so a VSPAERO alpha-sweep plots like everything else in AeroTUI.
// ---------------------------------------------------------------------------

/** VSPAERO sweep results → polar views: CL-α, drag (CL-CD), CM-α, L/D-α. */
export function vspPolarSpecs(results: VSPAeroResult[]): PlotSpec[] {
	if (!results.length) return [];
	const a = results.map((r) => r.alpha);
	const one = (
		id: string,
		title: string,
		x: number[],
		y: number[],
		color: string,
		label: string,
		opts: KittyPlotOptions,
	): PlotSpec => ({ id, title, series: [{ x, y, color, label }], opts });
	return [
		one("vsp-cl-alpha", "CL-alpha", a, results.map((r) => r.CL), UPPER, "CL", {
			xTitle: "alpha",
			yTitle: "C_L",
			zeroLineX: true,
			zeroLineY: true,
		}),
		one(
			"vsp-drag",
			"drag polar",
			results.map((r) => r.CDtot ?? r.CDi),
			results.map((r) => r.CL),
			UPPER,
			"CL-CD",
			{ xTitle: "C_D", yTitle: "C_L", zeroLineY: true },
		),
		one("vsp-cm-alpha", "CM-alpha", a, results.map((r) => r.CMy), LOWER, "CMy", {
			xTitle: "alpha",
			yTitle: "C_M",
			zeroLineX: true,
			zeroLineY: true,
		}),
		one(
			"vsp-ld",
			"L/D-alpha",
			a,
			// L/D from the actual coefficients: CL / CDtot (falls back to CDi when
			// total drag is absent). NOT r.E — that's the span-efficiency factor
			// (≈1), which the old code mislabelled as L/D so the plot read ~1
			// instead of ~26. Matches ResultsPanel's per-point L/D.
			results.map((r) => {
				const cd = r.CDtot ?? r.CDi;
				return cd > 1e-9 ? r.CL / cd : 0;
			}),
			"#22dd77",
			"L/D",
			{ xTitle: "alpha", yTitle: "L/D", zeroLineX: true, zeroLineY: true },
		),
	];
}

/** Thickness (t/c) and camber distribution of an airfoil section vs x/c. */
export function geometrySpec(coords: AirfoilCoordinates): PlotSpec {
	const tc = extractThicknessCamber(coords);
	return {
		id: "geometry",
		title: "thickness/camber",
		series: [
			{ x: tc.x, y: tc.thickness, color: UPPER, label: "t/c" },
			{ x: tc.x, y: tc.camber, color: LOWER, label: "camber" },
		],
		opts: { xTitle: "x/c", yTitle: "y/c", zeroLineY: true, legend: true },
	};
}
