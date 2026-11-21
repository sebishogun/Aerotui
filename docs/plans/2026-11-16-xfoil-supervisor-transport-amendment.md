# Native supervisor transport correction

## Status and scope

Selected engineering correction to the launcher detail in the frozen
`2026-11-16-xfoil-supervisor-plan.md`,not a rewrite of that receipt.
The owner delegated routine engineering choices;no new numerical gate,
publication action,dependency or runtime compiler is selected here.
Independent design review identifies three required lifecycle gates below;
failing transport controls precede implementation. This is not runtime clearance.

The C ABI remains descriptors0–4 with exactly the same directions,control bytes,
receipt vocabulary,caps,ownership and settlement requirements. Helper exit does
not substitute for actual receipt/data EOF.

## Evidence requiring correction

`xfoil-supervisor-native-20261116-g2cx5an7/` retains the initial14missing-feature
reds,static Zig/musl builds and bootstrap controls. Most native batches give
12pass/2fail:some receipt readers never reach EOF after helper exit.
The helper-only syscall trace proves fd3EOF/fd4EPIPE in a no-fork case.
Another case exits0 with no receipt callback. Codec failure is not observed.

The independent two-case `extra-pipe-lifetime.test.ts` needs no codec or
async iterator. Adding one async procfs read yields one complete terminal
transcript with helper exit0 but no receipt EOF after1.2s;the Socket still has a
descriptor number whose procfs fdinfo is absent. Exact runtime closing call is
not identified. Tracing changes timing and can make the probe pass.
Neither switching reader APIs nor destroying all5pipes after a completed job
resolves the original hang.

The former single Bun pipe capability probe did not exercise this lifecycle.
It remains valid only for its finite child exchange,not reliable early-exit EOF.

## Alternatives

1. **Caller-owned Unix stream pairs,passed as inherited stdio streams**
   (selected for review). Bun does not allocate/own fd3/fd4 parent endpoints.
  Node's existing socket API manages their lifetime;no FFI or native
   library dependency. Costs:bounded setup sockets/filesystem work and explicit
   lifecycle cleanup. Requires actual pinned-Bun numeric/stream inheritance tests.
2. Patch/rebuild Bun's automatic extra-pipe lifetime. Larger toolchain/release
   change and five-platform maintenance;the exact runtime closing call is still
   unlocated. Not selected as this repair's dependency.
3. Trust receipt bytes/helper exit without actual EOF,or add timing sleeps.
   Rejected:weakens the frozen settlement proof or substitutes timing for a
   handshake. Keeping native cancellation broken is not release acceptance.

## Selected construction

- Create two local Unix stream pairs before helper spawn. A listener in a new
  owned0700temporary directory accepts only the two self-connections. No TCP,
  abstract-world-accessible socket or long-lived service.
- Use a canonical short POSIX temp root for these ephemeral pair names,not the
  possibly overlong caller workspace. Verify directory type/owner/exact0700,
  reject symlinks and enforce103UTF-8 bytes before bind/connect. The random
  private directory is created atomically;no shared predictable endpoint.
- Once each connection is established,stop listening and unlink its socket
  name. Track listener closure without waiting for live accepted connections
  during preparation. No asynchronous cleanup may escape its preparation owner.
- Create accepted child endpoints with `pauseOnConnect:true` from the listener's
  construction,not a late pause after possible reads. No parent control or
  receipt bytes may be written before spawn has completed descriptor handoff.
  Cancellation before handoff forbids spawn;after handoff STOP is sent before
  any START. User callbacks cannot bypass that permission boundary.
- Launch `node:child_process.spawn` with
  `["pipe","pipe","pipe",childControlSocket,childReceiptSocket]`.
  Standard stdin/stdout/stderr retain the existing contract. Parent reads/writes
  only its independently owned socket endpoints. Destroy the parent's copies
  of child endpoints after spawn duplicates them;otherwise they can withhold EOF.
  The handoff test must prove destruction is descriptor close,not `shutdown`
  affecting the inherited socket. Never use `end()` on child endpoints.
- Every partial setup,spawn failure,abort and normal completion closes its own
  sockets/listeners. The preparation promise must settle or be explicitly
  handed off by the existing bounded shutdown policy;late completion cannot
  START a cancelled job. Cleanup touches only the preparation-owned directory.
- After successful pair creation no endpoint pathname is needed by the helper.
  No new filesystem work is introduced into application shutdown. Existing
 8live-or-retained job/128pending bounds also bound channel preparations.
- Same-UID active interference remains outside the existing private-cache/
  ancestry threat boundary. Other UIDs cannot traverse the0700socket directory.
  Do not claim inherited channels are an executable sandbox.

## Required controls

Before native caller migration:

- Missing implementation red,then bidirectional pair exchange/actual EOF;
  fd3START/STOP versus fd4receipt isolation.
- Actual static C helper root0/7/signal/exec-failure and no-child EOF/STOP/timeout;
  complete terminal receipt,actual EOF,helper reaping and no execution marker.
- Several fixed sequential jobs with async procfs reads and forced collection;
  no live earlier endpoint can be closed or stranded by later child lifecycle.
- Abort at each setup boundary;spawn failure/early helper death;partial socket
  setup failure;all listener/socket/file handles disposed before rejection.
- Long caller workspace,non-ASCII paths,unsafe root/symlink/mode and missing/
  foreign identity cases. No silent permission or size-cap expansion.
- A deliberately non-ending receipt stream after helper exit produces bounded
  harness failure/teardown,not a20s suspended test or a successful settlement.
- Actual native arm64 remains required;Linux x64 is not five-platform acceptance.

