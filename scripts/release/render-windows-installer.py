#!/usr/bin/env python3
"""Generate the one-file PowerShell installer; --check detects stale embedded code."""
import argparse
import hashlib
from pathlib import Path

repo = Path(__file__).resolve().parents[2]
source = repo / 'scripts/release/windows-installer'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check', action='store_true')
args = parser.parse_args()
helpers = ['Artifacts.cs', 'DeflateBoundary.cs', 'FileOperations.cs', 'NativeProbe.cs', 'PrivateDirectory.cs', 'Transport.cs']
code = '\n'.join((source / name).read_text().rstrip() for name in helpers)
if any(line.strip() == "'@" for line in code.splitlines()):
    raise ValueError('Helper source would terminate its PowerShell literal')
template = (source / 'install.ps1.tmpl').read_text()
if template.count('@@HELPER_SOURCE@@') != 1:
    raise ValueError('Expected exactly one helper-source placeholder')
namespace = 'AeroTuiInstaller_' + hashlib.sha256(code.encode()).hexdigest()[:16]
result = template.replace('@@HELPER_SOURCE@@', code).replace('AeroTuiInstaller', namespace)
target = repo / 'scripts/install.ps1'
if args.check:
    if not target.is_file() or target.read_text() != result:
        raise SystemExit('scripts/install.ps1 is stale; run python3 scripts/release/render-windows-installer.py')
    print('Standalone Windows installer matches maintained sources')
else:
    target.write_text(result)
    print('Rendered scripts/install.ps1')
