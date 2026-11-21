# OpenVSP Integration (Python bridge)

> How AeroTUI drives OpenVSP. The integration is a **Python bridge** — AeroTUI spawns
> Python that `import openvsp as vsp` and runs a generated script, returning JSON. There
> is **no native FFI, no `libvsp.so` to build, no `dlopen`**. The OpenVSP Python API
> (with VSPAERO and the viewer) is the supported surface; a subprocess bridge keeps it
> isolated so a crash can't take down the TUI.

## Overview

```
┌───────────────┐   generated .py    ┌─────────────────────────┐
│   AeroTUI     │  spawn(python …)   │   Python + openvsp       │
│   (Bun/TS)    │ ─────────────────► │   import openvsp as vsp   │
│               │ ◄───────────────── │   VSPAERO, mass props,    │
│ runVSPPython- │   JSON on stdout   │   FEA mesh, export        │
│   Script<T>() │                    └─────────────────────────┘
└───────────────┘
```

Every operation is a **stateless** Python subprocess: it reads the current model,
mutates it, writes it back, and prints JSON. AeroTUI parses that into a typed result.

## Requirements

- The **OpenVSP Python package** on a compatible Python (`import openvsp` must work),
  including its bundled **VSPAERO** binary. AeroTUI probes this at startup:

  ```python
  import openvsp, os
  print(openvsp.GetVSPVersion())
  # + checks for the bundled vspaero next to openvsp.__file__
  ```

- Availability is surfaced by `checkVSPAvailability()` / `isAvailable()` /
  `getVersion()`. When OpenVSP is absent, VSP features error clearly instead of
  silently failing. (`aerotui doctor` / `aerotui vsp status` report this.)
  A missing package, failed import, and interrupted inspection are distinct
  Python API outcomes. The VSP setup view and `aerotui vsp status` show the
  outcome separately from desktop GUI availability.

> The **`vsp` GUI binary** is a separate thing and is often not installed (the Python
> wheel ships the API + VSPAERO + viewer, not the GUI). AeroTUI's in-terminal wireframe
> does not need it. See "Known issues" below.

## Desktop launch and display settings

Opening the VSP tab only checks capabilities. It does not inspect the monitor,
resize a desktop window or write OpenVSP's `~/.vsprc` preferences.

`await launchVSPWithFixes(path, args, options)` in `display-fix.ts` launches the
separate GUI on an explicit action. Its optional Linux display check is
asynchronous, cancellable and limited to 1.2 seconds plus process cleanup;
unavailable display tools use environment/default display facts. Missing GUI
executables reject the promise so the caller can show an actionable error.
Delayed resizing, when requested, only addresses a window reporting the newly
launched process's PID. It does not select other OpenVSP windows by title.

`generateLaunchScript()` is pure: it neither runs display probes nor writes
files. Scripts persist display overrides and explicitly supplied environment
entries, quote paths/values as literal shell arguments, and inherit unrelated
environment variables when executed. The display number is inherited at
execution unless explicitly supplied. `await installLaunchScript()` creates
missing parent directories and atomically replaces an owner-only launcher.

The preference helpers `readVSPPrefs()`, `updateVSPPrefs()` and
`applyRecommendedVSPSettings()` are asynchronous. Applying recommended settings
is an explicit operation; normal status checks and GUI launches do not call it.
These guarantees do not replace native GUI acceptance on each advertised OS.

## The bridge mechanism

`runVSPPythonScript<T>(script)` (`integrations/openvsp/service.ts`) is the core:

1. Picks a compatible Python (one where `import openvsp` succeeds).
2. Writes the generated script (prefixed with `import openvsp as vsp`) to a temp file.
3. `spawn(pythonBin, [scriptPath])`, collects stdout, parses the trailing JSON as `T`.
4. On a crash, `interpretVSPCrash` turns the failure into an actionable message.

Strings interpolated into scripts go through `escapePythonString` to stay injection-safe.

## The shared session model (critical)

Because each subprocess is stateless, model state lives in **one file on disk** — the
session model at `VSP_TEMP_MODEL_PATH` (`~/.aerotui/aerotui-vsp-session.vsp3`). This is
THE model the wireframe, VSPAERO, FEA and the CFD bridge all read.

- A mutating op **reads the session, mutates, writes the session back** — it must
  `ReadVSPFile(session)` … `WriteVSPFile(session)`, or the next call sees nothing.
