# TypeScript 7 migration investigation (#427)

Issue: <https://github.com/sebishogun/Aerotui/issues/427>

## Decision and scope

The release worktree now pins stable **TypeScript 7.0.2**, removes `baseUrl`
and uses explicit relative path substitutions. Strictness and project coverage
are unchanged. The original isolated experiment measured about **6.1× faster
type checking**; migration acceptance is recorded below separately from that
historical benchmark. Native Windows/macOS and actual editor acceptance remain
open under #427.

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

At the investigation snapshot, AeroTUI's root peer range was `^5.0.0` and the installed/latest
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

- [x] Resolve the root and `bun-ffi-structs` peer contracts without disguising an
  incompatible dependency; choose direct replacement or an explicit compatibility
  arrangement based on the actual FFI/tooling checks.
- [x] Apply the minimal config migration, exact compiler pin and updated lockfile.
- [x] Exercise normal lifecycle scripts, corrected native OpenTUI preparation,
  frozen installation and `bun run typecheck` in the project's clean Linux CI
  environment. The compiler now requires a matching native platform package.
- [ ] Check Windows/macOS developer and CI installation on matching hosts; local
  Linux execution does not prove other host support.
- [x] Run the relevant Bun build/JSX/FFI acceptance. Verify artifact behavior if
  config or dependency resolution affects Bun's build. No desktop visual test is
  needed unless UI behavior or rendering code changes.
- [ ] Document editor migration to the native LSP and check any locally used
  legacy `tsserver` plugin. A faster CLI check alone does not update an editor.
- [x] Measure constrained CI memory/time with default and reduced parallel
  checking. Keep strictness and project coverage unchanged. The attempted legacy
  comparison timed out and supplies no completed performance baseline.

Rollback: restore the prior compiler and lockfile together. The migrated config
already passes 5.9.3; do not retain a stale native compiler shim in `.bin` after
rollback. Do not introduce nightly releases or suppress diagnostics to obtain
a faster green check.

Investigation evidence is retained under `.worktrees/release-evidence/typescript-427-20260908/`:
compiler metadata/pins, configs, source identity, diagnostics, timings, private
lockfile and dependency-resolution results. The issue stays open for integration
and the remaining platform/editor checks.

## Migration implementation

TypeScript is an exact development dependency. AeroTUI's obsolete root TypeScript
5 peer was removed: the executable and MCP service do not import a compiler API
or require a consumer-provided compiler. No legacy compiler is shipped alongside
7.0.2. The Bun lockfile changes only the compiler/platform packages, root peer
declaration and the following patch registration; unrelated versions are unchanged.

