#!/usr/bin/env python3
"""Regression checks for release artifact identity and build-process cleanup."""
import importlib.util
import json
import os
from pathlib import Path
import struct
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("repro", Path(__file__).with_name("check-build-reproducibility.py"))
repro = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repro)


class ReproducibilityTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="aerotui-repro-tests-")
        self.root = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def artifact(self):
        target = "bun-linux-x64"
        binary = self.root / "aerotui"
        header = bytearray(64)
        header[:6] = b"\x7fELF\x02\x01"
        struct.pack_into("<H", header, 18, 62)
        libraries = []
        for index, native in enumerate(repro.TARGETS[target][1]):
            key = str(index) * 64
            directory = self.root / "cache" / f"{native}-{key}"
            directory.mkdir(parents=True)
            path = directory / "libopentui.so"
            path.write_bytes(f"distinct native fixture {native}\0".encode())
            entry = {"target": native, "key": key, "sha256": repro.digest(path)}
            libraries.append(entry)
            (directory / "manifest.json").write_text(json.dumps(entry))
            header.extend(path.read_bytes())
        binary.write_bytes(header)
        sidecar = Path(str(binary) + ".native.json")
        sidecar.write_text(json.dumps({"binary": repro.digest(binary), "libraries": libraries}))
        return binary, sidecar, target

    def test_exact_bytes_and_complete_target_set(self):
        binary, sidecar, target = self.artifact()
        record = repro.artifact_record(binary, target, self.root / "cache")
        repro.compare_records({target: record}, {target: record}, [target])
        with self.assertRaisesRegex(ValueError, "exactly the requested targets"):
            repro.compare_records({target: record}, {}, [target])
        changed = {**record, "sha256": "f" * 64}
        with self.assertRaisesRegex(ValueError, "not byte-identical"):
            repro.compare_records({target: record}, {target: changed}, [target])
        self.assertEqual(record["sha256"], repro.digest(binary))

    def test_wrong_machine_and_modified_binary(self):
        binary, sidecar, target = self.artifact()
        with self.assertRaisesRegex(ValueError, "format/architecture"):
            repro.verify_machine(binary, "bun-linux-arm64")
        binary.write_bytes(binary.read_bytes() + b"altered")
        with self.assertRaisesRegex(ValueError, "digest differs"):
            repro.artifact_record(binary, target, self.root / "cache")

    def test_missing_duplicate_or_tampered_native_library(self):
        binary, sidecar, target = self.artifact()
        manifest = json.loads(sidecar.read_text())
        manifest["libraries"].append(manifest["libraries"][0])
        sidecar.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "Missing, duplicate"):
            repro.artifact_record(binary, target, self.root / "cache")
        manifest["libraries"].pop()
        sidecar.write_text(json.dumps(manifest))
        native = manifest["libraries"][0]
        library = self.root / "cache" / f"{native['target']}-{native['key']}" / "libopentui.so"
        library.write_bytes(b"replaced after build")
        with self.assertRaisesRegex(ValueError, "artifact/manifest mismatch"):
            repro.artifact_record(binary, target, self.root / "cache")

    def test_self_consistent_sidecar_cannot_hide_missing_embedded_bytes(self):
        binary, sidecar, target = self.artifact()
        binary.write_bytes(binary.read_bytes()[:64] + b"unrelated executable payload")
        manifest = json.loads(sidecar.read_text())
        manifest["binary"] = repro.digest(binary)
        sidecar.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "native bytes are missing"):
            repro.artifact_record(binary, target, self.root / "cache")

    def test_native_cache_symlinks_are_rejected(self):
        binary, sidecar, target = self.artifact()
        native = json.loads(sidecar.read_text())["libraries"][0]
        directory = self.root / "cache" / f"{native['target']}-{native['key']}"
        moved = self.root / "elsewhere"
        directory.rename(moved)
        directory.symlink_to(moved, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "cache entry is a symlink"):
            repro.artifact_record(binary, target, self.root / "cache")

    def test_cleanup_failure_cannot_leave_a_passing_report(self):
        report = {"status": "passed"}
        with patch.object(repro.shutil, "rmtree", side_effect=PermissionError("cannot remove working tree")):
            with self.assertRaises(PermissionError):
                repro.remove_working_directories(self.root, report)
        self.assertEqual(report["status"], "failed")
        self.assertNotIn("working_directories_removed", report)
        self.assertIn("PermissionError", report["cleanup_error"])

    def test_uploaded_candidate_bytes_must_match_the_rebuilds(self):
        binary, sidecar, target = self.artifact()
        expected = {target: repro.artifact_record(binary, target, self.root / "cache")}
        candidate = self.root / "candidate"
        candidate.mkdir()
        destination = candidate / "aerotui-linux-x64"
        shutil.copyfile(binary, destination)
        candidate_sidecar = Path(str(destination) + ".native.json")
        shutil.copyfile(sidecar, candidate_sidecar)
        repro.compare_records(expected, repro.candidate_records(candidate, self.root / "cache", [target]), [target])
        destination.write_bytes(destination.read_bytes() + b"different upload")
        manifest = json.loads(candidate_sidecar.read_text())
        manifest["binary"] = repro.digest(destination)
        candidate_sidecar.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "not byte-identical"):
            repro.compare_records(expected, repro.candidate_records(candidate, self.root / "cache", [target]), [target])

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux process-group regression")
    def test_timeout_removes_a_descendant_that_ignores_termination(self):
        fixture = self.root / "fixture.py"
        fixture.write_text("""import json,os,signal,time
read,write=os.pipe()
child=os.fork()
if child==0:
 signal.signal(signal.SIGTERM,signal.SIG_IGN)
 os.write(write,b'1')
 while True:time.sleep(1)
os.read(read,1)
open('owned.json','w').write(json.dumps({'child':child,'group':os.getpgrp()}))
time.sleep(30)
""")
        steps = []
        try:
            with self.assertRaises(subprocess.TimeoutExpired):
                repro.run_owned([sys.executable, str(fixture)], self.root, os.environ.copy(), self.root / "run.log", 0.5, steps)
            self.assertTrue(steps[0]["group_gone"])
            self.assertFalse(repro.group_alive(steps[0]["pid"]))
        finally:
            if steps and repro.group_alive(steps[0]["pid"]):
                os.killpg(steps[0]["pid"], 9)


if __name__ == "__main__":
    unittest.main()