- `publishModelToSession(path)` copies a built/loaded model into the session (Create's
  build path, the CLI `vsp load`/`vsp demo`, etc. all publish so the next command sees it).
- `clearVspSessionModel()` resets it.

## TypeScript API

All in `src/integrations/openvsp/service.ts` (import from source — AeroTUI is not an npm
package). Every function returns a Promise and runs through the Python bridge.

### Availability

| Function | Returns |
|----------|---------|
| `isAvailable()` | boolean — is OpenVSP importable |
| `checkVSPAvailability()` | detailed status (version, vspaero path, python) |
| `getVersion()` | OpenVSP version string |
| `clearStatusCache()` | re-probe on next call |

### Model I/O & session

| Function | Purpose |
|----------|---------|
| `createModel()` | new empty model |
| `loadModel(path)` | read a `.vsp3` |
| `saveModel(model, path)` / `exportModel(...)` | write `.vsp3` / export (STL, etc.) |
| `publishModelToSession(path)` | copy a model into the shared session |
| `clearVspSessionModel()` | reset the session model |

### Geometry

| Function | Purpose |
|----------|---------|
| `addWing(...)` / `buildLoftedWing(...)` | add / build a (multi-section) wing |
| `addFuselage(...)` | add a fuselage |
| `importAirfoilToWing(...)` | set a wing section's airfoil (reads+writes session) |
| `extractAirfoilFromWing(...)` | pull a section's airfoil as coordinates (→ CFD/XFOIL) |

### Analysis

| Function | Purpose |
|----------|---------|
| `runVSPAero(model, conditions)` | VSPAERO (vortex-lattice) run |
| `computeMassProperties(...)` | mass/inertia (`ComputeMassProps`) |

`VSPService` (class) + the `VSP` const wrap the above for the TUI.

### FEA / Structures (`integrations/openvsp/fea.ts`)

| Function | Purpose |
|----------|---------|
| `addStructure(...)` / `listStructures(...)` | FEA structure on the session wing |
| `addPart(...)` / `deletePart(...)` / `setPartLocation(...)` | ribs / spars / skin |
| `computeMesh(...)` | mesh → STL + CalculiX `.inp` |
| `listGeoms(...)` | geoms available to attach structure to |

The solve (CalculiX `ccx`) and stress visualization live alongside in
`integrations/openvsp/fea-solve.ts`. See the FEA section of the top-level `CLAUDE.md`
for the full pipeline.

`solveCalculix(inpPath, options, timeoutMs?, signal?)` reads the mesh
asynchronously, expands relative `*INCLUDE,INPUT=...` references against the
source deck's directory, and runs each calculation in a private directory next
to the mesh. Accepted runs retain `solve.inp`, a bounded `solve.log` and the
validated `result.frd`; the returned `frdPath` identifies that unique result.
Failures remove their private directory and preserve earlier results and the
source mesh. Callers can abort through the fourth `AbortSignal` argument; cleanup
finishes before the failed result returns.

Success requires solver exit zero, a fresh regular FRD within 128 MiB, complete
ASCII mesh/result blocks and finite displacement/stress at the requested final
static step and time. Both fields must cover the result mesh's nodes; unknown,
duplicate, truncated and mismatched data fail. Input/includes are bounded to
64 MiB in total and the captured solver log to 1 MiB. Material, load and constraint
parameters are validated before starting a process. The owned deck adds one
static step, so input must be a mesh deck without existing analysis steps.

