# Select an existing SU2 installation

AeroTUI can check an existing SU2/Gmsh pair and remember it for subsequent
processes. This route has native acceptance evidence on Linux x64 with SU2
8.5.0 and Gmsh 4.15.2. Downloaded installers and other native targets remain
release work.

## Set up from the TUI

Open `:setup su2` from any tab. `u` opens the two executable paths; paste absolute
paths without shell quotes, and use `Tab` to switch fields. `Enter` shows a
read-only preview. Review its paths and operation, then press `a` to verify and
save that selection. `e` returns to path editing. The previous selection remains
if the check fails, and the form returns to editing for a fresh review.

`Esc` or `Ctrl+c` during a check cancels its owned processes and waits for cleanup.
When idle, `Esc` returns to the summary or closes setup. `PgUp/PgDn` scroll full
plan details and long errors. Opening setup temporarily hides an active tutorial;
closing setup restores its progress.

From the summary, `r` refreshes presence checks, `v` explicitly checks operation,
and `f` chooses another feature from the shared doctor inventory. Installation
choices for other features remain in their existing tabs or guides. The CFD tab
currently runs OpenFOAM; selecting SU2 here does not switch that tab's solver.

## Review and apply

Use absolute paths. Quote paths containing spaces:

```bash
aerotui setup su2 --executable "/path/to/SU2_CFD" --gmsh "/path/to/gmsh"
```

The preview reads the executables and shows their resolved paths, SHA-256
hashes, activation destination and proposed check. It does not run them or
create installation state. Gmsh defaults to runtime PATH if `--gmsh` is omitted.

After reviewing the preview, repeat the same command with the digest it prints:

```bash
aerotui setup su2 --executable "/path/to/SU2_CFD" --gmsh "/path/to/gmsh" --apply REVIEWED_DIGEST
```

The operation generates a private NACA 0012 mesh and runs one solver iteration
with two threads. It checks version compatibility, mesh diagnostics, finite
coefficients and residuals, and surface measurements. The complete activation
has a two-minute deadline. This proves basic operation; convergence, wall
resolution and CFD accuracy require separate qualification. There are currently
no scientifically qualified CFD configurations in the bundled support manifest.

The accepted pair is recorded at `setups/su2/active.json` under the AeroTUI data
directory (`AEROTUI_HOME` when set). AeroTUI's SU2 backend and doctor use this pair
ahead of PATH. It leaves shell profiles and installed executables unchanged.
OpenFOAM keeps its own setup.

## Recheck, change or repair

```bash
aerotui doctor --feature su2 --json
aerotui doctor --feature su2 --verify --json
```

The first command inspects presence and selection without running a CFD case.
It reports `detected`, which is insufficient for verified feature readiness.
The second explicitly repeats the owned solver check; a passing report can be
`operational` while scientific support remains `diagnostic-only`. SU2 and Gmsh
share one case per report. Verify OpenFOAM separately because it may use a
different Gmsh environment.

To select another pair or repair an updated executable, preview and apply its
new plan. Changes to executable files, environment or previous selection make
an old plan stale. Successful activation changes the selection revision, so
cached capability reports cannot continue using the previous pair. Routine
detection uses file metadata; it does not repeat the solver check or hash both
executables.

If verification fails or is cancelled before activation, the previous selection
remains. A missing or changed selected executable is reported explicitly; AeroTUI
does not silently substitute a PATH installation. Retry with a fresh preview
after fixing the reported problem. Activation diagnostics are retained in private
`setups/su2/check-*` directories. A concurrent activation holds a bounded lock;
retry after the other process finishes.

An uncorrected SU2 8.5.0 build can report non-finite mesh orthogonality on the
owned case. AeroTUI rejects that output. The source correction and its current
distribution limitations are documented in the
[SU2 mesh-quality build recipe](../../scripts/cfd/su2-mesh-quality/README.md).
Version text alone does not establish a working or qualified installation.
