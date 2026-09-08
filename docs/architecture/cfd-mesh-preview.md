# CFD mesh preview (#433)

The requested student workflow is tracked in [#433](https://github.com/sebishogun/Aerotui/issues/433):
generate or reuse the selected model's mesh, inspect its real cell boundaries
before solving, zoom into wall layers and wake regions, and understand available
quality measurements. The existing OpenFOAM field viewer does not provide this.

## Implemented data reader

`src/integrations/cfd/mesh/planar.ts` reads the generated ASCII MSH 2.2 file through
the same parser used by mesh inspection. It supports the current straight,
single-span linear prism/hexahedron meshes and retains their physical x-z
coordinates, polygon cells, unique edges, owner/neighbour indices, wall/farfield
markers, cell centroids/volumes and neighbouring-volume ratios. It does not
introduce display diagonals or simplify the computational mesh. Arrays belong
to the caller; the source bytes and inspection identity remain unchanged.

The reader limits input bytes, nodes and cells. Invalid boundary references,
inconsistent extrusion, non-manifold edges, missing physical boundaries,
non-finite centroids and unsupported cells fail explicitly. A readable mesh with
an attached failed quality metric remains available with `qualityFailure`; normal
solver mesh inspection still enforces its existing limits. Missing skewness or
non-orthogonality measurements remain undefined. A null failure is not a quality
certificate, and no neighbouring-volume threshold establishes qualification.

Three full native meshes (348,075–359,493 cells) reproduce their OpenFOAM maximum
adjacent-volume ratios within **2.6e-11 relative**. Their physical edge counts
match the actual wall/farfield markers. Measured synchronous parsing takes about
1.3–2.4 seconds on this host; this is a backend check, not TUI loading acceptance.

## Remaining implementation and acceptance

- Add cancellable asynchronous loading and caching by actual mesh identity;
  invalidate after remeshing and relevant model/settings/setup changes. Do not
  call this synchronous parser from a TUI event handler.
- Expose mesh generation/retention before solver execution, including readable
  meshes that fail quality checks. Preserve the selected geometry and physical
  scale together with the mesh identity.
- Add the in-terminal view, model overlay, fit/zoom/pan, wall-layer close-ups,
  available measured quality colouring and useful text/braille fallback. Label
  VSP section meshes as sections rather than full-vehicle CFD meshes.
- Verify camera/geometry registration, authentic topology, stale-case prevention,
  caching, cancellation, compact layouts and large-mesh interaction. After UI
  changes, drive the actual TUI in the owned workspace-1 window, inspect relevant
  screenshots, and close the window afterward.

The data reader does not complete the preview feature or CFD qualification. No
UI changed during this implementation; no TUI visual test was run.