The strict reader follows the CalculiX [FRD result format](https://web.mit.edu/calculix_v2.7/CalculiX/cgx_2.7/doc/cgx/node168.html)
and [nodal result records](https://web.mit.edu/calculix_v2.7/CalculiX/cgx_2.7/doc/cgx/node174.html).
The separate `parseFrd()` helper can read partial fields and leaves missing
quantities as `NaN`; solve acceptance uses the strict reader.

These checks establish complete output from the requested run. Structural load
transfer, root selection, mesh convergence and reference accuracy still need
acceptance under [#371](https://github.com/sebishogun/Aerotui/issues/371).

## Agent & CLI surfaces

**MCP tools** (for AI agents) mirror the bridge — geometry:
`vsp_create_model`, `vsp_load_model`, `vsp_save_model`, `vsp_export_model`,
`vsp_add_wing`, `vsp_add_fuselage`, `vsp_build_wing`, `vsp_build_aircraft`,
`vsp_create_demo`, `vsp_set_wing_airfoil`, `vsp_extract_airfoil`,
`vsp_list_components`, `vsp_check_status`, `vsp_run_vspaero`, `vsp_open_gui`; and FEA:
`vsp_fea_add_structure`, `vsp_fea_add_part`, `vsp_fea_delete_part`, `vsp_fea_mesh`,
`vsp_fea_solve`, `vsp_fea_list_structures`, `vsp_fea_list_materials`,
`vsp_fea_aerostructural`.

**CLI** subcommands:

```bash
aerotui vsp demo cessna -o cessna.vsp3            # build a ready-made airframe
aerotui vsp wing wing.json -o wing.vsp3           # build a lofted wing
aerotui vsp aircraft plane.json -o my.vsp3        # assemble wing+fuselage+tails
aerotui vsp extract wing.vsp3 --station 0 -o root.dat   # pull a section → .dat
aerotui vsp extract wing.vsp3 --station 0 --cfd -a 5 -r 1e6   # …or run CFD on it
aerotui vsp load model.vsp3                       # load + publish to the session
aerotui vsp analyze                               # VSPAERO on the session model
aerotui vsp mass                                  # mass properties
aerotui vsp geom list                             # list components
aerotui vsp fea --span 8 --root 1.2 --ribs 3 ...  # one-shot aero-structural sizing
aerotui vsp status                                # OpenVSP availability
```

## Known issues

- **Wayland crash** — the OpenVSP GUI crashes on Wayland (`libdecor-gtk`). Launch with
  `FLTK_BACKEND=x11 XDG_SESSION_TYPE=x11` (the MCP `vsp_open_gui` sets this). See
  `docs/guides/OPENVSP_WAYLAND_BUG.md`.
- **`libcminpack.so.1`** — OpenVSP needs it; install `cminpack` and ensure
  `~/.local/lib` is on `LD_LIBRARY_PATH`.
- **Materials** — OpenVSP's exported material is oddly scaled (~1.4 GPa "aluminium");
  the FEA library overrides it with SI values so the solve is physical.
- **VSPAERO extraction** can return empty; the FEA wizard sizes from integrated lift
  `n·W` rather than a VSPAERO run.

There is no `libvsp.so`/`libvsp_api` to build and no `bun:ffi` binding — if you're
looking for `dlopen`, it isn't here; everything goes through the Python bridge above.

### VSPAERO execution and result integrity

CLI `doctor --feature openvsp --feature vspaero --verify` and MCP `env_doctor` use the
same selected interpreter, OpenVSP import and solver-directory evidence as the
bridge. Routine detection imports version/path metadata without creating
geometry or running a solver. A shared 30-second memory cache checks interpreter,
package/native-module and solver file identities, Python search roots and path
configuration, environment and installation/refresh generation. It does not
cache operational results. Independent reader cancellation preserves other
readers; the last reader awaits owned process cleanup.

Explicit verification creates a private wing, writes it, clears the in-memory
model and verifies its reloaded span. VSPAERO verification additionally performs
a supervised nonzero-alpha solve with complete finite requested output and
positive lift/drag. The student's session model is untouched. Reports distinguish
package absence, failed import/operation and interrupted or changed setups;
they retain no raw probe diagnostics. The reported OpenVSP API version is not
presented as the independently selected solver binary's version. GUI launch and remaining installer/report adoption are separate open gates.

`runVSPAero(config, { signal })` and `VSPService.runVSPAero(config, { signal })`
accept caller cancellation. The TUI awaits `shutdownVSPAero()` on exit; CLI
`vsp analyze` uses terminal cancellation, and MCP passes the request signal.
Cancellation removes queued work, terminates the owned solver process tree and
cleans the invocation's private directory before settling. A direct library
consumer must supply an owned signal or await `shutdownVSPAero()` at shutdown.

Every solve uses a new directory. Required coefficient columns must be finite,
complete and match the requested alpha/Mach/beta values. Polar and history
values must agree when both exist. Missing optional forces and undefined span
efficiency are `null`; undefined lift/drag ratios display as unavailable.
`converged` is `null` until a reviewed numerical criterion exists. Available wake
iteration counts and residuals are retained as **unverified** evidence.

OpenVSP 3.46 [discards nested process exit status](https://github.com/OpenVSP/OpenVSP/blob/OpenVSP_3.46.0/src/util/ProcessUtil.cpp#L379).
On POSIX, private supervisors verify actual VSPAERO and postprocessor exits
before results can be accepted, even if the API produces fresh output files.
Windows currently rejects this analysis path because a native supervisor has
not been implemented ([#388](https://github.com/sebishogun/Aerotui/issues/388)).
This is an open release gate. Successful execution is not numerical qualification.

The config contract ([#387](https://github.com/sebishogun/Aerotui/issues/387))
explicitly applies method, flight conditions, moment reference, wake limit and
CPU count. `vortex_lattice` puts the complete model in the thin geometry set;
`panel` puts it in the thick set. Both geometry preparation and sweep disable
mode selection and symmetry. The executed geometry result must confirm the
selected sets. Steady, free-wake, static-blade, single-Re analysis settings
override conflicting saved model settings, including ground effect and manual
reference velocity. Unsupported or ignored required API inputs fail explicitly.

Defaults are CG `[0, 0, 0]` in model coordinates, 5 wake iterations, 4 CPU
threads, beta 0 and Reynolds number 1e7. `wakeNumIter` remains a library alias
for `numWakeIterations`; conflicting aliases are rejected. Wake iterations must
be integers 3–255 and threads 1–255. Alpha sweeps require 1–100 distinct,
uniformly spaced points. Mach and angle bounds are native input limits, not
scientifically qualified operating ranges.

Unspecified reference area/span/chord come from the first wing's total area,
span and **average chord**, not mean aerodynamic chord. Partial overrides retain
the other wing dimensions. Models without a wing require all three explicit
references. References use the model's length units; no unit conversion occurs.
References and Reynolds number must exceed 0.0000005 so their six-decimal solver
representation remains positive; native upper bounds are enforced too.

Results retain the normalized request as `config` and the verified values as
`effectiveConfig`. The latter includes OpenVSP version, geometry sets, reference
wing ID, overridden reference fields, chord basis and the full generated
`.vspaero` input with its SHA-256 digest. The emitted deck is checked against
the request to its six-decimal precision, and supervised solver arguments must
confirm CPU count. Other inherited numerical settings, control deflections and
actuator disks remain in that retained deck; this contract does not imply an
unpowered or undeflected model. MCP exposes CG/wake/CPU inputs and formats its
summary from verified effective values.

In the VSP tab, enter Main to edit conditions or run an analysis. Free panel
navigation does not edit the next solve. PageUp/PageDown scroll the focused
analysis controls or results. At narrow widths the plot is removed, with a
prompt to widen the terminal; controls and coefficient rows remain accessible.

### Standalone VSPScript verification

`doctor --feature vspscript --verify` and MCP `env_doctor` now use the same
standalone executable selection as `VSPScriptBridge`. Detection only locates an
executable; verification creates a private wing, saves and clears it, then checks
its reloaded type, count, span and root/tip chords. It does not access the student
session or qualify aerodynamic predictions. A Python API check cannot stand in
for this separate executable.

Generated scripts use `int main()` with an explicit return code and one structured
API-error record. The bridge requires both normal zero exit and zero API errors;
success words and exit zero alone are insufficient. This follows OpenVSP's
[script return handling](https://github.com/OpenVSP/OpenVSP/blob/main/src/geom_core/ScriptMgr.cpp).
The interpreter's surrounding whitespace is accepted, while duplicate/malformed
completion or geometry metadata is rejected. Names and export/model paths are
escaped as AngelScript literals, and omitted wing tip chord defaults to root chord.

Construction and `isAvailable()` use no subprocess or synchronous file inspection
of the executable. Each asynchronous refresh/run reselects PATH, including an
installation added to the same directory after a missing result. Concurrent
uncancelled lookups share work; a changed selection/environment or replaced binary
invalidates an in-flight result. `executeScript(script, timeout, { signal, cwd })`
accepts cancellation, retains bounded execution diagnostics and awaits process-group
termination and private script cleanup. The standalone bridge's explicit
`vspscriptPath` constructor option selects that file without fallback. Native
Windows/macOS acceptance and reviewed installation routes remain release gates.
