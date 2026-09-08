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

## Asynchronous loading and cache

`MeshPreviewLoader` now reads and parses in one lazy application worker. It
returns independent typed arrays, copied off the UI thread and transferred to
the caller. The shared parser cache retains at most two meshes / 128 MiB; a
viewer may request a smaller byte budget or disable caching. Input files remain
bounded at 256 MiB, with node/cell budgets and a 30-second default deadline.

Every load hashes the actual file contents. Cache keys include the loader owner,
selected geometry/settings/setup context and mesh digest; equal file names,
sizes or restored mtimes are not trusted. Readers check the open file identity
and current path both during reading and after parsing. Retained artifacts
should supply `expectedDigest` to reject replaced files. Parser options are
snapshotted, and readable failed-quality meshes retain their warning.

A newer request cancels the old one, including a parse already in progress.
Shared atomic flags are checked during reading and mesh traversal; cancellation
settles after the worker acknowledges it. Queued requests can be cancelled
without disturbing another viewer. `invalidate()` cancels work and acknowledges
release of that viewer's cached topology; `dispose()` also prevents future loads.
**The upcoming UI must call these methods when inputs/setup change and on
cleanup. That wiring is still pending.**

Recreating threads on every cancellation was rejected: native Bun 1.3.14 Linux
checks retained three event-loop descriptors per terminated worker, including
with a minimal standalone reproduction. One shared, idle-unreferenced thread
keeps the allocation constant and permits process exit. Twelve load/dispose
cycles hold at 18 descriptors after initial worker startup, with no mesh file
left open. If a worker fails or ignores cancellation for two seconds, it is
terminated and further loads request an application restart rather than repeatedly
creating failed workers.

On the retained 359,493-cell / 623,883-edge native mesh, the final source check
loads in **1.589 s cold / 80 ms cached**. The largest UI-thread heartbeat gap is
16.1 ms. Cancellation requested 250 ms into a cold parse completes around
252 ms; replacement during parsing is rejected and a subsequent load succeeds.
These are local backend measurements, not viewport or startup acceptance.

The [Bun executable build](https://bun.com/docs/bundler/executables#worker)
explicitly includes `preview-worker.ts` and places both JavaScript entrypoints
at the embedded root. A headless compiled acceptance entrypoint exercises the
real loader/parser outside the checkout with no Bun on `PATH`; the full Linux
x64 application build also includes the worker in its build-input inventory.
Native Windows/macOS acceptance remains open.

## Remaining implementation and acceptance

- Connect the asynchronous loader to the viewer's geometry/settings/setup
  invalidation and cleanup. Do not call the synchronous parser in UI handlers.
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
