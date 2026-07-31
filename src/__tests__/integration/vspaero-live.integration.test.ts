/**
 * Live VSPAERO integration — drives the REAL OpenVSP Python bridge + VSPAERO on a
 * demo wing and asserts the physics (CL slope, drag structure, L/D). Guards the
 * "engine works" claim + the L/D-vs-E class of regression end to end.
 *
 * Gating: SKIPS (passes) when the OpenVSP Python API / VSPAERO isn't installed, so
 * ordinary PR CI (docker, no bridge) stays green. Set REQUIRE_VSP=1 (the nightly
 * real-binary job) to make absence a failure.
 */
import { describe, expect, test } from "bun:test";
import { VSPService } from "../../integrations/openvsp/service";

// Never let VSPAERO/OpenVSP pop an X window onto the user's desktop.
process.env.DISPLAY = "";
process.env.WAYLAND_DISPLAY = "";

const REQUIRE = process.env.REQUIRE_VSP === "1";

describe("VSPAERO live integration", () => {
	test(
		"create wing → VSPAERO alpha sweep is physically sane",
		async () => {
			const vsp = new VSPService();
			const status = await vsp.checkAvailability();
			const usable = !!status.pythonApiAvailable && !!status.vspaeroAvailable;
			if (!usable) {
				if (REQUIRE) {
					throw new Error(
						`REQUIRE_VSP=1 but VSP unusable (pyapi=${status.pythonApiAvailable}, vspaero=${status.vspaeroAvailable})`,
					);
				}
				console.log("SKIP: OpenVSP Python API / VSPAERO not available");
				return;
			}

			await vsp.createModel("itest");
			await vsp.addWing({ name: "W", span: 10, rootChord: 2, tipChord: 1, sweep: 0, dihedral: 0 });
			const polar = await vsp.runVSPAero({
				analysisType: "vortex_lattice",
				alpha: [0, 4, 8],
				mach: 0.2,
				reynoldsNumber: 1e6,
			});

			expect(polar.results.length).toBe(3);
			const [r0, r4, r8] = polar.results;

			// CL rises with alpha; slope is the finite-wing lift-curve slope (rad→deg,
			// downwash-reduced) — ~0.08-0.09/deg for AR≈6.7, well inside [0.05,0.12].
			const slope = (r8.CL - r0.CL) / (r8.alpha - r0.alpha);
			expect(slope).toBeGreaterThan(0.05);
			expect(slope).toBeLessThan(0.12);
			expect(r8.CL).toBeGreaterThan(r4.CL);

			// Drag structure: induced drag grows with CL²; total drag carries a
			// parasite/friction floor above induced.
			expect(r8.CDi).toBeGreaterThan(r4.CDi);
			const cdtot8 = r8.CDtot ?? r8.CDi;
			expect(cdtot8).toBeGreaterThanOrEqual(r8.CDi);
			expect(cdtot8).toBeGreaterThan(0);

			// L/D from the coefficients (NOT r.E). A real wing at a few degrees is
			// well above the ~1 that the span-efficiency factor would give.
			const cdtot4 = r4.CDtot ?? r4.CDi;
			const ld4 = r4.CL / cdtot4;
			expect(ld4).toBeGreaterThan(10);
			expect(ld4).toBeLessThan(80);
		},
		180000,
	);
});
