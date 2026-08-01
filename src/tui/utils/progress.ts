/**
 * Progress / elapsed-timer rendering — PURE string builders so the whole "how a
 * running operation reads on screen" is unit-testable without a live terminal.
 * A ticking component (OperationTimer) feeds live values into `progressLine`.
 *
 * Two shapes:
 *   · determinate  — we know done/total → a real bar (e.g. batch, α-sweep).
 *   · indeterminate — a subprocess with no % (XFOIL, ccx, OpenVSP mesh) → a
 *     spinner + an elapsed timer, plus a bar that fills toward a typical
 *     estimate (capped below full so it never reads "done" early).
 */

/** Braille spinner frames (advance one per tick). */
export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function spinnerFrame(tick: number): string {
	const n = SPINNER_FRAMES.length;
	return SPINNER_FRAMES[((Math.floor(tick) % n) + n) % n];
}

/** Elapsed/duration as `m:ss`, or `h:mm:ss` past an hour. Clamps negatives to 0. */
export function formatElapsed(ms: number): string {
	const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const two = (n: number) => n.toString().padStart(2, "0");
	return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** A block bar for a 0..1 fraction (clamped). */
export function progressBar(fraction: number, width = 20): string {
	const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
	const filled = Math.round(f * width);
	return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
}

/** Typical wall-clock (ms) per op kind — drives the estimate hint + time-bar. */
export const OP_ESTIMATES: Record<string, number> = {
	mesh: 20_000,
	solve: 40_000,
	wizard: 45_000,
	vspaero: 8_000,
	xfoil: 500,
	polar: 6_000,
	cfd: 90_000,
	cfdpolar: 600_000,
	neuralfoil: 100,
	export: 3_000,
};

/**
 * Best-effort estimate (ms) for a status label by matching a keyword. Undefined
 * when nothing matches (→ the caller just shows a counting-up timer).
 */
export function estimateForLabel(label: string): number | undefined {
	const l = label.toLowerCase();
	if (/wizard|sizing|aero-?structural/.test(l)) return OP_ESTIMATES.wizard;
	if (/mesh/.test(l)) return OP_ESTIMATES.mesh;
	if (/solv/.test(l)) return OP_ESTIMATES.solve;
	if (/vspaero|α-?sweep|alpha sweep|polar sweep/.test(l)) return OP_ESTIMATES.vspaero;
	if (/openfoam|rans|\bcfd\b/.test(l)) return OP_ESTIMATES.cfd;
	if (/export|render/.test(l)) return OP_ESTIMATES.export;
	return undefined;
}

export interface ProgressLineOpts {
	label: string;
	elapsedMs: number;
	/** typical duration for the time-bar + `~est` hint (indeterminate ops). */
	estimateMs?: number;
	/** determinate progress — a real bar + `done/total`. */
	done?: number;
	total?: number;
	/** spinner glyph; defaults to ⏳ (a fixed hourglass) when omitted. */
	spinner?: string;
	/** bar width in cells. */
	width?: number;
}

/**
 * One status line for a running op:
 *   `⠙ Solving (CalculiX)…  0:12  ████████░░░░░░░░ ~0:40`      (indeterminate)
 *   `⠹ Batch 3/8  0:07  ██████░░░░░░░░░░ 3/8`                   (determinate)
 */
export function progressLine(o: ProgressLineOpts): string {
	const spin = o.spinner ?? "⏳";
	const width = o.width ?? 16;
	let s = `${spin} ${o.label}  ${formatElapsed(o.elapsedMs)}`;
	if (o.total && o.total > 0 && o.done != null) {
		s += `  ${progressBar(o.done / o.total, width)} ${o.done}/${o.total}`;
	} else if (o.estimateMs && o.estimateMs > 0) {
		// Fill toward the estimate but cap below full — an unknown-length op must
		// never look finished before it is.
		const frac = Math.min(0.95, o.elapsedMs / o.estimateMs);
		s += `  ${progressBar(frac, width)}`;
		s += o.elapsedMs < o.estimateMs ? ` ~${formatElapsed(o.estimateMs)}` : " (longer than usual…)";
	}
	return s;
}
