#!/usr/bin/env python3
"""Independent geometry and malformed-evidence controls for the distance audit."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import numpy as np

SCRIPT = Path(__file__).with_name("check-wall-distance.py")
spec = importlib.util.spec_from_file_location("wall_distance", SCRIPT)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


def header(kind, name):
    return f"FoamFile\n{{\nformat binary;\nclass {kind};\nobject {name};\n}}\n".encode()


def payload(values, dtype):
    values = np.asarray(values, dtype=dtype)
    return str(len(values)).encode() + b"\n(" + values.tobytes() + b")\n"


def field(kind, name, values):
    return (header(kind, name) + b"dimensions [0 1 0 0 0 0 0];\ninternalField nonuniform List<" +
            (b"vector" if kind == "volVectorField" else b"scalar") + b">\n" + payload(values, "<f8").rstrip() + b";\n")


def fixture(root):
    mesh = root / "constant/polyMesh"
    mesh.mkdir(parents=True)
    xz = np.array([[0., 0.], [1., 0.], [1., 1.], [0., 1.]])
    points = np.array([[x, y, z] for y in [0., .1] for x, z in xz])
    faces = np.array([[i, (i+1) % 4, (i+1) % 4 + 4, i+4] for i in range(4)])
    (mesh / "points").write_bytes(header("vectorField", "points") + payload(points, "<f8"))
    (mesh / "faces").write_bytes(header("faceCompactList", "faces") + payload([0, 4, 8, 12, 16], "<i4") + payload(faces.ravel(), "<i4"))
    (mesh / "owner").write_bytes(header("labelList", "owner") + payload([0, 1, 2, 3], "<i4"))
    (mesh / "neighbour").write_bytes(header("labelList", "neighbour") + payload([], "<i4"))
    (mesh / "boundary").write_bytes(header("polyBoundaryMesh", "boundary") + b"1\n(\nwall { type wall; nFaces 4; startFace 0; }\n)\n")
    (root / "0").mkdir()
    centres = np.array([[.5, .05, -.2], [-.3, .05, .5], [1.3, .05, 1.4], [1.5, .05, .5]])
    (root / "0/C").write_bytes(field("volVectorField", "C", centres))
    (root / "0/yWall").write_bytes(field("volScalarField", "yWall", [.2, .3, .5, .5]))


class DistanceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="aerotui-wall-distance-test-")
        self.root = Path(self.temporary.name)
        self.case = self.root / "case"
        fixture(self.case)

    def tearDown(self):
        self.temporary.cleanup()

    def assess(self, centres=None):
        return audit.assess(self.case, "0", centres or self.case, "0", 1e-4)[0]

    def test_projection_endpoints_and_segment_reversal(self):
        points = np.array([[.5, 2.], [-3., 4.], [4., 4.], [.2, 0.]])
        segment = np.array([[[0., 0.], [1., 0.]]])
        for direction in [segment, segment[:, ::-1]]:
            np.testing.assert_allclose(audit.exact_distances(points, direction), [2., 5., 5., 0.])

    def test_nearest_segment_is_not_nearest_centre(self):
        segments = np.array([[[0., 0.], [100., 0.]], [[0., 2.], [1., 2.]]])
        np.testing.assert_allclose(audit.exact_distances(np.array([[.5, .2]]), segments), [.2])

    def test_exact_extrusion_passes_without_qualifying(self):
        report = self.assess()
        self.assertTrue(report["passed"] and report["sourceInputsUnchanged"])
        self.assertFalse(report["qualified"])
        self.assertEqual(report["cells"], 4)
        self.assertEqual(report["wallSegments"], 4)

    def test_localized_overestimate_fails(self):
        (self.case / "0/yWall").write_bytes(field("volScalarField", "yWall", [.45, .3, .5, .5]))
        report = self.assess()
        self.assertFalse(report["passed"])
        self.assertAlmostEqual(report["maximumAbsoluteRelativeError"], 1.25)
        self.assertEqual(report["worstCell"]["index"], 0)

    def test_mismatched_mesh_rejects_reused_centres(self):
        other = self.root / "other"
        shutil.copytree(self.case, other)
        with (other / "constant/polyMesh/owner").open("ab") as stream:
            stream.write(b"\n")
        with self.assertRaisesRegex(ValueError, "mesh identity"):
            self.assess(other)

    def test_mesh_sets_directories_and_nested_identity(self):
        sets = self.case / "constant/polyMesh/sets"
        sets.mkdir()
        (sets / "selected").write_text("retained mesh selection\n")
        other = self.root / "other"
        shutil.copytree(self.case, other)
        self.assertTrue(self.assess(other)["passed"])
        (other / "constant/polyMesh/sets/selected").write_text("different\n")
        with self.assertRaisesRegex(ValueError, "mesh identity"):
            self.assess(other)

    def test_wrong_units_and_nonpositive_or_nonfinite_distances(self):
        for values, text in [([0., .3, .5, .5], "non-positive"), ([-1., .3, .5, .5], "non-positive"), ([np.nan, .3, .5, .5], "Non-finite")]:
            with self.subTest(values=values):
                (self.case / "0/yWall").write_bytes(field("volScalarField", "yWall", values))
                with self.assertRaisesRegex(ValueError, text):
                    self.assess()
        data = field("volScalarField", "yWall", [.2, .3, .5, .5]).replace(b"[0 1 0", b"[0 2 0")
        (self.case / "0/yWall").write_bytes(data)
        with self.assertRaisesRegex(ValueError, "dimensions"):
            self.assess()

    def test_binary_truncation_count_class_and_architecture(self):
        original = (self.case / "0/yWall").read_bytes()
        variants = [original[:-7], original.replace(b"4\n(", b"40000000\n("),
                    original.replace(b"volScalarField", b"volVectorField"),
                    original.replace(b"format binary;", b'format binary; arch "MSB;label=32;scalar=64";')]
        for data in variants:
            with self.subTest(data=data[:100]):
                (self.case / "0/yWall").write_bytes(data)
                with self.assertRaises(ValueError):
                    self.assess()

    def test_mismatched_cell_counts(self):
        (self.case / "0/yWall").write_bytes(field("volScalarField", "yWall", [.2, .3]))
        with self.assertRaisesRegex(ValueError, "Mismatched"):
            self.assess()

    def test_open_wall_rejected(self):
        p = self.case / "constant/polyMesh/boundary"
        p.write_bytes(p.read_bytes().replace(b"nFaces 4", b"nFaces 3"))
        with self.assertRaisesRegex(ValueError, "closed contours"):
            self.assess()

    def test_invalid_geometry_and_parameters(self):
        with self.assertRaisesRegex(ValueError, "Zero-length"):
            audit.exact_distances(np.array([[1., 1.]]), np.zeros((1, 2, 2)))
        with self.assertRaisesRegex(ValueError, "decimal time"):
            audit.assess(self.case, "../0", self.case, "0", 1e-4)
        for limit in [0, 1, np.nan, np.inf]:
            with self.assertRaisesRegex(ValueError, "Relative error limit"):
                audit.assess(self.case, "0", self.case, "0", limit)

    def test_source_changes_detected(self):
        inputs = audit.Inputs()
        path = self.case / "0/C"
        inputs.read(path)
        path.write_bytes(path.read_bytes() + b"\n")
        with self.assertRaisesRegex(ValueError, "Input changed"):
            inputs.verify()

    def test_cli_retains_failed_assessment_and_refuses_overwrite(self):
        (self.case / "0/yWall").write_bytes(field("volScalarField", "yWall", [.45, .3, .5, .5]))
        out = self.root / "evidence"
        command = [sys.executable, "-B", str(SCRIPT), "--case", str(self.case), "--time", "0", "--centres-case", str(self.case),
                   "--centres-time", "0", "--format", "linux-dp-int32", "--output", str(out)]
        result = subprocess.run(command, capture_output=True, timeout=20)
        self.assertEqual(result.returncode, 1, result.stderr)
        report = out / "assessment.json"
        original = report.read_bytes()
        self.assertFalse(json.loads(original)["passed"])
        result = subprocess.run(command, capture_output=True, timeout=20)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(report.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
