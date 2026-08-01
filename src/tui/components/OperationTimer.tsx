/**
 * OperationTimer — a live "how long has this been running" indicator. Ticks an
 * elapsed clock (+ spinner) while `active()`, and renders the pure `progressLine`
 * so a long op (XFOIL, ccx, OpenVSP mesh, CFD, batch) always shows a spinner, an
 * elapsed timer and — when we know the shape — a bar filling toward an estimate
 * or a real done/total. The formatting is unit-tested in tui/progress.test.ts.
 */
import { Show, createEffect, createSignal, onCleanup } from "solid-js";
import { estimateForLabel, progressLine, spinnerFrame } from "../utils/progress";

interface OperationTimerProps {
	/** paint only while true. */
	active: () => boolean;
	/** the op's status label (e.g. "Solving (CalculiX)…"). */
	label: () => string;
	/** epoch ms when the op began (Date.now()). */
	startedAt: () => number;
	/** override the auto estimate (from the label) — ms. */
	estimateMs?: () => number | undefined;
	/** determinate progress → a real bar + done/total. */
	done?: () => number | undefined;
	total?: () => number | undefined;
	color?: string;
}

export function OperationTimer(props: OperationTimerProps): unknown {
	const [now, setNow] = createSignal(Date.now());
	const [tick, setTick] = createSignal(0);

	// Tick ~4×/s while active; reset + stop when it isn't.
	createEffect(() => {
		if (!props.active()) return;
		setNow(Date.now());
		setTick(0);
		const id = setInterval(() => {
			setNow(Date.now());
			setTick((t) => t + 1);
		}, 250);
		onCleanup(() => clearInterval(id));
	});

	const line = (): string =>
		progressLine({
			label: props.label(),
			elapsedMs: now() - props.startedAt(),
			estimateMs: props.estimateMs?.() ?? estimateForLabel(props.label()),
			done: props.done?.(),
			total: props.total?.(),
			spinner: spinnerFrame(tick()),
		});

	return (
		<Show when={props.active()}>
			<text fg={props.color ?? "#ffcc00"}>{line()}</text>
		</Show>
	);
}
