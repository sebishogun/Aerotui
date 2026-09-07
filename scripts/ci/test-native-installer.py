#!/usr/bin/env python3
"""Black-box installer controls. Version execution is mocked; native acceptance is separate."""
import hashlib
import os
from pathlib import Path
import signal
import shlex
import subprocess
import tempfile
import time
import unittest

INSTALLER = Path(__file__).resolve().parents[1] / 'install-native-linux.sh'


class NativeInstallerTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='aerotui-install-controls-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.prefix = self.root / "student's install"
        self.commands = self.root / 'commands'
        self.commands.mkdir()
        # Exercise all real filesystem/hash/promotion work while replacing only
        # the candidate --version process. These bytes are explicitly synthetic.
        timeout = self.commands / 'timeout'
        timeout.write_text('''#!/bin/bash
for argument in "$@"; do
  if [[ "${!#}" == --version && "$argument" == */candidate/aerotui ]]; then
    printf 'probe\\n' >> "$PROBE_RECORD"
    tail -c +21 "$argument"
    exit 0
  fi
done
exec /usr/bin/timeout "$@"
''')
        timeout.chmod(0o700)
        self.env = dict(os.environ, PATH=f'{self.commands}:/usr/bin:/bin',
                        PROBE_RECORD=str(self.root / 'probes'))
        self.artifact = self.binary('0.7.2')

    def binary(self, version, extra=b'', machine=62):
        path = self.root / f'candidate-{version}-{len(extra)}-{machine}'
        path.write_bytes(b'\x7fELF\x02\x01\x01' + bytes(11) + machine.to_bytes(2, 'little')
                         + f'AeroTUI v{version}\n'.encode() + extra)
        return path

    def args(self, artifact=None, version='0.7.2', digest=None, action=None):
        common = ['bash', str(INSTALLER), '--prefix', str(self.prefix), '--yes']
        if action:
            return common + [action]
        artifact = artifact or self.artifact
        return common + ['--version', version, '--artifact', str(artifact),
                         '--sha256', digest or hashlib.sha256(artifact.read_bytes()).hexdigest()]

    def run_install(self, *args, success=True, **kwargs):
        result = subprocess.run(self.args(*args, **kwargs), env=self.env,
                                capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result

    def current(self):
        return self.prefix / 'bin/aerotui'

    def assert_clean(self):
        runtime = self.prefix / 'lib/aerotui-runtime'
        self.assertFalse((runtime / '.lock').exists())
        self.assertEqual(list(runtime.glob('.stage-*')), [])

    def test_install_repeat_upgrade_rollback_and_uninstall_preserve_student_data(self):
        data = self.root / 'student-data'
        data.mkdir()
        (data / 'session.json').write_text('{"saved":"polar"}')
        self.env['AEROTUI_HOME'] = str(data)
        installed = self.run_install()
        command = installed.stdout.split('Start it with:\n', 1)[1].splitlines()[0]
        self.assertEqual(shlex.split(command), [str(self.current())])
        self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
        first_target = (self.prefix / 'lib/aerotui-runtime/current').readlink()
        self.run_install()
        self.assertEqual((self.prefix / 'lib/aerotui-runtime/current').readlink(), first_target)
        newer = self.binary('0.7.3')
        self.run_install(newer, version='0.7.3')
        self.assertEqual(self.current().read_bytes(), newer.read_bytes())
        self.run_install(action='--rollback')
        self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
        self.run_install(action='--uninstall')
        self.assertFalse(self.current().exists())
        self.assertFalse(self.current().is_symlink())
        self.assertFalse((self.prefix / 'lib/aerotui-runtime').exists())
        self.assertEqual((data / 'session.json').read_text(), '{"saved":"polar"}')

    def test_checksum_failure_does_not_probe_or_replace_working_program(self):
        self.run_install()
        before = self.current().read_bytes()
        probes = (self.root / 'probes').read_text()
        self.run_install(digest='0' * 64, success=False)
        self.assertEqual(self.current().read_bytes(), before)
        self.assertEqual((self.root / 'probes').read_text(), probes)
        self.assert_clean()

    def test_version_failure_preserves_working_program(self):
        self.run_install()
        newer = self.binary('0.7.3')
        self.run_install(newer, success=False)
        self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
        self.assert_clean()

    def test_wrong_architecture_never_executes_the_candidate(self):
        self.run_install(self.binary('0.7.2', machine=183), success=False)
        self.assertFalse((self.root / 'probes').exists())
        self.assertFalse(self.current().exists())
        self.assert_clean()

    def test_unowned_binary_is_preserved(self):
        self.current().parent.mkdir(parents=True)
        self.current().write_text('unrelated program')
        self.run_install(success=False)
        self.assertEqual(self.current().read_text(), 'unrelated program')
        self.assertFalse((self.root / 'probes').exists())

    def test_symlinked_artifact_is_rejected(self):
        link = self.root / 'artifact-link'
        link.symlink_to(self.artifact)
        self.run_install(link, success=False)
        self.assertFalse((self.root / 'probes').exists())

    def test_symlinked_destination_parent_is_rejected(self):
        elsewhere = self.root / 'elsewhere'
        elsewhere.mkdir()
        self.prefix.symlink_to(elsewhere, target_is_directory=True)
        self.run_install(success=False)
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_foreign_runtime_directory_is_not_adopted(self):
        runtime = self.prefix / 'lib/aerotui-runtime'
        runtime.mkdir(parents=True)
        (runtime / 'keep').write_text('foreign')
        self.run_install(success=False)
        self.assertEqual((runtime / 'keep').read_text(), 'foreign')

    def test_existing_lock_is_not_removed(self):
        self.run_install()
        lock = self.prefix / 'lib/aerotui-runtime/.lock'
        lock.mkdir()
        self.run_install(success=False)
        self.assertTrue(lock.exists())

    def test_reinstall_repairs_a_missing_command_link(self):
        self.run_install()
        self.current().unlink()
        self.run_install()
        self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
        self.assert_clean()

    def test_reinstall_repairs_missing_execute_permissions(self):
        self.run_install()
        self.current().resolve().chmod(0o600)
        self.run_install()
        self.assertTrue(os.access(self.current(), os.X_OK))
        self.assert_clean()

    def test_tampered_previous_release_is_not_activated(self):
        self.run_install()
        previous = self.current().resolve()
        newer = self.binary('0.7.3')
        self.run_install(newer, version='0.7.3')
        previous.write_bytes(b'tampered')
        self.run_install(action='--rollback', success=False)
        self.assertEqual(self.current().read_bytes(), newer.read_bytes())
        self.assert_clean()

    def test_repair_replaces_tampered_current_with_verified_bytes(self):
        self.run_install()
        self.current().resolve().write_bytes(b'tampered')
        self.run_install()
        self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
        self.assert_clean()

    def test_invalid_version_and_digest_have_no_installation_side_effects(self):
        for version, digest in [('latest', '0' * 64), ('../../escape', '0' * 64), ('0.7.2', 'nope')]:
            with self.subTest(version=version, digest=digest):
                self.run_install(version=version, digest=digest, success=False)
                self.assertFalse(self.prefix.exists())

    def test_plan_is_read_only_and_names_the_destination(self):
        args = self.args() + ['--plan']
        result = subprocess.run(args, env=self.env, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(str(self.prefix), result.stdout)
        self.assertIn('SHA-256', result.stdout)
        self.assertFalse(self.prefix.exists())

    def network_fixture(self, mode='ok', digest=None):
        self.env.update(DOWNLOAD_SOURCE=str(self.artifact),
                        DOWNLOAD_SHA=digest or hashlib.sha256(self.artifact.read_bytes()).hexdigest(),
                        DOWNLOAD_MODE=mode, NET_RUNNING=str(self.root / 'network-running'))
        curl = self.commands / 'curl'
        curl.write_text('''#!/bin/bash
set -eu
output=''
while (($#)); do
  if [[ "$1" == --output ]]; then output=$2; shift 2; else url=$1; shift; fi
done
if [[ "$url" == */SHA256SUMS ]]; then
  if [[ "$DOWNLOAD_MODE" == interrupted ]]; then
    printf '%s\\n' "$$" > "$NET_RUNNING"
    exec sleep 300
  fi
  printf '%s  aerotui-linux-x64\\n' "$DOWNLOAD_SHA" > "$output"
  if [[ "$DOWNLOAD_MODE" == duplicate ]]; then
    printf '%s  aerotui-linux-x64\\n' "$DOWNLOAD_SHA" >> "$output"
  fi
else
  if [[ "$DOWNLOAD_MODE" == partial ]]; then printf partial > "$output"; exit 22; fi
  cp -- "$DOWNLOAD_SOURCE" "$output"
fi
''')
        curl.chmod(0o700)

    def network_args(self):
        return ['bash', str(INSTALLER), '--prefix', str(self.prefix), '--yes', '--version', '0.7.2']

    def test_exact_remote_checksum_entry_installs_the_expected_bytes(self):
        self.network_fixture()
        result = subprocess.run(self.network_args(), env=self.env, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
        self.assert_clean()

    def test_partial_download_duplicate_checksum_and_mismatch_preserve_previous_install(self):
        self.run_install()
        for mode, digest in [('partial', None), ('duplicate', None), ('ok', '0' * 64)]:
            with self.subTest(mode=mode, digest=digest):
                self.network_fixture(mode, digest)
                result = subprocess.run(self.network_args(), env=self.env, capture_output=True, text=True, timeout=20)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
                self.assert_clean()

    def test_interrupted_download_settles_its_process_and_preserves_install(self):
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
                self.assertEqual(self.current().read_bytes(), self.artifact.read_bytes())
                self.assert_clean()
            finally:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait(timeout=5)


if __name__ == '__main__':
    unittest.main()
