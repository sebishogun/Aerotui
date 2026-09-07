import { describe, expect, test } from "bun:test";
import { evaluateSteadyConvergence } from "../../../integrations/cfd/convergence";
import {
	createOpenFoamResidualTracker,
	createOpenFoamResidualHistoryTracker,
	parseForceCoeffText,
	updateOpenFoamResiduals,
} from "../../../integrations/openfoam/parser";

const policy = {
	minimumSamples: 3,
	windowSamples: 3,
	residualLimits: { p: 1e-5, U: 1e-5 },
	maximumWindowSpan: { CL: 1e-3, CD: 1e-4, CM: 1e-3 },
} as const;

describe("steady CFD convergence", () => {
	test("a completed process with drifting forces is unconverged", () => {
		const result = evaluateSteadyConvergence(
			{
				completed: true,
				residuals: { p: 1e-7, U: 1e-7 },
				CL: new Float64Array([0.1, 0.2, 0.3]),
				CD: new Float64Array([0.01, 0.011, 0.012]),
				CM: new Float64Array([0, 0, 0]),
			},
			policy,
		);

		expect(result.state).toBe("unconverged");
		expect(result.reasons).toContain("CL rolling-window span exceeded 0.001");
	});

	test("missing residual evidence is indeterminate, never converged", () => {
		const result = evaluateSteadyConvergence(
			{
				completed: true,
				residuals: {},
				CL: new Float64Array([0.1, 0.1, 0.1]),
				CD: new Float64Array([0.01, 0.01, 0.01]),
				CM: new Float64Array([0, 0, 0]),
			},
			policy,
		);

		expect(result.state).toBe("indeterminate");
		expect(result.reasons).toEqual(["missing p residual", "missing U residual"]);
	});

	test("passes only when every residual and rolling span passes", () => {
		const result = evaluateSteadyConvergence(
			{
				completed: true,
				residuals: { p: 1e-7, U: 2e-7 },
				CL: new Float64Array([0.1, 0.1001, 0.1002]),
				CD: new Float64Array([0.01, 0.01001, 0.01002]),
				CM: new Float64Array([-0.02, -0.0199, -0.0198]),
			},
			policy,
		);

		expect(result.state).toBe("converged");
		expect(result.reasons).toEqual([]);
		expect(result.forceWindowSamples).toBe(3);
	});

	test("an incomplete process is unconverged even when evidence is missing", () => {
		const result = evaluateSteadyConvergence(
			{
				completed: false,
				residuals: {},
				CL: new Float64Array(),
				CD: new Float64Array(),
				CM: new Float64Array(),
			},
			policy,
		);

		expect(result.state).toBe("unconverged");
		expect(result.reasons[0]).toBe("process did not complete");
	});

	test("rejects non-finite evidence and policy values", () => {
		expect(() =>
			evaluateSteadyConvergence(
				{
					completed: true,
					residuals: { p: Number.NaN, U: 1e-7 },
					CL: new Float64Array([0.1, 0.1, 0.1]),
					CD: new Float64Array([0.01, 0.01, 0.01]),
					CM: new Float64Array([0, 0, 0]),
				},
				policy,
			),
		).toThrow(/finite/);

		expect(() =>
			evaluateSteadyConvergence(
				{
					completed: true,
					residuals: { p: 1e-7, U: 1e-7 },
					CL: new Float64Array([0.1, Number.POSITIVE_INFINITY, 0.1]),
					CD: new Float64Array([0.01, 0.01, 0.01]),
					CM: new Float64Array([0, 0, 0]),
				},
				policy,
			),
		).toThrow(/finite/);

		expect(() =>
			evaluateSteadyConvergence(
				{
					completed: true,
					residuals: { p: 1e-7, U: 1e-7 },
					CL: new Float64Array([0.1, 0.1, 0.1]),
					CD: new Float64Array([0.01, 0.01, 0.01]),
					CM: new Float64Array([0, 0, 0]),
				},
				{ ...policy, residualLimits: { p: Number.POSITIVE_INFINITY, U: 1e-5 } },
			),
		).toThrow(/finite/);
	});
});

describe("OpenFOAM residual tracking", () => {
	test("retains a bounded ordered tail including the final solve, without postprocessing gaps", () => {
		const history = createOpenFoamResidualHistoryTracker(2);
		for (const n of [1, 2, 3]) {
			history.push(`Time = ${n}s`);
			history.push(`Solving for p, Initial residual = ${n}e-5, Final residual = 1e-9`);
		}
		history.push("Time = 3s"); history.push("y+ : min = 1, max = 2, average = 1.5");
		expect(history.finish()).toEqual([{ iteration: 2, residuals: { p: 2e-5 } }, { iteration: 3, residuals: { p: 3e-5 } }]);
		expect(history.finish()).toHaveLength(2);
	});
	test("keeps the worst corrector and the actual thermal/turbulence residuals", () => {
		const tracker = createOpenFoamResidualTracker();
		for (const line of ["Time = 2000s", "Solving for p, Initial residual = 4e-5, Final residual = 1e-8",
			"Solving for p, Initial residual = 2e-7, Final residual = 1e-9", "Solving for h, Initial residual = 1e-6, Final residual = 1e-9",
			"Solving for k, Initial residual = 1.56e-4, Final residual = 1e-8", "Solving for omega, Initial residual = 2e-6, Final residual = 1e-9"]) updateOpenFoamResiduals(tracker, line);
		expect(tracker.residuals).toEqual({ p: 4e-5, h: 1e-6, k: 1.56e-4, omega: 2e-6 });
	});
	test("keeps the worst final velocity component and resets at a new iteration", () => {
		const tracker = createOpenFoamResidualTracker();
		updateOpenFoamResiduals(tracker, "Time = 2000");
		updateOpenFoamResiduals(
			tracker,
			"smoothSolver:  Solving for Ux, Initial residual = 1.05e-05, Final residual = 2e-08, No Iterations 2",
		);
		updateOpenFoamResiduals(
			tracker,
			"smoothSolver:  Solving for Uz, Initial residual = 6.65e-03, Final residual = 4e-08, No Iterations 2",
		);
		updateOpenFoamResiduals(
			tracker,
			"GAMG:  Solving for p, Initial residual = 9.16e-04, Final residual = 1e-06, No Iterations 2",
		);
		expect(tracker.residuals).toEqual({ U: 6.65e-3, p: 9.16e-4 });

		updateOpenFoamResiduals(tracker, "Time = 2001");
		updateOpenFoamResiduals(
			tracker,
			"smoothSolver: Solving for Ux, Initial residual = 2e-06, Final residual = 1e-08, No Iterations 1",
		);
		updateOpenFoamResiduals(
			tracker,
			"smoothSolver: Solving for Uy, Initial residual = 3e-06, Final residual = 1e-08, No Iterations 1",
		);
		updateOpenFoamResiduals(
			tracker,
			"smoothSolver: Solving for Uz, Initial residual = 1e-06, Final residual = 1e-08, No Iterations 1",
		);
		expect(tracker.residuals).toEqual({ U: 3e-6 });
	});
});

describe("OpenFOAM force parsing", () => {
	test("rejects Infinity rather than returning a coefficient", () => {
		expect(() => parseForceCoeffText("1 0.0 Infinity 0.1 0 0\n")).toThrow(
			/malformed output: non-finite force coefficient/,
		);
	});
});
