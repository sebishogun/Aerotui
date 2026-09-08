#!/usr/bin/env python3
"""PowerShell verification controls. Linux execution is NOT Windows acceptance.

The native lifecycle additionally requires Windows PowerShell 5.1/7 on NTFS;
these tests never substitute a mocked probe for native installer execution.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import random
import shutil
import struct
import subprocess
import tempfile
import time
import unittest
import zlib

REPO = Path(__file__).resolve().parents[2]
INSTALLER = REPO / 'scripts/install.ps1'
PWSH = os.environ.get('AEROTUI_TEST_POWERSHELL') or shutil.which('pwsh')
EPOCH = 1788800000


def digest(data):
    return hashlib.sha256(data).hexdigest()


def executable(extra=b''):
    header = bytearray(256)
    header[:2] = b'MZ'
    struct.pack_into('<I', header, 60, 128)
    header[128:132] = b'PE\0\0'
    struct.pack_into('<H', header, 132, 0x8664)
    struct.pack_into('<H', header, 148, 240)
    struct.pack_into('<H', header, 150, 0x22)
    struct.pack_into('<H', header, 152, 0x20b)
    return bytes(header) + extra


def zip_bytes(payload, compressed=None, name=b'aerotui.exe', epoch=EPOCH, attributes=0x81ed0000, crc=None):
    if compressed is None:
        compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
        compressed = compressor.compress(payload) + compressor.flush()
    date = time.gmtime(epoch)
    dos_time = date.tm_hour << 11 | date.tm_min << 5 | date.tm_sec // 2
    dos_date = (date.tm_year - 1980) << 9 | date.tm_mon << 5 | date.tm_mday
    checksum = zlib.crc32(payload) if crc is None else crc
    local = struct.pack('<I5H3I2H', 0x04034b50, 20, 0, 8, dos_time, dos_date, checksum, len(compressed), len(payload), len(name), 0) + name
    central = struct.pack('<I6H3I5H2I', 0x02014b50, 0x314, 20, 0, 8, dos_time, dos_date, checksum, len(compressed), len(payload), len(name), 0, 0, 0, 0, attributes, 0) + name
    end = struct.pack('<I4H2IH', 0x06054b50, 0, 0, 1, 1, len(central), len(local) + len(compressed), 0)
    return local + compressed + central + end


@unittest.skipUnless(PWSH, 'Set AEROTUI_TEST_POWERSHELL to a reviewed PowerShell executable')
class WindowsInstallerControls(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aerotui-windows-controls-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for name in ['data', 'tmp', 'config', 'cache', 'state']:
            (self.root / name).mkdir()
        self.env = dict(os.environ, AEROTUI_HOME=str(self.root / 'data'), TMPDIR=str(self.root / 'tmp'),
                        XDG_CONFIG_HOME=str(self.root / 'config'), XDG_CACHE_HOME=str(self.root / 'cache'),
                        XDG_STATE_HOME=str(self.root / 'state'), XDG_DATA_HOME=str(self.root / 'data'))
        self.manifest = self.root / 'candidate.json'
        self.archive = self.root / "student's candidate.zip"
        self.payload = executable()
        self.document = dict(schemaVersion=1, kind='candidate', version='0.7.2', sourceCommit='a' * 40,
                             sourceDateEpoch=EPOCH, artifacts=[dict(target='bun-windows-x64', version='0.7.2',
            sourceCommit='a' * 40, platform='win32', architecture='x64',
            archive=dict(name='aerotui-0.7.2-windows-x64.zip', size=1, sha256='a' * 64,
                         url='https://github.com/sebishogun/Aerotui/releases/download/v0.7.2/aerotui-0.7.2-windows-x64.zip'),
            executable=dict(name='aerotui.exe', size=len(self.payload), sha256=digest(self.payload)),
            nativeVerification=None, sbom=None, buildInputs=None, provenance=None,
            signature=dict(status='missing'), notarization='not-applicable')])
        self.write_archive(zip_bytes(self.payload))

    def save(self):
        self.manifest.write_text(json.dumps(self.document))

    def write_archive(self, value):
        self.archive.write_bytes(value)
        self.document['artifacts'][0]['archive'].update(size=len(value), sha256=digest(value))
        self.save()

    def run_verify(self, success=True, extra=None):
        args = [PWSH, '-NoProfile', '-NonInteractive', '-File', str(INSTALLER), '-VerifyOnly',
                '-Version', '0.7.2', '-Manifest', str(self.manifest), '-Archive', str(self.archive)]
        result = subprocess.run(args + (extra or []), env=self.env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        if success:
            answer = json.loads(result.stdout)
            self.assertEqual(answer['target'], 'bun-windows-x64')
            self.assertIs(answer['verified'], True)
            self.assertIs(answer['nativeExecution'], False)
            selected = next(row for row in self.document['artifacts'] if row['target'] == 'bun-windows-x64')
            self.assertEqual(answer['executableSha256'], selected['executable']['sha256'])
        return result

    def test_candidate_and_full_release_select_exact_windows_bytes(self):
        self.run_verify()
        full = json.loads((REPO / 'src/__tests__/fixtures/release/release-manifest.json').read_text())
        full.update(version='0.7.2', sourceCommit='a' * 40, sourceDateEpoch=EPOCH)
        for row in full['artifacts']:
            row.update(version='0.7.2', sourceCommit='a' * 40)
            if row['target'] == 'bun-windows-x64':
                row.update(archive=self.document['artifacts'][0]['archive'], executable=self.document['artifacts'][0]['executable'])
                row['nativeVerification']['executableSha256'] = self.document['artifacts'][0]['executable']['sha256']
        self.document = full
        self.save()
        self.run_verify()

    def test_duplicate_keys_unknown_keys_types_and_depth_are_rejected(self):
        baseline = self.manifest.read_text()
        for changed in [baseline.replace('"schemaVersion": 1', '"schemaVersion": 1, "schemaVersion": 1'),
                        baseline.replace('"schemaVersion": 1', '"schemaVersion": 1, "schema\\u0056ersion": 1'),
                        baseline[:-1] + ', "unknown": 1}', baseline.replace('"schemaVersion": 1', '"schemaVersion": "1"'),
                        baseline + ' {}', '{"a":' * 18 + '0' + '}' * 18, '{"a":NaN}']:
            with self.subTest(changed=changed[:60]):
                self.manifest.write_text(changed)
                self.run_verify(False)

    def test_formatted_escaped_manifest_and_epoch_boundaries_are_valid(self):
        for epoch in [315532800, 4354819198]:
            self.document['sourceDateEpoch'] = epoch
            self.write_archive(zip_bytes(self.payload, epoch=epoch))
            formatted = json.dumps(self.document, indent=2).replace('"schemaVersion"', '"schema\\u0056ersion"')
            self.manifest.write_text(formatted)
            self.run_verify()

    def test_mutable_urls_versions_targets_and_claims_are_rejected(self):
        baseline = copy.deepcopy(self.document)
        for mode in ['url', 'version', 'architecture', 'target', 'duplicate', 'native', 'signature', 'notarization', 'evidence', 'release']:
            with self.subTest(mode=mode):
                self.document = copy.deepcopy(baseline)
                row = self.document['artifacts'][0]
                if mode == 'url': row['archive']['url'] = 'https://example.com/latest.zip'
                elif mode == 'version': row['version'] = '0.7.3'
                elif mode == 'architecture': row['architecture'] = 'arm64'
                elif mode == 'target': row['target'] = 'bun-windows-arm64'
                elif mode == 'duplicate': self.document['artifacts'].append(copy.deepcopy(row))
                elif mode == 'native': row['nativeVerification'] = dict(platform='win32', architecture='x64', executableSha256='b' * 64, versionOutput='AeroTUI v0.7.2')
                elif mode == 'signature': row['signature']['status'] = 'verified'
                elif mode == 'notarization': row['notarization'] = 'missing'
                elif mode == 'evidence': row['provenance'] = {}
                elif mode == 'release': self.document['kind'] = 'release'
                self.save()
                self.run_verify(False)

    def test_archive_and_executable_integrity_are_required(self):
        original = self.archive.read_bytes()
        self.archive.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
        self.run_verify(False)
        self.archive.write_bytes(original)
        self.document['artifacts'][0]['executable']['sha256'] = 'b' * 64
        self.save()
        self.run_verify(False)

    def test_zip_paths_types_extra_members_metadata_crc_and_truncation_are_rejected(self):
        original = zip_bytes(self.payload)
        for value in [zip_bytes(self.payload, name=b'../aero.exe'), zip_bytes(self.payload, name=b'C:/aero.exe'),
                      zip_bytes(self.payload, attributes=0xa1ff0000), zip_bytes(self.payload, crc=0),
                      original + bytes(10), original[:-1], original[:70], zip_bytes(self.payload, epoch=EPOCH + 2)]:
            with self.subTest(length=len(value)):
                self.write_archive(value)
                self.run_verify(False)

    def test_deflate_boundary_rejects_hidden_streams_and_overexpansion(self):
        compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
        compressed = compressor.compress(self.payload) + compressor.flush()
        for raw in [compressed + b'\0', compressed + compressed, b'\x07', b'\x03', compressed[:-1]]:
            self.write_archive(zip_bytes(self.payload, compressed=raw))
            result = self.run_verify(False)
            self.assertIn('deflate data', result.stderr)
        compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
        oversized = compressor.compress(self.payload * 10) + compressor.flush()
        self.write_archive(zip_bytes(self.payload, compressed=oversized))
        self.assertIn('deflate data', self.run_verify(False).stderr)

    def test_deflate_stored_fixed_dynamic_and_boundary_payloads(self):
        randomizer = random.Random(42)
        for level, extra in [(0, bytes(randomizer.randrange(256) for _ in range(100000))),
                             (1, b'abcd' * 10000), (9, b'abcdef0123456789' * 100000),
                             (9, bytes(range(256)) * 101), (9, b'\0')]:
            self.payload = executable(extra)
            compressor = zlib.compressobj(level, zlib.DEFLATED, -15)
            compressed = compressor.compress(self.payload) + compressor.flush()
            self.document['artifacts'][0]['executable'].update(size=len(self.payload), sha256=digest(self.payload))
            self.write_archive(zip_bytes(self.payload, compressed=compressed))
            self.run_verify()

    def test_pe_architecture_dll_truncation_and_offset_are_rejected(self):
        for offset, value in [(0, b'NZ'), (60, struct.pack('<I', 0xffffffff)), (132, b'\x64\xaa'),
                              (150, b'\x22\x20'), (152, b'\x0b\x01')]:
            payload = bytearray(executable())
            payload[offset:offset + len(value)] = value
            self.document['artifacts'][0]['executable'].update(size=len(payload), sha256=digest(payload))
            self.write_archive(zip_bytes(payload))
            result = self.run_verify(False)
            self.assertIn('DOS header' if offset in [0, 60] else 'PE file', result.stderr)

    def test_symlink_inputs_are_refused(self):
        if os.name == 'nt': self.skipTest('Windows reparse-point controls belong in native acceptance')
        actual = self.root / 'actual.zip'
        self.archive.rename(actual)
        self.archive.symlink_to(actual)
        self.run_verify(False)

    def test_conflicting_arguments_and_non_windows_install_fail_before_writes(self):
        self.run_verify(False, ['-Rollback'])
        self.run_verify(False, ['-Prefix', str(self.root / 'install')])
        if os.name != 'nt':
            result = subprocess.run([PWSH, '-NoProfile', '-NonInteractive', '-File', str(INSTALLER), '-Version', '0.7.2', '-Yes'], env=self.env, capture_output=True, text=True, timeout=15)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('native x64 Windows', result.stderr)
        self.assertFalse((self.root / 'install').exists())


if __name__ == '__main__':
    if not PWSH:
        raise SystemExit('PowerShell is required; set AEROTUI_TEST_POWERSHELL explicitly')
    unittest.main()
