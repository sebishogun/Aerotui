# Native Linux and macOS application installation

The native installer installs the AeroTUI executable without Bun, Python or a
source checkout. Optional solvers are set up separately from inside AeroTUI.
This implementation is a local release candidate under #425, not an announcement
that the full release or every platform is qualified. Clean Linux x64 installation
has been exercised; macOS implementation and compatibility checks still require
acceptance on real Intel and Apple Silicon Macs.

## Install a reviewed local candidate

Use the manifest and archive supplied together with the reviewed candidate:

```bash
bash scripts/install.sh --version 0.7.2 \
  --manifest /absolute/path/to/candidate-manifest.json \
  --archive /absolute/path/to/aerotui-0.7.2-linux-x64.tar.gz --plan
bash scripts/install.sh --version 0.7.2 \
  --manifest /absolute/path/to/candidate-manifest.json \
  --archive /absolute/path/to/aerotui-0.7.2-linux-x64.tar.gz
```

The second command displays the operation and asks for confirmation. `--yes`
accepts it for automation. `--prefix /absolute/path` selects another destination;
otherwise the command is `~/.local/bin/aerotui`. A quoted launch command handles
spaces in the destination. No shell profile is edited.

Once an exact release contains all verified assets and `release-manifest.json`,
the download route is:

```bash
bash install.sh --version 0.7.2
```

This route requires a full release manifest at the immutable GitHub version URL;
a remotely supplied candidate is rejected. No matching release has been published
by this work. A local manifest can instead select a reviewed candidate and, if
`--archive` is omitted, download its exact versioned archive URL.

The installer uses standard Linux utilities, including Bash, awk, gzip, GNU
coreutils and curl for downloads. It parses bounded JSON without Bun, Python or
jq, rejects duplicate fields/targets and checks version, architecture, asset URLs
and evidence relationships. After verifying the archive size and SHA-256, it
checks the complete canonical USTAR header and zero padding and copies only the
expected executable payload into a private path. It never extracts a member path
to disk. The executable size, digest, native target and version must also
match before activation. Downloads, decompression and probes have time and size
limits. About 400 MiB of temporary space is used for the current candidate, in
addition to retained installed versions.

Checksums establish integrity against the selected manifest. They do not establish
signature trust or complete SPDX/native-dependency review. Those publication gates
remain open. Linux x64 clean Debian acceptance is recorded below; Linux ARM64,
musl distributions, macOS and Windows still need native acceptance. The shell
installer now implements macOS x64/ARM64 target selection and Mach-O verification,
BSD metadata/atomic renames, and bounded process cleanup without GNU timeout.
It uses macOS `shasum` and supports Bash 3.2. For a reviewed Mac candidate, use
the matching `aerotui-VERSION-darwin-x64.tar.gz` or
`aerotui-VERSION-darwin-arm64.tar.gz` with its manifest and the same flags above.
Do not bypass macOS security prompts or disable Gatekeeper; signing, notarization
and quarantine behavior still require native acceptance before student release.
The [PowerShell installer](native-windows-installation.md) is implemented;
its native Windows acceptance remains Task 35 work.
All six [package channels](package-channels.md) now render from the
manifest; local DEB/RPM candidates pass Linux x64 package-manager acceptance,
while native acceptance of the other package channels remains open.

The older `scripts/install-native-linux.sh` remains available for existing raw
executable candidates (`--artifact FILE --sha256 HASH`). Both installers use the
same managed runtime layout; existing installations retain their rollback chain.
The main `scripts/install.sh` no longer builds source or installs optional engines.

## Upgrade, repair, rollback and uninstall

Run the installer again with the intended version or verified local candidate.
The installer stages privately, checks the SHA-256 and ELF/Mach-O target, then runs a
bounded `--version` check in temporary application storage. It activates the
complete release with one atomic symlink replacement. Each release retains its
previous pointer, so rollback metadata changes with the executable. A repeated
install of unchanged verified bytes keeps the current release. Reinstallation
also repairs altered executable bytes, missing execute permission or a missing
command link.

```bash
bash install.sh --rollback
bash install.sh --uninstall
```

Use the same `--prefix` when one was chosen for installation. Rollback verifies
the previous executable before activating it. A corrupted previous executable
is refused; reinstall its reviewed original artifact instead. Uninstall removes
the app-owned runtime and command link. It preserves student data, settings,
optional dependencies and shell profiles. Do not store student work inside
`PREFIX/lib/aerotui-runtime`, which is reserved for installer-owned files.

Downloads and version checks are bounded. A failed check preserves the current
installation and cleans its staging directory. An interrupted installer settles
its owned download process and releases its lock. A power loss or uncatchable
kill can leave a lock: verify that no installer is active before removing only
`PREFIX/lib/aerotui-runtime/.lock`, then rerun the intended operation. Automatic
lock stealing is intentionally absent.

## Recorded acceptance

The clean Debian bookworm x64 run used a non-root user, an executable temporary
filesystem, no network, no Bun, no checkout and no optional solvers. Two actual
development executables, both version 0.7.2, exercised installation, byte
replacement, rollback, repeat installation, checksum rejection, repair and
uninstall with a saved student-data sentinel preserved. The installed current
executable also initialized and searched the bundled airfoil catalogue. This
is not a published-version database migration test or a desktop visual test.

The archive installer passed the same clean Debian lifecycle using two real
0.7.2 archive candidates, including bundled catalogue search and saved student
data. Neither run is a published-version migration or scientific CFD qualification.

On November16, a separate Linux x64 host check uses the actual published0.7.2
executable, verified against GitHub's asset digest, and the current development
candidate. Distinct-byte installation/replacement, rollback, repair and uninstall
pass. The published executable also creates an actual six-file Vault fixture;
the installed new candidate and then the rolled-back published binary reopen,
list and export it with identical metadata, points, notes, tags and CSV. All six
Vault files stay byte-identical and survive uninstall.

That check uses an explicit private Vault path, synthetic serialization data and
two executables reporting the same0.7.2 version. It does not accept default-path,
SQLite/config or saved-CFD migrations, semantic-version upgrades, all student
workflows, clean-distro archive routes or other native platforms. See the
November16 execution record and `published-upgrade-20261116-qwsvoh2g` evidence.

A later November16 check exercises the actual default-path CLI copy from a
published cwd Vault into a private HOME/.aerotui/workspace and reopening through
MCP. Legacy source files stay unchanged, and existing default or explicit
destinations are preserved. Separate published/current MCP checks preserve
resolved TOML settings and controlled student fixtures while the actual
published schema2 database gains the bundled catalogue. A second launch respects
an intentionally deleted catalogue entry; the published reader can reopen that
tested state. These checks do not accept TUI migration, actual key dispatch,
every schema/semantic-version path, interruption recovery or other platforms.
Evidence: `published-storage-20261116-agqt87h_` in the execution record.

The maintained controls separately cover synthetic 0.7.2-to-0.7.3 upgrades,
version/target mismatch, filesystem ownership, tampering, downloads and
cancellation. The download controls replace the transfer command; they do not
claim a live release-endpoint or TLS acceptance test. See the
[execution record](../roadmap/RELEASE_EXECUTION.md) for hashes and evidence.

`scripts/ci/test-macos-installer.py` runs macOS command-contract controls on
Linux, including an actual Bash 3.2.57 run. BSD command adapters and synthetic
Mach-O version probes are explicitly mocked. Those checks establish shell and
command compatibility, not native Mac execution, filesystem or signing acceptance.
