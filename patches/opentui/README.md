# OpenTUI native corrections (#412/#413)

`0.9.19-terminal-negotiation.patch` enforces strict mode 2027 ownership and DA1 keyboard-fallback fencing.
`0.9.19-release-strip.patch` omits native debug information from packaged libraries
(#414) and skips unused static archives, reducing download size and build time.
Upstream OpenTUI **0.9.19** already incorporates `#413` (`joinSegmentCallback`
grapheme-boundary preservation across rope chunks).
`bun install` now builds and installs both corrections through its root
`postinstall` hook. Ordinary development launches use that corrected dependency;
`bun run build` independently verifies/prepares the target libraries and embeds
them through a Bun build plugin. Local Linux x64 installation, compiled startup
and terminal/input acceptance pass. **#412/#413 remain open for the other native
platforms and full release delivery.**

The patch applies to OpenTUI **0.9.19**, commit
`56d37916b2f37f72271c2b557e18b9221ef5dabd`. That commit matches the installed npm
package's `gitHead`. Its complete source archive, including the upstream bundled
Zig dependencies, is:

- [Pinned upstream source archive](https://codeload.github.com/anomalyco/opentui/tar.gz/56d37916b2f37f72271c2b557e18b9221ef5dabd)
- SHA-256: `6adee6f3303ed61a967eef9e1774d6227c91fcbe9fe994c85f0236d4b5e16162`
- Toolchain: Zig **0.17.1**, Bun **1.3.14**.

Verify the archive hash before extracting it into an isolated directory. Apply
all three patches from that source root with `patch -p1`, then use the upstream commands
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

## Automatic installation and builds

- `scripts/native-opentui-manifest.ts` pins OpenTUI core/Solid **0.9.19**, the
  source archive, the two patch hashes, each Zig **0.17.1** host archive and all
  seven native variants reached by the five release targets. Compiler hashes
  come from the [official Zig download index](https://ziglang.org/download/index.json).
- `scripts/native-opentui.ts` checks matching project/installed versions and
  patch hashes, verifies download size and SHA-256 before extraction, applies
  the patches, and builds isolated native sources. Git and tar with xz support
  are required. The compiler is private to preparation, not installed globally.
- The cache defaults to `node_modules/.cache/aerotui-native`; build environments
  can set `AEROTUI_NATIVE_CACHE`. Keys include source, patches, compiler archive,
  optimization, target, preparation-code hash and SDK identity where applicable.
  Cache reuse checks the manifest, native file hash and generated import adapter.
  Missing or corrupt outputs rebuild. Archive downloads are also hash-checked on
  reuse. No compilation, download or cache scan runs during normal app startup.
- Installation copies to a new file and atomically renames it over the local
  dependency. This detaches Bun's hardlinks: the main checkout and Bun package
  cache retain their original library. Close any running development instance
  before replacing its native library, particularly on Windows.
- `bun run native:prepare` repairs the host installation after lifecycle scripts
  were disabled. `bun run scripts/native-opentui.ts --target=bun-linux-arm64`
  prepares a cross target without changing host dependencies. The old
  `scripts/ci/fetch-native-opentui.ts` entry point delegates to this verified path;
  it no longer fetches unverified prebuilt registry libraries.
- `scripts/build.ts` embeds the prepared import adapters, checks that every
  required native target was selected, then checks each complete library's bytes
  occur in the executable. `<executable>.native.json` records the executable
  digest and native library digests/cache keys. Linux builds include both glibc
  and musl branches. Cross builds do not require installing foreign npm addons.
- Preparation commands have deadlines. On POSIX, remaining members of the
  owned process group are terminated after success, failure, timeout or
  cancellation, and cleanup settles before staging/locks are removed (#417).
  Windows process-tree behavior still requires its native acceptance matrix.
  A concurrent build holding the same recipe lock causes an explicit retry error;
  the script never steals a lock based on age. Abrupt process/OS termination can
  leave a lock; inspect its `owner.json` and verify that process is gone before
  removing that specific lock. Ordinary failure/cancellation removes owned staging
  and locks in `finally`.

## Reproduce the complete executable

`python3 scripts/ci/check-build-reproducibility.py` exports an explicit Git
revision into two fresh source directories, one containing spaces and Unicode.
It runs a fresh `bun install --frozen-lockfile` and the ordinary build for every
requested target in each directory. The two native preparation caches are
separate. HOME and the normal Bun package cache are preserved. The command
requires a POSIX build host, Python 3.9+, Git, tar/xz and the Bun version pinned
by the exported revision's `packageManager`.

```sh
python3 scripts/ci/check-build-reproducibility.py \
  --bun "$(command -v bun)" --revision HEAD \
  --target bun-linux-x64 --target bun-linux-arm64 --target bun-windows-x64 \
  --output /tmp/aerotui-new-reproducibility-evidence
```

Use a **new** output directory. The report records the exact commit/source archive,
Bun executable/version, lockfile, target/architecture, executable/native hashes,
command outcomes and cleanup. It independently inspects executable formats and
native bytes rather than trusting filenames or sidecars. A failed or cancelled
run cannot report success. Commands have deadlines and owned process groups;
source/install working directories are removed on success, failure and
cancellation. Binaries, native manifests/libraries and logs remain as evidence.
No desktop TUI or publication is part of this command.

Release automation passes all five targets and additionally supplies
`--candidate-dir "$GITHUB_WORKSPACE/dist"` and
`--candidate-cache "$GITHUB_WORKSPACE/node_modules/.cache/aerotui-native"`.
This requires the **actual upload files** to match the independent rebuilds;
matching two unrelated rebuilds does not permit uploading different bytes.
The candidate filenames are `aerotui-linux-x64`, `aerotui-linux-arm64`,
`aerotui-windows-x64.exe`, `aerotui-darwin-x64` and `aerotui-darwin-arm64`,
with their `.native.json` sidecars. The gate runs before publication and still
requires the macOS SDK. Signing/notarization, native execution acceptance,
SBOMs and deterministic release archives are separate release gates.

## Remaining native delivery work

- Provision an Apple SDK for macOS builds (`SDKROOT`/`MACOS_SDK_PATH`, or Xcode
  Command Line Tools on a Mac). The Linux release container currently has no
  provisioned SDK, so its macOS builds intentionally fail. Runner/SDK delivery
  and execution on both Mac architectures remain open.
- Run the corrected artifacts on each declared native OS/architecture/libc.
  Successful cross-compilation and embedded-byte checks do not prove execution
  on that target. Windows source preparation and cancellation also need native
  acceptance; no Windows host test is claimed.
- Finish bit-for-bit reproducibility across clean build locations and targets
  (#414). The strip patch removes debug sections from native release modules.
  All five available native variants (Linux x64/ARM64, each glibc/musl, plus
  Windows x64) now match byte-for-byte across two independent native builds
  with the same inputs in different temporary locations on this Linux host.
  The final Linux x64 library is 6,022,696 bytes, down from 26,310,512 bytes;
  the complete Linux executable is 129,005,696 bytes (the preceding input-fix
  candidate was 169,408,640 bytes). The complete Linux x64, Linux ARM64 and
  Windows x64 executables also match across two fresh frozen installs/source
  exports of commit `48d85bd8`, including a path with spaces and Unicode. macOS,
  native execution on the other platforms, and signed/archive reproducibility
  still require independent proof.
  Complete signing, release provenance and the startup matrix.
- Complete the other full-release gates. The earlier candidate screenshots
  continue to cover the unchanged native behavior; packaging-only edits do not
  require another desktop visual run.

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
termios restored. At that stage this was local integration evidence only; automatic build
integration was added subsequently as described above. Startup to the Airfoils marker was
**524 ms** and NACA 2412 appeared at **592 ms** in that one isolated run; the
project's startup target has not been met or broadly measured.

Evidence is retained at
`.worktrees/release-evidence/terminal-negotiation-20260907/`. This archive records the earlier candidate stage. See the automatic build
section for subsequent delivery work; remaining target acceptance and the other
full-release gates are unfinished.
