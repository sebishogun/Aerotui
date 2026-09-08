#!/usr/bin/env bash
# Actual compiled binaries, private data/prefix, no source runtime or TUI.
# Supply reviewed archive inputs and expected executable hashes separately.
set -euo pipefail
umask 077
installer=$(realpath -- "$1")
manifest=$(realpath -- "$2")
archive=$(realpath -- "$3")
version=$4 digest=$5
previous_manifest=$(realpath -- "${6:-$2}")
previous_archive=$(realpath -- "${7:-$3}")
previous_version=${8:-$4} previous_digest=${9:-$5}
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -- "$root/student-data" "$root/tmp" "$root/config"
export AEROTUI_HOME="$root/student-data" TMPDIR="$root/tmp" XDG_CONFIG_HOME="$root/config"
prefix="$root/student's application"
entry="$prefix/bin/aerotui"
printf 'preserve student work\n' > "$AEROTUI_HOME/saved-work.txt"
install_archive() {
    timeout --kill-after=3s 60s bash "$installer" --prefix "$prefix" --version "$3" \
        --manifest "$1" --archive "$2" --yes
}
assert_hash() {
    local actual
    actual=$(sha256sum -- "$entry")
    [[ "${actual:0:64}" == "$1" ]]
}
install_archive "$previous_manifest" "$previous_archive" "$previous_version"
assert_hash "$previous_digest"
install_archive "$manifest" "$archive" "$version"
assert_hash "$digest"
pointer=$(readlink -- "$prefix/lib/aerotui-runtime/current")
install_archive "$manifest" "$archive" "$version"
[[ $(readlink -- "$prefix/lib/aerotui-runtime/current") == "$pointer" ]]
[[ $(timeout --kill-after=2s 20s "$entry" --version) == "AeroTUI v$version" ]]
timeout --kill-after=2s 25s "$entry" search 2412 --limit 3 --json > "$root/search.json"
grep -qi 'naca2412\|naca 2412' "$root/search.json"
printf 'Bundled catalogue initialized and NACA 2412 search passed.\n'
if [[ "$previous_digest" != "$digest" ]]; then
    timeout 20s bash "$installer" --prefix "$prefix" --rollback --yes
    assert_hash "$previous_digest"
    install_archive "$manifest" "$archive" "$version"
    assert_hash "$digest"
fi
cp -- "$archive" "$root/corrupt.tar.gz"
# Preserve size to exercise digest rejection, rather than only the size gate.
printf broken | dd of="$root/corrupt.tar.gz" conv=notrunc 2>/dev/null
if install_archive "$manifest" "$root/corrupt.tar.gz" "$version"; then
    printf 'Corrupt archive was incorrectly accepted\n' >&2; exit 1
fi
assert_hash "$digest"
printf damaged > "$entry"
install_archive "$manifest" "$archive" "$version"
assert_hash "$digest"
timeout 20s bash "$installer" --prefix "$prefix" --uninstall --yes
[[ ! -e "$entry" && ! -L "$entry" && ! -e "$prefix/lib/aerotui-runtime" ]]
[[ $(cat -- "$AEROTUI_HOME/saved-work.txt") == 'preserve student work' ]]
printf 'Archive installer acceptance passed: current=%s previous=%s versions=%s/%s\n' \
    "$digest" "$previous_digest" "$version" "$previous_version"
