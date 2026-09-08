# SU2 8.5.0 mesh-quality correction

Maintainer reproduction for [#340](https://github.com/sebishogun/Aerotui/issues/340).
Candidate identity: **su2-8.5.0-aerotui-mesh-quality-1**. This is a host-native
validation route. Packaging, activation, supported-platform builds and scientific
qualification remain release gates. The solver still reports upstream `8.5.0`;
its actual build must be distinguished before qualification
([#390](https://github.com/sebishogun/Aerotui/issues/390)).

The pinned upstream normalized dot product can exceed one by floating-point
roundoff before `acos`. The patch accepts at most eight double-precision epsilons
of excess, clamps that finite value to the mathematical domain, and rejects
non-finite/materially invalid values. Zero-length/non-finite edges and non-finite
face areas fail. Existing zero-area and cell-volume checks remain in place.
The correction changes only mesh statistics. It does not change solver equations,
mesh coordinates, convergence settings or qualification thresholds.

## Pinned inputs and scope

[sources.json](sources.json) records archive/patch hashes, the SU2 commit,
dependency commits, tested compiler/options and observed binary hashes. The
patches apply to LGPL-2.1-or-later SU2 source; retain SU2's license and source
obligations when packaging a derived artifact. No binary is included here.

The validated build uses Linux x64, GCC 16.2.1, Python 3.11.14, pinned Meson,
Ninja 1.13.2, OpenMP and baseline x86-64 instructions. It disables MPI, CGNS,
TecIO and AD. Its dynamically linked host libraries have not been accepted for
distribution on other Linux systems. AD derivatives and other platforms remain
unverified. Binary hashes below identify these local builds, not reproducibility
across different compilers, paths or systems.

## Reproduce from the AeroTUI checkout

Use a fresh work directory. These commands do not activate or replace a solver.
Python must support the `tarfile` data extraction filter.

```bash
export AEROTUI_SU2_RECIPE="$PWD/scripts/cfd/su2-mesh-quality"
export AEROTUI_SU2_WORK="$(mktemp -d -t aerotui-su2-metric-XXXXXXXX)"
python3 - <<'PY'
import hashlib, json, os, tarfile
from pathlib import Path
from urllib.request import urlopen

recipe = Path(os.environ['AEROTUI_SU2_RECIPE'])
work = Path(os.environ['AEROTUI_SU2_WORK'])
manifest = json.loads((recipe / 'sources.json').read_text())
for name, expected in manifest['patches'].items():
    assert hashlib.sha256((recipe / name).read_bytes()).hexdigest() == expected
for name in ['source', 'meson', 'mel', 'eigen']:
    spec = manifest['sources'][name]
    archive = work / (name + '.tar.gz')
    with urlopen(spec['url'], timeout=60) as response, archive.open('xb') as output:
        while chunk := response.read(1024 * 1024):
            output.write(chunk)
            if output.tell() > 256 * 1024 * 1024:
                raise RuntimeError('archive exceeds the download limit')
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == spec['sha256'], name
    unpack = work / ('unpack-' + name)
    with tarfile.open(archive) as tar:
        tar.extractall(unpack, filter='data')
    entries = list(unpack.iterdir())
    assert len(entries) == 1 and entries[0].is_dir()
    target = work / 'src' if name == 'source' else work / 'src' / 'externals' / name
    if target.exists():
        target.rmdir()  # Dependency placeholders must be empty.
    entries[0].rename(target)
PY
cd "$AEROTUI_SU2_WORK/src"
python3 preconfigure.py --no-codi --no-medi --no-opdi --no-mpp \
  --no-coolprop --no-mel --no-fado --no-mlpcpp --no-eigen
patch --batch --fuzz=0 -p1 < "$AEROTUI_SU2_RECIPE/regression.patch"
python3 externals/meson/meson.py setup build \
  --prefix="$AEROTUI_SU2_WORK/install" \
  -Dwith-mpi=disabled -Dwith-omp=true -Dcpu-arch=x86-64 \
  -Denable-cgns=false -Denable-tecio=false -Denable-tests=true
ninja -C build -j 4 SU2_CFD/src/SU2_CFD UnitTests/test_driver
cp build/SU2_CFD/src/SU2_CFD "$AEROTUI_SU2_WORK/SU2_CFD.baseline"
OMP_NUM_THREADS=1 build/UnitTests/test_driver '[MeshQuality]' \
  > "$AEROTUI_SU2_WORK/baseline-tests.log" 2>&1
```

The last command must fail on the original source: the rotated box has NaN
orthogonality, while its positive volumes and the finite sheared-box control
pass. The observed run failed 236 of 1,128 assertions. A different failure is
not evidence of this defect. Keep the build directory inside `src`: upstream's
relative include paths failed with a sibling build directory on this host.

Apply the correction and check both valid and invalid geometry:

```bash
patch --batch --fuzz=0 -p1 < "$AEROTUI_SU2_RECIPE/mesh-quality.patch"
ninja -C build -j 4 SU2_CFD/src/SU2_CFD UnitTests/test_driver
OMP_NUM_THREADS=1 build/UnitTests/test_driver '[MeshQuality]'
python3 - <<'PY'
import os, subprocess
from pathlib import Path

work = Path(os.environ['AEROTUI_SU2_WORK'])
driver = work / 'src/build/UnitTests/test_driver'
for selector in ['.MeshQualityZeroEdge', '.MeshQualityNaNNormal', '.MeshQualityInfNormal']:
    result = subprocess.run([str(driver), '[' + selector + ']'],
        env={**os.environ, 'OMP_NUM_THREADS': '1'},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=20)
    (work / (selector + '.log')).write_text(result.stdout)
    assert result.returncode != 0
    assert 'Invalid edge length or face area in mesh-quality statistics.' in result.stdout
    assert 'Invalid mesh geometry was accepted' not in result.stdout
PY
```

The two ordinary tests pass 1,128 assertions. Each hidden test runs in its own
process because SU2 terminates on geometry errors. **Exit code 1 alone is
insufficient:** the baseline tests also exit 1 after reaching their explicit
failure assertion. Require the guard diagnostic and absence of that assertion.

Return to the AeroTUI checkout and run its maintained integration tests with the
candidate selected only for that command. Use isolated AeroTUI data/tmp roots:

```bash
mkdir "$AEROTUI_SU2_WORK/aerotui-home" "$AEROTUI_SU2_WORK/tmp"
AEROTUI_HOME="$AEROTUI_SU2_WORK/aerotui-home" \
TMPDIR="$AEROTUI_SU2_WORK/tmp" \
PATH="$AEROTUI_SU2_WORK/src/build/SU2_CFD/src:$PATH" \
OMP_NUM_THREADS=2 AEROTUI_RUN_SU2_INTEGRATION=1 \
bun test src/__tests__/integration/su2-live.integration.test.ts
```

## Retained acceptance

Evidence is in the primary checkout's
`.worktrees/release-evidence/su2-metric-build-20260907/`.

- The same 9,403-cell generated case ran for 200 iterations with baseline and
  corrected source builds using the same compiler, options and two threads.
  History, surface and restart files are byte-identical. The baseline reports
  NaN orthogonality; the correction reports 58.1193–90 degrees.
- A separate one-iteration export using `VOLUME_OUTPUT=(COORDINATES,MESH_QUALITY)`
  and `OUTPUT_FILES=(PARAVIEW_ASCII)` verifies all 12,292 point measurements.
  Orthogonality is 58.11927–90 degrees, face-area ratio 1.085636–464.8869 and
  sub-volume ratio 1–388.3249. This format writes legacy ASCII `flow.vtk`.
- Maintained AeroTUI live integration: two tests, 17 assertions pass in 73.51 s.
  The capability remains diagnostic-only. The coarse-case maximum y-plus is
  about 49.87 against the owned SA limit of 1; scientific acceptance remains
  incomplete despite finite solver output.
- Independent review accepted the scoped numerical correction and independently
  verified all three identical output hashes.

Before release, implement the managed artifact/activation route, bind eligibility
to actual build/runtime identity (#390), and complete wall-resolution,
convergence, reference-accuracy and supported-platform qualification. Keep #340
open until that corrected artifact is available through the release setup path.
