import { describe, expect, test } from "bun:test";
import { computeFlightConditions, standardAtmosphere } from "../../core/atmosphere";

describe("ISO 2533 Standard Atmosphere", () => {
	test("matches exact ISO 2533 sea-level reference values", () => {
		const sl = standardAtmosphere(0);
		expect(sl.temperatureK).toBeCloseTo(288.15, 6);
		expect(sl.temperatureC).toBeCloseTo(15.0, 6);
		expect(sl.pressurePa).toBeCloseTo(101_325, 2);
		expect(sl.densityKgM3).toBeCloseTo(1.225, 4);
		expect(sl.densityRatio).toBeCloseTo(1.0, 4);
		expect(sl.speedOfSoundMs).toBeCloseTo(340.294, 2);
		expect(sl.dynamicViscosityPaS).toBeCloseTo(1.7894e-5, 8);
		expect(sl.kinematicViscosityM2S).toBeCloseTo(1.4607e-5, 8);
	});

	test("matches ISO 2533 tropopause (11 km) and stratosphere (20 km) reference values", () => {
		// At geometric altitude ~11,019 m, geopotential altitude is 11,000 m
		const trop = standardAtmosphere(11_019);
		expect(trop.geopotentialAltitudeM).toBeCloseTo(11_000, 0);
		expect(trop.temperatureK).toBeCloseTo(216.65, 2);
		expect(trop.pressurePa).toBeCloseTo(22_632, -1);
		expect(trop.densityKgM3).toBeCloseTo(0.3639, 3);
		expect(trop.speedOfSoundMs).toBeCloseTo(295.07, 1);

		// At geometric altitude ~20,063 m, geopotential altitude is 20,000 m
		const strat = standardAtmosphere(20_063);
		expect(strat.geopotentialAltitudeM).toBeCloseTo(20_000, 0);
		expect(strat.temperatureK).toBeCloseTo(216.65, 2);
		expect(strat.pressurePa).toBeCloseTo(5_474.9, 0);
		expect(strat.densityKgM3).toBeCloseTo(0.08803, 4);
	});

	test("applies ISA temperature offset (hot/cold day) while preserving pressure", () => {
		const std = standardAtmosphere(1_000, 0);
		const hot = standardAtmosphere(1_000, 15);
		expect(hot.pressurePa).toBeCloseTo(std.pressurePa, 6);
		expect(hot.temperatureK).toBeCloseTo(std.temperatureK + 15, 6);
		expect(hot.densityKgM3).toBeLessThan(std.densityKgM3);
		expect(hot.speedOfSoundMs).toBeGreaterThan(std.speedOfSoundMs);
	});

	test("computes Mach, dynamic pressure, EAS, and Reynolds number consistently", () => {
		const fc = computeFlightConditions({
			altitudeM: 10_000,
			airspeedMs: 250,
			chordM: 3.0,
		});
		expect(fc.mach).toBeCloseTo(250 / fc.atmosphere.speedOfSoundMs, 6);
		expect(fc.mach).toBeGreaterThan(0.82);
		expect(fc.mach).toBeLessThan(0.85);
		expect(fc.dynamicPressurePa).toBeCloseTo(0.5 * fc.atmosphere.densityKgM3 * 250 * 250, 4);
		expect(fc.equivalentAirspeedMs).toBeCloseTo(250 * Math.sqrt(fc.atmosphere.densityRatio), 6);
		expect(fc.reynoldsNumber).not.toBeNull();
		expect(fc.reynoldsNumber!).toBeCloseTo(
			(fc.atmosphere.densityKgM3 * 250 * 3.0) / fc.atmosphere.dynamicViscosityPaS,
			0,
		);
	});

	test("validates input bounds", () => {
		expect(() => standardAtmosphere(-5_000)).toThrow(/altitudeM/);
		expect(() => standardAtmosphere(100_000)).toThrow(/altitudeM/);
		expect(() => standardAtmosphere(0, 100)).toThrow(/deltaTempK/);
		expect(() => computeFlightConditions({ airspeedMs: 0 })).toThrow(/airspeedMs/);
		expect(() => computeFlightConditions({ airspeedMs: 50, chordM: -1 })).toThrow(/chordM/);
	});
});
