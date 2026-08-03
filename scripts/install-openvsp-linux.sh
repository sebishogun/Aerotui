#!/usr/bin/env bash
# Install OpenVSP's GUI on Linux from the OFFICIAL openvsp.org binary.
# No AUR, no compile, no sudo — a per-user install under
# ~/.local/share/aerotui/openvsp, launched via ~/.local/bin/vsp.
#
# OpenVSP's only Linux build is an Ubuntu .deb. On non-Ubuntu distros a few
# sonames differ, so we bundle the exact old libs the binary needs — libxml2.so.2
# and ICU 76 — from the Arch archive, each PINNED by sha256, and shim GLEW to the
# system copy. Every download is verified before use; a tampered, blocked, or
# stale (HTML error page) download aborts loudly instead of being installed.
set -euo pipefail

VERSION="3.50.5"
DEB_URL="https://openvsp.org/download.php?file=zips/current/linux/OpenVSP-${VERSION}-Ubuntu-24.04_amd64.deb"
DEB_SHA="2e18e58d329ccb3c5c3c07da899112964a48f022a78934438f9feb24a73fbd53"
LIBXML2_URL="https://archive.archlinux.org/packages/l/libxml2/libxml2-2.13.8-1-x86_64.pkg.tar.zst"
LIBXML2_SHA="2a1b0ab11ff213a57268d20fff183e3fd3e4ab9191aeed473de336b77bdfa6e1"
ICU_URL="https://archive.archlinux.org/packages/i/icu/icu-76.1-1-x86_64.pkg.tar.zst"
ICU_SHA="8e0745f79b330395e04cb6c2119dd901b0adb35f031ab5b4240bb7e72e688157"

DEST="$HOME/.local/share/aerotui/openvsp/${VERSION}"
BINDIR="$HOME/.local/bin"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

say() { printf '\033[36m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "missing required tool: $1"; }

need curl; need ar; need bsdtar; need sha256sum

fetch() { # url  out  expected-sha256
	say "downloading $(basename "${1%%\?*}") …"
	curl -fSL --retry 2 "$1" -o "$2" || die "download failed: $1"
	local got
	got="$(sha256sum "$2" | cut -d' ' -f1)"
	[ "$got" = "$3" ] || die "checksum mismatch for $(basename "$2") — expected $3, got $got (refusing to install)"
	say "  verified sha256 ✓"
}

say "OpenVSP ${VERSION}: ~140 MB from openvsp.org + archive.archlinux.org → ~/.local (no sudo)."
if [ "${AEROTUI_ASSUME_YES:-}" != "1" ]; then
	printf "Proceed? [y/N] "
	read -r _ans || _ans=""
	case "$_ans" in [yY]*) ;; *) die "cancelled" ;; esac
fi

# 1. Official OpenVSP .deb — pinned. The sha256 also rejects the HTML error page
#    openvsp.org serves when a version is no longer 'current'.
fetch "$DEB_URL" "$TMP/openvsp.deb" "$DEB_SHA"
head -c 8 "$TMP/openvsp.deb" | grep -q '!<arch>' || die "not a .deb (server changed versions? bump VERSION + DEB_SHA)"
( cd "$TMP" && ar x openvsp.deb && bsdtar -xf data.tar.* )
[ -x "$TMP/opt/OpenVSP/vsp" ] || die "vsp not found inside the .deb"

# 2. Compat libs (pinned), into a private lib dir.
mkdir -p "$TMP/lib"
fetch "$LIBXML2_URL" "$TMP/libxml2.pkg.tar.zst" "$LIBXML2_SHA"
bsdtar -xf "$TMP/libxml2.pkg.tar.zst" -C "$TMP/lib" --strip-components=2 usr/lib/libxml2.so.2.13.8
ln -sf libxml2.so.2.13.8 "$TMP/lib/libxml2.so.2"
fetch "$ICU_URL" "$TMP/icu.pkg.tar.zst" "$ICU_SHA"
bsdtar -xf "$TMP/icu.pkg.tar.zst" -C "$TMP/lib" --strip-components=2 usr/lib

# GLEW: shim to the system copy (GLEW is ABI-stable across 2.x). Else ask for it.
# Probe Arch (/usr/lib), Debian/Ubuntu multiarch (/usr/lib/<triplet>), and Fedora/RHEL
# (/usr/lib64) — the old /usr/lib-only glob failed on Debian+Fedora AFTER the 140 MB fetch.
sysglew="$(ls -1 /usr/lib/libGLEW.so.2.* /usr/lib/*/libGLEW.so.2.* /usr/lib64/libGLEW.so.2.* 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$sysglew" ] || die "libGLEW missing — install it first (e.g. 'sudo pacman -S glew' / 'sudo apt install libglew2.2' / 'sudo dnf install glew')"
ln -sf "$sysglew" "$TMP/lib/libGLEW.so.2.2"

# 3. Place the runtime tree + the launcher wrapper (sets LD_LIBRARY_PATH).
say "installing into $DEST"
rm -rf "$DEST"; mkdir -p "$DEST/lib" "$BINDIR"
cp -a "$TMP/opt/OpenVSP/." "$DEST/"
cp -a "$TMP/lib/." "$DEST/lib/"
rm -f "$BINDIR/vsp" # may be a stale/broken symlink from a prior install
cat > "$BINDIR/vsp" <<EOF
#!/bin/sh
# OpenVSP ${VERSION} — installed by AeroTUI from the official openvsp.org binary,
# with bundled compat libs. Regenerate via scripts/install-openvsp-linux.sh.
exec env LD_LIBRARY_PATH="$DEST/lib\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}" "$DEST/vsp" "\$@"
EOF
chmod +x "$BINDIR/vsp"

# 4. Receipt (the "track the downloads" ledger) + a smoke test.
cat > "$DEST/install-receipt.json" <<EOF
{
  "tool": "openvsp",
  "version": "${VERSION}",
  "source": "${DEB_URL}",
  "sha256": "${DEB_SHA}",
  "bundledLibs": ["libxml2.so.2 (2.13.8)", "icu 76.1", "libGLEW.so.2.2 -> system"],
  "installedTo": "${DEST}",
  "launcher": "${BINDIR}/vsp"
}
EOF
say "verifying the install …"
"$BINDIR/vsp" -h </dev/null 2>&1 | grep -q "Vehicle Sketch Pad" \
	|| die "installed but the smoke test failed (vsp did not run)"

say "OpenVSP ${VERSION} installed → ${BINDIR}/vsp"
case ":$PATH:" in
	*":$BINDIR:"*) ;;
	*) say "NOTE: add ${BINDIR} to your PATH to run 'vsp' from anywhere" ;;
esac
