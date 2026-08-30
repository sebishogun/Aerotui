# CAD & Manufacturing

> From an optimized section to a real part — FreeCAD on any OS

_intro · 10 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="from-analysis-to-part"></a>

## From an airfoil to a manufacturable part

_What CAD adds on top of analysis, and the file formats that carry the geometry._

### Where CAD fits

AeroTUI gets you an optimized 2-D section and — through OpenVSP — a 3-D wing or blade surface. CAD (Computer-Aided Design) is the next step: turn that surface into a SOLID with real thickness, then add the things a part needs to exist — spar caps, a root fitting, bolt holes, a mounting boss, fillets — and produce drawings or toolpaths. Analysis tells you the shape should work; CAD makes a shape you can actually build.

![The AeroTUI → CAD → manufacture pipeline. AeroTUI owns the left half; CAD owns the right.](diagrams/cadPipeline.png)

_The AeroTUI → CAD → manufacture pipeline. AeroTUI owns the left half; CAD owns the right._

<details>
<summary>ASCII version</summary>

```text
  AeroTUI                         CAD                  Make
  ───────                         ───                  ────
  optimize section -.dat-> loft/thicken -STEP-> CAD detail
        |                  into a solid        (fillets,
        v                       |               holes, dwgs)
  build 3-D in OpenVSP -STEP----+          -STL-> print/CNC
        +---------------STL---------------------> CFD/FEA mesh
```
</details>

#### The file-format landscape

- .dat (Selig/Lednicer) — a list of airfoil x,y points. AeroTUI's native airfoil interchange; the SEED for any 3-D model.
- STEP (ISO 10303) & IGES — exact SOLID/surface interchange. This is the format you hand between CAD packages: it preserves true curved geometry (NURBS), not a faceted approximation. Prefer STEP.
- STL & OBJ — a mesh of triangles approximating the surface. Right for 3-D printing, CFD/FEA meshing, and visualisation; wrong for precision CAD editing (it has lost the underlying curves).
- DXF / SVG — 2-D profiles and drawings (laser cutting, rib templates, documentation).

> [!TIP]
> Rule of thumb: STEP to move a part between CAD programs (geometry stays exact); STL to MANUFACTURE or mesh it (geometry becomes triangles). Sending STL to a machinist or importing it for editing is the classic beginner mistake — you can't cleanly fillet a triangle soup.

- Wikipedia contributors, *Computer-aided design*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Computer-aided_design>
- Wikipedia contributors, *ISO 10303 (STEP) — Standard for the Exchange of Product model data*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/ISO_10303>

<a id="freecad"></a>

## FreeCAD — free, parametric, runs on every OS

_The any-OS CAD: Windows, macOS, Linux, even WSL2. Opens STEP from OpenVSP._

### Why FreeCAD

FreeCAD is a free, open-source (LGPL), fully PARAMETRIC 3-D modeller — and crucially it runs natively on Windows, macOS and Linux (and inside WSL2 with WSLg). That cross-platform reach is exactly why it is the CAD tool to learn first: whatever machine a student is on, FreeCAD is available and costs nothing. It is parametric (edit a dimension, the model updates), Python-scriptable (automate repetitive blade-section work), and reads the STEP/IGES that OpenVSP exports.

> [!NOTE]
> The hard truth about professional CAD: SolidWorks, Autodesk Inventor, Fusion 360, CATIA and Solid Edge are Windows-only (Fusion adds macOS; none run natively on Linux). University labs standardise on them, but they are paid and OS-locked. FreeCAD is the escape hatch that works everywhere — and it interoperates with all of them through STEP.

#### Getting an AeroTUI shape into FreeCAD

1. Airfoil-first: export the section from AeroTUI as a .dat, then in FreeCAD use the Curves workbench's 'Airfoil import' (or read the points into a sketch) to get the profile curve. Scale to chord, repeat per station, and Loft between them to make the wing/blade solid.
2. Surface-first: build the wing/blade in OpenVSP, export STEP, and just open it in FreeCAD — the solid arrives ready to detail (add a spar, shell it, cut holes).
3. Then detail it: Part Design workbench for fillets/pockets/pads; TechDraw for dimensioned drawings; Mesh/export for STL when it's time to print.

