import type { VSPAeroConfig, VSPAeroEffectiveConfig } from "./types";
import { createHash } from "node:crypto";

export interface VSPAeroRequest extends Omit<VSPAeroConfig, "alpha" | "cgLocation" | "wakeNumIter"> {
 alpha: number[];
 beta: number;
 reynoldsNumber: number;
 cgLocation: [number, number, number];
 numWakeIterations: number;
 numCpuThreads: number;
}

function bounded(value: unknown, name: string, min: number, max: number, integer = false): number {
 if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
  throw new Error(`VSPAERO ${name} must be ${integer ? "an integer" : "a finite number"} between ${min} and ${max}`);
 }
 return value;
}

/** Validate before discovery or allocation. Bounds are OpenVSP 3.46 input limits,
 * not an assertion that the entire aerodynamic range is scientifically qualified. */
export function normalizeVspaeroConfig(config: VSPAeroConfig): VSPAeroRequest {
 if (config.analysisType !== "panel" && config.analysisType !== "vortex_lattice") throw new Error("VSPAERO analysisType must be panel or vortex_lattice");
 const alpha = (Array.isArray(config.alpha) ? config.alpha : [config.alpha]).map(a => bounded(a, "alpha", -180, 180));
 if (!alpha.length || alpha.length > 100 || new Set(alpha).size !== alpha.length) throw new Error("VSPAERO requires 1–100 distinct alpha points");
 const step = alpha.length > 1 ? (alpha.at(-1)! - alpha[0]) / (alpha.length - 1) : 0;
 if (alpha.some((a, i) => Math.abs(a - alpha[0] - i * step) > 1e-6)) throw new Error("VSPAERO requires a UNIFORM alpha sweep");
 if (config.numWakeIterations != null && config.wakeNumIter != null && config.numWakeIterations !== config.wakeNumIter) throw new Error("VSPAERO wake iteration aliases disagree");
 const cg = config.cgLocation ?? [0, 0, 0];
 if (!Array.isArray(cg) || cg.length !== 3) throw new Error("VSPAERO cgLocation must contain exactly three coordinates");
 const reference = (value: number | undefined, name: string, max: number): number | undefined => {
  if (value == null) return undefined;
  const result = bounded(value, name, 0, max);
  if (result <= .0000005) throw new Error(`VSPAERO ${name} must exceed 0.0000005 to stay positive in the solver input`);
  return result;
 };
 return {
  analysisType: config.analysisType, alpha, mach: bounded(config.mach, "mach", 0, 5), beta: bounded(config.beta ?? 0, "beta", -180, 180),
  reynoldsNumber: reference(config.reynoldsNumber ?? 1e7, "reynoldsNumber", 1e12)!,
  refArea: reference(config.refArea, "refArea", 1e12), refSpan: reference(config.refSpan, "refSpan", 1e6), refChord: reference(config.refChord, "refChord", 1e6),
  cgLocation: cg.map((v, i) => bounded(v, `cgLocation[${i}]`, -1e12, 1e12)) as [number, number, number],
  numWakeIterations: bounded(config.numWakeIterations ?? config.wakeNumIter ?? 5, "numWakeIterations", 3, 255, true),
  numCpuThreads: bounded(config.numCpuThreads ?? 4, "numCpuThreads", 1, 255, true),
 };
}

/** Named input read-back catches missing/ignored API inputs before meshing or solving. */
export const VSPAERO_CONFIG_PREPARE = `
import math
request = args['vspaero']
def _input(analysis, name, value, integer=False):
    if name not in vsp.GetAnalysisInputNames(analysis):
        raise RuntimeError('OpenVSP does not support required input ' + analysis + '.' + name)
    expected_type = vsp.INT_DATA if integer else vsp.DOUBLE_DATA
    if vsp.GetAnalysisInputType(analysis, name) != expected_type:
        raise RuntimeError('OpenVSP input type changed: ' + analysis + '.' + name)
    setter = vsp.SetIntAnalysisInput if integer else vsp.SetDoubleAnalysisInput
    getter = vsp.GetIntAnalysisInput if integer else vsp.GetDoubleAnalysisInput
    setter(analysis, name, [value], 0)
    observed = list(getter(analysis, name, 0))
    if len(observed) != 1 or not math.isfinite(observed[0]) or observed[0] != value:
        raise RuntimeError('OpenVSP did not apply ' + analysis + '.' + name)
    return observed[0]
geom_sets = {'GeomSet': vsp.SET_ALL if request['analysisType'] == 'panel' else vsp.SET_NONE,
             'ThinGeomSet': vsp.SET_NONE if request['analysisType'] == 'panel' else vsp.SET_ALL,
             'UseModeFlag': 0, 'Symmetry': 0}
def _geometry_inputs(analysis):
    return {name: _input(analysis, name, value, True) for name, value in geom_sets.items()}
geometries = list(vsp.FindGeoms())
if not geometries:
    raise RuntimeError('VSPAERO requires a nonempty model')
wings = [geom for geom in geometries if vsp.GetGeomTypeName(geom).lower() == 'wing']
reference = {}
for field, parm, upper in [('refArea', 'TotalArea', 1e12), ('refSpan', 'TotalSpan', 1e6), ('refChord', 'TotalChord', 1e6)]:
    if field in request:
        value = request[field]
    elif wings:
        value = vsp.GetParmVal(wings[0], parm, 'WingGeom')
    else:
        raise RuntimeError('Provide refArea, refSpan and refChord for a model without a reference wing')
    if not math.isfinite(value) or value <= 0.0000005 or value > upper:
        raise RuntimeError('VSPAERO reference must exceed 0.0000005 and be at most ' + str(upper) + ': ' + field)
    reference[field] = value
geometry_inputs = _geometry_inputs(geom_name)
`;

