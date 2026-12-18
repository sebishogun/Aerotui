/**
 * OpenVSP 3.46 discards the exit status of nested solver/postprocessor programs
 * (`vspaero`, `vsploads`, `vspviewer`). Private per-run supervisors retain that
 * evidence on both POSIX (executable Python shim) and Windows (packaged native
 * Win32 Job-Object PE supervisor `vspaero-supervisor.exe` embedded into the
 * compiled Windows binary). Complete output files alone are never sufficient.
 */
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { getDataDir } from "../../core/paths";

declare const __AEROTUI_WIN32_VSPAERO_SUPERVISOR_B64__: string | null | undefined;
declare const __AEROTUI_WIN32_VSPAERO_SUPERVISOR_SHA256__: string | null | undefined;

const MIN_SUPERVISOR_BYTES = 1024;
const MAX_SUPERVISOR_BYTES = 512 * 1024;

function sha256Hex(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

/** Validate standard Windows PE32+ x86-64 headers (`MZ` + `PE\0\0` + machine `0x8664`). */
export function isWindowsPeX64(bytes: Uint8Array): boolean {
	if (bytes.length < MIN_SUPERVISOR_BYTES || bytes.length > MAX_SUPERVISOR_BYTES) return false;
	if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const peOffset = view.getUint32(0x3c, true);
	if (peOffset + 6 > bytes.length) return false;
	if (
		bytes[peOffset] !== 0x50 ||
		bytes[peOffset + 1] !== 0x45 ||
		bytes[peOffset + 2] !== 0x00 ||
		bytes[peOffset + 3] !== 0x00
	) {
		return false;
	}
	return view.getUint16(peOffset + 4, true) === 0x8664;
}

export interface ResolveWindowsSupervisorOptions {
	env?: NodeJS.ProcessEnv;
	binDir?: string;
	embeddedB64?: string | null;
	embeddedSha256?: string | null;
}

/**
 * Resolve or materialize the packaged native Windows VSPAERO supervisor binary.
 *
 * Resolution order:
 * 1. Explicit `AEROTUI_VSPAERO_SUPERVISOR` path (validated as a regular non-symlink PE32+ x64 file).
 * 2. Embedded supervisor bytes compiled into `aerotui.exe` for `bun-windows-x64`,
 *    atomically materialized and SHA-256 verified under `<AEROTUI_HOME>/bin`.
 * 3. Returns `null` when unavailable (e.g. uncompiled source checkout on Windows)
 *    so callers fail closed instead of accepting unsupervised solver output.
 */
export async function ensureWindowsVspaeroSupervisor(
	options: ResolveWindowsSupervisorOptions = {},
): Promise<string | null> {
	const env = options.env ?? process.env;
	const override = env.AEROTUI_VSPAERO_SUPERVISOR?.trim();
	if (override) {
		const candidate = resolve(override);
		const stat = await lstat(candidate);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			throw new Error(`AEROTUI_VSPAERO_SUPERVISOR must point to a regular file: ${candidate}`);
		}
		const bytes = await readFile(candidate);
		if (!isWindowsPeX64(bytes)) {
			throw new Error(`AEROTUI_VSPAERO_SUPERVISOR is not a valid Windows x64 executable: ${candidate}`);
		}
		return candidate;
	}

	const embeddedB64 =
		options.embeddedB64 !== undefined
			? options.embeddedB64
			: typeof __AEROTUI_WIN32_VSPAERO_SUPERVISOR_B64__ === "string"
				? __AEROTUI_WIN32_VSPAERO_SUPERVISOR_B64__
				: null;
	const embeddedSha =
		options.embeddedSha256 !== undefined
			? options.embeddedSha256
			: typeof __AEROTUI_WIN32_VSPAERO_SUPERVISOR_SHA256__ === "string"
				? __AEROTUI_WIN32_VSPAERO_SUPERVISOR_SHA256__
				: null;

	if (!embeddedB64 || !embeddedSha || !/^[a-f0-9]{64}$/.test(embeddedSha)) {
		return null;
	}

	const bytes = Buffer.from(embeddedB64, "base64");
	if (sha256Hex(bytes) !== embeddedSha || !isWindowsPeX64(bytes)) {
		throw new Error("Embedded Windows VSPAERO supervisor failed integrity validation");
	}

	const binDir = options.binDir ?? join(getDataDir(), "bin");
	await mkdir(binDir, { recursive: true, mode: 0o700 });
	const dest = join(binDir, `vspaero-supervisor-${embeddedSha.slice(0, 16)}.exe`);

	try {
		const existing = await lstat(dest);
		if (!existing.isSymbolicLink() && existing.isFile()) {
			const onDisk = await readFile(dest);
			if (sha256Hex(onDisk) === embeddedSha) return dest;
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}

	const tmp = `${dest}.${process.pid}.${randomUUID()}.tmp`;
	try {
		await writeFile(tmp, bytes, { flag: "wx", mode: 0o700 });
		const written = await readFile(tmp);
		if (sha256Hex(written) !== embeddedSha) {
			throw new Error("Materialized Windows VSPAERO supervisor digest mismatch");
		}
		await rename(tmp, dest);
	} catch (error) {
		await rm(tmp, { force: true }).catch(() => {});
		// Another process may have materialized the identical content-addressed file concurrently.
		try {
			const existing = await lstat(dest);
			if (!existing.isSymbolicLink() && existing.isFile()) {
				const onDisk = await readFile(dest);
				if (sha256Hex(onDisk) === embeddedSha) return dest;
			}
		} catch {
			/* fall through to original error */
		}
		throw error;
	}
	return dest;
}

const supervisor = `import json, os, pathlib, subprocess, sys, uuid
executable, records = sys.argv[1:3]
token = uuid.uuid4().hex
record = pathlib.Path(records) / token
evidence = {"executable": pathlib.Path(executable).name, "args": sys.argv[3:]}
record.with_suffix('.started.json').write_text(json.dumps(evidence, ensure_ascii=False), encoding='utf-8')
try:
    code = subprocess.run([executable] + sys.argv[3:], stdin=subprocess.DEVNULL).returncode
    evidence['exitCode'] = code
except Exception as error:
    evidence['exitCode'] = None
    evidence['error'] = str(error)
    code = 1
temporary = record.with_suffix('.tmp')
temporary.write_text(json.dumps(evidence, ensure_ascii=False), encoding='utf-8')
os.replace(temporary, record.with_suffix('.finished.json'))
sys.exit(code if code >= 0 else 128 - code)
`;

export const VSPAERO_SUPERVISION_SETUP = `
import pathlib, shlex, shutil
original_solver_dir = pathlib.Path(vsp.GetVSPAEROPath()).resolve()
supervisor_dir = pathlib.Path(run_dir) / 'supervisors'
supervisor_dir.mkdir(mode=0o700)
exit_records = supervisor_dir / 'exits'
exit_records.mkdir(mode=0o700)
if os.name == 'posix':
    supervisor_script = supervisor_dir / 'supervise.py'
    supervisor_script.write_text(${JSON.stringify(supervisor)}, encoding='utf-8')
    for tool in ['vspaero', 'vsploads', 'vspviewer']:
        executable = original_solver_dir / tool
        if tool == 'vspviewer' and not executable.exists():
            continue
        if not executable.is_file() or not os.access(executable, os.X_OK):
            raise RuntimeError('VSPAERO executable is missing or not executable: ' + str(executable))
        launcher = supervisor_dir / tool
        launcher.write_text('#!/bin/sh\\nexec ' + ' '.join(shlex.quote(value) for value in
            [sys.executable, str(supervisor_script), str(executable), str(exit_records)]) + ' "$@"\\n', encoding='utf-8')
        launcher.chmod(0o700)
elif os.name == 'nt':
    win_supervisor_raw = (args.get('vspaero_supervisor') if isinstance(args, dict) else None) or os.environ.get('AEROTUI_VSPAERO_SUPERVISOR')
    if not win_supervisor_raw:
        raise RuntimeError("Windows VSPAERO native supervisor executable is not available; analysis cannot be accepted")
    win_supervisor = pathlib.Path(str(win_supervisor_raw)).resolve()
    if not win_supervisor.is_file():
        raise RuntimeError("Windows VSPAERO native supervisor executable is missing: " + str(win_supervisor))
    for tool in ['vspaero', 'vsploads', 'vspviewer']:
        executable = original_solver_dir / (tool + '.exe')
        if tool == 'vspviewer' and not executable.exists():
            continue
        if not executable.is_file():
            raise RuntimeError('VSPAERO executable is missing: ' + str(executable))
        launcher = supervisor_dir / (tool + '.exe')
        shutil.copyfile(str(win_supervisor), str(launcher))
        config_path = supervisor_dir / (tool + '.supervisor.json')
        config_path.write_text(json.dumps({
            'executable': str(executable),
            'recordsDir': str(exit_records),
        }, ensure_ascii=False), encoding='utf-8')
else:
    raise RuntimeError("VSPAERO exit verification is not implemented on this platform; analysis cannot be accepted")
if not vsp.SetVSPAEROPath(str(supervisor_dir)):
    raise RuntimeError('OpenVSP could not activate VSPAERO exit verification')
`;

export const VSPAERO_SUPERVISION_VERIFY = `
started = sorted(exit_records.glob('*.started.json'))
if not started:
    raise RuntimeError('VSPAERO did not provide solver exit evidence')
expected_model_stem = os.path.normcase(os.path.normpath(os.path.splitext(model_path)[0]))
solver_completed = False
for entry in started:
    completion = pathlib.Path(str(entry).replace('.started.json', '.finished.json'))
    if not completion.is_file():
        raise RuntimeError('VSPAERO subprocess did not finish: ' + entry.name)
    evidence = json.loads(completion.read_text(encoding='utf-8'))
    if evidence.get('exitCode') != 0:
        raise RuntimeError(str(evidence.get('executable')) + ' exited unsuccessfully: ' + str(evidence.get('exitCode')))
    exec_stem = os.path.splitext(str(evidence.get('executable', '')))[0].lower()
    ev_args = evidence.get('args', [])
    if exec_stem == 'vspaero' and ev_args:
        target_arg = os.path.normcase(os.path.normpath(str(ev_args[-1])))
        if target_arg == expected_model_stem:
            solver_completed = True
if not solver_completed:
    raise RuntimeError('VSPAERO did not provide a successful solver exit for this model')
`;