**Learn more:**

- [FreeCAD — download (Windows / macOS / Linux)](https://www.freecad.org/downloads.php)
- [FreeCAD documentation & tutorials](https://wiki.freecad.org/)
- [FreeCAD Curves workbench (airfoil/NURBS tools)](https://github.com/tomate44/CurvesWB)

```bash
winget install FreeCAD.FreeCAD      # Windows
brew install --cask freecad         # macOS
sudo apt install freecad            # Linux / WSL2 (WSLg shows the GUI)
```

_Install FreeCAD — same tool, every platform._

- FreeCAD Project, *FreeCAD — Your own 3D parametric modeler (LGPL, cross-platform)*, freecad.org — <https://www.freecad.org/>
- Wikipedia contributors, *Computer-aided design*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Computer-aided_design>

<a id="openvsp-bridge"></a>

## OpenVSP — AeroTUI's built-in CAD bridge

_Build the 3-D wing/blade from your sections and export STEP/IGES/STL — real commands._

You don't have to leave AeroTUI to get to 3-D. OpenVSP (NASA's conceptual-design tool, wired into the VSP tab) takes your airfoil sections and builds a parametric wing or blade, then exports the CAD/mesh formats above. It is the practical bridge from a 2-D polar to a 3-D model — and it's cross-platform too (the Windows installer ships a native GUI; the Python API runs anywhere).

```bash
# Solid/surface interchange for CAD editing (exact geometry)
aerotui vsp export step wing.step
aerotui vsp export iges wing.iges

# Mesh for 3-D printing, CFD or FEA (exports the session model)
aerotui vsp export stl wing.stl
aerotui vsp export obj wing.obj

# Push the working airfoil out as a .dat (seed for a CAD loft)
#   command mode inside the TUI:  :vspexport
```

_Export a VSP model to CAD (STEP/IGES) or mesh (STL/OBJ) — headless CLI._

> [!NOTE]
> Supported VSP export formats: stl, obj, step, iges, dxf, svg. Use STEP/IGES when the next stop is FreeCAD/SolidWorks; STL/OBJ when it's a printer or a mesher; DXF/SVG for 2-D rib templates and drawings. The FEA tab separately writes an STL plus a CalculiX .inp deck when you mesh a structure.

> [!WARNING]
> Per the Setup module, the OpenVSP GUI is a native desktop app (Windows installer at openvsp.org); on Linux/WSL2 the Python API + exports work, but the GUI needs an X server (and the Wayland workaround in the project notes). For pure geometry export, the headless CLI above is enough.

- NASA, *OpenVSP — Open Vehicle Sketch Pad*, NASA — <https://openvsp.org/>
- Wikipedia contributors, *ISO 10303 (STEP) — Standard for the Exchange of Product model data*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/ISO_10303>

<a id="windows-first-cad"></a>

## Platform reality: Windows, WSL2 & CAD

_Run analysis in WSL2, run CAD on Windows, share files at /mnt/c — and FreeCAD bridges both._

Most students are on Windows, and that is fortunate for CAD specifically — it is where almost all professional CAD runs. But the command-line analysis half of this toolchain (AeroTUI, XFOIL, NeuralFoil, OpenFOAM, CalculiX) is happiest on Linux. The clean answer is to use both, the way the Setup module lays out.

- Heavy command-line / solvers → WSL2 (a real Linux on Windows): apt-install the solvers, run AeroTUI there, enjoy the Unix tooling the manuals assume.
- CAD & 3-D GUI work → native Windows: FreeCAD (or SolidWorks/Fusion/Inventor if your lab provides them), and the OpenVSP GUI.
- Share files across the boundary: WSL2 mounts your Windows drive at /mnt/c, so export a STEP from WSL into /mnt/c/Users/you/... and open it in Windows FreeCAD — no copying.
- On macOS/Linux, skip the split: FreeCAD and the solvers all run natively; only the Windows-only commercial CAD is off the table (FreeCAD covers it).

> [!TIP]
> WSL2 is the single biggest upgrade to a Windows development environment — a genuine Linux kernel, one PowerShell command to install. But it is a DEV environment, not a CAD environment: GPU-accelerated CAD and the polished commercial packages stay on the Windows side. Learn WSL2 for the analysis, keep FreeCAD for the modeling, and you are covered on any machine. (See Setup → 'WSL2 — a real Linux'.)

> **✎ Problem.** You optimized a blade section in AeroTUI, lofted the blade in OpenVSP, and now need to (1) hand the geometry to a friend running SolidWorks, (2) 3-D print a scale model, and (3) mesh it for a CFD check. Which export format for each, and why?
>
> **Given:** VSP export formats: stl, obj, step, iges, dxf, svg
>
> **Hint:** Exact solid geometry vs a triangle mesh — which task needs which?

<details>
<summary>Show solution</summary>

(1) SolidWorks editing → STEP (or IGES): exact NURBS solid, edits cleanly across CAD packages.
(2) 3-D printer → STL: slicers want a watertight triangle mesh.
(3) CFD mesher → STL (or OBJ): a surface mesh is exactly what the mesher consumes.

**Answer:** STEP for the CAD hand-off (precision geometry survives), STL for both the printer and the CFD mesh (a triangle mesh is what each of those tools wants). Never send STL to the SolidWorks user — they'd get un-editable facets instead of a real solid.
</details>

- Microsoft, *Windows Subsystem for Linux (WSL) documentation*, Microsoft Learn — <https://learn.microsoft.com/windows/wsl/>
- FreeCAD Project, *FreeCAD — Your own 3D parametric modeler (LGPL, cross-platform)*, freecad.org — <https://www.freecad.org/>
- Wikipedia contributors, *ISO 10303 (STEP) — Standard for the Exchange of Product model data*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/ISO_10303>

<a id="end-to-end"></a>

## End-to-end: section → solid → made

_The full checklist tying AeroTUI's analysis, FEA and CAD together._

Putting the whole toolchain in order — every step is something you've now seen in a module:

1. Design & optimize the 2-D section (Design tab → o, the Genetic-Optimization module) at the section's design Reynolds number.
2. Export it: :vspexport (or the CLI) writes the .dat.
3. Build the 3-D wing/blade in OpenVSP from your sections (chord + twist schedule from the Wind-Turbine module).
4. Export STEP for CAD, and STL for meshing/printing (aerotui vsp export …).
5. Detail the solid in FreeCAD — spar, shell, root fitting, holes, fillets, drawings.
6. Check the structure: mesh + solve in the FEA tab (VSP → Structures, CalculiX) to confirm it survives the loads before you commit material.
7. Manufacture: STL → 3-D print or CNC; DXF rib templates → laser cutter.

> [!IMPORTANT]
> This is the arc of the whole course: the governing equations explain why the section works, XFOIL/NeuralFoil + the GA find a GOOD section, BEM turns sections into a rotor, FEA proves it's STRONG enough, and CAD makes it real. Analysis without manufacture is a simulation; CAD is where it becomes a part.

**Learn more:**

- [FreeCAD — getting started](https://wiki.freecad.org/Getting_started)
- [OpenVSP — downloads & tutorials](https://openvsp.org/)
- [STEP vs STL — exchange formats explained (Wikipedia)](https://en.wikipedia.org/wiki/ISO_10303)

- FreeCAD Project, *FreeCAD — Your own 3D parametric modeler (LGPL, cross-platform)*, freecad.org — <https://www.freecad.org/>
- NASA, *OpenVSP — Open Vehicle Sketch Pad*, NASA — <https://openvsp.org/>
- Wikipedia contributors, *Computer-aided design*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Computer-aided_design>
