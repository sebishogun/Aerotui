import { createAirfoil, kulfanToCoordinates } from "../../core/airfoil";
import { CFD_PRESETS, getCfdPreset, verifyAgainstPreset } from "../../integrations/openfoam/cfd-presets";
import { CFD_DEFAULT_OWNED_MACH, createCfdProductCatalog } from "../../integrations/cfd/catalog";
import { OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } from "../../integrations/cfd/convergence";
import { compareCfd, runCfd, runOpenFoamTutorialCfd, type CfdComparison, type CfdComparisonRun } from "../../integrations/cfd/orchestrator";
import { CFD_BACKEND_IDS, CFD_BACKEND_PREFERENCES, CFD_MESH_PRESET_IDS, CFD_PRESET_IDS, createCfdRequest, toCfdJsonSummary, type CfdRequestInput, type CfdResult } from "../../integrations/cfd/types";
import { getEnvironmentDependencyReport } from "../../integrations/deps/host-probe";
import type { CollectedDependencyReport } from "../../integrations/deps/collector";
import type { CfdEventSink } from "../../integrations/cfd/backend";
import { interruptedExitCode, reportInterrupted, withTerminalAbort, type SignalEmitter } from "../abort";

export interface CfdCommandOptions {
	readonly backend?: string;
	readonly preset?: string;
	readonly mesh?: string;
	readonly alpha?: string;
	readonly re?: string;
	readonly mach?: string;
	readonly chord?: string;
	readonly iterations?: string;
	readonly "physical-time"?: string;
	readonly ncrit?: string;
	readonly "xtr-top"?: string;
	readonly "xtr-bot"?: string;
	readonly engine?: string;
	readonly json?: boolean;
}

export interface CfdCommandDependencies {
	readonly run: typeof runCfd;
	readonly runTutorial: typeof runOpenFoamTutorialCfd;
	readonly compare: typeof compareCfd;
	readonly saveResult: (result: CfdResult) => Promise<string>;
	readonly detect: (signal: AbortSignal) => Promise<CollectedDependencyReport>;
	readonly writeText: (text: string) => void;
	readonly writeError: (text: string) => void;
	readonly writeProgress: (text: string) => void;
	readonly writeJson: (value: unknown) => void | Promise<void>;
	readonly signals: SignalEmitter;
}

const DEFAULT_DEPENDENCIES: CfdCommandDependencies = {
	run: runCfd, runTutorial: runOpenFoamTutorialCfd, compare: compareCfd,
	saveResult: async result => (await (await import("../../integrations/cfd/result-store")).createCfdResultStore().save(result)).id,
	detect: signal => getEnvironmentDependencyReport({ features: ["openfoam", "su2"], verify: false, signal }),
	writeText: text => console.log(text), writeError: text => console.error(text),
	writeProgress: text => console.error(text),
	writeJson: value => console.log(JSON.stringify(value, null, 2)), signals: process,
};

const DIAGNOSTIC_SCOPE = "Scientific qualification: not assessed. These broad ranges do not check solver convergence, mesh quality or reference uncertainty.";
const USAGE = 'Usage: aerotui cfd run|compare "<airfoil>" [-a <deg>] [-r <Re>] [-M <Mach>] [--backend auto|openfoam|su2] [--preset <id>] [--mesh coarse|medium|fine] [--iterations <count>] [--json]';

function choice<T extends string>(value: string | undefined, choices: readonly T[], fallback: T, flag: string): T {
	if (value === undefined) return fallback;
	if (!choices.includes(value as T)) throw new Error(`Unknown ${flag} "${value}". Expected: ${choices.join(", ")}`);
	return value as T;
}

function number(value: string | undefined, fallback: number, flag: string): number {
	if (value === undefined) return fallback;
	const parsed = Number(value);
	if (!value.trim() || !Number.isFinite(parsed)) throw new Error(`${flag} must be a finite number`);
	return parsed;
}

