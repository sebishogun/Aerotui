# Safe Dependency Installer — Design & Supply-Chain Audit

**Status:** design (no installer code to be written/run until this is approved)
**Date:** 2026-06-20
**Context:** the *Atomic Arch* AUR supply-chain campaign (disclosed 2026-06-11/12)
hijacked ~1,500–1,579 **orphaned** AUR packages, injecting `npm install
atomic-lockfile` / `js-digest` (a Rust credential-stealer + eBPF rootkit) into
their build scripts. AeroTUI offers to install external tooling (OpenVSP, XFOIL,
bun, Ollama, Docker), so its installer is itself supply-chain attack surface.

---

## 1. Audit results (triple-checked 2026-06-20)

Every dependency AeroTUI references or installs was checked: orphan status (the
attack vector), modification date vs. the campaign window, and PKGBUILD/lockfile
IOC scan (`atomic-lockfile`, `js-digest`, `npm`/`node`, `.install` hooks,
`curl|bash`, `eval`, `base64`, eBPF).

| Dependency | Type | Orphaned? | Last modified | Source | IOCs |
|---|---|---|---|---|---|
| 198-package JS tree | bun/npm | n/a | `bun.lock`-pinned | npm registry | **none** |
| `openvsp` | AUR | No — `rpx` since 2019 (4 votes) | 2026-03-30 (before campaign) | OpenVSP GitHub tag, sha256-pinned | **none** |
| `openvsp-bin` | AUR | No — `rpx` since 2025 | 2025-08-29 (before) | openvsp.org `.deb` + Arch-archive libxml2, both sha256-pinned | **none** |
| `cminpack` | AUR | No — `xantares` since 2011 (8 votes) | 2024-09-13 (before) | github.com/devernay/cminpack, sha256-pinned | **none** |

**Conclusion:** none of AeroTUI's dependencies were touched by Atomic Arch. The
attack hit *orphaned* packages adopted *during* the campaign; all of ours have
active long-term maintainers and were last modified months earlier, with clean,
integrity-pinned, official sources. The JS tree is lockfile-pinned and free of
the IOC packages at every depth.

**Caveat:** a static audit cannot prove a maintainer account won't be compromised
in a *future* update. The defense is to **re-verify at install time, every time**
(§4), not to trust a one-time green check.

---

## 2. Issues found in the current install paths (to fix)

| # | Where | Problem |
|---|---|---|
| I1 | `installer.ts` (`yay/paru -S --noconfirm openvsp-bin`); `install.sh` lines ~101/103/175/177/181/228 | **`--noconfirm`** — installs AUR/system packages with **no PKGBUILD review** and no user confirmation. The exact pattern that makes AUR compromise dangerous. |
| I2 | `install.sh` ~191/193 | OpenVSP `.deb` downloaded from `github.com/OpenVSP/OpenVSP/releases/download/...` — **OpenVSP has 0 GitHub releases** (binaries live on openvsp.org). URL 404s → broken, and there is **no hash check**. |
| I3 | `install.sh` (XFOIL `.tgz`, OpenVSP source `.tar.gz`, OpenVSP `.deb`) | Downloads with **no sha256 verification** before use / `sudo dpkg -i`. |
| I4 | `install.sh` :74 (`curl …bun.sh/install | bash`), :353 (`curl …ollama.com/install.sh | sh`) | Vendor `curl | bash` auto-run — trusts the vendor wholesale, unpinned. |
| I5 | `installer.ts` pip | Installs **local build artifacts** only (`pip install <localdir>`) — *no* PyPI risk. ✅ (documented as safe, no change needed) |
| — | `docker.ts` `getInstallInstructions()` | `curl|sh` appears only in a **displayed suggestion string**, not executed. ✅ |

---

## 3. Principles

1. **Official source first.** Prefer the project's own distribution (openvsp.org,
   MIT XFOIL, GitHub release for a *signed* project) over community repackages.
   AeroTUI can replicate what `openvsp-bin` does — fetch the official openvsp.org
   `.deb` + Arch's libxml2 — in our *own* audited code, so the AUR isn't needed
   for the GUI at all.
2. **Pin & verify every download.** Every asset has a known **sha256** in a
   checked-in manifest. Download over HTTPS → verify size → verify sha256 →
   *only then* extract/run. A mismatch aborts loudly.
3. **No silent installs.** Every install is **explicitly confirmed by the user**,
   who is first shown: the exact source URL, the sha256, the install location, and
   what (if anything) will run with elevated privileges. Never `--noconfirm` an
   unreviewed PKGBUILD.
4. **Verify-at-install-time.** For any AUR path, re-fetch and re-scan the PKGBUILD
   on every install (§4) — defends against future maintainer compromise.
5. **Least privilege.** No `sudo` unless unavoidable; when required, say exactly
   why and run the single command in the foreground. Prefer per-user installs
   under `~/.local/share/aerotui/…` that need no root.
6. **No `curl | bash`.** Download the script to a file, show/hash it, confirm,
   then run — or avoid it (install bun/Ollama via the package manager or a pinned
   release artifact).

---

## 4. Design

### 4.1 Source manifest (`src/integrations/deps/manifest.ts`)
A checked-in, code-reviewed table — the single source of truth:

