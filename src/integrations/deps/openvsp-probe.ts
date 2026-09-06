import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DependencyProbe } from "./collector";
import { createDependencyObservation, type DependencyCheck, type DependencyState } from "./report";
import { executeOpenVspProbe, inspectOpenVspRuntime, openVspRuntimeCurrent } from "../openvsp/runtime-probe";
import { normalizeVspaeroConfig, VSPAERO_CONFIG_PREPARE, VSPAERO_CONFIG_GEOMETRY_VERIFY, VSPAERO_CONFIG_SWEEP, VSPAERO_CONFIG_VERIFY } from "../openvsp/vspaero-config";
import { VSPAERO_RESULT_CAPTURE, parseVspaeroResults } from "../openvsp/vspaero-results";
import { VSPAERO_SUPERVISION_SETUP, VSPAERO_SUPERVISION_VERIFY } from "../openvsp/vspaero-supervision";

const GEOMETRY_CHECK = `
import openvsp as vsp
vsp.ClearVSPModel()
wing = vsp.AddGeom('WING')
if not wing: raise RuntimeError('Wing creation failed')
vsp.SetGeomName(wing, 'AeroTUI setup check')
vsp.SetParmVal(wing, 'TotalSpan', 'WingGeom', 7.25)
vsp.Update()
if abs(vsp.GetParmVal(wing, 'TotalSpan', 'WingGeom') - 7.25) > 1e-6:
    raise RuntimeError('Wing dimension did not apply')
os.chdir(run_dir)
model_path = os.path.join(run_dir, 'owned-check.vsp3')
vsp.WriteVSPFile(model_path, vsp.SET_ALL)
vsp.ClearVSPModel()
if list(vsp.FindGeoms()): raise RuntimeError('Model did not clear')
vsp.ReadVSPFile(model_path)
geoms = list(vsp.FindGeoms())
if len(geoms) != 1 or vsp.GetGeomTypeName(geoms[0]).lower() != 'wing':
    raise RuntimeError('Saved wing did not reload')
span = vsp.GetParmVal(geoms[0], 'TotalSpan', 'WingGeom')
if abs(span - 7.25) > 1e-6: raise RuntimeError('Saved dimension did not round-trip')
result['geometry'] = {'span': span, 'count': len(geoms), 'type': 'wing'}
`;
const SOLVER_CONFIG = normalizeVspaeroConfig({ analysisType: "vortex_lattice", alpha: [4], mach: .2,
	reynoldsNumber: 1e6, numWakeIterations: 3, numCpuThreads: 1 });
const SOLVER_CHECK = `${GEOMETRY_CHECK}
start_time = time.time()
geom_name = 'VSPAEROComputeGeometry'
vsp.SetAnalysisInputDefaults(geom_name)
${VSPAERO_CONFIG_PREPARE}
geometry_result = vsp.ExecAnalysis(geom_name)
if not geometry_result: raise RuntimeError('Geometry computation failed')
${VSPAERO_CONFIG_GEOMETRY_VERIFY}
sweep_name = 'VSPAEROSweep'
vsp.SetAnalysisInputDefaults(sweep_name)
${VSPAERO_CONFIG_SWEEP}
${VSPAERO_SUPERVISION_SETUP}
if not vsp.ExecAnalysis(sweep_name): raise RuntimeError('Sweep failed')
${VSPAERO_SUPERVISION_VERIFY}
${VSPAERO_CONFIG_VERIFY}
${VSPAERO_RESULT_CAPTURE}
`;

export function createOpenVspDependencyProbe(): DependencyProbe {
	return async (id, context) => {
		if (id !== "openvspPythonApi" && id !== "vspaero") throw new TypeError("Not an OpenVSP bridge dependency");
		const facts = await inspectOpenVspRuntime(context.signal);
		const checks: DependencyCheck[] = [];
		let path = facts.pythonPath;
		const observed = (state: DependencyState, reason: string) => createDependencyObservation({ id, state, reason, path,
			version: id === "openvspPythonApi" ? facts.version : undefined, checks, checkedAt: new Date().toISOString() });
		if (facts.state !== "detected") return observed(id === "vspaero" && facts.state === "missing" ? "not-checked" : facts.state,
			id === "vspaero" ? "The bridge's solver selection could not be inspected; check the OpenVSP Python environment" : facts.reason);
		checks.push({ name: "bridge Python API", level: "detection", outcome: "passed", detail: `Selected OpenVSP import/version responded (${facts.version})` });
		if (id === "vspaero") {
			path = undefined;
			if (!facts.solverDirectory) return observed("incompatible", "OpenVSP did not provide its solver directory; use a compatible Python API");
			for (const tool of ["vspaero", "vsploads"]) {
				const candidate = join(facts.solverDirectory, tool + (process.platform === "win32" ? ".exe" : ""));
				try {
					if (!(await stat(candidate)).isFile()) throw new Error("Not a file");
					await access(candidate, process.platform === "win32" ? constants.F_OK : constants.X_OK);
				} catch { return observed("broken", `Selected OpenVSP installation lacks usable ${tool}; repair that installation`); }
				if (tool === "vspaero") path = candidate;
			}
			checks.push({ name: "selected solver and postprocessor", level: "detection", outcome: "passed", detail: "Executables found in the Python API's actual solver directory" });
		}
		if (!await openVspRuntimeCurrent(facts, context.signal)) return observed("not-checked", "OpenVSP setup changed or inspection was cancelled");
		if (context.mode === "detect") return observed("detected", "Present in the selected bridge environment; functional verification has not run");
		if (context.mode !== "verify") throw new TypeError("Unknown dependency probe mode");
		if (id === "vspaero" && process.platform === "win32") return observed("incompatible", "Windows VSPAERO exit verification is not implemented; this analysis route cannot yet be accepted");
		const response = await executeOpenVspProbe(facts.pythonPath!, id === "vspaero" ? SOLVER_CHECK : GEOMETRY_CHECK,
			{ vspaero: SOLVER_CONFIG }, context.signal, id === "vspaero" ? 30_000 : 15_000, 2 * 1024 * 1024);
		const execution = response.execution;
		if (context.signal.aborted || execution.cancelled || execution.timedOut || execution.spawnFailed || execution.outputLimitExceeded
			|| !await openVspRuntimeCurrent(facts, context.signal)) return observed("not-checked", "OpenVSP verification was interrupted or the selected setup changed");
		let valid = false;
		try {
			const raw = response.data as { geometry?: { span?: unknown; count?: unknown; type?: unknown }; data?: unknown } | null;
			valid = execution.success && raw?.geometry?.span === 7.25 && raw.geometry.count === 1 && raw.geometry.type === "wing";
			if (valid && id === "vspaero") {
				const polar = parseVspaeroResults(raw!.data, SOLVER_CONFIG);
				valid = polar.results[0].CL > 0 && polar.results[0].CDtot! > 0;
			}
		} catch { valid = false; }
		checks.push({ name: id === "vspaero" ? "owned wing aerodynamic solve" : "owned wing save/reload", level: "operation",
			outcome: valid ? "passed" : "failed", detail: valid ? "Fresh private geometry/output passed the requested check" : "Fresh private output was missing, invalid or different from the request" });
		return observed(valid ? "operational" : "broken", valid
			? "Owned operation passed; student-model convergence and scientific qualification remain separate"
			: "The selected OpenVSP setup failed its owned operation; repair or inspect that setup");
	};
}
