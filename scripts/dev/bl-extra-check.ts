import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { blSpecs } from "../../src/visualization/plot-adapters";
import { encodePng } from "../../src/visualization/png-encoder";
import type { BoundaryLayerData } from "../../src/core/types";
const n = 70;
const xs = Array.from({ length: n }, (_, i) => (1 - Math.cos((Math.PI * i) / (n - 1))) / 2);
const pt = (x: number, xt: number) => ({
  s: x, x, y: 0, Ue: 1.35 * Math.exp(-x * 0.6) + 0.25,
  deltaStar: 0.0008 + x * 0.004, theta: 0.0004 + x * 0.0016,
  Cf: x < xt ? 0.004 * Math.exp(-x * 3) + 0.0007 : 0.005 * Math.exp(-(x - xt) * 1.4) + 0.0014,
  H: x < xt ? 2.6 + x * 1.6 : 1.55 + (x - xt) * 2.4,
  N: x < xt ? Math.min(9, x * 26) : 9, ReTheta: 150 + x * 700,
});
const bl = { upper: xs.map((x) => pt(x, 0.32)), lower: xs.map((x) => pt(x, 0.55)), alpha: 5, Re: 1e6, Mach: 0, separation: { detected: false } } as unknown as BoundaryLayerData;
const specs = blSpecs(bl);
console.log("BL views:", specs.map((s) => s.id).join(", "));
const names: string[] = [];
for (const id of ["bl-ue", "bl-n", "bl-retheta"]) {
  const s = specs.find((x) => x.id === id);
  if (!s) continue;
  const buf = renderPlotToBuffer(s.series, { width: 460, height: 360, ...s.opts });
  const f = `scripts/e2e/out/check-${id}.png`;
  await Bun.write(f, encodePng(buf.data, buf.width, buf.height));
  names.push(f);
}
const p = Bun.spawnSync(["magick", "montage", ...names, "-tile", "3x1", "-geometry", "+4+4", "-background", "#05050f", "scripts/e2e/out/bl-extra.png"]);
console.log(p.success ? "wrote bl-extra.png" : "montage failed");