```ts
interface Asset {
  tool: "openvsp" | "xfoil";
  os: "linux" | "macos" | "windows";
  arch: "x64" | "arm64";
  version: string;
  url: string;          // HTTPS, official host
  sha256: string;       // pinned; updates go through PR review
  kind: "zip" | "deb" | "tgz";
  guiRelPath: string;   // where `vsp`/`xfoil` sits inside the archive
  extraLibs?: Asset[];  // e.g. Arch libxml2 for the Ubuntu .deb on non-Debian
}
```

Hash provenance (be honest about this): OpenVSP does not publish official
checksums. Options, in order of preference — (a) maintainer computes the sha256
once, commits it to the manifest via PR (human-in-the-loop); (b) Trust-On-First-
Use: first install records the hash and warns it's unverified; subsequent
installs enforce it. **Never** invent a hash or skip the check.

### 4.2 Per-platform dispatch
- **Windows x64** → official `OpenVSP-<v>-win64-Python3.x.zip` → extract → `vsp.exe`.
- **macOS x64/arm64** → official `…-macos-…-Python3.x.zip` → extract → `vsp`.
- **Debian/Ubuntu** → official `…-Ubuntu-24.04_amd64.deb` → `ar x` + untar → place `vsp` + libs (no `dpkg`/root needed for a per-user install).
- **Arch** → same as Debian (extract the official `.deb`) **plus** Arch's own
  `libxml2.so.2` from `archive.archlinux.org` (both manifest-pinned) — exactly
  what `openvsp-bin` does, but in our code, so no third-party PKGBUILD is trusted.
- **AUR (opt-in fallback only)** → §4.4.

### 4.3 Download → verify → extract pipeline (`installer/download.ts`)
```
for each asset:
  assert url starts with https:// and host ∈ {openvsp.org, archive.archlinux.org, web.mit.edu, github.com/OpenVSP}
  stream download → temp file, reporting bytes/total to the UI (progress)
  assert bytes == Content-Length (if present)
  computed = sha256(tempfile);  assert computed == asset.sha256   // else ABORT, delete
  extract into ~/.local/share/aerotui/openvsp/<version>/  (never overwrite system files)
record an install receipt (json: tool, version, url, sha256, installedAt, paths)
```
The receipt is the "track the downloads" ledger — what was fetched, from where,
which hash, when, and where it landed. Shown in the VSP tab + removable.

### 4.4 AUR safety gate (only if the user explicitly chooses AUR)
```
pkgbuild = fetch https://aur.archlinux.org/cgit/aur.git/plain/PKGBUILD?h=<pkg>
srcinfo  = fetch …/.SRCINFO?h=<pkg>
ABORT unless ALL hold:
  • package has a Maintainer (not orphaned)              // Atomic Arch vector
  • every source= host ∈ trusted allowlist
  • every checksum present and != 'SKIP'                 // integrity-pinned
  • no `install=` hook in .SRCINFO
  • IOC scan passes: no atomic-lockfile / js-digest / npm|node|yarn|pnpm /
    curl|bash / eval / base64 / eBPF
show the user: maintainer, sources, hashes, the full PKGBUILD
require explicit confirmation
run `yay -S <pkg>`  WITHOUT --noconfirm (the user reviews the PKGBUILD yay shows)
```

### 4.5 Confirmation UX (the user's requirement: manual, confirmed, never silent)
A modal in the VSP/Deps install flow shows, before anything runs:
- tool + version, the exact **source URL(s)** and **sha256(s)**,
- install **location** (per-user, no root) — or the exact `sudo` command if root is truly needed and why,
- a **[Review]** action (full PKGBUILD / the downloaded script) and **[Confirm] / [Cancel]**.
Progress streams (bytes, verify, extract). Result is written to the install
receipt. Nothing is auto-run on app start.

---

## 5. Remediation checklist (maps to §2)
- [ ] **I1** — remove every `--noconfirm` from `installer.ts` + `install.sh`; gate AUR behind §4.4; gate all installs behind §4.5 confirmation.
- [ ] **I2** — drop the dead GitHub-releases `.deb` URL; source OpenVSP from openvsp.org via the manifest (§4.1).
- [ ] **I3** — add sha256 verification before any extract / `dpkg` / use (§4.3).
- [ ] **I4** — replace `curl|bash` for bun/Ollama with: package-manager install, or download-to-file → hash → confirm → run. Prefer not auto-installing them at all.
- [ ] Keep pip (local artifacts) and the Docker suggestion string as-is (already safe).

---

## 6. Implementation order (when approved)
1. `manifest.ts` (pinned assets) + `download.ts` (verify pipeline) + receipt store — pure logic, **unit-testable offline** (hash/allowlist/abort paths) with no network.
2. AUR safety gate (§4.4) — unit-test the verifier against the real `openvsp-bin` / `cminpack` PKGBUILDs (pass) and crafted bad ones (abort).
3. Per-platform extract + place + detection/launch wiring.
4. Confirmation UX + progress + receipt view in the VSP tab.
5. Rip out `--noconfirm` and the dead URL from `install.sh` / `installer.ts`.

Each step ships as its own CI-green PR. **No network downloads run in CI or
unprompted on the user's machine.**
