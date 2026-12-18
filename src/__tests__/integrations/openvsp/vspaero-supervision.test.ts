import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ensureWindowsVspaeroSupervisor,
	isWindowsPeX64,
	VSPAERO_SUPERVISION_SETUP,
	VSPAERO_SUPERVISION_VERIFY,
} from "../../../integrations/openvsp/vspaero-supervision";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Minimal syntactically valid PE32+ x86-64 buffer for header & materialization unit tests. */
function makeFakePeX64(size = 2048): Buffer {
	const buf = Buffer.alloc(size, 0);
	buf[0] = 0x4d; // 'M'
	buf[1] = 0x5a; // 'Z'
	const peOffset = 0x80;
	buf.writeUInt32LE(peOffset, 0x3c);
	buf.write("PE\0\0", peOffset, "ascii");
	buf.writeUInt16LE(0x8664, peOffset + 4); // IMAGE_FILE_MACHINE_AMD64
	return buf;
}

function sha256(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("isWindowsPeX64", () => {
	test("accepts valid PE32+ x86-64 headers and rejects invalid/non-x64 binaries", () => {
		expect(isWindowsPeX64(makeFakePeX64())).toBe(true);
		expect(isWindowsPeX64(Buffer.from("not a pe"))).toBe(false);

		const elf = Buffer.alloc(2048, 0);
		elf.write("\x7fELF", 0, "binary");
		expect(isWindowsPeX64(elf)).toBe(false);

		const x86 = makeFakePeX64();
		x86.writeUInt16LE(0x014c, 0x80 + 4); // i386 instead of amd64
		expect(isWindowsPeX64(x86)).toBe(false);
	});
});

describe("ensureWindowsVspaeroSupervisor", () => {
	test("materializes embedded PE bytes atomically, reuses valid cache, and heals corrupted files", async () => {
		const binDir = makeTempDir("aerotui-win-sup-bin-");
		const pe = makeFakePeX64(4096);
		const digest = sha256(pe);
		const b64 = pe.toString("base64");

		const firstPath = await ensureWindowsVspaeroSupervisor({
			env: {},
			binDir,
			embeddedB64: b64,
			embeddedSha256: digest,
		});
		expect(firstPath).not.toBeNull();
		expect(firstPath!.endsWith(`vspaero-supervisor-${digest.slice(0, 16)}.exe`)).toBe(true);
		expect(readFileSync(firstPath!).equals(pe)).toBe(true);

		// Second call reuses the verified file
		const secondPath = await ensureWindowsVspaeroSupervisor({
			env: {},
			binDir,
			embeddedB64: b64,
			embeddedSha256: digest,
		});
		expect(secondPath).toBe(firstPath);

		// Corrupting the cached file on disk triggers atomic re-materialization
		writeFileSync(firstPath!, Buffer.from("corrupted"));
		const healedPath = await ensureWindowsVspaeroSupervisor({
			env: {},
			binDir,
			embeddedB64: b64,
			embeddedSha256: digest,
		});
		expect(healedPath).toBe(firstPath);
		expect(readFileSync(healedPath!).equals(pe)).toBe(true);
	});

	test("returns null when neither env override nor embedded bytes are present", async () => {
		const resolved = await ensureWindowsVspaeroSupervisor({
			env: {},
			embeddedB64: null,
			embeddedSha256: null,
		});
		expect(resolved).toBeNull();
	});

	test("rejects tampered embedded digest and invalid/symlink AEROTUI_VSPAERO_SUPERVISOR overrides", async () => {
		const dir = makeTempDir("aerotui-win-sup-override-");
		const pe = makeFakePeX64();
		const validPath = join(dir, "custom-supervisor.exe");
		writeFileSync(validPath, pe);

		expect(
			await ensureWindowsVspaeroSupervisor({
				env: { AEROTUI_VSPAERO_SUPERVISOR: validPath },
			}),
		).toBe(validPath);

		const symlinkPath = join(dir, "link-supervisor.exe");
		symlinkSync(validPath, symlinkPath);
		await expect(
			ensureWindowsVspaeroSupervisor({
				env: { AEROTUI_VSPAERO_SUPERVISOR: symlinkPath },
			}),
		).rejects.toThrow(/regular file/i);

		const badFile = join(dir, "not-a-pe.exe");
		writeFileSync(badFile, "hello world");
		await expect(
			ensureWindowsVspaeroSupervisor({
				env: { AEROTUI_VSPAERO_SUPERVISOR: badFile },
			}),
		).rejects.toThrow(/valid Windows x64 executable/i);

		await expect(
			ensureWindowsVspaeroSupervisor({
				env: {},
				binDir: dir,
				embeddedB64: pe.toString("base64"),
				embeddedSha256: "0".repeat(64),
			}),
		).rejects.toThrow(/integrity validation/i);
	});
});

describe("VSPAERO Python supervision setup & verification", () => {
	function runPythonHarness(script: string): { exitCode: number; stdout: string; stderr: string } {
		const proc = Bun.spawnSync(["python3", "-c", script], {
			stdout: "pipe",
			stderr: "pipe",
		});
		return {
			exitCode: proc.exitCode,
			stdout: proc.stdout.toString(),
			stderr: proc.stderr.toString(),
		};
	}

	test("POSIX supervision accepts exit 0 and rejects exit 7 with fresh output, incomplete runs, and vsploads failure", () => {
		if (process.platform === "win32") return;
		const root = makeTempDir("aerotui-posix-sup-");
		const solverDir = join(root, "solvers αβγ");
		const runDir = join(root, "run dir αβγ");
		const { mkdirSync } = require("node:fs") as typeof import("node:fs");
		mkdirSync(solverDir, { recursive: true });
		mkdirSync(runDir, { recursive: true });

		const vspaeroPath = join(solverDir, "vspaero");
		const vsploadsPath = join(solverDir, "vsploads");
		writeFileSync(
			vspaeroPath,
			`#!/bin/sh
if [ -n "$FAKE_OUT" ]; then printf 'fresh polar\\n' > "$FAKE_OUT"; fi
exit "\${FAKE_VSPAERO_CODE:-0}"
`,
		);
		writeFileSync(vsploadsPath, `#!/bin/sh\nexit "\${FAKE_VSPLOADS_CODE:-0}"\n`);
		chmodSync(vspaeroPath, 0o700);
		chmodSync(vsploadsPath, 0o700);

		const harness = `
import json, os, pathlib, subprocess, sys

setup_code = ${JSON.stringify(VSPAERO_SUPERVISION_SETUP)}
verify_code = ${JSON.stringify(VSPAERO_SUPERVISION_VERIFY)}

class FakeVsp:
    def __init__(self, p): self.p = p
    def GetVSPAEROPath(self): return self.p
    def SetVSPAEROPath(self, p): self.p = p; return True

def run_case(name, vspaero_code, vsploads_code=None, write_out=False, drop_finished=False):
    rdir = os.path.join(${JSON.stringify(runDir)}, name)
    os.makedirs(rdir, exist_ok=True)
    model_path = os.path.join(rdir, 'wing αβγ.vsp3')
    stem = os.path.splitext(model_path)[0]
    vsp = FakeVsp(${JSON.stringify(solverDir)})
    ns = {'os': os, 'sys': sys, 'json': json, 'vsp': vsp, 'run_dir': rdir, 'model_path': model_path, 'args': {}}
    exec(setup_code, ns)
    env = dict(os.environ, FAKE_VSPAERO_CODE=str(vspaero_code))
    if write_out:
        env['FAKE_OUT'] = stem + '.polar'
    proc = subprocess.run([os.path.join(vsp.p, 'vspaero'), '-omp', '1', stem], env=env)
    assert proc.returncode == vspaero_code, f'{name}: expected {vspaero_code}, got {proc.returncode}'
    if vsploads_code is not None:
        env2 = dict(os.environ, FAKE_VSPLOADS_CODE=str(vsploads_code))
        assert subprocess.run([os.path.join(vsp.p, 'vsploads'), stem], env=env2).returncode == vsploads_code
    if drop_finished:
        for f in ns['exit_records'].glob('*.finished.json'):
            f.unlink()
    try:
        exec(verify_code, ns)
        return ('ok', '')
    except RuntimeError as e:
        return ('err', str(e))

assert run_case('happy', 0) == ('ok', '')
st, msg = run_case('exit7', 7, write_out=True)
assert st == 'err' and 'exited unsuccessfully: 7' in msg, (st, msg)
assert os.path.isfile(os.path.join(${JSON.stringify(runDir)}, 'exit7', 'wing αβγ.polar'))
st, msg = run_case('incomplete', 0, drop_finished=True)
assert st == 'err' and 'did not finish' in msg, (st, msg)
st, msg = run_case('vsploads_fail', 0, vsploads_code=3)
assert st == 'err' and 'vsploads exited unsuccessfully: 3' in msg, (st, msg)
print('ALL_POSIX_OK')
`;
		const res = runPythonHarness(harness);
		expect(res.exitCode, res.stderr).toBe(0);
		expect(res.stdout).toContain("ALL_POSIX_OK");
	});

	test("VSPAERO_SUPERVISION_VERIFY validates Windows .exe evidence with spaces & Unicode and rejects failures", () => {
		const root = makeTempDir("aerotui-win-verify-");
		const harness = `
import json, os, pathlib, sys
verify_code = ${JSON.stringify(VSPAERO_SUPERVISION_VERIFY)}

def check(records, model_path):
    exits = pathlib.Path(${JSON.stringify(root)}) / ('case_' + str(check.idx))
    check.idx += 1
    exits.mkdir(parents=True, exist_ok=True)
    for token, started, finished in records:
        (exits / f'{token}.started.json').write_text(json.dumps(started, ensure_ascii=False), encoding='utf-8')
        if finished is not None:
            (exits / f'{token}.finished.json').write_text(json.dumps(finished, ensure_ascii=False), encoding='utf-8')
    ns = {'os': os, 'json': json, 'pathlib': pathlib, 'exit_records': exits, 'model_path': model_path}
    try:
        exec(verify_code, ns)
        return ('ok', '')
    except RuntimeError as e:
        return ('err', str(e))
check.idx = 0

model = '/tmp/AeroTUI Test αβγ 翼/wing model.vsp3'
stem = '/tmp/AeroTUI Test αβγ 翼/wing model'

# Windows executable name vspaero.exe + exit 0 accepted
assert check([
    ('aaa', {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem]},
            {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem], 'exitCode': 0}),
    ('bbb', {'executable': 'vsploads.exe', 'args': [stem]},
            {'executable': 'vsploads.exe', 'args': [stem], 'exitCode': 0}),
], model) == ('ok', '')

# vspaero.exe exit 7 rejected
st, msg = check([
    ('aaa', {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem]},
            {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem], 'exitCode': 7}),
], model)
assert st == 'err' and 'vspaero.exe exited unsuccessfully: 7' in msg, (st, msg)

# Missing .finished.json rejected
st, msg = check([
    ('aaa', {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem]}, None),
], model)
assert st == 'err' and 'did not finish' in msg, (st, msg)

# vsploads.exe non-zero exit rejected
st, msg = check([
    ('aaa', {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem]},
            {'executable': 'vspaero.exe', 'args': ['-omp', '2', stem], 'exitCode': 0}),
    ('bbb', {'executable': 'vsploads.exe', 'args': [stem]},
            {'executable': 'vsploads.exe', 'args': [stem], 'exitCode': 3}),
], model)
assert st == 'err' and 'vsploads.exe exited unsuccessfully: 3' in msg, (st, msg)

print('ALL_WIN_VERIFY_OK')
`;
		const res = runPythonHarness(harness);
		expect(res.exitCode, res.stderr).toBe(0);
		expect(res.stdout).toContain("ALL_WIN_VERIFY_OK");
	});
});
