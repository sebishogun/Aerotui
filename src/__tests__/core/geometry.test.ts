/**
 * Geometry Module Tests
 *
 * Tests for airfoil geometry analysis and modifications
 */

import { describe, test, expect } from "bun:test";
import {
	extractThicknessCamber,
	computeGeometryProperties,
	scaleThickness,
	scaleCamber,
	setThickness,
	setCamber,
	addCamber,
	deflectFlap,
	setTEGap,
	setLERadius,
	rotate,
	translate,
	scale,
	normalize,
	derotate,
	repanel,
	applyModification,
	blendAirfoils,
	computeHingeMoment,
} from "../../core/geometry";
import type { CpDistribution } from "../../core/types";
import { generateNACA4 } from "../../core/airfoil";
import { generateMockCoordinates, approxEqual, getMaxThickness } from "../utils/test-helpers";

// =============================================================================
// Thickness/Camber Extraction Tests
// =============================================================================

describe("Thickness/Camber Extraction", () => {
	test("extractThicknessCamber returns valid arrays", () => {
		const coords = generateMockCoordinates(101);
		const { thickness, camber, x } = extractThicknessCamber(coords);

		expect(thickness).toBeDefined();
		expect(camber).toBeDefined();
		expect(x).toBeDefined();
		expect(thickness.length).toBe(x.length);
		expect(camber.length).toBe(x.length);
	});

	test("symmetric airfoil has zero camber", () => {
		const naca0012 = generateNACA4("0012");
		const { camber } = extractThicknessCamber(naca0012.coordinates!);

		// All camber values should be close to zero
		const maxCamber = Math.max(...camber.map(Math.abs));
		expect(maxCamber < 0.01).toBe(true);
	});

	test("cambered airfoil has non-zero camber", () => {
		const naca2412 = generateNACA4("2412");
		const { camber } = extractThicknessCamber(naca2412.coordinates!);

		// Should have positive camber somewhere
		const maxCamber = Math.max(...camber);
		expect(maxCamber > 0.01).toBe(true);
	});

	test("thickness is always positive", () => {
		const naca2412 = generateNACA4("2412");
		const { thickness } = extractThicknessCamber(naca2412.coordinates!);

		for (const t of thickness) {
			expect(t >= 0).toBe(true);
		}
	});

	test("x values are sorted", () => {
		const coords = generateMockCoordinates(101);
		const { x } = extractThicknessCamber(coords);

		for (let i = 1; i < x.length; i++) {
			expect(x[i] >= x[i - 1]).toBe(true);
		}
	});
});

// =============================================================================
// Geometry Properties Tests
// =============================================================================

describe("Geometry Properties Computation", () => {
	test("computeGeometryProperties returns valid properties", () => {
		const naca2412 = generateNACA4("2412");
		const props = computeGeometryProperties(naca2412.coordinates!);

		expect(props).toBeDefined();
		expect(typeof props.maxThickness).toBe("number");
		expect(typeof props.maxThicknessLocation).toBe("number");
		expect(typeof props.maxCamber).toBe("number");
		expect(typeof props.maxCamberLocation).toBe("number");
	});

	test("NACA 0012 has ~12% thickness", () => {
		const naca0012 = generateNACA4("0012");
		const props = computeGeometryProperties(naca0012.coordinates!);

		// Max thickness should be approximately 12%
		expect(approxEqual(props.maxThickness, 0.12, 0.02)).toBe(true);
	});

	test("NACA 2412 has ~2% max camber", () => {
		const naca2412 = generateNACA4("2412");
		const props = computeGeometryProperties(naca2412.coordinates!);

		// Max camber should be approximately 2%
		expect(approxEqual(props.maxCamber, 0.02, 0.01)).toBe(true);
	});

	test("max thickness location is reasonable", () => {
		const naca2412 = generateNACA4("2412");
		const props = computeGeometryProperties(naca2412.coordinates!);

		// For NACA 4-digit, max thickness is typically around 30% chord
		expect(props.maxThicknessLocation > 0.2).toBe(true);
		expect(props.maxThicknessLocation < 0.5).toBe(true);
	});
});

// =============================================================================
// Thickness Scaling Tests
// =============================================================================