function requestFor(name: string, options: CfdCommandOptions, tutorial: boolean, signal: AbortSignal): CfdRequestInput {
	const backend = choice(options.backend, CFD_BACKEND_PREFERENCES, tutorial ? "openfoam" : "auto", "--backend");
	const preset = choice(options.preset, CFD_PRESET_IDS, "low-speed-steady", "--preset");
	const mesh = choice(options.mesh, CFD_MESH_PRESET_IDS, "medium", "--mesh");
	if (options.engine !== undefined) throw new Error("Use --backend to select a CFD solver; --engine belongs to section-analysis commands.");
	const defaultMach = tutorial
		? 0
		: preset === "compressible-steady"
			? 0.7
			: CFD_DEFAULT_OWNED_MACH;
	const mach = number(options.mach, defaultMach, "--mach");
	const chord = number(options.chord, 1, "--chord");
	const iterations = number(options.iterations, 2000, "--iterations");
	const physicalTimeSeconds = options["physical-time"] === undefined
		? undefined
		: number(options["physical-time"], 0.2, "--physical-time");
	const transition = {
		...(options.ncrit === undefined ? {} : { ncrit: number(options.ncrit, 9, "--ncrit") }),
		...(options["xtr-top"] === undefined ? {} : { top: number(options["xtr-top"], 1, "--xtr-top") }),
		...(options["xtr-bot"] === undefined ? {} : { bottom: number(options["xtr-bot"], 1, "--xtr-bot") }),
	};
	if (tutorial) {
		if (mach !== 0) throw new Error("Mach must be 0 for the OpenFOAM tutorial diagnostic. Use an explicitly selected, qualified CFD preset for other conditions.");
		if (mesh !== "medium") throw new Error("The OpenFOAM tutorial diagnostic has a fixed medium mesh.");
		if (chord !== 1) throw new Error("The OpenFOAM tutorial diagnostic requires its unit reference chord.");
		if (iterations < 100) throw new Error("The OpenFOAM tutorial diagnostic requires at least 100 iterations.");
		if (physicalTimeSeconds !== undefined) throw new Error("The OpenFOAM tutorial diagnostic does not accept --physical-time.");
		if (Object.keys(transition).length) throw new Error("The OpenFOAM tutorial diagnostic has no transition model.");
	}
	const airfoil = createAirfoil(name);
	const coordinates = airfoil.coordinates ?? (airfoil.kulfan ? kulfanToCoordinates(airfoil.kulfan) : undefined);
	if (!coordinates) throw new Error(`No coordinates are available for ${airfoil.name}`);
	const input: CfdRequestInput = {
		geometry: { name: airfoil.name, ...coordinates }, backend, preset, mesh,
		alpha: number(options.alpha, 5, "--alpha"), reynolds: number(options.re, 1e6, "--re"), mach, chord, iterations,
		...(physicalTimeSeconds !== undefined ? { physicalTimeSeconds } : {}), transition, signal,
		...(tutorial ? { reference: { area: 1 }, convergence: OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } : {}),
	};
	// Reject malformed physical inputs before either capability probing or execution.
	createCfdRequest(input);
	return input;
}

function resultSummary(result: CfdResult) {
	const projected = toCfdJsonSummary(result);
	const elapsed = Date.parse(projected.provenance.finishedAt) - Date.parse(projected.provenance.startedAt);
	const ratio = projected.CD > 0 ? projected.CL / projected.CD : Number.NaN;
	return { ...projected, runtimeMs: Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null,
		liftToDrag: Number.isFinite(ratio) ? ratio : null };
}

function renderResult(result: ReturnType<typeof resultSummary>): string {
	const p = result.provenance;
	const format = (value: number | null, digits = 4) => value === null ? "n/a" : value.toFixed(digits);
	return [
		`Backend: ${result.backend} ${p.backendVersion} (${p.backendFamily})`,
		`Preset: ${p.preset} · Model: ${p.model?.physicalModel ?? p.physicalContract}`,
		`Process: ${result.status} · Convergence: ${result.convergence.state} · Support: ${result.support}`,
		...result.convergence.reasons.map(reason => `  Convergence: ${reason}`),
		`Wall resolution: ${result.wallResolution.state}`,
		...result.wallResolution.reasons.map(reason => `  ${reason}`),
		`CL = ${format(result.CL)}  CD = ${format(result.CD, 5)}  CM = ${format(result.CM)}  L/D = ${format(result.liftToDrag, 1)}`,
		`Transitions: upper ${format(result.topTransition)}, lower ${format(result.bottomTransition)}`,
		`Mesh: ${result.mesh?.cellCount ?? "n/a"} cells · Runtime: ${result.runtimeMs === null ? "n/a" : `${(result.runtimeMs / 1000).toFixed(2)} s`}`,
		`Conditions: α ${p.conditions.alpha}° · Re ${p.conditions.reynolds} · requested Mach ${p.conditions.mach} · actual Mach ${p.conditions.actualMach ?? "n/a"}`,
		`Reference: chord ${p.reference.chord} m · area ${p.reference.area} m² · moment centre ${p.reference.momentCenter.join(", ")} m`,
		`Provenance: ${p.physicalContract} · ${p.platform} · manifest ${p.supportManifestRevision}`,
		`Geometry ${p.geometryDigest} · mesh ${p.meshDigest} · configuration ${p.configDigest}`,
		...result.artifacts.map(artifact => `Artifact (${artifact.kind}): ${artifact.path}`),
	].join("\n");
}

function successful(result: Pick<CfdResult, "status" | "convergence" | "support" | "wallResolution">, tutorial: boolean): boolean {
	return result.status === "completed" && ["converged", "periodic"].includes(result.convergence.state)
		&& (tutorial || (result.support !== "unsupported" && result.wallResolution.state !== "failed"));
}

