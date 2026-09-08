# Select an existing OpenFOAM installation

AeroTUI can verify an existing Foundation 13 installation and remember its
activation script, solver, mesh tools and Gmsh for subsequent processes. This
route has native acceptance on Linux x64 with Foundation 13 and Gmsh 4.15.2.
Other families, platforms and downloaded installers remain release work.

Use the TUI or CLI to select an installation. Both use the same preview,
verification, saved selection and cache invalidation service (#410).

## Select in the TUI

Open `:setup openfoam` or `:setup openfoam-fields`, then press `u`. Detected or
previously selected paths are filled in for editing. Enter the installation's
`etc/bashrc`, optionally choose a `foamRun` build, and choose Gmsh. Leaving the
solver blank finds the installation's single build; leaving Gmsh blank searches
PATH. Editing the activation script clears the previous installation's solver
override. Paste paths as text, including spaces, without shell quotes.

Use `Tab` or `Shift+Tab` to move between the three fields, then `Enter` to review.
The review shows the activation script, every selected tool and its hash, the
model/field check and the selection destination. Use `PgUp/PgDn` to read the full
review. Press `a` to verify and save, or `e` to edit and create a new review.

`Esc` or `Ctrl+c` cancels active work and waits for its cleanup. A failed or
cancelled check returns to editable paths and preserves the previous selection.
When idle, `Esc` returns to the summary or closes setup. `r` refreshes detection;
`v` explicitly verifies the selected feature. Routine refresh reports detection
separately from the completed setup check and scientific qualification.

## Review and apply

Use absolute paths, quoting paths that contain spaces:

```bash
aerotui setup openfoam --bashrc "/path/to/OpenFOAM-13/etc/bashrc" --gmsh "/path/to/gmsh"
```

The preview reads file identities and configuration metadata without sourcing
the activation script, executing tools or creating installation state. It shows
the selected paths, hashes, verification operation and destination. When the
installation contains multiple build variants, add
`--executable "/path/to/foamRun"` to select one. Gmsh defaults to PATH if omitted.

After reviewing the preview, repeat the same command with its printed digest:

```bash
aerotui setup openfoam --bashrc "/path/to/OpenFOAM-13/etc/bashrc" --gmsh "/path/to/gmsh" --apply REVIEWED_DIGEST
```

The check sources that activation script in owned child processes, verifies the
selected tools, generates a private airfoil mesh, solves one step and validates
final surface and volume pressure/velocity files. It has a two-minute deadline.
The private case is removed afterward. Commands, output and any failure details
remain in private `setups/openfoam/check-*` directories under the AeroTUI data
directory (`AEROTUI_HOME` when set).

A successful check atomically records the selection in
`setups/openfoam/active.json`. Doctor, the OpenFOAM backend and the legacy async
OpenFOAM service use this selection ahead of `OPENFOAM_BASHRC` and automatic
search. The OpenFOAM Gmsh check uses the same selected Gmsh. Shell profiles and
installed programs are preserved. SU2 keeps its separate selection.

On the accepted Foundation 13 route, case and temporary directories may contain
spaces, apostrophes and Unicode characters. The owned backend, tutorial capability
check, tutorial solver and `foam` field export use temporary compatible paths for
native OpenFOAM commands and remove those aliases when the command finishes or is
cancelled. Retained results stay in the original case directory.

## Recheck, change or repair

```bash
aerotui doctor --feature openfoam-fields --json
aerotui doctor --feature openfoam-fields --verify --json
```

The first command reports presence; `detected` does not mean operational readiness.
Routine detection caches installation facts and checks file and selection identity
before reuse. The second explicitly repeats the owned model and field check.
Neither the cache nor a successful setup check establishes scientific accuracy.
There are currently no qualified CFD configurations in the bundled manifest.

To change or repair a setup, preview and apply its current paths again. Changed
files, configuration, environment or competing selection make a plan stale.
A failed or cancelled check preserves the previous selection. Missing or changed
selected files produce a repair condition; AeroTUI does not substitute another
installation silently. Successful activation invalidates cached facts and
capabilities across processes. No shell restart is required.
