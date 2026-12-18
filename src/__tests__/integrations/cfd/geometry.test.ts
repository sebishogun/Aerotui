import { describe, expect, test } from "bun:test";
import { CfdError } from "../../../integrations/cfd/errors";
import {
	CFD_GEOMETRY_SCHEMA_VERSION,
	canonicalizeCfdGeometry,
} from "../../../integrations/cfd/geometry";
import { generateCGrid } from "../../../integrations/cfd/mesh/cgrid";
import { renderAirfoilMeshSpec } from "../../../integrations/cfd/mesh/spec";
import { CFD_MESH_PARAMETERS } from "../../../integrations/cfd/mesh/types";
import type { CfdGeometryInput, CfdGeometrySnapshot } from "../../../integrations/cfd/types";

const base: CfdGeometryInput = {
	name: "test airfoil",
	x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
	y: [0.01, 0.06, 0.09, 0.07, 0, -0.06, -0.07, -0.04, -0.01],
};

function signedArea(x: ArrayLike<number>, y: ArrayLike<number>): number {
	let twiceArea = 0;
	for (let i = 0; i < x.length - 1; i++) twiceArea += x[i] * y[i + 1] - x[i + 1] * y[i];
	return twiceArea / 2;
}

function bytes(values: Float64Array): number[] {
	return Array.from(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
}

function geometryIssue(input: CfdGeometryInput): unknown {
	try {
		canonicalizeCfdGeometry(input);
	} catch (error) {
		expect(error).toBeInstanceOf(CfdError);
		return (error as CfdError).details;
	}
	throw new Error("expected invalid geometry");
}

function expectSameGeometry(actual: CfdGeometrySnapshot, expected: CfdGeometrySnapshot): void {
	expect(bytes(actual.x)).toEqual(bytes(expected.x));
	expect(bytes(actual.y)).toEqual(bytes(expected.y));
	expect(actual.digest).toBe(expected.digest);
}

describe("canonical CFD geometry", () => {
	test("normalizes to one clockwise loop beginning at the upper trailing edge", () => {
		const geometry = canonicalizeCfdGeometry(base);
		expect(geometry.x[0]).toBe(1);
		expect(geometry.y[0]).toBeGreaterThan(0);
		expect(geometry.x.at(-1)).toBe(geometry.x[0]);
		expect(geometry.y.at(-1)).toBe(geometry.y[0]);
		expect(geometry.x.length).toBe(base.x.length + 1);
		expect(signedArea(geometry.x, geometry.y)).toBeLessThan(0);
		expect(geometry.id).toBe(`sha256:${geometry.digest}`);
		expect(CFD_GEOMETRY_SCHEMA_VERSION).toBe(1);
	});

	test("coordinate and buffer mutations cannot change the hashed geometry", () => {
		const geometry = canonicalizeCfdGeometry(base), expectedX = geometry.x, expectedY = geometry.y, digest = geometry.digest;
		const x = geometry.x, y = geometry.y;
		x[0] = 2; y.fill(0);
		new Float64Array(geometry.x.buffer).fill(99);
		new DataView(geometry.y.buffer).setFloat64(0, 42);
		expect(geometry.x).toEqual(expectedX); expect(geometry.y).toEqual(expectedY);
		expect(geometry.digest).toBe(digest);
		expect(canonicalizeCfdGeometry(geometry).digest).toBe(digest);
	});
	test("canonicalization and mesh generation read each defensive column once", () => {
		const geometry = canonicalizeCfdGeometry(base); let reads = 0;
		const counted: CfdGeometrySnapshot = { name: geometry.name, id: geometry.id, digest: geometry.digest,
			get x() { reads++; return geometry.x; }, get y() { reads++; return geometry.y; } };
		expect(canonicalizeCfdGeometry(counted).digest).toBe(geometry.digest); expect(reads).toBe(2);
		reads = 0; expect(renderAirfoilMeshSpec(counted, "medium")).toEqual(renderAirfoilMeshSpec(geometry, "medium")); expect(reads).toBe(0);
		reads = 0; generateCGrid(counted, CFD_MESH_PARAMETERS.coarse); expect(reads).toBe(2);
	});
	test("produces byte-identical coordinates after translation and uniform scale", () => {
		const expected = canonicalizeCfdGeometry(base);
		const transformed = canonicalizeCfdGeometry({
			name: "translated and scaled",
			x: Array.from(base.x, (value) => value * 3 + 7),
			y: Array.from(base.y, (value) => value * 3 - 2),
		});
		expectSameGeometry(transformed, expected);
	});

	test("canonicalizes reversed surface order to the same bytes and digest", () => {
		const expected = canonicalizeCfdGeometry(base);
		const reversed = canonicalizeCfdGeometry({
			name: "reversed",
			x: Array.from(base.x).reverse(),
			y: Array.from(base.y).reverse(),
		});
		expectSameGeometry(reversed, expected);
	});

	test("aligns both finite-thickness trailing-edge endpoints at unit chord", () => {
		const geometry = canonicalizeCfdGeometry({
			...base,
			x: [1.0001, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 0.9999],
		});
		expect(geometry.x[0]).toBe(1);
		expect(geometry.x[1]).toBe(1);
	});

	test("compacts adjacent duplicates and duplicate runs without changing identity", () => {
		const expected = canonicalizeCfdGeometry(base);
		const duplicateRun = canonicalizeCfdGeometry({
			name: "duplicate run",
			x: [1, 0.75, 0.5, 0.25, 0, 4e-11, 5e-11, 0.25, 0.5, 0.75, 1],
			y: [0.01, 0.06, 0.09, 0.07, 0, 4e-11, 5e-11, -0.06, -0.07, -0.04, -0.01],
		});
		expectSameGeometry(duplicateRun, expected);
	});

	test("does not silently remove non-adjacent duplicate points", () => {
		const y = Array.from(base.y);
		y[5] = y[2];
		expect(geometryIssue({ name: "non-adjacent duplicate", x: base.x, y })).toMatchObject({
			issue: "self-intersection",
		});
	});

	test("returns structured details for malformed inputs", () => {
		expect(geometryIssue({ name: "bad", x: [0, 1], y: [0] })).toMatchObject({
			issue: "length-mismatch",
		});
		expect(geometryIssue({ name: "bad", x: [0, 0.5, 1], y: [0, 0.1, 0] })).toMatchObject({
			issue: "too-few-points",
		});
		expect(
			geometryIssue({ ...base, y: [0.01, 0.06, Number.NaN, 0.07, 0, -0.06, -0.07, -0.04, -0.01] }),
		).toMatchObject({ issue: "non-finite-coordinate", pointIndex: 2 });
		expect(geometryIssue({ ...base, x: new Array(base.x.length).fill(0.5) })).toMatchObject({
			issue: "zero-chord",
		});
		expect(geometryIssue({ ...base, y: new Array(base.y.length).fill(0.5) })).toMatchObject({
			issue: "zero-thickness",
		});
	});

	test("rejects an implicit closure that does not join trailing-edge endpoints", () => {
		const x = [...Array.from(base.x).slice(2), ...Array.from(base.x).slice(0, 2)];
		const y = [...Array.from(base.y).slice(2), ...Array.from(base.y).slice(0, 2)];
		expect(geometryIssue({ name: "bad closure", x, y })).toMatchObject({
			issue: "invalid-trailing-edge-closure",
		});
	});

	test("rejects self-intersecting profiles with both segment indices", () => {
		const issue = geometryIssue({
			name: "crossed",
			x: [1, 0.8, 0.2, 0, 0.2, 0.5, 0.8, 1],
			y: [0.05, 0.1, -0.1, 0, 0.1, 0.12, -0.1, -0.05],
		});
		expect(issue).toMatchObject({ issue: "self-intersection" });
		expect(issue).toHaveProperty("segmentAStart");
		expect(issue).toHaveProperty("segmentBStart");
	});

	test("closes a sharp trailing edge exactly once", () => {
		const geometry = canonicalizeCfdGeometry({
			name: "sharp trailing edge",
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.06, 0.09, 0.07, 0, -0.06, -0.07, -0.04, 0],
		});
		expect(geometry.x.length).toBe(9);
		expect(geometry.x[0]).toBe(geometry.x[geometry.x.length - 1]);
		expect(geometry.y[0]).toBe(geometry.y[geometry.y.length - 1]);
		for (let i = 1; i < geometry.x.length; i++) {
			const same = geometry.x[i] === geometry.x[i - 1] && geometry.y[i] === geometry.y[i - 1];
			expect(same).toBe(false);
		}
	});
});