export const VSPAERO_CONFIG_GEOMETRY_VERIFY = `
for result_name, input_name in [('GeometrySet', 'GeomSet'), ('ThinGeometrySet', 'ThinGeomSet')]:
    values = list(vsp.GetIntResults(geometry_result, result_name, 0))
    if len(values) != 1 or values[0] != geometry_inputs[input_name]:
        raise RuntimeError('VSPAERO executed geometry differs from requested ' + input_name)
    geometry_inputs[input_name] = values[0]
`;

export const VSPAERO_CONFIG_SWEEP = `
sweep_geometry = _geometry_inputs(sweep_name)
if sweep_geometry != geometry_inputs:
    raise RuntimeError('VSPAERO geometry preparation and sweep methods disagree')
# These fields define the advertised steady, full-model analysis. Loaded model
# settings must not switch to fixed-wake, rotating, ground-effect or multi-Re runs.
integer_inputs = {**geom_sets, 'RefFlag': 0, 'AlphaNpts': len(request['alpha']), 'MachNpts': 1, 'BetaNpts': 1,
    'NCPU': request['numCpuThreads'], 'WakeNumIter': request['numWakeIterations'], 'FixedWakeFlag': 0,
    'UnsteadyType': vsp.STABILITY_OFF, 'PropBladesMode': vsp.VSPAERO_PROP_STATIC, 'GroundEffectToggle': 0,
    'ManualVrefFlag': 0, 'ReCrefNpts': 1, 'FromSteadyState': 0, 'StopBeforeRun': 0, 'NoiseCalcFlag': 0}
double_inputs = {'Sref': reference['refArea'], 'bref': reference['refSpan'], 'cref': reference['refChord'],
    'Xcg': request['cgLocation'][0], 'Ycg': request['cgLocation'][1], 'Zcg': request['cgLocation'][2],
    'AlphaStart': request['alpha'][0], 'AlphaEnd': request['alpha'][-1],
    'MachStart': request['mach'], 'MachEnd': request['mach'], 'BetaStart': request['beta'], 'BetaEnd': request['beta'],
    'ReCref': request['reynoldsNumber'], 'ReCrefEnd': request['reynoldsNumber']}
for name, value in integer_inputs.items():
    _input(sweep_name, name, value, True)
for name, value in double_inputs.items():
    _input(sweep_name, name, value)
`;

/** Verify the actual emitted solver deck too: API setters can read back a value
 * which the manager clamps or overrides only during ExecAnalysis. */
