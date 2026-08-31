# CI Container Isolation Design

**Date:** 2026-08-31

## Goal

Make the self-hosted pull-request gate reproducible in its slim Bun container
without depending on test-file order, host executables, or unreaped child
processes. Keep native XFOIL and OpenVSP installations out of the normal CI
image; unit fixtures must remain self-contained and the live XFOIL suite must
continue to skip when the real binary is absent.

## Failure Model

Run `33390941138` exposed four independent environment and isolation failures:

1. `oven/bun:1.3.5` has no Python interpreter, so NeuralFoil protocol fixtures
   cannot start their fake Python server.
2. The container has no init process. Killed grandchildren remain as zombies,
   so process-tree tests observe their PIDs as alive. Running the same focused
   suite with Docker `--init` changes it to 10 passes.
3. The OpenVSP installer fixture narrows `PATH` to its fake tools but omits
   `swig`, one of the installer's declared prerequisites. A developer machine
   can accidentally satisfy the test from `/usr/bin`; the slim image cannot.
4. Three tests use Bun's process-global `mock.module`. Two replace
   `XfoilWrapper`, which can leak into the real-binary integration suite, and
   one replaces `listSnapshots`, which can alter unrelated DesignCompare
   tests while files are loaded into isolated globals.

A bounded Bun 1.3.14 run with `--isolate` currently reports 2653 passes, one
skip, and 11 failures. Two failures are CommonJS `require()` calls against an
async ESM module. The other nine are DesignCompare failures caused by the
global snapshot module mock. These are test seams, not product failures.

## Container Contract

The pull-request workflow will:

- pin `oven/bun:1.3.14`;
- pass `--init` through the job container options so PID 1 reaps killed
  descendants;
- install `python3` alongside the existing checkout dependencies;
- execute `bun test --isolate` so every test file receives a fresh global
  object;
- leave XFOIL, OpenVSP, CMake, SWIG, and other analysis tools out of the image.

The existing sequential job remains intact: one dependency install feeds
typecheck, Biome, tests, the compiled CLI build, and binary verification.

## Isolation Repairs

Persistent module replacement will be removed rather than hidden behind test
ordering:

- `DesignCompare` receives an optional snapshot loader prop. Production uses
  the real `listSnapshots`; the stale-completion test passes its controlled
  loader directly.
- `AirfoilBrowser` receives an optional batch runner prop. Production uses the
  real store action; the key-ownership test counts dispatches without replacing
  the solver module.
- The graphics-key interaction test already owns an `AnalysisGraphicsDeps`
  boundary. It will use that boundary to count BL fetches instead of replacing
  `XfoilWrapper` for the whole process.
- The ANSI tests will statically import `stripAnsi`, which is valid for the
  async ESM dependency graph under Bun isolation.
- Every fake OpenVSP install pipeline will provide a fake `swig` executable so
  its result cannot depend on the host `PATH`.

All optional dependencies are captured once per component instance. Default
production behavior and solver construction remain unchanged.

## Verification

The change is accepted only when:

- a source-level workflow contract pins the image, init option, Python, and
  isolated test command;
- no test under `src/__tests__` contains `mock.module`;
- focused isolation tests pass locally;
- the full Bun 1.3.14 suite passes with `--isolate`;
- the same suite passes in `oven/bun:1.3.14` with `--init`, Python installed,
  and no XFOIL or host SWIG available;
- typecheck, Biome, compiled CLI build, binary version, and `git diff --check`
  pass before a new self-hosted workflow run is dispatched.
