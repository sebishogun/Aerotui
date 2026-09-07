# Native Linux application installation

The native installer installs the AeroTUI executable without Bun, Python or a
source checkout. Optional solvers are set up separately from inside AeroTUI.
This implementation is a local release candidate under #425, not an announcement
that the full release or every Linux distribution is qualified.

## Install a reviewed local candidate

Use the executable and SHA-256 supplied with that exact candidate. For example,
replace `CANDIDATE_SHA256` below with its recorded 64-character lowercase digest:

```bash
bash scripts/install-native-linux.sh --version 0.7.2 \
  --artifact /absolute/path/to/aerotui-linux-x64 --sha256 CANDIDATE_SHA256 --plan
bash scripts/install-native-linux.sh --version 0.7.2 \
  --artifact /absolute/path/to/aerotui-linux-x64 --sha256 CANDIDATE_SHA256
```

The second command shows the operation and asks for confirmation. `--yes`
explicitly accepts it for automation. `--prefix /absolute/path` selects another
destination. The default command is `~/.local/bin/aerotui`; the installer prints
a quoted command that also works when the destination contains spaces.

Once an exact release contains the native binaries, this installer and its
`SHA256SUMS`, the download route is:

```bash
bash install-native-linux.sh --version 0.7.2
```

It selects Linux x64 or ARM64 from the running machine and uses the immutable
versioned GitHub release path. Missing or duplicate target checksums, failed
downloads and changed bytes fail before activation. The workflow now prepares
the checksum list after its existing candidate checks; it has not been run or
published for this work. A release without these assets cannot use this route.

Checksums verify byte integrity against the selected release. Signing,
attestations, the canonical release manifest, deterministic archives and package
channels remain separate release requirements. This installer consumes raw
executables, so it does not extract archives or establish archive-extraction
acceptance. Native Linux ARM64, musl distributions, macOS and Windows have not
passed this installer acceptance run. The script explicitly rejects non-Linux
systems. The older `scripts/install.sh` remains a developer/source bootstrap.

## Upgrade, repair, rollback and uninstall

Run the installer again with the intended version or verified local candidate.
The installer stages privately, checks the SHA-256 and ELF target, then runs a
bounded `--version` check in temporary application storage. It activates the
complete release with one atomic symlink replacement. Each release retains its
previous pointer, so rollback metadata changes with the executable. A repeated
install of unchanged verified bytes keeps the current release. Reinstallation
also repairs altered executable bytes, missing execute permission or a missing
command link.

```bash
bash install-native-linux.sh --rollback
bash install-native-linux.sh --uninstall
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

The maintained controls separately cover synthetic 0.7.2-to-0.7.3 upgrades,
version/target mismatch, filesystem ownership, tampering, downloads and
cancellation. The download controls replace the transfer command; they do not
claim a live release-endpoint or TLS acceptance test. See the
[execution record](../roadmap/RELEASE_EXECUTION.md) for hashes and evidence.