Resource/runtime/allocation deltas are unmeasured. This document does not accept
the helper's unfinished descendant registry/adoption/quarantine behavior,asset
embedding,caller cancellation,platforms or full release.

## Broader GC control — all five channels

The subsequent165-test affected selection fails164/1 twice,with diagnostics
added for the second decision. In the failing GC/control-traffic test,the helper
exits0,its ready/started/terminal receipts and receipt EOF arrive,but stdout and
stderr each report zero delivered bytes and no EOF. The terminal receipt reports
8/13native bytes,root0/reaped1/quiescence and reason:transport.
Thus the correction cannot retain automatic Bun stdin/stdout/stderr wrappers.

Extend the same caller-owned construction to all5ABI descriptors. It becomes
5stream pairs/10connected endpoints and5temporary listeners per admitted
preparation;the existing8job slots bound these resources. Inherited child copies
are closed after spawn as before. Parent input/stdout/stderr are lease Socket
objects,not `child.stdin/stdout/stderr`. Parent readers still require actual EOF
and exact bytes independently of helper exit. No protocol text enters data
streams,and the C ABI,limits and scientific/solver behavior are unchanged.

Pin the5-pair count in controls. Preserve the failing automatic-data-wrapper
receipt and repeat the exact GC/FD inspection control through the new path;
add final-pair cancellation to the existing delayed-callback schedules.
The exact underlying Bun closing operation remains unidentified. This is a
correction to the entire wrapper-ownership path,not a claim about all Bun I/O.

All-five review adds two acceptance gates. Input uses a flushing half-close
(`input.end(commands)`),not destruction or waiting for its full close before
launch. Local `finish` is not consumption/settlement. A command stream larger
than socket buffering but within1MiB must echo exactly with final data tails.
Helper `exit` and output/receipt EOF remain independently observed:pause output
reading until helper exit,prove completion is still pending,then require all
buffered bytes and actual EOF. Reader/error handlers precede input and START;
all5parent-held child copies belong to normal and failed-spawn cleanup.

### Paused-runtime failure and selected bounded capture

The all-five implementation passes the original GC/descriptor control and an
835,596-byte queued-input echo. Its new raw pause-until-exit control fails:
stdout yields0bytes/end while the native receipt counts8. An independent
`paused-socket-probe.mjs` launches only `/usr/bin/printf` with inherited Unix
stdout. Bun1.3.14 delivers8bytes when flowing and0when paused,with either
allowHalfOpen value. The same probe under Node retains8bytes at process exit
and delivers8after resume. The failure is independent of the helper/codec.
Do not claim raw Socket pause/resume recovery or change its expected bytes.

Selected next design:an explicit bounded-capture adapter,not a second full
transcript around the existing accumulator. Raw output readers remain private,
continuously serviced and installed before input/START. Downstream consumers
receive completion/data access,not pausable Socket objects.

- One stdout accumulator incrementally decodes UTF-8;stderr has a bounded tail.
  Raw storage consists of the runtime-delivered current chunk and decoder state,
  not a second retained raw transcript. Specify the stderr tail bound and final
  conversion temporaries before implementation. No per-byte allocation or
  whole-transcript marker scan per chunk.
- Count stdout/stderr raw bytes before decoding and enforce the combined32MiB
  cap. First overflow latches resource failure and requests stop once;subsequent
  callbacks count/drain/discard within bounded storage until ownership settles.
  Never pause raw transport waiting for storage or return truncated success.
- Successful publication independently requires valid successful terminal data,
  helper exit,actual stdout/stderr/receipt EOF,raw captured counts equal to
  receipt counts,decoder final flush,one CR/CRLF normalization and completed
  consumer materialization. A mismatch cannot be reconciled into success.
- The owning job retains its admission/storage credit until capture consumption
  or explicit failed-owner handoff. Eight live helpers alone do not bound
  completed/unconsumed captures. Consumer delay receives an explicit deadline;
  it cannot create an unbounded queue of completed captures outside admission.
- Final string conversion may temporarily coexist with the accumulator.
  Measure conversion peak memory,not just steady retained bytes;do not assert
  a256MiB aggregate bound without application admission/lifetime evidence.

The read-only reviewer finds this direction compatible with the frozen parent
accumulator contract,not implemented/accepted. Required controls:consumer held
until helper exit with exact retained bytes/tails;combined32MiB at/over boundary
and stdout/stderr mixtures;fragmented UTF-8 and CRLF;early raw EOF/missing-byte
rejection despite receipts/exit;consumer credit retention/deadline;the retained
large-input/GC/live-job controls. Preserve the raw-paused failing receipt as
unsupported-operation evidence rather than relabeling it as a passing adapter.

Native stalled-fd1/fd2/fd4 responsiveness/backpressure controls still require a
reader mechanism with qualified stall semantics. A buffered-consumer test is
not their substitute. If continuous capture loses bytes or cannot meet the
bounded lifetime/fairness contract,return to a patched runtime/other qualified
transport design rather than relaxing EOF,byte identity or resource gates.

## Scoped design review

`performance-review`,session`ses_e1ae63666ffeOiLUsNaw3phvdS`,read-only:

1. Prove immediate child-end destruction preserves delayed inherited traffic.
2. Read-disable child endpoints from creation and prove earliest permitted STOP
   cannot disappear into a JS readable buffer.
3. Inspect helper descriptors immediately after exec,before solver-side cleanup;
   prove no parent endpoints/listener/original descriptor aliases survive.

The reviewer identifies no architectural blocker beyond these unresolved gates.
These are still Bun-managed `node:net` sockets. Avoiding the automatic extra-pipe
wrapper path is not independence from every Bun runtime ownership bug.
