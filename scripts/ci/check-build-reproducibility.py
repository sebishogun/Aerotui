#!/usr/bin/env python3
"""Build one Git commit twice from fresh installs; compare unsigned executables. No publication."""
import argparse
import hashlib
import json
import mmap
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import sys
import time

TARGETS = {
    "bun-linux-x64": ("aerotui", ["core-linux-x64", "core-linux-x64-musl"]),
    "bun-linux-arm64": ("aerotui", ["core-linux-arm64", "core-linux-arm64-musl"]),
    "bun-windows-x64": ("aerotui.exe", ["core-win32-x64"]),
    "bun-darwin-x64": ("aerotui", ["core-darwin-x64"]),
    "bun-darwin-arm64": ("aerotui", ["core-darwin-arm64"]),
}
HASH = re.compile(r"[a-f0-9]{64}\Z")
cleaning_up = False


def digest(path):
    with Path(path).open("rb") as stream:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(chunk)
        return checksum.hexdigest()


def regular_file(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular artifact: {path}")


def read_json(path):
    regular_file(path)
    if path.stat().st_size > 1024 * 1024:
        raise ValueError(f"Manifest exceeds 1 MiB: {path}")
    return json.loads(path.read_text())


def verify_machine(binary, target):
    """Inspect the executable itself rather than trusting its filename or sidecar."""
    regular_file(binary)
    with binary.open("rb") as stream:
        header = stream.read(64)
        if target.startswith("bun-linux-"):
            machine = 183 if target.endswith("arm64") else 62
            valid = len(header) == 64 and header[:6] == b"\x7fELF\x02\x01" and struct.unpack_from("<H", header, 18)[0] == machine
        elif target == "bun-windows-x64":
            valid = False
            if len(header) == 64 and header[:2] == b"MZ":
                offset = struct.unpack_from("<I", header, 60)[0]
                if 64 <= offset <= binary.stat().st_size - 26:
                    stream.seek(offset)
                    pe = stream.read(26)
                    valid = pe[:4] == b"PE\0\0" and struct.unpack_from("<H", pe, 4)[0] == 0x8664 and struct.unpack_from("<H", pe, 24)[0] == 0x20B
        else:
            machine = 0x0100000C if target.endswith("arm64") else 0x01000007
            valid = len(header) == 64 and header[:4] == b"\xcf\xfa\xed\xfe" and struct.unpack_from("<I", header, 4)[0] == machine
    if not valid:
        raise ValueError(f"Executable format/architecture does not match {target}: {binary}")


def artifact_record(binary, target, cache):
    verify_machine(binary, target)
    sidecar = read_json(Path(str(binary) + ".native.json"))
    binary_hash = digest(binary)
    if sidecar.get("binary") != binary_hash:
        raise ValueError(f"Executable digest differs from its sidecar: {target}")
    libraries = sidecar.get("libraries")
    expected = TARGETS[target][1]
    if not isinstance(libraries, list) or any(not isinstance(item, dict) for item in libraries) or sorted(item.get("target", "") for item in libraries) != sorted(expected):
        raise ValueError(f"Missing, duplicate or unexpected native libraries: {target}")
    with binary.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as executable:
        for library in libraries:
            key, checksum, native = library.get("key", ""), library.get("sha256", ""), library["target"]
            if not isinstance(key, str) or not HASH.fullmatch(key) or not isinstance(checksum, str) or not HASH.fullmatch(checksum):
                raise ValueError(f"Invalid native identity: {native}")
            directory = cache / f"{native}-{key}"
            if directory.is_symlink():
                raise ValueError(f"Native cache entry is a symlink: {directory}")
            filename = "opentui.dll" if "win32" in native else "libopentui.dylib" if "darwin" in native else "libopentui.so"
            path = directory / filename
            regular_file(path)
            manifest = read_json(directory / "manifest.json")
            if manifest.get("key") != key or manifest.get("target") != native or manifest.get("sha256") != checksum or digest(path) != checksum:
                raise ValueError(f"Native artifact/manifest mismatch: {native}")
            if executable.find(path.read_bytes()) < 0:
                raise ValueError(f"Verified native bytes are missing from executable: {native}")
    return {"target": target, "bytes": binary.stat().st_size, "sha256": binary_hash, "libraries": libraries}


def compare_records(left, right, targets):
    if set(left) != set(targets) or set(right) != set(targets):
        raise ValueError("Both builds must contain exactly the requested targets")
    for target in targets:
        if left[target] != right[target]:
            raise ValueError(
                f"Builds are not byte-identical: {target}\n"
                f"  left:  {json.dumps(left[target], sort_keys=True)}\n"
                f"  right: {json.dumps(right[target], sort_keys=True)}"
            )


def candidate_records(directory, cache, targets):
    return {target: artifact_record(directory / (f"aerotui-{target.removeprefix('bun-')}" + (".exe" if target == "bun-windows-x64" else "")), target, cache) for target in targets}


def group_alive(group):
    if sys.platform.startswith("linux"):
        for path in Path("/proc").glob("[0-9]*/stat"):
            try:
                content = path.read_text()
                fields = content[content.rfind(")") + 2:].split()
                if int(fields[2]) == group and fields[0] not in ("Z", "X"):
                    return True
            except (FileNotFoundError, ProcessLookupError, PermissionError):
                continue
        return False
    try:
        os.killpg(group, 0)
        return True
    except ProcessLookupError:
        return False


def run_owned(command, cwd, env, log, timeout, steps):
    global cleaning_up
    started = time.monotonic()
    with log.open("wb") as output:
        child = subprocess.Popen(command, cwd=cwd, env=env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        step = {"command": command, "log": log.name, "pid": child.pid}
        steps.append(step)
        try:
            code = child.wait(timeout=timeout)
            step["exit_code"] = code
            if code != 0:
                tail = ""
                try:
                    lines = log.read_text(errors="replace").splitlines()
                    if lines:
                        tail = "\n--- tail of " + log.name + " ---\n" + "\n".join(lines[-40:])
                except OSError:
                    pass
                raise RuntimeError(f"{command[0]} exited {code}; see {log}{tail}")
        finally:
            previous = cleaning_up
            cleaning_up = True
            try:
                try:
                    os.killpg(child.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    child.poll()
                    if not group_alive(child.pid):
                        break
                    time.sleep(0.05)
                if group_alive(child.pid):
                    os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=5)
                deadline = time.monotonic() + 2
                while group_alive(child.pid) and time.monotonic() < deadline:
                    time.sleep(0.05)
                step.update(elapsed_seconds=round(time.monotonic() - started, 3), group_gone=not group_alive(child.pid))
                if not step["group_gone"]:
                    raise RuntimeError(f"Owned build process group survived cleanup: {child.pid}")
            finally:
                cleaning_up = previous


def capture(command, cwd):
    return subprocess.check_output(command, cwd=cwd, stderr=subprocess.PIPE, text=True, timeout=30).strip()


def remove_working_directories(work, report):
    try:
        shutil.rmtree(work)
        report["working_directories_removed"] = True
    except BaseException as error:
        report["status"] = "failed"
        report["cleanup_error"] = f"{type(error).__name__}: {error}"
        raise


def main():
    global cleaning_up
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=lambda path: Path(path).resolve(), default=Path(__file__).resolve().parents[2])
    parser.add_argument("--revision", default="HEAD", help="Git commit/ref to export; working-tree edits are never included")
    parser.add_argument("--bun", type=lambda path: Path(path).resolve(strict=True), required=True)
    parser.add_argument("--target", action="append", choices=TARGETS, required=True)
    parser.add_argument("--output", type=lambda path: Path(path).resolve(), required=True, help="New evidence directory; must not exist")
    parser.add_argument("--candidate-dir", type=lambda path: Path(path).resolve(strict=True), help="Also require the release files in this directory to match both rebuilds")
    parser.add_argument("--candidate-cache", type=lambda path: Path(path).resolve(strict=True), help="Native cache used to produce the candidate sidecars (requires --candidate-dir)")
    args = parser.parse_args()
    if os.name != "posix":
        parser.error("This build driver requires a POSIX host; it can cross-compile the Windows target")
    if len(set(args.target)) != len(args.target):
        parser.error("Duplicate targets are not allowed")
    if bool(args.candidate_dir) != bool(args.candidate_cache):
        parser.error("--candidate-dir and --candidate-cache must be supplied together")
    commit = capture(["git", "rev-parse", "--verify", "--end-of-options", f"{args.revision}^{{commit}}"], args.repo)
    if not re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", commit):
        raise ValueError("Git returned an invalid commit identity")
    args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
    report = {"schema_version": 1, "status": "running", "commit": commit, "driver_sha256": digest(Path(__file__)), "targets": args.target, "steps": [], "builds": {}, "native_execution_tested": False, "published": False}
    work = args.output / ".working"
    work.mkdir()
    def save():
        (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    def interrupted(signum, _frame):
        if not cleaning_up:
            raise SystemExit(128 + signum)
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupted)
    save()
    try:
        archive = args.output / "source.tar"
        run_owned(["git", "archive", "--format=tar", f"--output={archive}", commit], args.repo, os.environ.copy(), args.output / "source-export.log", 60, report["steps"])
        report["source_archive_sha256"] = digest(archive)
        epoch = capture(["git", "show", "-s", "--format=%ct", commit], args.repo)
        report["source_date_epoch"] = int(epoch)
        report["bun"] = {"version": capture([str(args.bun), "--version"], args.repo), "sha256": digest(args.bun)}
        for label, directory_name in (("a", "source-a"), ("b", "source-b é with spaces")):
            source = work / directory_name
            source.mkdir()
            env = os.environ.copy()
            for name in ("AEROTUI_NATIVE_CACHE", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
                env.pop(name, None)
            for variable, directory in (("AEROTUI_HOME", "app-data"), ("TMPDIR", "tmp")):
                path = work / f"{label}-{directory}"
                path.mkdir()
                env[variable] = str(path)
            env["SOURCE_DATE_EPOCH"] = epoch
            # HOME is intentionally preserved; source installs use the normal verified Bun cache.
            run_owned(["tar", "-xf", str(archive), "-C", str(source)], work, env, args.output / f"{label}-extract.log", 60, report["steps"])
            package = read_json(source / "package.json")
            expected_bun = package.get("packageManager", "").removeprefix("bun@")
            if report["bun"]["version"] != expected_bun:
                raise ValueError(f"Build requires Bun {expected_bun}, got {report['bun']['version']}")
            report.update(version=package["version"], lockfile_sha256=digest(source / "bun.lock"))
            print(f"[{label}] Fresh frozen install", flush=True)
            run_owned([str(args.bun), "install", "--frozen-lockfile"], source, env, args.output / f"{label}-install.log", 1800, report["steps"])
            records = {}
            report["builds"][label] = records
            for target in args.target:
                print(f"[{label}] Building {target}", flush=True)
                destination = args.output / label / target
                destination.mkdir(parents=True)
                binary = destination / TARGETS[target][0]
                run_owned([str(args.bun), "run", "scripts/build.ts", f"--target={target}", "--outfile", str(binary)], source, env, args.output / f"{label}-{target}.log", 1800, report["steps"])
                cache = source / "node_modules/.cache/aerotui-native"
                records[target] = artifact_record(binary, target, cache)
                for native in records[target]["libraries"]:
                    native_source = cache / f"{native['target']}-{native['key']}"
                    shutil.copytree(native_source, destination / "native" / native['target'])
                save()
            shutil.rmtree(source)
        compare_records(report["builds"]["a"], report["builds"]["b"], args.target)
        if args.candidate_dir:
            report["builds"]["candidate"] = candidate_records(args.candidate_dir, args.candidate_cache, args.target)
            compare_records(report["builds"]["a"], report["builds"]["candidate"], args.target)
            report["candidate_matches"] = True
        report["status"] = "passed"
        print(f"Byte-identical builds: {', '.join(args.target)}", flush=True)
    except BaseException as error:
        report["status"] = "cancelled" if isinstance(error, (KeyboardInterrupt, SystemExit)) else "failed"
        report["error"] = f"{type(error).__name__}: {error}"
        raise
    finally:
        cleaning_up = True
        try:
            remove_working_directories(work, report)
        finally:
            save()


if __name__ == "__main__":
    main()
