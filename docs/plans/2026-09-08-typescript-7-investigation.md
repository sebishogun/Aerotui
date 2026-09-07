# TypeScript 7 migration investigation (#427)

Issue: <https://github.com/sebishogun/Aerotui/issues/427>

## Decision and scope

Proceed with a tracked migration to stable **TypeScript 7.0.2**. The isolated
experiment passes the complete current TypeScript project after a small config
change and measures about **6.1× faster type checking**. The release worktree
still uses **5.9.3**; this investigation has not changed its compiler, lockfile,
editor or application configuration.

The npm registry checked on 2026-09-08 reports `latest: 7.0.2` and a 7.1
development build under `next`. The old native-preview package is unnecessary
for a stable migration. Microsoft documents the native release and its
[migration/API differences](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/).

TypeScript is currently used by `bunx tsc --noEmit`. `scripts/build.ts` uses
**Bun.build** with the OpenTUI/Solid Babel transform to emit the executable.
Changing TypeScript should accelerate developer/CI checking and may improve
editor responsiveness with the appropriate language server. It does not replace
Bun's compiler, accelerate a solver, or establish faster TUI startup.

## Measured checks

Snapshot: `661d5c400b6e568295425c385e7e43f402a05a3a`, exported with `git archive`.
Linux x64, 32 logical CPUs, Bun 1.3.14. Both compilers checked the same snapshot
with `--noEmit --pretty false --extendedDiagnostics`. The initial timing harness
found `/usr/bin/time` absent before launching a compiler. It was replaced by a
fresh Python timing wrapper per check; the already-created snapshot was reused.
The failed setup receipt is retained.

| Check | Exit | Diagnostics | Wall time |
| --- | --- | --- | --- |
| TS 5.9.3, current config | 0 | 0 | 7.322 s |
| TS 7.0.2, current config | 1 | 7 config errors | 0.514 s; not a completed check |
| TS 5.9.3, migrated config, three runs | 0 each | 0 each | 7.249 / 7.285 / 7.305 s |
| TS 7.0.2, migrated config, three runs | 0 each | 0 each | 1.185 / 1.218 / 1.198 s |

Median elapsed time: **7.285 s → 1.198 s**, a **6.083×** improvement. Median
maximum child-process RSS was **929,892 → 862,872 KiB**. That is a per-process
resource measurement, not aggregate memory across a whole process tree. Compiler
runs were sequential, alternating after the first sample; no filesystem cache
flush or dedicated CI hardware isolation was performed. These are local results,
not a promised speedup on every student's machine. The native compiler reported
1,461 files and completed semantic checking; the early config failure is excluded
from performance comparisons.

The required config changes are:

1. Remove `compilerOptions.baseUrl` (TS5102: removed).
2. Prefix all six `paths` substitutions with `./` (TS5090 otherwise).

For example, `"@/*": ["src/*"]` becomes `"@/*": ["./src/*"]`. No application
source edit was needed. `strict`, `moduleResolution: bundler`, ESNext target/module,
explicit Bun types, `jsx: preserve`, `jsxImportSource: @opentui/solid`, path aliases,
JSON modules and the existing tests' types all passed the migrated check. The
same configuration also passes 5.9.3, providing a simple config rollback path.

## Dependency and API findings

A second, separate source export replaced the dev dependency with exactly
7.0.2 and used the migrated config. It had its own `node_modules`; it did not
install through the benchmark snapshot's read-only dependency symlink.

- Frozen install with the old lockfile failed as expected.
- `bun install --ignore-scripts` installed 7.0.2 and updated the private lockfile.
- Repeating `bun install --frozen-lockfile --ignore-scripts` passed.
- The normal `bun run typecheck` command then passed, using installed 7.0.2.

Lifecycle scripts were deliberately disabled in this resolution experiment.
This does not qualify native OpenTUI preparation, a full dependency installation,
the compiled application, or a clean CI container with the new dependency.

AeroTUI's root peer range is currently `^5.0.0` and the installed/latest
`bun-ffi-structs@0.3.1` peer range is `^5`. Bun installed 7.0.2 despite these
declarations; that is not proof that the published compatibility contract is
correct. Resolve this explicitly in the migration and exercise the actual FFI
consumer. Dependency **devDependencies** are not treated as runtime blockers.

An import scan with ignore rules disabled found no TypeScript compiler API
imports in project source/scripts or installed dependency JS/TS outside the
TypeScript package itself. Direct probes confirmed `createProgram` and
`transpileModule` are functions in 5.9.3 and absent in 7.0.2. Thus a future tool
that imports the legacy API would break under direct replacement; current
repository evidence does not establish a need for a second legacy compiler.
TypeScript 7's unstable API exports do not preserve the old API contract.

## Migration work and possible breakage

- [ ] Resolve the root and `bun-ffi-structs` peer contracts without disguising an
  incompatible dependency; choose direct replacement or an explicit compatibility
  arrangement based on the actual FFI/tooling checks.
- [ ] Commit the minimal config migration, exact compiler pin and updated lockfile.
- [ ] Exercise normal lifecycle scripts, corrected native OpenTUI preparation,
  frozen installation and `bun run typecheck` in the project's clean Linux CI
  environment. The compiler now requires a matching native platform package.
- [ ] Check Windows/macOS developer and CI installation on matching hosts; local
  Linux execution does not prove other host support.
- [ ] Run the relevant Bun build/JSX/FFI acceptance. Verify artifact behavior if
  config or dependency resolution affects Bun's build. No desktop visual test is
  needed unless UI behavior or rendering code changes.
- [ ] Document editor migration to the native LSP and check any locally used
  legacy `tsserver` plugin. A faster CLI check alone does not update an editor.
- [ ] Compare CI memory/time, including constrained CPU/memory environments and
  default parallel checking. Keep strictness and project coverage unchanged.

Rollback: restore the prior compiler and lockfile together. The migrated config
already passes 5.9.3; do not retain a stale native compiler shim in `.bin` after
rollback. Do not introduce nightly releases or suppress diagnostics to obtain
a faster green check.

Evidence is retained under `.worktrees/release-evidence/typescript-427-20260908/`:
compiler metadata/pins, configs, source identity, diagnostics, timings, private
lockfile and dependency-resolution results. No compiler migration has been
promoted into the release worktree, and the issue stays open for implementation.
