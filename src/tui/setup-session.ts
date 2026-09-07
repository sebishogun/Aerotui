import type { FeatureId } from "../integrations/deps/catalog";
import type { CollectedDependencyReport } from "../integrations/deps/collector";
import type { Su2SetupPlan } from "../integrations/cfd/su2/setup";
import type { Su2Activation } from "../integrations/cfd/su2/selection";
import type { OpenFOAMSetupPlan } from "../integrations/cfd/openfoam/setup";
import type { OpenFOAMActivation } from "../integrations/cfd/openfoam/selection";

export type SetupPlan = Su2SetupPlan | OpenFOAMSetupPlan;
export const isOpenFOAMSetupFeature = (feature: FeatureId): boolean => feature === "openfoam" || feature === "openfoam-fields";

export interface SetupView {
	readonly feature: FeatureId;
	readonly phase: "summary" | "paths" | "review";
	readonly busy: boolean;
	readonly solverPath: string;
	readonly gmshPath: string;
	readonly activationPath: string;
	readonly report?: CollectedDependencyReport;
	readonly plan?: SetupPlan;
	readonly message: string;
	readonly error?: string;
}
export interface SetupAdapters {
	report(feature: FeatureId, verify: boolean, signal: AbortSignal): Promise<CollectedDependencyReport>;
	plan(solver: string, gmsh: string, signal: AbortSignal): Promise<Su2SetupPlan>;
	apply(plan: Su2SetupPlan, signal: AbortSignal, progress: (message: string) => void): Promise<Su2Activation>;
	readonly openfoam: {
		paths(signal: AbortSignal): Promise<Pick<SetupView, "activationPath" | "solverPath" | "gmshPath">>;
		plan(activation: string, solver: string, gmsh: string, signal: AbortSignal): Promise<OpenFOAMSetupPlan>;
		apply(plan: OpenFOAMSetupPlan, signal: AbortSignal, progress: (message: string) => void): Promise<OpenFOAMActivation>;
	};
}
const defaults: SetupAdapters = {
	report: async (feature, verify, signal) => (await import("../integrations/deps/host-probe")).getHostDependencyReport({
		features: [feature], dependencies: [], mode: verify ? "verify" : "detect", signal,
	}),
	plan: async (executable, gmshExecutable, signal) => (await import("../integrations/cfd/su2/setup")).planSu2Setup({ executable, gmshExecutable, signal }),
	apply: async (plan, signal, onProgress) => (await import("../integrations/cfd/su2/setup")).activateSu2Setup(plan, { approvedDigest: plan.digest, signal, onProgress }),
	openfoam: {
		paths: async signal => {
			const selected = await (await import("../integrations/cfd/openfoam/selection")).readOpenFOAMActivation();
			signal.throwIfAborted();
			// Keep the saved paths editable even when a selected program needs repair.
			if (selected.active) return { activationPath: selected.active.activation.path,
				solverPath: selected.active.tools.foamRun.path, gmshPath: selected.active.tools.gmsh.path };
			const facts = selected.error ? null : await (await import("../integrations/cfd/openfoam/detection-cache")).detectCachedOpenFOAMInstallation(signal);
			signal.throwIfAborted();
			return { activationPath: facts?.activationScript ?? "", solverPath: facts?.executablePaths.foamRun ?? "", gmshPath: facts?.executablePaths.gmsh ?? "" };
		},
		plan: async (activationScript, executable, gmshExecutable, signal) => (await import("../integrations/cfd/openfoam/setup")).planOpenFOAMSetup({
			activationScript, executable: executable || undefined, gmshExecutable: gmshExecutable || undefined, signal,
		}),
		apply: async (plan, signal, onProgress) => (await import("../integrations/cfd/openfoam/setup")).activateOpenFOAMSetup(plan, { approvedDigest: plan.digest, signal, onProgress }),
	},
};
export class SetupSessionRegistry {
	private closing = false;
	private readonly sessions = new Set<{ dispose(): Promise<void> }>();
	add(session: { dispose(): Promise<void> }): boolean { if (this.closing) return false; this.sessions.add(session); return true; }
	remove(session: { dispose(): Promise<void> }): void { this.sessions.delete(session); }
	async shutdown(): Promise<void> {
		this.closing = true;
		await Promise.allSettled([...this.sessions].map(session => session.dispose()));
	}
}
const registry = new SetupSessionRegistry();
export async function shutdownSetupSessions(): Promise<void> {
	await registry.shutdown();
}

