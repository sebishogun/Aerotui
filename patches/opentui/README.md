# OpenTUI terminal negotiation candidate (#412)

`0.5.9-terminal-negotiation.patch` corrects the native terminal mode lifecycle
and adds seven regressions to OpenTUI's terminal suite. **It is a tested
candidate, not yet an automatically applied dependency patch.** Ordinary
development launches and release builds still use the package's shipped native
library. #412 remains open until the correction reaches both paths and the
release platform matrix. Do not count the presence of this patch as delivery.

The patch applies to OpenTUI **0.5.9**, commit
`df2fc1594bb7a1274fc490155305e3d9f61f1b01`. That commit matches the installed npm
package's `gitHead`. Its complete source archive, including the upstream bundled
Zig dependencies, is:

- [Pinned upstream source archive](https://codeload.github.com/anomalyco/opentui/tar.gz/df2fc1594bb7a1274fc490155305e3d9f61f1b01)
- SHA-256: `6bf9488d0e2837ee2c2e9a04979cf288ed3e348c4c1d509051c416893a431799`
- Toolchain: Zig **0.16.0**, Bun **1.3.14**.

Verify the archive hash before extracting it into an isolated directory. Apply
the patch from that source root with `patch -p1`, then use the upstream commands
from `packages/native`:

```sh
timeout 45 sh scripts/prepare-zig-deps.sh
timeout 180 zig build test -Dtest-filter='AeroTUI #412' -j4 --summary all
timeout 180 zig build test -Dtest-filter=terminal_test -j4 --summary all
timeout 600 zig build -Doptimize=ReleaseFast -Dlibrary-target=x86_64-linux-gnu.2.17 -j4 --summary all
```

The native library is emitted at `packages/native/lib/x86_64-linux/libopentui.so`.
The patch does not change the FFI capability structure. Use the public
`setRenderLibPath` interface to check it without modifying installed packages:

```sh
timeout 100 python3 scripts/ci/smoke-terminal-protocol.py /absolute/path/to/libopentui.so \
  --bun /absolute/path/to/bun --output /absolute/path/to/new-evidence-directory
```

This POSIX PTY check opens **no desktop window**. It exercises the actual native
renderer, keyboard parser and input widget with seven capability profiles. It
checks keyboard protocol selection, Unicode mode ownership/restoration, Unicode
paste or ordinary text editing, wide-character cursor movement, modifiers and
normal quit. Each probe has a deadline and an owned process group; cleanup runs
on success, failure and cancellation. Transcripts, injected replies, input results
and cleanup records are retained. Reuse a fresh output directory for each run.

`--typed-combining --profile kitty` retains the separate **#413** regression:
typing a decomposed accented character as individual key events and backspacing
it leaves the accent behind. That case fails with both the original and candidate
libraries. The ordinary matrix uses whole-grapheme paste after confirming
bracketed-paste support; its silent-terminal case uses ordinary precomposed text.
Do not interpret the seven passing profiles as proof that #413 is resolved.

## Behavior and protocol basis

- Wait for the primary device-attributes response after the Kitty keyboard query
  before enabling the existing legacy keyboard fallback. This also queries the
  direct endpoint when graphics are disabled or a multiplexer is present. No
  startup sleep or timeout is added. See [Kitty protocol detection](https://sw.kovidgoyal.net/kitty/keyboard-protocol/#detection-of-support-for-this-protocol).
- Track mode 2027's initial DECRPM response separately from the renderer's Unicode
  width algorithm. Enable it once only for reported state 2 (supported, reset),
  and restore it only if this renderer changed it. Unsupported, already set,
  permanently set/reset and explicit-width cases remain untouched. See
  [Unicode mode 2027](https://contour-terminal.org/vt-extensions/unicode-core/) and
  [DECRPM state values](https://invisible-island.net/xterm/ctlseqs/ctlseqs.html).
- Preserve native Unicode width decisions, keyboard parsing, diagnostics and
  ordinary output. No stderr suppression or output-filtering shim is involved.

## Local evidence, 2026-09-07

The original library fails five new native regressions; the candidate passes all
eight selected tests (including the upstream root test). The full terminal
selection passes **109 tests**. The seven PTY profiles pass with library SHA-256
`dd3a6e6900e7311483acbc61794af02828094b443b4e6a9c882740c53afb8191`.
Both original/candidate #413 failures remain recorded.

A separate Linux x64 AeroTUI candidate was compiled with the patched `.so`
substituted through a build plugin, without changing `node_modules`. The existing
compiled TUI PTY smoke passes startup, tab navigation, Help and normal quit with
termios restored. This is local integration evidence; the normal build script
does not yet perform that substitution. Startup to the Airfoils marker was
**524 ms** and NACA 2412 appeared at **592 ms** in that one isolated run; the
project's startup target has not been met or broadly measured.

Evidence is retained at
`.worktrees/release-evidence/terminal-negotiation-20260907/`. Reproducible native
patch packaging, automatic development/release use, remaining target acceptance,
#413 and the other full-release gates are unfinished.