describe("Thickness Scaling", () => {
	test("scaleThickness increases thickness with factor > 1", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const scaled = scaleThickness(naca2412.coordinates!, 1.5);
		const scaledProps = computeGeometryProperties(scaled);

		expect(scaledProps.maxThickness > originalProps.maxThickness).toBe(true);
		// Should be approximately 1.5x
		expect(approxEqual(scaledProps.maxThickness / originalProps.maxThickness, 1.5, 0.1)).toBe(true);
	});

	test("scaleThickness decreases thickness with factor < 1", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const scaled = scaleThickness(naca2412.coordinates!, 0.5);
		const scaledProps = computeGeometryProperties(scaled);

		expect(scaledProps.maxThickness < originalProps.maxThickness).toBe(true);
	});

	test("scaleThickness with factor = 1 preserves thickness", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const scaled = scaleThickness(naca2412.coordinates!, 1.0);
		const scaledProps = computeGeometryProperties(scaled);

		expect(approxEqual(scaledProps.maxThickness, originalProps.maxThickness, 0.001)).toBe(true);
	});

	test("setThickness sets absolute thickness", () => {
		const naca2412 = generateNACA4("2412");

		const newThickness = 0.18; // 18%
		const modified = setThickness(naca2412.coordinates!, newThickness);
		const props = computeGeometryProperties(modified);

		expect(approxEqual(props.maxThickness, newThickness, 0.02)).toBe(true);
	});
});

// =============================================================================
// Camber Scaling Tests
// =============================================================================

describe("Camber Scaling", () => {
	test("scaleCamber increases camber with factor > 1", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const scaled = scaleCamber(naca2412.coordinates!, 2.0);
		const scaledProps = computeGeometryProperties(scaled);

		expect(scaledProps.maxCamber > originalProps.maxCamber).toBe(true);
	});

	test("scaleCamber with factor = 0 removes camber", () => {
		const naca2412 = generateNACA4("2412");

		const scaled = scaleCamber(naca2412.coordinates!, 0);
		const scaledProps = computeGeometryProperties(scaled);

		// Should be nearly symmetric (zero camber)
		expect(scaledProps.maxCamber < 0.005).toBe(true);
	});

	test("setCamber sets absolute camber", () => {
		const naca0012 = generateNACA4("0012"); // Start with symmetric

		const newCamber = 0.04; // 4%
		const modified = setCamber(naca0012.coordinates!, newCamber);
		const props = computeGeometryProperties(modified);

		expect(approxEqual(props.maxCamber, newCamber, 0.01)).toBe(true);
	});

	test("addCamber adds to existing camber", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const additionalCamber = 0.02;
		const modified = addCamber(naca2412.coordinates!, additionalCamber, 0.4);
		const modifiedProps = computeGeometryProperties(modified);

		// New camber should be greater
		expect(modifiedProps.maxCamber > originalProps.maxCamber).toBe(true);
	});
});

// =============================================================================
// Flap Deflection Tests
// =============================================================================

describe("Flap Deflection", () => {
	test("positive deflection moves TE down", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		// Find TE index - it's at x=1.0
		const teIndex = coords.x.findIndex((x) => x >= 0.99);
		const origTEY = coords.y[teIndex];

		// deflectFlap(coords, hingeX, hingeY, deflectionDeg)
		const deflected = deflectFlap(coords, 0.75, 0, 10);
		const newTEY = deflected.y[teIndex];

		expect(newTEY < origTEY).toBe(true);
	});

	test("negative deflection moves TE up", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		const teIndex = coords.x.findIndex((x) => x >= 0.99);
		const origTEY = coords.y[teIndex];

		const deflected = deflectFlap(coords, 0.75, 0, -10);
		const newTEY = deflected.y[teIndex];

		expect(newTEY > origTEY).toBe(true);
	});

	test("zero deflection preserves shape", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		const deflected = deflectFlap(coords, 0.75, 0, 0);

		// Should be identical
		for (let i = 0; i < coords.x.length; i++) {
			expect(approxEqual(deflected.x[i], coords.x[i], 1e-6)).toBe(true);
			expect(approxEqual(deflected.y[i], coords.y[i], 1e-6)).toBe(true);
		}
	});

	test("hinge position affects deflection extent", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		const teIndex = coords.x.findIndex((x) => x >= 0.99);

		const deflected70 = deflectFlap(coords, 0.70, 0, 10); // 30% flap
		const deflected80 = deflectFlap(coords, 0.80, 0, 10); // 20% flap

		// Larger flap (earlier hinge) should cause more TE displacement
		const displacement70 = Math.abs(deflected70.y[teIndex] - coords.y[teIndex]);
		const displacement80 = Math.abs(deflected80.y[teIndex] - coords.y[teIndex]);

		expect(displacement70 > displacement80).toBe(true);
	});
});

