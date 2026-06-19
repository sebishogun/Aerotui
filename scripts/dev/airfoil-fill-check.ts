import { generateNACA4 } from "../../src/core/airfoil";
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { encodePng } from "../../src/visualization/png-encoder";
const af = generateNACA4("2412");
const buf = renderPlotToBuffer([], { width: 600, height: 300, airfoil: af.coordinates });
await Bun.write("scripts/e2e/out/airfoil-fill.png", encodePng(buf.data, buf.width, buf.height));
console.log("wrote airfoil-fill.png");
