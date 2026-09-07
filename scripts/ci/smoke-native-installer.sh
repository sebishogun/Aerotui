#!/usr/bin/env bash
# Execute the real installer and real native binaries in a private prefix.
# The optional second binary exercises byte replacement/rollback; its version
# can equal the candidate's for local development builds.
set -euo pipefail
umask 077
installer=$(realpath -- "$1")
candidate=$(realpath -- "$2")
previous=$(realpath -- "${3:-$2}")
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -- "$root/student-data" "$root/tmp" "$root/config"
export AEROTUI_HOME="$root/student-data" TMPDIR="$root/tmp" XDG_CONFIG_HOME="$root/config"
prefix="$root/student's application"
entry="$prefix/bin/aerotui"
printf 'preserve student work\n' > "$AEROTUI_HOME/saved-work.txt"
candidate_hash=$(sha256sum -- "$candidate"); candidate_hash=${candidate_hash:0:64}
previous_hash=$(sha256sum -- "$previous"); previous_hash=${previous_hash:0:64}
version=$(timeout --kill-after=2s 20s "$candidate" --version); version=${version#AeroTUI v}
previous_version=$(timeout --kill-after=2s 20s "$previous" --version); previous_version=${previous_version#AeroTUI v}

install_file() {
    timeout --kill-after=3s 40s bash "$installer" --prefix "$prefix" --version "$2" \
        --artifact "$1" --sha256 "$3" --yes
}
assert_hash() {
    local actual
    actual=$(sha256sum -- "$entry")
    [[ "${actual:0:64}" == "$1" ]]
}
install_file "$previous" "$previous_version" "$previous_hash"
assert_hash "$previous_hash"
install_file "$candidate" "$version" "$candidate_hash"
assert_hash "$candidate_hash"
first_target=$(readlink -- "$prefix/lib/aerotui-runtime/current")
install_file "$candidate" "$version" "$candidate_hash"
[[ $(readlink -- "$prefix/lib/aerotui-runtime/current") == "$first_target" ]]
timeout --kill-after=2s 20s "$entry" --version
timeout --kill-after=2s 25s "$entry" search 2412 --limit 3 --json > "$root/search.json"
# Search must actually initialize the embedded catalogue outside the repository.
grep -qi 'naca2412\|naca 2412' "$root/search.json"
printf 'Catalogue search passed outside the source tree.\n'
if [[ "$previous_hash" != "$candidate_hash" ]]; then
    timeout 20s bash "$installer" --prefix "$prefix" --rollback --yes
    assert_hash "$previous_hash"
    install_file "$candidate" "$version" "$candidate_hash"
    assert_hash "$candidate_hash"
fi
if install_file "$candidate" "$version" "$(printf '0%.0s' {1..64})"; then
    printf 'Corrupt checksum was incorrectly accepted\n' >&2
    exit 1
fi
assert_hash "$candidate_hash"
printf damaged > "$entry"
install_file "$candidate" "$version" "$candidate_hash"
assert_hash "$candidate_hash"
timeout 20s bash "$installer" --prefix "$prefix" --uninstall --yes
[[ ! -e "$entry" && ! -L "$entry" && ! -e "$prefix/lib/aerotui-runtime" ]]
[[ $(cat -- "$AEROTUI_HOME/saved-work.txt") == 'preserve student work' ]]
printf 'Native installer acceptance passed: candidate=%s previous=%s versions=%s/%s\n' \
    "$candidate_hash" "$previous_hash" "$version" "$previous_version"
