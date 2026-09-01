# AeroTUI Panels — A Student's Guide

This is the tour. Eight tabs, each one a different way to look at or change an
airfoil, each one wired to a real tool that real engineers use. The goal here is
that you understand **what each panel actually does** — not just which key to
press, but what's happening underneath when you press it.

Press `:guide` from anywhere to open the in-app version of this guide for
whatever tab you're on. Plain `i` opens the guide on tabs that do not bind `i`
to their own actions (Design uses `i` for inverse design, VSP Structures uses `i`
for its explainer, and Git uses `i` for repo initialization). Press `?` for the
keybindings. This document is the long form.

If you want the tools themselves explained in depth — who wrote XFOIL, what RANS
means, why OpenFOAM takes minutes when NeuralFoil takes a millisecond — read
[TOOLS.md](TOOLS.md). If you want to know why some of this is C++ and some is
TypeScript and what that costs you, read
[LANGUAGES_AND_PERFORMANCE.md](LANGUAGES_AND_PERFORMANCE.md).

---

## First, the thing all of this is about: the airfoil

An airfoil is the cross-section of a wing. That's it. Slice a wing perpendicular
to its span and the 2D shape you get is the airfoil. It is the single most
important shape in aerodynamics because that 2D shape — chord (length), camber
(curvature of the mean line), thickness, leading-edge radius — determines almost
everything about how the wing makes lift and how much drag it pays for it.

Every panel in this app is either **describing** an airfoil (its geometry),
**predicting** how air behaves around it (analysis), or **changing** it (design).

The numbers you'll see everywhere:

- **Cl** — lift coefficient. Lift, made dimensionless. Higher = more lift.
- **Cd** — drag coefficient. Lower = less drag. This is the one you fight for.
- **Cm** — moment coefficient. The pitching twist about the quarter-chord.
- **L/D** — lift-to-drag ratio. The headline efficiency number. A glider wants
  this high. It is `Cl/Cd`.
- **α (alpha)** — angle of attack. The angle between the airfoil's chord and the
  oncoming air. Crank it up and lift rises… until the flow separates and the wing
  **stalls**.
- **Re** — Reynolds number. The ratio of inertial to viscous forces:
  `Re = ρ·V·c/μ`. It encodes "how big and how fast" in one number. A model plane
  flies at Re ≈ 100k; an airliner wing at Re ≈ 10M. The same airfoil behaves
  differently at different Re, which is why you always analyze at a specific Re.

---

## 1 · Airfoils — browse and describe geometry

**What it is.** The library and the preview. This is where you pick a shape to
work on, either from the built-in database (UIUC-style coordinate sets, classic
sections like the Clark Y or Eppler e423) or by generating one from a formula.

**What's actually happening.** An airfoil here is a list of (x, y) coordinates
tracing the surface from the trailing edge, over the top, around the leading edge,
back along the bottom. When you type `NACA 2412`, the app doesn't look that up in
a table — it **computes** the coordinates from the NACA equations (2% camber at
40% chord, 12% thick). NACA 4-digit airfoils are a closed-form formula from the
1930s; you can generate any of them. More modern shapes use a **Kulfan / CST**
parametrization (a small set of weights on Bernstein polynomials) that can
represent a smooth airfoil with ~8 numbers.

**How to use it.** `/` to search, `j`/`k` to move, `Enter` to select. `g` for a
full-resolution graphics preview if your terminal does kitty/sixel. The selected
airfoil is what every other tab operates on.

**Why it matters.** Garbage geometry in, garbage analysis out. A kink in the
coordinates or a leading edge that's too coarse will wreck a viscous solver. The
preview is your sanity check.

---

## 2 · Analysis — predict the aerodynamics

**What it is.** The core of the app. Given an airfoil, an angle of attack, and a
Reynolds number, predict Cl, Cd, Cm — and sweep α to draw the **polar** (the
curve of Cl vs α, Cd vs Cl, etc. that characterizes the airfoil).

**The two engines** (and this is the important part):

