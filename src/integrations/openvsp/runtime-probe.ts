import { constants } from "node:fs";
import { access, mkdtemp, open, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { findCompatiblePythonAsync } from "./installer";
import { resolveCommandPathEvidenceAsync } from "../../core/paths";
import { currentProbeGeneration } from "../deps/probe-cache";
import { runCommandTreeArgv, type RunCommandTreeResult } from "../process-runner";
import { SharedInspection } from "../shared-inspection";

export interface OpenVspRuntime {
	state: "detected" | "missing" | "broken" | "not-checked";
	reason: string;
	pythonPath?: string;
	pythonSource?: "mise" | "pyenv" | "system";
	version?: string;
	solverDirectory?: string;
	/** Internal identity evidence, never serialized by the dependency report. */
	files?: Readonly<Record<string, string>>;
	key?: string;
}

export function openVspEnvironment(): NodeJS.ProcessEnv {
	const local = join(homedir(), ".local", "lib");
	return { ...process.env, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH ? `${local}:${process.env.LD_LIBRARY_PATH}` : local };
}
function environmentKey(): string {
	return createHash("sha256").update(JSON.stringify([process.cwd(), currentProbeGeneration(),
		Object.entries(openVspEnvironment()).sort(([a], [b]) => a.localeCompare(b))])).digest("hex");
}
async function identity(path: string): Promise<string | null> {
	try { const s = await stat(path, { bigint: true }); return [s.dev, s.ino, s.mode, s.size, s.mtimeNs, s.ctimeNs].join(":"); }
	catch { return null; }
}
async function executable(path: string): Promise<boolean> {
	try { if (!(await stat(path)).isFile()) return false; await access(path, process.platform === "win32" ? constants.F_OK : constants.X_OK); return true; }
	catch { return false; }
}

/** Match the bridge's compatible-Python then python3/python fallback, resolving
 * relative overrides before entering an owned workspace. */
async function selectPython(signal: AbortSignal): Promise<{ path: string; source: "mise" | "pyenv" | "system" } | null> {
	const compatible = await findCompatiblePythonAsync({ signal });
	if (signal.aborted) return null;
	if (compatible) {
		const path = compatible.path;
		if (isAbsolute(path) || path.includes("/") || path.includes("\\")) return { path: resolve(path), source: compatible.source };
		const found = await resolveCommandPathEvidenceAsync(path, { signal });
		return found.state === "found" ? { path: found.path, source: compatible.source } : null;
	}
	for (const name of ["python3", "python"]) {
		if (signal.aborted) return null;
		const found = await resolveCommandPathEvidenceAsync(name, { signal });
		if (found.state === "found") return { path: found.path, source: "system" };
		if (found.state === "not-checked") return null;
	}
	return null;
}

async function readResult(path: string): Promise<unknown> {
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
	try {
		const s = await file.stat();
		if (!s.isFile() || s.size > 2 * 1024 * 1024) return null;
		const bytes = Buffer.alloc(2 * 1024 * 1024 + 1);
		const read = await file.read(bytes, 0, bytes.length, 0);
		return read.bytesRead <= 2 * 1024 * 1024 ? JSON.parse(bytes.subarray(0, read.bytesRead).toString("utf8")) : null;
	} finally { await file.close(); }
}

/** Absolute script launched from the application's CWD, as in the bridge.
 * Python imports retain relative PYTHONPATH semantics; calculations chdir only
 * after importing. No student session file is read, written or locked. */
export async function executeOpenVspProbe(python: string, body: string, args: Record<string, unknown>, signal: AbortSignal,
	timeout = 15_000, maximumOutputBytes = 64 * 1024): Promise<{ execution: RunCommandTreeResult; data: unknown }> {
	signal.throwIfAborted();
	const directory = await mkdtemp(join(tmpdir(), "aerotui-openvsp-check-"));
	try {
		await writeFile(join(directory, "args.json"), JSON.stringify(args), { mode: 0o600 });
		await writeFile(join(directory, "check.py"), `import json, os, sys, time\nsys.dont_write_bytecode = True\nrun_dir = os.path.dirname(os.path.abspath(__file__))\nwith open(os.path.join(run_dir, 'args.json'), encoding='utf-8') as source: args = json.load(source)\nresult = {}\ntry:\n${body.split("\n").map(line => `    ${line}`).join("\n")}\nexcept Exception:\n    result = {'problem': 'operation-failed'}\nwith open(os.path.join(run_dir, 'result.json'), 'w', encoding='utf-8') as output: json.dump(result, output, allow_nan=False)\n`, { mode: 0o600 });
		const execution = await runCommandTreeArgv({ args: [python, join(directory, "check.py")], cwd: process.cwd(), signal,
			timeout, killGraceMs: 150, maxOutputBytes: maximumOutputBytes, stdin: "ignore",
			env: { ...openVspEnvironment(), DISPLAY: "", WAYLAND_DISPLAY: "" } });
		let data: unknown = null;
		if (execution.success && !signal.aborted) { try { data = await readResult(join(directory, "result.json")); } catch { /* No valid output. */ } }
		return { execution, data };
	} finally { await rm(directory, { recursive: true, force: true }); }
}

const INSPECT = `
from importlib.util import find_spec
import pathlib
sys.dont_write_bytecode = True
def file_identity(path):
    try:
        s = os.stat(path)
        return ':'.join(str(value) for value in [s.st_dev,s.st_ino,s.st_mode,s.st_size,s.st_mtime_ns,s.st_ctime_ns])
    except FileNotFoundError: return 'missing'
# The disposable script root is sys.path[0]. Persistent search roots must also
# be tracked: a new earlier package changes selection without changing the old one.
search_files = set(os.path.abspath(path) for path in sys.path if os.path.abspath(path) != run_dir)
for path in list(search_files):
    if os.path.isdir(path):
        search_files.update(str(p) for p in pathlib.Path(path).glob('*.pth'))
        search_files.add(os.path.join(path, 'openvsp'))
search_files.add(os.path.join(sys.prefix, 'pyvenv.cfg'))
spec = find_spec('openvsp')
if spec and spec.origin and os.path.isabs(spec.origin): search_files.add(spec.origin)
before = {path: file_identity(path) for path in search_files}
import_started_ns = time.time_ns()
try:
    import openvsp as vsp
except ModuleNotFoundError as error:
    result = {'problem': 'missing-package' if error.name == 'openvsp' else 'import-failed'}
else:
    module_files = sorted(set(os.path.abspath(module.__file__) for name, module in sys.modules.items()
        if (name == 'openvsp' or name.startswith('openvsp.') or name == '_vsp') and getattr(module, '__file__', None)))
    solver_dir = os.path.abspath(vsp.GetVSPAEROPath()) if hasattr(vsp, 'GetVSPAEROPath') else None
    files = module_files + [os.path.dirname(path) for path in module_files] + [sys.executable] + list(search_files)
    if solver_dir:
        files.append(solver_dir)
        files += [os.path.join(solver_dir, name + ('.exe' if os.name == 'nt' else '')) for name in ['vspaero', 'vsploads']]
    version = vsp.GetVSPVersion()
    identities = {path: file_identity(path) for path in sorted(set(files))}
    # Never associate an already-loaded module with replacement file identities.
    # Compare the selected origin/search roots, and reject imported files or
    # package directories modified during this import (including native modules).
    changed = any(file_identity(path) != value for path, value in before.items())
    for path in module_files + [os.path.dirname(path) for path in module_files]:
        s = os.stat(path)
        changed = changed or s.st_mtime_ns >= import_started_ns or s.st_ctime_ns >= import_started_ns
    result = {'problem': 'setup-changed'} if changed else {'version': version, 'solverDirectory': solver_dir, 'files': identities}
`;

const cache = new Map<string, { facts: OpenVspRuntime; until: number }>();
const pending = new Map<string, SharedInspection<OpenVspRuntime>>();
async function filesCurrent(facts: OpenVspRuntime): Promise<boolean> {
	if (!facts.files) return false;
	return (await Promise.all(Object.entries(facts.files).map(async ([path, expected]) => (await identity(path) ?? "missing") === expected))).every(Boolean);
}
export async function openVspRuntimeCurrent(facts: OpenVspRuntime, signal: AbortSignal): Promise<boolean> {
	if (signal.aborted || !facts.key || !facts.pythonPath) return false;
	const selected = await selectPython(signal);
	if (!selected || selected.path !== facts.pythonPath) return false;
	const pythonIdentity = await identity(selected.path);
	const filesMatch = await filesCurrent(facts);
	return filesMatch && !signal.aborted && facts.key === `${environmentKey()}:${selected.path}:${pythonIdentity}`;
}

/** Cheap shared import evidence; operational checks are deliberately uncached. */
export async function inspectOpenVspRuntime(signal: AbortSignal = new AbortController().signal): Promise<OpenVspRuntime> {
	const unchecked = (): OpenVspRuntime => ({ state: "not-checked", reason: "OpenVSP inspection was interrupted or the selected setup changed" });
	if (signal.aborted) return unchecked();
	const environment = environmentKey();
	const selected = await selectPython(signal);
	if (signal.aborted || environment !== environmentKey()) return unchecked();
	if (!selected || !await executable(selected.path)) return { state: "not-checked", reason: "No usable bridge interpreter was selected; inspect Python setup" };
	const key = `${environment}:${selected.path}:${await identity(selected.path)}`;
	const hit = cache.get(key);
	if (hit && hit.until > Date.now() && await openVspRuntimeCurrent(hit.facts, signal)) return hit.facts;
	cache.delete(key);
	let shared = pending.get(key);
	if (!shared || shared.cancelled) {
		shared = new SharedInspection(async ownedSignal => {
			const response = await executeOpenVspProbe(selected.path, INSPECT, {}, ownedSignal);
			const execution = response.execution;
			if (execution.cancelled || execution.timedOut || execution.spawnFailed || execution.outputLimitExceeded
				|| ownedSignal.aborted || key !== `${environmentKey()}:${selected.path}:${await identity(selected.path)}`) return unchecked();
			const raw = response.data as { problem?: string; version?: unknown; solverDirectory?: unknown; files?: unknown } | null;
			const base = { pythonPath: selected.path, pythonSource: selected.source };
			if (!execution.success) return { ...base, state: "broken", reason: "The selected Python process failed while importing OpenVSP; repair this environment" };
			if (raw?.problem === "setup-changed") return unchecked();
			if (raw?.problem === "missing-package") return { ...base, state: "missing", reason: "OpenVSP is absent from the bridge interpreter; install its Python API" };
			if (!raw || raw.problem || typeof raw.version !== "string" || !/^(?:OpenVSP\s+)?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9._-]+)?$/.test(raw.version) || !raw.files || typeof raw.files !== "object" || Array.isArray(raw.files)) return { ...base, state: "broken", reason: "The selected OpenVSP package failed its import/version check; repair this Python environment" };
			const entries = Object.entries(raw.files);
			if (!entries.length || entries.length > 128 || entries.some(([path, value]) => !isAbsolute(path) || typeof value !== "string")) return unchecked();
			const facts: OpenVspRuntime = { ...base, state: "detected", reason: "OpenVSP import and version responded; geometry and solver operation have not been verified",
				version: raw.version, key, files: Object.freeze(Object.fromEntries(entries) as Record<string, string>),
				...(typeof raw.solverDirectory === "string" && isAbsolute(raw.solverDirectory) ? { solverDirectory: raw.solverDirectory } : {}) };
			if (!await openVspRuntimeCurrent(facts, ownedSignal)) return unchecked();
			if (cache.size >= 8) cache.delete(cache.keys().next().value!);
			cache.set(key, { facts: Object.freeze(facts), until: Date.now() + 30_000 });
			return facts;
		}, () => { if (pending.get(key) === shared) pending.delete(key); });
		pending.set(key, shared);
	}
	return await shared.read(signal) ?? unchecked();
}
