#!/usr/bin/env bash
# Actual compiled binaries, private data/prefix, no source runtime or TUI.
# Supply reviewed archive inputs and expected executable hashes separately.
set -euo pipefail
umask 077
resolve_path() {
    if command -v realpath >/dev/null 2>&1; then
        realpath -- "$1"
    else
        python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$1"
    fi
}
hash_file() {
    local actual
    if [[ "$(uname -s)" == Darwin ]]; then
        actual=$(shasum -a 256 -- "$1")
    else
        actual=$(sha256sum -- "$1")
    fi
    printf '%s' "${actual:0:64}"
}
run_bounded() {
    local seconds=$1; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout --kill-after=3s "${seconds}s" "$@"
    else
        "$@"
    fi
}
installer=$(resolve_path "$1")
manifest=$(resolve_path "$2")
archive=$(resolve_path "$3")
version=$4 digest=$5
previous_manifest=$(resolve_path "${6:-$2}")
previous_archive=$(resolve_path "${7:-$3}")
previous_version=${8:-$4} previous_digest=${9:-$5}
# Canonicalize mktemp root so macOS /var -> /private/var does not trigger install.sh's symlink guard.
root=$(resolve_path "$(mktemp -d)")
trap 'rm -rf -- "$root"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -- "$root/student-data" "$root/tmp" "$root/config"
export AEROTUI_HOME="$root/student-data" TMPDIR="$root/tmp" XDG_CONFIG_HOME="$root/config"
prefix="$root/student's application"
entry="$prefix/bin/aerotui"
printf 'preserve student work\n' > "$AEROTUI_HOME/saved-work.txt"
install_archive() {
    run_bounded 60 bash "$installer" --prefix "$prefix" --version "$3" \
        --manifest "$1" --archive "$2" --yes
}
assert_hash() {
    [[ "$(hash_file "$entry")" == "$1" ]]
}
install_archive "$previous_manifest" "$previous_archive" "$previous_version"
assert_hash "$previous_digest"
install_archive "$manifest" "$archive" "$version"
assert_hash "$digest"
pointer=$(readlink -- "$prefix/lib/aerotui-runtime/current")
install_archive "$manifest" "$archive" "$version"
[[ $(readlink -- "$prefix/lib/aerotui-runtime/current") == "$pointer" ]]
[[ $(run_bounded 20 "$entry" --version) == "AeroTUI v$version" ]]
run_bounded 25 "$entry" search 2412 --limit 3 --json > "$root/search.json"
grep -qi 'naca2412\|naca 2412' "$root/search.json"
printf 'Bundled catalogue initialized and NACA 2412 search passed.\n'
if [[ "$previous_digest" != "$digest" ]]; then
    run_bounded 20 bash "$installer" --prefix "$prefix" --rollback --yes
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
run_bounded 20 bash "$installer" --prefix "$prefix" --uninstall --yes
[[ ! -e "$entry" && ! -L "$entry" && ! -e "$prefix/lib/aerotui-runtime" ]]
[[ $(cat -- "$AEROTUI_HOME/saved-work.txt") == 'preserve student work' ]]
printf 'Archive installer acceptance passed: current=%s previous=%s versions=%s/%s\n' \
    "$digest" "$previous_digest" "$version" "$previous_version"
