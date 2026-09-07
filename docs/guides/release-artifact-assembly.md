# Local release artifact assembly

The archive builder produces local **candidates**, not publishable releases.
It compiles the selected targets from a clean committed checkout with the pinned
Bun runtime, packages one executable per archive, hashes the stored bytes, and
runs `--version` after extraction when the current host matches the target.
It never uploads, creates a tag, edits a version or dispatches a workflow.

From the repository root, with an existing parent directory and a new output
directory:

```bash
timeout 600s bun run release:build -- \
  --targets bun-linux-x64 \
  --output /tmp/aerotui-release-candidate-a \
  --source-date-epoch 1788307200

timeout 120s bun run release:verify -- \
  --manifest /tmp/aerotui-release-candidate-a/candidate-manifest.json

# Explicitly execute the archive's verified executable again on its native host.
timeout 120s bun run release:verify -- \
  --manifest /tmp/aerotui-release-candidate-a/candidate-manifest.json --native
```

Repeat the build with a different output directory and the same source commit,
Bun runtime and epoch to compare archive, provenance and candidate-manifest
bytes. `SOURCE_DATE_EPOCH` may supply the epoch instead of the flag. Existing
output directories are refused; failed builds retain `.incomplete`, and public
verification rejects any directory with that marker even if metadata was already
written. The owned build directory is removed.

Targets are `bun-linux-x64`, `bun-linux-arm64`, `bun-windows-x64`,
`bun-darwin-x64` and `bun-darwin-arm64`. Pass a comma-separated selection.
Cross-compilation does not produce native execution evidence for another host.
Native OpenTUI preparation and platform SDK requirements still apply.

## Files and format

For each selected target, output includes:

- `aerotui-VERSION-TARGET.tar.gz` for Linux/macOS or `.zip` for Windows.
- `aerotui-VERSION-TARGET.provenance.json`, recording the source identifier,
  executable/archive digests, epoch and compression runtime. Its declared scope
  is **archive assembly**; it is not a signed build attestation or proof of an
  independent frozen source build.
- `candidate-manifest.json`, with target identity, executable/archive digests,
  sizes, exact versioned download locations and any native version receipt.
- `SHA256SUMS`, covering these distributable candidate files.

Build logs are diagnostic files and may contain local paths. They are excluded
from checksums and reproducibility comparisons; do not upload an output directory
with a wildcard. The download URLs describe the intended versioned asset names;
their presence does not mean those assets have been published or fetched.

Archives contain exactly `aerotui` or `aerotui.exe`, a regular file with mode
0755. USTAR owner/group IDs are zero and names are empty. Gzip has no filename or
wall-clock timestamp. ZIP uses UTC-derived DOS dates (two-second precision),
fixed permissions, no extra fields and no comments. The epoch is restricted to
the common USTAR/ZIP date range. Compression is deterministic for the recorded
runtime; a different compression implementation requires renewed comparison.

The bounded reader accepts only this canonical single-file format. It validates
headers, sizes, paths, entry types, CRCs and trailer metadata, rejects symlinks
as local input files, and returns bytes without extracting archive-supplied paths
to disk. Native execution uses a private directory, a matching OS/architecture,
bounded output/time, process-tree cleanup and isolated application/XDG paths;
the real `HOME` is preserved. Default verification never executes an artifact.

## Remaining release requirements

`release-manifest.json` is reserved for the complete five-target matrix with
native version evidence, SPDX SBOMs and provenance. The builder deliberately
does not emit it yet: pinned Syft generation and its provenance, trusted native
runner receipt collection, final manifest assembly, signatures/notarization,
and channel rendering are unfinished. SBOM fields remain null and signature
states remain missing. Supplying a signature file records it as unverified;
the schema refuses an invented successful signing state.

`release:verify --require-release` rejects host-only candidates.
`release:verify --require-signed` also rejects missing or unverified signing.
Neither JSON parsing nor matching hashes authenticates a runner's claims. A
fixture manifest is test data, never release evidence. Full native smoke,
independent source rebuild, scientific, security and student gates remain
separate requirements in the [release roadmap](../roadmap/RELEASE_ROADMAP.md).

The [Linux installer](native-linux-installation.md) currently consumes raw
executables. Archive/manifest consumption and the other package channels are the
next integration work under #425; this builder does not silently change that
installer's existing contract.

Format references: [GNU tar format](https://www.gnu.org/software/tar/manual/html_node/Standard.html),
[PKWARE APPNOTE](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT),
[RFC 1952](https://www.rfc-editor.org/rfc/rfc1952).
