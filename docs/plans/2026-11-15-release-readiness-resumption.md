# Release Readiness Resumption Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Resume the existing full R0–R12 release program from current evidence, fixing reproduced release blockers without weakening its acceptance criteria.

**Architecture:** Retain the shared TUI/CLI/MCP core, canonical schemas, unified dependency reports and scientific qualification contracts. Continue the approved September designs rather than introducing another release scope. Keep all investigation evidence separate from accepted production support.

**Tech Stack:** Bun 1.3.14, TypeScript 7, OpenTUI/Solid, Zod, MCP, native solver subprocesses.

---

## Recovered scope and decisions

The owner requested continuation on November 15, including OpenTUI-guided bug research, not another scope-selection interview. Existing architecture, layout/focus requirements and release acceptance remain the design authority:

- `docs/roadmap/RELEASE_ROADMAP.md`: R0–R12 and the next implementation queue.
- `docs/plans/2026-09-02-hybrid-cfd-native-release-design.md`: approved CFD/native design.
- `docs/plans/2026-09-01-private-oss-readiness-security-plan.md`: audit/remediation.
- `docs/architecture/tui-design.md`: panel focus, overlay ownership and responsive graphics.
- `docs/guides/student-release-acceptance.md`: real participant protocol.

Approaches considered: wholesale dependency/framework upgrades (unnecessary behavioral risk), scanner suppression (does not remediate), and targeted patched dependencies with compatibility regressions (selected). Preserve the pinned OpenTUI/native patches; a patched Zod major may require adapting canonical metadata derivation, not bypassing the advisory through a legacy import.

## Task 1: Restore local lint/source boundaries

**Files:** `biome.json`, `src/__tests__/docs/security-audit.test.ts`.

1. Add a real Biome regression fixture containing valid shipped source and invalid retained `.worktrees` evidence.
2. Run `timeout 60s bun test --isolate --only-failures src/__tests__/docs/security-audit.test.ts`; require the new fixture to fail before changing configuration.
3. Add only `.worktrees/**` to the existing ignore list. Do not modify retained evidence or disable source rules.
4. Require the fixture to pass and separately assert invalid `src/` code is still rejected.
5. Run bounded lint in both the release worktree and primary checkout using the candidate configuration.

## Task 2: Remediate the fresh dependency audit

**Files:** `package.json`, `bun.lock`, `src/__tests__/docs/security-audit.test.ts`, and schema consumers only where required.

1. Retain the November 15 baseline: 40 advisories (2 critical, 14 high, 21 moderate, 3 low).
2. Read advisory fixed-version ranges and upstream dependency contracts. Choose patched versions with compatible APIs where possible; preserve SheetJS and native OpenTUI identities.
3. Update the existing dependency contract first; run it red against the old manifest/lock.
4. Apply targeted dependency/override changes with bounded installation. Do not enable new trusted lifecycle scripts.
5. Adapt canonical schema metadata only as required by patched Zod; preserve every tool's names, defaults, descriptions, enums and eager/lazy parity.
6. Run typecheck, dependency audit, canonical schema/MCP and CFD persistence/qualification tests. Add boundary regressions for changed validation behavior.
7. Run a fresh isolated full suite in sequential bounded shards and a compiled CLI/MCP/PTY smoke after the dependency batch settles.

## Task 3: Terminal bug investigation and remediation

**Files:** affected `src/tui/` components and existing `src/__tests__/tui/` interaction/layout tests.

Confirmed #345-related defect: at 80×24 the CFD Results panel clips field/viewer
actions, and engaging Results then pressing PgDn cannot reveal them. The
scrollbox exists, but its keyboard handler only routes scrolling to Main.
Use the existing three-state focus model: route j/k, arrows and PgUp/PgDn to
the engaged Results scrollbox, preserving Main/mesh controls and overlay guards.
No layout redesign or new global key is needed. The regression fails with the
actual clipped character frame before the fix.

1. Use OpenTUI Solid, layout and testing references; run the existing bounded terminal suite.
2. Reproduce a specific unresolved layout/focus/resize defect from #345/#346/#433 or current interaction evidence.
3. Record the affected data/focus/layout boundary and minimal fix before changing behavior.
4. Add a failing interaction/layout regression, implement the minimal correction, and run affected tests.
5. For UI changes, retain focused compiled terminal interaction/screenshots and close only owned windows. Do not treat a character-frame check as native visual acceptance.

## Task 4: Continue the remaining roadmap

1. Resume #432 from the retained outer-interface reconstruction defect; do not repeat rejected wake-law/solver-default sweeps.
2. Complete installation, runtime-identity, scientific, security and packaging tasks under the existing roadmap.
3. Keep native non-host acceptance, signing credentials, independent evidence review and real student trials as separate required gates.
4. Update the execution record with commands, results, source revision, evidence locations and remaining work after each accepted batch.
5. Never mark full release readiness from partial tests or publish without separate owner authorization.

## Full-suite finding: optional native prerequisite evidence

`src/__tests__/integration/cfd-live-prerequisites.test.ts` has two reproducible
failures because the local Bun console reporter omits skipped testcase names,
both with default output and `--only-failures`. Its generated JUnit report retains
the exact skip reason and verdict. Read that structured report for optional cases;
preserve all nine enabled/missing/incompatible-tool failures, exit-code checks,
timeouts and the no-unexpected-solver-execution sentinel. Run the complete owning
file and rerun only its failed suite shard after the fixture correction.
