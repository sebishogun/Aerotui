#!/usr/bin/env python3
"""Pinned Linux PowerShell controls, with bounded owned jobs. Not native Windows acceptance."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

REPO = Path(__file__).resolve().parents[2]
PIN = dict(version='7.4.19', name='powershell-7.4.19-linux-x64.tar.gz', size=72545246,
           sha256='1b023e097b0e0546ad9566f7a2126cbe0eb8455fa7b0c5de558e317b8ddc16c8',
           url='https://github.com/PowerShell/PowerShell/releases/download/v7.4.19/powershell-7.4.19-linux-x64.tar.gz')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def validate(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size != PIN['size'] or digest(path) != PIN['sha256']:
        raise ValueError('PowerShell tool archive does not match the recorded release pin')


def download(destination):
    with urllib.request.urlopen(PIN['url'], timeout=30) as response, destination.open('xb') as output:
        remaining = PIN['size'] + 1
        while remaining:
            chunk = response.read(min(1024 * 1024, remaining))
            if not chunk:
                break
            output.write(chunk)
            remaining -= len(chunk)
    validate(destination)


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True, help='New private evidence directory')
    parser.add_argument('--archive', type=Path, help='Previously downloaded archive; exact pin still required')
    parser.add_argument('--archive-cache', type=Path, help='Existing dedicated cache directory; cache verified archive only')
    args = parser.parse_args()
    if platform.system() != 'Linux' or platform.machine() != 'x86_64':
        raise SystemExit('This helper runs Linux x64 command controls, not native Windows acceptance')
    output = args.output.absolute()
    if any(p.is_symlink() for p in [output, *output.parents]) or not output.parent.is_dir():
        raise SystemExit('Output must have an existing parent without links')
    output.mkdir(mode=0o700)
    spec = importlib.util.spec_from_file_location('owned', REPO / 'scripts/ci/check-build-reproducibility.py')
    owned = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(owned)
    report = dict(status='running', scope=__doc__, pin=PIN, steps=[])
    (output / 'tool-pin.json').write_text(json.dumps(PIN, indent=2) + '\n')
    work = output / '.work'
    work.mkdir(mode=0o700)
    env = dict(os.environ, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT='1',
               POWERSHELL_TELEMETRY_OPTOUT='1', POWERSHELL_UPDATECHECK='Off')
    for name, child in [('AEROTUI_HOME','data'), ('TMPDIR','tmp'), ('XDG_CONFIG_HOME','config'),
                        ('XDG_CACHE_HOME','cache'), ('XDG_STATE_HOME','state'), ('XDG_DATA_HOME','data')]:
        path = work / child
        path.mkdir(exist_ok=True)
        env[name] = str(path)
    cache = None
    try:
        archive = work / PIN['name']
        if args.archive_cache:
            cache_root = args.archive_cache.absolute()
            if not cache_root.is_dir() or any(p.is_symlink() for p in [cache_root, *cache_root.parents]):
                raise ValueError('Archive cache must be an existing dedicated directory without links')
            cache = cache_root / PIN['name']
        existing = args.archive if args.archive else cache if cache is not None and (cache.exists() or cache.is_symlink()) else None
        if existing is not None:
            validate(existing)
            shutil.copyfile(existing, archive)
            validate(archive)
            report['archiveSource'] = 'verified existing archive'
        else:
            owned.run_owned([sys.executable, str(Path(__file__).resolve()), '--download-worker', str(archive)], REPO, env,
                            output / 'download.log', 120, report['steps'])
            report['archiveSource'] = 'downloaded and verified'
            if cache is not None:
                descriptor, temporary = tempfile.mkstemp(prefix='.powershell-', dir=cache.parent)
                os.close(descriptor)
                temporary = Path(temporary)
                try:
                    shutil.copyfile(archive, temporary)
                    validate(temporary)
                    try: os.link(temporary, cache)
                    except FileExistsError: validate(cache)
                finally:
                    temporary.unlink()
        tool = work / 'powershell'
        tool.mkdir(mode=0o700)
        with tarfile.open(archive) as members:
            # Hash verified first. The data filter still confines paths and links.
            members.extractall(tool, filter='data')
        (tool / 'pwsh').chmod(0o700)
        env['AEROTUI_TEST_POWERSHELL'] = str(tool / 'pwsh')
        owned.run_owned([str(tool / 'pwsh'), '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'],
                        REPO, env, output / 'version.log', 30, report['steps'])
        if (output / 'version.log').read_text().strip() != PIN['version']:
            raise ValueError('PowerShell runtime version did not match the archive pin')
        owned.run_owned([sys.executable, str(REPO / 'scripts/release/render-windows-installer.py'), '--check'],
                        REPO, env, output / 'generated.log', 30, report['steps'])
        owned.run_owned([sys.executable, str(REPO / 'scripts/ci/test-windows-installer.py')],
                        REPO, env, output / 'controls.log', 150, report['steps'])
        report['status'] = 'passed'
    except BaseException as error:
        report['status'] = 'failed'
        report['error'] = repr(error)
        raise
    finally:
        shutil.rmtree(work)
        report['workRemoved'] = not work.exists()
        (output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(dict(status=report['status'], workRemoved=report['workRemoved'], output=str(output))))


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--download-worker':
        download(Path(sys.argv[2]))
    else:
        run()
