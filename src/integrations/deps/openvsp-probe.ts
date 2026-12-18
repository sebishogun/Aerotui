import { constants } from "node:fs";
import { access, mkdtemp, rm, stat, lstat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { DependencyProbe } from "./collector";
import { createDependencyObservation, type DependencyCheck, type DependencyState } from "./report";
import { executeOpenVspProbe, inspectOpenVspRuntime, openVspRuntimeCurrent } from "../openvsp/runtime-probe";
import { normalizeVspaeroConfig, VSPAERO_CONFIG_PREPARE, VSPAERO_CONFIG_GEOMETRY_VERIFY, VSPAERO_CONFIG_SWEEP, VSPAERO_CONFIG_VERIFY } from "../openvsp/vspaero-config";
import { VSPAERO_RESULT_CAPTURE, parseVspaeroResults } from "../openvsp/vspaero-results";
import {
	ensureWindowsVspaeroSupervisor,
	VSPAERO_SUPERVISION_SETUP,
	VSPAERO_SUPERVISION_VERIFY,
} from "../openvsp/vspaero-supervision";
import { VSPScriptBridge } from "../openvsp/script-bridge";
import { scientificExecutableIdentity } from "../scientific-executable";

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
		const probeArgs: Record<string, unknown> = { vspaero: SOLVER_CONFIG };
		if (id === "vspaero" && process.platform === "win32") {
			let supervisorPath: string | null = null;
			try {
				supervisorPath = await ensureWindowsVspaeroSupervisor();
			} catch (error) {
				return observed(
					"broken",
					error instanceof Error ? error.message : "Windows VSPAERO native supervisor validation failed",
				);
			}
			if (!supervisorPath) {
				return observed(
					"incompatible",
					"Windows VSPAERO native supervisor executable is not available in this build; use a packaged Windows release or set AEROTUI_VSPAERO_SUPERVISOR",
				);
			}
			probeArgs.vspaero_supervisor = supervisorPath;
		}
		const response = await executeOpenVspProbe(facts.pythonPath!, id === "vspaero" ? SOLVER_CHECK : GEOMETRY_CHECK,
			probeArgs, context.signal, id === "vspaero" ? 30_000 : 15_000, 2 * 1024 * 1024);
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

/** The standalone script route uses its own runtime, never Python API evidence. */
export function createVspscriptDependencyProbe(bridge = new VSPScriptBridge()): DependencyProbe {
	return async (id, context) => {
		if (id !== "vspscript") throw new TypeError("Not a VSPScript dependency");
		if (context.mode !== "detect" && context.mode !== "verify") throw new TypeError("Unknown dependency probe mode");
		const found = await bridge.resolveVspscriptEvidence(context.signal);
		const checks: DependencyCheck[] = [];
		const observed = (state: DependencyState, reason: string) => createDependencyObservation({ id, state, reason,
			path: found.path, checks, checkedAt: new Date().toISOString() });
		if (found.state !== "found") return observed(found.state, found.reason);
		checks.push({ name: "script executable", level: "detection", outcome: "passed", detail: "Usable executable selected by the VSPScript integration" });
		if (context.mode === "detect") return observed("detected", "Executable found; script save/reload verification has not run");
		const identity = await scientificExecutableIdentity(found.path);
		if (!identity || context.signal.aborted) return observed("not-checked", "VSPScript setup changed or verification was cancelled");
		const directory = await mkdtemp(join(tmpdir(), "aerotui-vspscript-check-"));
		try {
			const output = join(directory, "owned-wing.vsp3");
			const result = await bridge.executeScript(bridge.generateSetupCheckScript(output), 15_000, { signal: context.signal, cwd: directory });
			const execution = result.execution;
			if (context.signal.aborted || result.stale || !execution || execution.cancelled || execution.timedOut || execution.outputLimitExceeded || execution.spawnFailed) {
				return observed("not-checked", "VSPScript verification was interrupted or the selected setup changed");
			}
			let valid = false;
			if (result.success) {
				try {
					const file = await lstat(output);
					const records = result.output.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith("AEROTUI_SCRIPT_GEOMETRY:"));
					valid = file.isFile() && file.size > 0 && records.length === 1 && records[0] === "AEROTUI_SCRIPT_GEOMETRY:save-reload-v1";
				} catch { /* Absent or invalid private output does not prove operation. */ }
			}
			if (await bridge.resolveVspscript(context.signal) !== found.path || identity !== await scientificExecutableIdentity(found.path) || context.signal.aborted) return observed("not-checked", "VSPScript setup changed or verification was cancelled");
			checks.push({ name: "owned script wing save/reload", level: "operation", outcome: valid ? "passed" : "failed",
				detail: valid ? "Fresh wing count, type, span and chord dimensions survived save/reload" : "Owned script execution or expected geometry output failed" });
			return observed(valid ? "operational" : "broken", valid ? "Script geometry operation passed; aerodynamic validation remains separate" : "Selected VSPScript failed its private geometry check; inspect or repair that installation");
		} finally { await rm(directory, { recursive: true, force: true }); }
	};
}
