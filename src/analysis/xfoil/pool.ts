/**
 * XFOIL Process Pool
 *
 * Manages a pool of XFOIL workers for parallel execution.
 * Useful for batch analysis across multiple Reynolds numbers or airfoils.
 */

import type { AeroResult, Airfoil, Polar } from "../../core/types";
import { type XfoilFlowConditions, type XfoilRequestOptions, type XfoilResult, XfoilWrapper } from "./wrapper";

// =============================================================================
// Types
// =============================================================================

export interface PoolOptions {
	/** Number of workers (default: 4) */
	workers?: number;
	/** Max queue size (default: 100) */
	maxQueueSize?: number;
	/** XFOIL binary path */
	xfoilPath?: string;
}

export interface PoolJob<T = unknown> {
	id: string;
	/**
	 * Runs with the worker processQueue reserved for this job. Queued jobs must
	 * NOT acquire/release themselves — the old self-acquire pattern double-
	 * booked workers: processQueue's acquire could take the last free worker,
	 * the job's inner acquire then threw "No worker available", and when both
	 * succeeded the double release duplicated workers in the free list.
	 */
	execute: (worker: XfoilWrapper) => Promise<T>;
	resolve: (value: T) => void;
	reject: (reason: unknown) => void;
	signal?: AbortSignal;
	onAbort?: () => void;
}

export interface PoolStats {
	activeWorkers: number;
	queuedJobs: number;
	completedJobs: number;
	failedJobs: number;
}

function asAeroResult(result: XfoilResult): AeroResult {
	return {
		alpha: result.alpha,
		CL: result.CL,
		CD: result.CD,
		CM: result.CM,
		CDp: result.CDp,
		Top_Xtr: result.Top_Xtr,
		Bot_Xtr: result.Bot_Xtr,
		source: "xfoil",
		converged: result.converged,
	};
}

function detachAbort(job: PoolJob): void {
	if (job.onAbort) {
		job.signal?.removeEventListener("abort", job.onAbort);
		job.onAbort = undefined;
	}
}

// =============================================================================
// XFOIL Process Pool
// =============================================================================

export class XfoilProcessPool {
	private workers: XfoilWrapper[] = [];
	private availableWorkers: XfoilWrapper[] = [];
	private jobQueue: PoolJob[] = [];
	private options: Required<PoolOptions>;
	private stats: PoolStats;
	private initialized = false;

	constructor(options: PoolOptions = {}) {
		this.options = {
			workers: options.workers || 4,
			maxQueueSize: options.maxQueueSize || 100,
			// Empty means the worker follows the current shared default selection.
			xfoilPath: options.xfoilPath || "",
		};
		this.stats = {
			activeWorkers: 0,
			queuedJobs: 0,
			completedJobs: 0,
			failedJobs: 0,
		};
	}

	/**
	 * Initialize the pool
	 */
	async initialize(): Promise<void> {
		if (this.initialized) return;

		for (let i = 0; i < this.options.workers; i++) {
			const worker = new XfoilWrapper({ binary: this.options.xfoilPath });
			this.workers.push(worker);
			this.availableWorkers.push(worker);
		}

		this.initialized = true;
	}

	/**
	 * Shutdown the pool
	 */
	async shutdown(): Promise<void> {
		// Clear queue
		for (const job of this.jobQueue) {
			detachAbort(job);
			job.reject(new Error("Pool shutdown"));
		}
		this.jobQueue = [];
		this.stats.queuedJobs = 0;

		// Clear workers
		this.workers = [];
		this.availableWorkers = [];
		this.initialized = false;
	}

	/**
	 * Get pool statistics
	 */
	getStats(): PoolStats {
		return {
			...this.stats,
			// Count against the workers that actually EXIST: after shutdown
			// workers[] is empty, so options.workers - availableWorkers.length
			// reported phantom busy workers (and went negative when a zombie
			// worker was repopulated into the free list).
			activeWorkers: this.workers.length - this.availableWorkers.length,
			queuedJobs: this.jobQueue.length,
		};
	}

	/**
	 * Acquire a worker from the pool
	 */
	private acquireWorker(): XfoilWrapper | undefined {
		return this.availableWorkers.pop();
	}

	/**
	 * Release a worker back to the pool
	 */
	private releaseWorker(worker: XfoilWrapper): void {
		// Only return the worker to the pool it was acquired from. After
		// shutdown() (or a shutdown + re-init) workers[] is a DIFFERENT
		// generation — pushing the old worker back would repopulate a dead
		// pool (invalid stats) or inject a zombie into the new one.
		if (!this.workers.includes(worker)) return;
		this.availableWorkers.push(worker);
		this.processQueue();
	}

	/**
	 * Process the job queue
	 */
	private processQueue(): void {
		while (this.jobQueue.length > 0 && this.availableWorkers.length > 0) {
			const job = this.jobQueue.shift()!;
			this.stats.queuedJobs--;
			detachAbort(job);
			if (job.signal?.aborted) {
				job.reject(job.signal.reason);
				continue;
			}
			// Dequeue, reserve and start in the same turn. A dispatched
			// request releases its worker only when its operation settles.
			const worker = this.acquireWorker()!;

			// Execute job with the worker reserved above
			job
				.execute(worker)
				.then((result) => {
					this.stats.completedJobs++;
					job.resolve(result);
				})
				.catch((error) => {
					this.stats.failedJobs++;
					job.reject(error);
				})
				.finally(() => {
					this.releaseWorker(worker);
				});
		}
	}

