/**
 * Demo aircraft presets — every type resolves, builds a full airframe (wing +
 * tails + fuselage), and the silhouettes are GENUINELY distinct. Guards the bug
 * where Cessna and UAV rendered identically (same wing+fuselage, similar AR).
 */
import { describe, expect, test } from "bun:test";
import {
	DEMO_MODELS,
	type DemoType,
	getDemoModel,
	presetSurfaces,
} from "../../integrations/openvsp/demo-presets";
import { presetToTriangles } from "../../integrations/openvsp/param-geometry";
import { computeBounds } from "../../visualization/gpu-renderer";
import { orientSpanHorizontal, trianglesToPositions } from "../../visualization/fea-preview";
import { buildFeaGrid } from "../../visualization/scene-grid";

const bounds = (type: DemoType) => {
	const tris = presetToTriangles(getDemoModel(type)!.preset).flat();
	const dim = (i: 0 | 1 | 2) => {
		const vs = tris.map((v) => v[i]);
		return Math.max(...vs) - Math.min(...vs);
	};
	return { chord: dim(0), span: dim(1), height: dim(2) };
};

describe("demo presets", () => {
	test("all five types resolve and carry a name + description", () => {
		const types: DemoType[] = ["glider", "cessna", "uav", "airliner", "flyingwing"];
		for (const t of types) {
			const d = getDemoModel(t);
			expect(d).toBeTruthy();
			expect(d!.name.length).toBeGreaterThan(0);
			expect(d!.description.length).toBeGreaterThan(0);
		}
		expect(DEMO_MODELS.length).toBe(types.length);
	});

	test("lookup is case-insensitive; unknown → undefined", () => {
		expect(getDemoModel("CESSNA")?.type).toBe("cessna");
		expect(getDemoModel("nope")).toBeUndefined();
	});

	test("tailed aircraft build wing + h-tail + v-tail; flying wing is just a wing", () => {
		expect(presetSurfaces(getDemoModel("cessna")!.preset).length).toBe(3);
		expect(presetSurfaces(getDemoModel("flyingwing")!.preset).length).toBe(1);
		expect(getDemoModel("flyingwing")!.preset.fuselage).toBeUndefined();
	});

	test("Cessna and UAV are genuinely different sizes/shapes (the reported bug)", () => {
		const c = bounds("cessna");
		const u = bounds("uav");
		// The Cessna is much bigger in span AND has a fatter fuselage → taller/longer.
		expect(c.span).toBeGreaterThan(u.span * 2);
		expect(c.chord).toBeGreaterThan(u.chord * 2);
		// Shape, not just scale: normalised aspect (span/chord) differs measurably.
		const arC = c.span / c.chord;
		const arU = u.span / u.chord;
		expect(Math.abs(arC - arU)).toBeGreaterThan(0.3);
	});

	test("every demo produces a finite, non-empty mesh", () => {
		for (const d of DEMO_MODELS) {
			const tris = presetToTriangles(d.preset);
			expect(tris.length).toBeGreaterThan(10);
			expect(tris.flat().every((v) => v.every(Number.isFinite))).toBe(true);
		}
	});

	test("every demo renders as a valid shaded 3D scene (the Model-view path)", () => {
		// Mirrors WireframeView: triangles → span-horizontal positions → bounds → grid.
		for (const d of DEMO_MODELS) {
			const positions = orientSpanHorizontal(trianglesToPositions(presetToTriangles(d.preset)));
			expect(positions.length).toBeGreaterThan(0);
			expect(positions.every(Number.isFinite)).toBe(true);
			const b = computeBounds(positions);
			expect(b.radius).toBeGreaterThan(0);
			expect([b.cx, b.cy, b.cz, b.radius].every(Number.isFinite)).toBe(true);
			const g = buildFeaGrid(b);
			expect(g.grid.length).toBeGreaterThan(0);
			expect(g.cellSize).toBeGreaterThan(0);
		}
	});
});
