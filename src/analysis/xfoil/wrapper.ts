/**
 * XFOIL Binary Wrapper
 * Subprocess-based interface to XFOIL for high-fidelity analysis
 */

import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { copyFile, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve as resolvePath } from "node:path";
import { type Subprocess, spawn } from "bun";
import { SupervisorChannelPreparationError } from "../../integrations/native-supervisor-channels";
import {
	SupervisorCaptureError,
	type SupervisorCaptureCompletion,
	type SupervisorOutputCapture,
} from "../../integrations/native-supervisor-output";
import { SupervisorProtocolError } from "../../integrations/native-supervisor-protocol";
import { findScientificExecutable } from "../../integrations/scientific-executable";
import { compressibilityInfo } from "../../core/compressibility";
import { computeSurfaceAmplification } from "../transition";
import { exportAirfoilDat } from "../../core/airfoil";
import { parseAirfoilDat } from "../../core/airfoil";
import type { AlphaSegment } from "../../core/alpha-distribution";
import { chordDistPanelNodes } from "../../core/paneling";
import { MAX_ANALYSIS_POINTS, polarAlphas } from "../../core/sweep";
import type {
	Airfoil,
	BoundaryLayerData,
	BoundaryLayerPoint,
	CpDistribution,
	FlowConditions,
	InverseDesignResult,
	MdesOptions,
	PanelParameters,
	QdesOptions,
	SeparationInfo,
	TargetCpDistribution,
} from "../../core/types";
import {
	DEFAULT_PANEL_PARAMETERS,
	DEFAULT_RETRY_STRATEGY,
	PANEL_PRESETS,
	type RetryStrategy,
} from "../../core/types";
import { parseAnalysisOutput, parseHingeMomentOutput, parseInviscidOutput, parsePolarOutput } from "./parsers";
export { parseHingeMomentOutput } from "./parsers";

// Monotonic suffix so temp files don't collide when several wrappers spawn in the SAME
// millisecond — the worker pool starts all workers in one tick, so `Date.now()` alone
// produced identical names (one worker read/wrote another's file).
let xfoilTmpSeq = 0;
const uniqueTmp = (prefix: string, ext: string): string =>
	join(tmpdir(), `${prefix}_${process.pid}_${Date.now()}_${xfoilTmpSeq++}.${ext}`);

const XFOIL_INPUT_FILE = Symbol("xfoilInputFile");
type XfoilCommandList = string[] & { [XFOIL_INPUT_FILE]?: string };

/** Bound native work before builders; return the existing reporting/recovery count. */
function xfoilSweepPoints(
	range: { start: number; end: number; step: number },
	mode: "alpha" | "CL",
): number {
	const { start, end, step } = range;
	if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step)) {
		throw new Error("XFOIL sweep range values must be finite");
	}
	if (step === 0) throw new Error("XFOIL sweep step must be non-zero");
	const magnitude = Math.abs(step);
	const span = Math.abs(end - start);
	if (!Number.isFinite(span)) throw new Error("XFOIL sweep span must be finite");
	const direction = Math.sign(end - start);
	if (direction !== 0 && (start + direction * magnitude === start || end - direction * magnitude === end)) {
		throw new Error("XFOIL sweep step does not make floating-point progress");
	}
	// Bound the native sequence even when the legacy reporting/recovery path
	// treats a tiny step as one point. Otherwise that special case hides work.
	const intervals = span / magnitude;
	const count = (mode === "alpha" ? Math.ceil(intervals) : Math.floor(intervals + 1e-9)) + 1;
	if (!Number.isSafeInteger(count) || count > MAX_ANALYSIS_POINTS) {
		throw new Error(`XFOIL allows at most ${MAX_ANALYSIS_POINTS} sweep points; split the request`);
	}
	if (!Number.isFinite(start + (count - 1) * magnitude * direction)) {
		throw new Error("XFOIL sweep point arithmetic must remain finite");
	}
	// Keep the existing tiny-step recovery policy. Expanding it to `count`
	// would repeat hundreds of identical toFixed(6) fallback angles.
	return magnitude > 1e-12 ? count : 1;
}

function validateSweepReynolds(Re: number): void {
	if (!Number.isFinite(Re) || Re <= 0) throw new Error("Reynolds number must be finite and positive");
}

// Stock XFOIL's MDES/QDES specify the target Qspec through the GUI cursor (MODI/MARK),
// which can't be driven from a headless stdin stream — so the target Cp never reaches the
// solver and it only smooths the airfoil toward its own baseline distribution. Surfaced on
// every inverse-design result so the output isn't misread as a true target match.
const HEADLESS_INVERSE_NOTE =
	"Headless XFOIL can't set an arbitrary target Qspec (that's a GUI-cursor operation), " +
	"so this is a Qspec-smoothing refinement of the baseline, NOT a match to the target Cp.";


// =============================================================================
// Types
// =============================================================================

export interface XfoilConfig {
	/** Path to XFOIL binary */
	binary?: string;
	/** Timeout in milliseconds */
	timeout?: number;
	/** Maximum viscous iterations */
	maxIterations?: number;
	/** Default panel parameters */
	panelParams?: PanelParameters;
}

export interface XfoilRequestOptions {
	readonly signal?: AbortSignal;
}

function isXfoilOwnershipFailure(error: unknown): boolean {
	return error instanceof Error && "kind" in error && error.kind === "ownership";
}

function mustRetainXfoilFiles(error: unknown, signal?: AbortSignal): boolean {
	// Caller-controlled abort reasons do not by themselves imply a live owner.
	return isXfoilOwnershipFailure(error) && !(signal?.aborted && error === signal.reason);
}

/** These failures cannot authorize numerical recovery or engine fallback. */
export function isXfoilMandatoryFailure(error: unknown): boolean {
	// A capture outcome error does not distinguish a solver exit from missing proof.
	return error instanceof SupervisorCaptureError ||
		error instanceof SupervisorChannelPreparationError ||
		error instanceof SupervisorProtocolError ||
		error instanceof XfoilPrelaunchRecordError ||
		error instanceof XfoilAdmissionError ||
		error instanceof XfoilStoppedError ||
		isXfoilOwnershipFailure(error);
}

interface XfoilExecutionOptions extends XfoilRequestOptions {
	timeoutMs?: number;
	inactivityMs?: number;
	/** Called with accumulated stdout after every chunk. */
	onChunk?: (accumulated: string) => void;
}

export interface XfoilOwnerRetirement {
	/** Request retirement. Fulfillment acknowledges the request, not retirement. */
	request(): Promise<void>;
	/** Verify the same owner's helper/descendants and transport are retired. Exit or EOF alone is not proof. */
	proveRetired(): Promise<void>;
}

interface XfoilOwnedExecution {
	capture: SupervisorOutputCapture;
	completion: SupervisorCaptureCompletion;
	/** Pre-START ownership handshake; absent in transports already observing execution. */
	prelaunch?: {
		/** Fulfill only after the required private job identity is durable. */
		persistIdentity(): Promise<void>;
		/** Drop the parent's reference to unfinished I/O without awaiting it. */
		detachPersistence?(): void;
		/** Commit START synchronously, with no deferred launch work. */
		start(): undefined;
	};
	/** Read the owner's latched first stop cause after completion, not the current signal state. */
	callerInitiatedStop?: () => boolean;
	/** Request STOP on peer quarantine or shutdown. Delivery or acknowledgement is not settlement. */
	requestStop?(): void | Promise<void>;
	/** Detach parent handles at shutdown without blocking or starting filesystem work. */
	handoffOnShutdown?(): void;
	/** Absent if the owner lacks a way to independently prove retirement. */
	retirement?: XfoilOwnerRetirement;
}

/** An injected owner supplies capture and completion evidence, never raw output. */
export type XfoilOwnedTransport = (
	commands: string[],
	options: XfoilExecutionOptions | undefined,
	directory: string,
	/** Prepared transports call this immediately before invoking their launcher. */
	authorizeLaunch: () => void,
) => Promise<XfoilOwnedExecution>;

/** Minimum-record failure before the prepared transport invoked its launcher. */
export class XfoilPrelaunchRecordError extends Error {
	readonly kind = "prelaunch-record";
	constructor(readonly workspace: string, cause: unknown) {
		super(`XFOIL minimum job record could not be proved: ${workspace}`, { cause });
		this.name = "XfoilPrelaunchRecordError";
	}
}

class XfoilWorkspaceOwnershipError extends Error {
	readonly kind = "ownership";
	readonly #ownedWorkspace: string;
	readonly #ownedCommandInput: string | undefined;
	#retirement: XfoilOwnerRetirement | undefined;
	#retirementPass: Promise<void> | undefined;
	#provedRetired = false;

	constructor(
		readonly workspace: string, readonly commandInput: string | undefined, cause: unknown,
		retirement?: XfoilOwnerRetirement,
	) {
		super(`XFOIL workspace retained without completion proof: ${workspace}`, { cause });
		this.name = "XfoilWorkspaceOwnershipError";
		this.#ownedWorkspace = workspace;
		this.#ownedCommandInput = commandInput;
		this.#retirement = retirement;
	}

