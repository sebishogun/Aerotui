import { generateNACA4 } from "../../src/core/airfoil";
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { geometrySpec } from "../../src/visualization/plot-adapters";
import { encodePng } from "../../src/visualization/png-encoder";
import type { AirfoilCoordinates } from "../../src/core/types";
const s = geometrySpec(generateNACA4("4412").coordinates as AirfoilCoordinates);
const buf = renderPlotToBuffer(s.series, { width: 520, height: 380, ...s.opts });
await Bun.write("scripts/e2e/out/geom.png", encodePng(buf.data, buf.width, buf.height));
console.log("wrote geom.png");
