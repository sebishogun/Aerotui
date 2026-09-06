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
import { VSPService, runVSPPythonScript, VSP_TEMP_MODEL_PATH, escapePythonString } from "../../integrations/openvsp/service";
import type { VSPAeroConfig } from "../../integrations/openvsp/types";
import { createHash } from "node:crypto";
import { getEnvironmentDependencyReport } from "../../integrations/deps/host-probe";
import { readFile } from "node:fs/promises";

// Never let VSPAERO/OpenVSP pop an X window onto the user's desktop.
process.env.DISPLAY = "";
process.env.WAYLAND_DISPLAY = "";

const REQUIRE = process.env.REQUIRE_VSP === "1";

describe("VSPAERO live integration", () => {
	test.skipIf(!REQUIRE)("doctor verifies private geometry and solver without changing the student session",async () => {
		const vsp = new VSPService();
		await vsp.createModel("student-session");
		await vsp.addWing({ name: "Student wing", span: 9, rootChord: 2, tipChord: 1, sweep: 3, dihedral: 2 });
		const before = await readFile(VSP_TEMP_MODEL_PATH);
		const detected = await getEnvironmentDependencyReport({features:["vspaero"]});
		expect(detected.dependencies.openvspPythonApi.state).toBe("detected");
		expect(detected.dependencies.vspaero.state).toBe("detected");
		expect(detected.ready).toBe(false);
		const verified = await getEnvironmentDependencyReport({features:["vspaero"],verify:true});
		expect(verified.ready).toBe(true);
		expect(verified.dependencies.openvspPythonApi.state).toBe("operational");
		expect(verified.dependencies.vspaero.state).toBe("operational");
		expect(verified.dependencies.vspaero.version).toBeUndefined(); // API version does not identify the solver binary.
		expect(await readFile(VSP_TEMP_MODEL_PATH)).toEqual(before);
	},90000);
	test.skipIf(!REQUIRE)("effective method, CG, wake and references survive conflicting saved settings", async () => {
		const vsp = new VSPService();
		await vsp.createModel("configuration-acceptance");
		await vsp.addWing({ name: "W", span: 10, rootChord: 2, tipChord: 1, sweep: 0, dihedral: 0 });
		const config: VSPAeroConfig = { analysisType: "vortex_lattice", alpha: [0, 4], mach: .2,
			reynoldsNumber: 1e6, numCpuThreads: 1, numWakeIterations: 5 };
		const origin = await vsp.runVSPAero(config);
		const shifted = await vsp.runVSPAero({ ...config, cgLocation: [.5, 0, 0] });
		expect(shifted.effectiveConfig.cgLocation).toEqual([.5, 0, 0]);
		for (let i = 0; i < origin.results.length; i++) {
			const a = origin.results[i]; const b = shifted.results[i];
			expect(b.CL).toBeCloseTo(a.CL, 8);
			expect(b.CDtot!).toBeCloseTo(a.CDtot!, 8);
			// Moving the moment reference in +x adds dx*Fz to pitch moment.
			expect(b.CMy - a.CMy).toBeCloseTo(.5 * a.CFz! / origin.effectiveConfig.refChord, 8);
		}
		const panel = await vsp.runVSPAero({ ...config, analysisType: "panel", alpha: [4],
			numWakeIterations: 9, numCpuThreads: 2, refArea: 20 });
		expect(panel.results).toHaveLength(1);
		expect(panel.effectiveConfig).toMatchObject({ analysisType: "panel", numWakeIterations: 9,
			numCpuThreads: 2, refArea: 20, refSpan: 10, refChord: 1.5, referenceOverrides: ["refArea"],
			referenceChordBasis: "average", geometrySets: { GeomSet: 0, ThinGeomSet: -1, UseModeFlag: 0, Symmetry: 0 } });
		expect(panel.results[0].convergence?.wakeIterations).toBe(9);
		expect(panel.results[0].converged).toBeNull();
		const settings = { GeomSet: 0, ThinGeomSet: -1, FixedWakeFlag: 1, Symmetry: 1, UnsteadyType: 1,
			m_PropBladesMode: 1, GroundEffectToggle: 1, ManualVrefFlag: 1, ReCrefNpts: 3, Xcg: 99, WakeNumIter: 12 };
		const readSettings = `
vsp.ReadVSPFile("${escapePythonString(VSP_TEMP_MODEL_PATH)}")
settings = vsp.FindContainer("VSPAEROSettings", 0)
values = ${JSON.stringify(settings)}
parms = {name: vsp.FindParm(settings, name, 'VSPAERO') for name in values}
if not all(parms.values()): raise RuntimeError('Missing VSPAERO fixture parameter')
`;
		const saved = await runVSPPythonScript(`${readSettings}
for name, parm in parms.items(): vsp.SetParmVal(parm, values[name])
vsp.WriteVSPFile("${escapePythonString(VSP_TEMP_MODEL_PATH)}", vsp.SET_ALL)
`);
		expect(saved.success, saved.error).toBe(true);
		// A fresh Python process must see the conflicting settings on disk.
		const loaded = await runVSPPythonScript(`${readSettings}
result['data'] = {name: vsp.GetParmVal(parm) for name, parm in parms.items()}
`);
		expect(loaded.success, loaded.error).toBe(true);
		expect(loaded.data).toEqual(settings);
		const conflict = await vsp.runVSPAero(config);
		expect(conflict.effectiveConfig).toEqual(origin.effectiveConfig);
		for (let i = 0; i < origin.results.length; i++) {
			for (const key of ["CL", "CDtot", "CMy"] as const) {
				expect(conflict.results[i][key]!).toBeCloseTo(origin.results[i][key]!, 8);
			}
		}
		for (const polar of [origin, shifted, panel, conflict]) {
			const deck = polar.effectiveConfig.solverInput;
			expect(createHash("sha256").update(deck.text).digest("hex")).toBe(deck.sha256);
			expect(polar.effectiveConfig.referenceWingId).toBeTruthy();
		}
	}, 180000);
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
