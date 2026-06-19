import { generateNACA4 } from "../../src/core/airfoil";
import { renderCpVectorsToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { encodePng } from "../../src/visualization/png-encoder";
import type { CpDistribution } from "../../src/core/types";
const af = generateNACA4("2412");
const n = 90;
const x = Array.from({ length: n }, (_, i) => (1 - Math.cos((Math.PI * i) / (n - 1))) / 2);
const cp: CpDistribution = {
  x,
  cpUpper: x.map((xx) => -3.1 * Math.exp(-xx * 5.5) + 0.45 - 0.25 * (1 - xx)),
  cpLower: x.map((xx) => 0.95 * Math.exp(-xx * 4) - 0.12 - 0.1 * xx),
  alpha: 5, Re: 1e6,
};
const buf = renderCpVectorsToBuffer(af.coordinates, cp, { width: 620, height: 460 });
await Bun.write("scripts/e2e/out/cpv.png", encodePng(buf.data, buf.width, buf.height));
console.log("wrote cpv.png");
