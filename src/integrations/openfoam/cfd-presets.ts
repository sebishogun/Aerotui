/**
 * CFD validation presets — canonical airfoil test cases with published reference
 * coefficient ranges, so a student can pick a case, run the RANS solve, and VERIFY
 * their result against known data (the "defaults you can use and verify" ask).
 *
 * The ranges are deliberately generous: steady kOmegaSST RANS and wind-tunnel
 * experiment agree well on lift but only roughly on drag, so a pass means "the
 * physics is in the right ballpark", not a point match. NACA 0012 is the bundled,
 * best-validated case; the cambered cases work too (arbitrary airfoil → triSurface).
 */

export interface CfdCoeffRange {
	cl: [number, number];
	cd: [number, number];
	cm?: [number, number];
}

export interface CfdPreset {
	/** stable slug for CLI/lookup */
	id: string;
	name: string;
	description: string;
	airfoil: string;
	re: number;
	alpha: number;
	mach?: number;
	/** reference coefficient ranges to verify a run against */
	expect: CfdCoeffRange;
	source: string;
}

export const CFD_PRESETS: CfdPreset[] = [
	{
		id: "naca0012-a0-re6e6",
		name: "NACA 0012 · α 0° · Re 6M",
		description: "Symmetric baseline — zero lift, minimum drag. The canonical check.",
		airfoil: "NACA 0012",
		re: 6e6,
		alpha: 0,
		expect: { cl: [-0.05, 0.05], cd: [0.006, 0.012] },
		source: "Ladson (NASA TM 4074) / Abbott & von Doenhoff",
	},
	{
		id: "naca0012-a10-re6e6",
		name: "NACA 0012 · α 10° · Re 6M",
		description: "Well below stall — a healthy lift-curve point.",
		airfoil: "NACA 0012",
		re: 6e6,
		alpha: 10,
		expect: { cl: [0.9, 1.2], cd: [0.01, 0.022] },
		source: "Ladson (NASA TM 4074)",
	},
	{
		id: "naca0012-a15-re6e6",
		name: "NACA 0012 · α 15° · Re 6M",
		description: "Near stall — CL peaks, drag rises. RANS tends to over-predict CLmax.",
		airfoil: "NACA 0012",
		re: 6e6,
		alpha: 15,
		expect: { cl: [1.2, 1.6], cd: [0.02, 0.06] },
		source: "Ladson (NASA TM 4074)",
	},
	{
		id: "naca4412-a4-re3e6",
		name: "NACA 4412 · α 4° · Re 3M",
		description: "Cambered section — lift at zero-ish incidence, gentle stall.",
		airfoil: "NACA 4412",
		re: 3e6,
		alpha: 4,
		expect: { cl: [0.7, 1.05], cd: [0.006, 0.016] },
		source: "Abbott & von Doenhoff (Theory of Wing Sections)",
	},
	{
		id: "naca2412-a0-re3e6",
		name: "NACA 2412 · α 0° · Re 3M",
		description: "Mild camber (the classic trainer section) at zero incidence.",
		airfoil: "NACA 2412",
		re: 3e6,
		alpha: 0,
		expect: { cl: [0.15, 0.4], cd: [0.005, 0.014] },
		source: "Abbott & von Doenhoff (Theory of Wing Sections)",
	},
];

const BY_ID: Record<string, CfdPreset> = Object.fromEntries(CFD_PRESETS.map((p) => [p.id, p]));

/** Look up a preset by id (case-insensitive); undefined if unknown. */
export function getCfdPreset(id: string): CfdPreset | undefined {
	return BY_ID[id.toLowerCase()];
}

export interface CoeffCheck {
	value: number;
	range: [number, number];
	ok: boolean;
}
export interface CfdVerifyResult {
	cl: CoeffCheck;
	cd: CoeffCheck;
	cm?: CoeffCheck;
	/** all provided coefficients within their reference ranges */
	pass: boolean;
}

function check(value: number, range: [number, number]): CoeffCheck {
	return { value, range, ok: value >= range[0] && value <= range[1] };
}

/** Verify a solved result against a preset's reference ranges. */
export function verifyAgainstPreset(
	preset: CfdPreset,
	result: { cl: number; cd: number; cm?: number },
): CfdVerifyResult {
	const cl = check(result.cl, preset.expect.cl);
	const cd = check(result.cd, preset.expect.cd);
	const cm =
		preset.expect.cm && result.cm != null ? check(result.cm, preset.expect.cm) : undefined;
	return { cl, cd, cm, pass: cl.ok && cd.ok && (cm ? cm.ok : true) };
}
