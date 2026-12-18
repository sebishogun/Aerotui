import { describe, expect, test } from "bun:test";
import {
	analyzeMissionPerformance,
	formatMissionReport,
} from "../../analysis/mission-performance";
import { standardAtmosphere } from "../../core/atmosphere";

describe("Mission Performance & Breguet Range/Endurance Analyzer", () => {
	test("electric UAV matches exact closed-form constant-weight range and endurance", async () => {
		const m = 10;
		const W = m * 9.80665;
		const S = 1.0;
		const AR = 10;
		const e = 0.85;
		const cd0 = 0.02;
		const batKg = 3.0;
		const eSpec = 200; // Wh/kg -> 600 Wh
		const usable = 0.8; // 480 Wh = 1,728,000 J
		const etaP = 0.8;
		const etaM = 0.9; // etaTotal = 0.72

		const report = await analyzeMissionPerformance({
			aircraft: {
				takeoffMassKg: m,
				wingAreaM2: S,
				aspectRatio: AR,
				cd0,
				oswaldEfficiency: e,
				clMax: 1.5,
			},
			propulsion: {
				type: "electric",
				batteryMassKg: batKg,
				specificEnergyWhKg: eSpec,
				usableFraction: usable,
				propellerEfficiency: etaP,
				motorEfficiency: etaM,
				maxPowerW: 1000,
			},
			altitudeM: 0,
		});

		const K = 1 / (Math.PI * AR * e);
		const expectedLdMax = 1 / (2 * Math.sqrt(K * cd0));
		const expectedRangeKm = ((etaP * etaM * 480 * 3600) / W) * expectedLdMax / 1000;
		const clMp = Math.sqrt((3 * cd0) / K);
		const rho = standardAtmosphere(0).densityKgM3;
		const vBe = Math.sqrt((2 * W) / (rho * S * clMp));
		const pMin = 0.5 * rho * vBe * vBe * vBe * S * (cd0 + K * clMp * clMp);
		const expectedEndurHr = (etaP * etaM * 480) / pMin;

		expect(report.polar.ldMax).toBeCloseTo(expectedLdMax, 1);
		expect(report.mission.bestRangeKm).toBeCloseTo(expectedRangeKm, 1);
		expect(report.mission.bestEnduranceHr).toBeCloseTo(expectedEndurHr, 2);
		expect(report.aircraft.landingMassKg).toBe(m);
		expect(report.speeds.bestEnduranceSpeedMs).toBeLessThan(report.speeds.bestRangeSpeedMs);
		expect(report.climb).not.toBeNull();
		expect(report.climb!.maxRateOfClimbMs).toBeGreaterThan(2);
		expect(report.climb!.serviceCeilingM!).toBeGreaterThan(4000);
	});

	test("propeller GA aircraft matches textbook Breguet logarithmic range and endurance", async () => {
		const m0 = 1150;
		const fuel = 180;
		const m1 = m0 - fuel;
		const S = 16.2;
		const AR = 7.4;
		const e = 0.8;
		const cd0 = 0.028;
		const etaP = 0.82;
		const bsfc = 0.25; // kg/(kW*h)

		const report = await analyzeMissionPerformance({
			aircraft: {
				takeoffMassKg: m0,
				wingAreaM2: S,
				aspectRatio: AR,
				cd0,
				oswaldEfficiency: e,
				clMax: 1.5,
			},
			propulsion: {
				type: "propeller",
				fuelMassKg: fuel,
				propellerEfficiency: etaP,
				bsfcKgPerKwh: bsfc,
				maxPowerW: 134_000,
			},
			altitudeM: 2500,
		});

		const K = 1 / (Math.PI * AR * e);
		const ldMax = 1 / (2 * Math.sqrt(K * cd0));
		const cpPerM = (bsfc / 3.6e6) * 9.80665;
		const expectedRangeKm = ((etaP / cpPerM) * ldMax * Math.log(m0 / m1)) / 1000;

		expect(report.mission.bestRangeKm).toBeCloseTo(expectedRangeKm, 0);
		expect(report.aircraft.landingMassKg).toBeCloseTo(m1, 2);
		expect(report.mission.bestEnduranceHr).toBeGreaterThan(4);
		expect(report.climb!.serviceCeilingM!).toBeGreaterThan(3500);
	});

	test("jet aircraft flies best range faster than best endurance (V_br > V_be = V_bg)", async () => {
		const report = await analyzeMissionPerformance({
			aircraft: {
				takeoffMassKg: 4500,
				wingAreaM2: 23.4,
				aspectRatio: 9.0,
				cd0: 0.022,
				oswaldEfficiency: 0.84,
				clMax: 1.4,
			},
			propulsion: {
				type: "jet",
				fuelMassKg: 1200,
				tsfcPerHr: 0.58,
				maxThrustN: 16_000,
			},
			altitudeM: 10_000,
		});

		// For a jet, V_be = V_bg (at L/D_max) and V_br = 3^(1/4) * V_bg ~ 1.316 * V_bg
		expect(report.speeds.bestEnduranceSpeedMs).toBeCloseTo(report.speeds.bestGlideSpeedMs, 2);
		expect(report.speeds.bestRangeSpeedMs / report.speeds.bestGlideSpeedMs).toBeCloseTo(
			Math.pow(3, 0.25),
			2,
		);
		expect(report.mission.bestRangeKm).toBeGreaterThan(1500);
		expect(report.mission.bestEnduranceHr).toBeGreaterThan(3);
		expect(report.climb!.serviceCeilingM!).toBeGreaterThan(10_000);
	});

	test("couples live 3D NACA 2412 Lifting-Line wing polar and renders formatted ASCII report", async () => {
		const report = await analyzeMissionPerformance({
			aircraft: {
				takeoffMassKg: 12,
				parasiteDragDeltaCd0: 0.012,
				wing: {
					span: 3.4,
					aspectRatio: 11,
					taperRatio: 0.55,
					twistDeg: -2,
					airfoil: "NACA 2412",
					engine: "analytical",
				},
			},
			propulsion: {
				type: "electric",
				batteryMassKg: 3.5,
				maxPowerW: 1200,
			},
			altitudeM: 500,
		});

		expect(report.polar.source).toContain("wing-llt");
		expect(report.polar.source).toContain("NACA 2412");
		expect(report.polar.ldMax).toBeGreaterThan(14);
		expect(report.mission.bestRangeKm).toBeGreaterThan(40);
		expect(report.envelope.length).toBe(21);

		const text = formatMissionReport(report);
		expect(text).toContain("Mission Performance & Breguet Analysis");
		expect(text).toContain("Power curve");
		expect(text).toContain("Climb & Ceiling");
	});

	test("validates bounds and honors AbortSignal", async () => {
		await expect(
			analyzeMissionPerformance({
				aircraft: { takeoffMassKg: -5, wingAreaM2: 10, aspectRatio: 8 },
				propulsion: { type: "electric", batteryMassKg: 1 },
			}),
		).rejects.toThrow(/takeoffMassKg/);

		const controller = new AbortController();
		controller.abort(new Error("mission cancelled"));
		await expect(
			analyzeMissionPerformance({
				aircraft: { takeoffMassKg: 10, wingAreaM2: 1, aspectRatio: 10 },
				propulsion: { type: "electric", batteryMassKg: 2 },
				signal: controller.signal,
			}),
		).rejects.toThrow(/mission cancelled/);
	});
});
