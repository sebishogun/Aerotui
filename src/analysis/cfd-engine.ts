/** Explicit section-CFD adapter. Ordinary automatic analysis never imports this. */
import { kulfanToCoordinates } from "../core/airfoil";
import type { AeroResult, Airfoil, AnalysisConfig, CfdEngineType, FlowConditions, Polar, SweepVar } from "../core/types";
import { OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } from "../integrations/cfd/convergence";
import { CfdError } from "../integrations/cfd/errors";
import { inspectCfdSupport, runCfd, runOpenFoamTutorialCfd, selectCfdBackend, selectOpenFoamTutorialBackend } from "../integrations/cfd/orchestrator";
import { createCfdResultStore } from "../integrations/cfd/result-store";
import { SU2_LOW_SPEED_STEADY_PRESET } from "../integrations/cfd/su2/presets";
import { createCfdRequest, type CfdRequestInput } from "../integrations/cfd/types";

type Config = AnalysisConfig & { engine: CfdEngineType };

function unsupported(message: string, backend: CfdEngineType): never {
	throw new CfdError("unsupported-request", message, { backend, retryable: false });
}
function scalar(value: number | number[], name: string, backend: CfdEngineType): number {
	if (Array.isArray(value)) {
		if (value.length !== 1) unsupported(`Single-point CFD requires exactly one ${name}`, backend);
		return value[0];
	}
	return value;
}
function inputFor(airfoil: Airfoil, conditions: FlowConditions, config: Config, polar = false): CfdRequestInput {
	const backend = config.engine, tutorial = backend === "openfoam";
	const alpha = scalar(conditions.alpha, "alpha", backend), reynolds = scalar(conditions.Re, "Reynolds number", backend);
	const mach = conditions.Mach ?? config.Mach ?? 0;
	if (tutorial && mach !== 0) unsupported("Mach must be 0 for the OpenFOAM tutorial diagnostic. Select a qualified CFD preset for other conditions.", backend);
	if (!tutorial && (!Number.isFinite(mach) || mach <= 0 || mach > SU2_LOW_SPEED_STEADY_PRESET.maximumMach)) {
		unsupported(`SU2 low-speed-steady Mach must be finite, > 0, and <= ${SU2_LOW_SPEED_STEADY_PRESET.maximumMach}`, backend);
	}
	// Generic callers carry the ordinary defaults even for fully turbulent CFD.
	// Accept those placeholders, but refuse requested transition changes.
	const ncrit = conditions.Ncrit ?? config.Ncrit, top = conditions.xtrTop ?? config.xtrTop, bottom = conditions.xtrBot ?? config.xtrBot;
	if ((ncrit !== undefined && ncrit !== 9) || (top !== undefined && top !== 1) || (bottom !== undefined && bottom !== 1)) {
		unsupported("Steady CFD has no transition model: non-default Ncrit or forced transition is unsupported", backend);
	}
	if (config.viscous === false) unsupported("This CFD coefficient route requires viscous steady RANS", backend);
	const coordinates = airfoil.coordinates ?? (airfoil.kulfan ? kulfanToCoordinates(airfoil.kulfan) : undefined);
	if (!coordinates) unsupported(`No coordinates are available for ${airfoil.name}`, backend);
	const input: CfdRequestInput = {
		geometry: { name: airfoil.name, ...coordinates }, alpha, reynolds, mach, backend,
		preset: "low-speed-steady", mesh: "medium", signal: config.signal,
		iterations: config.maxIterations ?? (tutorial && polar ? 1500 : 2000),
		...(tutorial ? { reference: { area: 1 }, convergence: OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } : {}),
	};
	createCfdRequest(input); // Reject malformed geometry/conditions before any probe.
	return input;
}

async function runPoint(input: CfdRequestInput): Promise<AeroResult> {
	const result = input.backend === "openfoam" ? await runOpenFoamTutorialCfd(input) : await runCfd(input);
	input.signal?.throwIfAborted();
	const stored = await createCfdResultStore().save(result, input.signal);
	input.signal?.throwIfAborted();
	return {
		alpha: input.alpha, CL: result.CL, CD: result.CD, CM: result.CM,
		Top_Xtr: result.topTransition, Bot_Xtr: result.bottomTransition, source: result.backend,
		converged: result.status === "completed" && result.convergence.state === "converged",
		cfd: { resultId: stored.id, status: result.status, support: result.support,
			convergence: result.convergence.state, reasons: [...result.convergence.reasons], physicalContract: result.provenance.physicalContract },
	};
}

