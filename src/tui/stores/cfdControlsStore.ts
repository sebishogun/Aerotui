/** Persistent neutral CFD controls. No solver or synchronous filesystem work on tab entry. */
import { batch, createSignal } from "solid-js";
import { unwrap } from "solid-js/store";
import { cfdPolarFailure } from "../../core/cfd-status";
import { kulfanToCoordinates } from "../../core/airfoil";
import type { AeroResult, Airfoil, Polar } from "../../core/types";
import { createCfdProductCatalog } from "../../integrations/cfd/catalog";
import { OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } from "../../integrations/cfd/convergence";
import type { CfdProgressEvent } from "../../integrations/cfd/backend";
import type { PreparedCfdMeshPreview } from "../../integrations/cfd/mesh/prepare-preview";
import type { CfdComparison, CfdComparisonRun, CfdSweepOptions, CfdSweepOutcome, CompareCfdOptions, RunCfdOptions } from "../../integrations/cfd/orchestrator";
import { CFD_BACKEND_IDS, CFD_BACKEND_PREFERENCES, CFD_PRESET_IDS, createCfdRequest, createCfdResult,
	type CfdBackendPreference, type CfdMeshPresetId, type CfdPresetId, type CfdRequest, type CfdRequestInput, type CfdResult } from "../../integrations/cfd/types";
import type { CollectedDependencyReport } from "../../integrations/deps/collector";

export interface CfdControlsSettings {
	readonly backend: CfdBackendPreference;
	readonly preset: CfdPresetId;
	readonly tutorial: boolean;
	readonly mesh: CfdMeshPresetId;
	readonly alpha: number;
	readonly reynolds: number;
	readonly mach: number;
	readonly chord: number;
	readonly iterations: number;
}
export interface CfdUiResult { readonly result: CfdResult; readonly resultId: string; readonly request: CfdRequest; readonly airfoil: Airfoil; }
export interface CfdUiComparison {
	readonly comparison: CfdComparison;
	readonly resultIds: readonly string[];
	readonly status: "running" | "completed" | "failed" | "cancelled";
	readonly error?: string;
}
export interface CfdControlsDependencies {
	prepareMesh(request: CfdRequest, emit: (event: CfdProgressEvent) => void): Promise<PreparedCfdMeshPreview>;
	detect(signal: AbortSignal): Promise<CollectedDependencyReport>;
	run(input: CfdRequestInput, options: RunCfdOptions): Promise<CfdResult>;
	runTutorial(input: CfdRequestInput, options: RunCfdOptions): Promise<CfdResult>;
	sweep(input: CfdRequestInput, alphas: readonly number[], options: CfdSweepOptions): Promise<CfdSweepOutcome>;
	compare(input: CfdRequestInput, options: CompareCfdOptions): Promise<CfdComparison>;
	save(result: CfdResult, signal: AbortSignal): Promise<string>;
}
const defaults: CfdControlsDependencies = {
	prepareMesh: async (request, emit) => (await import("../../integrations/cfd/mesh/prepare-preview")).prepareCfdMeshPreview(request, { emit }),
	detect: async signal => (await import("../../integrations/deps/host-probe")).getEnvironmentDependencyReport({ features: ["openfoam", "su2"], signal }),
	run: async (input, options) => (await import("../../integrations/cfd/orchestrator")).runCfd(input, options),
	runTutorial: async (input, options) => (await import("../../integrations/cfd/orchestrator")).runOpenFoamTutorialCfd(input, options),
	sweep: async (input, alphas, options) => (await import("../../integrations/cfd/orchestrator")).runCfdSweep(input, alphas, options),
	compare: async (input, options) => (await import("../../integrations/cfd/orchestrator")).compareCfd(input, options),
	save: async (result, signal) => (await (await import("../../integrations/cfd/result-store")).createCfdResultStore().save(result, signal)).id,
};
export function cfdPolarPoint(result: CfdResult, resultId: string, alpha: number): AeroResult {
	return { alpha, CL: result.CL, CD: result.CD, CM: result.CM,
		Top_Xtr: result.topTransition, Bot_Xtr: result.bottomTransition, source: result.backend,
		converged: result.status === "completed" && ["converged", "periodic"].includes(result.convergence.state),
		cfd: { resultId, status: result.status, support: result.support, convergence: result.convergence.state,
			reasons: [...result.convergence.reasons], physicalContract: result.provenance.physicalContract } };
}