/** Own one overlay's work through cancellation and publication, including app shutdown. */
export function createSetupSession(feature: FeatureId, onChange: (view: SetupView) => void, adapters: SetupAdapters = defaults, owner = registry) {
	let view: SetupView = { feature, phase: "summary", busy: false, solverPath: "", gmshPath: "", activationPath: "", message: "Choose a feature to inspect its setup." };
	let closed = false, controller: AbortController | undefined, pending: Promise<void> | undefined;
	const update = (patch: Partial<SetupView>): void => {
		view = Object.freeze({ ...view, ...patch });
		if (!closed) onChange(view);
	};
	const work = (operation: (signal: AbortSignal) => Promise<void>): Promise<void> => {
		if (closed || pending) return pending ?? Promise.resolve();
		controller = new AbortController();
		const owned = controller;
		update({ busy: true, error: undefined });
		pending = Promise.resolve().then(() => { owned.signal.throwIfAborted(); return operation(owned.signal); }).catch(error => {
			update({ phase: view.phase === "review" ? "paths" : view.phase,
				message: owned.signal.aborted ? "Check cancelled. The saved selection is unchanged." : "Setup needs attention. Review the paths and try again.",
				error: owned.signal.aborted ? undefined : error instanceof Error ? error.message : String(error), plan: undefined });
		}).finally(() => { controller = undefined; pending = undefined; update({ busy: false }); });
		return pending;
	};
	const inspect = (verify = false): Promise<void> => work(async signal => {
		const selected = view.feature;
		update({ phase: "summary", report: undefined, plan: undefined, message: verify ? "Checking that the tools work. Esc cancels." : "Looking for this feature's tools…" });
		const report = await adapters.report(selected, verify, signal);
		signal.throwIfAborted();
		const paths = isOpenFOAMSetupFeature(selected) ? await adapters.openfoam.paths(signal) : {
			solverPath: selected === "su2" ? report.dependencies.su2.path ?? "" : "",
			gmshPath: selected === "su2" ? report.dependencies.gmsh.path ?? "" : "", activationPath: "",
		};
		signal.throwIfAborted();
		update({ report, message: report.collection.status !== "completed" ? `Inspection ${report.collection.status}; readiness is unverified.`
			: report.ready ? "Selected feature checks passed." : "Review the checks below.",
			...paths });
	});
	const session = {
		get view(): SetupView { return view; },
		inspect,
		selectFeature(selected: FeatureId): Promise<void> {
			if (closed || pending) return pending ?? Promise.resolve();
			update({ feature: selected, phase: "summary", report: undefined, plan: undefined, solverPath: "", gmshPath: "", activationPath: "" });
			return inspect();
		},
		editPaths(): void {
			if (closed || pending || (view.feature !== "su2" && !isOpenFOAMSetupFeature(view.feature))) return;
			update({ phase: "paths", plan: undefined, error: undefined, message: isOpenFOAMSetupFeature(view.feature)
				? "Select the OpenFOAM activation script and tools. Enter reviews the setup."
				: "Enter the paths to SU2_CFD and Gmsh. Enter reviews the proposed setup." });
		},
		setPaths(solverPath: string, gmshPath: string, activationPath = view.activationPath): void {
			if (closed || pending || view.phase !== "paths") return;
			update({ solverPath, gmshPath, activationPath, plan: undefined, error: undefined });
		},
		setActivationPath(activationPath: string): void {
			if (closed || pending || view.phase !== "paths" || !isOpenFOAMSetupFeature(view.feature)) return;
			// A different installation must not retain the previous installation's
			// optional build override. The independent Gmsh choice stays editable.
			update({ activationPath, solverPath: activationPath === view.activationPath ? view.solverPath : "",
				plan: undefined, error: undefined });
		},
		preview(): Promise<void> {
			if ((view.feature !== "su2" && !isOpenFOAMSetupFeature(view.feature)) || view.phase !== "paths") return Promise.resolve();
			return work(async signal => {
				update({ message: "Reading the selected files…", plan: undefined });
				const plan = isOpenFOAMSetupFeature(view.feature)
					? await adapters.openfoam.plan(view.activationPath, view.solverPath, view.gmshPath, signal)
					: await adapters.plan(view.solverPath, view.gmshPath, signal);
				signal.throwIfAborted();
				update({ phase: "review", plan, message: "Review this setup. Press a to verify and save this exact selection." });
			});
		},
		apply(): Promise<void> {
			const plan = view.plan;
			if (view.phase !== "review" || !plan) return Promise.resolve();
			const selected = view.feature;
			return work(async signal => {
				update({ report: undefined, message: "Verifying the selected tools. Esc cancels." });
				if (plan.route === "existing-foundation13") {
					if (!isOpenFOAMSetupFeature(selected)) throw new Error("Setup feature changed; review again.");
					await adapters.openfoam.apply(plan, signal, message => update({ message }));
				} else {
					if (selected !== "su2") throw new Error("Setup feature changed; review again.");
					await adapters.apply(plan, signal, message => update({ message }));
				}
				// Activation owns its atomic commit point. A late abort cannot mask it.
				update({ phase: "summary", plan: undefined, message: plan.route === "existing-foundation13"
					? "OpenFOAM selection saved. Model and field checks passed; CFD accuracy is unqualified."
					: "Selected pair saved. Setup operation passed; CFD accuracy is unqualified." });
				if (closed || signal.aborted) return;
				try {
					const report = await adapters.report(selected, false, signal);
					if (!signal.aborted) update({ report });
				} catch { /* The selection was applied; a later refresh can inspect it. */ }
			});
		},
		async cancel(): Promise<void> { controller?.abort(); await pending; },
		async dispose(): Promise<void> {
			closed = true; controller?.abort(); await pending; owner.remove(session);
		},
	};
	if (!owner.add(session)) closed = true;
	return session;
}