export function analyzeCfd(airfoil: Airfoil, conditions: FlowConditions, config: Config): Promise<AeroResult> {
	return runPoint(inputFor(airfoil, conditions, config));
}

async function preflight(inputs: readonly CfdRequestInput[]): Promise<void> {
	if (!inputs.length) return;
	if (inputs[0].backend === "openfoam") {
		const first = await selectOpenFoamTutorialBackend(createCfdRequest(inputs[0]));
		for (const input of inputs.slice(1)) await selectOpenFoamTutorialBackend(createCfdRequest(input), first.capability);
	} else {
		const reports = await inspectCfdSupport({ backends: ["su2"], signal: inputs[0].signal });
		for (const input of inputs) await selectCfdBackend(createCfdRequest(input), reports);
	}
}

export function generateCfdPolar(airfoil: Airfoil, alphas: readonly number[], Re: number, config: Config): Promise<Polar> {
	return generateCfdSweep(airfoil, alphas.map(alpha => ({ alpha, Re, Mach: config.Mach ?? 0 })), config, "alpha");
}

/** Multi-polar consumers must check every condition before executing their first polar. */
export async function preflightCfdConditions(airfoil: Airfoil, conditions: readonly { alpha: number; Re: number; Mach: number }[], config: Config): Promise<void> {
	if (conditions.length === 0 || conditions.length > 1000) unsupported("A CFD batch requires 1 to 1000 points", config.engine);
	await preflight(conditions.map(condition => inputFor(airfoil, condition, config, true)));
}

export async function generateCfdSweep(
	airfoil: Airfoil,
	conditions: readonly { alpha: number; Re: number; Mach: number }[],
	config: Config,
	sweepVar: Extract<SweepVar, "alpha" | "re" | "mach">,
): Promise<Polar> {
	if (conditions.length === 0 || conditions.length > 1000) unsupported("A CFD polar requires 1 to 1000 points", config.engine);
	// Validate every requested condition before the first expensive operation.
	const inputs = conditions.map(condition => inputFor(airfoil, condition, config, sweepVar === "alpha"));
	const points: AeroResult[] = [], failures: { alpha: number; error: string }[] = [];
	let cancelled = config.signal?.aborted === true, next = 0;
	try { if (!cancelled) await preflight(inputs); }
	catch (error) { if (config.signal?.aborted) cancelled = true; else throw error; }
	if (!cancelled) {
		for (; next < inputs.length; next++) {
			const input = inputs[next];
			if (config.signal?.aborted) { cancelled = true; break; }
			try {
				const point = await runPoint(input);
				if (point.cfd?.status === "cancelled") { cancelled = true; break; }
				if (point.cfd?.status === "completed") points.push(sweepVar === "alpha" ? point : { ...point, Re: input.reynolds, Mach: input.mach });
				else failures.push({ alpha: input.alpha, error: `CFD process ${point.cfd?.status ?? "failed"}; result ${point.cfd?.resultId}` });
			} catch (error) {
				if (config.signal?.aborted || (error instanceof CfdError && error.code === "cancellation")) { cancelled = true; break; }
				failures.push({ alpha: input.alpha, error: (error instanceof Error ? error.message : String(error)).slice(0, 1000) });
				// A changed setup or malformed evidence cannot support subsequent points.
				if (!(error instanceof CfdError) || !["divergence", "timeout", "unconverged-completion"].includes(error.code)) { next++; break; }
			}
		}
	}
	return { airfoil, Re: conditions[0].Re, Mach: conditions[0].Mach, ...(sweepVar === "alpha" ? {} : { sweepVar }), Ncrit: Number.NaN, points, source: config.engine, timestamp: new Date(),
		cancelled, convergenceStats: { totalPoints: conditions.length, convergedPoints: points.filter(point => point.converged).length,
			failedAlphas: [...failures.map(failure => failure.alpha), ...points.filter(point => !point.converged).map(point => point.alpha)] },
		cfd: { requestedPoints: conditions.length, completedPoints: points.length, failures, remainingAlphas: conditions.slice(next).map(condition => condition.alpha),
			...(sweepVar === "alpha" ? {} : { remainingConditions: conditions.slice(next) }) },
	};
}
