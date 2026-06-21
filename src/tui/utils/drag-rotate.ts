/**
 * Mouse-drag → yaw/pitch rotation for the in-terminal 3D views (the CFD OpenFOAM
 * field and the VSP model). Press and drag to spin the model, like grabbing it in
 * a desktop viewer — the same gesture ParaView/OpenVSP use, but in the terminal.
 *
 * Cell-granular and protocol-agnostic: it reads the mouse position OpenTUI already
 * decodes from the terminal's xterm mouse reports, so it works anywhere mouse
 * reporting does (kitty, Windows Terminal, WezTerm, xterm, tmux, VS Code) — no
 * GPU, no platform code. `sens` is radians of rotation per terminal cell dragged.
 *
 * Returns box props: spread onto the host `<box>` of the rendered image. A drag
 * mirrors the arrow-key directions (right → +yaw, down → +pitch) so mouse and
 * keyboard agree.
 */

/** The slice of OpenTUI's MouseEvent this needs (kept structural to avoid coupling). */
interface DragMouseEvent {
	readonly x: number;
	readonly y: number;
	preventDefault(): void;
}

/** A SolidJS-style setter accepting an updater function. */
type NumberUpdater = (updater: (prev: number) => number) => void;

export interface DragRotateHandlers {
	onMouseDown: (event: DragMouseEvent) => void;
	onMouseDrag: (event: DragMouseEvent) => void;
	onMouseDragEnd: () => void;
}

export function createDragRotate(
	setYaw: NumberUpdater,
	setPitch: NumberUpdater,
	sens = 0.06,
): DragRotateHandlers {
	let lastX: number | null = null;
	let lastY: number | null = null;

	return {
		// Anchor the gesture so the first drag delta is measured from the press,
		// not from wherever the previous gesture happened to end.
		onMouseDown(event: DragMouseEvent): void {
			lastX = event.x;
			lastY = event.y;
		},
		onMouseDrag(event: DragMouseEvent): void {
			if (lastX === null || lastY === null) {
				lastX = event.x;
				lastY = event.y;
				return;
			}
			const dx = event.x - lastX;
			const dy = event.y - lastY;
			lastX = event.x;
			lastY = event.y;
			if (dx !== 0) setYaw((v) => v + dx * sens);
			if (dy !== 0) setPitch((v) => v + dy * sens);
			event.preventDefault();
		},
		onMouseDragEnd(): void {
			lastX = null;
			lastY = null;
		},
	};
}
