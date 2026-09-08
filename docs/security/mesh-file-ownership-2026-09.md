# Mesh file ownership review — 2026-09-08

This source review follows the mesh preview/reuse work in #433 and the record
bounds fix in #434. It uses the project's [threat model](threat-model.md), the
current release worktree, and real temporary-file regressions. It does not
replace whole-repository review or native platform acceptance.

## Boundaries and dispositions

| Reviewed path | Disposition | Evidence and limits |
| --- | --- | --- |
| `src/integrations/cfd/mesh/reuse.ts` | reviewed-clean | Entire source traced from its production caller in `gmsh.ts`. That caller snapshots/freezes the primitive descriptor, validates geometry/settings/script/tool identity, then calls the copy. The copy caps bytes at 256 MiB, opens a regular source nonblocking with no-follow where supported, hashes chunks, checks descriptor/path identity, creates the destination exclusively with mode 0600, and removes only its newly created incomplete destination. It has no subprocess, network, logging or template sink. The caller supplies a private case directory and keeps the source alive; the copier is not an arbitrary-path authorization API. |
| `src/integrations/cfd/mesh/types.ts` | reviewed-clean | Entire source inspected. Static frozen preset values, typed artifact contracts and finite positive scale validation; derived lengths are checked for overflow/underflow. No filesystem, execution, network or output sink. Numerical qualification of preset choices is a separate release gate. |
| `src/integrations/cfd/backend.ts` | reviewed-clean | Entire source inspected. Type contracts and static phase names; no user-input processing or privileged side effects. |
| `src/integrations/cfd/errors.ts` | reviewed-clean | Entire source inspected. Constructs an Error with typed classification and preserves cause/details; does not execute, persist or print them. Sanitization at consuming output sinks remains those callers' responsibility. |
| `src/__tests__/integrations/cfd/reuse-mesh.test.ts` | reviewed-clean | Entire test source inspected. Files are confined to freshly created owned roots, fake native commands only write the specified fixture output, and teardown removes those roots. Cancellation uses a bounded 32 MiB copy and a two-second observation deadline. Added native POSIX permission/symlink checks preserve source bytes and existing links. |
| `src/__tests__/integrations/cfd/prepare-preview.test.ts` | reviewed-clean | Entire test source inspected. Real worker/parser with fake mesher output, owned temporary roots, unrelated-file sentinels and cleanup. Disposal fault/delay injection is restored in finally, including after failures. No real solver, user application state or desktop access. |

The production path obtains preview roots from `mkdtemp` and solver roots from
`CfdCaseStore.createCase`. The reviewed caller trace includes creation of a
private case directory, exact retained-source identity validation before reuse,
normal post-copy inspection and store retention while a consumer is active.
The source-copy helper does not grant permission to overwrite existing files,
and a path mismatch cannot turn it into an in-place edit of the preview.

POSIX tests verify a private preview directory, mode-0600 copies, refusal of a
source symlink, refusal to replace a destination symlink, unchanged source bytes,
and survival of unrelated links after preview release. Existing checks cover
same-size changes with restored mtime, missing/directory/oversized sources,
existing destinations, exact copy/digest preservation and cancellation cleanup.
These native filesystem checks ran on Linux. Windows ACL/reparse behavior and
macOS acceptance still require their native release runs; source review does
not assert that those runs passed.

## Preparation lifecycle fix (#435)

The review reproduced an unpublished-directory leak when final worker disposal
rejects, and a successful artifact return when cancellation arrives during that
disposal. Four existing preparation checks passed and two added regressions
failed on `fa511155`. The tests perform real private preparation/parsing, then
inject a controlled disposal error or delay; they do not demonstrate an actual
worker crash or external exploitation. Their teardown removed all test leftovers.

Preparation now finishes worker disposal inside the outer file-cleanup guard,
checks cancellation again, and only then transfers the artifact/release handle
to the caller. A disposal failure or late cancellation therefore removes the
unpublished directory. Normal successful artifacts remain available for reuse.
The dedicated regression preserves an unrelated file and its contents.

This is recorded as a lifecycle correctness fix under
[#435](https://github.com/sebishogun/Aerotui/issues/435), not an asserted remote
security vulnerability. `prepare-preview.ts` remains pending its wider review.

## Remaining scope

The parser, worker, loader, rendering and store paths retain their pending
statuses. Aggregate parse/cache memory behavior, unexpected worker failure,
the broader case-store/installer filesystem review and terminal output sinks
are not cleared by these six dispositions. The #433 focused screenshots and
CFD numerical qualification remain open.

Checks, exact reviewed source snapshots and ownership receipts are retained in
`.worktrees/release-evidence/cfd-mesh-ownership435-20260908/`. The implementation
commit and post-commit receipt are linked from #435. No UI change, desktop
window or solver job was part of this checkpoint.