function resultFailure(result: CfdResult, tutorial: boolean): string | null {
	if (result.status !== "completed") return `CFD process ${result.status}`;
	if (!["converged", "periodic"].includes(result.convergence.state)) return `CFD ${result.convergence.state}: ${result.convergence.reasons.join("; ") || "convergence not established"}`;
	if (!tutorial && result.wallResolution.state === "failed") return `CFD wall resolution failed: ${result.wallResolution.reasons.join("; ") || "y+ requirement not met"}`;
	if (result.support === "unsupported") return `CFD ${result.support}; backend is unsupported`;
	return null;
}
function setupIdentity(report: CollectedDependencyReport | null): string {
	return JSON.stringify((["openfoam", "su2", "gmsh", "gmshToFoam", "checkMesh"] as const).map(id => {
		const item = report?.dependencies[id];
		return item && [item.state, item.path, item.version, item.qualification];
	}));
}

export function createCfdControlsStore(dependencies: Partial<CfdControlsDependencies> = {}) {
	const deps = { ...defaults, ...dependencies };
	const [settings, setSettings] = createSignal<CfdControlsSettings>(Object.freeze({ backend: "auto", preset: "low-speed-steady", tutorial: false,
		mesh: "medium", alpha: 5, reynolds: 1e6, mach: 0.15, chord: 1, iterations: 2000 }));
	const [airfoil, setAirfoilSignal] = createSignal<Airfoil | null>(null);
	const [report, setReport] = createSignal<CollectedDependencyReport | null>(null);
	const [detecting, setDetecting] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const [progress, setProgress] = createSignal<CfdProgressEvent | null>(null);
	const [running, setRunning] = createSignal(false);
	const [meshPreparing, setMeshPreparing] = createSignal(false);
	const [meshPreview, setMeshPreview] = createSignal<PreparedCfdMeshPreview | null>(null);
	const [activeRequest, setActiveRequest] = createSignal<CfdRequest | null>(null);
	const [result, setResult] = createSignal<CfdUiResult | null>(null);
	const [polar, setPolar] = createSignal<Polar | null>(null);
	const [comparison, setComparison] = createSignal<CfdUiComparison | null>(null);
	let inputGeneration = 0;
	let meshGeneration = 0;
	const meshReleases = new Set<Promise<void>>();
	let meshInUse: PreparedCfdMeshPreview | null = null, deferredMeshRelease: PreparedCfdMeshPreview | null = null;
	let active: AbortController | null = null, scan: AbortController | null = null, refreshGeneration = 0, disposed = false;
	let comparisonPersistence: AbortController | null = null;
	let pendingRefresh: Promise<void> | undefined, pendingRun: Promise<boolean> | undefined;
	const catalog = () => report() ? createCfdProductCatalog(report()!) : [];
	const cancel = (): boolean => {
		if (!active) return false;
		active.abort(); scan?.abort();
		setProgress({ phase: "validating-result", message: meshPreparing() ? "Cancelling mesh; waiting for mesher cleanup" : "Cancelling CFD; waiting for solver cleanup" });
		return true; // Repeated interrupts still belong to cleanup, not app exit.
	};
	const releaseMesh = (mesh: PreparedCfdMeshPreview): void => {
		// An invalidated preview disappears immediately, but its files remain
		// owned until the solver/preparation consuming them acknowledges cleanup.
		if (mesh === meshInUse) { deferredMeshRelease = mesh; return; }
		const work = mesh.release(); meshReleases.add(work);
		void work.catch(failure => { if (!disposed) setError(`Mesh cleanup failed: ${String(failure)}`); })
			.finally(() => meshReleases.delete(work));
	};
	const invalidateMesh = (): void => {
		meshGeneration++;
		if (meshPreparing()) cancel();
		const previous = meshPreview(); setMeshPreview(null);
		if (previous) releaseMesh(previous);
	};
	const invalidate = (): void => { inputGeneration++; comparisonPersistence?.abort(); cancel(); invalidateMesh(); batch(() => { setResult(null); setComparison(null); setPolar(null); }); };
	const refresh = (): Promise<void> => {
		if (disposed) return Promise.resolve();
		scan?.abort(); const controller = new AbortController(), generation = ++refreshGeneration; scan = controller; setDetecting(true);
		const work = (async () => {
			try {
				const next = await deps.detect(controller.signal);
				if (disposed || controller.signal.aborted || generation !== refreshGeneration) return;
				if (report() && setupIdentity(report()) !== setupIdentity(next)) invalidate();
				batch(() => { setReport(next); setError(next.collection.status === "completed" ? null : `CFD setup check ${next.collection.status}; readiness is unverified`); });
			} catch (failure) {
				if (!disposed && generation === refreshGeneration && !controller.signal.aborted) { setReport(null); setError(String(failure)); }
			}
		})().finally(() => {
			if (generation === refreshGeneration) { scan = null; pendingRefresh = undefined; setDetecting(false); }
		});
		pendingRefresh = work; return work;
	};
	const disabledReason = (compare = false, selected = settings()): string | null => {
		if (!airfoil()) return "Select an airfoil before running CFD";
		if (detecting()) return "Checking CFD setup…";
		const current = report();
		if (!current || current.collection.status !== "completed") return error() ?? "Check the CFD setup first";
		if (selected.tutorial) {
			if (compare) return "Backend comparison requires an owned fidelity preset; the tutorial is an OpenFOAM diagnostic";
			const installed = current.dependencies.openfoam;
			return ["detected", "operational"].includes(installed.state) && installed.path ? null : installed.reason ?? "OpenFOAM is not detected";
		}
		const entry = catalog().find(item => item.id === selected.preset);
		const choices = entry?.backends.filter(item => compare || selected.backend === "auto" || selected.backend === item.backend) ?? [];
		if ((compare ? choices.length === 2 && choices.every(item => item.selectable) : choices.some(item => item.selectable))) return null;
		return choices.map(item => `${item.backend}: ${item.reasons.map(reason => reason.startsWith(`${item.backend}: `) ? reason.slice(item.backend.length + 2) : reason).join("; ") || item.support}`).join(" | ") || "No CFD backend supports this fidelity";
	};
	const update = (patch: Partial<CfdControlsSettings>): void => {
		const next = Object.freeze({ ...settings(), ...patch });
		if (Object.keys(patch).every(key => Object.is(settings()[key as keyof CfdControlsSettings], next[key as keyof CfdControlsSettings]))) return;
		invalidate(); setSettings(next); setError(null);
	};
	const guardCycle = (guard?: { editing?: boolean; modalOpen?: boolean }) => !disposed && !running() && !guard?.editing && !guard?.modalOpen;
	const snapshot = (signal: AbortSignal): CfdRequest => {
		const selected = settings(), shape = airfoil();
		if (!shape) throw new Error("Select an airfoil before running CFD");
		const coordinates = shape.coordinates ?? (shape.kulfan ? kulfanToCoordinates(shape.kulfan) : undefined);
		if (!coordinates) throw new Error("The selected airfoil has no coordinates");
		return createCfdRequest({ geometry: { name: shape.name, ...coordinates }, alpha: selected.alpha, reynolds: selected.reynolds,
			mach: selected.tutorial ? 0 : selected.mach, chord: selected.tutorial ? 1 : selected.chord,
			backend: selected.tutorial ? "openfoam" : selected.backend, preset: selected.tutorial ? "low-speed-steady" : selected.preset,
			mesh: selected.tutorial ? "medium" : selected.mesh, iterations: selected.iterations, signal,
			...(selected.tutorial ? { reference: { area: 1 }, convergence: OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } : {}), fieldExport: { volume: true } });
	};
	const meshDisabledReason = (): string | null => {
		if (!airfoil()) return "Select an airfoil before preparing a mesh";
		if (settings().tutorial) return "The tutorial uses its bundled mesh. Select Fidelity preset to mesh your selected airfoil";
		if (settings().preset === "scale-resolving-3d") return "A mesh generator is not defined for this fidelity yet";
		return null;
	};
	const prepareMesh = (regenerate = false): Promise<boolean> => {
		if (disposed || active) return Promise.resolve(false);
		const reason = meshDisabledReason();
		if (reason) { setError(reason); return Promise.resolve(false); }
		if (meshPreview() && !regenerate) return Promise.resolve(true);
		invalidateMesh();
		const controller = new AbortController(); active = controller;
		const generation = inputGeneration, meshVersion = meshGeneration;
		setRunning(true); setMeshPreparing(true); setError(null);
		setProgress({ phase: "preparing-geometry", message: "Preparing the selected airfoil mesh" });
		const current = () => !disposed && active === controller && !controller.signal.aborted
			&& inputGeneration === generation && meshGeneration === meshVersion;
		const work = (async () => {
			try {
				const request = snapshot(controller.signal); setActiveRequest(request);
				const prepared = await deps.prepareMesh(request, event => { if (current()) setProgress(Object.freeze({ ...event })); });
				if (!current()) { await prepared.release(); return false; }
				if (prepared.geometry.digest !== request.geometry.digest || prepared.preset !== request.mesh || prepared.chord !== request.chord) {
					await prepared.release(); throw new Error("Prepared mesh does not match the selected geometry and settings");
				}
				setMeshPreview(prepared); return true;
			} catch (failure) {
				if (current()) setError(failure instanceof Error ? failure.message : String(failure));
				return false;
			}
		})().finally(() => {
			if (active === controller) {
				active = null; pendingRun = undefined; setRunning(false); setMeshPreparing(false); setActiveRequest(null);
				setProgress(controller.signal.aborted ? { phase: "meshing", message: "Mesh preparation cancelled" } : null);
			}
		});
		pendingRun = work; return work;
	};
	const start = (kind: "point" | "comparison" | "polar" = "point", alphas?: readonly number[]): Promise<boolean> => {
		if (disposed || active) return Promise.resolve(false);
		const controller = new AbortController(); active = controller; const selected = settings(), generation = inputGeneration;
		const selectedAirfoil = airfoil() ? structuredClone(airfoil()!) : null, angles = alphas ? [...alphas] : [];
		setRunning(true); setError(null); setResult(null); setComparison(null); setPolar(null); setProgress({ phase: "validating", message: "Checking CFD request" });
		const owned = () => !disposed && active === controller && inputGeneration === generation;
		const current = () => owned() && !controller.signal.aborted;
		const work = (async () => {
			try {
				let request = snapshot(controller.signal); setActiveRequest(request);
				if (!report() || pendingRefresh) await (pendingRefresh ?? refresh());
				if (!current()) return false;
				const reason = disabledReason(kind === "comparison", selected); if (reason) throw new Error(reason);
				meshInUse = selected.tutorial ? null : meshPreview();
				const options: RunCfdOptions = { retainedMesh: meshInUse?.source,
					onRequest: value => { if (current()) { request = value; setActiveRequest(value); } },
					emit: event => { if (current()) setProgress(Object.freeze({ ...event })); } };
				if (kind === "polar") {
					const points: AeroResult[] = [];
					const publish = (outcome: CfdSweepOutcome): Polar => ({
						airfoil: selectedAirfoil!, Re: request.reynolds, Mach: request.mach, Ncrit: Number.NaN,
						points: [...points], source: outcome.backend, timestamp: new Date(), cancelled: outcome.cancelled,
						convergenceStats: { totalPoints: outcome.requestedPoints, convergedPoints: points.filter(point => point.converged).length,
							failedAlphas: [...outcome.failures.map(failure => failure.alpha), ...points.filter(point => !point.converged).map(point => point.alpha)] },
						cfd: { requestedPoints: outcome.requestedPoints, completedPoints: points.length, failures: outcome.failures.map(failure => ({ ...failure })), remainingAlphas: [...outcome.remainingAlphas] },
					});
					const outcome = await deps.sweep(request, angles, { ...options, tutorial: selected.tutorial,
						onPoint: async (solved, pointRequest, index) => {
							if (!current()) return;
							if (solved.requestId !== pointRequest.id) throw new Error("CFD result identity does not match the polar request");
							const resultId = await deps.save(solved, controller.signal); if (!current()) return;
							setResult(Object.freeze({ result: createCfdResult(solved), resultId, request: pointRequest, airfoil: selectedAirfoil! }));
							if (solved.status === "completed") points.push(cfdPolarPoint(solved, resultId, pointRequest.alpha));
							setPolar(publish({ backend: solved.backend, requestedPoints: angles.length, completedPoints: points.length,
								cancelled: false, failures: [], remainingAlphas: angles.slice(index + 1) }));
						},
					});
					// Manual cancellation keeps completed points. Input edits and disposal
					// invalidate ownership, so they cannot re-publish a stale polar.
					if (!owned()) return false;
					const finished = publish({ ...outcome, cancelled: outcome.cancelled || controller.signal.aborted });
					setPolar(finished); const failure = cfdPolarFailure(finished); setError(failure); return !failure;
				}
				if (kind === "comparison") {
					const runs: CfdComparisonRun[] = [];
					const ids: string[] = [];
					const publish = (status: CfdUiComparison["status"], error?: string): void => {
						if (runs.length) setComparison(Object.freeze({ status, error,
							comparison: Object.freeze({ request, runs: Object.freeze([...runs]), deltas: Object.freeze([]) }),
							resultIds: Object.freeze([...ids]) }));
					};
					try {
						const compared = await deps.compare(request, { ...options, backends: CFD_BACKEND_IDS,
							onRun: async (run, runRequest, index) => {
								if (!current()) return;
								if (runRequest.id !== request.id || run.result.requestId !== request.id || run.backend !== run.result.backend
									|| index !== runs.length || run.backend !== CFD_BACKEND_IDS[index]) throw new Error("CFD comparison result identity or order does not match the request");
								// A manual stop may finish saving an already completed solve. Edits
								// and disposal abort persistence and cannot publish old evidence.
								const persistence = new AbortController();
								comparisonPersistence = persistence;
								let resultId: string;
								try { resultId = await deps.save(run.result, persistence.signal); }
								finally { if (comparisonPersistence === persistence) comparisonPersistence = null; }
								if (!owned()) return;
								runs.push(run); ids.push(resultId); publish("running");
							},
						});
						if (!owned()) return false;
						if (controller.signal.aborted) throw new Error("Comparison cancelled");
						if (compared.request.id !== request.id || compared.runs.length !== CFD_BACKEND_IDS.length
							|| compared.runs.some((run, index) => run !== runs[index])) throw new Error("CFD comparison returned unrecorded results");
						const failure = compared.runs.map(run => resultFailure(run.result, false)).find(Boolean) ?? null;
						setComparison(Object.freeze({ comparison: compared, resultIds: Object.freeze([...ids]), status: "completed", error: failure ?? undefined }));
						setError(failure); return !failure;
					} catch (failure) {
						if (owned()) {
							const message = controller.signal.aborted ? "Comparison cancelled; completed backend results are retained" : failure instanceof Error ? failure.message : String(failure);
							publish(controller.signal.aborted ? "cancelled" : "failed", message); setError(message);
						}
						return false;
					}
				}
				const solved = await (selected.tutorial ? deps.runTutorial : deps.run)(request, options); if (!current()) return false;
				if (solved.requestId !== request.id) throw new Error("CFD result identity does not match the active request");
				const resultId = await deps.save(solved, controller.signal); if (!current()) return false;
				setResult(Object.freeze({ result: createCfdResult(solved), resultId, request, airfoil: selectedAirfoil! }));
				const failure = resultFailure(solved, selected.tutorial); setError(failure); return !failure;
			} catch (failure) { if (current()) setError(failure instanceof Error ? failure.message : String(failure)); return false; }
		})().finally(() => {
			meshInUse = null;
			if (deferredMeshRelease) { const mesh = deferredMeshRelease; deferredMeshRelease = null; releaseMesh(mesh); }
			if (active === controller) { active = null; pendingRun = undefined; setRunning(false); setActiveRequest(null);
				setProgress(controller.signal.aborted ? { phase: "validating-result", message: "CFD cancelled" } : null); }
		}); pendingRun = work; return work;
	};
	return {
		settings, airfoil, report, catalog, detecting, error, progress, running, activeRequest, result, comparison, polar,
		update, disabledReason, refresh, invalidate, cancel, start,
		meshPreview, meshPreparing, meshDisabledReason, prepareMesh, invalidateMesh,
		setAirfoil(value: Airfoil | null): void {
			const next = value ? structuredClone(unwrap(value)) : null;
			const key = (shape: Airfoil | null) => JSON.stringify(shape && [shape.id, shape.name, shape.coordinates, shape.kulfan]);
			if (key(next) === key(airfoil())) return;
			invalidate(); setAirfoilSignal(next);
		},
		cycleBackend(direction: number, guard?: { editing?: boolean; modalOpen?: boolean }): boolean {
			if (!guardCycle(guard) || settings().tutorial) return false;
			const choices = CFD_BACKEND_PREFERENCES; update({ backend: choices[(choices.indexOf(settings().backend) + Math.sign(direction) + choices.length) % choices.length] }); return true;
		},
		cyclePreset(direction: number, guard?: { editing?: boolean; modalOpen?: boolean }): boolean {
			if (!guardCycle(guard)) return false;
			const choices = CFD_PRESET_IDS; update({ preset: choices[(choices.indexOf(settings().preset) + Math.sign(direction) + choices.length) % choices.length] }); return true;
		},
		async dispose(): Promise<void> {
			disposed = true; comparisonPersistence?.abort(); cancel(); invalidateMesh(); scan?.abort();
			await Promise.allSettled([pendingRun, pendingRefresh]);
			await Promise.allSettled([...meshReleases]);
		},
	};
}

export type CfdControlsStore = ReturnType<typeof createCfdControlsStore>;
export const cfdControls = createCfdControlsStore();
