# XFOIL PTY lifecycle — proposed ownership repair

**Status:** option1 selected as an engineering decision following the owner's
direction to proceed autonomously without routine approval questions.
The detailed ABI,packaging,resource and acceptance contract is frozen in
[`2026-11-16-xfoil-supervisor-plan.md`](2026-11-16-xfoil-supervisor-plan.md)
after scoped independent review. No supervisor/transport implementation or
native acceptance yet. This does not accept other platforms or publication.

## Measured defect

The existing XFOIL wrapper ignores the request signal and rejects immediately
after killing only `script` on timeout. One finite Linux fixture, using the
real installed PTY transport, shows the solver and its worker still alive
when the700-ms timeout settles, with their private working directory removed.
SolverPGID/SID1902502 differs from transport ancestor1902492.
Both fixture processes were stopped by the test's owned cleanup.

Evidence:
`.worktrees/release-evidence/analysis-cancellation-20261116-xvcvuj4d/`.
No installed solver or CFD flow was run.

## Options

1. **Narrow Linux owned supervisor — recommended for the complete guarantee.**
   Establish a subreaper before launching `script`, retain ownership across
   reparenting/session boundaries, terminate/reap owned descendants on normal
   exit, abort and timeout, then acknowledge quiescence. Only after that
   acknowledgment may the wrapper settle and remove temporary files.
   A bundled native helper avoids making Python mandatory for XFOIL.
   This adds native build, asset-integrity and distribution work; it does not
   accept macOS/Windows behavior.
2. **Direct Bun PTY — smaller transport change, incomplete ownership evidence.**
   The pinned Bun types expose `Bun.Terminal`, so a direct child could avoid
   the extra `script` session. API presence is not runtime/cleanup proof.
   Known-group termination alone still does not establish reaping or ownership
   of descendants that create another session. Do not promote this to the
   complete no-orphan repair without additional design/evidence.
3. **Signal forwarding/shared group runner alone — insufficient.**
   The current runner targets only its leader group. The measured fixture
   demonstrates why that does not own this PTY child. Do not use this as a
   smaller substitute for complete cleanup.

## Required contract for option 1

- Supervisor state is private to one finite PTY job, not a global process
  manager and not process-wide subreaper state in the interactive application.
- Register ownership before application code executes. Signals/stop requests
  cannot race unowned bootstrap. Parent death must initiate bounded cleanup.
- Preserve PTY streaming, trailing command newline, shell-safe executable
  paths, headless DISPLAY stripping, CR/CRLF normalization and existing
  timeout/stall/exit distinctions.
- Use bounded stdin/output and a private stop/acknowledgment channel, separate
  from solver stdout. Preserve stdout-only progress without a second complete
  output accumulator. Handle fragmented UTF-8/markers and final bytes after exit.
- Abort is neither retry, failed-point warning, ASEQ timeout recovery nor
  analytical fallback. Check signals before fitting, command construction,
  every attempt/point, and after awaited preparation/results.
- Do not kill the supervisor before cleanup acknowledgment. Cleanup failure
  is an explicit failure with retained evidence/workspace, never successful
  completion followed by directory removal.
- Freeze helper ABI, native runtime dependency, owned-child/resource ceilings,
  stop/escalation/ack deadlines, executable integrity, packaging and platform
  behavior before implementation. No numerical threshold changes.

## Acceptance before any production claim

Finite, owned fake-process controls must prove pre-abort; abort/timeout during
execution; TERM-ignoring solver/worker; normal leader exit leaving a worker;
cross-session ownership; original abort reason; no later retries/fallback/
points; output caps/stream decoding; terminal drainage; and private-directory
cleanup only after termination/reaping. Every fixture has an independent finite
lifetime and owned-PID backstop. No repeated solver run is needed to investigate
the recorded baseline.

Native Linux x64/arm64 packaging, macOS x64/arm64 and Windows x64 require their
own implementations/evidence under R8/R10. A Linux repair does not close these
or the wider R0–R12 release gate.
