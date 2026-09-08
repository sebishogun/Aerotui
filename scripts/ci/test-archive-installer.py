#!/usr/bin/env python3
"""Real archive/filesystem controls; only the synthetic executable probe is mocked."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import unittest

INSTALLER = Path(__file__).resolve().parents[1] / 'install.sh'
EPOCH = 1788800000


def digest(data):
    return hashlib.sha256(data).hexdigest()


def tar_bytes(data, name=b'aerotui', kind=b'0', epoch=EPOCH):
    header = bytearray(512)
    header[:len(name)] = name
    for offset, width, number in [(100, 8, 0o755), (108, 8, 0), (116, 8, 0),
                                   (124, 12, len(data)), (136, 12, epoch),
                                   (329, 8, 0), (337, 8, 0)]:
        header[offset:offset + width] = f'{number:0{width - 1}o}\0'.encode()
    header[148:156] = b'        '
    header[156:157] = kind
    header[257:265] = b'ustar\00000'
    header[148:156] = f'{sum(header):06o}\0 '.encode()
    return bytes(header) + data + bytes((-len(data)) % 512 + 1024)


class ArchiveInstallerTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aerotui-archive-controls-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.prefix = self.root / "student's install"
        commands = self.root / 'commands'
        commands.mkdir()
        self.env = dict(os.environ, PATH=f'{commands}:/usr/bin:/bin',
                        PROBE_RECORD=str(self.root / 'probes'))
        probe = commands / 'timeout'
        probe.write_text('''#!/bin/bash
for argument in "$@"; do
  if [[ "${!#}" == --version && "$argument" == */candidate/aerotui ]]; then
    printf 'probe\\n' >> "$PROBE_RECORD"
    tail -c +65 "$argument" | head -n 1
    exit 0
  fi
done
exec /usr/bin/timeout "$@"
''')
        probe.chmod(0o700)
        self.manifest = self.root / 'candidate-manifest.json'
        self.archive = self.root / 'candidate.tar.gz'
        self.make_candidate()

    def make_candidate(self, version='0.7.2', name=b'aerotui', kind=b'0', machine=62):
        header = bytearray(64)
        header[:7] = b'\x7fELF\x02\x01\x01'
        header[16:20] = b'\x02\x00' + machine.to_bytes(2, 'little')
        self.executable = bytes(header) + f'AeroTUI v{version}\n'.encode()
        self.set_archive(tar_bytes(self.executable, name, kind))
        asset_name = f'aerotui-{version}-linux-x64.tar.gz'
        self.document = dict(schemaVersion=1, kind='candidate', version=version,
                             sourceCommit='a' * 40, sourceDateEpoch=EPOCH, artifacts=[dict(
            target='bun-linux-x64', version=version, sourceCommit='a' * 40,
            platform='linux', architecture='x64',
            archive=dict(name=asset_name, size=self.archive.stat().st_size,
                         sha256=digest(self.archive.read_bytes()),
                         url=f'https://github.com/sebishogun/Aerotui/releases/download/v{version}/{asset_name}'),
            executable=dict(name='aerotui', size=len(self.executable), sha256=digest(self.executable)),
            nativeVerification=None, sbom=None, buildInputs=None, provenance=None,
            signature=dict(status='missing'), notarization='not-applicable')])
        self.save_manifest()

    def set_archive(self, tar):
        archive = bytearray(gzip.compress(tar, compresslevel=9, mtime=0))
        archive[9] = 255
        self.archive.write_bytes(archive)

    def save_manifest(self):
        self.manifest.write_text(json.dumps(self.document))

    def args(self, action=None, version='0.7.2'):
        common = ['bash', str(INSTALLER), '--prefix', str(self.prefix), '--yes']
        return common + ([action] if action else ['--version', version, '--manifest',
                                                  str(self.manifest), '--archive', str(self.archive)])

    def run_install(self, success=True, **kwargs):
        result = subprocess.run(self.args(**kwargs), env=self.env, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        self.assert_clean()
        return result

    def current(self):
        return self.prefix / 'bin/aerotui'

    def assert_clean(self):
        runtime = self.prefix / 'lib/aerotui-runtime'
        self.assertFalse((runtime / '.lock').exists())
        self.assertEqual(list(runtime.glob('.stage-*')), [])

    def test_install_repeat_upgrade_rollback_repair_uninstall(self):
        data = self.root / 'student-data'
        data.mkdir()
        sentinel = data / 'session.json'
        sentinel.write_text('{"saved":"polar"}')
        self.env['AEROTUI_HOME'] = str(data)
        original = self.executable
        self.run_install()
        self.assertEqual(self.current().read_bytes(), original)
        first = self.current().resolve()
        self.run_install()
        self.assertEqual(self.current().resolve(), first)
        self.make_candidate('0.7.3')
        self.run_install(version='0.7.3')
        self.assertEqual(self.current().read_bytes(), self.executable)
        self.run_install(action='--rollback')
        self.assertEqual(self.current().read_bytes(), original)
        self.current().resolve().write_bytes(b'damaged')
        self.make_candidate()
        self.run_install()
        self.assertEqual(self.current().read_bytes(), original)
        self.current().resolve().chmod(0o600)
        self.run_install()
        self.assertTrue(os.access(self.current(), os.X_OK))
        self.current().unlink()
        self.run_install()
        self.assertEqual(self.current().read_bytes(), original)
        self.run_install(action='--uninstall')
        self.assertFalse(self.current().is_symlink())
        self.assertEqual(sentinel.read_text(), '{"saved":"polar"}')

    def test_bad_archives_never_execute_or_replace_installed_program(self):
        self.run_install()
        original = self.current().read_bytes()
        probes = (self.root / 'probes').read_bytes()
        for name, kind in [(b'../escape', b'0'), (b'/tmp/escape', b'0'),
                           (b'aerotui', b'2'), (b'aerotui', b'1'), (b'aerotui/child', b'0')]:
            with self.subTest(name=name, kind=kind):
                self.make_candidate(name=name, kind=kind)
                self.run_install(success=False)
                self.assertEqual(self.current().read_bytes(), original)
                self.assertEqual((self.root / 'probes').read_bytes(), probes)
        self.make_candidate()
        self.archive.write_bytes(b'not gzip and not the expected digest')
        self.run_install(success=False)
        self.assertEqual((self.root / 'probes').read_bytes(), probes)

    def test_duplicate_and_unsafe_manifest_fields_are_rejected_before_probe(self):
        for mutation in [lambda d: d['artifacts'].append(d['artifacts'][0].copy()),
                         lambda d: d.update(version='0.7.3'),
                         lambda d: d.update(kind='release'),
                         lambda d: d['artifacts'][0]['archive'].update(url='http://example.com/a'),
                         lambda d: d['artifacts'][0]['archive'].update(name='../aerotui'),
                         lambda d: d['artifacts'][0]['executable'].update(size=536870913),
                         lambda d: d['artifacts'][0].update(architecture='arm64'),
                         lambda d: d.update(unexpected=True)]:
            self.make_candidate()
            mutation(self.document)
            self.save_manifest()
            self.run_install(success=False)
        for text in ['{"schemaVersion":1,"schemaVersion":1}',
                     self.manifest.read_text().replace('"version":', '"version":"0.7.2","\\u0076ersion":', 1),
                     '{"a":' * 30 + '0' + '}' * 30, '{"a":NaN}']:
            self.manifest.write_text(text)
            self.run_install(success=False)
        self.assertFalse((self.root / 'probes').exists())

    def test_wrong_executable_digest_target_and_version_preserve_install(self):
        self.run_install()
        original = self.current().read_bytes()
        for mode in ['digest', 'target', 'version']:
            self.make_candidate(machine=183 if mode == 'target' else 62,
                                version='0.7.3' if mode == 'version' else '0.7.2')
            if mode == 'digest':
                self.document['artifacts'][0]['executable']['sha256'] = '0' * 64
                self.save_manifest()
            self.run_install(success=False)
            self.assertEqual(self.current().read_bytes(), original)

    def test_foreign_entry_and_symlinked_prefix_are_preserved(self):
        self.current().parent.mkdir(parents=True)
        self.current().write_text('foreign')
        self.run_install(success=False)
        self.assertEqual(self.current().read_text(), 'foreign')
        self.prefix = self.root / 'linked-prefix'
        elsewhere = self.root / 'elsewhere'
        elsewhere.mkdir()
        self.prefix.symlink_to(elsewhere, target_is_directory=True)
        self.run_install(success=False)
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_plan_has_no_destination_effects(self):
        result = subprocess.run(self.args() + ['--plan'], env=self.env,
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(str(self.prefix), result.stdout)
        self.assertFalse(self.prefix.exists())

    def test_payload_boundaries(self):
        for length in [511, 512, 513, 1024, 4097]:
            with self.subTest(length=length):
                self.make_candidate()
                self.executable += bytes(length - len(self.executable))
                self.set_archive(tar_bytes(self.executable))
                row = self.document['artifacts'][0]
                row['archive'].update(size=self.archive.stat().st_size, sha256=digest(self.archive.read_bytes()))
                row['executable'].update(size=length, sha256=digest(self.executable))
                self.save_manifest()
                self.run_install()
                self.assertEqual(self.current().read_bytes(), self.executable)

    def test_epoch_boundaries(self):
        for epoch in [315532800, 4354819198]:
            self.make_candidate()
            self.set_archive(tar_bytes(self.executable, epoch=epoch))
            self.document['sourceDateEpoch'] = epoch
            self.document['artifacts'][0]['archive'].update(
                size=self.archive.stat().st_size, sha256=digest(self.archive.read_bytes()))
            self.save_manifest()
            self.run_install()

    def test_literal_backslash_and_unicode_in_destination(self):
        self.prefix = self.root / 'student\\files café'
        self.run_install()
        self.assertEqual(self.current().read_bytes(), self.executable)

    def test_existing_lock_is_preserved(self):
        self.run_install()
        lock = self.prefix / 'lib/aerotui-runtime/.lock'
        lock.mkdir()
        try:
            result = subprocess.run(self.args(), env=self.env, capture_output=True, text=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertTrue(lock.is_dir())
        finally:
            lock.rmdir()

    def test_local_input_symlinks_are_rejected(self):
        for attribute in ['manifest', 'archive']:
            original = getattr(self, attribute)
            link = self.root / f'{attribute}-link'
            link.symlink_to(original)
            setattr(self, attribute, link)
            self.run_install(success=False)
            setattr(self, attribute, original)
        self.assertFalse((self.root / 'probes').exists())

    def test_upgrade_from_raw_installer_preserves_rollback(self):
        raw = self.root / 'raw-aerotui'
        raw.write_bytes(self.executable)
        result = subprocess.run(['bash', str(INSTALLER.parent / 'install-native-linux.sh'),
                                 '--prefix', str(self.prefix), '--yes', '--version', '0.7.2',
                                 '--artifact', str(raw), '--sha256', digest(self.executable)],
                                env=self.env, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.make_candidate('0.7.3')
        self.run_install(version='0.7.3')
        self.assertEqual(self.current().read_bytes(), self.executable)
        self.run_install(action='--rollback')
        self.assertEqual(self.current().read_bytes(), raw.read_bytes())

    def test_extra_members_padding_gzip_corruption_and_expansion_limit(self):
        for mode in ['member', 'padding', 'crc', 'expansion']:
            with self.subTest(mode=mode):
                self.make_candidate()
                tar = bytearray(tar_bytes(self.executable))
                if mode == 'member':
                    tar += tar_bytes(b'extra', b'second')
                elif mode == 'padding':
                    tar[-1] = 1
                elif mode == 'expansion':
                    tar += bytes(1024 * 1024)
                self.set_archive(tar)
                if mode == 'crc':
                    archive = bytearray(self.archive.read_bytes())
                    archive[-8] ^= 1
                    self.archive.write_bytes(archive)
                self.document['artifacts'][0]['archive'].update(
                    size=self.archive.stat().st_size, sha256=digest(self.archive.read_bytes()))
                self.save_manifest()
                self.run_install(success=False)
        self.assertFalse((self.root / 'probes').exists())

    def test_manifest_parser_rejects_malformed_json_and_resource_exhaustion(self):
        valid = self.manifest.read_text()
        for text in [valid + '{}', valid[:-1], valid.replace('"schemaVersion": 1', '"schemaVersion": 01'),
                     valid.replace('"schemaVersion": 1', '"schemaVersion": 1e0'),
                     valid.replace('"schemaVersion": 1', '"schemaVersion": true'),
                     valid.replace('"sourceCommit":', '"version sourceCommit":"unused","sourceCommit":', 1),
                     valid.replace('"version":', '"\\u0076ersion":"0.7.2","version":', 1),
                     valid.replace('"kind": "candidate"', '"kind": "candidate\\u0000"'),
                     ' ' * 1048577, '{"a":[' + ','.join(['0'] * 2049) + ']}']:
            self.manifest.write_text(text)
            self.run_install(success=False)
        self.assertFalse((self.root / 'probes').exists())

    def test_escaped_keys_and_formatted_manifest_are_valid(self):
        self.manifest.write_text(json.dumps(self.document, indent=2).replace('"version":', '"\\u0076ersion":'))
        self.run_install()
        self.assertEqual(self.current().read_bytes(), self.executable)

    def test_matching_arm64_row_is_selected_only_on_arm64(self):
        self.make_candidate(machine=183)
        row = self.document['artifacts'][0]
        row.update(target='bun-linux-arm64', architecture='arm64')
        row['archive']['name'] = row['archive']['name'].replace('x64', 'arm64')
        row['archive']['url'] = row['archive']['url'].replace('x64', 'arm64')
        self.save_manifest()
        self.run_install(success=False)
        uname = self.root / 'commands/uname'
        uname.write_text('#!/bin/bash\nif [[ "$1" == -m ]]; then echo aarch64; else echo Linux; fi\n')
        uname.chmod(0o700)
        self.run_install()
        self.assertEqual(self.current().read_bytes(), self.executable)

    def test_native_version_failure_preserves_current(self):
        self.run_install()
        previous = self.current().read_bytes()
        self.executable = self.executable.replace(b'v0.7.2', b'v0.7.3')
        self.set_archive(tar_bytes(self.executable))
        row = self.document['artifacts'][0]
        row['archive'].update(size=self.archive.stat().st_size, sha256=digest(self.archive.read_bytes()))
        row['executable']['sha256'] = digest(self.executable)
        self.save_manifest()
        result = self.run_install(success=False)
        self.assertIn('Native executable version', result.stderr)
        self.assertEqual(self.current().read_bytes(), previous)

    def network_fixture(self, mode='ok'):
        fixture = INSTALLER.parent.parent / 'src/__tests__/fixtures/release/release-manifest.json'
        release = json.loads(fixture.read_text())
        row = self.document['artifacts'][0]
        release['sourceDateEpoch'] = EPOCH
        selected = release['artifacts'][0]
        selected.update(archive=row['archive'], executable=row['executable'])
        selected['nativeVerification']['executableSha256'] = row['executable']['sha256']
        if mode == 'candidate':
            release = self.document
        elif mode == 'duplicate':
            release['artifacts'][1] = selected.copy()
        self.manifest.write_text(json.dumps(release))
        self.env.update(DOWNLOAD_MANIFEST=str(self.manifest), DOWNLOAD_SOURCE=str(self.archive),
                        DOWNLOAD_MODE=mode, NET_RUNNING=str(self.root / 'network-running'),
                        DOWNLOAD_REQUESTS=str(self.root / 'requests'))
        curl = self.root / 'commands/curl'
        curl.write_text('''#!/bin/bash
set -eu
printf '%s\\n' "$@" >> "$DOWNLOAD_REQUESTS"
output=''
while (($#)); do
  if [[ "$1" == --output ]]; then output=$2; shift 2; else url=$1; shift; fi
done
if [[ "$url" == */release-manifest.json ]]; then
  if [[ "$DOWNLOAD_MODE" == interrupted ]]; then
    printf '%s\\n' "$$" > "$NET_RUNNING"
    exec sleep 300
  fi
  cp -- "$DOWNLOAD_MANIFEST" "$output"
else
  if [[ "$DOWNLOAD_MODE" == partial ]]; then printf partial > "$output"; exit 22; fi
  cp -- "$DOWNLOAD_SOURCE" "$output"
fi
''')
        curl.chmod(0o700)

    def network_args(self):
        return ['bash', str(INSTALLER), '--prefix', str(self.prefix), '--yes', '--version', '0.7.2']

    def test_full_remote_manifest_download_uses_only_selected_immutable_asset(self):
        self.network_fixture()
        result = subprocess.run(self.network_args(), env=self.env, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.current().read_bytes(), self.executable)
        requests = (self.root / 'requests').read_text().splitlines()
        self.assertEqual([r for r in requests if r.startswith('https:')], [
            'https://github.com/sebishogun/Aerotui/releases/download/v0.7.2/release-manifest.json',
            self.document['artifacts'][0]['archive']['url']])
        self.assertEqual(requests.count('--proto-redir'), 2)
        self.assertEqual(requests.count('--max-filesize'), 2)
        self.assert_clean()

    def test_failed_download_and_invalid_remote_release_preserve_current(self):
        self.run_install()
        previous = self.current().read_bytes()
        probes = (self.root / 'probes').read_bytes()
        for mode in ['partial', 'candidate', 'duplicate']:
            self.network_fixture(mode)
            result = subprocess.run(self.network_args(), env=self.env, capture_output=True, text=True, timeout=20)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(self.current().read_bytes(), previous)
            self.assertEqual((self.root / 'probes').read_bytes(), probes)
            self.assert_clean()

    def test_exited_transfer_cannot_leave_a_child_running(self):
        self.run_install()
        self.network_fixture()
        self.env['BACKGROUND_RECORD'] = str(self.root / 'background')
        curl = self.root / 'commands/curl'
        curl.write_text('''#!/bin/bash
sleep 300 & child=$!
printf '%s\\n' "$child" > "$BACKGROUND_RECORD"
exit 22
''')
        curl.chmod(0o700)
        try:
            # A surviving grandchild inherits pipes; use a file so that checking
            # its lifetime cannot itself hang while waiting for pipe EOF.
            with (self.root / 'transfer-child.log').open('w') as log:
                result = subprocess.run(self.network_args(), env=self.env, stdout=log, stderr=log, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            child = int((self.root / 'background').read_text())
            self.assertFalse(Path(f'/proc/{child}').exists(), 'Transfer child remains after its parent exited')
        finally:
            if (self.root / 'background').exists():
                child = int((self.root / 'background').read_text())
                try: os.kill(child, signal.SIGKILL)
                except ProcessLookupError: pass
                deadline = time.monotonic() + 2
                while Path(f'/proc/{child}').exists() and time.monotonic() < deadline:
                    time.sleep(.02)
                self.assertFalse(Path(f'/proc/{child}').exists(), 'Test-owned transfer child did not settle')
        self.assertEqual(self.current().read_bytes(), self.executable)
        self.assert_clean()

    def test_interrupted_download_is_settled_and_current_is_preserved(self):
        self.run_install()
        self.network_fixture('interrupted')
        with (self.root / 'interrupted.log').open('w') as log:
            process = subprocess.Popen(self.network_args(), env=self.env, stdout=log,
                                       stderr=log, start_new_session=True)
            try:
                deadline = time.monotonic() + 5
                while not (self.root / 'network-running').exists():
                    self.assertIsNone(process.poll())
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(.02)
                child = int((self.root / 'network-running').read_text())
                process.send_signal(signal.SIGTERM)
                self.assertEqual(process.wait(timeout=8), 143)
                self.assertFalse(Path(f'/proc/{child}').exists(), 'Owned download process remains')
                self.assertEqual(self.current().read_bytes(), self.executable)
                self.assert_clean()
            finally:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait(timeout=5)


if __name__ == '__main__':
    unittest.main()
