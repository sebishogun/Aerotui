/**
 * Live demo-model build — drives the REAL OpenVSP Python bridge and asserts that
 * createDemo() builds the full airframe in the .vsp3 (wing + horizontal & vertical
 * tails + fuselage), so the real model matches the wireframe. Guards the "Cessna
 * and UAV look the same" fix at the model level, and the demo→agent CLI/MCP path.
 *
 * Gating: SKIPS (passes) without the OpenVSP Python API; REQUIRE_VSP=1 fails hard.
 */
import { describe, expect, test } from "bun:test";
import { VSPService } from "../../integrations/openvsp/service";

// Never let OpenVSP pop an X window onto the user's desktop.
process.env.DISPLAY = "";
process.env.WAYLAND_DISPLAY = "";

const REQUIRE = process.env.REQUIRE_VSP === "1";

describe("live demo build", () => {
	test(
		"createDemo builds distinct airframes with tails in the real model",
		async () => {
			const vsp = new VSPService();
			const status = await vsp.checkAvailability();
			if (!status.pythonApiAvailable) {
				if (REQUIRE) throw new Error("REQUIRE_VSP=1 but OpenVSP Python API unavailable");
				console.log("SKIP: OpenVSP Python API not available");
				return;
			}

			// A tailed aircraft → wing + h-tail + v-tail + fuselage (4 geoms).
			await vsp.createDemo("cessna");
			const cessna = vsp.getCurrentModel();
			const names = (cessna?.geometries ?? []).map((g) => g.name);
			expect(names).toContain("Wing");
			expect(names).toContain("HTail");
			expect(names).toContain("VTail");
			expect(names).toContain("Fuselage");

			// The flying wing is a single lifting surface — no tail, no fuselage.
			const vsp2 = new VSPService();
			await vsp2.createDemo("flyingwing");
			const fw = vsp2.getCurrentModel();
			expect((fw?.geometries ?? []).length).toBe(1);
			expect(fw?.geometries[0].type).toBe("WING");

			// Unknown type is a clear error, not a silent fallback.
			await expect(new VSPService().createDemo("nope")).rejects.toThrow(/unknown demo type/);
		},
		180000,
	);
});
