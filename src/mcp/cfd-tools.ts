import { z } from "zod";
import { createAirfoil, kulfanToCoordinates } from "../core/airfoil";
import type { Airfoil } from "../core/types";
import { CFD_DEFAULT_OWNED_MACH, createCfdProductCatalog } from "../integrations/cfd/catalog";
import { OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } from "../integrations/cfd/convergence";
import { CfdError } from "../integrations/cfd/errors";
import { runCfd, runOpenFoamTutorialCfd } from "../integrations/cfd/orchestrator";
import { createCfdResultStore, type CfdResultStore } from "../integrations/cfd/result-store";
import { createCfdRequest, type CfdRequestInput } from "../integrations/cfd/types";
import type { CollectedDependencyReport } from "../integrations/deps/collector";
import { getEnvironmentDependencyReport } from "../integrations/deps/host-probe";
import { CFD_PRESETS, verifyAgainstPreset } from "../integrations/openfoam/cfd-presets";
import { DEFAULT_TUTORIAL_ITERATIONS } from "../integrations/openfoam/service";
import { TOOL_CATALOG } from "./catalog";
import { CFD_MCP_RESPONSE_BYTES } from "./cfd-resources";

export interface McpCfdDependencies {
	run: typeof runCfd;
	runTutorial: typeof runOpenFoamTutorialCfd;
	/** Server injects the session-serialized VSP extraction, never a locked solve. */
	extract(componentId: string, station: number, signal: AbortSignal): Promise<Airfoil>;
	detect(signal: AbortSignal): Promise<CollectedDependencyReport>;
	getStore(): CfdResultStore;
}
type Context = { signal?: AbortSignal };
type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function reply(value: unknown, isError = false): ToolResult {
	const result: ToolResult = { content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
	if (Buffer.byteLength(JSON.stringify(result)) > CFD_MCP_RESPONSE_BYTES) throw new Error("CFD tool response exceeds the byte limit");
	return result;
}
function failure(error: unknown, signal?: AbortSignal): ToolResult {
	const code = signal?.aborted ? "cancellation" : error instanceof CfdError ? error.code : "invalid-request-or-result";
	const message = signal?.aborted ? "CFD request cancelled; no result was published." : error instanceof Error ? error.message : String(error);
	return reply({ error: { code, message: message.slice(0, 4000), ...(error instanceof CfdError ? { backend: error.backend, retryable: error.retryable } : {}) } }, true);
}

export function createMcpCfdHandlers(overrides: Partial<McpCfdDependencies> = {}) {
	const dependencies: McpCfdDependencies = {
		run: runCfd, runTutorial: runOpenFoamTutorialCfd, getStore: createCfdResultStore,
		detect: signal => getEnvironmentDependencyReport({ features: ["openfoam", "su2"], verify: false, signal }),
		async extract() { throw new Error("VSP session extraction is not configured"); },
		...overrides,
	};
	return {
		async list(context: Context = {}): Promise<ToolResult> {
			const signal = context.signal ?? new AbortController().signal;
			try {
				signal.throwIfAborted();
				const report = await dependencies.detect(signal);
				signal.throwIfAborted();
				return reply({ schemaVersion: 1, presets: createCfdProductCatalog(report), diagnostics: CFD_PRESETS,
					platform: report.platform, collection: report.collection }, report.collection.status !== "completed");
			} catch (error) { return failure(error, signal); }
		},
		async verify(args: unknown): Promise<ToolResult> {
			try {
				const { preset: id, cl, cd, cm } = z.object(TOOL_CATALOG.cfd_verify.schema).strict().parse(args);
				const preset = CFD_PRESETS.find(p => p.id === id.toLowerCase());
				if (!preset) throw new Error(`Unknown diagnostic "${id}". See cfd_list_presets diagnostics.`);
				const checks = verifyAgainstPreset(preset, { cl, cd, cm });
				return reply({ preset: preset.id, source: preset.source, ...checks, assessment: "coefficient-range", qualification: "not-assessed",
					inputs: { cl, cd, cm: cm ?? null }, unchecked: cm !== undefined && !checks.cm ? [{ coefficient: "cm", reason: "No CM reference range for this preset." }] : [],
					note: "Broad coefficient ranges do not assess scientific qualification, convergence, mesh quality, wall resolution or reference uncertainty." }, !checks.pass);
			} catch (error) { return failure(error); }
		},
		async run(args: unknown, context: Context = {}): Promise<ToolResult> {
			const signal = context.signal ?? new AbortController().signal;
			try {
				signal.throwIfAborted();
				const options = z.object(TOOL_CATALOG.cfd_run.schema).strict().parse(args);
				if (!!options.airfoil === !!options.componentId) throw new Error("cfd_run needs exactly one of 'airfoil' or 'componentId'.");
				if (options.station !== undefined && !options.componentId) throw new Error("station requires componentId.");
				const tutorial = options.backend === undefined && options.preset === undefined;
				const preset = options.preset ?? "low-speed-steady";
				const defaultMach = tutorial ? 0 : preset === "compressible-steady" ? 0.7 : CFD_DEFAULT_OWNED_MACH;
				const mach = options.Mach ?? defaultMach, mesh = options.mesh ?? "medium";
				const chord = options.chord ?? 1, iterations = options.iterations ?? (tutorial ? DEFAULT_TUTORIAL_ITERATIONS : 2000);
				if (tutorial) {
					if (mach !== 0) throw new Error("Mach must be 0 for the OpenFOAM tutorial diagnostic. Select an owned backend/preset for other conditions.");
					if (mesh !== "medium" || chord !== 1 || iterations < 100) throw new Error("The tutorial requires medium mesh, unit chord and at least 100 iterations.");
					if (options.physicalTimeSeconds !== undefined || options.ncrit !== undefined) {
						throw new Error("The tutorial does not accept physicalTimeSeconds or ncrit.");
					}
				}
				const airfoil = options.componentId ? await dependencies.extract(options.componentId, options.station ?? 0, signal) : createAirfoil(options.airfoil!);
				signal.throwIfAborted();
				const coordinates = airfoil.coordinates ?? (airfoil.kulfan ? kulfanToCoordinates(airfoil.kulfan) : undefined);
				if (!coordinates) throw new Error(`No coordinates are available for ${airfoil.name}`);
				const input: CfdRequestInput = {
					geometry: { name: airfoil.name, ...coordinates }, alpha: options.alpha, reynolds: options.Re, mach, chord, mesh, iterations,
					backend: options.backend ?? (tutorial ? "openfoam" : "auto"), preset, signal,
					...(options.physicalTimeSeconds !== undefined ? { physicalTimeSeconds: options.physicalTimeSeconds } : {}),
					...(options.ncrit !== undefined ? { transition: { ncrit: options.ncrit } } : {}),
					...(tutorial ? { reference: { area: 1 }, convergence: OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } : {}),
				};
				createCfdRequest(input); // Reject invalid geometry/physics before capability probing.
				const result = await (tutorial ? dependencies.runTutorial : dependencies.run)(input);
				signal.throwIfAborted();
				if (result.status === "cancelled") throw new CfdError("cancellation", "CFD solve cancelled; no result was published.");
				const stored = await dependencies.getStore().save(result, signal);
				signal.throwIfAborted();
				const summary = stored.summary, ratio = summary.CD > 0 ? summary.CL / summary.CD : Number.NaN;
				const elapsed = Date.parse(summary.provenance.finishedAt) - Date.parse(summary.provenance.startedAt);
				const successful = summary.status === "completed" && ["converged", "periodic"].includes(summary.convergence.state)
					&& (tutorial || (summary.support !== "unsupported" && summary.wallResolution.state !== "failed"));
				return reply({ schemaVersion: 1, mode: tutorial ? "tutorial-diagnostic" : "owned", airfoil: airfoil.name,
					resultId: stored.id, resources: Object.fromEntries(["summary", "history", "artifacts"].map(part => [part, `cfd-result://${stored.id}/${part}`])),
					result: { ...summary, liftToDrag: Number.isFinite(ratio) ? ratio : null, runtimeMs: Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null },
				}, !successful);
			} catch (error) { return failure(error, signal); }
		},
	};
}
