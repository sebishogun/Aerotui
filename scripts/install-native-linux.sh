#!/usr/bin/env bash
# Per-user installation of an explicitly selected native Linux release.
# Source/Bun and optional solvers are not required. No shell profiles are edited.
set -euo pipefail
umask 077

fail() { printf 'AeroTUI installer: %s\n' "$*" >&2; exit 1; }
usage() {
    cat <<'USAGE'
Usage: bash install-native-linux.sh --version VERSION [--prefix PATH] [--yes]
       bash install-native-linux.sh --version VERSION --artifact FILE --sha256 HASH [options]
       bash install-native-linux.sh --rollback|--uninstall [--prefix PATH] [--yes]

--plan        Show the operation without downloading or changing files.
--prefix PATH Install under PATH/bin and PATH/lib (default: ~/.local).
--yes         Accept the displayed operation without an interactive prompt.

Downloads use the exact GitHub release version and SHA256SUMS. Local artifacts
require an explicit SHA-256. Upgrades retain the previous executable for rollback.
Uninstall removes application binaries; student settings, work and solvers remain.
USAGE
}

prefix="${HOME:?HOME is required}/.local"
version='' artifact='' expected_sha='' operation=install yes=false plan=false
while (($#)); do
    case "$1" in
        --prefix|--version|--artifact|--sha256)
            (($# >= 2)) || fail "Missing value for $1"
            case "$1" in
                --prefix) prefix=$2;; --version) version=$2;;
                --artifact) artifact=$2;; --sha256) expected_sha=$2;;
            esac
            shift 2;;
        --rollback|--uninstall)
            [[ "$operation" == install ]] || fail 'Choose only one operation'
            operation=${1#--}; shift;;
        --yes) yes=true; shift;;
        --plan) plan=true; shift;;
        --help|-h) usage; exit 0;;
        *) fail "Unknown argument: $1";;
    esac
done

[[ $(uname -s) == Linux ]] || fail 'This installer supports native Linux only; macOS/Windows acceptance is pending.'
case "$(uname -m)" in
    x86_64) target=linux-x64; machine=3e00;;
    aarch64|arm64) target=linux-arm64; machine=b700;;
    *) fail 'No native release exists for this Linux architecture';;