export const VSPAERO_CONFIG_VERIFY = `
import hashlib
with open(os.path.splitext(model_path)[0] + '.vspaero', 'rb') as source:
    solver_input_bytes = source.read(1024 * 1024 + 1)
if len(solver_input_bytes) > 1024 * 1024:
    raise RuntimeError('VSPAERO solver input exceeds the evidence size limit')
solver_input_text = solver_input_bytes.decode('utf-8')
deck = {}
for line in solver_input_text.splitlines():
        if '=' not in line:
            continue
        name, value = line.split('=', 1)
        name = name.strip()
        if name in ['Sref', 'Bref', 'Cref', 'X_cg', 'Y_cg', 'Z_cg', 'Mach', 'AoA', 'Beta', 'ReCref', 'WakeIters', 'Symmetry']:
            if name in deck:
                raise RuntimeError('VSPAERO repeated solver input ' + name)
            deck[name] = [float(part.strip()) for part in value.split(',')]
expected_deck = {'Sref': [reference['refArea']], 'Bref': [reference['refSpan']], 'Cref': [reference['refChord']],
    'X_cg': [request['cgLocation'][0]], 'Y_cg': [request['cgLocation'][1]], 'Z_cg': [request['cgLocation'][2]],
    'Mach': [request['mach']], 'AoA': request['alpha'], 'Beta': [request['beta']], 'ReCref': [request['reynoldsNumber']],
    'WakeIters': [request['numWakeIterations']], 'Symmetry': [0]}
for name, expected in expected_deck.items():
    observed = deck.get(name, [])
    if len(observed) != len(expected) or any(not math.isfinite(a) or abs(a-b) > 0.000000501 for a,b in zip(observed, expected)):
        raise RuntimeError('VSPAERO solver input differs from requested ' + name)
for name in ['Sref', 'Bref', 'Cref', 'ReCref']:
    if deck[name][0] <= 0:
        raise RuntimeError('VSPAERO solver input rounded to a nonpositive ' + name)
for entry in started:
    evidence = json.loads(pathlib.Path(str(entry).replace('.started.json', '.finished.json')).read_text())
    if evidence.get('executable') == 'vspaero':
        argv = evidence.get('args', [])
        if '-omp' not in argv or argv[argv.index('-omp')+1:argv.index('-omp')+2] != [str(request['numCpuThreads'])]:
            raise RuntimeError('VSPAERO CPU setting was not applied to the solver invocation')
effective_config = {'openVspVersion': vsp.GetVSPVersion(),
    'analysisType': 'panel' if sweep_geometry['GeomSet'] == vsp.SET_ALL and sweep_geometry['ThinGeomSet'] == vsp.SET_NONE else 'vortex_lattice',
    'alpha': deck['AoA'], 'mach': deck['Mach'][0], 'beta': deck['Beta'][0], 'reynoldsNumber': deck['ReCref'][0],
    'refArea': deck['Sref'][0], 'refSpan': deck['Bref'][0], 'refChord': deck['Cref'][0],
    'cgLocation': [deck['X_cg'][0], deck['Y_cg'][0], deck['Z_cg'][0]],
    'numWakeIterations': int(deck['WakeIters'][0]), 'numCpuThreads': request['numCpuThreads'],
    'geometrySets': geometry_inputs,
    'referenceWingId': wings[0] if wings and any(field not in request for field in ['refArea', 'refSpan', 'refChord']) else None,
    'referenceOverrides': [field for field in ['refArea', 'refSpan', 'refChord'] if field in request],
    'referenceChordBasis': 'explicit' if 'refChord' in request else 'average',
    'solverInput': {'text': solver_input_text, 'sha256': hashlib.sha256(solver_input_bytes).hexdigest()}}
`;

export function parseVspaeroEffectiveConfig(value: unknown, config: VSPAeroConfig): VSPAeroEffectiveConfig {
 if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("VSPAERO effective configuration is missing");
 const raw = value as Record<string, unknown>;
 const normalized = normalizeVspaeroConfig(raw as unknown as VSPAeroConfig);
 const expected = normalizeVspaeroConfig(config);
 if (typeof raw.openVspVersion !== "string" || !raw.openVspVersion.trim()) throw new Error("VSPAERO effective version is missing");
 for (const key of ["analysisType", "numWakeIterations", "numCpuThreads"] as const) {
  if (raw[key] !== expected[key]) throw new Error(`VSPAERO effective ${key} differs from requested configuration`);
 }
 for (const key of ["mach", "beta", "reynoldsNumber", "refArea", "refSpan", "refChord"] as const) {
  if (typeof raw[key] !== "number" || (expected[key] != null && Math.abs(raw[key] - expected[key]!) > .000000501)) throw new Error(`VSPAERO effective ${key} is missing or different`);
 }
 for (const key of ["alpha", "cgLocation"] as const) {
  if (!Array.isArray(raw[key]) || normalized[key].length !== expected[key].length || normalized[key].some((v, i) => Math.abs(v - expected[key][i]) > .000000501)) throw new Error(`VSPAERO effective ${key} differs`);
 }
 const sets = raw.geometrySets as Record<string, unknown> | undefined;
 if (!sets || sets.UseModeFlag !== 0 || sets.Symmetry !== 0 || sets.GeomSet !== (expected.analysisType === "panel" ? 0 : -1) || sets.ThinGeomSet !== (expected.analysisType === "panel" ? -1 : 0)) throw new Error("VSPAERO effective geometry sets differ");
 const solverInput = raw.solverInput as Record<string, unknown> | undefined;
 if (!solverInput || typeof solverInput.text !== "string" || Buffer.byteLength(solverInput.text) > 1024 * 1024 || solverInput.sha256 !== createHash("sha256").update(solverInput.text).digest("hex")) throw new Error("VSPAERO solver input evidence is missing or corrupt");
 const overrides = (["refArea", "refSpan", "refChord"] as const).filter(key => expected[key] != null);
 if (JSON.stringify(raw.referenceOverrides) !== JSON.stringify(overrides) || raw.referenceChordBasis !== (expected.refChord != null ? "explicit" : "average") || (overrides.length < 3 && (typeof raw.referenceWingId !== "string" || !raw.referenceWingId))) throw new Error("VSPAERO reference provenance is missing or different");
 return { ...normalized, refArea: normalized.refArea!, refSpan: normalized.refSpan!, refChord: normalized.refChord!, openVspVersion: raw.openVspVersion,
  geometrySets: { GeomSet: Number(sets.GeomSet), ThinGeomSet: Number(sets.ThinGeomSet), UseModeFlag: 0, Symmetry: 0 },
  referenceWingId: overrides.length < 3 ? raw.referenceWingId as string : null, referenceOverrides: overrides,
  referenceChordBasis: expected.refChord != null ? "explicit" : "average", solverInput: { text: solverInput.text, sha256: solverInput.sha256 as string } };
}
