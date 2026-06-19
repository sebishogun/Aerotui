import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { blSpecs } from "../../src/visualization/plot-adapters";
import { encodePng } from "../../src/visualization/png-encoder";
import type { BoundaryLayerData } from "../../src/core/types";
const n = 70;
const xs = Array.from({ length: n }, (_, i) => (1 - Math.cos((Math.PI * i) / (n - 1))) / 2);
const pt = (x: number) => ({ s: x, x, y: 0, Ue: 1.3, deltaStar: 0.001, theta: 0.0005, Cf: 0.004, H: 2.5, Hstar: 1.75 - x * 0.15, Ctau: x < 0.35 ? 0 : 0.03 * (x - 0.35) });
const bl = { upper: xs.map(pt), lower: xs.map(pt), alpha: 5, Re: 1e6, Mach: 0, separation: { detected: false } } as unknown as BoundaryLayerData;
console.log("BL views:", blSpecs(bl).map((s) => s.id).join(", "));
const names: string[] = [];
for (const id of ["bl-hstar", "bl-ctau"]) {
  const s = blSpecs(bl).find((x) => x.id === id);
  if (!s) { console.log("MISSING", id); continue; }
  const buf = renderPlotToBuffer(s.series, { width: 440, height: 340, ...s.opts });
  const f = `scripts/e2e/out/check-${id}.png`;
  await Bun.write(f, encodePng(buf.data, buf.width, buf.height)); names.push(f);
}
Bun.spawnSync(["magick", "montage", ...names, "-tile", "2x1", "-geometry", "+4+4", "-background", "#05050f", "scripts/e2e/out/bl-hstar-ctau.png"]);
console.log("wrote bl-hstar-ctau.png");
