# Nearest-wall diagnostic for Foundation 13

`aerotuiNearestWall` is a **serial diagnostic** `patchDistMethod`. It searches the
actual selected wall faces using OpenFOAM's `indexedOctree<treeDataFace>`, then
stores nearest-surface distances in the normal `wallDist` field used by the
turbulence model. It includes segment/face endpoints and does not propagate a
nearest face through cell neighbours. It rejects a distributed run, an empty
wall selection, a failed search, or a non-positive/non-finite cell distance.

This is investigation code for [#431](https://github.com/sebishogun/Aerotui/issues/431).
It is not activated by production templates or installed by AeroTUI. Native ABI,
platform packaging, parallel search, broader geometry, normals and fresh RANS
qualification still need acceptance before it can become a supported route.
The exported cell distances on the retained 359,493-cell NACA mesh agree with
the independent segment calculation to below 8e-11 relative error; that result
does not qualify an aerodynamic solution.

Build against the **same Foundation 13 headers and libraries** as the native
solver, in a new private build directory. Preserve the user's actual `HOME`.
The build destination is explicit and does not use `FOAM_USER_LIBBIN`:

```sh
source /path/to/OpenFOAM-13/etc/bashrc
mkdir -p /absolute/private-study/source /absolute/private-study/lib
cp -R scripts/cfd/wall-distance/. /absolute/private-study/source/
AEROTUI_CFD_PLUGIN_DIR=/absolute/private-study/lib \
  wmake libso /absolute/private-study/source
```

Use the existing owned-process runner and a fixed deadline when executing this
build or a native study. Record source, executable, activation and library hashes.
The native study in the release evidence uses 120 seconds for build/export and
150 seconds for the independent checker. Keep original cases immutable; modify
new private copies only.

Load the resulting library through the copied case's `system/controlDict`:

```text
libs ("/absolute/private-study/lib/libaerotuiNearestWall.so");
```

Select it in that copy's `system/fvSchemes`:

```text
wallDist { method aerotuiNearestWall; }
```

For an export without advancing RANS, a private `foamPostProcess` dictionary can
explicitly construct and write the demand-driven field:

```text
functions
{
    exportDistance
    {
        type coded;
        libs ("libutilityFunctionObjects.so");
        codeInclude
        #{
            #include "wallDist.H"
        #};
        codeWrite
        #{
            wallDist::New(mesh()).y().write();
        #};
    }
}
```

Run `foamPostProcess -solver incompressibleFluid -case /path/to/private-case
-time 9000` with those output controls. Wait for the exact command and its owned
process group to finish before starting the checker. A zero native exit without
the requested `yWall` file is a failed export. Generate or reuse native `C` cell
centres only with verified mesh identity, then use
[`check-wall-distance.py`](../check-wall-distance.py). Its `1e-4` relative-error
criterion remains fixed for this study; the runtime method never changes any
coefficient/convergence acceptance limit.

The first nearest-face export took 45.429 seconds on the study host, including
dynamic compilation of the export function. Increasing octree maximum duplication
from 3 to 100 preserved the distance field exactly but took 105.782 seconds, so
that candidate was rejected. A separate candidate used a projection onto a real
face to bound the search radius; it also preserved the field exactly but took
47.118 seconds, so it was not adopted. These are individual observed durations,
not a controlled performance benchmark. Startup cost remains an optimization task;
this code does not participate in AeroTUI dependency discovery or its cache.

The initial method also completed a paired 300-step RANS sensitivity run from
the same unconverged snapshot as the meshWave control. CL/CD/CM endpoint changes
were -3.772e-7 / -5.7549e-8 / +1.78511e-7, and both variants still failed the
existing final-100 lift-span check. This is evidence of a small effect in that
bounded comparison, not fresh convergence or a qualification verdict. See the
[surface assessment](../../../docs/architecture/cfd-surface-assessment.md).
