#!/usr/bin/env bash
# Per-user installation from the canonical, explicitly versioned release archive.
# Source/Bun and optional solvers are not required. No shell profiles are edited.
set -euo pipefail
umask 077
export LC_ALL=C

fail() { printf 'AeroTUI installer: %s\n' "$*" >&2; exit 1; }
usage() {
    cat <<'USAGE'
Usage: bash install.sh --version VERSION [--prefix PATH] [--yes]
       bash install.sh --version VERSION --manifest FILE [--archive FILE] [options]
       bash install.sh --rollback|--uninstall [--prefix PATH] [--yes]

--plan        Show the operation without downloading or changing files.
--prefix PATH Install under PATH/bin and PATH/lib (default: ~/.local).
--yes         Accept the displayed operation without an interactive prompt.

Downloads use the exact GitHub version and release-manifest.json. A local
manifest also accepts a reviewed candidate. Archive and executable digests are
verified before activation. Upgrades retain the previous executable for rollback.
Uninstall removes application binaries; student settings, work and solvers remain.
Linux and macOS archives are supported. Native platform acceptance is recorded
separately; macOS and Linux ARM64 acceptance are still pending.
USAGE
}

prefix="${HOME:?HOME is required}/.local"
version='' manifest='' archive='' operation=install yes=false plan=false
while (($#)); do
    case "$1" in
        --prefix|--version|--manifest|--archive)
            (($# >= 2)) || fail "Missing value for $1"
            case "$1" in
                --prefix) prefix=$2;; --version) version=$2;;
                --manifest) manifest=$2;; --archive) archive=$2;;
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

case "$(uname -s)" in
    Linux) platform=linux;;
    Darwin) platform=darwin;;
    *) fail 'Use this installer on Linux or macOS; Windows installer support is still in development';;
esac
case "$(uname -m)" in
    x86_64) architecture=x64; machine=3e00; macho_cpu=07000001;;
    aarch64|arm64) architecture=arm64; machine=b700; macho_cpu=0c000001;;
    *) fail 'No native release exists for this architecture';;
