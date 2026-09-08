# Native Windows application installer candidate

`scripts/install.ps1` implements per-user installation from an exact release
manifest and Windows x64 ZIP. The application needs no Bun, Python, source
checkout, administrator elevation or separately installed PowerShell 7. The
script targets x64 Windows PowerShell 5.1 with .NET Framework 4.8, and PowerShell 7,
on a local NTFS drive. It does not install optional solvers or change PATH,
shell profiles, execution policy, registry settings or Windows features.

This implementation is under **#425 / Task 35**. Its artifact verification runs
on Linux PowerShell and its helper compiles against .NET Framework 4.8 reference
assemblies. **Actual Windows installation, process cleanup, PowerShell 5.1 runtime,
NTFS behavior and signing acceptance are still pending.** No Windows student
release is announced by those checks.

## Reviewed local candidate

Use a reviewed script and the manifest/ZIP supplied together. From a PowerShell
session in which the script is permitted by the institution's policy:

```powershell
.\install.ps1 -Version 0.7.2 `
  -Manifest C:\candidate\candidate-manifest.json `
  -Archive C:\candidate\aerotui-0.7.2-windows-x64.zip -Plan

.\install.ps1 -Version 0.7.2 `
  -Manifest C:\candidate\candidate-manifest.json `
  -Archive C:\candidate\aerotui-0.7.2-windows-x64.zip
```

The second command asks for confirmation; `-Yes` accepts the displayed operation
for automation. `-Prefix 'C:\Users\student\AppData\Local\Programs\AeroTUI'`
selects another private destination. The default is
`%LOCALAPPDATA%\Programs\AeroTUI\bin\aerotui.exe`. The installer prints a quoted
PowerShell launch command. UNC/device/stream paths, links/junctions and ambiguous
Windows path components are refused. The prefix currently has a 140-character
limit so managed paths also fit Windows PowerShell's legacy path limit.

After a complete release publishes immutable assets, the download route is:

```powershell
.\install.ps1 -Version 0.7.2
```

It requires a full release manifest and refuses remote candidates. No matching
full release was published by this work. A local reviewed manifest can select a
candidate and download its exact ZIP when `-Archive` is omitted. HTTPS redirects,
download size and elapsed time are bounded. TLS 1.2 and normal certificate
verification apply to the private HTTP client.

## Repair, rollback and uninstall

Re-run installation with the intended reviewed candidate to repair the current
executable or its retained metadata. A repeated install of verified identical
bytes preserves the current executable. New bytes are staged and checked before
activation. A running program can prevent replacement on Windows: close AeroTUI
and retry when the installer reports that failure.

```powershell
.\install.ps1 -Rollback
.\install.ps1 -Uninstall
```

Use the original `-Prefix` when a custom destination was selected. A successful
replacement retains the prior verified executable. Rollback verifies and runs
the retained copy's version probe before activation; a damaged rollback copy is
refused. Repairing a damaged current executable preserves an existing rollback
copy. This implements one previous executable, with original release metadata
retained by SHA-256. Package-manager channels own their separate update lifecycle.

Uninstall removes the managed application and empty installation directories,
preserving student data, settings and optional solvers. `PREFIX\runtime` is
reserved for installer-owned files; do not put student work there. A process lock
prevents overlapping installers. After power loss or forced termination, confirm
that no installer remains active before removing only `PREFIX\runtime\.lock`.
Normal error paths remove their private staging directory and release their lock.

## Verification and implementation

Artifact-only verification can run on any supported PowerShell host. It never
executes the Windows binary or installs an application:

```powershell
.\install.ps1 -VerifyOnly -Version 0.7.2 `
  -Manifest C:\candidate\candidate-manifest.json `
  -Archive C:\candidate\aerotui-0.7.2-windows-x64.zip
```

The verifier rejects duplicate JSON keys, malformed claims, mutable URLs and
wrong targets. It checks the archive digest before reading members, requires
exact single-file ZIP header/directory metadata, validates deflate boundaries
and size, then checks CRC, executable digest and PE x64 executable identity.
There is no general ZIP extraction to disk. RFC 1951 stored/fixed/dynamic blocks
are accepted with canonical member metadata; archive generation still uses the
release builder's deterministic level-9 compression. Extra compressed streams,
trailing bytes and over-expansion are rejected.

The installer creates private Windows ACLs and uses regular executable files,
so student accounts do not need symlink privileges. Replacement uses
[.NET File.Replace](https://learn.microsoft.com/en-us/dotnet/api/system.io.file.replace)
with an optional previous-file backup. The native probe starts suspended, is
assigned to a kill-on-close [Windows job](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects),
then resumes with only its three standard handles inherited. It has bounded
output/time and settles the job after parent exit. These Windows API paths still
need native acceptance; compilation alone is not that evidence.

Maintained C# 5 sources and the PowerShell wrapper live under
`scripts/release/windows-installer/`. Generate the one-file script with
`python3 scripts/release/render-windows-installer.py`; `--check` rejects stale
embedded code. The helper's namespace includes a source digest so repeating an
updated script in the same PowerShell session cannot silently reuse older code.

`scripts/ci/check-windows-installer.py` acquires checksum-pinned PowerShell 7.4.19
for Linux x64, verifies any cached archive, executes the maintained controls,
and removes its private tool/data tree. Its optional dedicated archive cache
avoids repeated downloads. These CI checks are labelled as Linux verification,
not native Windows acceptance.

## Remaining native acceptance

Run the exact final script/artifacts on Windows PowerShell 5.1/.NET 4.8 and
PowerShell 7, on a clean non-admin Windows x64 account and local NTFS volume:

- Install, replace, repeat install, repair damaged binary/cache, rollback and
  uninstall while preserving a saved student-data sentinel; verify the installed
  program's version and bundled catalogue search outside the source checkout.
- Exercise spaces/apostrophes in paths, existing foreign commands, ownership/ACL
  conflicts, reparse points, file locks, simultaneous installers, cancellation,
  interrupted downloads, hung probes and a parent that exits before its child.
- Confirm all job children/readers and staging/locks are gone after success,
  failure and cancellation. Check behavior after power loss separately.
- Accept actual published-version data migrations and the signed script/binary,
  SmartScreen, quarantine and institutional execution-policy behavior before
  recommending this route to students. Do not work around institution policy.

Signing, signature trust, complete native dependency/license review, immutable
public assets and package feeds remain separate release gates. A checksum proves
integrity against the selected manifest, not a publisher's identity or CFD accuracy.
