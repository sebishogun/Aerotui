# Native supervisor foundation checkpoint

This is a local engineering checkpoint, not a production-readiness or release
approval. The production XFOIL wrapper is not yet migrated to this foundation.

## Included work

- ABI1 Linux supervisor, checked pre-exec reporting and STOP/exec collision
  refusal preserving the first stop cause and grace timestamp.
- Pinned static build recipes, bounded compiler cancellation/cleanup reporting,
  isolated fixed test purposes and ELF validation.
- Owned Unix channels, bounded output capture and strict receipt decoder.
- Native/test-only fixtures and adversarial protocol, capture, build and caller
  tests. Live fixtures retain their explicit resource/ownership prerequisites.
- Pending security inventory coverage for native sources; no security finding
  is closed by adding an inventory row.

## Evidence

- Current focused pure check:141pass/0fail,490assertions across build, collision,
  fixed caller recipe, protocol and output tests.
- Current full TypeScript no-emit check:exit0.
- Prior scoped repaired16-case matrix and six component mutation controls are
  retained in the release execution record; no sealed experiment is replayed.
- Fixed-responder/owned-transport prerequisites combine six retained negative
  controls with one separately instrumented positive, independently reviewed.
  The positive observes actual count1 read0 on both output endpoints before
  closure, receipt EOF and consuming wait70.
- Actual unchanged caller original-cause checks:2pass/0fail,114assertions;
  original null-prototype/opaque reasons, sticky secondary error, retained
  credit/workspace and closed admission survive resource retirement.
- Security/inventory checks:24pass/0fail,1,929assertions after correcting the
  new original-cause test row's lexical position. The failed ordering check is
  retained; no inventory status is promoted by that correction.

## Limits

The original extra-pipe early70/missing-EOF anomaly remains unresolved. The
instrumented control evidence does not establish untraced production behavior.
Native inheritance/scheduling/teardown remainder, production admission/storage
lifetime, wrapper cancellation, shutdown handoff and executable embedding remain
unfinished. SEC-2026-010/011 and the scientific, platform, installation, workflow,
soak and real-student release gates remain open.

The frozen [supervisor contract](2026-11-16-xfoil-supervisor-plan.md) governs
subsequent implementation. No push, PR, merge or publication is included.