esac
target="$platform-$architecture"
[[ "$prefix" == /* && "$prefix" != / && "$prefix" != *$'\n'* && "$prefix" != *$'\r'* ]] || fail 'Prefix must be an absolute non-root path without line breaks'
prefix=${prefix%/}
[[ "$prefix" != */../* && "$prefix" != */.. && "$prefix" != */./* && "$prefix" != */. && "$prefix" != //* ]] || fail 'Prefix must not contain dot path components'
if [[ "$operation" == install ]]; then
    [[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail 'Use an explicit release version, for example 0.7.2'
    [[ -z "$archive" || -n "$manifest" ]] || fail '--archive requires --manifest'
    for input in "$manifest" "$archive"; do
        [[ -z "$input" || ( -f "$input" && ! -L "$input" ) ]] || fail 'Local release inputs must be regular files, not symlinks'
    done
else
    [[ -z "$version$manifest$archive" ]] || fail 'Rollback/uninstall do not accept release inputs'
fi

runtime="$prefix/lib/aerotui-runtime"
entry="$prefix/bin/aerotui"
url="https://github.com/sebishogun/Aerotui/releases/download/v${version}"
printf 'AeroTUI: %s (%s)\nDestination: %s\nPrivileges: current user; no sudo\n' "$operation" "$target" "$prefix"
if [[ "$operation" == install ]]; then
    printf 'Version: %s\nManifest: %s\nVerification: archive and executable SHA-256, safe archive, native target and version\n' "$version" "${manifest:-$url/release-manifest.json}"
fi
printf 'Optional solvers and shell profiles are unchanged.\n'
$plan && exit 0
if ! $yes; then
    [[ -t 0 ]] || fail 'Review with --plan, then pass --yes to execute non-interactively'
    read -r -p 'Continue? [y/N] ' answer || fail 'No answer received'
    [[ "$answer" == y || "$answer" == Y ]] || exit 0
fi
for command in stat od tr readlink mktemp mv cp ln mkdir rmdir rm chmod cat cmp sleep head awk gzip dd; do
    command -v "$command" >/dev/null || fail "Required utility is missing: $command"
done
if [[ "$platform" == darwin ]]; then
    command -v shasum >/dev/null || fail 'The macOS shasum utility is required'
else
    for command in sha256sum timeout; do command -v "$command" >/dev/null || fail "Required Linux utility is missing: $command"; done
fi
[[ ( -n "$manifest" && -n "$archive" ) || "$operation" != install ]] || command -v curl >/dev/null || fail 'curl is required for downloads; local manifest and archive work offline'

file_uid() { if [[ "$platform" == darwin ]]; then stat -f %u -- "$1"; else stat -c %u -- "$1"; fi; }
file_mode() { if [[ "$platform" == darwin ]]; then stat -f %Lp -- "$1"; else stat -c %a -- "$1"; fi; }
file_size() { if [[ "$platform" == darwin ]]; then stat -f %z -- "$1"; else stat -c %s -- "$1"; fi; }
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
    [[ -d "$1" && ! -L "$1" && $(file_uid "$1") == "$UID" ]] || fail "Directory is not owned by this user: $1"
    local mode
    mode=$(file_mode "$1")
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
stop_worker() {
    local attempt group
    [[ -n "$worker" ]] || return 0
    group=$worker
    kill -TERM -- "-$group" 2>/dev/null || true
    kill -TERM "$worker" 2>/dev/null || true
    for ((attempt = 0; attempt < 40; attempt++)); do
        kill -0 -- "-$group" 2>/dev/null || break
        sleep .05
    done
    kill -KILL -- "-$group" 2>/dev/null || true
    wait "$worker" 2>/dev/null || true
    worker=''
    # Reaping an exited group leader does not prove its children have settled.
    for ((attempt = 0; attempt < 40; attempt++)); do
        kill -0 -- "-$group" 2>/dev/null || return 0
        sleep .05
    done
    printf 'AeroTUI installer: owned process group did not settle\n' >&2
    return 1
}
cleanup() {
    local status=$?
    trap '' INT TERM
    stop_worker || status=1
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
    local duration=$1 status=0 deadline; shift
    if [[ "$platform" == darwin ]]; then
        # Bash 3.2 job control gives the worker its own process group without
        # GNU timeout, a background timer, or an additional runtime dependency.
        deadline=$((SECONDS + ${duration%s}))
        set -m
        "$@" & worker=$!
        set +m
        while kill -0 "$worker" 2>/dev/null; do
            if ((SECONDS >= deadline)); then status=124; break; fi
            sleep .05
        done
        if ((status == 0)); then wait "$worker" 2>/dev/null || status=$?; fi
    else
        timeout --kill-after=2s "$duration" "$@" & worker=$!
        wait "$worker" || status=$?
    fi
    stop_worker || status=1
    return "$status"
}
hash() {
    local result
    if [[ "$platform" == darwin ]]; then result=$(shasum -a 256 < "$1"); else result=$(sha256sum < "$1"); fi
    printf '%s' "${result:0:64}"
}
# A bounded JSON parser, kept inline so a downloaded installer needs no sidecar,
# Python, jq or Bun. No manifest text is evaluated as shell code. The release
# schema uses ASCII strings; escaped ASCII is decoded before duplicate-key checks.
# Schema parity and malformed-input controls live in test-archive-installer.py.
read_manifest() {
    awk -v selected="bun-$target" -v requested="$version" -v remote="$1" '
    function bad(message) { print "Invalid release manifest: " message > "/dev/stderr"; failed=1; exit 1 }
    function space() { while (substr(json,pos,1) ~ /^[ \t\r\n]$/) pos++ }
    function string(    value,c,escape,h,n,i) {
        if (substr(json,pos++,1) != "\"") bad("expected string")
        value=""
        while (pos <= length(json)) {
            c=substr(json,pos++,1)
            if (c == "\"") return value
            if (c == "\\") {
                escape=substr(json,pos++,1)
                if (escape == "\"" || escape == "\\" || escape == "/") c=escape
                else if (escape == "u") {
                    h=tolower(substr(json,pos,4)); pos+=4
                    if (length(h)!=4 || h ~ /[^0-9a-f]/) bad("invalid Unicode escape")
                    n=0; for(i=1;i<=4;i++) n=n*16+index("0123456789abcdef",substr(h,i,1))-1
                    if (n<32 || n>126) bad("non-ASCII or control character")
                    c=sprintf("%c",n)
                } else bad("unsupported control escape")
            }
            if (c !~ /^[ -~]$/) bad("non-ASCII or control character")
            value=value c
        }
        bad("unterminated string")
    }
    function parse(path,depth,    c,key,child,token,item) {
        if (depth>12 || ++nodes>2048) bad("structure limit exceeded")
        space(); c=substr(json,pos,1)
        if (c=="{" || c=="[") {
            type[path]=(c=="{" ? "object" : "array"); pos++; space()
            if (substr(json,pos,1)==(c=="{" ? "}" : "]")) { pos++; return }
            item=0
            while (1) {
                if (c=="{") { key=string(); space(); if(substr(json,pos++,1)!=":") bad("expected colon") }
                else key=sprintf("%d",item++)
                child=path SUBSEP key
                if (child in type) bad("duplicate key")
                parent[child]=path; member[child]=key
                parse(child,depth+1); count[path]++; space()
                token=substr(json,pos++,1)
                if (token==(c=="{" ? "}" : "]")) return
                if (token!=",") bad("expected comma")
                space()
            }
        }
        if (c=="\"") { type[path]="string"; val[path]=string(); return }
        token=substr(json,pos)
        if (match(token,/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/)) {
            type[path]="number"; val[path]=substr(token,1,RLENGTH); pos+=RLENGTH; return
        }
        if (substr(token,1,4)=="null") { type[path]="null"; pos+=4; return }
        if (substr(token,1,4)=="true") { type[path]="boolean"; val[path]="true"; pos+=4; return }
        if (substr(token,1,5)=="false") { type[path]="boolean"; val[path]="false"; pos+=5; return }
        bad("invalid value")
    }
    function object(path,fields,    child) {
        if(type[path]!="object") bad("expected object")
        for(child in parent) if(parent[child]==path && (member[child] !~ /^[a-zA-Z][a-zA-Z0-9]*$/ || index(" " fields " "," " member[child] " ")==0)) bad("unknown field")
    }
    function get(path,kind) { if(type[path]!=kind) bad("missing or mistyped field"); return val[path] }
    function equal(path,wanted) { if(get(path,"string")!=wanted) bad("identity mismatch") }
    function integer(path,low,high,    n) {
        n=get(path,"number"); if(n !~ /^(0|[1-9][0-9]*)$/ || n+0<low || n+0>high) bad("integer out of range"); return n+0
    }
    function hex(path,size,    value) { value=get(path,"string"); if(length(value)!=size || value ~ /[^0-9a-f]/) bad("invalid digest"); return value }
    function asset(path,name) {
        if(type[path]=="null") return 0
        object(path,"name size sha256 url"); equal(path SUBSEP "name",name)
        integer(path SUBSEP "size",1,537919488); hex(path SUBSEP "sha256",64)
        equal(path SUBSEP "url","https://github.com/sebishogun/Aerotui/releases/download/v" requested "/" name)
        return 1
    }
    { json=json $0 "\n"; if(length(json)>1048576) bad("size limit exceeded") }
    END {
        if(failed) exit 1
        pos=1; parse("root",0); space(); if(pos<=length(json)) bad("trailing data")
        object("root","schemaVersion kind version sourceCommit sourceDateEpoch artifacts")
        integer("root" SUBSEP "schemaVersion",1,1); equal("root" SUBSEP "version",requested)
        kind=get("root" SUBSEP "kind","string")
        if(kind!="candidate" && kind!="release") bad("unknown manifest kind")
        if(remote=="true" && kind!="release") bad("remote manifest is not a full release")
        source=hex("root" SUBSEP "sourceCommit",40)
        epoch=integer("root" SUBSEP "sourceDateEpoch",315532800,4354819198)
        rows="root" SUBSEP "artifacts"
        if(type[rows]!="array" || count[rows]<1 || count[rows]>5) bad("invalid target count")
        for(row=0;row<count[rows];row++) {
            path=rows SUBSEP row
            object(path,"target version sourceCommit platform architecture archive executable nativeVerification sbom buildInputs provenance signature notarization")
            target=get(path SUBSEP "target","string")
            if(target !~ /^bun-(linux|darwin)-(x64|arm64)$/ && target!="bun-windows-x64") bad("unknown target")
            if(seen[target]++) bad("duplicate target")
            split(target,parts,"-"); platform=(parts[2]=="windows" ? "win32" : parts[2]); architecture=parts[3]
            executable=(platform=="win32" ? "aerotui.exe" : "aerotui")
            extension=(platform=="win32" ? ".zip" : ".tar.gz")
            equal(path SUBSEP "version",requested); equal(path SUBSEP "sourceCommit",source)
            equal(path SUBSEP "platform",platform); equal(path SUBSEP "architecture",architecture)
            binary=path SUBSEP "executable"; object(binary,"name size sha256"); equal(binary SUBSEP "name",executable)
            size=integer(binary SUBSEP "size",1,536870912); checksum=hex(binary SUBSEP "sha256",64)
            stem="aerotui-" requested "-" substr(target,5)
            if(!asset(path SUBSEP "archive",stem extension)) bad("missing archive")
            sbom=asset(path SUBSEP "sbom",stem ".spdx.json")
            inputs=(type[path SUBSEP "buildInputs"]=="" ? 0 : asset(path SUBSEP "buildInputs",stem ".build-inputs.json"))
            provenance=asset(path SUBSEP "provenance",stem ".provenance.json")
            if(sbom!=inputs || (sbom && !provenance)) bad("incomplete SPDX evidence")
            native=path SUBSEP "nativeVerification"
            if(type[native]!="null") {
                object(native,"platform architecture executableSha256 versionOutput")
                equal(native SUBSEP "platform",platform); equal(native SUBSEP "architecture",architecture)
                equal(native SUBSEP "executableSha256",checksum); equal(native SUBSEP "versionOutput","AeroTUI v" requested)
            }
            signature=path SUBSEP "signature"; status=get(signature SUBSEP "status","string")
            if(status=="missing") object(signature,"status")
            else if(status=="unverified") {
                object(signature,"status asset"); if(!asset(signature SUBSEP "asset",stem extension ".sig")) bad("missing signature asset")
            } else bad("unsupported signature claim")
            notarization=get(path SUBSEP "notarization","string")
            if(notarization!="missing" && notarization!="unverified" && notarization!="not-applicable") bad("invalid notarization")
            if((platform=="darwin")== (notarization=="not-applicable")) bad("notarization target mismatch")
            if(kind=="release" && (type[native]=="null" || !sbom || !provenance)) bad("release evidence missing")
            if(target==selected) selected_path=path
        }
        if(kind=="release" && count[rows]!=5) bad("full release requires all five targets")
        if(selected_path=="") bad("native target is missing")
        archive=selected_path SUBSEP "archive"; binary=selected_path SUBSEP "executable"
        print val[archive SUBSEP "url"], val[archive SUBSEP "size"], val[archive SUBSEP "sha256"], val[binary SUBSEP "size"], val[binary SUBSEP "sha256"], sprintf("%.0f",epoch)
    }' "$stage/manifest.json"
}

# The release builder writes exactly one canonical USTAR file. Validate all
# header bytes and padding, then copy that fixed byte range into our own path.
# No archive member name is ever passed to a filesystem extraction utility.
unpack_archive() {
    local size=$1 epoch=$2 tar_size blocks remainder offset
    tar_size=$((512 + ((size + 511) / 512) * 512 + 1024))
    [[ $(od -An -tx1 -N10 "$stage/archive.tar.gz" | tr -d ' \n') == 1f8b08000000000002ff ]] || fail 'Archive is not the canonical gzip format'
    bounded 60s bash -c 'ulimit -f "$1"; exec gzip -dc -- "$2" > "$3"' aerotui-unpack \
        "$(((tar_size + 1023) / 1024))" "$stage/archive.tar.gz" "$stage/archive.tar" || fail 'Archive decompression failed or exceeded its limit'
    [[ $(file_size "$stage/archive.tar") == "$tar_size" ]] || fail 'Archive size or member count mismatch'
    od -An -v -tu1 -N512 "$stage/archive.tar" | awk -v size="$size" -v epoch="$epoch" '
        function put(offset,text,    i) { for(i=1;i<=length(text);i++) expected[offset+i-1]=ascii[substr(text,i,1)] }
        function octal(offset,width,value,    text) {
            text=""; while(value>0) { text=(value%8) text; value=int(value/8) }
            while(length(text)<width-1) text="0" text
            put(offset,text)
        }
        BEGIN {
            for(i=0;i<128;i++) ascii[sprintf("%c",i)]=i
            for(i=0;i<512;i++) expected[i]=0
            put(0,"aerotui"); octal(100,8,493); octal(108,8,0); octal(116,8,0)
            octal(124,12,size); octal(136,12,epoch); put(148,"        "); put(156,"0")
            put(257,"ustar"); put(263,"00"); octal(329,8,0); octal(337,8,0)
            sum=0; for(i=0;i<512;i++) sum+=expected[i]
            octal(148,7,sum); expected[154]=0; expected[155]=32
        }
        { for(i=1;i<=NF;i++) if($i!=expected[position++]) invalid=1 }
        END { if(invalid || position!=512) exit 1 }
    ' || fail 'Unsafe or noncanonical archive member header'
    offset=$((512 + size))
    od -An -v -tu1 -j "$offset" "$stage/archive.tar" | awk '{for(i=1;i<=NF;i++) if($i!=0) exit 1}' || fail 'Archive contains trailing members or nonzero padding'
    blocks=$((size / 512)); remainder=$((size % 512))
    bounded 30s dd if="$stage/archive.tar" of="$stage/candidate/aerotui" bs=512 skip=1 count="$blocks" 2> "$stage/copy-error" || fail 'Could not copy executable payload'
    if ((remainder)); then
        bounded 30s dd if="$stage/archive.tar" bs=1 skip="$((512 + blocks * 512))" count="$remainder" \
            >> "$stage/candidate/aerotui" 2> "$stage/copy-error" || fail 'Could not complete executable payload'
    fi
}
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
    if [[ "$platform" == darwin ]]; then
        mv -fh -- "$stage/next" "$runtime/current"
    else
        mv -Tf -- "$stage/next" "$runtime/current"
    fi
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
remote=true
if [[ -n "$manifest" ]]; then
    remote=false
    (( $(file_size "$manifest") <= 1048576 )) || fail 'Manifest exceeds the 1 MiB size limit'
    bounded 30s bash -c 'ulimit -f 1024; exec cp -- "$1" "$2"' aerotui-copy "$manifest" "$stage/manifest.json" || fail 'Could not stage the local manifest'
else
    bounded 320s bash -c 'ulimit -f "$1"; shift; exec "$@"' aerotui-download 1024 \
        curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
        --connect-timeout 15 --max-time 300 --max-filesize 1048576 \
        --output "$stage/manifest.json" "$url/release-manifest.json" || fail 'Could not download the selected release manifest'
fi
(( $(file_size "$stage/manifest.json") <= 1048576 )) || fail 'Manifest exceeds the 1 MiB size limit'
read_manifest "$remote" > "$stage/selected" || fail 'Release manifest validation failed; installation was not changed'
read -r archive_url archive_size archive_sha executable_size expected_sha epoch < "$stage/selected"
if [[ -n "$archive" ]]; then
    [[ $(file_size "$archive") == "$archive_size" ]] || fail 'Local archive size does not match the manifest'
    bounded 30s bash -c 'ulimit -f "$1"; exec cp -- "$2" "$3"' aerotui-copy "$(((archive_size + 1023) / 1024))" "$archive" "$stage/archive.tar.gz" || fail 'Could not stage the local archive'
else
    bounded 320s bash -c 'ulimit -f "$1"; shift; exec "$@"' aerotui-download "$(((archive_size + 1023) / 1024))" \
        curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
        --connect-timeout 15 --max-time 300 --max-filesize "$archive_size" \
        --output "$stage/archive.tar.gz" "$archive_url" || fail 'Could not download the selected archive'
fi
[[ $(file_size "$stage/archive.tar.gz") == "$archive_size" && $(hash "$stage/archive.tar.gz") == "$archive_sha" ]] || fail 'Archive SHA-256 or size mismatch; installation was not changed'
unpack_archive "$executable_size" "$epoch"
[[ $(file_size "$stage/candidate/aerotui") == "$executable_size" && $(hash "$stage/candidate/aerotui") == "$expected_sha" ]] || fail 'Executable SHA-256 or size mismatch; installation was not changed'
if [[ "$platform" == darwin ]]; then
    [[ "$executable_size" -ge 32 && $(od -An -tx1 -N4 "$stage/candidate/aerotui" | tr -d ' \n') == cffaedfe && \
       $(od -An -tx1 -j4 -N4 "$stage/candidate/aerotui" | tr -d ' \n') == "$macho_cpu" && \
       $(od -An -tx1 -j12 -N4 "$stage/candidate/aerotui" | tr -d ' \n') == 02000000 ]] || fail 'Executable does not match this native macOS target'
else
    [[ "$executable_size" -ge 64 && $(od -An -tx1 -N7 "$stage/candidate/aerotui" | tr -d ' \n') == 7f454c46020101 && \
       $(od -An -tx1 -j18 -N2 "$stage/candidate/aerotui" | tr -d ' \n') == "$machine" ]] || fail 'Executable does not match this native Linux target'
    elf_type=$(od -An -tx1 -j16 -N2 "$stage/candidate/aerotui" | tr -d ' \n')
    [[ "$elf_type" == 0200 || "$elf_type" == 0300 ]] || fail 'ELF file is not an executable'
fi
chmod 700 -- "$stage/candidate/aerotui"
printf 'AeroTUI v%s\n' "$version" > "$stage/expected-version"
bounded 15s bash -c 'ulimit -f 4; exec "$@"' aerotui-version env AEROTUI_HOME="$stage/home" TMPDIR="$stage/tmp" XDG_CONFIG_HOME="$stage/home" \
    XDG_CACHE_HOME="$stage/home" XDG_DATA_HOME="$stage/home" XDG_STATE_HOME="$stage/home" \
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
if [[ "$platform" == darwin ]]; then
    [[ ! -e "$runtime/$release" && ! -L "$runtime/$release" ]] || fail 'New managed release path already exists'
    mv -f -- "$stage/candidate" "$runtime/$release"
else
    mv -T -- "$stage/candidate" "$runtime/$release"
fi
ensure_entry
activate "$release"
printf 'Installed AeroTUI %s. Start it with:\n' "$version"
printf '  %q\n' "$entry"
case ":${PATH:-}:" in
    *":$prefix/bin:"*) ;;
    *) printf 'The bin directory is not on PATH. The full command above works; no shell files were edited.\n';;
esac

printf "Optional engines: open AeroTUI and use Setup when you need higher-fidelity analysis.\n"
