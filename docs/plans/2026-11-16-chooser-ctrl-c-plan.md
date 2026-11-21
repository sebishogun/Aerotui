# First-run chooser Ctrl-C repair plan

> **For Claude:** Use systematic-debugging,test-driven-development and OpenTUI.
> No commit,push,PR,remote repository write or publication.

**Goal:** Restore the documented Ctrl-C interrupt/quit route while the first-run
exercise chooser owns keyboard input,without allowing plain keys through overlays.

**Architecture:** Use the existing shared interrupt policy and normal App
`requestExit`/renderer destruction. Keep Setup/other higher overlay ownership,
Vim-editor pass-through,chat/CFD cancellation and plain Esc/q behavior unchanged.
This repairs a previously recorded Greptile/source failure,not a new UI design.

**Tech Stack:** Bun1.3.14,OpenTUI0.5.9/SolidJS,existing test renderer/key parser.

## Existing evidence and selection

Greptile's retained first PTY smoke fails because Ctrl-C does not exit the
first-run chooser;selecting1/Enter first only works around the defect.
Source `App.tsx` returns on `isAnyOverlayOpen()` before its Ctrl-C route;
`ExerciseChooser.tsx` rejects all control modifiers.

Selected direction:route Ctrl-C through shared interrupt handling when the
chooser is the **top** keyboard owner,before App's general overlay return.
An alternative chooser-specific quit callback risks bypassing shared active-work
interrupt semantics. Do not globally move Ctrl-C ahead of every overlay's guard:
Setup and focused editors have their own cancellation/ownership behavior.

## Delegated scope

DeepSeek V4.1 Flash owns only:

- `src/tui/App.tsx`
- `src/tui/global-interrupt-keys.ts`
- `src/tui/components/ExerciseChooser.tsx` if a minimal integration needs it
- existing tests `src/__tests__/tui/exercise-chooser.test.tsx` and
  `src/__tests__/tui/global-interrupt-keys.test.ts`

Parent owns plans,security/release ledgers,evidence audit and final acceptance.
Another agent owns only the native C fixture;no overlapping edits.

Evidence:`chooser-ctrl-c-20261116-u_d6epm_/`,with baseline hashes/source copies.

1. Load OpenTUI/Solid/testing/keyboard guidance and inspect current dispatch.
2. Reproduce the actual first-run route with a failing test/finite PTY control
   before production edits. A direct helper test already passing is not a red.
3. Apply the smallest top-owner-aware routing correction. Reuse `requestExit`;
   never call `process.exit()` or install a second shutdown pipeline.
4. Test Ctrl-C in choices/details/setup-preview phases,Esc/q and plain-key
   modal isolation. Higher real Setup must retain input;preserve existing
   chat/CFD interrupt and focused-editor tests.
5. All test/build commands explicit timeouts;no watch/repeat loops. Use only
   disposable5-variable HOME/PATH/TERM/TMPDIR/AEROTUI_HOME environments and bounded
   user-service isolation. No live AI/solver/production service or credential read.
6. Parent reviews exact diff,reruns scoped controls/typecheck/lint and a source
   PTY first-run Ctrl-C/terminal-restoration check. Compiled/four-size/all-tab/full
   release acceptance remains separate. Do not claim startup performance.

## Scoped implementation receipt

DeepSeek changed App/global-interrupt and the2existing test files only;the
chooser component's baseline hash remains exact. The parent shortened comments
without changing behavior. Valid red14/4precedes production edits;the earlier
missing-`describe` import error is retained separately.

Parent220affected/documentation tests pass with3,383assertions/no skips,plus
typecheck/lint703files. Actual source PTY12/12passes all3phases at all4contract
sizes with exit0/full termios restoration. Scoped read-only baseline-diff review
reports no concrete regression;the reviewer did not independently execute these
checks. Evidence:`chooser-ctrl-c-20261116-u_d6epm_/`.
All4inventory dispositions remain pending;broader TUI/release acceptance stays open.