- **NeuralFoil** — a neural network trained on millions of XFOIL runs. It takes
  the geometry + conditions and spits out the coefficients in about a
  **millisecond**. It always returns an answer, it never fails to converge, and
  it's accurate to a few percent in the normal flight regime. The full ML model
  uses the Python bridge (auto-started on first analysis; set up with
  `aerotui neuralfoil install`), falling back to a pure-TS
  analytical estimate if the bridge is unavailable. Use it for interactive design,
  for sweeping a thousand shapes, for anything where you want the answer *now*.
- **XFOIL** — the real thing. Mark Drela's 1980s panel-method + viscous
  boundary-layer code from MIT. It actually solves the flow: a panel method for
  the inviscid part, coupled to an integral boundary-layer model with an
  e^N transition prediction. It takes 50–500 ms per point and it can **fail to
  converge** near stall (because the real flow is doing something violent there).
  When it converges, it's the trusted reference that NeuralFoil was trained on.

**How to use it.** `a` for a quick single-point analysis, `p` for a full polar
sweep. `n`/`x` switch engine, `v` toggles viscous mode. Set Re and the α range in
the settings (`Ctrl+S`) or with `:set re 2e6` and `:set alpha -5 15 1`.

**What's actually happening (XFOIL).** The airfoil surface is chopped into ~160
flat panels. On each panel sits a vortex/source singularity of unknown strength.
Enforcing "the flow can't go through the surface" on every panel gives you a
linear system — a matrix you solve once for the inviscid flow. Then the viscous
part: march a boundary-layer model along the surface, predict where the laminar
flow trips to turbulent, predict where it separates, feed the displacement
thickness back into the inviscid problem, and iterate until it stops changing.
That iteration is why it's slower and why it sometimes doesn't converge. See
[TOOLS.md](TOOLS.md#xfoil) for the full story.

---

## 3 · Design — change the geometry

**What it is.** GDES, XFOIL's geometry-design mode, reimplemented as sliders. Take
the current airfoil and modify it: scale thickness, scale camber, deflect a flap,
set a trailing-edge gap, change the leading-edge radius, rotate it.

**Inverse design (MDES / QDES).** This is the clever part. Normal ("direct")
design is: change the shape → see what pressure distribution you get. **Inverse**
design flips it: draw the **pressure distribution you want** → solve for the shape
that produces it. MDES does the whole airfoil ("full-inverse"); QDES does only the
segments you mark ("mixed-inverse"). This is how you design a section to have, say,
a long run of favorable pressure gradient to keep the flow laminar and the drag low.

**How to use it.** Sliders for the direct mods. Switch modes using direct keys
(`n` NACA, `b` Bezier camber, `c` CST/Kulfan, `i` inverse mode, `o` optimize). In
inverse mode, `m` toggles MDES/QDES, `f` fetches the current pressure distribution
as your starting target, drag it to what you want, `Enter` runs the inverse solve,
and watch the RMS error converge.

**Snapshot notes.** `Shift+V` opens **Design History**; `Enter` into the detail
view, then `n` edits that snapshot's note. `Shift+C` (Compare) edits the note of
whichever state (A/B) the marker controls the same way. Notes are multiline
(`Enter` inserts a newline) and share the app-wide editor — `Ctrl+S`/`:w` save
and stay open, `:q` closes only when clean, `:q!` discards, `:wq` saves then
closes, and an empty save deletes the note. Note edits rewrite only the
snapshot's **metadata** and are git-versioned like every design change.

**What's actually happening.** Inverse design is a root-finding problem in shape
space. You have a target Cp, you have a current shape that produces some Cp, and
you iterate the geometry to drive the difference to zero — using the same panel
method as the analysis, run in reverse. The convergence sparkline is showing you
that error shrinking (or not).

---

## 4 · VSP — 3D aircraft geometry (OpenVSP)

**What it is.** A bridge to **OpenVSP** (Vehicle Sketch Pad), NASA's open-source
parametric aircraft-geometry tool. AeroTUI is 2D-airfoil-centric; OpenVSP is the
3D wing-and-fuselage world the airfoil lives in. You can build a wing from
airfoil sections, run NASA's **VSPAERO** vortex-lattice solver on it, and extract
sections back out.

**The 3D view.** In-terminal, GPU-rendered. `4` to the tab, focus the centre, then
arrows rotate; `s` toggles wireframe ↔ solid-shaded. The solid mode uses the same
WebGPU pipeline as the CFD field viewer.

**What's actually happening.** OpenVSP represents a wing as lofted surfaces driven
by a handful of parameters (span, chord, sweep, dihedral, twist, the airfoil at
each station). VSPAERO then does a **vortex-lattice** analysis — the 3D cousin of
the 2D panel method: cover the wing in a lattice of horseshoe vortices, solve for
their strengths, get the 3D lift distribution and induced drag (the drag you pay
for making lift with a finite wing — it doesn't exist in 2D).

**Heads up.** The OpenVSP *GUI binary* isn't always installed (the Python wheel
ships the API + solvers but not the GUI). That's why the in-app wireframe exists.
See [openvsp-integration-guide.md](openvsp-integration-guide.md).

---

## 5 · CFD — high-fidelity simulation (OpenFOAM)

**What it is.** The heavy artillery. **OpenFOAM** is a full computational-fluid-
dynamics package — it discretizes the actual Navier-Stokes equations over a mesh of
the flow domain and solves them. Where XFOIL models the boundary layer and
NeuralFoil predicts from training data, OpenFOAM **simulates the whole flow field**.
It resolves things the cheaper tools can only approximate: separation bubbles,
stall, the wake.

**The cost.** Minutes per data point, not milliseconds. You are solving for the
velocity and pressure at every one of ~16,000 cells, iterating thousands of times
until it converges. This is the real price of fidelity, and no clever programming
makes it free — it's the physics. (See
[LANGUAGES_AND_PERFORMANCE.md](LANGUAGES_AND_PERFORMANCE.md) for why even C++ can't
rescue you here, and why that's fine.)

**How to use it.** `r` runs one point — the TUI suspends and the solver log streams
live so you watch the residuals fall. `p` runs an α-sweep and overlays the result on
the Analysis-tab polars next to XFOIL/NeuralFoil, so you can see where the cheap
tools agreed with the expensive one and where they didn't. Engage the browser panel
with `Enter` to navigate conditions with `j/k` and adjust them with `h/l`.

**The in-terminal viewer (this is the fun part).** After a solve, you don't need to
leave the terminal to see the field:

- `f` cycles the view: **surface** (the field painted on the airfoil) →
  **volume** (the flow-plane contour *around* the airfoil — the iconic CFD picture)
  → off.
- `Shift+F` cycles which quantity colours it: pressure → velocity → Mach → whatever
  the case has.
- `g` overlays **vector glyphs** (little arrows showing flow direction and speed).
- `s` overlays **streamlines** (the paths fluid particles follow — watch them bunch
  up and speed over the suction side; that bunching *is* the lift).
- `v` opens the case in **ParaView**, OpenFOAM's full desktop viewer, if you want
  the big version.

All of the in-terminal rendering is done on the GPU (WebGPU/Vulkan) and pushed to
the terminal as kitty or sixel graphics. It is the in-terminal equivalent of
ParaView's coloured-field view. See [TOOLS.md](TOOLS.md#openfoam) for what RANS and
kOmegaSST actually mean.

**Load someone else's result.** `:foam <case-dir-or-.foam>` loads an external
OpenFOAM case — any case, not just ones AeroTUI ran. It inspects the case, finds
its fields, and drops you into the viewer. This is how you use AeroTUI as a
lightweight, in-terminal post-processor for CFD you ran elsewhere.

---

## 6 · Vault — store and compare results

**What it is.** A local database (SQLite) of polars you've computed, with notes
and history. Analysis is cheap to redo but tedious to redo *correctly* — same Re,
same α range, same engine. The vault remembers.

**How to use it.** `:vsave [notes]` to save the current polar, browse and `:cmp +`
to add polars to the on-plot comparison, `:vdelete <id>` to remove one.
`aerotui vault list` does the same from the command line.

**Notes.** Select a polar and press `n` (or click `[n] Edit Notes`) — the shared
multiline note editor opens with the current notes. `Ctrl+S`/`:w` save and stay
open, `:q` closes only when clean, `:q!` discards, `:wq` saves then closes; an
empty save clears the note.

**Why it matters.** Engineering is comparison. "Is the new section better than the
old one?" is the only question that matters, and you can't answer it from memory.

---

## 7 · Chat — the AI assistant

**What it is.** An LLM wired to the app's tools via **MCP** (Model Context
Protocol). You can ask it to run analyses, compare airfoils, generate sections —
in natural language — and it calls the same functions the rest of the app uses.

