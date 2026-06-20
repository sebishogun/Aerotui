import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { inverseCpSpec } from "../../src/visualization/plot-adapters";
import { encodePng } from "../../src/visualization/png-encoder";
import type { InverseDesignResult } from "../../src/core/types";
const n = 70;
const x = Array.from({ length: n }, (_, i) => (1 - Math.cos((Math.PI * i) / (n - 1))) / 2);
const result = {
  airfoil: {} as InverseDesignResult["airfoil"],
  achievedCp: { x, cpUpper: x.map((v) => -2.8 * Math.exp(-v * 5) + 0.4 + 0.12 * Math.sin(v * 11)), cpLower: x.map((v) => 0.8 * Math.exp(-v * 4) - 0.15 + 0.06 * Math.sin(v * 9)), alpha: 5, Re: 1e6 },
  targetCp: { xUpper: x, cpUpper: x.map((v) => -2.8 * Math.exp(-v * 5) + 0.4), xLower: x, cpLower: x.map((v) => 0.8 * Math.exp(-v * 4) - 0.15), alpha: 5 },
  converged: true, iterations: 12, rmsError: 0.004, mode: "mdes" as const,
} satisfies InverseDesignResult;
const spec = inverseCpSpec(result);
const buf = renderPlotToBuffer(spec.series, { width: 560, height: 420, ...spec.opts });
await Bun.write("scripts/e2e/out/inverse-cp.png", encodePng(buf.data, buf.width, buf.height));
console.log("wrote inverse-cp.png");
