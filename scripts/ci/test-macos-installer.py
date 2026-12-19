#!/usr/bin/env python3
"""macOS command-contract tests on Linux. NOT native macOS acceptance.

Real filesystem/archive/lifecycle operations; BSD argv adapters, host identity
and synthetic Mach-O version probes are mocked explicitly. AEROTUI_TEST_BASH
can select Bash 3.2 for language/runtime compatibility checks.
"""
import importlib.util
import os
from pathlib import Path
import signal
import subprocess
import time
import unittest

spec = importlib.util.spec_from_file_location('archive_controls', Path(__file__).with_name('test-archive-installer.py'))
archive_controls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive_controls)


class MacInstallerTests(archive_controls.ArchiveInstallerTests):
    def setUp(self):
        super().setUp()
        self.env['AEROTUI_TEST_BASH'] = os.environ.get('AEROTUI_TEST_BASH', '/bin/bash')
        self.env['GNU_RECORD'] = str(self.root / 'forbidden-gnu')
        self.env['BACKGROUND_RECORD'] = str(self.root / 'background')
        self.command('uname', '''if [[ "$1" == -m ]]; then echo x86_64; else echo Darwin; fi''')
        self.command('timeout', '''echo timeout >> "$GNU_RECORD"; exit 98''')
        self.command('sha256sum', '''echo sha256sum >> "$GNU_RECORD"; exit 98''')
        self.command('shasum', '''[[ "$#" == 2 && "$1" == -a && "$2" == 256 ]] || exit 98
exec /usr/bin/sha256sum''')
        self.command('stat', '''[[ "$1" == -f ]] || { echo "stat $*" >> "$GNU_RECORD"; exit 98; }
case "$2" in %u) format=%u;; %Lp) format=%a;; %z) format=%s;; *) exit 98;; esac
shift 2
exec /usr/bin/stat -c "$format" "$@"''')
        self.command('mv', '''case "$1" in
  -fh) shift; exec /usr/bin/mv -Tf "$@";;
  -f) shift; exec /usr/bin/mv -f "$@";;
  *) echo "mv $*" >> "$GNU_RECORD"; exit 98;;
esac''')
        self.command('chmod', '''if [[ "$1" != -* && "${2:-}" == "--" ]]; then
  echo "chmod $*" >> "$GNU_RECORD"
  printf 'chmod: --: No such file or directory\\n' >&2
  exit 1
fi
exec /usr/bin/chmod "$@"''')
        self.command('bash', '''for argument in "$@"; do
  if [[ "${!#}" == --version && "$argument" == */candidate/aerotui ]]; then
    printf 'probe\\n' >> "$PROBE_RECORD"
    if [[ "${PROBE_MODE:-}" == hang ]]; then
      trap "" TERM
      printf '%s\\n' "$$" > "$BACKGROUND_RECORD"
      exec sleep 300
    fi
    tail -c +65 "$argument" | head -n 1
    exit 0
  fi
done
exec "$AEROTUI_TEST_BASH" "$@"''')

    def command(self, name, body):
        path = self.root / 'commands' / name
        path.write_text('#!/bin/bash\nset -eu\n' + body + '\n')
        path.chmod(0o700)

    def make_candidate(self, version='0.7.2', name=b'aerotui', kind=b'0', machine=62):
        super().make_candidate(version, name, kind, machine)
        header = bytearray(64)
        header[:4] = b'\xcf\xfa\xed\xfe'
        header[4:8] = (0x1000007 if machine == 62 else 0x100000c).to_bytes(4, 'little')
        header[12:16] = (2).to_bytes(4, 'little')
        self.executable = bytes(header) + self.executable[64:]
        self.set_archive(archive_controls.tar_bytes(self.executable, name, kind))
        row = self.document['artifacts'][0]
        row.update(target='bun-darwin-x64', platform='darwin', notarization='missing')
        row['archive'].update(name=row['archive']['name'].replace('linux', 'darwin'),
                              url=row['archive']['url'].replace('linux', 'darwin'),
                              size=self.archive.stat().st_size, sha256=archive_controls.digest(self.archive.read_bytes()))
        row['executable']['sha256'] = archive_controls.digest(self.executable)
        self.save_manifest()

    def assert_clean(self):
        super().assert_clean()
        self.assertFalse((self.root / 'forbidden-gnu').exists(), 'macOS path called a GNU-only utility or flag')

    def network_fixture(self, mode='ok'):
        super().network_fixture(mode)
        if mode not in ['candidate', 'duplicate']:
            import json
            document = json.loads(self.manifest.read_text())
            # Undo the Linux fixture replacement, then bind the Darwin row.
            original = json.loads((archive_controls.INSTALLER.parent.parent / 'src/__tests__/fixtures/release/release-manifest.json').read_text())
            document['artifacts'][0] = original['artifacts'][0]
            selected = document['artifacts'][3]
            selected.update(archive=self.document['artifacts'][0]['archive'], executable=self.document['artifacts'][0]['executable'])
            selected['nativeVerification']['executableSha256'] = self.document['artifacts'][0]['executable']['sha256']
            self.manifest.write_text(json.dumps(document))

    def test_matching_arm64_row_is_selected_only_on_arm64(self):
        self.make_candidate(machine=183)
        row = self.document['artifacts'][0]
        row.update(target='bun-darwin-arm64', architecture='arm64')
        row['archive']['name'] = row['archive']['name'].replace('x64', 'arm64')
        row['archive']['url'] = row['archive']['url'].replace('x64', 'arm64')
        self.save_manifest()
        self.run_install(success=False)
        self.command('uname', '''if [[ "$1" == -m ]]; then echo arm64; else echo Darwin; fi''')
        self.run_install()
        self.assertEqual(self.current().read_bytes(), self.executable)

    def test_non_executable_macho_is_rejected_before_native_probe(self):
        self.run_install()
        original = self.current().read_bytes()
        probes = (self.root / 'probes').read_bytes()
        for mode in ['fat', 'dylib', 'truncated']:
            with self.subTest(mode=mode):
                self.make_candidate()
                header = bytearray(self.executable)
                if mode == 'fat':
                    header[:4] = b'\xca\xfe\xba\xbe'
                elif mode == 'dylib':
                    header[12:16] = (6).to_bytes(4, 'little')
                else:
                    header = header[:16]
                self.executable = bytes(header)
                self.set_archive(archive_controls.tar_bytes(self.executable))
                row = self.document['artifacts'][0]
                row['archive'].update(size=self.archive.stat().st_size,
                                      sha256=archive_controls.digest(self.archive.read_bytes()))
                row['executable'].update(size=len(self.executable),
                                         sha256=archive_controls.digest(self.executable))
                self.save_manifest()
                self.run_install(success=False)
                self.assertEqual(self.current().read_bytes(), original)
                self.assertEqual((self.root / 'probes').read_bytes(), probes)

    @unittest.skip('Legacy raw installer is Linux-only; migration is covered by Linux controls')
    def test_upgrade_from_raw_installer_preserves_rollback(self):
        pass

    def test_hung_native_probe_times_out_and_escalates_cleanup(self):
        self.run_install()
        self.env['PROBE_MODE'] = 'hang'
        started = time.monotonic()
        try:
            result = subprocess.run(self.args(), env=self.env, capture_output=True, text=True, timeout=30)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Native executable verification failed', result.stderr)
            self.assertLess(time.monotonic() - started, 23)
            child = int((self.root / 'background').read_text())
            self.assertFalse(Path(f'/proc/{child}').exists(), 'Hung native probe remains')
        finally:
            if (self.root / 'background').exists():
                child = int((self.root / 'background').read_text())
                try: os.kill(child, signal.SIGKILL)
                except ProcessLookupError: pass
                deadline = time.monotonic() + 2
                while Path(f'/proc/{child}').exists() and time.monotonic() < deadline:
                    time.sleep(.02)
                self.assertFalse(Path(f'/proc/{child}').exists(), 'Test-owned probe did not settle')
        self.assertEqual(self.current().read_bytes(), self.executable)
        self.assert_clean()


if __name__ == '__main__':
    unittest.main()