esac
[[ "$prefix" == /* && "$prefix" != / && "$prefix" != *$'\n'* && "$prefix" != *$'\r'* ]] || fail 'Prefix must be an absolute non-root path without line breaks'
prefix=${prefix%/}
[[ "$prefix" != */../* && "$prefix" != */.. && "$prefix" != */./* && "$prefix" != */. && "$prefix" != //* ]] || fail 'Prefix must not contain dot path components'
if [[ "$operation" == install ]]; then
    [[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail 'Use an explicit release version, for example 0.7.2'
    if [[ -n "$artifact" ]]; then
        [[ "$expected_sha" =~ ^[0-9a-f]{64}$ ]] || fail 'A local artifact requires its lowercase SHA-256'
        [[ -f "$artifact" && ! -L "$artifact" ]] || fail 'The local artifact must be a regular file, not a symlink'
    else
        [[ -z "$expected_sha" ]] || fail '--sha256 requires --artifact'
    fi
else
    [[ -z "$version$artifact$expected_sha" ]] || fail 'Rollback/uninstall do not accept release inputs'
fi

runtime="$prefix/lib/aerotui-runtime"
entry="$prefix/bin/aerotui"
url="https://github.com/sebishogun/Aerotui/releases/download/v${version}"
printf 'AeroTUI: %s (%s)\nDestination: %s\nPrivileges: current user; no sudo\n' "$operation" "$target" "$prefix"
if [[ "$operation" == install ]]; then
    printf 'Version: %s\nSource: %s\nVerification: SHA-256, native target and executable version\n' "$version" "${artifact:-$url/aerotui-$target}"
fi
printf 'Optional solvers and shell profiles are unchanged.\n'
$plan && exit 0
if ! $yes; then
    [[ -t 0 ]] || fail 'Review with --plan, then pass --yes to execute non-interactively'
    read -r -p 'Continue? [y/N] ' answer || fail 'No answer received'
    [[ "$answer" == y || "$answer" == Y ]] || exit 0
fi
for command in stat sha256sum timeout od tr readlink mktemp mv cp ln mkdir rmdir rm chmod cat cmp sleep head; do
    command -v "$command" >/dev/null || fail "Required Linux utility is missing: $command"
done
[[ -n "$artifact" || "$operation" != install ]] || command -v curl >/dev/null || fail 'curl is required for downloads; a local artifact works offline'

# Never follow destination directory links. The final writable directories must
# belong to this user and cannot be writable by another user/group.
check_components() {
    local path=$1
    while [[ "$path" != / ]]; do
        [[ ! -L "$path" ]] || fail "Destination contains a symbolic link: $path"
        path=${path%/*}; [[ -n "$path" ]] || path=/
    done
}
owned_directory() {
    [[ -d "$1" && ! -L "$1" && $(stat -c %u -- "$1") == "$UID" ]] || fail "Directory is not owned by this user: $1"
    local mode
    mode=$(stat -c %a -- "$1")
    (( (8#$mode & 0022) == 0 )) || fail "Directory is writable by another user/group: $1"
}
check_components "$runtime"
check_components "$prefix/bin"
if [[ -e "$entry" || -L "$entry" ]]; then
    [[ -L "$entry" && $(readlink -- "$entry") == "$runtime/current/aerotui" ]] || fail "An unrelated executable already occupies $entry"
fi
if [[ -e "$runtime" ]]; then
    owned_directory "$runtime"
    [[ -f "$runtime/.owner" && ! -L "$runtime/.owner" && $(cat -- "$runtime/.owner") == aerotui-native-installer-v1 ]] || fail 'Existing runtime directory was not created by this installer'
else
    [[ "$operation" == install ]] || fail 'No managed installation exists at this prefix'
fi
mkdir -p -- "$prefix" "$prefix/lib" "$prefix/bin"
for directory in "$prefix" "$prefix/lib" "$prefix/bin"; do owned_directory "$directory"; done
if [[ ! -d "$runtime" ]]; then
    mkdir -- "$runtime" || fail 'Another installation created the runtime directory; retry'
    printf 'aerotui-native-installer-v1\n' > "$runtime/.owner"
fi
mkdir -- "$runtime/.lock" 2>/dev/null || fail "Another installer owns $runtime/.lock; do not remove an active lock"
stage='' worker='' created_entry=false activated=false
cleanup() {
    local status=$?
    trap '' INT TERM
    if [[ -n "$worker" ]]; then
        kill -TERM -- "-$worker" 2>/dev/null || true
        kill -TERM "$worker" 2>/dev/null || true
        for ((attempt = 0; attempt < 40; attempt++)); do
            kill -0 "$worker" 2>/dev/null || break
            sleep .05
        done
        kill -KILL -- "-$worker" 2>/dev/null || true
        wait "$worker" 2>/dev/null || true
    fi
    if $created_entry && ! $activated && [[ -L "$entry" && $(readlink -- "$entry") == "$runtime/current/aerotui" ]]; then rm -- "$entry"; fi
    [[ -z "$stage" ]] || rm -rf -- "$stage"
    rmdir -- "$runtime/.lock" 2>/dev/null || true
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stage=$(mktemp -d "$runtime/.stage-XXXXXXXXXX")
[[ ! -e "$runtime/releases" || ( -d "$runtime/releases" && ! -L "$runtime/releases" ) ]] || fail 'Managed releases directory is invalid'
bounded() {
    local duration=$1 status=0; shift
    timeout --kill-after=2s "$duration" "$@" & worker=$!
    wait "$worker" || status=$?
    worker=''
    return "$status"
}
hash() { local result; result=$(sha256sum -- "$1"); printf '%s' "${result:0:64}"; }
release_path() { [[ "$1" =~ ^releases/[0-9a-f]{64}-[a-zA-Z0-9]{10}$ ]]; }
verify_release() {
    local reference=$1 digest
    release_path "$reference" || fail 'Managed release pointer is invalid'
    [[ -d "$runtime/$reference" && ! -L "$runtime/$reference" && -f "$runtime/$reference/aerotui" && -x "$runtime/$reference/aerotui" && ! -L "$runtime/$reference/aerotui" ]] || fail 'Managed executable is missing, non-executable or is a symlink'
    digest=${reference#releases/}; digest=${digest%%-*}
    [[ $(hash "$runtime/$reference/aerotui") == "$digest" ]] || fail 'Managed executable has changed; reinstall a verified artifact to repair it'
}
current=''
if [[ -L "$runtime/current" ]]; then
    current=$(readlink -- "$runtime/current")
    release_path "$current" || fail 'Current release pointer is invalid'
elif [[ -e "$runtime/current" ]]; then
    fail 'Current release pointer is not a symlink'
fi
activate() {
    ln -s -- "$1" "$stage/next"
    mv -Tf -- "$stage/next" "$runtime/current"
    activated=true
}
ensure_entry() {
    if [[ -L "$entry" ]]; then
        [[ $(readlink -- "$entry") == "$runtime/current/aerotui" ]] || fail 'The command link changed during installation; it was preserved'
    else
        ln -s -- "$runtime/current/aerotui" "$entry" || fail 'Could not create the command; an existing entry was preserved'
        created_entry=true
    fi
}
case "$operation" in
    uninstall)
        [[ ! -L "$entry" ]] || rm -- "$entry"
        rm -rf -- "$runtime"
        printf 'AeroTUI uninstalled. Student data and optional tools are preserved.\n'
        exit 0;;
    rollback)
        [[ -n "$current" && -f "$runtime/$current/previous" && ! -L "$runtime/$current/previous" ]] || fail 'No previous release is available'
        previous=$(cat -- "$runtime/$current/previous")
        [[ -n "$previous" ]] || fail 'No previous release is available'
        verify_release "$previous"
        ensure_entry
        activate "$previous"
        printf 'Previous verified AeroTUI executable restored: %s\n' "$entry"
        exit 0;;
esac

mkdir -- "$stage/candidate" "$stage/home" "$stage/tmp"
if [[ -n "$artifact" ]]; then
    (( $(stat -c %s -- "$artifact") <= 536870912 )) || fail 'Local executable exceeds the 512 MiB size limit'
    bounded 30s cp -- "$artifact" "$stage/candidate/aerotui" || fail 'Could not stage the local executable; installation was not changed'
else
    bounded 320s bash -c 'ulimit -f "$1"; shift; exec "$@"' aerotui-download 1024 \
        curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
        --connect-timeout 15 --max-time 300 --max-filesize 1048576 \
        --output "$stage/SHA256SUMS" "$url/SHA256SUMS" || fail 'Could not download checksums for the selected version'
    (( $(stat -c %s -- "$stage/SHA256SUMS") <= 1048576 )) || fail 'Release checksum list exceeds its size limit'
    # The exact filename must occur once. Other rows are not interpreted as paths
    # or shell commands. Neither a branch URL nor "latest" is accepted.
    matches=0
    while read -r digest name extra; do
        if [[ "$name" == "aerotui-$target" ]]; then
            [[ "$digest" =~ ^[0-9a-f]{64}$ && -z "$extra" ]] || fail 'Invalid checksum entry'
            expected_sha=$digest; matches=$((matches + 1))
        fi
    done < "$stage/SHA256SUMS"
    ((matches == 1)) || fail 'The release checksum list must contain exactly one matching native target'
    bounded 320s bash -c 'ulimit -f "$1"; shift; exec "$@"' aerotui-download 524288 \
        curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
        --connect-timeout 15 --max-time 300 --max-filesize 536870912 \
        --output "$stage/candidate/aerotui" "$url/aerotui-$target" || fail 'Could not download the native executable'
fi
[[ $(hash "$stage/candidate/aerotui") == "$expected_sha" ]] || fail 'Executable SHA-256 mismatch; installation was not changed'
[[ $(od -An -tx1 -N7 "$stage/candidate/aerotui" | tr -d ' \n') == 7f454c46020101 && \
   $(od -An -tx1 -j18 -N2 "$stage/candidate/aerotui" | tr -d ' \n') == "$machine" ]] || fail 'Executable does not match this native Linux target'
chmod 700 -- "$stage/candidate/aerotui"
printf 'AeroTUI v%s\n' "$version" > "$stage/expected-version"
bounded 15s env AEROTUI_HOME="$stage/home" TMPDIR="$stage/tmp" XDG_CONFIG_HOME="$stage/home" \
    "$stage/candidate/aerotui" --version > "$stage/version-output" 2> "$stage/version-error" || {
        head -c 4096 -- "$stage/version-error" >&2
        fail 'Native executable verification failed; installation was not changed'
    }
cmp -s -- "$stage/expected-version" "$stage/version-output" || fail 'Native executable version does not match the selected release'
if [[ -n "$current" && -f "$runtime/$current/aerotui" && -x "$runtime/$current/aerotui" && ! -L "$runtime/$current/aerotui" && $(hash "$runtime/$current/aerotui") == "$expected_sha" ]]; then
    ensure_entry
    activated=true
    printf 'This verified AeroTUI executable is already installed: %s\n' "$entry"
    exit 0
fi
mkdir -p -- "$runtime/releases"
owned_directory "$runtime/releases"
# Each activation owns its previous pointer. Only current is replaced, atomically;
# interruption cannot pair a new binary with stale rollback metadata.
release="releases/$expected_sha-${stage##*.stage-}"
printf '%s\n' "$current" > "$stage/candidate/previous"
printf '%s\n' "$version" > "$stage/candidate/version"
mv -T -- "$stage/candidate" "$runtime/$release"
ensure_entry
activate "$release"
printf 'Installed AeroTUI %s. Start it with:\n' "$version"
printf '  %q\n' "$entry"
case ":${PATH:-}:" in
    *":$prefix/bin:"*) ;;
    *) printf 'The bin directory is not on PATH. The full command above works; no shell files were edited.\n';;
esac
