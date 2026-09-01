# Manual — XFOIL

> The workhorse: panel method + viscous boundary layer, in milliseconds

_intro · 9 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="what"></a>

## What XFOIL is, and when to reach for it

_Mark Drela's MIT code: inviscid panels coupled to a boundary layer, ~ms per point._

XFOIL is an interactive program for the design and analysis of subsonic isolated airfoils, written by Mark Drela at MIT (in Fortran) and released in 1989. It pairs a fast inviscid panel method for the outer flow with an integral boundary-layer method coupled through the displacement thickness, and an e^N transition criterion. That combination gives you lift, drag, moment, pressure distributions and transition/separation in tens to a few hundred milliseconds per operating point.

- Strength: low-to-moderate Reynolds numbers (model aircraft, drones, sailplanes, UAVs, wind-turbine sections) where the viscous boundary layer and laminar separation bubbles dominate.
- Speed/fidelity: ~ms per point — orders of magnitude faster than CFD, far more physical than a pure inviscid or analytical estimate.
- Limits: a single 2-D airfoil, attached-ish flow, low Mach (compressibility via a Karman–Tsien correction). Deep stall and strong 3-D effects need CFD.

> [!NOTE]
> Language matters for speed: XFOIL is Fortran (compiled, numeric-tight), which is why it's so fast; AeroTUI is TypeScript and SHELLS OUT to the real xfoil binary rather than reimplementing it. You get the genuine Drela solver, driven by a modern UI.

> [!NOTE]
> A notation heads-up: XFOIL predates the strict convention and labels its section outputs CL, CD, CM on screen and in polar files. Read them as the section coefficients c_l, c_d, c_m — this course reserves uppercase C_L/C_D for the 3-D wing (Setup → How to use this course, notation box).

XFOIL's method and origins.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>

<a id="core"></a>

## 90% with 10% of the commands — a full viscous polar

_Copy-paste these. One NACA section, a viscous sweep, a saved polar._

XFOIL is a nest of menus, but you only need a handful to do real work. Here is a complete interactive session: generate a NACA 2412, set viscous Re = 10⁶, accumulate a polar to a file, sweep α from 0° to 12°, and quit. Lines you type are shown; menu prompts are in the comments.

```xfoil
NACA 2412          # generate the airfoil (or: LOAD myfoil.dat)
OPER               # enter the operating-point menu
VISC 1e6           # viscous, Reynolds = 1,000,000
ITER 200           # allow up to 200 BL iterations
PACC               # start polar accumulation
mypolar.txt        #   (filename to save the polar to)
                   #   (blank = no dump file)
ASEQ 0 12 1        # alpha sequence: 0 to 12 deg, step 1
                   # (blank line leaves the OPER menu)
QUIT
```

_A complete XFOIL viscous-polar session. PACC toggles polar accumulation; ASEQ sweeps alpha._

The other three commands you'll use constantly, inside OPER after a converged point:

```xfoil
ALFA 5         # solve a single angle of attack (5 deg)
CPWR cp.txt    # write the surface Cp distribution to a file
VPAR           # viscous params: N (Ncrit), XTR (forced transition)…
```

_Single-point solve, Cp export, and the viscous-parameter sub-menu._

```xfoil
Cl 0.5         # solve for a prescribed lift coefficient (instead of ALFA)
INIT           # re-initialize a stuck boundary layer, then retry the point
SAVE new.dat   # write the current airfoil to a labeled coordinate file
PPAR           # paneling menu — panel count & spacing (the accuracy knob)
GDES           # geometry-design menu — flaps, thickness, camber edits
```

