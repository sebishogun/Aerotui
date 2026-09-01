# Selective 3D Screenshot Refresh Design

**Date:** 2026-08-31

## Goal

Finish the documentation synchronization without replacing screenshots that are
still acceptable. Refresh only the README images that best demonstrate current
3D and solver capabilities:

- `docs/assets/screenshots/vsp-3d-solid.png`
- `docs/assets/screenshots/cfd-field-streamlines-glyphs.png`

Keep every other screenshot byte-for-byte unchanged, including the existing
native XFOIL overlay.

## Capture Flow

Extend `scripts/e2e/readme-shots.sh` with a fixed `--3d` mode. The mode reuses
the existing isolated process, window targeting, cleanup, validation, lock, and
rollback machinery, but drives only these states:

1. Boot AeroTUI with capture-owned `HOME`, XDG, AeroTUI, vault, output, and temp
   paths.
2. Create the default OpenVSP demo inside that isolated state and capture the
   solid-shaded model view.
3. Run the isolated OpenFOAM case, enable its field, streamline, and velocity
   glyph layers, and capture the composed flow view.
4. Validate and publish exactly the two selected PNGs in one transaction.

The normal full-capture mode remains unchanged. The selective run does not
launch or inspect a native XFOIL graphics window and does not stage or publish
the other six README images.

## Failure Handling

Either both selected images pass validation and publish, or neither destination
file changes. Cleanup restores the original workspace, closes only processes
owned by the capture, rolls back interrupted publication, and removes only the
capture root created by that run.

## Documentation And Verification

After inspecting both images for current tab order, framing, readable controls,
and absence of personal paths or desktop chrome:

- finish the existing current-state documentation audit;
- run focused documentation and screenshot-contract tests;
- run the full repository verification and local CI runner;
- push `fix/audit-remediation` and resolve remote CI failures until all required
  checks pass.
