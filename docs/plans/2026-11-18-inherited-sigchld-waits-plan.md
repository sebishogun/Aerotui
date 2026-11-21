# Inherited SIGCHLD consuming-waits qualification plan

> Use executing-plans and test-driven-development. Source preparation/review
> precedes compilation or runtime authority. No production/native/ABI/XEC1
> changes, installed solver, sealed control replay, push or publication.

**Goal:** Qualify the independent collision owner's actual consuming helper wait
after adverse SIGCHLD setup, distinct from the completed no-fork reset controls.

**Architecture:** A fixed private successor retains the existing case1
`clean-exit7` owner workload and parser. A neutral launcher owns and consumes
that worker. Only the exec child is seeded with SIG_IGN or SA_NOCLDWAIT; the
launcher always retains wait-capable SIGCHLD behavior.

**Tech stack:** C11/static musl, already pinned local Zig toolchain and existing
clean-exit7 helper/finite fixture; deterministic primitive/text evidence parser.

## Evidence scope

The no-fork reset controls and sixteen-case matrix remain complete and must not
be rerun. Source investigation `ses_e1080b525ffelV7xx8dTf884FI` identifies:

- `native-supervisor-exec-collision-owner.c:272–279`: explicit signal reset;
  `:388–406`: completed no-fork controls, not child waits.
- `:779–807`: reset before helper fork; `:853–891`: actual consuming helper
  wait; `:260–263,893–912`: independent ECHILD/three EOF requirements.
- Collision helper wrapper`:324–339`: actual consuming root wait witness,
  distinct from WNOWAIT; native ECHILD separately witnessed.

This qualifies owner reset followed by actual waits. It does not qualify the
production helper's own startup under adverse inherited dispositions.

## Exec inheritance distinction

Record separately:

1. Child pre-exec installation/readback.
2. Worker exec-entry action before any reset.
3. Live action immediately before the shared owner reset.
4. Post-reset handler, relevant flags and empty action mask.

Do not assume SA_NOCLDWAIT survives exec or require irrelevant flag bits to
be zero. In both fixed cases, explicitly install/read back the selected action
again immediately before the shared reset. This proves the live reset-and-wait
condition even if exec changed flags. Report actual exec inheritance as a
separate observation; never promote it from the pre-exec seed alone.

## Fixed two-case source design

- New private packet only, no edits to original owner/helper/main/builder bytes.
  Copy exact source layout and use occurrence-counted additions/diffs.
- Fixed public grammar: `inherit-waits sigign|no-cldwait /helper /fixture`.
  Internal worker grammar is fixed too. Reject everything else before file,
  clock, procfs, signal, subreaper or fork effects.
- Launcher validates private0700 cwd, establishes neutral wait-capable SIGCHLD,
  becomes subreaper and bootstrap-gates its single worker. Cache worker PID/start
  before releasing it; never reacquire consumed identities.
- Only worker's pre-exec branch installs the fixed selected action/readback and
  writes bounded private seed evidence. Worker exec-entry records actual action.
- Worker installs the selected pre-reset action/readback, then calls the shared
  owner reset and unchanged case1 workload. Record post-reset semantics before
  helper fork. Preserve existing XEC1, rawHex/rawLengths and completion logic.
- Launcher independently drains bounded worker stdout/stderr, consumes the exact
  worker once, obtains its own ECHILD/adopted0 and actual EOFs. It never signals
  the helper or turns timeout/cleanup into qualification.
- All files/streams/records have fixed bounds and private ownership checks.
  Every unexpected setup, seed, exec, wait/status, parse, deadline, overflow,
  adoption or external termination fails qualification and stops the second case.

Retention clarification: preserve every regular evidence file and raw record.
The original owner's same-inode FIFO unlink after actual complete retirement is
explicitly retained unchanged; it removes only the retired IPC node, not evidence
bytes. Do not add a third transformation solely to keep that FIFO.

## Required runtime conjunction

Each case must have successful seed/install/readback and worker entry/reset
ordering; cached launcher/worker/helper/root identities; root consuming status
CLD_EXITED7/consumed1/native ECHILD; helper consumed once/normal0; worker owner
ECHILD/adopted0/three real EOFs/error0/output0; exact ready/started/settled(exit7,
reaped1,quiescent/drained true); launcher consumes worker normal0 then ECHILD/
adopted0/two actual stream EOFs, no errors, overflow, backstop or external signal.
Frozen decoder may evaluate only retained fd4 bytes after capture.

## Tasks

- [ ] Construct private source/diffs/report grammar and static checks only.
- [ ] Build pure synthetic parser negatives for every missing/contradictory
  witness and inheritance-vs-live-reset distinction; retain RED then GREEN.
- [ ] Exact SPEC/QUALITY source/safety review and parent pins before any build.
- [ ] One bounded fresh private owner build using existing owner-purpose recipe,
  no download or shared-cache cleanup. Reuse pinned case1/fixture ELFs.
- [ ] Exact bounded controller, authority, first-use and all-source/artifact/index
  preflight before either fresh case. Keep owner8/9/10s and outer12s capture/
  25s service bounds; no retry or completed-case replay.
- [ ] Independent raw-result review; close only this owner inherited-wait gate.

Preparation ownership repair is progressing separately. No compilation or native
runtime is authorized merely by creating this plan.