_Five more commands that earn their keep (all verified against Drela's manual): spec-CL solves, BL re-initialization when a point refuses to converge, saving edited geometry, and the two menus AeroTUI's :ppar and Design tab wrap._

> [!TIP]
> Convergence tip: if a polar stalls at a hard alpha, don't start the sweep there. Begin near α=0 and sweep OUTWARD (0→12, then INIT, 0→−5). AeroTUI's polar generator does exactly this for you.

XFOIL OPER command set.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

<a id="from-aerotui"></a>

## Drive XFOIL from AeroTUI (no menus needed)

_The CLI + commands wrap the same binary — same results, zero menu-wrangling._

Everything above is one command in AeroTUI, which builds the XFOIL session for you and parses the output. From the shell:

```bash
aerotui polar "NACA 2412" -e xfoil -r 1e6 --alpha-start 0 --alpha-end 12
aerotui cp    "NACA 2412" -a 5 -r 1e6        # Cp + CPmin + critical Mach
aerotui bl    "NACA 2412" -a 5 -r 1e6        # boundary layer + e^N transition
aerotui hmom  "NACA 2412" 0.75 -a 5 -r 1e6   # real viscous hinge moment
aerotui polar "NACA 2412" -e xfoil -o my.plr # write a native XFOIL .plr file
```

_AeroTUI CLI — the XFOIL workflow without touching a menu._

Inside the TUI, the same lives on keys and `:` commands: `x` selects the XFOIL engine, `p` runs a polar, `c` fetches Cp, `Shift+B` the boundary layer, `:crit` CPmin/critical-Mach, `:hmom` the hinge moment, `:ppar` the panel-control screen.

AeroTUI wraps the xfoil binary.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

<a id="load-your-airfoil"></a>

## Use your OWN XFOIL with the selected airfoil

_Export the airfoil to a .dat and LOAD it in any XFOIL session._

Want to keep using raw XFOIL but with an airfoil you've selected or edited here? Export it to a coordinate file and load it. In AeroTUI, run:

```bash
:xfoil dat        # writes ~/.aerotui/exports/<name>.dat and prints the LOAD line
```

_AeroTUI command — exports the selected airfoil to a standard XFOIL .dat._

Then start your own XFOIL and load that file (the exact path is shown in the status bar after the export):

```xfoil
xfoil                                  # (in your shell)
LOAD ~/.aerotui/exports/your_name.dat  # load the exported airfoil
PANE                                   # re-panel cleanly
OPER                                   # …and you're off
```

_Loading the AeroTUI-exported airfoil into a standalone XFOIL session._

> [!TIP]
> The CLI can also write .dat directly: `aerotui tfac "NACA 0012" 1.2 -o thick.dat`, `aerotui smooth e423 0.5 3 -o e423s.dat`, etc. — then LOAD the result in XFOIL.

**Learn more:**

- [XFOIL home (Mark Drela, MIT)](https://web.mit.edu/drela/Public/web/xfoil/) — binary, docs, user guide
- [XFOIL user guide (PDF)](https://web.mit.edu/drela/Public/web/xfoil/xfoil_doc.txt)
- [MIT OCW 16.100 — panel & BL methods](https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/)

XFOIL coordinate I/O and documentation.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>

<a id="see-it"></a>

## See it in action — pictures, sessions & video

_Screenshots of XFOIL's geometry/Cp/polar plots and worked sessions, online._

XFOIL's own plots are X11 windows — geometry, the Cp distribution (solid = viscous, dashed = inviscid), and the polar (CL–α, the drag polar CL–CD, CM–α). Rather than ship copyrighted screenshots, here are the best picture-rich, openly-readable resources to see exactly what each command draws and what the output means:

**Learn more:**

- [XFoil community docs — Plotting](https://v0xnihili.github.io/xfoil-docs/plotting/) — annotated screenshots of the geometry / Cp / polar plot windows
- [XFoil community docs — Analysis](https://v0xnihili.github.io/xfoil-docs/analysis/) — OPER walkthrough with figures
- [Drela — XFOIL User Primer (MIT)](https://web.mit.edu/aeroutil_v1.0/xfoil_doc.txt) — the canonical manual, every command
- [Drela — example XFOIL sessions](https://web.mit.edu/drela/Public/web/xfoil/sessions.txt) — copy-along transcripts
- [XFOIL Tutorial 5 — Polar plots (YouTube)](https://www.youtube.com/watch?v=NP8ZEcE7TDs) — CL–α, CL–CD, CM–α explained

> [!TIP]
> You don't actually need XFOIL's X11 windows: AeroTUI renders the same Cp / polar / boundary-layer plots in the terminal (kitty/sixel) from real XFOIL runs — press p for a polar, c for Cp, Shift+B for the boundary layer, and g for a fullscreen preview.

External XFOIL galleries and sessions (linked, not redistributed).

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

<a id="professional-habits"></a>

## Professional habits: verify, validate, record

_The loop that separates an engineer from a tool operator — for XFOIL and every other engine here._

A number a tool prints is not a result until you have done three things to it. This section is written under the XFOIL manual because XFOIL is the tool you will use most, but the loop applies verbatim to NeuralFoil, VSPAERO, OpenFOAM and CalculiX — each of the other manuals points back here.

1. VERIFY the setup — show the answer does not depend on your numerical choices. For XFOIL that means panel-count convergence: rerun the same point at :set preset quick, default and high_fidelity and watch c_l/c_d settle; if they are still moving, the paneling — not the physics — is setting your answer. The CFD twin is mesh convergence; the FEA manual teaches the same test for stress peaks.
2. VALIDATE against a second source — another engine (NeuralFoil vs XFOIL, n vs x, should agree to a few counts in the attached regime), a published polar for a well-documented section, or a hand estimate (thin-airfoil slope, Blasius C_f). Where two sources disagree is not an annoyance; it is the interesting physics, usually transition or separation.
3. KNOW the envelope you were in — XFOIL: a single 2-D section, attached-to-mildly-separated flow, low Mach (Karman–Tsien correction only); VSPAERO: 3-D but inviscid; RANS: attached to mildly separated, model-dependent past that. State which regime a number came from when you report it, because outside the envelope the tool still prints numbers — they just stop meaning anything.
4. RECORD the conditions — a polar without its Re, Mach, Ncrit and panel count is unreproducible. AeroTUI's Vault stores exactly these with every saved polar (:vsave); use it, and your results survive their author's memory.
5. Never report a single unchecked number. One analysis is an anecdote; an analysis plus a convergence check plus an independent cross-check is engineering.

> [!IMPORTANT]
> The fastest way to build this habit: every time you compute something you care about, ask 'what would make this number wrong?' — then run the one extra analysis that tests it. Ten extra seconds per result, and it will catch real errors monthly for the rest of your career.

**See also:**

- [Manual: OpenFOAM — the CFD face of the same loop](cfd-manual.md#use)
- [Manual: FEA — mesh convergence for stress peaks](fea-manual.md#how-aerotui-fea)
- [The Boundary Layer — the physics living at the envelope's edge](boundary-layer.md#separation)

Verification & validation practice; solver envelopes.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)
