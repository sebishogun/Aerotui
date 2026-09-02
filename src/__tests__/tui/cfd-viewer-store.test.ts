import { beforeEach, describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import type { FoamResult } from "../../integrations/openfoam/service";
import { selectAirfoil, setReynolds } from "../../tui/stores/appStore";
import {
	beginCfdRun,
	cancelCfdRun,
	cfdResult,
	cfdResultProvenance,
	finishCfdRun,
	invalidateCfdResult,
	setCfdAlpha,
	setCfdSolvedResult,
} from "../../tui/stores/cfdViewerStore";

const result: FoamResult = {
	Cl: 0.8,
	Cd: 0.02,
	Cm: -0.04,
	iterations: 400,
	completed: true,
	convergence: {
		state: "converged",
		residuals: { p: 1e-7, U: 1e-7 },
		forceWindowSamples: 100,
		windowSpan: { CL: 0, CD: 0, CM: 0 },
		reasons: [],
	},
	metadata: {
		requestedMach: 0,
		speedMps: 50,
		temperatureK: 298,
		speedOfSoundMps: 346,
		actualMach: 50 / 346,
		densityConvention: "force-reference",
		referenceDensityKgPerM3: 1.2,
		dynamicViscosityPaS: 6e-5,
		turbulenceModel: "kOmegaSST",
		wallTreatment: "tutorial-wall-functions",
		templateContractId: "openfoam-foundation-aerofoil-tutorial-v1",
	},
	caseDir: "/tmp/case",
	history: [],
};

const provenance = () => ({
	airfoil: generateNACA4("2412"),
	alpha: 5,
	Re: 1e6,
	speed: 50,
	iterations: 2000,
	turbulenceModel: "kOmegaSST" as const,
	turbulenceIntensity: 5,
	turbSchemeOrder: "first" as const,
	relaxU: 0.7,
	relaxP: 0.3,
	residualTarget: 0,
});

beforeEach(() => {
	setReynolds(1e6);
	invalidateCfdResult();
	cancelCfdRun();
	setCfdAlpha(5);
});

describe("CFD result ownership", () => {
	test("stores the immutable conditions that produced a result", () => {
		const solved = provenance();
		setCfdSolvedResult(result, solved);
		solved.airfoil.name = "mutated";

		expect(cfdResult()).toEqual(result);
		expect(cfdResultProvenance()?.airfoil.name).toBe("NACA 2412");
		expect(cfdResultProvenance()?.Re).toBe(1e6);
	});

	test("changing a solved condition invalidates result and provenance", () => {
		setCfdSolvedResult(result, provenance());
		setCfdAlpha(5.5);

		expect(cfdResult()).toBeNull();
		expect(cfdResultProvenance()).toBeNull();
	});

	test("airfoil and Reynolds mutations invalidate output and cancel active work", () => {
		setCfdSolvedResult(result, provenance());
		const airfoilRun = beginCfdRun();
		selectAirfoil(generateNACA4("0012"));

		expect(cfdResult()).toBeNull();
		expect(airfoilRun.signal.aborted).toBe(true);

		setCfdSolvedResult(result, provenance());
		const reynoldsRun = beginCfdRun();
		setReynolds(2e6);

		expect(cfdResultProvenance()).toBeNull();
		expect(reynoldsRun.signal.aborted).toBe(true);
	});
});

describe("CFD cancellation", () => {
	test("cancels the active controller once", () => {
		const controller = beginCfdRun();
		expect(controller.signal.aborted).toBe(false);
		expect(cancelCfdRun()).toBe(true);
		expect(controller.signal.aborted).toBe(true);
		expect(cancelCfdRun()).toBe(false);
	});

	test("finishing an old run does not clear a newer controller", () => {
		const oldRun = beginCfdRun();
		const newRun = beginCfdRun();
		finishCfdRun(oldRun);

		expect(cancelCfdRun()).toBe(true);
		expect(newRun.signal.aborted).toBe(true);
	});
});
