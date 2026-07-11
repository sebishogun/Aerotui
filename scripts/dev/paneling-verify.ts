/**
 * Real-XFOIL proof that the x/c chord point-distribution actually drives XFOIL's
 * paneling (not just the preview). Packs 40 panels into mid-chord [0.4,0.6] —
 * where XFOIL's default cosine paneling is naturally sparse — and confirms the
 * converged run has many more nodes there than the control.
 *
 *   bun run scripts/dev/paneling-verify.ts     (needs xfoil on PATH; runs headless)
 */
import { generateNACA4 } from "../../src/core/airfoil";
import { XfoilWrapper } from "../../src/analysis/xfoil/wrapper";

// Headless: never open an X window (see memory — own workspace only).
process.env.DISPLAY = "";
process.env.WAYLAND_DISPLAY = "";

const af = generateNACA4("2412");
const xf = new XfoilWrapper();
const Re = 1e6;
const alpha = 5;
const band = [{ start: 0.4, end: 0.6, count: 40 }];

const ctrl = await xf.getCpDistribution(af, alpha, Re, {});
const test = await xf.getCpDistribution(af, alpha, Re, { chordSegments: band });
const inMid = (x: number[]): number => x.filter((v) => v >= 0.4 && v <= 0.6).length;

console.log(`control : ${ctrl.x.length} stations, ${inMid(ctrl.x)} in x/c [0.4,0.6]`);
console.log(`banded  : ${test.x.length} stations, ${inMid(test.x)} in x/c [0.4,0.6]`);

const converged = ctrl.x.length > 10 && test.x.length > 10;
const paneled = inMid(test.x) >= inMid(ctrl.x) + 20;
console.log(`converged on custom nodes: ${converged}`);
console.log(`band densified mid-chord : ${paneled}`);
if (!converged || !paneled) {
	console.error("FAIL: chord distribution did not drive XFOIL paneling");
	process.exit(1);
}
console.log("PASS — XFOIL paneled where the distribution placed points");