// =============================================================================
// Trailing Edge Gap Tests
// =============================================================================

describe("Trailing Edge Gap", () => {
	test("setTEGap creates specified gap", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		const gap = 0.02; // 2%
		const modified = setTEGap(coords, gap);

		const teGap = Math.abs(modified.y[0] - modified.y[modified.y.length - 1]);
		expect(approxEqual(teGap, gap, 0.005)).toBe(true);
	});

	test("setTEGap with zero closes TE", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		const modified = setTEGap(coords, 0);

		const teGap = Math.abs(modified.y[0] - modified.y[modified.y.length - 1]);
		expect(teGap < 0.001).toBe(true);
	});
});

// =============================================================================
// Transform Tests
// =============================================================================

describe("Coordinate Transforms", () => {
	test("rotate by 0 degrees preserves shape", () => {
		const coords = generateMockCoordinates(101);

		const rotated = rotate(coords, 0);

		for (let i = 0; i < coords.x.length; i++) {
			expect(approxEqual(rotated.x[i], coords.x[i], 1e-6)).toBe(true);
			expect(approxEqual(rotated.y[i], coords.y[i], 1e-6)).toBe(true);
		}
	});

	test("rotate by 180 degrees flips coordinates", () => {
		const coords = generateMockCoordinates(101);

		const rotated = rotate(coords, 180);

		// Should be inverted
		const origMaxX = Math.max(...coords.x);
		const rotMaxX = Math.max(...rotated.x);

		// After 180 degree rotation around origin, signs should flip
		expect(rotMaxX > 0 !== origMaxX > 0 || approxEqual(origMaxX, -rotMaxX, 0.1)).toBe(true);
	});

	test("translate shifts coordinates", () => {
		const coords = generateMockCoordinates(101);

		const dx = 0.5;
		const dy = 0.1;
		const translated = translate(coords, dx, dy);

		for (let i = 0; i < coords.x.length; i++) {
			expect(approxEqual(translated.x[i], coords.x[i] + dx, 1e-6)).toBe(true);
			expect(approxEqual(translated.y[i], coords.y[i] + dy, 1e-6)).toBe(true);
		}
	});

	test("scale multiplies coordinates", () => {
		const coords = generateMockCoordinates(101);

		const factor = 2.0;
		const scaled = scale(coords, factor);

		for (let i = 0; i < coords.x.length; i++) {
			expect(approxEqual(scaled.x[i], coords.x[i] * factor, 1e-6)).toBe(true);
			expect(approxEqual(scaled.y[i], coords.y[i] * factor, 1e-6)).toBe(true);
		}
	});

	test("normalize scales to unit chord", () => {
		const coords = generateMockCoordinates(101);
		const scaled = scale(coords, 2.0); // Make it 2x chord

		const normalized = normalize(scaled);

		const chord = Math.max(...normalized.x) - Math.min(...normalized.x);
		expect(approxEqual(chord, 1.0, 0.01)).toBe(true);
	});
});

// =============================================================================
// Derotate Tests
// =============================================================================

describe("Derotate", () => {
	test("derotate aligns chord with x-axis", () => {
		const coords = generateMockCoordinates(101);
		const rotated = rotate(coords, 5); // Add 5 degree twist

		const derotated = derotate(rotated);

		// TE and LE should have same y-coordinate
		const teY = derotated.y[0];
		const leIdx = derotated.x.findIndex((x) => x === Math.min(...derotated.x));
		const leY = derotated.y[leIdx];

		expect(approxEqual(teY, leY, 0.02)).toBe(true);
	});
});

// =============================================================================
// Repanel Tests
// =============================================================================

