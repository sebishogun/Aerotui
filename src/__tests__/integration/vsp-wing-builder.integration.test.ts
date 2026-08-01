/**
 * Live wing-builder — drives the REAL OpenVSP bridge to loft a multi-section wing
 * from three different library airfoils, and asserts a valid WING with the right
 * station count is produced in the session model. Guards "generate a wing from
 * airfoils" end to end.
 *
 * Gating: SKIPS without the OpenVSP Python API; REQUIRE_VSP=1 fails hard.
 */
import { describe, expect, test } from "bun:test";
import {
	VSPService,
	buildLoftedWing,
	clearVspSessionModel,
} from "../../integrations/openvsp/service";
import type { WingDefinition } from "../../integrations/openvsp/wing-builder";

process.env.DISPLAY = "";
process.env.WAYLAND_DISPLAY = "";
const REQUIRE = process.env.REQUIRE_VSP === "1";

describe("live wing builder", () => {
	test(
		"lofts a 3-airfoil multi-section wing into the session model",
		async () => {
			const status = await new VSPService().checkAvailability();
			if (!status.pythonApiAvailable) {
				if (REQUIRE) throw new Error("REQUIRE_VSP=1 but OpenVSP Python API unavailable");
				console.log("SKIP: OpenVSP Python API not available");
				return;
			}
			clearVspSessionModel(); // fresh

			const def: WingDefinition = {
				name: "BuiltWing",
				stations: [
					{ airfoil: "NACA 2412", chord: 1.6 },
					{ airfoil: "NACA 2410", chord: 1.1 },
					{ airfoil: "NACA 0010", chord: 0.5, twist: -2 },
				],
				segments: [
					{ span: 3, sweep: 3, dihedral: 3 },
					{ span: 3, sweep: 12, dihedral: 4 },
				],
			};

			const r = await buildLoftedWing(def);
			expect(r.success).toBe(true);
			expect(r.data?.type).toBe("WING");
			// 3 stations reported back by the build (written to the session .vsp3 the
			// Analyze/CFD tabs read — the WriteVSPFile runs before this result is set).
			expect((r.data as unknown as { stations?: number })?.stations).toBe(3);

			// A bad airfoil name is a clear error, not a crash.
			const bad = await buildLoftedWing({
				name: "x",
				stations: [
					{ airfoil: "definitely-not-an-airfoil", chord: 1 },
					{ airfoil: "NACA 0012", chord: 0.5 },
				],
				segments: [{ span: 2 }],
			});
			expect(bad.success).toBe(false);
		},
		180000,
	);
});
