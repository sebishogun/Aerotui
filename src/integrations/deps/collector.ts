import { DEPENDENCY_CATALOG, FEATURE_CATALOG, isDependencyId, type DependencyId } from "./catalog";
import {
	createDependencyObservation, createDependencyReport,
	type DependencyObservation, type DependencyPlatform, type UnifiedDependencyReport,
} from "./report";

export interface DependencyCollectionOptions {
	readonly platform: DependencyPlatform;
	/** Routine inventory never asks adapters to run functional checks. */
	readonly mode?: DependencyProbeMode;
	readonly dependencies?: readonly string[];
	readonly features?: readonly string[];
	readonly concurrency?: number;
	readonly probeTimeoutMs?: number;
	readonly timeoutMs?: number;
	readonly signal?: AbortSignal;
}

export type DependencyProbeMode = "detect" | "verify";
export interface DependencyProbeContext {
	readonly signal: AbortSignal;
	readonly mode: DependencyProbeMode;
	/** Selected feature scope can distinguish tools belonging to separate setups. */
	readonly features?: readonly string[];
}
/** Adapters must pass this signal to every owned process/network operation. */
export type DependencyProbe = (id: DependencyId, context: DependencyProbeContext) => Promise<DependencyObservation>;

export interface CollectedDependencyReport extends UnifiedDependencyReport {
	readonly collection: Readonly<{
		mode: DependencyProbeMode;
		/** Scan completion is independent of selected feature readiness. */
		status: "completed" | "cancelled" | "timed-out" | "incomplete";
		/** Adapters that did not settle within the bounded cancellation grace. */
		unsettledDependencies: readonly DependencyId[];
	}>;
}

// Allows the process-tree runner's default 1.5s TERM-to-KILL escalation.
const PROBE_CLEANUP_GRACE_MS = 2000;

async function awaitProbeCleanup(pending: Promise<DependencyObservation>): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			pending.then(() => true),
			new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), PROBE_CLEANUP_GRACE_MS); }),
		]);
	} finally {
		clearTimeout(timer);
	}
}

function positiveBound(value: number, name: string, maximum: number): number {
	if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) {
		throw new TypeError(`${name} must be a positive integer <= ${maximum}`);
	}
	return value;
}

function inconclusive(id: DependencyId, reason: string, attempted: boolean): DependencyObservation {
	return {
		id, state: "not-checked", reason,
		checks: attempted ? [{ name: "dependency probe", level: "detection", outcome: "inconclusive", detail: reason }] : [],
		...(attempted ? { checkedAt: new Date().toISOString() } : {}),
	};
}

/**
 * Collect bounded evidence; timeout, cancellation and probe errors never mean missing.
 * Cancellation retains worker slots through cleanup. A total deadline may be
 * followed by up to 2s of shutdown; uncooperative adapters stop further scheduling.
 */
export async function collectDependencyReport(
	options: DependencyCollectionOptions,
	probe: DependencyProbe,
): Promise<CollectedDependencyReport> {
	const mode = options.mode ?? "detect";
	if (mode !== "detect" && mode !== "verify") throw new TypeError("Unknown dependency probe mode");
	const concurrency = positiveBound(options.concurrency ?? 4, "concurrency", 8);
	const probeTimeoutMs = positiveBound(options.probeTimeoutMs ?? 5000, "probeTimeoutMs", 120_000);
	const timeoutMs = positiveBound(options.timeoutMs ?? 20_000, "timeoutMs", 120_000);
	const initial = createDependencyReport({ platform: options.platform, features: options.features, observations: [] });
	const ids = new Set<DependencyId>();
	// Selected capabilities must not be starved by unrelated optional inventory.
	for (const feature of initial.selectedFeatures) {
		for (const group of FEATURE_CATALOG[feature].requirements) {
			for (const id of group) ids.add(id);
		}
	}
	for (const id of options.dependencies ?? Object.keys(DEPENDENCY_CATALOG).filter((id) =>
		DEPENDENCY_CATALOG[id as DependencyId].scope === "feature")) {
		if (!isDependencyId(id)) throw new TypeError(`Unknown dependency: ${id}`);
		ids.add(id);
	}
	const queue = [...ids];
	const observations = new Array<DependencyObservation>(queue.length);
	const controller = new AbortController();
	const unsettledDependencies = new Set<DependencyId>();
	let stopped: Exclude<CollectedDependencyReport["collection"]["status"], "completed"> | undefined;
	const stop = (status: NonNullable<typeof stopped>): void => {
		if (!controller.signal.aborted) { stopped = status; controller.abort(); }
	};
	const cancel = (): void => stop("cancelled");
	options.signal?.addEventListener("abort", cancel, { once: true });
	if (options.signal?.aborted) cancel();
	const timer = setTimeout(() => stop("timed-out"), timeoutMs);
	const stopReason = (): string => stopped === "cancelled" ? "Dependency check cancelled"
		: stopped === "incomplete" ? "Dependency probe cleanup did not finish; remaining checks stopped"
			: "Dependency report deadline reached";
	let next = 0;
	const inspect = async (id: DependencyId): Promise<DependencyObservation> => {
		const child = new AbortController();
		const relay = (): void => child.abort();
		controller.signal.addEventListener("abort", relay, { once: true });
		if (controller.signal.aborted) relay();
		let timedOut = false;
		let attempted = false;
		const probeTimer = setTimeout(() => { timedOut = true; child.abort(); }, probeTimeoutMs);
		const reason = (): string => stopped ? stopReason() : timedOut ? "Dependency check timed out" : "Dependency check cancelled";
		let onAbort: () => void = () => {};
		const aborted = new Promise<DependencyObservation>((resolve) => {
			onAbort = () => resolve(inconclusive(id, reason(), attempted));
			child.signal.addEventListener("abort", onAbort, { once: true });
			if (child.signal.aborted) onAbort();
		});
		try {
			if (child.signal.aborted) return inconclusive(id, reason(), false);
			const pending = Promise.resolve().then(() => {
				if (child.signal.aborted) return inconclusive(id, reason(), false);
				attempted = true;
				return probe(id, { signal: child.signal, mode, features: initial.selectedFeatures });
			}).then((observed) => {
				if (observed.id !== id) throw new TypeError("Probe returned a different dependency identity");
				return createDependencyObservation(observed);
			}).catch(() => inconclusive(id, "Dependency check failed or returned invalid evidence", attempted));
			const result = await Promise.race([pending, aborted]);
			if (!child.signal.aborted) return result;
			clearTimeout(probeTimer);
			const cancelled = inconclusive(id, reason(), attempted);
			if (!await awaitProbeCleanup(pending)) {
				unsettledDependencies.add(id);
				stop("incomplete");
			}
			return cancelled;
		} finally {
			clearTimeout(probeTimer);
			child.signal.removeEventListener("abort", onAbort);
			controller.signal.removeEventListener("abort", relay);
		}
	};
	const worker = async (): Promise<void> => {
		while (next < queue.length) {
			const index = next++;
			observations[index] = controller.signal.aborted
				? inconclusive(queue[index], stopReason(), false)
				: await inspect(queue[index]);
		}
	};
	try {
		await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
		return Object.freeze({
			...createDependencyReport({ platform: options.platform, features: initial.selectedFeatures, observations }),
			collection: Object.freeze({
				mode,
				status: stopped ?? "completed",
				unsettledDependencies: Object.freeze(queue.filter((id) => unsettledDependencies.has(id))),
			}),
		});
	} finally {
		clearTimeout(timer);
		options.signal?.removeEventListener("abort", cancel);
	}
}