**What's actually happening.** MCP is a protocol that exposes AeroTUI's
capabilities (analyze, generate NACA, get Cp, etc.) as tools an AI model can call.
The model decides which tool to call with which arguments; the app executes it and
returns the result. It's not magic — it's the same `analyze()` you'd call yourself,
with a language model choosing the arguments. See
[AI_AGENT_INTEGRATION.md](AI_AGENT_INTEGRATION.md).

**The conversation is more than text.** Every turn that touches the workspace
attaches **artifacts** to the assistant's message: a `◀ before / after ▶` pair of
VSP-model renders when the 3D model changed, and a bordered `+/-` diff block when
files changed. The right column is a **Workspace** panel (`Context · Workspace ·
History`): the live model, an evolution **filmstrip** of every captured state
(click a thumb to restore it — parametric states reopen the Designer preloaded),
and shortcut buttons for `analyze` · `polar` · `vsp status` · `refresh` · `open in
OpenVSP GUI`.

**Long sessions stay cheap.** Only the last ~100 messages stay decompressed;
older ones are zlib-compressed in memory and inflated on demand as you scroll
(a `…` marker shows the load). `Ctrl+L` clears the chat session. `/` (or
`:chatsearch <q>` from anywhere) searches the *whole* history, including the
compressed tail. `:set timestamps on` adds HH:MM to every message and artifact
label (default off). See [chat-api.md](../api/chat-api.md) for the pipeline.