async function verify(args: readonly string[], options: CfdCommandOptions, dependencies: CfdCommandDependencies): Promise<number> {
	const preset = args[1] ? getCfdPreset(args[1]) : undefined;
	if (!preset) throw new Error(`unknown preset "${args[1] ?? ""}". Run: aerotui cfd presets`);
	const values = args.slice(2);
	if (values.length < 2 || values.length > 3 || values.some(value => !value.trim() || !Number.isFinite(Number(value)))) {
		throw new Error("Usage: aerotui cfd verify <id> <cl> <cd> [cm]. Coefficients must be finite numbers.");
	}
	const cl = Number(values[0]), cd = Number(values[1]), cm = values[2] === undefined ? undefined : Number(values[2]);
	const checks = verifyAgainstPreset(preset, { cl, cd, cm });
	const unchecked = cm !== undefined && !checks.cm ? [{ coefficient: "cm", reason: "No CM reference range for this preset." }] : [];
	if (options.json) await dependencies.writeJson({ preset: preset.id, ...checks, assessment: "coefficient-range", qualification: "not-assessed", inputs: { cl, cd, cm: cm ?? null }, unchecked, note: DIAGNOSTIC_SCOPE });
	else dependencies.writeText([
		`Broad coefficient-range diagnostic: ${preset.name}`, `  Range source: ${preset.source}`,
		...(["cl", "cd", "cm"] as const).flatMap(coefficient => {
			const check = checks[coefficient];
			return check ? [`  ${coefficient.toUpperCase()} ${check.value}  ${check.ok ? "✓" : "✗"}  expected [${check.range.join(", ")}]`] : [];
		}),
		...(unchecked.length ? [`  CM ${cm}  not assessed — ${unchecked[0].reason}`] : []),
		checks.pass ? "  ✓ PASS — within the broad coefficient ranges" : "  ✗ FAIL — outside the broad coefficient ranges",
		`  ${DIAGNOSTIC_SCOPE}`,
	].join("\n"));
	return checks.pass ? 0 : 1;
}

