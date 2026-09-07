# OpenTUI native correction candidates (#412/#413)

`0.5.9-terminal-negotiation.patch` corrects the native terminal mode lifecycle.
`0.5.9-combining-input.patch` preserves graphemes across consecutive typing events.
**These are tested candidates, not yet automatically applied dependency patches.** Ordinary
development launches and release builds still use the package's shipped native
library. #412 and #413 remain open until the corrections reach both paths and the
release platform matrix. Do not count the presence of these patches as delivery.

The patch applies to OpenTUI **0.5.9**, commit
`df2fc1594bb7a1274fc490155305e3d9f61f1b01`. That commit matches the installed npm
package's `gitHead`. Its complete source archive, including the upstream bundled
Zig dependencies, is:

- [Pinned upstream source archive](https://codeload.github.com/anomalyco/opentui/tar.gz/df2fc1594bb7a1274fc490155305e3d9f61f1b01)
- SHA-256: `6bf9488d0e2837ee2c2e9a04979cf288ed3e348c4c1d509051c416893a431799`
- Toolchain: Zig **0.16.0**, Bun **1.3.14**.

Verify the archive hash before extracting it into an isolated directory. Apply
both patches from that source root with `patch -p1`, then use the upstream commands
from `packages/native`:

```sh
timeout 45 sh scripts/prepare-zig-deps.sh
timeout 180 zig build test -Dtest-filter='AeroTUI #412' -j4 --summary all
timeout 180 zig build test -Dtest-filter=terminal_test -j4 --summary all
timeout 180 zig build test -Dtest-filter='AeroTUI #413' -j4 --summary all
timeout 180 zig build test -Dtest-filter=edit-buffer -j4 --summary all
timeout 180 zig build test -Dtest-filter=editor-view -j4 --summary all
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

`--typed-combining --profile kitty` exercises the **#413** regression:
typing a decomposed accented character as individual key events and backspacing
it left the accent behind. That case fails with the original library and the
terminal-only #412 candidate; it passes with both patches applied. Add
`--split-input` to send each codepoint in a separate write. Omitting `--profile`
runs all seven capability profiles. The ordinary matrix uses whole-grapheme paste after confirming
bracketed-paste support; its silent-terminal case uses ordinary precomposed text.
Use the explicit typing checks to assess #413; ordinary paste checks do not cover it.

## Combining-input correction

The editor stores text in persistent chunks. A base letter and an accent from
separate events could remain in different chunks; subsequent insertion or
deletion then treated their display-column boundary as an editing boundary.
The correction detects when a new insertion continues the preceding grapheme
under the active Unicode width policy, copies that grapheme together with the
inserted bytes, and publishes the replacement rope root after construction.
It preserves the original bytes and undo history. It does not rewrite the whole
line or apply Unicode normalization.

Five regressions fail in the original editor. With the correction, **8/8 focused
tests**, **88/88 editor/history tests**, and **108/108 editor-view tests** pass.
Coverage includes separate accent events, loaded text from another memory buffer,
Backspace/Delete, cursor movement, multiple marks, undo/redo and branched edits,
multiline insertion, emoji continuation and the no-ZWJ width policy. Three hundred
edits on a 128-KiB line retain 194,404 additional arena bytes in the observed run;
the regression requires less than 4 MiB, guarding against whole-line history copies.

The combined library passes **14 PTY typing/profile combinations**: seven with
text in one write and seven with separate codepoint writes. A compiled candidate
also passed one real Kitty interaction in workspace 1 using its actual key-event
encoder. The corrected input `/tmp/éX界!` was captured at 80×24. The window closed
before screenshot inspection, all six recorded processes were gone, and the Kitty
log was empty. No CFD setup was applied and no solver ran.

The combined Linux x64 glibc library SHA-256 is
`50923ffebb6c49499086da03be504f6bd22d090a22059588bcaaff647f4fa1b4`.
The input patch SHA-256 is
`930ea651ce2ca9920e51fdf6278126d6635781dd4b91e0dd8566cc3dff9eb51e`.
Evidence: `.worktrees/release-evidence/combining-input-20260907/`.

## Remaining native delivery work

- Pin and verify the matching JS/native version, source archive, both patches,
  compiler identity and target when generating or reusing native artifacts.
- Apply the correction through development/install and ordinary build paths.
  This workspace's original native library is hardlinked to the main checkout
  and Bun cache: use detached atomic replacement or an asset build override.
  Never overwrite a shared native library in place. None was modified here.
- Prepare Zig 0.16.0 in CI and the required native platform SDKs. The existing
  Linux-only cross-build workflow cannot silently substitute unpatched macOS
  libraries when its SDK is absent. Linux binaries include both glibc and musl
  branches; each needs its matching corrected artifact.
- Verify each released artifact's embedded native hash and run the native target
  acceptance. A temporary candidate build plugin is local integration evidence,
  not automatic delivery in the standard build.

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

## Earlier terminal-only evidence, 2026-09-07

The original library fails five new native regressions; the candidate passes all
eight selected tests (including the upstream root test). The full terminal
selection passes **109 tests**. The seven PTY profiles pass with library SHA-256
`dd3a6e6900e7311483acbc61794af02828094b443b4e6a9c882740c53afb8191`.
Both original/terminal-only #413 failures remain recorded in that earlier archive.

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
