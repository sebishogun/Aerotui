import { describe, expect, test } from "bun:test";
import { captureArtifacts, compressText, restoreParametric, restoreVsp3 } from "../../chat/artifacts";
import type { WingDefinition } from "../../integrations/openvsp/wing-builder";
import type { Triangle } from "../../visualization/stl-wireframe";

const tri = (): Triangle => [
	[0, 0, 0],
	[1, 0, 0],
	[0, 1, 0],
];

const validDef: WingDefinition = {
	name: "TestWing",
	stations: [
		{ airfoil: "NACA 2412", chord: 1.5 },
		{ airfoil: "NACA 0012", chord: 0.8, twist: 2 },
	],
	segments: [{ span: 4, sweep: 3, dihedral: 3 }],
};

describe("restoreVsp3", () => {
	test("inflates a compressed .vsp3 payload back to the original bytes", () => {
		const vsp3 = '<?xml version="1.0"?><Vsp_Geometry><Name>restore-me</Name></Vsp_Geometry>';
		const gz = compressText(vsp3);
		const bytes = restoreVsp3(gz);
		expect(bytes).toBeInstanceOf(Uint8Array);
		expect(Buffer.from(bytes).toString("utf8")).toBe(vsp3);
	});

	test("throws on a corrupt payload", () => {
		expect(() => restoreVsp3("not-a-zlib-payload")).toThrow();
	});
});

describe("restoreParametric", () => {
	test("returns the WingDefinition unchanged when valid", () => {
		expect(restoreParametric(validDef)).toEqual(validDef);
	});

	test("normalizes missing optional segment angles to 0", () => {
		const def = restoreParametric({
			name: "Plain",
			stations: [
				{ airfoil: "NACA 2412", chord: 1.5 },
				{ airfoil: "NACA 0012", chord: 0.8 },
			],
			segments: [{ span: 4 }],
		});
		expect(def).toEqual({
			name: "Plain",
			stations: [
				{ airfoil: "NACA 2412", chord: 1.5 },
				{ airfoil: "NACA 0012", chord: 0.8 },
			],
			segments: [{ span: 4, sweep: 0, dihedral: 0 }],
		});
	});

	test("rejects a payload without at least 2 stations", () => {
		expect(() =>
			restoreParametric({
				name: "W",
				stations: [{ airfoil: "NACA 2412", chord: 1 }],
				segments: [],
			}),
		).toThrow();
	});

	test("rejects a payload whose segments do not match stations−1", () => {
		expect(() =>
			restoreParametric({
				name: "W",
				stations: [
					{ airfoil: "NACA 2412", chord: 1 },
					{ airfoil: "NACA 0012", chord: 0.8 },
				],
				segments: [{ span: 4 }, { span: 2 }],
			}),
		).toThrow();
	});

	test("rejects non-object payloads", () => {
		expect(() => restoreParametric(null)).toThrow();
		expect(() => restoreParametric("NACA 2412")).toThrow();
	});

	test("rejects non-finite numbers", () => {
		expect(() =>
			restoreParametric({
				name: "W",
				stations: [
					{ airfoil: "NACA 2412", chord: Number.NaN },
					{ airfoil: "NACA 0012", chord: 0.8 },
				],
				segments: [{ span: 4 }],
			}),
		).toThrow();
	});

	test("rejects a station without an airfoil", () => {
		expect(() =>
			restoreParametric({
				name: "W",
				stations: [
					{ airfoil: "", chord: 1 },
					{ airfoil: "NACA 0012", chord: 0.8 },
				],
				segments: [{ span: 4 }],
			}),
		).toThrow();
	});
});

describe("parametric capture flow", () => {
	test("captureArtifacts attaches the designer provenance to the after-state", async () => {
		const result = await captureArtifacts(
			{ gitChanged: false, changedFiles: [], vspFingerprint: null, capturedAt: 1000 },
			{
				changedFiles: [],
				diffLines: [],
				modelTrisAfter: [tri()],
				vspChanged: true,
				parametricAfter: validDef,
			},
			[],
			"/nonexistent/session.vsp3",
		);
		expect(result.modelAfter?.parametric).toEqual(validDef);
	});

	test("no parametric field when the turn carried none", async () => {
		const result = await captureArtifacts(
			{ gitChanged: false, changedFiles: [], vspFingerprint: null, capturedAt: 1000 },
			{ changedFiles: [], diffLines: [], modelTrisAfter: [tri()], vspChanged: true },
			[],
			"/nonexistent/session.vsp3",
		);
		expect(result.modelAfter?.parametric).toBeUndefined();
	});
});
