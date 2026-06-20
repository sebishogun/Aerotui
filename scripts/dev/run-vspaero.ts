/** Exercise the VSPAERO pipeline (create model → add wing → run sweep) the way
 * the VSP tab does, to verify it works end-to-end and surface any crash. */
import { VSPService } from "../../src/integrations/openvsp/service";
const svc = new VSPService();
try {
	console.log("create model…");
	await svc.createModel("AeroTUI_Model");
	console.log("add wing…");
	await svc.addWing({ name: "wing", span: 6, rootChord: 1, tipChord: 0.6, sweep: 10, dihedral: 3 } as never);
	console.log("run VSPAERO (alpha 0,2,4,6 @ M0.1)…");
	const polar = await svc.runVSPAero({ alpha: [0, 2, 4, 6], mach: 0.1, analysisType: "vortex_lattice" } as never);
	console.log(`results (${polar.results.length}):`);
	for (const r of polar.results)
		console.log(`  a=${r.alpha}  CL=${r.CL?.toFixed(3)}  CDi=${r.CDi?.toFixed(4)}  E=${r.E?.toFixed(1)}`);
} catch (e) {
	console.log("CRASH:", e instanceof Error ? `${e.message}\n${e.stack}` : e);
}