**One editor everywhere.** The chat composer and every note editor (Learn,
Vault, Design History detail, Compare) are the same editor. The composer is a
**single prompt** — Enter sends and pasted line breaks/tabs fold to spaces —
while note editors are multiline (Enter inserts a newline). `Alt+V` toggles
Vim app-wide and persists across sessions (also `:set vim on|off` and the
Settings overlay); `Ctrl+V` pastes the system clipboard in plain/Vim insert
mode, and bracketed terminal paste works too. `Ctrl+S`/`:w` `:q` `:q!` `:wq`
manage saving and closing wherever notes are edited.

---

## 8 · Git — version your work

**What it is.** lazygit-style git integration. Airfoil designs are files; files
belong in version control. Commit your sections, branch to try a variant, diff to
see what changed. Press `i` to initialize a repository if one is not present.

**Why it's here.** Because "final_v3_REAL_actually_final.dat" is not a versioning
strategy, and an airfoil you can't reproduce is an airfoil you don't have.

---

## The mental model, in one paragraph

You pick a **shape** (Airfoils), you **predict** its behavior fast and approximately
(Analysis/NeuralFoil) or slowly and accurately (Analysis/XFOIL, CFD/OpenFOAM), you
**change** the shape to make it better (Design), you put it in a **3D aircraft**
(VSP), you simulate high-fidelity flow and wake (CFD), you **save and compare**
what you found (Vault), you ask an **assistant** to help (Chat), and you
**version** it (Git). Three fidelity levels — NeuralFoil (ms), XFOIL (sub-second),
OpenFOAM (minutes) — and the whole point of having all three is to use the cheap
one to explore and the expensive one to confirm.