describe("Repanel", () => {
	test("repanel changes point count", () => {
		const coords = generateMockCoordinates(101);

		const repaneled = repanel(coords, 50);

		// Point count should be different
		expect(repaneled.x.length !== coords.x.length).toBe(true);
	});

	test("repanel preserves shape characteristics", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const repaneled = repanel(naca2412.coordinates!, 60);
		const repaneledProps = computeGeometryProperties(repaneled);

		// Max thickness should be similar
		expect(approxEqual(repaneledProps.maxThickness, originalProps.maxThickness, 0.02)).toBe(true);
	});

	test("repanel maintains continuity", () => {
		const coords = generateMockCoordinates(101);

		const repaneled = repanel(coords, 50);

		// Check for no large gaps
		for (let i = 1; i < repaneled.x.length; i++) {
			const dx = Math.abs(repaneled.x[i] - repaneled.x[i - 1]);
			const dy = Math.abs(repaneled.y[i] - repaneled.y[i - 1]);
			const dist = Math.sqrt(dx * dx + dy * dy);

			expect(dist < 0.2).toBe(true);
		}
	});
});

// =============================================================================
// Apply Modification Tests
// =============================================================================

describe("Apply Modification", () => {
	test("applies thickness_scale modification", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const { airfoil: modified } = applyModification(naca2412, "thickness_scale", { thicknessFactor: 1.5 });

		const modifiedProps = computeGeometryProperties(modified.coordinates!);
		expect(modifiedProps.maxThickness > originalProps.maxThickness).toBe(true);
	});

	test("applies camber_scale modification", () => {
		const naca2412 = generateNACA4("2412");
		const originalProps = computeGeometryProperties(naca2412.coordinates!);

		const { airfoil: modified } = applyModification(naca2412, "camber_scale", { camberFactor: 2.0 });

		const modifiedProps = computeGeometryProperties(modified.coordinates!);
		expect(modifiedProps.maxCamber > originalProps.maxCamber).toBe(true);
	});

	test("applies flap_deflection modification", () => {
		const naca2412 = generateNACA4("2412");
		const coords = naca2412.coordinates!;

		// Find TE index on the flap region
		const teIndex = coords.x.findIndex((x) => x >= 0.99);
		const origTEY = coords.y[teIndex];

		const { airfoil: modified } = applyModification(naca2412, "flap_deflection", {
			flapDeflection: 10,
			flapHingeX: 0.75,
			flapHingeY: 0,
		});

		const newTEY = modified.coordinates!.y[teIndex];
		expect(newTEY < origTEY).toBe(true);
	});

	test("rejects non-positive thickness scale factor", () => {
		const naca2412 = generateNACA4("2412");
		expect(() =>
			applyModification(naca2412, "thickness_scale", { thicknessFactor: 0 }),
		).toThrow();
		expect(() =>
			applyModification(naca2412, "thickness_scale", { thicknessFactor: -1 }),
		).toThrow();
	});

	test("rejects non-positive thickness_set target", () => {
		const naca2412 = generateNACA4("2412");
		expect(() =>
			applyModification(naca2412, "thickness_set", { targetThickness: 0 }),
		).toThrow();
		expect(() =>
			applyModification(naca2412, "thickness_set", { targetThickness: -0.05 }),
		).toThrow();
	});

	test("rejects non-positive LE radius", () => {
		const naca2412 = generateNACA4("2412");
		expect(() =>
			applyModification(naca2412, "le_radius", { leRadius: -0.01 }),
		).toThrow();
		expect(() =>
			applyModification(naca2412, "le_radius", { leRadius: 0 }),
		).toThrow();
	});

	test("rejects flap hinge outside [0,1]", () => {
		const naca2412 = generateNACA4("2412");
		expect(() =>
			applyModification(naca2412, "flap_deflection", { flapHingeX: 1.5, flapDeflection: 10 }),
		).toThrow();
		expect(() =>
			applyModification(naca2412, "flap_deflection", { flapHingeX: -0.2, flapDeflection: 10 }),
		).toThrow();
	});
});

// =============================================================================
// Non-finite Parameter Rejection Tests
// =============================================================================

