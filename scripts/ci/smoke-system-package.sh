#!/usr/bin/env bash
# Real package-manager acceptance inside a disposable, explicitly selected container.
set -euo pipefail
[[ -f /.dockerenv && ${AEROTUI_PACKAGE_ACCEPTANCE:-} == 1 && $UID == 0 ]] || {
    printf 'Run only in the disposable package acceptance container.\n' >&2; exit 1;
}
format=$1 current=$2 previous=$3 expected=$4 previous_expected=$5 version=$6
root=$(mktemp -d /work/aerotui-package-XXXXXXXX)
cleanup() {
    local status=$?
    trap '' INT TERM
    if [[ $(stat -c %u "$root") == 65534 ]]; then
        setpriv --reuid 65534 --regid 65534 --clear-groups rm -rf -- "$root" || status=1
    else
        rm -rf -- "$root" || status=1
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 755 "$root"
mkdir -- "$root/data" "$root/tmp" "$root/config" "$root/cache" "$root/state"
chown -R 65534:65534 "$root"
as_student() {
    env AEROTUI_HOME="$root/data" TMPDIR="$root/tmp" XDG_CONFIG_HOME="$root/config" \
        XDG_CACHE_HOME="$root/cache" XDG_STATE_HOME="$root/state" XDG_DATA_HOME="$root/data" \
        setpriv --reuid 65534 --regid 65534 --clear-groups "$@"
}
install_package() {
    case "$format" in
        deb) timeout --kill-after=3s 40s dpkg --install "$1";;
        rpm) timeout --kill-after=3s 40s rpm --upgrade --replacepkgs --oldpackage "$1";;
        *) printf 'Unsupported package format\n' >&2; exit 1;;
    esac
}
assert_binary() {
    local actual
    actual=$(sha256sum < /usr/bin/aerotui)
    [[ ${actual:0:64} == "$1" && -x /usr/bin/aerotui && ! -L /usr/bin/aerotui ]]
    [[ $(stat -c '%u:%g:%a' /usr/bin/aerotui) == 0:0:755 ]]
}
as_student sh -c 'printf "preserve student work\n" > "$AEROTUI_HOME/saved-work.txt"'
install_package "$previous"
assert_binary "$previous_expected"
install_package "$current"
assert_binary "$expected"
install_package "$current"
assert_binary "$expected"
[[ $(as_student timeout --kill-after=2s 20s /usr/bin/aerotui --version) == "AeroTUI v$version" ]]
as_student sh -c 'exec timeout --kill-after=2s 25s /usr/bin/aerotui search 2412 --limit 3 --json > "$AEROTUI_HOME/search.json"'
as_student grep -qi 'naca2412\|naca 2412' "$root/data/search.json"
[[ -f /usr/share/doc/aerotui/copyright ]]
case "$format" in
    deb) [[ $(dpkg-query -W -f='${Version}' aerotui) == "$version-1" ]];;
    rpm) [[ $(rpm -q --qf '%{VERSION}-%{RELEASE}' aerotui) == "$version-1" ]];;
esac
# The package manager owns recovery; use the retained previous package bytes.
install_package "$previous"
assert_binary "$previous_expected"
install_package "$current"
assert_binary "$expected"
case "$format" in
    deb) timeout 25s dpkg --purge aerotui;;
    rpm) timeout 25s rpm --erase aerotui;;
esac
[[ ! -e /usr/bin/aerotui && ! -e /usr/share/doc/aerotui/copyright ]]
[[ ! -e /usr/share/doc/aerotui ]] || { printf 'Package-owned documentation directory remains after removal\n' >&2; exit 1; }
[[ $(as_student cat "$root/data/saved-work.txt") == 'preserve student work' ]]
printf '%s native package acceptance passed: version=%s current=%s previous=%s\n' \
    "$format" "$version" "$expected" "$previous_expected"
