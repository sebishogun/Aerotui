# AeroTUI Rendering & Visualization

> How AeroTUI draws — airfoils, polar plots, 3D wireframes, CFD/FEA fields — **inside
> the terminal**. There is no browser or desktop-GL renderer; everything is either
> **text** (ASCII/braille) or **pixels** painted through the terminal's own graphics
> protocol (**Kitty** or **Sixel**). 3D is rasterized to an RGBA buffer on the CPU
> (default) or WebGPU (experimental), then handed to the same pixel path.

## The two output kinds

| Kind | When | Modules |
|------|------|---------|
| **Text** — ASCII / Unicode-block / braille | Always available; the fallback when no graphics protocol is present | `visualization/ascii.ts`, `airfoil-renderer.ts`, `ascii-charts.ts` |
| **Pixels** — Kitty or Sixel | When the terminal supports a graphics protocol | `kitty-airfoil-renderer.ts`, `sixel-airfoil-renderer.ts` |

Every graphic degrades: if the terminal can't do Kitty or Sixel, the same view
renders as braille/ASCII instead of failing.

## Protocol detection

`visualization/terminal-graphics-detect.ts` decides what the terminal can do:

- `getGraphicsProtocol()` → `"kitty" | "sixel" | "none"`
- `hasGraphicsSupport()` → boolean
- Detection is from the environment/terminal responses; results are cached.

Nothing downstream hard-codes a protocol — painters ask the detector and route
accordingly.

## The pixel path (RGBA → terminal)

All pixel rendering funnels through one dispatch in `sixel-airfoil-renderer.ts`:

```
rgbaToPositionedGraphics(rgba, cols, rows, …)
   ├─ protocol = kitty →  rgbaToPositionedKitty(…)   (kitty-airfoil-renderer.ts)
   └─ protocol = sixel →  rgbaToPositionedSixel(…)   (uses the `sixel` package)
```

Producers build an **RGBA byte buffer** and call `rgbaToPositionedGraphics`; the
same buffer works on both protocols. This is why the "dual-protocol" rule holds —
no view should call a kitty-only path directly.

## 2D: airfoils & plots

- Airfoil previews and polar plots are drawn to an RGBA buffer and painted via the
  pixel path, or rendered as braille/ASCII when there's no protocol.
- The reusable painter is **`KittyPlotImage`** (`tui/components/KittyPlotImage.tsx`) —
  it measures its host box, sizes the buffer from the measured placement, and repaints
  on resize (see "Responsive rendering" below). Polar plots, figure previews, Cp/BL
  panels all go through it.
- PNG encode/decode (`png-encoder.ts` `encodePng`, `png-decoder.ts`) back the figure
  exports and the sixel path.

## 3D: wireframes, CFD & FEA fields

3D scenes (VSP geometry, CFD flow planes, FEA meshes) are triangle layers projected
and filled into an RGBA buffer, then sent through the pixel path. Two producers, same
output:

| Path | Export | Role |
|------|--------|------|
| **CPU rasterizer** | `mesh-raster.ts` → `rasterizeScene` | **Default.** Synchronous, viridis-colour-mapped by a per-vertex scalar. Runs *inside* the OpenTUI render loop — where the GPU's async readback would starve. This is what actually ships pixels for the VSP/CFD/FEA views. |
| **WebGPU** | `gpu-renderer.ts` → `renderMeshGPU`, gated by `isGPUAvailable()` | Offscreen WebGPU texture (bun-webgpu → wgpu/Vulkan) with pixel readback. **Experimental**; auto-skips to the CPU/braille path when WebGPU isn't available. |

There is also `webgpu-airfoil-renderer.ts` (an experimental OpenTUI `ThreeCliRenderer`
path for smooth airfoil curves, gated by `shouldUseWebGPU()`/`checkWebGPUAvailable()`);
it falls back to braille when its optional runtime isn't present.

The painter for scenes is **`KittySceneImage`** (`tui/components/KittySceneImage.tsx`) —
it composites the scene layers and paints via `rgbaToPositionedGraphics`, and (like
`KittyPlotImage`) re-measures and repaints on resize. `scene-grid.ts` draws the
reference grid/axes behind a mesh.

## Responsive rendering (non-negotiable)

Every in-terminal graphic **must rescale and redraw on resize**. Two paths are wired
for every graphic:

1. **Box reflow** — the host `<box onSizeChange={() => setLayoutTick(v => v + 1)}>`;
   the tick is passed to the painter.
2. **Resize-settled signal** — the painter also repaints on `layoutEpoch` from
   `appStore` (fires when a window resize settles).

The buffer is sized **from the measured box** (`computePreviewPlacement` →
`placement.cols/rows`), never hard-coded. In-overlay graphics pass `paintOverOverlay`
so they aren't cleared by the overlay guard. `KittyPlotImage` is the reference
implementation of all of this.

## Module map

```
visualization/
├── terminal-graphics-detect.ts   # protocol detection (kitty/sixel/none)
├── ascii.ts, ascii-charts.ts     # text/braille charts
├── airfoil-renderer.ts           # airfoil → text or RGBA
├── kitty-airfoil-renderer.ts     # rgbaToPositionedKitty
├── sixel-airfoil-renderer.ts     # rgbaToPositionedGraphics / …Sixel  (dispatch)
├── mesh-raster.ts                # rasterizeScene — CPU 3D (default)
├── gpu-renderer.ts               # renderMeshGPU — WebGPU (experimental)
├── webgpu-airfoil-renderer.ts    # experimental Three/OpenTUI curve path
├── scene-grid.ts                 # 3D reference grid + axes
├── png-encoder.ts / png-decoder.ts
└── figure-*.ts, plot-*.ts        # figure board, export, adapters

tui/components/
├── KittyPlotImage.tsx            # responsive 2D painter (reference impl)
└── KittySceneImage.tsx           # responsive 3D scene painter
```

## Dependencies

Real graphics deps: **`@opentui/core`** (the TUI/render loop) and **`sixel`** (Sixel
encoding). Kitty encoding, PNG, the CPU rasterizer and detection are in-tree. WebGPU
is via an optional `bun-webgpu` runtime and is skipped when unavailable — there is no
`three`, `node-3d`, `glfw-raub`, `webgl-raub`, or browser/WebGL renderer.
