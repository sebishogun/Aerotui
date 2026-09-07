# Select an existing SU2 installation

AeroTUI can check an existing SU2/Gmsh pair and remember it for subsequent
processes. This route has native acceptance evidence on Linux x64 with SU2
8.5.0 and Gmsh 4.15.2. Downloaded installers, other native targets and the TUI
setup screen remain release work.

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
