# Dependency Installation Handoff

> Historical handoff from 2026-09-03. The constraints below still apply; its
> findings and resume steps describe that earlier state. For current completed
> work and release blockers, use the [full release roadmap](../roadmap/RELEASE_ROADMAP.md)
> and [execution record](../roadmap/RELEASE_EXECUTION.md).

## Goal

AeroTUI should detect, install, activate, and verify every external program used
by its features. Installation must be available through an explicit setup flow
and on-demand feature prompts; opening a tab must never install software.

## Approved Constraints

- Prefer a native package or official binary when the platform supports it.
- Use Docker as the next fallback and a source build as the final fallback.
- Show the selected route, commands, downloads, privileges, estimated work, and
  destination before asking for consent.
- Manage activation inside AeroTUI configuration and child-process environments.
  Do not edit shell profiles.
- Use pinned compatible versions, immutable URLs where possible, and verified
  hashes for downloaded artifacts.
- Cover every optional integration, not only analysis engines. The inventory
  includes NeuralFoil, XFOIL and fonts, OpenVSP/VSPAERO/vspscript, Gmsh,
  OpenFOAM, SU2, ParaView, CalculiX, Docker/Podman, supported AI backends and
  CLIs, and Git-tab helpers. Install build toolchains only when a selected route
  requires them.
- On Windows, use native packages where available and Docker for Linux-only
  software. Do not provision or manage WSL2.
- Support Linux package-manager families, macOS, and Windows with explicit
  unsupported-route reporting rather than unsafe generic shell commands.

## Current Findings

- `src/integrations/deps/checker.ts` and `src/cli/doctor.ts` omit OpenFOAM, SU2,
  Gmsh, CalculiX, ParaView, and several other feature dependencies.
- `src/integrations/deps/installer.ts` installs only package-mapped dependencies;
  `src/integrations/openfoam/install-guide.ts` is guidance-only.
- OpenFOAM Foundation 13 is installed at
  `/opt/OpenFOAM/OpenFOAM-13/etc/bashrc`. The activation-aware probe detects it,
  `foamRun`, Gmsh, conversion utilities, and ParaView correctly.
- The owned OpenFOAM capability case currently fails before solver launch. Gmsh
  conversion succeeds, but `checkMesh` reports 1,237 severely non-orthogonal
  faces, maximum non-orthogonality 88.65256712, 21 highly skew faces, and maximum
  skewness 17.78925421. Fix the generated probe mesh; do not classify this as a
  missing OpenFOAM installation.
- The current SU2 installation path remains unresolved. Continue discovery in
  configured paths and managed Python/conda environments before declaring it
  absent.
- Solver availability and scientific qualification are separate. Keep support
  fail-closed until reviewed qualification evidence exists.

## Resume Here

1. Continue the brainstorming workflow by comparing a unified declarative
   installer catalog, per-integration installers behind a common orchestrator,
   and an external package-manager abstraction. Recommend one and obtain design
   approval before implementation.
2. Write the approved design and implementation plan before changing behavior.
3. Use TDD to add complete dependency inventory/report tests first. Make CLI,
   MCP doctor, TUI setup, and post-install verification consume one report.
4. Implement route planning separately from execution. Commands must use argv
   boundaries, bounded output, cancellation, process-tree cleanup, and no
   unreviewed network scripts.
5. Add the pinned artifact catalog and native/Docker/source routes incrementally,
   with checksum, archive-path, privilege, rollback, and idempotency tests.
6. Separately repair the owned OpenFOAM probe mesh and rerun the bounded live
   Foundation 13 capability case before starting qualification Task 19 in
   `docs/plans/2026-09-02-hybrid-cfd-native-release-plan.md`.