describe("applyModification rejects non-finite values", () => {
	const af = () => generateNACA4("2412");

	test("thickness_scale rejects NaN and ±Infinity", () => {
		expect(() => applyModification(af(), "thickness_scale", { thicknessFactor: NaN })).toThrow();
		expect(() => applyModification(af(), "thickness_scale", { thicknessFactor: Infinity })).toThrow();
		expect(() => applyModification(af(), "thickness_scale", { thicknessFactor: -Infinity })).toThrow();
	});

	test("thickness_set rejects NaN and ±Infinity", () => {
		expect(() => applyModification(af(), "thickness_set", { targetThickness: NaN })).toThrow();
		expect(() => applyModification(af(), "thickness_set", { targetThickness: Infinity })).toThrow();
	});

	test("camber_scale rejects NaN and ±Infinity", () => {
		expect(() => applyModification(af(), "camber_scale", { camberFactor: NaN })).toThrow();
		expect(() => applyModification(af(), "camber_scale", { camberFactor: Infinity })).toThrow();
		expect(() => applyModification(af(), "camber_scale", { camberFactor: -Infinity })).toThrow();
	});

	test("camber_set rejects NaN and ±Infinity", () => {
		expect(() => applyModification(af(), "camber_set", { targetCamber: NaN })).toThrow();
		expect(() => applyModification(af(), "camber_set", { targetCamber: Infinity })).toThrow();
		expect(() => applyModification(af(), "camber_set", { targetCamber: -Infinity })).toThrow();
	});

	test("te_gap rejects non-finite gap and blend", () => {
		expect(() => applyModification(af(), "te_gap", { teGap: NaN })).toThrow();
		expect(() => applyModification(af(), "te_gap", { teGap: Infinity })).toThrow();
		expect(() => applyModification(af(), "te_gap", { teGap: -Infinity })).toThrow();
		expect(() => applyModification(af(), "te_gap", { teBlend: NaN })).toThrow();
	});

	test("rotate rejects NaN and ±Infinity", () => {
		expect(() => applyModification(af(), "rotate", { rotateAngle: NaN })).toThrow();
		expect(() => applyModification(af(), "rotate", { rotateAngle: Infinity })).toThrow();
		expect(() => applyModification(af(), "rotate", { rotateAngle: -Infinity })).toThrow();
	});

	test("le_radius rejects non-finite radius and blend", () => {
		expect(() => applyModification(af(), "le_radius", { leRadius: NaN })).toThrow();
		expect(() => applyModification(af(), "le_radius", { leRadius: Infinity })).toThrow();
		expect(() => applyModification(af(), "le_radius", { leBlend: NaN })).toThrow();
	});

	test("flap_deflection rejects non-finite hinge, hingeY and deflection", () => {
		expect(() => applyModification(af(), "flap_deflection", { flapHingeX: NaN, flapDeflection: 10 })).toThrow();
		expect(() => applyModification(af(), "flap_deflection", { flapHingeY: NaN, flapDeflection: 10 })).toThrow();
		expect(() => applyModification(af(), "flap_deflection", { flapDeflection: NaN })).toThrow();
		expect(() => applyModification(af(), "flap_deflection", { flapDeflection: Infinity })).toThrow();
	});

	test("translate rejects NaN offsets", () => {
		expect(() => applyModification(af(), "translate", { translateX: NaN })).toThrow();
		expect(() => applyModification(af(), "translate", { translateY: NaN })).toThrow();
	});

	test("scale rejects NaN factor", () => {
		expect(() => applyModification(af(), "scale", { scaleFactor: NaN })).toThrow();
		expect(() => applyModification(af(), "scale", { scaleFactor: Infinity })).toThrow();
	});

	test("repanel rejects non-finite panel count", () => {
		expect(() => applyModification(af(), "repanel", { numPanels: NaN })).toThrow();
		expect(() => applyModification(af(), "repanel", { numPanels: Infinity })).toThrow();
	});
});

describe("applyModification preserves legitimate finite zero/negative values", () => {
	test("camber_scale accepts zero and negative factors (mirror)", () => {
		expect(() => applyModification(generateNACA4("2412"), "camber_scale", { camberFactor: -1 })).not.toThrow();
		expect(() => applyModification(generateNACA4("2412"), "camber_scale", { camberFactor: 0 })).not.toThrow();
	});

	test("camber_set accepts zero and negative targets", () => {
		expect(() => applyModification(generateNACA4("2412"), "camber_set", { targetCamber: -0.02 })).not.toThrow();
		expect(() => applyModification(generateNACA4("2412"), "camber_set", { targetCamber: 0 })).not.toThrow();
	});

	test("te_gap accepts zero and negative gaps", () => {
		expect(() => applyModification(generateNACA4("2412"), "te_gap", { teGap: 0 })).not.toThrow();
		expect(() => applyModification(generateNACA4("2412"), "te_gap", { teGap: -0.005 })).not.toThrow();
	});

	test("rotate accepts negative angles", () => {
		expect(() => applyModification(generateNACA4("2412"), "rotate", { rotateAngle: -10 })).not.toThrow();
	});
});

