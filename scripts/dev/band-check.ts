import { generateNACA4 } from "../../src/core/airfoil";
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { encodePng } from "../../src/visualization/png-encoder";
const af = generateNACA4("2412");
const a: number[] = []; for (let x = -5; x <= 15; x += 0.5) a.push(x);
const buf = renderPlotToBuffer(
  [{ x: a, y: a.map((v) => 0.11 * (v + 2)), color: "#00d0ff" }],
  { width: 620, height: 580, xTitle: "alpha", yTitle: "C_L", zeroLineX: true, zeroLineY: true, airfoil: af.coordinates },
);
await Bun.write("scripts/e2e/out/band-check.png", encodePng(buf.data, buf.width, buf.height));
console.log("wrote band-check.png");
