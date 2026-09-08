#!/usr/bin/env python3
"""Audit a static x-z extruded OpenFOAM wall against exact segment distances.

Read-only diagnostic for explicitly selected Linux little-endian DP/Int32 binary
cases. Requires NumPy. Does not run OpenFOAM or establish CFD qualification.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

import numpy as np


def require(condition, message):
    if not condition:
        raise ValueError(message)


class Inputs:
    def __init__(self):
        self.records = {}

    def read(self, path):
        require(not path.is_symlink() and path.is_file(), f"Expected regular file: {path}")
        require(path.stat().st_size <= 512 * 1024**2, f"Input exceeds 512 MiB: {path}")
        data = path.read_bytes()
        record = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        require(str(path) not in self.records or self.records[str(path)] == record,
                f"Input changed: {path}")
        self.records[str(path)] = record
        return data

    def verify(self):
        for name in list(self.records):
            self.read(Path(name))


def body(data, field_class, name):
    header = re.search(rb"\bFoamFile\s*\{([^}]+)\}", data[:4096])
    require(header is not None, "Missing bounded FoamFile header")
    for key, expected in [(b"format", b"binary"), (b"class", field_class), (b"object", name)]:
        entries = re.findall(rb"\b" + key + rb"\s+([^;]+);", header[1])
        require(len(entries) == 1 and entries[0].strip() == expected, f"Unsupported {key.decode()}")
    arch = re.findall(rb'\barch\s+"([^"]+)"\s*;', header[1])
    require(not arch or arch == [b"LSB;label=32;scalar=64"], "Unsupported explicit binary architecture")
    return data[header.end():]


def binary_list(data, prefix, dtype, components=1):
    match = re.search(prefix + rb"\s*(\d+)\s*\n\(", data[:4096])
    require(match is not None, "Missing bounded binary list prefix")
    count = int(match[1])
    require(count <= 20_000_000, "Binary list count exceeds diagnostic limit")
    end = match.end() + count * components * np.dtype(dtype).itemsize
    require(end < len(data) and data[end:end+1] == b")", "Truncated or inconsistent binary list")
    values = np.frombuffer(data, dtype=dtype, count=count * components,
                           offset=match.end()).reshape(count, components).copy()
    require(np.isfinite(values).all(), "Non-finite binary values")
    return values, data[end+1:]


def internal_field(inputs, path, components, dimensions):
    vector = components == 3
    data = body(inputs.read(path), b"volVectorField" if vector else b"volScalarField", path.name.encode())
    unit = re.search(rb"\bdimensions\s*\[([^]]+)\]\s*;", data[:4096])
    require(unit is not None and unit[1].split() == dimensions.encode().split(), "Unexpected field dimensions")
    values, tail = binary_list(data, rb"\binternalField\s+nonuniform\s+List<" +
                               (b"vector" if vector else b"scalar") + rb">", "<f8", components)
    require(tail.startswith(b";"), "Missing internal field terminator")
    return values


def wall_segments(inputs, case):
    mesh = case / "constant/polyMesh"
    points, _ = binary_list(body(inputs.read(mesh / "points"), b"vectorField", b"points"), rb"\n", "<f8", 3)
    faces = body(inputs.read(mesh / "faces"), b"faceCompactList", b"faces")
    offsets, tail = binary_list(faces, rb"\n", "<i4")
    labels, _ = binary_list(tail, rb"\n", "<i4")
    offsets, labels = offsets[:, 0], labels[:, 0]
    require(len(offsets) > 1 and offsets[0] == 0 and offsets[-1] == len(labels)
            and np.all(np.diff(offsets) >= 3), "Invalid face offsets")
    require(len(points) > 0 and labels.min() >= 0 and labels.max() < len(points), "Invalid point indices")
    boundary = body(inputs.read(mesh / "boundary"), b"polyBoundaryMesh", b"boundary")
    patches = re.findall(rb"\b([\w-]+)\s*\{([^{}]+)\}", boundary)
    require(patches, "Missing mesh boundary patches")
    segments = []
    depth = None
    for name, patch in patches:
        kind = re.findall(rb"\btype\s+(\w+)\s*;", patch)
        require(len(kind) == 1, "Ambiguous patch type")
        if kind != [b"wall"]:
            continue
        starts = re.findall(rb"\bstartFace\s+(\d+)\s*;", patch)
        counts = re.findall(rb"\bnFaces\s+(\d+)\s*;", patch)
        require(len(starts) == len(counts) == 1, "Ambiguous wall face range")
        start, count = int(starts[0]), int(counts[0])
        require(count > 0 and start + count < len(offsets), "Invalid wall face range")
        require(np.all(np.diff(offsets[start:start+count+1]) == 4), "Expected extruded wall quads")
        for face in points[labels[offsets[start]:offsets[start+count]].reshape(count, 4)]:
            segment = np.unique(face[:, [0, 2]], axis=0)
            span = np.unique(face[:, 1])
            require(segment.shape == (2, 2) and span.shape == (2,), "Wall is not an exact x-z extrusion")
            require(len(np.unique(face, axis=0)) == 4, "Degenerate wall quad")
            require(depth is None or np.array_equal(depth, span), "Mixed extrusion depths")
            depth = span
            segments.append(segment)
    require(segments, "No wall faces")
    segments = np.array(segments)
    _, counts = np.unique(segments.reshape(-1, 2), axis=0, return_counts=True)
    require(np.all(counts == 2), "Wall segments must form closed contours without shared endpoints")
    owners, _ = binary_list(body(inputs.read(mesh / "owner"), b"labelList", b"owner"), rb"\n", "<i4")
    neighbours, _ = binary_list(body(inputs.read(mesh / "neighbour"), b"labelList", b"neighbour"), rb"\n", "<i4")
    require(len(owners) == len(offsets) - 1 and len(neighbours) <= len(owners), "Invalid cell addressing lengths")
    require(np.all(owners >= 0) and np.all(neighbours >= 0), "Negative cell index")
    cells = int(max(owners.max(), neighbours.max() if len(neighbours) else 0)) + 1
    return segments, depth, cells


def exact_distances(centres, segments):
    require(centres.ndim == 2 and centres.shape[1] == 2 and len(centres) > 0, "Invalid cell centres")
    require(segments.ndim == 3 and segments.shape[1:] == (2, 2) and len(segments) > 0, "Invalid segments")
    require(np.isfinite(centres).all() and np.isfinite(segments).all(), "Non-finite geometry")
    require(len(centres) * len(segments) <= 2_000_000_000, "Distance workload exceeds diagnostic limit")
    start = segments[:, 0]
    direction = segments[:, 1] - start
    length2 = np.sum(direction * direction, axis=1)
    require(np.all(length2 > 0), "Zero-length wall segment")
    result = np.empty(len(centres))
    block = max(1, min(256, 1_000_000 // len(segments)))
    for at in range(0, len(centres), block):
        displacement = centres[at:at+block, None, :] - start[None, :, :]
        fraction = np.clip(np.sum(displacement * direction, axis=2) / length2, 0, 1)
        residual = displacement - fraction[:, :, None] * direction
        result[at:at+block] = np.sqrt(np.min(np.sum(residual * residual, axis=2), axis=1))
    require(np.isfinite(result).all(), "Non-finite distance result")
    return result


def mesh_members(directory):
    members = {}
    for path in directory.rglob("*"):
        require(not path.is_symlink() and (path.is_file() or path.is_dir()), "Unsupported mesh entry")
        members[str(path.relative_to(directory))] = "file" if path.is_file() else "directory"
    return members


def assess(case, time, centres_case, centres_time, limit):
    require(np.isfinite(limit) and 0 < limit < 1, "Relative error limit must be finite and between 0 and 1")
    for value in [time, centres_time]:
        require(re.fullmatch(r"(?:0|[1-9]\d*)(?:\.\d+)?", value) is not None, "Expected non-negative decimal time directory")
    inputs = Inputs()
    original_mesh, centres_mesh = case / "constant/polyMesh", centres_case / "constant/polyMesh"
    names = mesh_members(original_mesh)
    require(names == mesh_members(centres_mesh), "Cell centres come from a different mesh file set")
    require({"points", "faces", "owner", "neighbour", "boundary"} <= names.keys(), "Incomplete mesh")
    for name, kind in sorted(names.items()):
        if kind == "file":
            require(inputs.read(original_mesh / name) == inputs.read(centres_mesh / name), "Cell-centre mesh identity mismatch")
    segments, depth, cells = wall_segments(inputs, case)
    centres = internal_field(inputs, centres_case / centres_time / "C", 3, "0 1 0 0 0 0 0")
    native = internal_field(inputs, case / time / "yWall", 1, "0 1 0 0 0 0 0")[:, 0]
    require(len(centres) == len(native) == cells and np.all(native > 0), "Mismatched or non-positive native distances")
    require(np.all((centres[:, 1] > depth[0]) & (centres[:, 1] < depth[1])), "Cell centres outside extrusion span")
    exact = exact_distances(centres[:, [0, 2]], segments)
    require(np.all(exact > 0), "Cell centre lies on the wall")
    relative = np.abs(native - exact) / exact
    require(np.isfinite(relative).all(), "Non-finite relative error")
    worst = int(np.argmax(relative))
    inputs.verify()
    require(mesh_members(original_mesh) == mesh_members(centres_mesh) == names, "Mesh file set changed during assessment")
    report = {"schemaVersion": 1, "scope": "Distance to this extruded mesh wall only; not analytic-profile accuracy or CFD qualification",
              "qualified": False, "format": "linux-dp-int32", "meshIdentityVerified": True,
              "sourceInputsUnchanged": True, "cells": len(centres), "wallSegments": len(segments),
              "maximumAllowedRelativeError": limit, "maximumAbsoluteRelativeError": float(relative[worst]),
              "passed": bool(relative[worst] <= limit), "absoluteRelativeErrorQ50_90_99": np.quantile(relative, [.5, .9, .99]).tolist(),
              "worstCell": {"index": worst, "centre": centres[worst].tolist(), "nativeDistance": float(native[worst]), "exactDistance": float(exact[worst])},
              "inputs": inputs.records}
    return report, {"centres": centres, "segments": segments, "native": native, "exact": exact, "absoluteRelativeError": relative}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", type=Path, required=True)
    parser.add_argument("--time", required=True)
    parser.add_argument("--centres-case", type=Path, required=True)
    parser.add_argument("--centres-time", required=True)
    parser.add_argument("--format", choices=["linux-dp-int32"], required=True)
    parser.add_argument("--maximum-relative-error", type=float, default=1e-4)
    parser.add_argument("--output", type=Path, required=True, help="New output directory")
    args = parser.parse_args()
    require(sys.byteorder == "little", "This diagnostic requires a little-endian host")
    output = args.output.resolve()
    require(not any(output.is_relative_to(case.resolve()) for case in [args.case, args.centres_case]),
            "Output must be outside both input cases")
    # Reserve the output first; never replace a previous assessment.
    args.output.mkdir(parents=True, exist_ok=False)
    try:
        report, arrays = assess(args.case.resolve(), args.time, args.centres_case.resolve(), args.centres_time, args.maximum_relative_error)
        np.savez_compressed(args.output / "distances.npz", **arrays)
        (args.output / "assessment.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
        print(json.dumps({k: v for k, v in report.items() if k != "inputs"}, indent=2))
        return 0 if report["passed"] else 1
    except (ValueError, OSError) as error:
        (args.output / "error.json").write_text(json.dumps({"passed": False, "qualified": False, "error": str(error)}, indent=2) + "\n")
        raise


if __name__ == "__main__":
    raise SystemExit(main())
