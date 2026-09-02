import { describe, expect, test } from "bun:test";
import {
	OPENFOAM_TUTORIAL_CONTRACT,
	deriveOpenFOAMTutorialConditions,
} from "../../../integrations/cfd/openfoam/physical-contract";

describe("OpenFOAM tutorial physical contract", () => {
	test("reports the actual low-Mach compressible formulation", () => {
		expect(OPENFOAM_TUTORIAL_CONTRACT.formulation).toBe("compressible-low-mach");
		expect(OPENFOAM_TUTORIAL_CONTRACT.thermo).toBe("perfect-gas");
		expect(OPENFOAM_TUTORIAL_CONTRACT.energyEquation).toBe(true);
		const result = deriveOpenFOAMTutorialConditions(50, 298);
		expect(result.actualMach).toBeGreaterThan(0.13);
		expect(result.actualMach).toBeLessThan(0.16);
	});

	test("keeps Mach zero only as the tutorial request sentinel", () => {
		expect(OPENFOAM_TUTORIAL_CONTRACT.requestMach).toBe("zero-sentinel");
		expect(OPENFOAM_TUTORIAL_CONTRACT.qualification).toBe("diagnostic-only");
		expect(Object.isFrozen(OPENFOAM_TUTORIAL_CONTRACT)).toBe(true);
	});

	test("rejects invalid speed and temperature", () => {
		for (const [speed, temperature] of [
			[0, 298],
			[Number.NaN, 298],
			[50, 0],
			[50, Number.POSITIVE_INFINITY],
		]) {
			expect(() => deriveOpenFOAMTutorialConditions(speed, temperature)).toThrow(/finite and > 0/);
		}
	});
});
