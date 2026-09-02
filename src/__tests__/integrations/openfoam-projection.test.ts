import { describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import { airfoilProjectionAnchors } from "../../integrations/openfoam/service";

describe("OpenFOAM projection anchors", () => {
	test("centers a finite-thickness symmetric trailing edge", () => {
		const coordinates = generateNACA4("0012").coordinates!;
		const anchors = airfoilProjectionAnchors(coordinates.x, coordinates.y);
		expect(anchors.xTrail).toBeCloseTo(1, 12);
		expect(anchors.zTrail).toBeCloseTo(0, 12);
	});

	test("uses the midpoint of all tied aft-most points", () => {
		const anchors = airfoilProjectionAnchors(
			[1, 0.5, 0, 0.5, 1],
			[0.02, 0.1, 0, -0.1, -0.01],
		);
		expect(anchors.zTrail).toBeCloseTo(0.005, 12);
	});

	test("preserves the actual centerline of translated trailing edges", () => {
		const anchors = airfoilProjectionAnchors(
			[1, 0.5, 0, 0.5, 1],
			[0.03, 0.11, 0.01, -0.09, 0],
		);
		expect(anchors.zTrail).toBeCloseTo(0.015, 12);
	});
});