// =============================================================================
// Airfoil Blending Tests
// =============================================================================

describe("blendAirfoils", () => {
	test("blends two symmetric airfoils", () => {
		const naca0012 = generateNACA4("0012");
		const naca0015 = generateNACA4("0015");

		const blended = blendAirfoils(naca0012, naca0015, 0.5);

		expect(blended).not.toBeNull();
		expect(blended!.name).toContain("Blend");

		// Blended thickness should be between 12% and 15%
		const props = computeGeometryProperties(blended!.coordinates!);
		expect(props.maxThickness).toBeGreaterThan(0.12);
		expect(props.maxThickness).toBeLessThan(0.15);
	});

	test("weight=0 returns first airfoil characteristics", () => {
		const naca0012 = generateNACA4("0012");
		const naca0018 = generateNACA4("0018");

		const blended = blendAirfoils(naca0012, naca0018, 0);

		expect(blended).not.toBeNull();
		const props = computeGeometryProperties(blended!.coordinates!);
		// Should be very close to 12%
		expect(props.maxThickness).toBeCloseTo(0.12, 2);
	});

	test("weight=1 returns second airfoil characteristics", () => {
		const naca0012 = generateNACA4("0012");
		const naca0018 = generateNACA4("0018");

		const blended = blendAirfoils(naca0012, naca0018, 1);

		expect(blended).not.toBeNull();
		const props = computeGeometryProperties(blended!.coordinates!);
		// Should be very close to 18%
		expect(props.maxThickness).toBeCloseTo(0.18, 2);
	});

	test("blends symmetric and cambered airfoil", () => {
		const naca0012 = generateNACA4("0012");
		const naca4412 = generateNACA4("4412");

		const blended = blendAirfoils(naca0012, naca4412, 0.5);

		expect(blended).not.toBeNull();
		const props = computeGeometryProperties(blended!.coordinates!);
		// Should have some camber (between 0% and 4%)
		expect(props.maxCamber).toBeGreaterThan(0.01);
		expect(props.maxCamber).toBeLessThan(0.04);
	});

	test("returns null for airfoils with missing coordinates", () => {
		const withCoords = generateNACA4("0012");
		const withoutCoords = { id: "test", name: "test", source: "custom" as const };

		const result = blendAirfoils(withCoords, withoutCoords, 0.5);
		expect(result).toBeNull();
	});

	test("generates correct name format", () => {
		const a1 = generateNACA4("0012");
		const a2 = generateNACA4("2412");

		const blended = blendAirfoils(a1, a2, 0.3);

		expect(blended).not.toBeNull();
		expect(blended!.name).toContain("70/30");
	});
});

// =============================================================================
// Hinge Moment
// =============================================================================

describe("computeHingeMoment", () => {
	test("constant ΔCp over the flap gives Ch = k/2 (analytic check)", () => {
		// ΔCp = Cp_lower - Cp_upper = 2 everywhere; hinge at 0.5c -> Ch = k/2 = 1.0
		const cp: CpDistribution = {
			x: [0, 0.25, 0.5, 0.75, 1.0],
			cpUpper: [-1, -1, -1, -1, -1],
			cpLower: [1, 1, 1, 1, 1],
			alpha: 0,
			Re: 1e6,
		};
		const hm = computeHingeMoment(cp, 0.5);
		expect(hm.hingeX).toBe(0.5);
		expect(hm.flapChord).toBeCloseTo(0.5);
		expect(hm.Ch).toBeCloseTo(1.0, 6);
		// load = ΔCp·(x - hinge): zero at the hinge, ΔCp·c_f at the TE
		expect(hm.x).toEqual([0.5, 0.75, 1.0]);
		expect(hm.load[0]).toBeCloseTo(0);
		expect(hm.load[2]).toBeCloseTo(2 * 0.5);
	});

	test("no net load yields zero hinge moment", () => {
		const cp: CpDistribution = {
			x: [0, 0.5, 1.0],
			cpUpper: [0, 0, 0],
			cpLower: [0, 0, 0],
			alpha: 0,
			Re: 1e6,
		};
		expect(computeHingeMoment(cp, 0.75).Ch).toBe(0);
	});
});