`patches/bun-ffi-structs@0.3.1.patch` extends its TypeScript peer to
`^5 || ^7.0.2`. It changes package metadata only. A private Bun 1.3.14 probe used
`bun patch` before modifying the package, then verified a fresh frozen install
reapplies the patch. This avoids editing Bun cache hardlinks in place, following
the [Bun patch workflow](https://bun.com/docs/pm/cli/patch).
Bun retains the registry's original peer metadata in its lockfile package entry;
`patchedDependencies` records the applied patch. The installed manifest, exact
compiler version and frozen lockfile are checked separately.

The dependency's declarations pass a strict TypeScript 7 check with
`skipLibCheck: false`. Positive and deliberately invalid enum/numeric/required
field inputs verify that inference and rejection still work. Runtime checks
compare its packed bytes against an independent C layout. The maintained
`ffi-compatibility.test.ts` also exercises OpenTUI's actual native text buffer:
styled Unicode text, color/link pointers, highlight struct insertion/readback,
removal and text append, with destruction in `finally`. It creates no renderer.

Local normal installation and repeated frozen installation pass, including
checksum-verified reuse and installation of both Linux x64 native library variants.
The complete project typecheck, lint, two FFI tests, security inventory checks,
and release build-input/SBOM tests pass. The security ledger gains the patch and
compatibility test as pending entries: **857 paths, 833 pending, 18 fixed,
6 reviewed-clean**. These checks do not complete the security audit.

The first private type fixture mistakenly treated `pack()`'s `ArrayBuffer` return
as a `DataView`; the compiler rejected it. Correcting the fixture passed without
changing dependency code. An initial test command also used unsupported
`--coverage=false`; the corrected command ran both tests successfully. Failed
setup receipts are retained rather than counted as acceptance passes.

Contributor instructions cover Microsoft's native editor extension and local
package selection. Repository configuration contains no legacy `tsserver`
plugin. Personal editor configuration was not changed or accepted by these CLI
checks. A future compiler API consumer must use an explicit compatibility
arrangement, as described in Microsoft's release notes above.

### Linux CI acceptance and resource limits

A fresh staged source copy used the project's `oven/bun:1.3.14` image
(`sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4`),
its declared Debian system dependencies, `--init`, a **two-CPU quota and 2 GiB
memory limit with no extra swap**. Dependency storage and application state were
private. Native library cache entries were copied and checksum-verified, so the
unchanged Zig libraries did not need rebuilding.

| Check | Result |
| --- | --- |
| Fresh frozen install with lifecycle scripts | Pass; 4.772 s |
| Repeated frozen install | Pass; 0.415 s; lockfile unchanged |
| Full TS 7 project, default checking | Pass; 1,517 files; 2.519 s command wall time |
| Full TS 7 project, `--checkers 1` | Pass; 1,517 files; 2.619 s command wall time |
| FFI and native packaging | 11 tests pass |
| Bun/Solid executable and build-input inventory | Pass; 2.769 s |
| Compiled CLI checks outside source checkout | 5 tests pass |
| Compiled production MCP checks | 2 tests pass |

The two TS 7 checks report **742,240 / 544,615 K** of compiler memory, and
**1,981,595,648 / 1,691,955,200 bytes** peak sampled cgroup memory respectively.
The latter samples the entire container every 20 ms, including processes and
file cache; it is not compiler RSS or an exact peak. These are single acceptance
runs, not a repeated timing benchmark. Both pass with default strictness; the
normal command retains default parallelism. `bun run typecheck --checkers 1`
is an available tradeoff on constrained development machines.

An additional TS 5.9.3 comparison, explicitly executed through Bun in the same
limited container, produced no diagnostics before its **120-second deadline**.
Its process group was terminated and settled; no OOM termination was reported
by Docker. This does not establish why it stalled, a successful legacy check,
or a new speedup ratio. The original alternating benchmark above remains the
completed performance comparison. Subsequent containers resumed only the checks
that had not run.

The first build attempt emitted the executable but its extra build-input
inventory rejected the harness's cache outside the source root. Moving the
copied cache inside the private source copy corrected the setup; the complete
build/inventory command and dependent binary tests then passed. An attempted
host-side copy first encountered root-owned container files; the corrected
container performed that copy, and ownership of the private evidence was
restored afterward. These are retained harness failures, not passing commands
or application fixes.

Accepted binary: **128,059,520 bytes**, SHA-256
`5b886814fe6b5944716661741215f1647adb2e81746779db32ce1555746c72d3`.
Its ELF architecture, sidecar digest and embedded bytes of both native libraries
were verified. The actual build graph contains **2,412 inputs / 18 packages**
and no TypeScript compiler package. The compiler upgrade adds no compiler to the
student executable. This is local Linux acceptance, not signed release or
native Windows/macOS/ARM64 acceptance.

Migration evidence is retained under
`.worktrees/release-evidence/typescript-427-migration-20260908/`: staged source
identity, configuration and patch, strict declaration fixture, install/check
logs, constrained resource receipts, native library identities, compiled binary,
build graph, failed setup receipts and container cleanup records. All owned
containers and process groups are closed. No TUI or desktop window was opened.