/** Command owns its signals until all solver/probe cleanup and output work settles. */
export async function runCfdCommand(args: readonly string[], options: CfdCommandOptions = {}, overrides: Partial<CfdCommandDependencies> = {}): Promise<number> {
	const dependencies = { ...DEFAULT_DEPENDENCIES, ...overrides };
	try {
		if (args[0] === "verify") return await verify(args, options, dependencies);
		const outcome = await withTerminalAbort(async term => {
			const sub = args[0] ?? "presets";
			if (sub === "presets" || sub === "list") {
				if (args.length > 1) throw new Error("Usage: aerotui cfd presets");
				if (!options.json) dependencies.writeProgress("Detecting installed CFD tools using the shared cache...");
				const report = await dependencies.detect(term.signal);
				if (term.signal.aborted) return 1;
				const presets = createCfdProductCatalog(report);
				if (options.json) await dependencies.writeJson({ schemaVersion: 1, presets, diagnostics: CFD_PRESETS, platform: report.platform, collection: report.collection });
				else dependencies.writeText([
					"CFD presets and detected support (run checks the current runtime again):",
					...presets.flatMap(preset => [
						`${preset.id} — ${preset.name}`,
						...preset.backends.map(backend => `  ${backend.backend} ${backend.version ?? "version unknown"}: ${backend.installation}, ${backend.support}${backend.selectable ? (backend.support === "diagnostic-only" ? " (experimental)" : "") : " (disabled)"}\n${backend.reasons.map(reason => `    ${reason}`).join("\n")}`),
					]),
					"\nCFD coefficient diagnostic presets (broad ranges):", DIAGNOSTIC_SCOPE,
					...CFD_PRESETS.map(preset => `  ${preset.id} — ${preset.name}\n    CL [${preset.expect.cl.join(", ")}] · CD [${preset.expect.cd.join(", ")}] · ${preset.source}`),
					'\nUse: aerotui cfd run "NACA 0012" --backend auto --preset low-speed-steady',
					'Omitting both --backend and --preset selects the OpenFOAM tutorial diagnostic.',
					"Use: aerotui cfd verify <diagnostic-id> <cl> <cd> [cm]",
					`Detection: ${report.collection.status}. Use aerotui doctor --feature openfoam --feature su2 --verify for explicit operation checks.`,
				].join("\n"));
				return report.collection.status === "completed" ? 0 : 1;
			}
			if (!["run", "compare"].includes(sub) || args.length !== 2 || !args[1]?.trim()) throw new Error(USAGE);
			if (sub === "compare" && options.backend !== undefined) throw new Error("cfd compare selects both OpenFOAM and SU2; omit --backend.");
			const tutorial = sub === "run" && options.backend === undefined && options.preset === undefined;
			const input = requestFor(args[1], options, tutorial, term.signal);
			if (!options.json) dependencies.writeProgress(`Checking ${tutorial ? "OpenFOAM tutorial" : "CFD"} support; Ctrl-C cancels and cleans up the run.`);
			let lastProgress = "";
			const emit: CfdEventSink = event => {
				if (options.json || term.signal.aborted) return;
				const bucket = event.progress !== undefined && Number.isFinite(event.progress) ? Math.floor(Math.max(0, Math.min(1, event.progress)) * 20) : "";
				const key = `${event.backend}:${event.phase}:${bucket}`;
				if (key === lastProgress) return;
				lastProgress = key;
				dependencies.writeProgress(`${event.backend ?? "CFD"} · ${event.phase}: ${event.message}`);
			};
			const request = { backend: input.backend, preset: input.preset, mesh: input.mesh, alpha: input.alpha, reynolds: input.reynolds, mach: input.mach, chord: input.chord, iterations: input.iterations };
			if (sub === "compare") {
				const runs: (Omit<CfdComparisonRun, "result"> & { result: ReturnType<typeof resultSummary>; resultId: string })[] = [];
				let comparison: CfdComparison | undefined, requestId: string | undefined, failure: string | undefined;
				try {
					comparison = await dependencies.compare(input, { backends: CFD_BACKEND_IDS, emit,
						onRequest: value => { requestId = value.id; },
						onRun: async (run, actual, index) => {
							term.signal.throwIfAborted();
							if (actual.id !== requestId || run.result.requestId !== requestId || run.backend !== run.result.backend
								|| index !== runs.length || run.backend !== CFD_BACKEND_IDS[index]) throw new Error("CFD comparison result identity or order does not match the request");
							const summary = resultSummary(run.result);
							// Finish retaining an already completed solve even if Ctrl-C arrives
							// during persistence; the orchestrator will not start another backend.
							const resultId = await dependencies.saveResult(run.result);
							runs.push({ ...run, result: summary, resultId });
						},
					});
					if (comparison.request.id !== requestId || comparison.runs.length !== CFD_BACKEND_IDS.length || comparison.runs.length !== runs.length
						|| comparison.runs.some((run, index) => run.backend !== runs[index].backend || run.result.requestId !== requestId)) throw new Error("CFD comparison returned unrecorded results");
				} catch (error) { failure = (error instanceof Error ? error.message : String(error)).slice(0, 2000); }
				if (term.signal.aborted) failure = "CFD comparison cancelled; completed backend results are retained";
				if (failure && !runs.length) throw new Error(failure);
				const complete = !failure && comparison !== undefined;
				const deltas = comparison && !failure ? comparison.deltas : [];
				if (options.json) await dependencies.writeJson({ schemaVersion: 1, mode: "comparison", status: complete ? "completed" : "incomplete",
					cancelled: term.signal.aborted, error: failure ?? null, airfoil: input.geometry.name, request, runs, deltas });
				else dependencies.writeText([`CFD comparison — ${input.geometry.name}`,
					`Comparison ${complete ? "completed" : "incomplete"}: ${runs.length}/${CFD_BACKEND_IDS.length} backends recorded`,
					...(failure ? [failure] : []), ...runs.map(run => `${renderResult(run.result)}\nResult ID: ${run.resultId}`),
					...deltas.map(delta => `${delta.candidate} − ${delta.baseline}: ΔCL ${delta.coefficients.CL}, ΔCD ${delta.coefficients.CD}, ΔCM ${delta.coefficients.CM}`),
					"Backend agreement alone does not establish reference accuracy."].join("\n\n"));
				return complete && runs.every(run => successful(run.result, false)) ? 0 : 1;
			}
			const result = await (tutorial ? dependencies.runTutorial : dependencies.run)(input, { emit });
			if (term.signal.aborted) return 1;
			const summary = resultSummary(result);
			if (options.json) await dependencies.writeJson({ schemaVersion: 1, mode: tutorial ? "tutorial-diagnostic" : "owned", airfoil: input.geometry.name, request, result: summary });
			else dependencies.writeText(`CFD ${tutorial ? "OpenFOAM tutorial diagnostic" : "owned solve"} — ${input.geometry.name}\n${renderResult(summary)}`);
			return successful(summary, tutorial) ? 0 : 1;
		}, dependencies.signals);
		if (outcome.interrupted) {
			dependencies.writeError(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
			return interruptedExitCode(outcome.terminatedBy ?? "SIGINT");
		}
		return outcome.result ?? 1;
	} catch (error) {
		dependencies.writeError(`Error: ${error instanceof Error ? error.message : String(error)}`);
		return 1;
	}
}
