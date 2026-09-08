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

The reader limits input bytes, nodes and cells. The shared solver/preview parser
also rejects node declarations above two million or impossible for the remaining
input before allocation. Every record is limited to 16,384 characters before
numeric expansion or metadata splitting (LF/CRLF terminators excluded). These
are AeroTUI resource limits, not general limits of the MSH format. Invalid boundary references,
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
The preparation helper disposes its loader after transferring the parsed mesh;
the CFD store retains one preview for the session and owns its private files.
Worker disposal must settle before the helper returns that artifact. Disposal
failure or cancellation during final cleanup removes its unpublished directory
instead of leaving files whose release handle never reached the caller (#435).
Changes to geometry/settings/setup cancel preparation and release that preview.
Rechecking setup, closing setup, remeshing and application disposal also release
it. Late preparation cannot publish under a new selection.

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

## Large-mesh resource checks (#436)

Clearing a loader's cache now requests collection on the worker after a read of
at least 16 MiB, or when releasing at least 16 MiB of cached topology. The small
read and warm-load paths do not force collection. This uses
[Bun.gc](https://bun.com/reference/bun/gc) inside the existing worker, preserving
other loaders' live cache entries and independently transferred caller arrays.
It does not collect on the UI thread or recreate the worker. Collection finishes
before the clear acknowledgement; that acknowledgement does not promise an
immediate drop in process RSS.

The 2026-09-08 checks use Bun 1.3.14 on an AMD Ryzen AI MAX+ 395, with each
isolated loader process under a verified two-CPU / 2 GiB / zero-swap cgroup.
Cold means uncached topology, not an uncached filesystem. The sequence covers
cold/warm loading, three context replacements, invalidation, cancellation,
recovery and disposal. No native mesher, solver or TUI window is launched.

| Input | Cells / edges | Cold | Cached | Peak cgroup memory |
| --- | --- | --- | --- | --- |
| Retained native mesh, 77,490,557 bytes | 359,493 / 623,883 | 1.393 s | 66.5 ms | 809.7 MiB |
| Valid synthetic capacity fixture, 147,346,523 bytes | 1,000,000 / 1,501,500 | 2.931 s | 143.0 ms | 1,747.6 MiB |

Neither run reaches the memory limit or records an OOM event. Maximum UI-thread
heartbeat gaps in these headless checks are 13.5 / 20.9 ms. Cancellation requested
250 ms into a fresh load is acknowledged about 1.0 / 1.4 ms afterward. The
synthetic fixture is a closed extruded triangular grid for parser capacity;
it is not an aerodynamic reference or CFD qualification case.

A separate comparable load/dispose check distinguishes transient allocation
from idle retention. The baseline million-cell process falls from about 1.5 GiB
immediately after disposal to 302 MiB within one second without intervention;
the initial large RSS is not a demonstrated lasting leak. The final worker
change reduces idle RSS to 222 MiB at one and five seconds, with 4.5 ms disposal
time. A diagnostic-only main-thread collection happens after those measurements
and is absent from application code.

The compiled headless check runs outside the checkout with no Bun on PATH and
the actual parser worker embedded. It loads the same million-cell fixture in
2.986 s, disposes in 4.5 ms and reaches 130.5 MiB RSS after five seconds. Its
different startup footprint means it is not used as the source before/after
comparison. None of these values describes full-application or solver memory.

The changed path passes 244 affected checks, TypeScript and focused Biome,
including a large read followed by disposal while another loader retains a
valid warm cache and returned arrays. Exact scripts, fixtures' identities,
limits, results and cleanup receipts are under
`.worktrees/release-evidence/cfd-mesh-memory436-20260908/`. The synthetic file is
reproducible from the retained streaming generator; it is removed after checking.
Native Windows/macOS, adversarial parser bounds, full-TUI presentation and CFD
qualification remain separate incomplete gates.

## Pre-solve preparation and TUI

The CFD tab now exposes **m** to generate/open/close the selected airfoil's mesh
and **Shift+M** to regenerate it. Preparation checks only the selected Gmsh
installation, runs the common mesher into a private temporary directory, and
loads actual topology in the background. It does not start either solver or
require a qualified solver tuple. Readable failed-quality meshes show the
failure; missing measurements say unavailable. The generated artifact carries
the selected geometry, physical chord, preset, Gmsh version and mesh digest.

The view draws actual edges and a white model outline at the same physical
scale. Main is engaged on opening: arrows/hjkl pan, +/- zoom, Home fits the
model, End fits the domain, PgUp/PgDn jump to leading/trailing edges. **c** colours
edges by the dimensionless neighbouring-cell volume ratio on a relative
logarithmic scale. **g** fits and highlights the cell with the largest grading
jump. These colours do not establish a pass/fail threshold. Very short interior
edges can be hidden at subpixel sizes, with a visible notice; wall/farfield and
selected-cell edges remain drawn. Pixel and coloured braille renderers share
the same projection and clipping. Help documents the controls.

Switching views recreates renderables so reopening cannot reuse destroyed
widgets. Selection tracking observes the actual coordinate/Kulfan values,
including edits to the same named profile; Solid's merged object identity alone
does not invalidate a previous mesh.

This first path is a **2D section** for the low-speed fidelity preset. The fixed
tutorial uses its own bundled mesh and explicitly refuses this selected-airfoil
action. Other fidelities have no preview generator yet. Reopening the unchanged
preview reuses its retained topology without launching Gmsh again.

## Using the inspected mesh for a solve

Point, polar and comparison actions now pass the preview's immutable source
identity through the shared orchestrator to both backend preparations. Each
case receives a separate copy of the exact inspected MSH bytes. Geometry
digest, physical chord, mesh preset, generator script, Gmsh selection/version
and file digest must match; mismatch rejects reuse and asks for regeneration.
A comparison with different Gmsh selections rejects before preparing either
backend. An absent preview keeps the existing generation path, while the fixed
tutorial explicitly rejects a selected-airfoil preview. Qualification gates
still apply before owned solver execution.

The copy reads a bounded regular file in chunks, checks its open-file and path
identity before/after reading, hashes actual contents, and creates only a new
case-local file. Existing destination files are never overwritten. Cancellation
closes handles and removes the partial destination. Reused files go through the
same structural, physical-span and quality inspection as freshly generated
meshes, then the backend's normal format conversion/checks. A readable failed
quality preview cannot become an accepted solver mesh by taking this route.
The converted mesh metadata preserves the inspected source digest.

The store keeps the preview files alive while a point/sweep/comparison consumes
them. Input changes hide the preview immediately and cancel the consumer, then
release the files after consumer cleanup settles. Application disposal also
awaits deferred file deletion. Repeated runs with unchanged input keep the
preview for reuse. Direct internal callers supplying `retainedMesh` must keep
their source file available until their call settles.

A native NACA 0012 / 2.5 m check generates one 26,894-cell mesh, copies identical
bytes into separate SU2 and OpenFOAM cases, and completes both conversions.
OpenFOAM's `checkMesh` passes (maximum skewness 0.5260, non-orthogonality 41.624°).
Copying plus inspection takes 51 ms for the first case and 34 ms for the second.
All seven meshing/conversion command processes exit successfully; no solver is
launched, and the preview/case directories are removed afterward.

Native preparation of a NACA 0012 medium mesh at 2.5 m chord produced 26,894
cells in 543 ms. Its 283 wall vertices match the selected physical model within
8.1e-17 m. A separate 359,493-cell drawing check takes 23–27 ms for leading-edge
close-ups and about 70–75 ms for warmed whole-model frames at 580×580 pixels;
the initial model frame takes 115 ms. These timings exclude terminal encoding
and presentation. They do not replace desktop interaction acceptance.

The initial backend/rendering/TUI checks passed (86 tests), including 80×24 and
120×40 navigation, reopen, remesh, selection/setup invalidation and field-view
remounting. The subsequent reuse checkpoint passes 253 affected checks, including
adapter/orchestrator forwarding, source mutation, strict quality, cancellation,
deferred cleanup and security inventory parity. Full TypeScript, focused Biome,
Linux x64 executable build and source/binary/native inventory verification pass.

## Remaining acceptance

- Complete the focused workspace-1 screenshot check: actual model overlay,
  zoomed wall layers, grading, help-overlay clearance and compact fallback.
  The first attempt stopped when the active workspace changed, before captures.
  Its owned window/processes closed and temporary preview directory was removed.
- Check terminal presentation/interaction on large meshes and native Windows /
  macOS, including their graphics/fallback behaviour.
- Add viewing of retained result meshes after reopening a saved case, using its
  saved geometry and provenance rather than the current airfoil selection.
- Add full-vehicle/VSP-section and other-fidelity routes only when their actual
  mesh generators and geometry registration are defined and tested.

#433 remains open. This implementation does not complete CFD qualification.
