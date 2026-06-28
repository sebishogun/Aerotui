/**
 * CFD arbitrary-airfoil hardening — validateAirfoilForCfd rejects degenerate
 * profiles up front so the OpenFOAM mesh step gets a clear error instead of a
 * cryptic blockMesh/snappyHexMesh crash.
 */

import { describe, expect, test } from "bun:test";
import { validateAirfoilForCfd } from "../../integrations/openfoam/service";
import { generateNACA4 } from "../../core/airfoil";

describe("validateAirfoilForCfd", () => {
	test("accepts a real NACA profile", () => {
		const af = generateNACA4("2412");
		const { x, y } = af.coordinates!;
		expect(validateAirfoilForCfd(x, y)).toBeNull();
	});

	test("rejects mismatched array lengths", () => {
		expect(validateAirfoilForCfd([0, 1, 2], [0, 1])).toMatch(/length/);
	});

	test("rejects too few points", () => {
		const x = [0, 0.5, 1];
		const y = [0, 0.1, 0];
		expect(validateAirfoilForCfd(x, y)).toMatch(/too few/);
	});

	test("rejects non-finite coordinates", () => {
		const x = [0, 0.2, 0.4, 0.6, 0.8, 1, 0.5, 0.3];
		const y = [0, 0.1, 0.12, 0.1, 0.05, 0, Number.NaN, -0.05];
		expect(validateAirfoilForCfd(x, y)).toMatch(/non-finite/);
	});

	test("rejects zero chord (all x equal)", () => {
		const x = new Array(10).fill(0.5);
		const y = [0, 0.1, 0.2, 0.15, 0.1, 0, -0.05, -0.1, -0.05, 0];
		expect(validateAirfoilForCfd(x, y)).toMatch(/chord/);
	});

	test("rejects zero thickness (all y equal)", () => {
		const x = [0, 0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1, 0.5, 0.3];
		const y = new Array(10).fill(0);
		expect(validateAirfoilForCfd(x, y)).toMatch(/thickness/);
	});
});
