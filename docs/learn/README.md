# AeroTUI — Theory & Tools

The AeroTUI in-app curriculum + tool manuals, written out as docs.

Read it interactively in the app (`bun run dev` → **Shift+L**), where the diagrams and photos render as kitty/sixel graphics, code blocks are copy-to-clipboard, problems reveal on `a`, and you can pin notes with `n`. These pages are generated from the same structured content.

| Module | About | Length |
|--------|-------|--------|
| [Getting Set Up](setup.md) | Install AeroTUI and the tools — Windows-first, macOS/Linux noted | intro · 8 min |
| [Mathematical Foundations](math-foundations.md) | Trig, vectors, calculus, complex numbers & the tools the rest of the course uses | intro · 27 min |
| [Steady Flight & the Force Balance](steady-flight.md) | The four forces, the lift & drag equations, and the glide — derived from scratch | intro · 19 min |
| [Stability & Control](stability-control.md) | Trim, the neutral point, static margin & tail sizing — why airplanes fly straight | core · 10 min |
| [The Governing Equations](governing-equations.md) | Why flight is hard — and why every tool in this app exists | core · 38 min |
| [How a Wing Makes Lift](how-wings-lift.md) | Three correct stories, one myth, and why they all agree | intro · 40 min |
| [Circulation & Vorticity](circulation.md) | What Γ really is, Kutta–Joukowski, the starting vortex & Kelvin's theorem | core · 9 min |
| [The Boundary Layer](boundary-layer.md) | Prandtl's thin skin — where drag and stall are born | core · 22 min |
| [Numerical Methods](numerical-methods.md) | How a computer actually solves the equations — with the code | core · 15 min |
| [Compressibility & Critical Mach](compressibility.md) | When air stops behaving like an incompressible fluid | advanced · 23 min |
| [CFD & Turbulence](cfd-theory.md) | What turbulence is, how we discretise & model it — and how a solver runs it | advanced · 18 min |
| [Worked Problems](problems.md) | A graded set across the whole theory track — try, then press a | core · 26 min |
| [Wind-Turbine Aerodynamics](wind-turbine.md) | Rotors are rotating wings — momentum, Betz, blade-element & BEM | advanced · 23 min |
| [Genetic Optimization](genetic-optimization.md) | Evolve better airfoils — the GA behind AeroTUI's optimizer | advanced · 11 min |
| [CAD & Manufacturing](cad.md) | From an optimized section to a real part — FreeCAD on any OS | intro · 10 min |
| [Manual — XFOIL](xfoil-manual.md) | The workhorse: panel method + viscous boundary layer, in milliseconds | intro · 9 min |
| [Manual — NeuralFoil](neuralfoil-manual.md) | Airfoil aerodynamics by trained neural net — ~1 ms per point | intro · 6 min |
| [Manual — OpenVSP & VSPAERO](openvsp-manual.md) | Whole-aircraft geometry + a vortex-lattice aero solver | intro · 5 min |
| [Manual — OpenFOAM (CFD)](cfd-manual.md) | High-fidelity RANS in the terminal — minutes per point, resolves separation | advanced · 5 min |
| [Manual — FEA / Structures (CalculiX)](fea-manual.md) | Will the wing survive the lift? Mesh it, solve it, read the safety factor | advanced · 10 min |
| [Manual — Git](git-manual.md) | Version control from zero: a safety net and a time machine for your work | intro · 8 min |

See [bibliography.md](bibliography.md) for the cited sources.

## Notes while you read

Press `n` anywhere in a lesson to open the shared note editor, anchored to the
**current section** — and inside a section, to the block or figure under the
cursor. It is the same editor the Chat composer and the Vault/Design note
editors use:

- **Multiline** — `Enter` inserts a newline; `Esc` returns to reading
- `Ctrl+S` or `:w` saves and stays open · `:q` closes only when clean ·
  `:q!` discards · `:wq` saves then closes (a failed save stays open)
- `Alt+V` toggles Vim editing **app-wide** — one persisted preference for
  Chat and every note editor (`:set vim on|off` and the Settings overlay use
  the same state): motions, counts, text objects, `u`/`Ctrl+R`/`.`
- `Ctrl+V` pastes the system clipboard in insert mode; bracketed terminal
  paste works too

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._