	/** Explicit only. A failed pass leaves the owner registered and may be retried. */
	retire(): Promise<void> {
		if (this.#retirementPass) return this.#retirementPass;
		const retirement = this.#retirement;
		if (!retirement && !this.#provedRetired) {
			return Promise.reject(new Error("No XFOIL retirement proof source", { cause: this }));
		}
		const pass = Promise.resolve().then(async () => {
			if (retirement) {
				await retirement.request();
				await retirement.proveRetired();
				this.#provedRetired = true;
				this.#retirement = undefined;
			}
			await rm(this.#ownedWorkspace, { recursive: true, force: true });
			if (this.#ownedCommandInput) await rm(this.#ownedCommandInput, { force: true });
			if (retainedXfoilOwners.delete(this)) releaseXfoilOwnerSlot();
		});
		this.#retirementPass = pass;
		void pass.catch(() => { this.#retirementPass = undefined; });
		return pass;
	}
}

class XfoilAdmissionError extends Error {
	readonly kind = "admission";
	constructor(message: string, cause?: XfoilWorkspaceOwnershipError) {
		super(message, { cause });
		this.name = "XfoilAdmissionError";
	}
}

class XfoilShutdownDeadlineError extends Error {
	constructor() {
		super("XFOIL shutdown deadline elapsed without ownership proof");
		this.name = "XfoilShutdownDeadlineError";
	}
}

// Shared by batch wrappers, including pool workers. Only explicit, proved
// retirement removes an entry; a second retained owner keeps admission closed.
const retainedXfoilOwners = new Map<XfoilWorkspaceOwnershipError, ActiveXfoilOwner>();
const XFOIL_OWNER_LIMIT = 8;
const XFOIL_WAITER_LIMIT = 128;
const XFOIL_SHUTDOWN_DEADLINE_MS = 5000;
let reservedXfoilOwnerSlots = 0;
let xfoilShutdown: Promise<void> | undefined;
const xfoilOwnerWaiters = new Set<{
	grant(): void;
	refuse(error: unknown): void;
}>();
interface ActiveXfoilOwner {
	execution?: XfoilOwnedExecution;
	pendingPersistence?: NonNullable<XfoilOwnedExecution["prelaunch"]>;
	stopRequested: boolean;
	handoffError?: XfoilShutdownDeadlineError;
	detached: ReturnType<typeof Promise.withResolvers<never>>;
	finished: ReturnType<typeof Promise.withResolvers<void>>;
}
const activeXfoilOwners = new Set<ActiveXfoilOwner>();

function closedXfoilAdmission(cause: XfoilWorkspaceOwnershipError): XfoilAdmissionError {
	return new XfoilAdmissionError(`XFOIL batch admission closed pending owner retirement: ${cause.workspace}`, cause);
}

function shutdownXfoilAdmission(): XfoilAdmissionError {
	return new XfoilAdmissionError("XFOIL batch admission closed for application shutdown");
}

function throwIfXfoilAdmissionClosed(): void {
	if (xfoilShutdown) throw shutdownXfoilAdmission();
	if (retainedXfoilOwners.size === 0) return;
	const retained = retainedXfoilOwners.keys().next().value;
	if (retained) throw closedXfoilAdmission(retained);
}

function reserveXfoilOwnerSlot(signal?: AbortSignal): void | Promise<void> {
	if (reservedXfoilOwnerSlots < XFOIL_OWNER_LIMIT) {
		reservedXfoilOwnerSlots++;
		return;
	}
	if (xfoilOwnerWaiters.size >= XFOIL_WAITER_LIMIT) {
		throw new XfoilAdmissionError(`XFOIL batch admission queue is full (${XFOIL_WAITER_LIMIT} waiters)`);
	}
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const onAbort = () => waiter.refuse(signal?.reason);
	const detach = () => {
		xfoilOwnerWaiters.delete(waiter);
		signal?.removeEventListener("abort", onAbort);
	};
	const waiter = {
		grant() {
			detach();
			reservedXfoilOwnerSlots++;
			resolve();
		},
		refuse(error: unknown) {
			detach();
			reject(error);
		},
	};
	xfoilOwnerWaiters.add(waiter);
	signal?.addEventListener("abort", onAbort, { once: true });
	return promise;
}

function releaseXfoilOwnerSlot(): void {
	reservedXfoilOwnerSlots--;
	if (!xfoilShutdown && retainedXfoilOwners.size === 0 && xfoilOwnerWaiters.size !== 0) {
		xfoilOwnerWaiters.values().next().value?.grant();
	}
}

function deliverXfoilStop(owner: ActiveXfoilOwner): void {
	try {
		const delivery = owner.execution?.requestStop?.();
		if (delivery) void delivery.catch(() => {});
	} catch {
		// STOP delivery is best-effort. The independent proof path still owns
		// the slot and reports the eventual outcome; keep notifying peers.
	}
}

function requestXfoilStop(owner: ActiveXfoilOwner): void {
	if (owner.stopRequested) return;
	owner.stopRequested = true;
	deliverXfoilStop(owner);
}

function detachXfoilPersistence(owner: ActiveXfoilOwner): void {
	const pending = owner.pendingPersistence;
	owner.pendingPersistence = undefined;
	try { pending?.detachPersistence?.(); }
	catch { /* Detachment is not ownership proof; continue shutdown handoff. */ }
}

function observeXfoilPrelaunch(
	owner: ActiveXfoilOwner, execution: XfoilOwnedExecution, signal?: AbortSignal,
): ReturnType<SupervisorOutputCapture["consumeOwned"]> {
	const output = execution.capture.consumeOwned(execution.completion);
	const prelaunch = execution.prelaunch;
	if (!prelaunch) return output;

	let started = false;
	let settled = false;
	const proof = output.then(outcome => {
		settled = true;
		if (!started && !("kind" in outcome)) {
			throw new SupervisorCaptureError("outcome", "XFOIL reported successful output before START");
		}
		return outcome;
	}, cause => {
		settled = true;
		throw cause;
	});
	const canStart = () =>
		!settled && !xfoilShutdown && !owner.stopRequested && !owner.handoffError && !signal?.aborted;
	if (!canStart()) {
		requestXfoilStop(owner);
		return proof;
	}

	const prepare = async () => {
		owner.pendingPersistence = prelaunch;
		try {
			await prelaunch.persistIdentity();
		} catch (cause) {
			// A failure after revocation cannot replace the shutdown/settlement outcome.
			if (canStart()) {
				requestXfoilStop(owner);
				throw cause;
			}
		} finally {
			owner.pendingPersistence = undefined;
		}
		if (canStart()) {
			try {
				prelaunch.start();
				started = true;
			} catch (cause) {
				requestXfoilStop(owner);
				throw cause;
			}
		} else if (!settled) {
			requestXfoilStop(owner);
		}
		return proof;
	};
	// An unresolved identity write cannot delay a STOP receipt or hold the
	// request open after the shutdown coordinator detaches it.
	return Promise.race([proof, prepare()]);
}

function quarantineXfoilOwner(retained: XfoilWorkspaceOwnershipError, failed: ActiveXfoilOwner): void {
	retainedXfoilOwners.set(retained, failed);
	if (xfoilOwnerWaiters.size !== 0) {
		const error = closedXfoilAdmission(retained);
		for (const waiter of xfoilOwnerWaiters) waiter.refuse(error);
	}
	for (const owner of activeXfoilOwners) {
		if (owner !== failed) requestXfoilStop(owner);
	}
}

function deliverXfoilShutdownHandoff(owner: ActiveXfoilOwner): void {
	const execution = owner.execution;
	owner.execution = undefined;
	try { execution?.handoffOnShutdown?.(); }
	catch { /* A failed detachment is not proof; retain staging and continue. */ }
}

function handoffXfoilOwner(owner: ActiveXfoilOwner, error: XfoilShutdownDeadlineError): void {
	if (owner.handoffError) return;
	owner.handoffError = error;
	owner.detached.reject(error);
	detachXfoilPersistence(owner);
	deliverXfoilShutdownHandoff(owner);
}

async function finishXfoilShutdown(): Promise<void> {
	const active = [...activeXfoilOwners];
	if (active.length === 0 && retainedXfoilOwners.size === 0) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<true>(resolve => { timer = setTimeout(() => resolve(true), XFOIL_SHUTDOWN_DEADLINE_MS); });
	try {
		for (const owner of retainedXfoilOwners.values()) requestXfoilStop(owner);
		for (const owner of active) requestXfoilStop(owner);
		const proved = Promise.all(active.map(owner => owner.finished.promise))
			.then(() => retainedXfoilOwners.size === 0 ? false : deadline);
		if (!await Promise.race([deadline, proved])) return;
		const error = new XfoilShutdownDeadlineError();
		for (const owner of retainedXfoilOwners.values()) handoffXfoilOwner(owner, error);
		for (const owner of activeXfoilOwners) handoffXfoilOwner(owner, error);
	} finally {
		clearTimeout(timer);
	}
}

/** Terminal for this application instance. STOP acknowledgement is never awaited. */
export function shutdownOwnedXfoil(): Promise<void> {
	if (xfoilShutdown) return xfoilShutdown;
	const shutdown = Promise.withResolvers<void>();
	xfoilShutdown = shutdown.promise;
	if (xfoilOwnerWaiters.size !== 0) {
		const error = shutdownXfoilAdmission();
		for (const waiter of xfoilOwnerWaiters) waiter.refuse(error);
	}
	void finishXfoilShutdown().then(shutdown.resolve, shutdown.reject);
	return xfoilShutdown;
}

class XfoilSolverExitError extends Error {
	readonly kind = "solver-exit";
	constructor(readonly exitCode: number) {
		super(`XFOIL exited with code ${exitCode}`);
		this.name = "XfoilSolverExitError";
	}
}

class XfoilStoppedError extends Error {
	readonly kind = "stopped";
	constructor() {
		super("XFOIL was stopped by its supervisor");
		this.name = "XfoilStoppedError";
	}
}

class XfoilTimeoutError extends Error {
	readonly kind = "timeout";
	constructor() {
		super("XFOIL exceeded its execution deadline");
		this.name = "XfoilTimeoutError";
	}
}

export interface XfoilFlowConditions {
	alpha?: number;
	cl?: number;
	Re: number;
	Mach?: number;
	Ncrit?: number;
	xtrTop?: number;
	xtrBot?: number;
	/** Panel parameters override */
	panelParams?: PanelParameters;
	/**
	 * Chordwise (x/c) point-distribution bands. When set, the airfoil is repaneled
	 * to those EXACT stations and loaded as-is (PANE skipped) so the panels land
	 * where you placed them. Overrides panelParams' paneling.
	 */
	chordSegments?: AlphaSegment[];
	/** Retry strategy for failed convergence */
	retryStrategy?: RetryStrategy;
	/** Enable BL initialization from easier alpha */
	useBLINI?: boolean;
	/** Alpha to use for BL initialization (default: 0) */
	blinIAlpha?: number;
	/** VPAR Newton-solution acceleration parameter (XFOIL default 0.01) */
	vacc?: number;
	/** VPAR wake length / chord (XFOIL default 1.0) */
	wakeLength?: number;
}

export interface XfoilResult {
	alpha: number;
	CL: number;
	CD: number;
	CDp: number;
	CM: number;
	Top_Xtr: number;
	Bot_Xtr: number;
	converged: boolean;
	/** Cp distribution (if requested) */
	cpDistribution?: CpDistribution;
}

export interface XfoilPolarResult {
	points: XfoilResult[];
	airfoil: string;
	Re: number;
	Mach: number;
	Ncrit: number;
	/** Overall convergence status */
	converged: boolean;
	/** Convergence statistics */
	convergenceStats: {
		totalPoints: number;
		convergedPoints: number;
		/** Alias for convergedPoints */
		convergedCount: number;
		failedAlphas: number[];
	};
}

export interface XfoilCpResult {
	/** x/c positions */
	x: number[];
	/** y/c positions */
	y: number[];
	/** Pressure coefficients */
	Cp: number[];
	/** Alpha at which computed */
	alpha: number;
	/** Whether this is upper (true) or lower (false) surface */
	isUpper: boolean[];
}

export interface XfoilHingeMomentResult {
	/** Hinge moment coefficient per span (Ch = M_hinge / ½ρV²c²) — real viscous. */
	Ch: number;
	/** Chordwise flap force per span (x-Force/span). */
	xForce: number;
	/** Normal flap force per span (y-Force/span). */
	yForce: number;
	/** Hinge x/c the moment was taken about. */
	hingeX: number;
	/** Alpha at which computed. */
	alpha: number;
	/** Whether XFOIL produced a hinge moment (converged + FMOM printed). */
	converged: boolean;
}

/**
 * Build the VPAR (viscous-parameter) block: Ncrit, forced transition, the Newton
 * acceleration parameter (Vacc) and wake length. Returns [] when nothing needs
 * setting so callers can splat it unconditionally. Vacc/Wake are emitted only
 * when they differ from XFOIL's defaults (0.01 / 1.0), so passing the defaults
 * from settings is a no-op on the command stream. Pure + unit-tested.
 */
export function buildVparCommands(opts: {
	Ncrit?: number;
	xtrTop?: number;
	xtrBot?: number;
	vacc?: number;
	wakeLength?: number;
}): string[] {
	const { Ncrit, xtrTop, xtrBot, vacc, wakeLength } = opts;
	const emitVacc = vacc !== undefined && Math.abs(vacc - 0.01) > 1e-9;
	const emitWake = wakeLength !== undefined && Math.abs(wakeLength - 1.0) > 1e-9;
	if (
		Ncrit === undefined &&
		xtrTop === undefined &&
		xtrBot === undefined &&
		!emitVacc &&
		!emitWake
	) {
		return [];
	}
	const c: string[] = ["VPAR"];
	if (Ncrit !== undefined) c.push(`N ${Ncrit}`);
	if (xtrTop !== undefined || xtrBot !== undefined) {
		c.push(`XTR ${xtrTop ?? 1.0} ${xtrBot ?? 1.0}`);
	}
	if (emitVacc) c.push(`Vacc ${vacc}`);
	if (emitWake) c.push(`Wake ${wakeLength}`);
	c.push(""); // exit VPAR
	return c;
}


// =============================================================================
// XFOIL Wrapper Class
// =============================================================================

/** Sweep timeout: base + per-point budget, never below the configured single-
 * shot timeout. A 41-point viscous polar takes well over the flat 30 s default —
 * the old behaviour killed XFOIL mid-run and the TUI then reported a bogus
 * "XFOIL not available". Pure, unit-tested. */
export function polarSweepTimeout(nPoints: number, configured?: number): number {
	return Math.max(configured ?? 30000, 30000 + 40000 * Math.max(1, nPoints));
}

/**
 * Detect flow separation from the boundary-layer SHAPE FACTOR H — XFOIL's own
 * separation indicator (kinematic Hk ≳ 4) — not Cf magnitude.
 *
 * Why not Cf: in XFOIL's BL model a SEPARATED region carries only mildly-negative Cf
 * (deep stall on NACA 0012 α=18° shows Cf ≈ −4e-6…−1.4e-2 with H = 6–10), while an
 * ATTACHED pressure-side TE recovery ALSO dips Cf slightly negative (α=4° shows
 * Cf ≈ −6e-5 at H ≈ 4.0–4.4). Cf sign/magnitude therefore can't tell them apart — a
 * pure-Cf detector both false-positived clean attached flow and false-negatived deep
 * stall. The shape factor can: attached TE recovery tops out near H ≈ 4.4, genuine
 * separation runs H ≳ 6.
 *
 * Criterion: measure the separated EXTENT as contiguous stations with H > SEP_H, but
 * only COUNT a run as real separation when its peak H clears STRONG_H (well above the
 * attached-TE ceiling). Reason in x-space (the `upper` array runs TE→LE, `lower`
 * LE→TE): a run reaching the TE (max x) is trailing-edge separation; one that
 * reattaches upstream of the TE is a (laminar) bubble. Verified against real DUMP
 * fixtures — see separation-detection.test.ts (pass-11 fix of the pass-10 #2 rewrite).
 */
const SEP_H = 4.0; // shape factor above which the BL is separating (extent boundary)
const STRONG_H = 5.5; // a run must PEAK above this to be genuine separation
const SEP_MIN_RUN = 3; // consecutive stations → spatial coherence (reject lone spikes)

interface SeparatedRun {
	minX: number;
	maxX: number;
	peakH: number;
}

/**
 * Contiguous runs of H > SEP_H spanning ≥ SEP_MIN_RUN stations whose peak H exceeds
 * STRONG_H (so the near-TE attached recovery, H ≲ 4.4, never qualifies). Each run is
 * returned as an x-range so classification is independent of the array's TE→LE vs
 * LE→TE ordering.
 */
function separatedRuns(pts: BoundaryLayerPoint[]): SeparatedRun[] {
	const runs: SeparatedRun[] = [];
	let start = -1;
	const flush = (endExcl: number) => {
		if (start < 0) return;
		const seg = pts.slice(start, endExcl);
		start = -1;
		if (seg.length < SEP_MIN_RUN) return;
		const peakH = Math.max(...seg.map((p) => p.H));
		if (peakH <= STRONG_H) return; // attached-TE recovery — not genuine separation
		const xs = seg.map((p) => p.x);
		runs.push({ minX: Math.min(...xs), maxX: Math.max(...xs), peakH });
	};
	for (let i = 0; i < pts.length; i++) {
		if (Number.isFinite(pts[i].H) && pts[i].H > SEP_H) {
			if (start < 0) start = i;
		} else {
			flush(i);
		}
	}
	flush(pts.length);
	return runs;
}

/** Per-surface summary: onset x of the terminal separation + any reattaching bubble. */
function surfaceSeparation(pts: BoundaryLayerPoint[]): {
	separated: boolean;
	separationX: number | null;
	teSeparation: boolean;
	bubble: { startX: number; endX: number } | null;
} {
	const runs = separatedRuns(pts);
	if (runs.length === 0) {
		return { separated: false, separationX: null, teSeparation: false, bubble: null };
	}
	const teX = pts.length > 0 ? Math.max(...pts.map((p) => p.x)) : 1; // ≈1.0
	const teRun = runs.find((r) => r.maxX >= teX - 0.02) ?? null; // reaches the TE
	const bubbleRun = runs.find((r) => r.maxX < teX - 0.02) ?? null; // reattaches upstream
	return {
		separated: true,
		// The separation POINT is where flow detaches and stays detached to the TE; if it
		// never reaches the TE (bubble only), it's the first run's onset.
		separationX: teRun ? teRun.minX : runs[0].minX,
		teSeparation: teRun !== null,
		bubble: bubbleRun ? { startX: bubbleRun.minX, endX: bubbleRun.maxX } : null,
	};
}

/** Pure separation detection (see above). Unit-tested against real DUMP fixtures. */
export function computeSeparation(
	upper: BoundaryLayerPoint[],
	lower: BoundaryLayerPoint[],
): SeparationInfo {
	const up = surfaceSeparation(upper);
	const lo = surfaceSeparation(lower);
	return {
		upperSeparated: up.separated,
		upperSeparationX: up.separationX,
		upperSeparation: up.separationX,
		lowerSeparated: lo.separated,
		lowerSeparationX: lo.separationX,
		lowerSeparation: lo.separationX,
		stagnationPoint: null,
		// A stalled airfoil is TE-separated on either surface.
		trailingEdgeSeparation: up.teSeparation || lo.teSeparation,
		laminarBubble: up.bubble !== null || lo.bubble !== null,
		bubbleStart: up.bubble?.startX ?? lo.bubble?.startX,
		bubbleEnd: up.bubble?.endX ?? lo.bubble?.endX,
	};
}

export class XfoilWrapper {
	private config: Required<XfoilConfig>;
	private readonly defaultExecutable: boolean;

	constructor(config: XfoilConfig = {}, private readonly ownedTransport?: XfoilOwnedTransport) {
		this.defaultExecutable = !config.binary;
		this.config = {
			binary: config.binary || "xfoil",
			timeout: config.timeout || 30000,
			maxIterations: config.maxIterations || 100,
			panelParams: config.panelParams || DEFAULT_PANEL_PARAMETERS,
		};
	}

	/**
	 * Single-point analysis
	 */
	async analyze(
		airfoil: Airfoil | string,
		conditions: XfoilFlowConditions,
		request?: XfoilRequestOptions,
	): Promise<XfoilResult> {
		const signal = request?.signal;
		signal?.throwIfAborted();
		const commands = this.buildAnalysisCommands(airfoil, conditions);
		const output = await this.execute(commands, signal && { signal });
		signal?.throwIfAborted();
		return parseAnalysisOutput(output, conditions);
	}

	/**
	 * Single-point analysis with automatic retry on convergence failure
	 * Uses progressively more aggressive strategies to achieve convergence
	 */
	async analyzeWithRetry(
		airfoil: Airfoil | string,
		conditions: XfoilFlowConditions,
		request?: XfoilRequestOptions,
	): Promise<XfoilResult> {
		const signal = request?.signal;
		const execution = signal && { signal };
		const strategy = conditions.retryStrategy ?? DEFAULT_RETRY_STRATEGY;
		let lastResult: XfoilResult | null = null;
		let currentIterations = this.config.maxIterations;

		for (let attempt = 0; attempt <= strategy.maxRetries; attempt++) {
			signal?.throwIfAborted();
			try {
				// Build conditions for this attempt
				const attemptConditions: XfoilFlowConditions = {
					...conditions,
				};

				// On retry attempts, modify strategy
				if (attempt > 0) {
					// Increase iterations
					currentIterations = Math.round(
						currentIterations * strategy.iterationMultiplier,
					);

					// Use BLINI on later retries
					if (attempt >= 2 && strategy.useAlphaSequence) {
						attemptConditions.useBLINI = true;
						attemptConditions.blinIAlpha =
							(conditions.alpha ?? 0) -
							strategy.alphaInitPerturbation * (attempt - 1);
					}
				}

				// Create wrapper with modified iterations
				const tempConfig = {
					...this.config,
					maxIterations: currentIterations,
				};

				const commands = this.buildAnalysisCommandsWithConfig(
					airfoil,
					attemptConditions,
					tempConfig.maxIterations,
					attemptConditions.useBLINI,
					attemptConditions.blinIAlpha,
				);
				const output = await this.execute(commands, execution);
				signal?.throwIfAborted();
				const result = parseAnalysisOutput(output, attemptConditions);

				lastResult = result;

				// If converged, return immediately
				if (result.converged) {
					return result;
				}

				// Not converged, continue to next retry
			} catch (error) {
				// Neither cancellation nor a mandatory failure authorizes a retry.
				if (signal?.aborted || isXfoilMandatoryFailure(error)) throw error;
				// Execution error, continue to next retry. (Spawn errors are deliberately
				// retried too — a transient failure often recovers on the next attempt; a
				// permanently-dead binary falls through to the non-converged result, which
				// the router turns into a NeuralFoil/analytical fallback.)
			}
		}

		// Return last result even if not converged
		signal?.throwIfAborted();
		if (lastResult) {
			return lastResult;
		}

		// All retries failed, return a non-converged result
		return {
			alpha: conditions.alpha ?? Number.NaN,
			CL: Number.NaN,
			CD: Number.NaN,
			CDp: Number.NaN,
			CM: Number.NaN,
			Top_Xtr: Number.NaN,
			Bot_Xtr: Number.NaN,
			converged: false,
		};
	}

	/**
	 * Build analysis commands with custom iteration count and BLINI support
	 */
	private buildAnalysisCommandsWithConfig(
		airfoil: Airfoil | string,
		conditions: XfoilFlowConditions,
		maxIterations: number,
		useBLINI?: boolean,
		bliniAlpha?: number,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil + paneling (repanels to exact nodes when chordSegments set).
		const panelParams = conditions.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, conditions.chordSegments);
		cmds.push("OPER");
		cmds.push(`VISC ${conditions.Re}`);
		if (conditions.Mach != null) cmds.push(`MACH ${conditions.Mach}`);
		cmds.push(`ITER ${maxIterations}`);

		// Transition parameters
		cmds.push(
			...buildVparCommands({
				Ncrit: conditions.Ncrit,
				xtrTop: conditions.xtrTop,
				xtrBot: conditions.xtrBot,
				vacc: conditions.vacc,
				wakeLength: conditions.wakeLength,
			}),
		);

		// If using BLINI, first converge at an easier alpha to initialize BL
		if (useBLINI && bliniAlpha !== undefined) {
			cmds.push(`ALFA ${bliniAlpha}`);
			// Initialize BL from this converged solution
			cmds.push("INIT");
		}

		// Run analysis at target alpha
		if (conditions.alpha !== undefined) {
			cmds.push(`ALFA ${conditions.alpha}`);
		} else if (conditions.cl !== undefined) {
			cmds.push(`CL ${conditions.cl}`);
		}

		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Generate polar (alpha sweep)
	 */
	async generatePolar(
		airfoil: Airfoil | string,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		options: Partial<XfoilFlowConditions> = {},
		onProgress?: (done: number, total: number) => void,
		/** Explicit non-uniform alpha list (the point distribution). ASEQ can
		 *  only do uniform sweeps, so a custom list runs per point. */
		alphas?: number[],
		request?: XfoilRequestOptions,
	): Promise<XfoilPolarResult> {
		const signal = request?.signal;
		signal?.throwIfAborted();
		validateSweepReynolds(Re);
		if (alphas && alphas.length > 0) {
			const admitted = polarAlphas(alphaRange, alphas);
			return this.generatePolarPerPoint(airfoil, admitted, Re, options, onProgress, signal);
		}
		alphaRange = { start: alphaRange.start, end: alphaRange.end, step: alphaRange.step };
		const nPoints = xfoilSweepPoints(alphaRange, "alpha");
		const commands = this.buildPolarCommands(airfoil, alphaRange, Re, options);
		let reported = 0;
		try {
			// Phase 1: the whole sweep in one warm-started ASEQ run (fast path —
			// BL continuity between points gives the best convergence). Capped:
			// one poison post-stall point can grind the BL march indefinitely
			// (measured: ag19 α≈9°, vacc 0.01 — 860 s and still computing).
			const output = await this.execute(commands, {
				signal,
				timeoutMs: Math.min(this.polarTimeout(nPoints), 60_000 + 8_000 * nPoints),
				// Arm the inactivity watchdog — no caller passed inactivityMs, so it never
				// fired. A healthy sweep prints iteration output continuously; 90s of
				// silence means a poison point stalled the BL march (bail early).
				inactivityMs: 90_000,
				onChunk: (acc) => {
					if (signal?.aborted) return;
					// PACC prints this line once per stored (converged) point.
					const done = (acc.match(/Point added to stored polar/g) ?? []).length;
					if (done > reported) {
						reported = done;
						onProgress?.(done, nPoints);
					}
				},
			});
			signal?.throwIfAborted();
			return parsePolarOutput(output, Re, options, alphaRange);
		} catch (err) {
			// Neither cancellation nor a mandatory failure authorizes recovery,
			// even if the error message looks like a timeout.
			if (signal?.aborted || isXfoilMandatoryFailure(err)) throw err;
			const timedOut = this.ownedTransport
				? err instanceof XfoilTimeoutError
				: err instanceof Error && /timed out/i.test(err.message);
			if (!timedOut) throw err;
			// Phase 2: the sweep hit a poison point. Re-run per point so one
			// impossible alpha can't sink the polar — each point is independent
			// and individually capped; the grinders get marked failed and the
			// rest of the polar survives.
			const rangeAlphas: number[] = [];
			for (let i = 0; i < nPoints; i++) {
				rangeAlphas.push(
					Number(
						(
							alphaRange.start +
							i * Math.abs(alphaRange.step) * Math.sign(alphaRange.end - alphaRange.start)
						).toFixed(6),
					),
				);
			}
			return this.generatePolarPerPoint(airfoil, rangeAlphas, Re, options, onProgress, signal);
		}
	}

	/** Timeout-resilient fallback: one XFOIL run per alpha, poison points
	 * bounded by the single-shot timeout instead of sinking the whole sweep. */
	private async generatePolarPerPoint(
		airfoil: Airfoil | string,
		alphas: number[],
		Re: number,
		options: Partial<XfoilFlowConditions>,
		onProgress?: (done: number, total: number) => void,
		signal?: AbortSignal,
	): Promise<XfoilPolarResult> {
		const nPoints = alphas.length;
		const points: XfoilResult[] = [];
		const failedAlphas: number[] = [];
		const request = signal && { signal };
		for (const alpha of alphas) {
			signal?.throwIfAborted();
			try {
				const r = await this.analyze(airfoil, {
					...options,
					alpha,
					Re,
					viscous: true,
				} as XfoilFlowConditions, request);
				signal?.throwIfAborted();
				if (r.converged && r.CL !== null && Number.isFinite(r.CL)) {
					points.push(r);
					onProgress?.(points.length, nPoints);
				} else {
					failedAlphas.push(alpha);
				}
			} catch (err) {
				if (signal?.aborted || isXfoilMandatoryFailure(err)) throw err;
				failedAlphas.push(alpha);
			}
		}
		signal?.throwIfAborted();
		points.sort((a, b) => a.alpha - b.alpha);
		const name = typeof airfoil === "string" ? airfoil : airfoil.name;
		return {
			points,
			airfoil: name,
			Re,
			Mach: options.Mach ?? 0,
			Ncrit: options.Ncrit ?? 9,
			converged: failedAlphas.length === 0,
			convergenceStats: {
				totalPoints: nPoints,
				convergedPoints: points.length,
				convergedCount: points.length,
				failedAlphas,
			},
		};
	}

	/**
	 * Generate polar by CL sweep (CSEQ mode)
	 * Sweeps by target CL instead of alpha - useful for matching specific lift conditions
	 */
	async generateCLPolar(
		airfoil: Airfoil | string,
		clRange: { start: number; end: number; step: number },
		Re: number,
		options: Partial<XfoilFlowConditions> = {},
		request?: XfoilRequestOptions,
	): Promise<XfoilPolarResult> {
		const signal = request?.signal;
		signal?.throwIfAborted();
		validateSweepReynolds(Re);
		clRange = { start: clRange.start, end: clRange.end, step: clRange.step };
		const nPoints = xfoilSweepPoints(clRange, "CL");
		const commands = this.buildCseqCommands(airfoil, clRange, Re, options);
		// Grid points from start to end inclusive, stepping by |step|: floor(range/step)+1,
		// matching XFOIL's CSEQ (it stops at the last on-grid point, NOT the requested end).
		// `ceil+1` overcounted by one when cl_end is off-grid (e.g. 0→1.05 step 0.1 → 11
		// points, not 12), which then falsely flagged a fully-converged sweep as "not
		// converged" (pass-10 #3). The +1e-9 absorbs float error on exact multiples.
		const output = await this.execute(commands, {
			signal,
			// Cap the budget like the alpha sweep — a single poison CL point could
			// otherwise burn the full polarTimeout (~28 min for a long sweep).
			timeoutMs: Math.min(this.polarTimeout(nPoints), 60_000 + 8_000 * nPoints),
		});
		signal?.throwIfAborted();
		// Pass the requested CL count: XFOIL drops a non-converging CL target with no
		// "alpha = …" failure line, so the parser can't otherwise tell a point was
		// requested-but-missing. This makes convergedCount/totalPoints show the gap.
		return parsePolarOutput(output, Re, options, undefined, nPoints);
	}

	/**
	 * Inviscid analysis (no viscous effects)
	 * Fast, always converges, returns CL and CM only (no drag)
	 */
	async analyzeInviscid(
		airfoil: Airfoil | string,
		alpha: number,
	): Promise<{ alpha: number; CL: number; CM: number }> {
		const commands = this.buildInviscidCommands(airfoil, alpha);
		const output = await this.execute(commands);
		return parseInviscidOutput(output, alpha);
	}

	/**
	 * Build CSEQ command sequence (CL sweep)
	 */
	private buildCseqCommands(
		airfoil: Airfoil | string,
		clRange: { start: number; end: number; step: number },
		Re: number,
		options: Partial<XfoilFlowConditions>,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil + paneling (repanels to exact nodes when chordSegments set).
		const panelParams = options.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, options.chordSegments);
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		if (options.Mach != null) cmds.push(`MACH ${options.Mach}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Viscous parameters
		cmds.push(
			...buildVparCommands({
				Ncrit: options.Ncrit,
				xtrTop: options.xtrTop,
				xtrBot: options.xtrBot,
				vacc: options.vacc,
				wakeLength: options.wakeLength,
			}),
		);

		// Enable polar accumulation
		cmds.push("PACC");
		cmds.push(""); // No save file
		cmds.push(""); // No dump file

		// Run CL sequence (CSEQ) instead of alpha sequence (ASEQ)
		cmds.push(`CSEQ ${clRange.start} ${clRange.end} ${clRange.step}`);

		// Disable polar accumulation and print
		cmds.push("PACC");
		cmds.push("PLIS");

		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Build inviscid analysis commands
	 */
	private buildInviscidCommands(
		airfoil: Airfoil | string,
		alpha: number,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil
		if (typeof airfoil === "string") {
			if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
				cmds.push(airfoil.toUpperCase());
			} else {
				cmds.push(`LOAD ${airfoil}`);
			}
		} else {
			const tempFile = this.writeTempAirfoil(cmds, airfoil);
			cmds.push(`LOAD ${tempFile}`);
		}

		cmds.push("PANE");
		cmds.push("OPER");

		// Do NOT call VISC - this is inviscid mode. The point is accumulated via
		// PACC and printed with PLIS because xfoil (6.99, piped stdin) never
		// writes the inviscid "a = … CL = …" block to stdout — the coefficients
		// only reach the interactive plot, so parsing ALFA output alone yields
		// NaN (the `aerotui inviscid` CL = NaN bug).
		cmds.push("PACC");
		cmds.push(""); // no save file
		cmds.push(""); // no dump file
		cmds.push(`ALFA ${alpha}`);
		cmds.push("PACC"); // close accumulation
		cmds.push("PLIS"); // print the table to stdout

		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}


	/**
	 * Get pressure coefficient distribution at a given alpha
	 */
	async getCpDistribution(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options: Partial<XfoilFlowConditions> = {},
	): Promise<CpDistribution> {
		const cpFile = uniqueTmp("xfoil_cp", "txt");
		const commands = this.buildCpCommands(airfoil, alpha, Re, options, cpFile);
		try {
			await this.execute(commands);
			const cp = await this.parseCpFile(cpFile, alpha, Re);
			// Derive CPmin (suction peak) + critical Mach from the distribution — the
			// XFOIL numbers that aren't otherwise parseable.
			const { CPmin, Mcrit } = compressibilityInfo(cp, options.Mach ?? 0);
			cp.CPmin = CPmin;
			cp.Mcrit = Mcrit;
			return cp;
		} finally {
			this.removeTempFile(cpFile);
		}
	}

	/**
	 * Get boundary layer data at a given alpha using XFOIL DUMP command
	 * Extracts detailed BL parameters: δ*, θ, Cf, H, Ue, etc.
	 */
	async getBoundaryLayerData(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options: Partial<XfoilFlowConditions> = {},
	): Promise<BoundaryLayerData> {
		const dumpFile = uniqueTmp("xfoil_bl", "txt");
		const commands = this.buildDumpCommands(
			airfoil,
			alpha,
			Re,
			options,
			dumpFile,
		);
		try {
			await this.execute(commands);
			return await this.parseDumpFile(
				dumpFile,
				alpha,
				Re,
				options.Mach ?? 0,
			);
		} finally {
			this.removeTempFile(dumpFile);
		}
	}

	/**
	 * Real viscous flap hinge moment via XFOIL's OPER `FNEW`/`FMOM` — converge the
	 * operating point, set the hinge point, then read the printed
	 * `Hinge moment/span = …` (the genuine pressure+friction integral, not a
	 * geometry estimate).
	 */
	async getHingeMoment(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		hingeX: number,
		hingeY = 0,
		options: Partial<XfoilFlowConditions> = {},
	): Promise<XfoilHingeMomentResult> {
		const commands = this.buildHingeMomentCommands(
			airfoil,
			alpha,
			Re,
			hingeX,
			hingeY,
			options,
		);
		const output = await this.execute(commands);
		return this.parseHingeMoment(output, alpha, hingeX);
	}

	/** Parse the `Hinge moment/span = …` block printed by FMOM. */
	private parseHingeMoment(
		output: string,
		alpha: number,
		hingeX: number,
	): XfoilHingeMomentResult {
		return parseHingeMomentOutput(output, alpha, hingeX);
	}

	/** Build the converge → FNEW → FMOM command sequence. */
	private buildHingeMomentCommands(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		hingeX: number,
		hingeY: number,
		options: Partial<XfoilFlowConditions>,
	): string[] {
		const cmds: string[] = [];

		const panelParams = options.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, options.chordSegments);
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		if (options.Mach != null) cmds.push(`MACH ${options.Mach}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		cmds.push(
			...buildVparCommands({
				Ncrit: options.Ncrit,
				xtrTop: options.xtrTop,
				xtrBot: options.xtrBot,
				vacc: options.vacc,
				wakeLength: options.wakeLength,
			}),
		);

		cmds.push(`ALFA ${alpha}`); // converge the operating point first
		cmds.push(`FNEW ${hingeX} ${hingeY}`); // set the hinge point
		cmds.push("FMOM"); // compute + print the hinge moment & forces
		cmds.push("");
		cmds.push("QUIT");
		return cmds;
	}

	/**
	 * Build XFOIL command sequence for DUMP (BL extraction)
	 */
	private buildDumpCommands(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options: Partial<XfoilFlowConditions>,
		dumpFile: string,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil + paneling (repanels to exact nodes when chordSegments set).
		const panelParams = options.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, options.chordSegments);
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		if (options.Mach != null) cmds.push(`MACH ${options.Mach}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Viscous parameters
		cmds.push(
			...buildVparCommands({
				Ncrit: options.Ncrit,
				xtrTop: options.xtrTop,
				xtrBot: options.xtrBot,
				vacc: options.vacc,
				wakeLength: options.wakeLength,
			}),
		);

		// Run at specified alpha first
		cmds.push(`ALFA ${alpha}`);

		// Dump boundary layer data
		cmds.push(`DUMP ${dumpFile}`);

		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Parse XFOIL DUMP file format
	 *
	 * Format:
	 * #    s        x        y      Ue/Vinf    Dstar     Theta      Cf        H
	 */
	private async parseDumpFile(
		dumpFile: string,
		alpha: number,
		Re: number,
		Mach: number,
	): Promise<BoundaryLayerData> {
		// Wait for file to be written
		await new Promise((resolve) => setTimeout(resolve, 100));

		const upper: BoundaryLayerPoint[] = [];
		const lower: BoundaryLayerPoint[] = [];

		try {
			const content = await Bun.file(dumpFile).text();
			const lines = content.trim().split("\n");

			let prevX: number | undefined;
			let sawUpperSurfaceDescent = false;
			let leadingEdgeIndex = -1;
			let leadingEdgeX = Number.POSITIVE_INFINITY;
			const directionTolerance = 1e-8;

			for (const line of lines) {
				// Skip header and comment lines
				if (line.startsWith("#") || line.trim() === "") continue;

				const parts = line.trim().split(/\s+/).map(Number.parseFloat);

				// DUMP format: s, x, y, Ue/Vinf, Dstar, Theta, Cf, H
				// Some versions include more columns: Hstar, Re_theta, N, Ctau
				if (parts.length < 8) continue;

				const [s, x, y, Ue, deltaStar, theta, Cf, H] = parts;

				if (!Number.isFinite(s) || !Number.isFinite(x)) continue;

				// XFOIL's DUMP appends WAKE rows after the lower surface (x runs past the
				// TE toward ~2.0 with Cf = 0). Those aren't airfoil surface — keeping them
				// tripped detectSeparation's `Cf <= 0` test and reported false lower-surface
				// separation at x ≈ 1.0001 on every attached case. Keep only x ≤ 1 (the
				// chord); the wake starts just past the TE.
				if (x > 1.0 + 1e-6) continue;

				// XFOIL's DUMP columns past H are the kinetic-energy shape factor H*
				// then the defect integrals P, m, K — NOT Re_θ / ñ / Ctau (XFOIL never
				// dumps those). Only H* is meaningful here; Re_θ and the amplification
				// envelope are reconstructed below via the e^N method.

				if (prevX !== undefined && x < prevX - directionTolerance) {
					sawUpperSurfaceDescent = true;
				}

				const point: BoundaryLayerPoint = {
					s,
					x,
					y,
					Ue,
					deltaStar,
					theta,
					Cf,
					H,
					Hstar: parts.length > 8 ? parts[8] : undefined,
				};

				if (x < leadingEdgeX - directionTolerance) {
					leadingEdgeX = x;
					leadingEdgeIndex = upper.length;
				}
				upper.push(point);
				prevX = x;
			}

			// The true upper/lower boundary follows the global leading-edge minimum,
			// not the first local ascent: custom/noisy paneling can contain a small
			// upper-surface x reversal before reaching the LE. Keep the first of any
			// duplicate minimum-x stations on the upper surface and the rest below.
			const splitIndex =
				sawUpperSurfaceDescent && leadingEdgeIndex >= 0
					? Math.min(leadingEdgeIndex + 1, upper.length)
					: upper.length;
			for (let i = splitIndex; i < upper.length; i++) lower.push(upper[i]);
			upper.length = splitIndex;
		} catch (error) {
			// Return empty data on error
		}

		// XFOIL's DUMP never includes Re_θ or the amplification factor, so
		// reconstruct both — Re_θ = Re·|Ue|·θ and the ñ(x) envelope — via the e^N
		// (Drela) method from the BL we do have.
		computeSurfaceAmplification(upper, Re);
		computeSurfaceAmplification(lower, Re);

		// Detect separation from Cf sign
		const separation = this.detectSeparation(upper, lower);

		return {
			upper,
			lower,
			alpha,
			Re,
			Mach,
			stagnationPoint: this.findStagnationPoint(upper, lower),
			separation,
		};
	}

	/**
	 * Detect separation from boundary layer data
	 * Separation is indicated by negative Cf (reversed flow)
	 */
	private detectSeparation(
		upper: BoundaryLayerPoint[],
		lower: BoundaryLayerPoint[],
	): SeparationInfo {
		return computeSeparation(upper, lower);
	}

	/**
	 * Find stagnation point location from BL data
	 */
	private findStagnationPoint(
		upper: BoundaryLayerPoint[],
		lower: BoundaryLayerPoint[],
	): number | undefined {
		// Stagnation point is where Ue/Vinf is close to 0
		// It's typically near x=0 (leading edge)

		// Check both surfaces for minimum Ue
		let minUe = Number.POSITIVE_INFINITY;
		let stagnationX: number | undefined;

		for (const pt of upper) {
			if (Math.abs(pt.Ue) < minUe) {
				minUe = Math.abs(pt.Ue);
				stagnationX = pt.x;
			}
		}

		for (const pt of lower) {
			if (Math.abs(pt.Ue) < minUe) {
				minUe = Math.abs(pt.Ue);
				stagnationX = pt.x;
			}
		}

		return stagnationX;
	}

	/**
	 * Build PPAR (panel parameter) commands
	 */
	private buildPanelParameterCommands(params: PanelParameters): string[] {
		const cmds: string[] = [];

		const refineRatio = params.refineRatio ?? 1;
		const hasRefine =
			refineRatio > 1 &&
			params.refineStart != null &&
			params.refineEnd != null &&
			params.refineEnd > params.refineStart;

		// Only add PPAR if parameters differ from default (or a refined area is set)
		if (
			params.numPanels !== DEFAULT_PANEL_PARAMETERS.numPanels ||
			params.bunching !== DEFAULT_PANEL_PARAMETERS.bunching ||
			params.teLeDensityRatio !== DEFAULT_PANEL_PARAMETERS.teLeDensityRatio ||
			hasRefine
		) {
			cmds.push("PPAR");
			cmds.push(`N ${params.numPanels}`);
			cmds.push(`P ${params.bunching}`);
			cmds.push(`T ${params.teLeDensityRatio}`);
			if (hasRefine) {
				// XFOIL refined-area density ratio R, and the top/bottom x/c ranges
				// (XsRef1/2, XpRef1/2) — concentrate panels over [refineStart, refineEnd].
				cmds.push(`R ${refineRatio}`);
				cmds.push(`XT ${params.refineStart} ${params.refineEnd}`);
				cmds.push(`XB ${params.refineStart} ${params.refineEnd}`);
			}
			cmds.push(""); // Exit PPAR
		}

		return cmds;
	}

	private removeTempFile(path: string): void {
		try {
			unlinkSync(path);
		} catch {
			/* temp-file cleanup is best-effort */
		}
	}

	private writeTempAirfoil(commands: string[], airfoil: Airfoil): string {
		const tempFile = uniqueTmp("xfoil_airfoil", "dat");
		try {
			writeFileSync(tempFile, exportAirfoilDat(airfoil));
		} catch (error) {
			this.removeTempFile(tempFile);
			throw error;
		}
		(commands as XfoilCommandList)[XFOIL_INPUT_FILE] = tempFile;
		return tempFile;
	}

	private removeCommandInput(commands: string[]): void {
		const commandList = commands as XfoilCommandList;
		const tempFile = commandList[XFOIL_INPUT_FILE];
		if (!tempFile) return;
		delete commandList[XFOIL_INPUT_FILE];
		this.removeTempFile(tempFile);
	}

	/**
	 * Load the airfoil AND establish its paneling in one place.
	 *
	 * With chordSegments (the x/c point-distribution editor): repanel the geometry
	 * to those EXACT stations (a cosine baseline unioned with the requested bands,
	 * de-duplicated + capped), load THOSE points, and SKIP PANE — PANE would
	 * cosine-redistribute the nodes and erase the bands. Without: load the airfoil
	 * and PANE with the panel params, exactly as before.
	 */
	private pushLoadAndPaneling(
		cmds: string[],
		airfoil: Airfoil | string,
		panelParams: PanelParameters,
		chordSegments?: AlphaSegment[],
	): void {
		const custom =
			!!chordSegments &&
			chordSegments.length > 0 &&
			typeof airfoil !== "string" &&
			!!airfoil.coordinates &&
			airfoil.coordinates.x.length > 4;

		if (typeof airfoil === "string") {
			if (airfoil.match(/^naca\s*\d{4,5}$/i)) cmds.push(airfoil.toUpperCase());
			else cmds.push(`LOAD ${airfoil}`);
		} else {
			const geom =
				custom && airfoil.coordinates
					? {
							...airfoil,
							coordinates: chordDistPanelNodes(airfoil.coordinates, panelParams, chordSegments!),
						}
					: airfoil;
			const tempFile = this.writeTempAirfoil(cmds, geom);
			cmds.push(`LOAD ${tempFile}`);
		}

		// Custom nodes are already the exact paneling — do NOT PANE (it erases them).
		if (custom) return;
		cmds.push(...this.buildPanelParameterCommands(panelParams));
		cmds.push("PANE");
	}

	/**
	 * Get panel parameters for a specific preset
	 */
	static getPanelPreset(preset: keyof typeof PANEL_PRESETS): PanelParameters {
		return PANEL_PRESETS[preset];
	}

	// =============================================================================
	// Inverse Design Methods
	// =============================================================================

	/**
	 * MDES Full-Inverse Design
	 *
	 * Modifies the entire airfoil geometry to match a target Cp distribution.
	 * Best for creating new airfoil designs from scratch.
	 *
	 * MDES command flow:
	 * LOAD → PANE → OPER → ALFA → (exit) → MDES → FILT → EXEC → (exit) → PANE → SAVE
	 */
	async designMdes(
		airfoil: Airfoil | string,
		targetCp: TargetCpDistribution,
		Re: number,
		options: MdesOptions = {},
	): Promise<InverseDesignResult> {
		const outputFile = uniqueTmp("xfoil_mdes", "dat");
		const commands = this.buildMdesCommands(
			airfoil,
			targetCp,
			Re,
			options,
			outputFile,
		);

		try {
			await this.execute(commands);
			const resultAirfoil = await this.parseDesignResult(outputFile, "mdes");
			const achievedCp = await this.getCpDistribution(
				resultAirfoil,
				targetCp.alpha,
				Re,
			);
			const rmsError = this.calculateCpRmsError(targetCp, achievedCp);

			return {
				airfoil: resultAirfoil,
				achievedCp,
				targetCp,
				converged: rmsError < 0.05,
				iterations: options.filterPasses ?? 3,
				rmsError,
				mode: "mdes",
				note: HEADLESS_INVERSE_NOTE,
			};
		} finally {
			this.removeTempFile(outputFile);
		}
	}

	/**
	 * QDES Mixed-Inverse Design
	 *
	 * Modifies only specified segments of the airfoil while preserving the rest.
	 * Best for refining existing designs or modifying specific regions.
	 *
	 * QDES command flow:
	 * LOAD → PANE → OPER → ALFA → (exit) → QDES → MARK → SMOO → EXEC n → (exit) → SAVE
	 *
	 * Note: Do NOT call PANE after QDES (unlike MDES)
	 */
	async designQdes(
		airfoil: Airfoil | string,
		targetCp: TargetCpDistribution,
		Re: number,
		options: QdesOptions,
	): Promise<InverseDesignResult> {
		if (!options.segments || options.segments.length === 0) {
			throw new Error("QDES requires at least one segment to modify");
		}

		const outputFile = uniqueTmp("xfoil_qdes", "dat");
		const commands = this.buildQdesCommands(
			airfoil,
			targetCp,
			Re,
			options,
			outputFile,
		);

		try {
			await this.execute(commands);
			const resultAirfoil = await this.parseDesignResult(outputFile, "qdes");
			const achievedCp = await this.getCpDistribution(
				resultAirfoil,
				targetCp.alpha,
				Re,
			);
			const rmsError = this.calculateCpRmsError(targetCp, achievedCp);

			return {
				airfoil: resultAirfoil,
				achievedCp,
				targetCp,
				converged: rmsError < 0.05,
				iterations: options.iterations ?? 2,
				rmsError,
				mode: "qdes",
				note: HEADLESS_INVERSE_NOTE,
			};
		} finally {
			this.removeTempFile(outputFile);
		}
	}

	/**
	 * Build MDES command sequence
	 */
	private buildMdesCommands(
		airfoil: Airfoil | string,
		targetCp: TargetCpDistribution,
		Re: number,
		options: MdesOptions,
		outputFile: string,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil
		if (typeof airfoil === "string") {
			if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
				cmds.push(airfoil.toUpperCase());
			} else {
				cmds.push(`LOAD ${airfoil}`);
			}
		} else {
			const tempFile = this.writeTempAirfoil(cmds, airfoil);
			cmds.push(`LOAD ${tempFile}`);
		}

		cmds.push("PANE");
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Run at target alpha to get baseline
		cmds.push(`ALFA ${targetCp.alpha}`);

		// Exit OPER and enter MDES
		cmds.push("");
		cmds.push("MDES");

		// Apply filtering passes
		const filterPasses = options.filterPasses ?? 3;
		for (let i = 0; i < filterPasses; i++) {
			cmds.push("FILT");
		}

		// Execute inverse design
		cmds.push("EXEC");

		// Exit MDES
		cmds.push("");

		// Repanel the modified geometry
		cmds.push("PANE");

		// Save the result
		cmds.push(`SAVE ${outputFile}`);
		cmds.push(""); // Confirm overwrite if exists

		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Build QDES command sequence
	 */
	private buildQdesCommands(
		airfoil: Airfoil | string,
		targetCp: TargetCpDistribution,
		Re: number,
		options: QdesOptions,
		outputFile: string,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil
		if (typeof airfoil === "string") {
			if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
				cmds.push(airfoil.toUpperCase());
			} else {
				cmds.push(`LOAD ${airfoil}`);
			}
		} else {
			const tempFile = this.writeTempAirfoil(cmds, airfoil);
			cmds.push(`LOAD ${tempFile}`);
		}

		cmds.push("PANE");
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Run at target alpha
		cmds.push(`ALFA ${targetCp.alpha}`);

		// Exit OPER and enter QDES
		cmds.push("");
		cmds.push("QDES");

		// Mark segments to modify
		for (const segment of options.segments) {
			// MARK command marks a segment for modification
			// Format: MARK <xstart> <xend> (for upper or lower surface)
			const surfaceCmd = segment.isUpper ? "" : "L"; // No prefix for upper, L for lower
			cmds.push(`MARK${surfaceCmd} ${segment.xStart} ${segment.xEnd}`);
		}

		// Apply smoothing if requested
		const smoothingPasses = options.smoothingPasses ?? 0;
		for (let i = 0; i < smoothingPasses; i++) {
			cmds.push("SMOO");
		}

		// Execute iterations
		const iterations = options.iterations ?? 2;
		cmds.push(`EXEC ${iterations}`);

		// Exit QDES - do NOT call PANE after QDES
		cmds.push("");

		// Save the result
		cmds.push(`SAVE ${outputFile}`);
		cmds.push(""); // Confirm overwrite

		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Parse the resulting airfoil from inverse design
	 */
	private async parseDesignResult(
		outputFile: string,
		mode: "mdes" | "qdes",
	): Promise<Airfoil> {
		// Wait for file to be written
		await new Promise((resolve) => setTimeout(resolve, 200));

		try {
			const content = await Bun.file(outputFile).text();
			const parsed = parseAirfoilDat(content);

			return {
				id: `${mode}-design-${Date.now()}`,
				name: `${mode.toUpperCase()} Design Result`,
				source: "custom",
				coordinates: parsed.coordinates,
			};
		} catch (error) {
			throw new Error(`Failed to parse inverse design result: ${error}`);
		}
	}

	/**
	 * Calculate RMS error between target and achieved Cp distributions
	 */
	private calculateCpRmsError(
		target: TargetCpDistribution,
		achieved: CpDistribution,
	): number {
		let sumSquaredError = 0;
		let count = 0;

		// Compare upper surface
		for (let i = 0; i < target.xUpper.length; i++) {
			const targetX = target.xUpper[i];
			const targetCp = target.cpUpper[i];

			// Find closest point in achieved
			let closestIdx = 0;
			let minDist = Number.POSITIVE_INFINITY;
			for (let j = 0; j < achieved.x.length; j++) {
				const dist = Math.abs(achieved.x[j] - targetX);
				if (dist < minDist) {
					minDist = dist;
					closestIdx = j;
				}
			}

			if (minDist < 0.05) {
				const error = targetCp - achieved.cpUpper[closestIdx];
				sumSquaredError += error * error;
				count++;
			}
		}

		// Compare lower surface
		for (let i = 0; i < target.xLower.length; i++) {
			const targetX = target.xLower[i];
			const targetCp = target.cpLower[i];

			// Find closest point in achieved
			let closestIdx = 0;
			let minDist = Number.POSITIVE_INFINITY;
			for (let j = 0; j < achieved.x.length; j++) {
				const dist = Math.abs(achieved.x[j] - targetX);
				if (dist < minDist) {
					minDist = dist;
					closestIdx = j;
				}
			}

			if (minDist < 0.05 && closestIdx < achieved.cpLower.length) {
				const error = targetCp - achieved.cpLower[closestIdx];
				sumSquaredError += error * error;
				count++;
			}
		}

		return count > 0
			? Math.sqrt(sumSquaredError / count)
			: Number.POSITIVE_INFINITY;
	}

	/**
	 * Build XFOIL command sequence for single-point analysis
	 */
	private buildAnalysisCommands(
		airfoil: Airfoil | string,
		conditions: XfoilFlowConditions,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil + paneling (repanels to exact nodes when chordSegments set).
		const panelParams = conditions.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, conditions.chordSegments);

		// Enter OPER mode
		cmds.push("OPER");

		// Set viscous parameters
		cmds.push(`VISC ${conditions.Re}`);
		if (conditions.Mach != null) cmds.push(`MACH ${conditions.Mach}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Set transition parameters
		cmds.push(
			...buildVparCommands({
				Ncrit: conditions.Ncrit,
				xtrTop: conditions.xtrTop,
				xtrBot: conditions.xtrBot,
				vacc: conditions.vacc,
				wakeLength: conditions.wakeLength,
			}),
		);

		// Run analysis
		if (conditions.alpha !== undefined) {
			cmds.push(`ALFA ${conditions.alpha}`);
		} else if (conditions.cl !== undefined) {
			cmds.push(`CL ${conditions.cl}`);
		}

		// Exit
		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Build XFOIL command sequence for polar generation
	 */
	private buildPolarCommands(
		airfoil: Airfoil | string,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		options: Partial<XfoilFlowConditions>,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil + paneling (repanels to exact nodes when chordSegments set).
		const panelParams = options.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, options.chordSegments);
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		if (options.Mach != null) cmds.push(`MACH ${options.Mach}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Viscous parameters
		cmds.push(
			...buildVparCommands({
				Ncrit: options.Ncrit,
				xtrTop: options.xtrTop,
				xtrBot: options.xtrBot,
				vacc: options.vacc,
				wakeLength: options.wakeLength,
			}),
		);

		// Enable polar accumulation
		cmds.push("PACC");
		cmds.push(""); // No save file
		cmds.push(""); // No dump file

		// Sweep OUTWARD from an anchor near alpha=0 rather than starting ASEQ at the
		// range's lower bound. Starting at a hard alpha (e.g. -5 on a cambered
		// airfoil) makes XFOIL "halt the sequence" after a few non-converged points
		// and emit an EMPTY polar — which is why coarse/cambered airfoils produced no
		// plots. Anchoring near 0 and sweeping up then down lets each point converge
		// from its already-converged neighbour. (NACA foils converged either way.)
		const { start, end, step } = alphaRange;
		const aStep = Math.abs(step) || 1;
		// Anchor on the point OF THE REQUESTED GRID (start + k·step) nearest 0, then
		// sweep outward. A bare-0 anchor still converged from near zero but SHIFTED the
		// grid phase (a -5..15 step-2 request came back as even alphas) and overshot the
		// lower bound (-6 instead of -5). Snapping the anchor to the grid keeps the
		// convergence trick AND returns exactly the alphas the caller asked for.
		const gridNearZero = start + Math.round((0 - start) / aStep) * aStep;
		const anchor = Math.max(start, Math.min(end, gridNearZero));
		if (end > anchor) {
			// Up-sweep: anchor → end (anchor converges first, then each step up).
			cmds.push(`ASEQ ${anchor} ${end} ${aStep}`);
		}
		if (start < anchor) {
			// Re-initialise the BL, then down-sweep: anchor → start.
			cmds.push("INIT");
			cmds.push(`ASEQ ${anchor} ${start} ${-aStep}`);
		}

		// Disable polar accumulation and print
		cmds.push("PACC");
		cmds.push("PLIS"); // Print polar to stdout

		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Build XFOIL command sequence for Cp distribution
	 */
	private buildCpCommands(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options: Partial<XfoilFlowConditions>,
		cpFile: string,
	): string[] {
		const cmds: string[] = [];

		// Load airfoil + paneling (repanels to exact nodes when chordSegments set).
		const panelParams = options.panelParams || this.config.panelParams;
		this.pushLoadAndPaneling(cmds, airfoil, panelParams, options.chordSegments);
		cmds.push("OPER");
		cmds.push(`VISC ${Re}`);
		if (options.Mach != null) cmds.push(`MACH ${options.Mach}`);
		cmds.push(`ITER ${this.config.maxIterations}`);

		// Viscous parameters
		cmds.push(
			...buildVparCommands({
				Ncrit: options.Ncrit,
				xtrTop: options.xtrTop,
				xtrBot: options.xtrBot,
				vacc: options.vacc,
				wakeLength: options.wakeLength,
			}),
		);

		// Run at specified alpha
		cmds.push(`ALFA ${alpha}`);

		// Write Cp distribution to file
		cmds.push(`CPWR ${cpFile}`);

		cmds.push("");
		cmds.push("QUIT");

		return cmds;
	}

	/**
	 * Parse Cp file written by XFOIL CPWR command
	 * Format: x  Cp (two columns, upper surface from TE->LE, then lower LE->TE)
	 */
	private async parseCpFile(
		cpFile: string,
		alpha: number,
		Re: number,
	): Promise<CpDistribution> {
		// Wait a bit for file to be written
		await new Promise((resolve) => setTimeout(resolve, 100));

		try {
			const content = await Bun.file(cpFile).text();
			const lines = content.trim().split("\n");

			const xUpper: number[] = [];
			const cpUpper: number[] = [];
			const xLower: number[] = [];
			const cpLower: number[] = [];

			// XFOIL CPWR format: x Cp (2 columns)
			// Upper surface runs from TE to LE (x: 1.0 -> 0.0)
			// Lower surface runs from LE to TE (x: 0.0 -> 1.0)
			let foundLE = false;
			let prevX = 2.0; // Start high to detect decreasing x

			for (const line of lines) {
				// Skip header lines
				if (line.startsWith("#") || line.trim() === "") continue;

				const parts = line.trim().split(/\s+/);
				if (parts.length < 2) continue;

				const x = Number.parseFloat(parts[0]);
				const cp = Number.parseFloat(parts[1]);

				if (Number.isNaN(x) || Number.isNaN(cp)) continue;

				// Detect leading edge - x starts increasing after reaching minimum
				if (!foundLE && x < 0.01) {
					foundLE = true;
					// This point belongs to upper surface (at LE)
					xUpper.push(x);
					cpUpper.push(cp);
					prevX = x;
					continue;
				}

				// Also detect LE by x starting to increase
				if (!foundLE && x > prevX && prevX < 0.1) {
					foundLE = true;
				}

				if (!foundLE) {
					// Upper surface (TE to LE, x decreasing)
					xUpper.push(x);
					cpUpper.push(cp);
				} else {
					// Lower surface (LE to TE, x increasing)
					xLower.push(x);
					cpLower.push(cp);
				}

				prevX = x;
			}

			// Reverse upper surface so it goes LE to TE like lower
			xUpper.reverse();
			cpUpper.reverse();

			// CpDistribution carries ONE x shared by both surfaces, but cpLower was
			// sampled at xLower (the lower panels), not xUpper. Resample it onto xUpper
			// (linear; both monotonic LE→TE) so consumers pairing cpLower[i] with x[i] —
			// the hinge-moment integral, the inverse-design RMS — stay correct even when
			// the two surfaces' paneling doesn't line up. Near-identity when it does.
			const lerpAt = (xs: number[], ys: number[], x: number): number => {
				if (xs.length === 0) return Number.NaN;
				if (x <= xs[0]) return ys[0];
				if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
				for (let i = 1; i < xs.length; i++) {
					if (x <= xs[i]) {
						const dx = xs[i] - xs[i - 1];
						const t = dx !== 0 ? (x - xs[i - 1]) / dx : 0;
						return ys[i - 1] + t * (ys[i] - ys[i - 1]);
					}
				}
				return ys[ys.length - 1];
			};
			return {
				x: xUpper, // shared reference x (upper surface, LE→TE)
				cpUpper,
				cpLower: xUpper.map((xu) => lerpAt(xLower, cpLower, xu)),
				alpha,
				Re,
			};
		} catch (error) {
			// Return empty distribution if file reading fails
			return {
				x: [],
				cpUpper: [],
				cpLower: [],
				alpha,
				Re,
			};
		}
	}

	/**
	 * Execute XFOIL with given commands
	 */
	private polarTimeout(nPoints: number): number {
		return polarSweepTimeout(nPoints, this.config.timeout);
	}

	private async execute(
		commands: string[],
		opts?: XfoilExecutionOptions,
	): Promise<string> {
		let retainInput = false;
		try {
			opts?.signal?.throwIfAborted();
			return await this.executeProcess(commands, opts);
		} catch (error) {
			retainInput = mustRetainXfoilFiles(error, opts?.signal);
			throw error;
		} finally {
			if (!retainInput) this.removeCommandInput(commands);
		}
	}

	protected async executeProcess(
		commands: string[],
		opts?: XfoilExecutionOptions,
	): Promise<string> {
		// XFOIL's command buffer truncates long filenames and splits spaces.
		// Materialize files in a private working directory, then use short names
		// in solver input regardless of the user's temp directory or airfoil path.
		const signal = opts?.signal;
		signal?.throwIfAborted();
		throwIfXfoilAdmissionClosed();
		let directory: string | undefined;
		let reserved = false;
		let retainWorkspace = false;
		try {
			if (this.ownedTransport) {
				const waiting = reserveXfoilOwnerSlot(signal);
				if (waiting) await waiting;
				reserved = true;
				// A granted reservation may resume after an abort or a quarantine.
				signal?.throwIfAborted();
				throwIfXfoilAdmissionClosed();
			}
			directory = await mkdtemp(join(tmpdir(), "xfoil-run-"));
			const outputs: { local: string; destination: string }[] = [];
			signal?.throwIfAborted();
			const localCommands: string[] = [];
			for (const command of commands) {
				const fileCommand = /^(LOAD|CPWR|DUMP|SAVE) (.+)$/.exec(command);
				if (!fileCommand) { localCommands.push(command); continue; }
				const operation = fileCommand[1]!;
				const path = resolvePath(fileCommand[2]!);
				const name = `file${localCommands.length}.dat`;
				const local = join(directory, name);
				if (operation === "LOAD") {
					await copyFile(path, local);
					signal?.throwIfAborted();
				}
				else outputs.push({ local, destination: path });
				localCommands.push(`${operation} ${name}`);
			}
			throwIfXfoilAdmissionClosed();
			const output = this.ownedTransport
				? await this.consumeOwnedOutput(this.ownedTransport, localCommands, opts, directory, commands)
				: await this.executeInDirectory(localCommands, opts, directory);
			signal?.throwIfAborted();
			if (xfoilShutdown && this.ownedTransport) throw shutdownXfoilAdmission();
			for (const { local, destination } of outputs) {
				signal?.throwIfAborted();
				if (xfoilShutdown && this.ownedTransport) throw shutdownXfoilAdmission();
				try { await rename(local, destination); }
				catch (error) {
					// Missing solver output is handled by the existing result parsers.
					if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				}
			}
			return output;
		} catch (error) {
			retainWorkspace = mustRetainXfoilFiles(error, signal);
			throw error;
		} finally {
			// With no quiescence proof, only the owner can retire these files.
			if (!retainWorkspace) {
				try {
					if (directory) await rm(directory, { recursive: true, force: true });
				} finally {
					if (reserved) releaseXfoilOwnerSlot();
				}
			}
		}
	}

	private async consumeOwnedOutput(
		transport: XfoilOwnedTransport,
		localCommands: string[],
		opts: XfoilExecutionOptions | undefined,
		directory: string,
		commands: XfoilCommandList,
	): Promise<string> {
		let outcome: Awaited<ReturnType<SupervisorOutputCapture["consumeOwned"]>>;
		let callerInitiatedStop: (() => boolean) | undefined;
		let retirement: XfoilOwnerRetirement | undefined;
		const active: ActiveXfoilOwner = {
			stopRequested: false,
			detached: Promise.withResolvers<never>(),
			finished: Promise.withResolvers<void>(),
		};
		activeXfoilOwners.add(active);
		let launchAuthorized = false;
		let refusedLaunch: { cause: unknown } | undefined;
		const authorizeLaunch = () => {
			try {
				opts?.signal?.throwIfAborted();
				throwIfXfoilAdmissionClosed();
				if (active.stopRequested || active.handoffError) {
					throw new XfoilAdmissionError("XFOIL launch permission was revoked during preparation");
				}
			} catch (cause) {
				refusedLaunch = { cause };
				throw cause;
			}
			launchAuthorized = true;
		};
		const capture = async () => {
			const owned = await transport(localCommands, opts, directory, authorizeLaunch);
			retirement = owned.retirement;
			callerInitiatedStop = owned.callerInitiatedStop;
			active.execution = owned;
			// Quarantine can occur while transport setup is pending, before
			// its STOP hook exists. Do not lose that request on late delivery.
			if (active.stopRequested) deliverXfoilStop(active);
			if (active.handoffError) {
				void owned.completion.exit.catch(() => {});
				void owned.completion.receipt.catch(() => {});
				deliverXfoilShutdownHandoff(active);
				throw active.handoffError;
			}
			return observeXfoilPrelaunch(active, owned, opts?.signal);
		};
		try {
			outcome = await Promise.race([capture(), active.detached.promise]);
			if (active.handoffError) throw active.handoffError;
		} catch (cause) {
			// This adapter never invoked a launcher on minimum-record failure
			// or refused authorization. No live owner has to be retired.
			if (!launchAuthorized && !active.execution && !active.handoffError
				&& (cause instanceof XfoilPrelaunchRecordError || (refusedLaunch && refusedLaunch.cause === cause))) {
				throw cause;
			}
			const retained = new XfoilWorkspaceOwnershipError(directory, commands[XFOIL_INPUT_FILE], cause, retirement);
			quarantineXfoilOwner(retained, active);
			throw retained;
		} finally {
			detachXfoilPersistence(active);
			activeXfoilOwners.delete(active);
			active.finished.resolve();
		}
		// These throws precede publication but do not retain a proved workspace.
		if ("kind" in outcome) {
			if (outcome.kind === "solver-exit") throw new XfoilSolverExitError(outcome.exitCode);
			const signal = opts?.signal;
			if (signal?.aborted && callerInitiatedStop?.()) throw signal.reason;
			if (outcome.kind === "timeout") throw new XfoilTimeoutError();
			throw new XfoilStoppedError();
		}
		return outcome.stdout;
	}

	private async executeInDirectory(
		commands: string[],
		opts: XfoilExecutionOptions | undefined,
		directory: string,
	): Promise<string> {
		const timeoutMs = opts?.timeoutMs;
		const inactivityMs = opts?.inactivityMs;
		const signal = opts?.signal;
		signal?.throwIfAborted();
		const selected = this.defaultExecutable ? await findScientificExecutable("xfoil", signal) : undefined;
		signal?.throwIfAborted();
		throwIfXfoilAdmissionClosed();
		if (selected && selected.state !== "found") throw new Error(selected.reason);
		// A running legacy PTY transport still owns its existing lifecycle.
		// Without a supervisor receipt, don't race it or treat a child-only
		// kill as cleanup. The caller checks cancellation after it settles.
		const requestedBinary = selected?.path ?? this.config.binary;
		// Disable xfoil's plotting for every batch session (PLOP → G toggles the
		// graphics-enable flag). Analysis sessions never need plots, and without
		// this a display-less host (CI container, ssh session) ABORTS the moment
		// a command tries to draw ("Cannot open display") — polars via PACC and
		// inviscid ALFA both plot. Interactive plot windows (xfoil-graphics.ts)
		// run their own xfoil instances and are unaffected.
		const cmds = ["PLOP", "G", "", ...commands];
		return new Promise((resolve, reject) => {
			// gfortran block-buffers stdout when piped — output then arrives in
			// multi-KB bursts minutes apart (GFORTRAN_UNBUFFERED_ALL is ignored by
			// the packaged binary), which starves progress reporting and makes the
			// inactivity watchdog fire on healthy runs. A PTY (script -qefc) makes
			// the runtime line-buffer, so output streams live. Fall back to a
			// plain pipe where script(1) is unavailable.
			const scriptBin = Bun.which("script");
			const binary = isAbsolute(requestedBinary) ? requestedBinary
				: Bun.which(requestedBinary) ?? resolvePath(requestedBinary);
			const quotedBinary = `'${binary.replaceAll("'", "'\\''")}'`;
			// Batch analyses must NEVER touch the user's screen: under the PTY,
			// xfoil connects to X11 eagerly at startup (before PLOP G arrives on
			// stdin) and pops its plot window. Strip DISPLAY so the batch path is
			// hard-headless; the interactive windows (xfoil-graphics.ts) spawn
			// separately with DISPLAY intact.
			const env: Record<string, string | undefined> = {
				...process.env,
				GFORTRAN_UNBUFFERED_ALL: "1",
			};
			env.DISPLAY = undefined;
			env.WAYLAND_DISPLAY = undefined;
			const proc = spawn({
				cmd: scriptBin
					? [scriptBin, "-qefc", quotedBinary, "/dev/null"]
					: [binary],
				cwd: directory,
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				env,
			});

			let stdout = "";
			let stderr = "";
			let resolved = false;
			let lastActivity = Date.now();

			// Absolute cap — for sweeps this is set generously; the real hang
			// detector is the inactivity watchdog below.
			const timer = setTimeout(() => {
				if (!resolved) {
					resolved = true;
					proc.kill();
					clearInterval(watchdog);
					reject(new Error(`XFOIL timed out after ${timeoutMs ?? this.config.timeout}ms`));
				}
			}, timeoutMs ?? this.config.timeout);

			// Inactivity watchdog: a healthy sweep prints iteration output
			// continuously — however slow. Only a genuinely stuck process (e.g.
			// waiting on input) goes silent; kill THAT fast instead of capping
			// total duration (a 21-point vacc-0.01 sweep legitimately runs 6+ min).
			const watchdog = inactivityMs
				? setInterval(() => {
						if (!resolved && Date.now() - lastActivity > inactivityMs) {
							resolved = true;
							proc.kill();
							clearTimeout(timer);
							clearInterval(watchdog);
							reject(
								new Error(
									`XFOIL stalled (no output for ${Math.round(inactivityMs / 1000)}s)`,
								),
							);
						}
					}, Math.max(1000, Math.floor(inactivityMs / 4)))
				: undefined;

			// Read stdout
			const readStdout = async () => {
				const reader = proc.stdout.getReader();
				const decoder = new TextDecoder();
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					lastActivity = Date.now();
					stdout += decoder.decode(value, { stream: true });
					opts?.onChunk?.(stdout);
				}
			};

			// Read stderr
			const readStderr = async () => {
				const reader = proc.stderr.getReader();
				const decoder = new TextDecoder();
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					lastActivity = Date.now();
					stderr += decoder.decode(value, { stream: true });
				}
			};

			// Start reading (keep the promises: the exit handler must drain them —
			// under the PTY the result block lands AFTER the exit event fires, and
			// resolving early truncates the tail of the output).
			const stdoutDone = readStdout();
			const stderrDone = readStderr();

			// Handle exit
			proc.exited.then(async (code) => {
				clearTimeout(timer);
				clearInterval(watchdog);
				await Promise.allSettled([stdoutDone, stderrDone]);
				if (!resolved) {
					resolved = true;
					// code alone decides: script -e propagates the child's exit code,
					// and the PTY echoes our own commands into stdout, so the old
					// `stdout.includes("QUIT")` heuristic would mask a dead process
					// as success (pinned by the pool death test).
					if (code === 0) {
						// CR → LF (not deletion): xfoil emits CR-only progress lines
						// under the PTY; deleting CRs would glue lines together.
						resolve(stdout.replace(/\r\n?/g, "\n"));
					} else {
						reject(new Error(`XFOIL exited with code ${code}: ${stderr}`));
					}
				}
			});

			// Send commands - Bun's stdin is a FileSink
			const stdin = proc.stdin;
			if (stdin) {
				// Trailing newline is REQUIRED under the PTY: closing a pipe flushes an
				// unterminated final line to the reader, closing a PTY master does not —
				// xfoil would sit at the prompt waiting for the QUIT line forever.
				stdin.write(new TextEncoder().encode(`${cmds.join("\n")}\n`));
				stdin.end();
			}
		});
	}


}

// =============================================================================
// Convenience Functions
// =============================================================================

let defaultWrapper: XfoilWrapper | null = null;

/**
 * Get default XFOIL wrapper instance
 */
export function getXfoil(): XfoilWrapper {
	if (!defaultWrapper) {
		defaultWrapper = new XfoilWrapper();
	}
	return defaultWrapper;
}

/**
 * Quick single-point analysis
 */
export async function analyzeWithXfoil(
	airfoil: Airfoil | string,
	alpha: number,
	Re: number,
	options: Partial<XfoilFlowConditions> = {},
): Promise<XfoilResult> {
	const wrapper = getXfoil();
	return wrapper.analyze(airfoil, { ...options, alpha, Re });
}

/**
 * Single-point analysis with automatic retry on convergence failure
 * Uses progressively more aggressive strategies to achieve convergence
 */
export async function analyzeWithXfoilRetry(
	airfoil: Airfoil | string,
	alpha: number,
	Re: number,
	options: Partial<XfoilFlowConditions> = {},
): Promise<XfoilResult> {
	const wrapper = getXfoil();
	return wrapper.analyzeWithRetry(airfoil, { ...options, alpha, Re });
}

/**
 * Get Cp distribution at a given angle of attack
 */
export async function getCpWithXfoil(
	airfoil: Airfoil | string,
	alpha: number,
	Re: number,
	options: Partial<XfoilFlowConditions> = {},
): Promise<CpDistribution> {
	const wrapper = getXfoil();
	return wrapper.getCpDistribution(airfoil, alpha, Re, options);
}

/**
 * Generate polar with XFOIL
 */
export async function generatePolarWithXfoil(
	airfoil: Airfoil | string,
	alphaRange: { start: number; end: number; step: number },
	Re: number,
	options: Partial<XfoilFlowConditions> = {},
): Promise<XfoilPolarResult> {
	const wrapper = getXfoil();
	return wrapper.generatePolar(airfoil, alphaRange, Re, options);
}

/**
 * Generate polar by CL sweep (CSEQ mode)
 * Sweeps by target CL instead of alpha
 */
export async function generateCLPolarWithXfoil(
	airfoil: Airfoil | string,
	clRange: { start: number; end: number; step: number },
	Re: number,
	options: Partial<XfoilFlowConditions> = {},
	request?: XfoilRequestOptions,
): Promise<XfoilPolarResult> {
	const wrapper = getXfoil();
	return wrapper.generateCLPolar(airfoil, clRange, Re, options, request);
}

/**
 * Inviscid analysis (no viscous effects)
 * Fast, always converges, returns CL and CM only
 */
export async function analyzeInviscid(
	airfoil: Airfoil | string,
	alpha: number,
): Promise<{ alpha: number; CL: number; CM: number }> {
	const wrapper = getXfoil();
	return wrapper.analyzeInviscid(airfoil, alpha);
}

/**
 * Get boundary layer data at a given angle of attack
 * Returns detailed BL parameters: δ*, θ, Cf, H, Ue, etc.
 */
export async function getBoundaryLayerData(
	airfoil: Airfoil | string,
	alpha: number,
	Re: number,
	options: Partial<XfoilFlowConditions> = {},
): Promise<BoundaryLayerData> {
	const wrapper = getXfoil();
	return wrapper.getBoundaryLayerData(airfoil, alpha, Re, options);
}

/**
 * Get panel parameters for a preset
 */
export function getPanelPreset(
	preset: keyof typeof PANEL_PRESETS,
): PanelParameters {
	return PANEL_PRESETS[preset];
}

/**
 * MDES Full-Inverse Design
 * Modifies entire airfoil to match target Cp distribution
 */
export async function designWithMdes(
	airfoil: Airfoil | string,
	targetCp: TargetCpDistribution,
	Re: number,
	options: MdesOptions = {},
): Promise<InverseDesignResult> {
	const wrapper = getXfoil();
	return wrapper.designMdes(airfoil, targetCp, Re, options);
}

/**
 * QDES Mixed-Inverse Design
 * Modifies only specified segments of airfoil
 */
export async function designWithQdes(
	airfoil: Airfoil | string,
	targetCp: TargetCpDistribution,
	Re: number,
	options: QdesOptions = { segments: [{ xStart: 0, xEnd: 1, isUpper: true }] },
): Promise<InverseDesignResult> {
	const wrapper = getXfoil();
	return wrapper.designQdes(airfoil, targetCp, Re, options);
}

// =============================================================================
// Cp Utility Functions
// =============================================================================

/**
 * Convert Cp to incompressible speed ratio q = sqrt(1 - Cp)
 * Used in XFOIL's speed formulation
 */
export function cpToQ(cp: number): number {
	if (cp > 1) {
		return 0; // Stagnation point
	}
	return Math.sqrt(1 - cp);
}

/**
 * Convert speed ratio q to Cp
 */
export function qToCp(q: number): number {
	return 1 - q * q;
}

/**
 * Scale a Cp distribution by a factor
 * Useful for adjusting pressure loading
 */
export function scaleCpDistribution(
	cp: TargetCpDistribution,
	factor: number,
): TargetCpDistribution {
	return {
		...cp,
		cpUpper: cp.cpUpper.map((v) => v * factor),
		cpLower: cp.cpLower.map((v) => v * factor),
	};
}

/**
 * Shift a Cp distribution by a constant
 */
export function shiftCpDistribution(
	cp: TargetCpDistribution,
	offset: number,
): TargetCpDistribution {
	return {
		...cp,
		cpUpper: cp.cpUpper.map((v) => v + offset),
		cpLower: cp.cpLower.map((v) => v + offset),
	};
}

/**
 * Create a target Cp distribution from an existing Cp result
 */
export function cpToTargetCp(cp: CpDistribution): TargetCpDistribution {
	return {
		xUpper: [...cp.x],
		cpUpper: [...cp.cpUpper],
		xLower: [...cp.x],
		cpLower: [...cp.cpLower],
		alpha: cp.alpha,
	};
}
