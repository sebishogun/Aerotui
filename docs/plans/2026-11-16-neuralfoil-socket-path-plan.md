# NeuralFoil socket path repair implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Repair SEC-2026-012 and the long-TMPDIR source fixture without weakening socket ownership.
**Architecture:** Keep short defaults, use the approved private POSIX fallback only for long defaults, validate explicit paths before I/O, and derive defaults lazily. Mirror the small path/ownership policy in the existing TypeScript bridge and stdlib Python helpers.
**Tech Stack:** Bun/TypeScript, Python stdlib, existing Bun and Python socket tests.

---

Design approved and committed alone as `26f0d0ba`. Continue in the existing
isolated worktree; preserve unrelated edits and previous failure evidence.
Evidence: `.worktrees/release-evidence/socket-path-20261116-brt_avyf/`.
Owner requests autonomous engineering decisions without routine questions.

## 1. Red path/ownership controls

- Extend `src/__tests__/analysis/neuralfoil-server.test.ts` with short-path
  compatibility, long/Unicode/trailing-separator parity against Python,
  private0700 directory checks, unsafe metadata rejection without chmod/unlink,
  and explicit103/104-byte/NUL cases. Mock filesystem metadata only for unsafe
  fallback objects; actual bind tests use unique private temporary namespaces.
- Extend `scripts/test_neuralfoil_socket_utils.py` with equivalent Python
  assertions and invalid-path-before-unlink controls.
- Add an actual optional-client/pure-stdlib-server request/reply regression,
  with a finite child lifetime/readiness/cleanup, no NeuralFoil import.
- Run `timeout 60s bun test --timeout 10000
  src/__tests__/analysis/neuralfoil-server.test.ts`; retain expected failures.

## 2. Minimal path-policy implementation

- `src/analysis/neuralfoil/python-bridge.ts`: validate UTF-8 byte count≤103
  and no NUL; retain short default. For long defaults, canonicalize original
  TMPDIR, hash SHA-256/first32hex, create/verify
  `/tmp/aerotui-sockets-<uid>` (non-symlink, current UID,0700), return
  `<directory>/<hash>.sock`. No chmod/removal of unsafe existing objects.
  Remove eager module-level default; constructor selects/validates request
  path lazily. Do not change default subprocess factory or analysis protocol.
- `scripts/neuralfoil_socket_utils.py`: mirror byte/hash/canonical/private
  directory policy; validate before exists/probe/stale unlink/bind.
- `scripts/neuralfoil_server.py`: select explicit/default path after parsing
  arguments rather than eagerly at import.
- Python test fixtures choose isolated short socket directories when a long
  TMPDIR cannot accommodate a fixture socket; clean only fixture-owned paths.
- Re-run controls; add import-laziness/explicit-path independence tests.

## 3. Review and source refresh

- Obtain scoped independent review with the working reviewer.
- Bounded affected bridge/analysis/core/MCP checks, typecheck/lint, asset
  regeneration if Python helper hashes change, support and docs controls.
- Run a fresh complete eight-shard source gate, each invocation with explicit
  test/process deadlines and bounded no-swap service. Use fixed executable
  PATH/private homes and retain the prior failed union unchanged. Include
  long TMPDIR in the repaired socket tests; do not count a shorter path as fix.
- Update audit/execution ledgers and goal plan against actual evidence.
  Preserve native cancellation, scientific, other-platform and student gates.
  Hash final evidence/source and verify cleanup. No publication.

## Verified checkpoint

- Design alone committed26f0d0ba; no production commit or publication.
- Task1:10 initial failures; expanded Python controls11 failures. Task2:
  review's3 exact-mode mismatches/default traceback reproduce4 failures,
  then are corrected; true default-client construction covered.
- Task3:40 focused socket/bridge controls,22 owning-file controls with long
  external Unicode TMPDIR, full eight-shard source4,274pass/105skip/0fail,
  exact316-file union/no retries. Earlier failures retained.
- Refreshed Linux binary65e802c8 matches all2,487 build inputs;40 compiled
  controls and unsupported-CFD/Ctrl-C PTY restoration pass. Single chooser
  observation526.58ms does not accept the500-ms performance target.
- Owner direction: make engineering decisions and proceed, without routine
  approval questions. Native/scientific/platform/student/publication contracts
  are not reduced.
