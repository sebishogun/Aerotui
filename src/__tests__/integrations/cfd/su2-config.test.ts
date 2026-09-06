import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { CfdError } from "../../../integrations/cfd/errors";
import {
	createSu2LowSpeedConfig,
	renderSu2Config,
} from "../../../integrations/cfd/su2/config";
import { SU2_LOW_SPEED_STEADY_PRESET } from "../../../integrations/cfd/su2/presets";
import { createCfdRequest, type CfdRequest } from "../../../integrations/cfd/types";

const goldenUrl = new URL("../../fixtures/cfd/su2/low-speed-steady.cfg", import.meta.url);

function request(): CfdRequest {
	return createCfdRequest({
		geometry: {
			name: "NACA 0012",
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
		},
		alpha: 5,
		reynolds: 6_000_000,
		mach: 0.15,
		chord: 1.5,
		reference: { area: 2.25, momentCenter: [0.375, 0.1, -0.05] },
		preset: "low-speed-steady",
		mesh: "medium",
		backend: "su2",
		iterations: 2500,
		output: { sampleEvery: 25, maximumSamples: 10_000 },
		fieldExport: { surface: true, volume: true, fields: ["p", "U", "nuTilda"] },
	});
}

describe("typed SU2 configuration", () => {
	test("always collects wall measurements when optional exports are disabled", () => {
		const base = request();
		const rendered = renderSu2Config(createSu2LowSpeedConfig({ ...base, fieldExport: { surface: false, volume: false, fields: [] } }));
		expect(rendered).toContain("OUTPUT_FILES= (RESTART, SURFACE_CSV)\n");
		expect(rendered).toContain("VOLUME_OUTPUT= (COORDINATES, SOLUTION, PRIMITIVE)\n");
	});

	test("requests one steady iteration axis instead of SU2's multi-axis ITER group", () => {
		const rendered = renderSu2Config(createSu2LowSpeedConfig(request()));
		expect(rendered).toContain("HISTORY_OUTPUT= (INNER_ITER, RMS_RES, AERO_COEFF)\n");
		expect(rendered).toContain("HISTORY_WRT_FREQ_INNER= 1\n");
		expect(rendered).toContain("OUTPUT_WRT_FREQ= 25\n");
	});
	test("monitors all model residuals without stopping before the requested force-history budget", () => {
		const config = createSu2LowSpeedConfig(request());
		const rendered = renderSu2Config(config);
		expect(rendered).toContain("CONV_FIELD= (RMS_PRESSURE, RMS_VELOCITY-X, RMS_VELOCITY-Y, RMS_VELOCITY-Z, RMS_NU_TILDE)\n");
		expect(rendered).toContain("CONV_STARTITER= 2500\n");
		expect(rendered).not.toContain("CONV_CAUCHY_");
		expect(config.convergence.acceptance).toEqual(SU2_LOW_SPEED_STEADY_PRESET.convergence);
	});

	test("request policies may tighten but cannot remove or weaken model acceptance", () => {
		const base = request();
		const config = createSu2LowSpeedConfig({ ...base, convergence: {
			minimumSamples: 1, windowSamples: 200,
			residualLimits: { p: 1e-8, U: 1e-3 },
			maximumWindowSpan: { CL: 1e-5, CD: 1, CM: 1e-4 },
		} });
		expect(config.convergence.acceptance).toEqual({
			minimumSamples: 100, windowSamples: 200,
			residualLimits: { p: 1e-8, U: 1e-5, nuTilda: 1e-5 },
			maximumWindowSpan: { CL: 1e-5, CD: 1e-4, CM: 1e-4 },
		});
		expect(config.convergence.residualMinimumLog10).toBe(-8);
	});

	test("rejects residual fields that the incompressible SA model cannot measure", () => {
		const base = request();
		expect(() => createSu2LowSpeedConfig({ ...base, convergence: {
			...base.convergence, residualLimits: { ...base.convergence.residualLimits, omega: 1e-5 },
		} })).toThrow(/unsupported.*residual/i);
	});

	test("retains primitive surface fields when SU2 would otherwise write compact restart columns", () => {
		const config = renderSu2Config(createSu2LowSpeedConfig(request()));
		expect(config).toContain("WRT_RESTART_COMPACT= NO\n");
		expect(config).toContain("VOLUME_OUTPUT= (COORDINATES, SOLUTION, PRIMITIVE)\n");
	});
	test("renders the complete low-speed preset in stable golden order", async () => {
		const expected = await readFile(goldenUrl, "utf8");
		const cfdRequest = request();
		const config = createSu2LowSpeedConfig(cfdRequest);
		const rendered = renderSu2Config(config);

		expect(rendered).toBe(expected);
		expect(rendered.endsWith("\n")).toBe(true);
		expect(rendered).not.toMatch(/NaN|Infinity|undefined/);
		expect(rendered.trimEnd().split("\n").every((line) => /^[A-Z0-9_]+= .+$/.test(line))).toBe(
			true,
		);
		expect(new Set(rendered.match(/^[A-Z0-9_]+(?==)/gm)).size).toBe(
			rendered.trimEnd().split("\n").length,
		);
	});

	test("uses fixed physics/numerics, shared markers, and request reference quantities", () => {
		const config = createSu2LowSpeedConfig(request());
		expect(SU2_LOW_SPEED_STEADY_PRESET).toMatchObject({
			id: "low-speed-steady-v2",
			solver: "INC_RANS",
			turbulenceModel: "SA",
			secondOrderFlow: true,
			secondOrderTurbulence: true,
		});
		expect(config.reference).toEqual({
			length: 1.5,
			area: 2.25,
			momentOrigin: [0.375, 0.1, -0.05],
		});
		expect(config.markers).toEqual({
			farfield: "farfield",
			wall: "airfoil-wall",
			symmetry: ["front", "back"],
		});
		expect(config.files).toEqual({
			mesh: "mesh.su2",
			history: "history",
			solution: "solution_flow",
			restart: "restart_flow",
			volume: "flow",
			surface: "surface_flow",
		});
		const speed = Math.hypot(...config.flow.velocity);
		expect(speed / SU2_LOW_SPEED_STEADY_PRESET.referenceSpeedOfSound).toBeCloseTo(0.15, 12);
		expect((config.flow.density * speed * config.reference.length) / config.flow.dynamicViscosity).toBeCloseTo(
			6_000_000,
			6,
		);
		expect(Object.isFrozen(config)).toBe(true);
		expect(Object.isFrozen(config.reference)).toBe(true);
		expect(Object.isFrozen(config.markers.symmetry)).toBe(true);
	});

	test("uses SU2's x-z incidence convention for incompressible 3D flow", () => {
		const config = createSu2LowSpeedConfig(request());
		const [streamwise, spanwise, vertical] = config.flow.velocity;

		expect(spanwise).toBe(0);
		expect(vertical).toBeGreaterThan(0);
		expect((Math.atan2(vertical, streamwise) * 180) / Math.PI).toBeCloseTo(5, 12);
	});

	test("rejects unsupported request semantics before rendering", () => {
		const base = request();
		for (const candidate of [
			{ ...base, backend: "openfoam" as const },
			{ ...base, preset: "compressible-steady" as const },
			{ ...base, physicalTimeSeconds: 1 },
			{ ...base, transition: { ncrit: 9 } },
			{ ...base, alpha: Number.NaN },
			{ ...base, mach: 0 },
			{ ...base, reference: { ...base.reference, area: Number.NaN } },
		]) {
			try {
				createSu2LowSpeedConfig(candidate);
				throw new Error("expected SU2 request rejection");
			} catch (error) {
				expect(error).toBeInstanceOf(CfdError);
				expect((error as CfdError).code).toBe("unsupported-request");
				expect((error as CfdError).backend).toBe("su2");
			}
		}
	});

	test("does not expose an untyped option dictionary", () => {
		const forged = {
			...request(),
			su2Options: { SOLVER: "EULER", UNSAFE_DIRECTIVE: "injected" },
		};
		const rendered = renderSu2Config(createSu2LowSpeedConfig(forged));
		expect(rendered).not.toContain("SOLVER= EULER\n");
		expect(rendered).not.toContain("UNSAFE_DIRECTIVE");
		expect("su2Options" in createSu2LowSpeedConfig(forged)).toBe(false);
	});
});
