/**
 * createDragRotate — mouse-drag → yaw/pitch for the in-terminal 3D views. Verifies
 * the gesture is anchored on press (no jump), deltas scale by sensitivity, the
 * directions mirror the arrow keys, and the gesture resets on drag-end.
 */
import { describe, expect, it } from "bun:test";
import { createDragRotate } from "../../tui/utils/drag-rotate";

/** Minimal stand-in for OpenTUI's MouseEvent. */
function ev(x: number, y: number) {
	let prevented = false;
	return {
		x,
		y,
		preventDefault() {
			prevented = true;
		},
		get prevented() {
			return prevented;
		},
	};
}

/** A signal-like updater capturing the running value. */
function tracker(initial: number) {
	let v = initial;
	const set = (fn: (prev: number) => number) => {
		v = fn(v);
	};
	return { set, get: () => v };
}

describe("createDragRotate", () => {
	it("applies dx→yaw and dy→pitch scaled by sensitivity, after a press anchor", () => {
		const yaw = tracker(0);
		const pitch = tracker(0);
		const d = createDragRotate(yaw.set, pitch.set, 0.1);

		d.onMouseDown(ev(10, 10));
		d.onMouseDrag(ev(13, 14)); // dx=+3, dy=+4

		expect(yaw.get()).toBeCloseTo(0.3, 6); // 3 * 0.1
		expect(pitch.get()).toBeCloseTo(0.4, 6); // 4 * 0.1
	});

	it("accumulates across successive drag events", () => {
		const yaw = tracker(0);
		const pitch = tracker(0);
		const d = createDragRotate(yaw.set, pitch.set, 0.1);

		d.onMouseDown(ev(0, 0));
		d.onMouseDrag(ev(2, 0)); // +0.2
		d.onMouseDrag(ev(5, 0)); // +0.3 more
		expect(yaw.get()).toBeCloseTo(0.5, 6);
	});

	it("mirrors arrow-key directions (right→+yaw, down→+pitch; left/up negative)", () => {
		const yaw = tracker(0);
		const pitch = tracker(0);
		const d = createDragRotate(yaw.set, pitch.set, 0.1);

		d.onMouseDown(ev(10, 10));
		d.onMouseDrag(ev(7, 6)); // dx=-3, dy=-4
		expect(yaw.get()).toBeCloseTo(-0.3, 6);
		expect(pitch.get()).toBeCloseTo(-0.4, 6);
	});

	it("anchors the FIRST gesture even without a down (no jump from origin)", () => {
		const yaw = tracker(0);
		const pitch = tracker(0);
		const d = createDragRotate(yaw.set, pitch.set, 0.1);

		d.onMouseDrag(ev(50, 50)); // first ever — just anchors, no rotation
		expect(yaw.get()).toBe(0);
		expect(pitch.get()).toBe(0);
		d.onMouseDrag(ev(51, 50)); // now +0.1
		expect(yaw.get()).toBeCloseTo(0.1, 6);
	});

	it("resets on drag-end so the next press re-anchors (no cross-gesture jump)", () => {
		const yaw = tracker(0);
		const pitch = tracker(0);
		const d = createDragRotate(yaw.set, pitch.set, 0.1);

		d.onMouseDown(ev(0, 0));
		d.onMouseDrag(ev(3, 0)); // +0.3
		d.onMouseDragEnd();

		// New gesture far away — must NOT jump by the (large) position difference.
		d.onMouseDown(ev(80, 0));
		d.onMouseDrag(ev(81, 0)); // +0.1 only
		expect(yaw.get()).toBeCloseTo(0.4, 6);
	});

	it("calls preventDefault on a rotating drag", () => {
		const yaw = tracker(0);
		const pitch = tracker(0);
		const d = createDragRotate(yaw.set, pitch.set);
		d.onMouseDown(ev(0, 0));
		const e = ev(1, 1);
		d.onMouseDrag(e);
		expect(e.prevented).toBe(true);
	});
});