	/**
	 * Submit a job to the pool
	 */
	private submit<T>(execute: (worker: XfoilWrapper) => Promise<T>, signal?: AbortSignal): Promise<T> {
		return new Promise((resolve, reject) => {
			signal?.throwIfAborted();
			if (this.jobQueue.length >= this.options.maxQueueSize) {
				reject(new Error("Pool queue full"));
				return;
			}

			const job: PoolJob<T> = {
				id: `job_${Date.now()}_${Math.random().toString(36).slice(2)}`,
				execute,
				resolve: resolve as (value: unknown) => void,
				reject,
				signal,
			};

			this.jobQueue.push(job as PoolJob);
			this.stats.queuedJobs++;
			if (signal) {
				job.onAbort = () => {
					const index = this.jobQueue.indexOf(job as PoolJob);
					if (index < 0) return;
					this.jobQueue.splice(index, 1);
					this.stats.queuedJobs--;
					detachAbort(job as PoolJob);
					reject(signal.reason);
				};
				signal.addEventListener("abort", job.onAbort, { once: true });
			}
			this.processQueue();
		});
	}

	// ===========================================================================
	// High-Level API
	// ===========================================================================

	/**
	 * Analyze single point
	 */
	async analyze(
		airfoil: Airfoil,
		options: XfoilFlowConditions,
		request?: XfoilRequestOptions,
	): Promise<AeroResult> {
		const signal = request?.signal;
		signal?.throwIfAborted();
		await this.initialize();
		signal?.throwIfAborted();
		const execution = signal && { signal };

		const worker = this.acquireWorker();
		if (!worker) {
			return this.submit(
				async (w) => asAeroResult(await w.analyze(airfoil, options, execution)),
				signal,
			);
		}

		try {
			return asAeroResult(await worker.analyze(airfoil, options, execution));
		} finally {
			this.releaseWorker(worker);
		}
	}

	/**
	 * Run analysis on multiple airfoils in parallel
	 */
	async analyzeMultiple(
		jobs: Array<{ airfoil: Airfoil; options: XfoilFlowConditions }>,
	): Promise<AeroResult[]> {
		await this.initialize();

		const promises = jobs.map((job) => this.analyze(job.airfoil, job.options));
		return Promise.all(promises);
	}

	/**
	 * Generate polars at multiple Reynolds numbers in parallel
	 */
	async generatePolarSweep(
		airfoil: Airfoil,
		alphaRange: { start: number; end: number; step: number },
		reNumbers: number[],
		options: { Mach?: number; Ncrit?: number } = {},
	): Promise<Polar[]> {
		await this.initialize();

		const promises = reNumbers.map((Re) =>
			this.submit(async (worker) => {
				{
					const result = await worker.generatePolar(airfoil, alphaRange, Re, {
						Mach: options.Mach,
						Ncrit: options.Ncrit,
					});

					const polar: Polar = {
						airfoil,
						Re,
						Mach: options.Mach || 0,
						Ncrit: options.Ncrit || 9,
						points: result.points.map((p) => ({
							alpha: p.alpha,
							CL: p.CL,
							CD: p.CD,
							CM: p.CM,
							CDp: p.CDp,
							Top_Xtr: p.Top_Xtr,
							Bot_Xtr: p.Bot_Xtr,
							source: "xfoil",
							converged: p.converged,
						})),
						source: "xfoil",
						timestamp: new Date(),
						convergenceStats: result.convergenceStats,
					};

					return polar;
				}
			}),
		);

		return Promise.all(promises);
	}

	/**
	 * Compare multiple airfoils at the same conditions
	 */
	async compareAirfoils(
		airfoils: Airfoil[],
		alpha: number,
		Re: number,
		options: { Mach?: number; Ncrit?: number } = {},
	): Promise<Map<string, AeroResult>> {
		await this.initialize();

		const results = new Map<string, AeroResult>();

		const promises = airfoils.map((airfoil) =>
			this.analyze(airfoil, {
				alpha,
				Re,
				Mach: options.Mach,
				Ncrit: options.Ncrit,
			}).then((result) => {
				results.set(airfoil.name, result);
			}),
		);

		await Promise.all(promises);
		return results;
	}
}

// =============================================================================
// Singleton Pool Manager
// =============================================================================

let _pool: XfoilProcessPool | null = null;

/**
 * Get or create the global XFOIL process pool
 */
export function getXfoilPool(options?: PoolOptions): XfoilProcessPool {
	if (!_pool) {
		_pool = new XfoilProcessPool(options);
	}
	return _pool;
}

/**
 * Shutdown the global pool
 */
export async function shutdownXfoilPool(): Promise<void> {
	if (_pool) {
		await _pool.shutdown();
		_pool = null;
	}
}

// =============================================================================
// Convenience Functions
// =============================================================================

/**
 * Run parallel Re sweep using the pool
 */
export async function parallelReSweep(
	airfoil: Airfoil,
	alphaRange: { start: number; end: number; step: number },
	reNumbers: number[],
	options?: PoolOptions & { Mach?: number; Ncrit?: number },
): Promise<Polar[]> {
	const pool = getXfoilPool(options);
	return pool.generatePolarSweep(airfoil, alphaRange, reNumbers, options);
}

/**
 * Compare airfoils in parallel using the pool
 */
export async function parallelCompare(
	airfoils: Airfoil[],
	alpha: number,
	Re: number,
	options?: PoolOptions & { Mach?: number; Ncrit?: number },
): Promise<Map<string, AeroResult>> {
	const pool = getXfoilPool(options);
	return pool.compareAirfoils(airfoils, alpha, Re, options);
}

/**
 * Batch analyze using the pool
 */
export async function parallelAnalyze(
	jobs: Array<{ airfoil: Airfoil; options: XfoilFlowConditions }>,
	poolOptions?: PoolOptions,
): Promise<AeroResult[]> {
	const pool = getXfoilPool(poolOptions);
	return pool.analyzeMultiple(jobs);
}
