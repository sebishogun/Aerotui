# Package channel preparation

The release worktree generates Homebrew, WinGet, Scoop, AUR, DEB and RPM inputs
from the canonical release manifest. These are local review/candidate outputs;
no package feed or public release was published by this implementation.

## Render channel definitions

On the release development machine:

```bash
bun run packages:render -- --manifest /absolute/path/to/release-manifest.json \
  --output /absolute/path/to/new-package-inputs
```

The command requires a structurally valid full five-target release manifest.
It rejects candidate-only/incomplete manifests, duplicate targets, mismatched
versions/architectures, mutable URLs and invalid digests. Template values come
from that manifest, while the project license comes from the release checkout.
Target ordering does not affect the generated files. The destination must be new;
linked parent directories and existing output directories are refused.

| Channel | Generated inputs | Artifact selection |
|---|---|---|
| Homebrew project tap | `homebrew/aerotui.rb` | macOS/Linux, ARM64/x64 |
| WinGet | Three `winget/AeroTUI.AeroTUI*.yaml` files together | Windows x64 ZIP, portable `aerotui` command |
| Scoop | `scoop/aerotui.json` | Windows x64 ZIP and `aerotui.exe` shim |
| AUR `aerotui-bin` | `aur/PKGBUILD` and `aur/LICENSE` | Linux x64/ARM64 archives |
| DEB/RPM | `nfpm/linux-x64.yaml`, `nfpm/linux-arm64.yaml` | Verified Linux executable payloads |

Archive versions, URLs and hashes match the manifest in every channel. Binary
packages never rebuild AeroTUI from source. AUR disables stripping and debug
splitting so the embedded Bun/native payload remains intact, and checks the
extracted executable hash before copying it. Each package manager owns upgrades
and removal; these definitions add no app self-update hooks, shell profile edits,
services or optional solver dependencies. The Homebrew formula is for a project
tap, not a Homebrew core submission.

Use one installation channel at a time. When switching from the standalone
installer, remove its managed installation first with `install.sh --uninstall`
using the original prefix; this preserves student files. Otherwise an older
command earlier on PATH can still be selected. Published-version database
migration and downgrade acceptance remain separate release requirements.

`package-inputs.json` records the normalized manifest hash, license hash, exact
artifact pins, nFPM tool pin and remaining release gates. Rendering does not fetch
the artifacts, authenticate signatures or prove native installation. Its
`publicationReady` field remains false. The synthetic manifest in the test
fixtures exercises schema/parity only and must never be published.

## Build local DEB/RPM candidates

Use a reviewed archive candidate or full release asset directory containing its
manifest, checksum list and referenced evidence:

```bash
bun run packages:build -- --manifest /absolute/path/to/candidate-manifest.json \
  --target bun-linux-x64 --nfpm /absolute/path/to/verified/nfpm \
  --output /absolute/path/to/new-package-candidates
```

The current builder host is Linux x64. It can select Linux x64 or ARM64 package
payloads; selecting ARM64 does not establish native ARM64 runtime acceptance.
The nFPM version, official archive digest and executable digest/size are pinned
in [render-packages.ts](../../scripts/release/render-packages.ts). An unpinned
packager is rejected before execution, and the verified tool bytes are copied
into private storage before use. No signing credentials are passed to it.

The builder first verifies all referenced candidate assets, checksums and
SPDX/inventory/provenance bindings. It then validates the selected archive and
ELF payload, writes the exact executable into private staging, and packages it
with fixed file modes, root ownership and the manifest source timestamp. The
source checkout and Bun are build-machine tools, not student prerequisites.

The output contains `.deb`, `.rpm`, `package-provenance.json`, their `SHA256SUMS`
and bounded packager logs. Private staging/tool files are removed. Failed or
cancelled assembly retains an `.incomplete` marker and cannot be treated as a
finished package candidate. Output directories are never silently reused.

## Acceptance and remaining gates

The maintained parity tests check all six channels, malformed metadata, file
preservation and payload staging. WinGet and Scoop definitions are checked
against pinned official schemas. Ruby syntax and `makepkg --printsrcinfo` also
check the generated Homebrew/AUR definitions; these are not native channel
installation tests.

The local DEB/RPM acceptance driver runs only in explicitly selected disposable
containers. It uses actual package managers for installation, replacement,
reinstallation, recovery to retained package bytes and removal, then checks
non-root version/catalogue access and preserved student data. Detailed results,
image identities and failure/correction history are in the
[execution record](../roadmap/RELEASE_EXECUTION.md).

Before publication, complete native Homebrew/WinGet/Scoop/AUR and ARM64 acceptance,
native acceptance of the macOS/Windows standalone installers, the full native runtime dependency and
third-party license review, signing/notarization, immutable public assets and
feed/publisher authorization. The current Linux dependency declaration covers
the observed executable glibc imports; it does not close transitive native review.
Full CFD qualification and actual student acceptance remain separate release gates.

Format references: [Homebrew formula configuration](https://docs.brew.sh/Formula-Cookbook#handling-different-system-configurations),
[WinGet manifests](https://learn.microsoft.com/en-us/windows/package-manager/package/manifest),
[Scoop manifests](https://github.com/ScoopInstaller/Scoop/wiki/App-Manifests),
[PKGBUILD](https://man.archlinux.org/man/PKGBUILD.5.en), and
[nFPM configuration](https://nfpm.goreleaser.com/docs/configuration/).
Vendored schema commits, byte hashes and upstream licenses are retained in
[package-schemas](../../scripts/release/package-schemas/NOTICE.md).
