# Greptile TREX isolated setup plan

**Goal:** Configure and build the existing Greptile environment for
`sebishogun/aerotui`, without publishing or changing the remote repository.

**Architecture:** Install Bun 1.3.14 and the checksum-pinned native OpenTUI
toolchain in a disposable Linux VM. A clean-environment launcher owns all
application data and recreates approved settings during both build and review.
Use repository fixtures for external integrations; no production services,
accounts, credentials or host display mounts.

**Tech Stack:** Greptile CLI 3.8.0 through mise, Bash, Bun, Python, SQLite,
OpenTUI/SolidJS, stdio MCP.

No setup-script or setup-instruction file is written locally: pipe content to
the Greptile CLI through stdin. Do not commit this plan or any other file.

## Completed preflight

- Remote matches `https://github.com/sebishogun/Aerotui.git`.
- Owner approved mise installation; CLI skill installed; telemetry disabled.
- OAuth completed; repository configuration is editable, empty and inactive.
- Both existing network policies are full access; no saved variables/secrets.
- Open PR query returned an empty array; recheck after build.
- Read installed command help, remote-main dependencies, native download pins,
  CI, Docker, application paths, data initialization and integration fixtures.
- Owner approved the fixture-backed architecture and these variable names:
  `HOME`, `PATH`, `TERM`, `TMPDIR`, `AEROTUI_HOME`.

## Implementation and verification

1. Finish checking runtime entry points, disposable seeds and reset semantics.
   Use the remote checkout's own scripts/pins, not uncommitted local repairs.
2. Select custom build access for package/artifact downloads and no review
   Internet access. No external service credentials or live scientific solvers.
3. Pipe the complete setup script to `environment setup-script set --json
   --no-input`; stop immediately if a configuration save fails.
4. Run one `environment build --follow --json --no-input` with a finite deadline.
   Include dependency/native preparation, compiled CLI readiness, SQLite/UIUC
   and synthetic Vault seed creation, and a bounded PTY smoke. Do not require
   the entire product release suite to establish environment readiness.
5. Collect all actionable setup errors before any rebuild. On a Greptile
   service failure, stop, report its exact text and IDs, and request an email
   to support@greptile.com; retry only after owner confirmation.
6. After build success, pipe instructions covering TUI/CLI/MCP startup and
   readiness, no sign-in, seed/reset, fixture-backed external integrations,
   workflow starting states/outcomes, timeouts and offline review operation.
   Verify the save; stop if it fails.
7. Check final state, network policies, blockers and open PRs. If none are open,
   skip simulations. Otherwise resolve actionable environment blockers together,
   rebuilding only after build-configuration changes.
8. Report using the owner's exact section structure and environment URL.

## Constraints

- Never read dotenv files, credential storage or process-environment values.
- Launcher starts with an empty environment and only the five approved names,
  using non-secret disposable paths and `TERM=xterm-256color`.
- Do not add build-only variables: reviews must work with the launcher alone.
- Never commit, push, open a PR or write to the remote repository.
- No installed solver or fixture establishes scientific qualification.
- Full R0–R12 production-readiness work remains separate and incomplete.

## Configuration checkpoint

- Both network-policy saves succeeded: custom package/artifact domains for
  builds; no outbound review Internet access.
- Setup script saved through stdin; CLI reports `ok: true`, `changed: true`.
  Read-back: 11,828 UTF-8 bytes, SHA-256
  `9fdbf8c5c9079ee22aedf391a577904f8547600c0e23ec95be0a3e398fad063b`.
  Bash syntax validation passed before saving.
- First build dispatched with `environment build --follow --json --no-input`,
  a 2,400-second process deadline, shell `sh_1e47de58600165n5wPHrpvZ6av`.
  Completion is not yet known; do not start a second build while it runs.
- Setup instructions remain unsaved until the successful-build checkpoint.

## Verified completion

- First build `5d6435e5-1771-453a-a75f-55af529fb157` failed only its PTY
  readiness check: Ctrl-C was sent while the chooser overlay still owned
  input. All native/type/assets/support/compile/seed/CLI/MCP/reset checks passed.
  Its complete result and correlation `4715e248-8c5d-4f2b-bb37-5788abf8a25a`
  remain in the shell history.
- Source trace identifies the chooser/global-overlay guard. A local finite
  `1`/Enter → analytical workspace → Ctrl-C probe exits0 and restores termios.
  An initial probe watched a transient status message and timed out; switching
  that readiness assertion to the stable `[analysis]` marker passes. This is
  an environment-harness correction, not a product Ctrl-C repair.
- Both actionable setup issues were corrected together: navigate to a ready
  workspace before Ctrl-C; skip unnecessary apt refreshes and isolate any
  required Debian package operations from Chrome/NodeSource/Tailscale sources.
  The build allowlist was narrowed to the actual Debian/artifact hosts.
- Revised script:13,284bytes, SHA-256
  `796b8d16195c9e469dbccbcc9a26d0fb7e2d352e19becefa559ec524d1b71e30`.
- Second build `a4706ea1-49d0-47be-bfbc-b8dab066efd9` is **READY**; correlation
  `64617388-e8ee-4dc8-8e44-8e59b80b3036`. Every setup check passes, including
  the real PTY shutdown/restoration check. Snapshot completed.
- Setup instructions saved after build success through stdin and read back:
  14,473bytes, SHA-256
  `2aed2239841965d37630c36f665fff2c2252799a9c3d22cb7d908ac1db1082fb`.
- Final state:enabled/active, hasActiveBuild=true,
  activeBuildMatchesConfig=true, needsBuild=false, lastBuildError=null;
  no build/runtime secrets or configured build variables.
- Build network:custom `cdn.sheetjs.com`, `codeload.github.com`,
  `deb.debian.org`, `github.com`, `release-assets.githubusercontent.com`,
  `ziglang.org`, plus Greptile's automatic `registry.npmjs.org` allowance.
  Review network:none.
- Blockers empty. Fresh GitHub open-PR query empty; simulations skipped.
  Telemetry remains false.
- No commit, push, PR, publication or remote repository write. Local Git
  inspection:branch `fix/cfd-outer-join-432`, ahead4,38modified/11untracked,
   nothing staged. Existing production release work remains uncommitted.

## 2026-11-18 authority and refresh

The owner now permits local commits, Greptile review of the actual work and
TREX setup for AeroTUI. This supersedes the earlier no-commit and
disposable-code-only review restrictions, not the no-push/PR/merge/publication
boundary. Keep fixture-backed/offline review, private data, credential
non-disclosure and failed-service retry restrictions.

CLI3.8.0 remains installed and signed in; use its explicit installed binary
without changing global mise activation. Current repository init reports
enabled:false/canManage:true. Latest build log is READY with the historical
12checks; this is not yet proof of current environment activation or of the
uncommitted local code. Metadata-only activation checking is in progress.
No rebuild, configuration change, review or simulation has run in this refresh.

Filtered current metadata confirms TREX enabled/active, hasActiveBuild:true,
activeBuildMatchesConfig:true, needsBuild:false and lastBuildError:null.
Repository automatic-review integration is independently disabled; do not
enable unsolicited PR reviews merely to run the local review command. No open
PRs exist, so simulations are skipped. No rebuild or setup replacement needed.
