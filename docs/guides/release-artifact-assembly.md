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
Bun runtime and epoch to compare archive, inventory, SPDX, provenance and candidate-manifest
bytes. `SOURCE_DATE_EPOCH` may supply the epoch instead of the flag. Existing
output directories are refused; failed builds retain `.incomplete`, and public
verification rejects any directory with that marker even if metadata was already
written. The owned build directory is removed.

Targets are `bun-linux-x64`, `bun-linux-arm64`, `bun-windows-x64`,
`bun-darwin-x64` and `bun-darwin-arm64`. Pass a comma-separated selection.
Cross-compilation does not produce native execution evidence for another host.
Native OpenTUI preparation and platform SDK requirements still apply.

The builder acquires the pinned Syft 1.54.0 scanner for its host. To reuse a
previously acquired tool or build offline, pass either `--syft /path/to/syft`
(`syft.exe` on Windows) or `--syft-archive /path/to/pinned-archive`. The options
are mutually exclusive; exact pinned size/digest checks still apply. Automatic
acquisition writes only within the supplied output directory, follows bounded
HTTPS redirects to GitHub asset hosts, verifies the archive, and reads the one
expected executable member into memory. Archive paths are never extracted to
disk. Temporary scanner files are removed with the owned build directory.

## Files and format

For each selected target, output includes:

- `aerotui-VERSION-TARGET.tar.gz` for Linux/macOS or `.zip` for Windows.
- `aerotui-VERSION-TARGET.build-inputs.json`, the canonical contributing-input
  inventory, including embedded native library sizes, offsets and digests.
- `aerotui-VERSION-TARGET.spdx.json`, the normalized SPDX 2.3 dependency report.
- `aerotui-VERSION-TARGET.provenance.json`, recording the source identifier,
  executable/archive digests, epoch, compression runtime, scanner host/version/
  digest, configuration digest, inventory digest and SPDX digest. Its declared scope
  is **archive assembly**; it is not a signed build attestation or proof of an
  independent frozen source build.
- `candidate-manifest.json`, with target identity, executable/archive digests,
  sizes, exact versioned download locations and any native version receipt.
- `SHA256SUMS`, covering these distributable candidate files.

Build logs, `.metafile.json` and `.syft-diagnostic.json` files are diagnostics and
may contain local paths or volatile metadata. They are excluded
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
The public CLI also checks that `SHA256SUMS` exactly covers the named manifest
and its assets, rejecting missing, duplicate, changed and extra entries.

## Compiled dependency inventory (#428)

The executable alone is not enough input for the dependency scanner: pinned
Syft 1.51.0 found no software dependency packages in the actual Linux executable.
The build script can now retain the contributing Bun input graph:

```sh
bun run scripts/build.ts --target bun-linux-x64 \
  --outfile /path/to/new-output/aerotui \
  --build-inputs /path/to/new-output/build-inputs.json
```

Create the output parent directory first. Inventory and diagnostic files must
not already exist. The normalized inventory binds source-input hashes, selected
package manifests and verified embedded OpenTUI libraries to the executable
digest. It excludes dependencies that contribute no output bytes. Paths must
stay within the source root and contain no symlink components, so dependency
symlinks from experimental snapshots are unsuitable for this release evidence.
The adjacent `.metafile.json` is a diagnostic and may contain local paths.

`scripts/release/generate-sbom.ts` provides the `generateSbom` module API. It
requires the inventory, unchanged source tree, executable bytes, archive/source
context and an explicitly supplied Syft executable. The maintained builder now
supplies these automatically. Scanner archive and executable pins cover Linux
x64/ARM64, macOS x64/ARM64 and Windows x64. All five archives have passed extraction
and digest comparison; execution acceptance so far covers Linux x64. Inventorying
another artifact target is not native execution acceptance of that target.
The generator checks the Syft
binary's exact size, SHA-256 and reported version before using it in a private
directory with bounded execution. Its explicit configuration disables update
checks and remote license searches.

The scanner receives the executable and only the selected package manifests.
The normalizer rejects missing package identities, unexpected files, changed
digests and invalid SPDX identifiers. It adds the Bun compiler/runtime version
and verified embedded OpenTUI identities, binds archive and source context,
fixes the timestamp to `SOURCE_DATE_EPOCH`, and validates against the unmodified
official SPDX 2.3 JSON schema. Provenance records the pinned scanner, config,
canonical input inventory and final document digests. Raw scans retain volatile
metadata and belong with local diagnostics rather than reproducible assets.
The public verifier validates the official schema and checks application/source/
target identities, package and file coverage, native library byte slices, SPDX
relationships and scanner/configuration/inventory provenance. Build-input schema
version 2 adds native byte positions; the earlier version-1 prototype is not
accepted as the new release inventory.

The initial Linux prototype records **2,412 contributing files, 18 package instances and
two embedded OpenTUI libraries**; its executable hash matches the earlier native
candidate. Two scans produce identical normalized SPDX documents: **22 packages**
(the 18 package identities, AeroTUI, Bun and two libraries) and **19 file records**
(the executable and 18 manifests). Manifest records describe build inputs, not
additional files shipped in the single-executable archive.

The integrated builder is accepted locally on clean commit `fce81de8`: two Linux
x64 builds (automatic scanner acquisition and reuse of its pinned archive)
produce identical archives, inventories, SPDX reports, provenance, manifests and
checksums. Both native version checks and a separate public verifier pass. The
new archived executable also passes version/catalogue acceptance in clean Debian
without Bun or network. Five malformed candidate directories are rejected through
the public CLI. These builds share a checkout/dependency tree; they do not replace
the independent frozen source rebuild or other native-host gates. Exact receipts
and hashes are in the [execution log](../roadmap/RELEASE_EXECUTION.md).

This is a **compiled-input inventory**, with native transitive dependencies and
compiler external-import records explicitly unreviewed. SPDX schema validity
does not establish complete runtime coverage, license clearance or provenance
authenticity. The public builder now emits bound inventory and SPDX assets;
native runtime dependency review remains an explicit release blocker even when
both are present. Do not use the report to satisfy the final security gate.

## Remaining release requirements

`release-manifest.json` is reserved for the complete five-target matrix with
native version evidence, SPDX SBOMs and provenance. The builder deliberately
does not emit it yet: reviewing native runtime coverage, trusted native runner receipt collection,
final manifest assembly, signatures/notarization and full channel acceptance are
unfinished. Signature states remain missing. Supplying a signature file records it as unverified;
the schema refuses an invented successful signing state.

`release:verify --require-release` rejects host-only candidates.
`release:verify --require-signed` also rejects missing or unverified signing.
Neither JSON parsing nor matching hashes authenticates a runner's claims. A
fixture manifest is test data, never release evidence. Full native smoke,
independent source rebuild, scientific, security and student gates remain
separate requirements in the [release roadmap](../roadmap/RELEASE_ROADMAP.md).

The main [Linux installer](native-linux-installation.md) now consumes the exact
manifest/archive and preserves upgrade, repair, rollback and uninstall behavior.
The older raw-executable installer remains available for earlier candidates.
[Package channel tooling](package-channels.md) renders all six channel definitions
and builds local DEB/RPM candidates from these verified archive bytes. Native
Linux x64 acceptance passes in Debian and Fedora; other channel/platform tests,
PowerShell and macOS standalone installers remain open under #425.

Format references: [GNU tar format](https://www.gnu.org/software/tar/manual/html_node/Standard.html),
[PKWARE APPNOTE](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT),
[RFC 1952](https://www.rfc-editor.org/rfc/rfc1952).
