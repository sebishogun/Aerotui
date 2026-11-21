/**
 * Finding 5: scripts/neuralfoil_server.py used a shared world-writable socket
 * path, unlinked another live instance's socket, grew an unbounded no-newline
 * buffer, and cleaned up paths it no longer owned.
 *
 * The ownership/protocol rules live in scripts/neuralfoil_socket_utils.py
 * (pure stdlib — no neuralfoil import), exercised by a python self-test that
 * this suite shells out to. Also syntax-compiles the real server so a broken
 * edit cannot hide behind its heavy import.
 */

import { afterAll, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { getDefaultSocketPath, NeuralFoilSocketClient } from "../../analysis/neuralfoil/python-bridge";

const SCRIPT = resolve(
	import.meta.dir,
	"../../../scripts/test_neuralfoil_socket_utils.py",
);
const SERVER = resolve(import.meta.dir, "../../../scripts/neuralfoil_server.py");
const HELPERS = resolve(import.meta.dir, "../../../scripts");
const root = fs.mkdtempSync(join(os.tmpdir(), "nf-path-"));
const longTemp = join(root, "long-µ-".repeat(18));
fs.mkdirSync(longTemp, { mode: 0o700 });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function withTemp<T>(directory: string, run: () => T): T {
	const temp = spyOn(os, "tmpdir").mockReturnValue(directory);
	try { return run(); } finally { temp.mockRestore(); }
}

function pythonPath(directory: string): string {
	const child = Bun.spawnSync(["python3", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(HELPERS)}); from neuralfoil_socket_utils import default_socket_path; print(default_socket_path())`], {
		env: { ...process.env, TMPDIR: directory }, timeout: 5000,
	});
	expect(child.exitCode, new TextDecoder().decode(child.stderr)).toBe(0);
	return new TextDecoder().decode(child.stdout).trim();
}

describe.skipIf(process.platform === "win32")("optional socket pathname policy", () => {
	test("a fitting default pathname remains unchanged", () => {
		const expected = `/tmp/aerotui-neuralfoil-${process.getuid!()}.sock`;
		expect(withTemp("/tmp", getDefaultSocketPath)).toBe(expected);
	});

	for (const suffix of ["", "/", "/../" + longTemp.split("/").at(-1)]) test(`long Unicode defaults have TS/Python parity (${suffix ? "alias" : "plain"})`, () => {
		const directory = longTemp + suffix;
		const expected = join(`/tmp/aerotui-sockets-${process.getuid!()}`,
			`${createHash("sha256").update(fs.realpathSync(directory)).digest("hex").slice(0, 32)}.sock`);
		const actual = withTemp(directory, getDefaultSocketPath);
		expect(actual).toBe(expected);
		expect(actual).toBe(pythonPath(directory));
		expect(Buffer.byteLength(actual)).toBeLessThanOrEqual(103);
		const info = fs.lstatSync(join(actual, ".."));
		expect(info.isSymbolicLink()).toBe(false);
		expect(info.isDirectory()).toBe(true);
		expect(info.uid).toBe(process.getuid!());
		expect(info.mode & 0o777).toBe(0o700);
	});

	test("different temporary namespaces have different fallback paths", () => {
		const second = join(root, "second-λ-".repeat(18));
		fs.mkdirSync(second);
		expect(withTemp(second, getDefaultSocketPath)).not.toBe(withTemp(longTemp, getDefaultSocketPath));
	});

	test("a filesystem alias shares the canonical namespace", () => {
		const alias = join(root, "alias-".repeat(30));
		fs.symlinkSync(longTemp, alias);
		expect(withTemp(alias, getDefaultSocketPath)).toBe(withTemp(longTemp, getDefaultSocketPath));
		expect(withTemp(alias, getDefaultSocketPath)).toBe(pythonPath(alias));
	});

	for (const unsafe of ["symlink", "file", "permissions", "owner", "sticky", "setgid", "setuid"] as const) test(`rejects an existing unsafe ${unsafe} without modifying it`, () => {
		const directory = `/tmp/aerotui-sockets-${process.getuid!()}`;
		const safe = fs.lstatSync(root);
		const target = join(root, `unsafe-${unsafe}`);
		if (unsafe === "symlink") fs.symlinkSync(root, target);
		if (unsafe === "file") fs.writeFileSync(target, "preserve");
		const actual = unsafe === "symlink" || unsafe === "file" ? fs.lstatSync(target) : safe;
		const metadata = new Proxy(actual, {
			get(info, key, receiver) {
				if (unsafe === "owner" && key === "uid") return info.uid + 1;
				if (unsafe === "permissions" && key === "mode") return (info.mode & ~0o777) | 0o755;
				if (key === "mode" && ["sticky", "setgid", "setuid"].includes(unsafe)) {
					return info.mode | (unsafe === "sticky" ? 0o1000 : unsafe === "setgid" ? 0o2000 : 0o4000);
				}
				return Reflect.get(info, key, receiver);
			},
		});
		const realStat = fs.lstatSync;
		const inspect = spyOn(fs, "lstatSync").mockImplementation(new Proxy(realStat, {
			apply(fn, receiver, args) { return args[0] === directory ? metadata : Reflect.apply(fn, receiver, args); },
		}));
		const realMkdir = fs.mkdirSync;
		const mkdir = spyOn(fs, "mkdirSync").mockImplementation(new Proxy(realMkdir, {
			apply(fn, receiver, args) {
				if (args[0] === directory) throw Object.assign(new Error("fixture exists"), { code: "EEXIST" });
				return Reflect.apply(fn, receiver, args);
			},
		}));
		const chmod = spyOn(fs, "chmodSync");
		const unlink = spyOn(fs, "unlinkSync");
		try {
			expect(() => withTemp(longTemp, getDefaultSocketPath)).toThrow(/private.*socket.*directory/i);
			expect(chmod).toHaveBeenCalledTimes(0);
			expect(unlink).toHaveBeenCalledTimes(0);
		} finally { inspect.mockRestore(); mkdir.mockRestore(); chmod.mockRestore(); unlink.mockRestore(); }
	});

	test("explicit paths use byte limits, never character counts or silent relocation", () => {
		const accepted = `/tmp/${"µ".repeat(49)}`; // 103 UTF-8 bytes
		expect(Buffer.byteLength(accepted)).toBe(103);
		expect(() => new NeuralFoilSocketClient({ socketPath: accepted, manageProcess: false })).not.toThrow();
		expect(() => new NeuralFoilSocketClient({ socketPath: accepted + "a", manageProcess: false })).toThrow(/103.*bytes/);
		expect(() => new NeuralFoilSocketClient({ socketPath: "/tmp/with\0nul", manageProcess: false })).toThrow(/NUL/);
	});

	test("an unsafe unused fallback cannot break default subprocess startup or explicit clients", () => {
		const module = resolve(import.meta.dir, "../../analysis/neuralfoil/python-bridge.ts");
		const code = `
import { spyOn } from "bun:test";
import * as fs from "node:fs";
const create = spyOn(fs, "mkdirSync").mockImplementation(() => { throw new Error("blocked fallback"); });
const bridge = await import(${JSON.stringify(module)});
const start = spyOn(bridge.NeuralFoilSubprocess.prototype, "start").mockResolvedValue(undefined);
try {
	const instance = await bridge.getNeuralFoil();
	if (!(instance instanceof bridge.NeuralFoilSubprocess)) throw new Error("default bridge changed");
	new bridge.NeuralFoilSocketClient({ socketPath: "/tmp/explicit.sock", manageProcess: false });
	if (create.mock.calls.length !== 0) throw new Error("unused socket fallback accessed");
	console.log("subprocess and explicit path isolated");
} finally { bridge.shutdownNeuralFoil(); start.mockRestore(); create.mockRestore(); }
`;
		const child = Bun.spawnSync([process.execPath, "-e", code], {
			env: { ...process.env, TMPDIR: longTemp }, timeout: 5000,
		});
		expect(child.exitCode, new TextDecoder().decode(child.stderr)).toBe(0);
		expect(new TextDecoder().decode(child.stdout)).toContain("subprocess and explicit path isolated");
	});

	test("the server reports an oversized explicit path without a traceback", () => {
		const script = `
import runpy, sys, types
sys.path.insert(0, ${JSON.stringify(HELPERS)})
sys.modules["numpy"] = types.ModuleType("numpy")
sys.modules["neuralfoil"] = types.ModuleType("neuralfoil")
sys.argv = [${JSON.stringify(SERVER)}, "--socket", ${JSON.stringify(join(longTemp, "explicit.sock"))}]
runpy.run_path(${JSON.stringify(SERVER)}, run_name="__main__")
`;
		const child = Bun.spawnSync(["python3", "-c", script], { timeout: 5000 });
		const stderr = new TextDecoder().decode(child.stderr);
		expect(child.exitCode).toBe(1);
		expect(stderr).toContain("103 UTF-8 bytes");
		expect(stderr).not.toContain("Traceback");
	});

	test("the server reports default-path failures without a traceback", () => {
		const script = `
import runpy, sys, types
sys.path.insert(0, ${JSON.stringify(HELPERS)})
import neuralfoil_socket_utils as helpers
def blocked(): raise OSError("Unsafe private NeuralFoil socket directory")
helpers.default_socket_path = blocked
sys.modules["numpy"] = types.ModuleType("numpy")
sys.modules["neuralfoil"] = types.ModuleType("neuralfoil")
sys.argv = [${JSON.stringify(SERVER)}]
runpy.run_path(${JSON.stringify(SERVER)}, run_name="__main__")
`;
		const child = Bun.spawnSync(["python3", "-c", script], { timeout: 5000 });
		const stderr = new TextDecoder().decode(child.stderr);
		expect(child.exitCode).toBe(1);
		expect(stderr).toContain("Unsafe private NeuralFoil socket directory");
		expect(stderr).not.toContain("Traceback");
	});

	for (const explicit of [false, true]) test(`real optional socket request/reply (${explicit ? "explicit path ignores blocked default" : "long default"})`, async () => {
		const temporary = fs.mkdtempSync("/tmp/nfe-");
		const path = explicit ? join(temporary, "explicit.sock") : withTemp(longTemp, getDefaultSocketPath);
		const bootstrap = `
import runpy, signal, sys, types
signal.alarm(6)
sys.path.insert(0, ${JSON.stringify(HELPERS)})
import neuralfoil_socket_utils as helpers
if ${explicit ? "True" : "False"}:
    def blocked_default(): raise OSError("unused default blocked")
    helpers.default_socket_path = blocked_default
numpy = types.ModuleType("numpy")
numpy.ndarray = type("FakeArray", (list,), {})
numpy.floating, numpy.integer = float, int
numpy.array = lambda value, dtype=None: value
model = types.ModuleType("neuralfoil")
model.get_aero_from_kulfan_parameters = lambda **kwargs: {
    "CL": .5, "CD": .01, "CM": -.02, "Top_Xtr": 1., "Bot_Xtr": 1., "analysis_confidence": .9
}
sys.modules["numpy"], sys.modules["neuralfoil"] = numpy, model
sys.argv = [${JSON.stringify(SERVER)}, *${JSON.stringify(explicit ? ["--socket", path] : [])}]
runpy.run_path(${JSON.stringify(SERVER)}, run_name="__main__")
`;
		const child = Bun.spawn(["python3", "-u", "-c", bootstrap], {
			env: { ...process.env, TMPDIR: longTemp }, stdin: "ignore",
			stdout: "pipe", stderr: "pipe", timeout: 10000,
		});
		const stderr = new Response(child.stderr).text();
		const client = explicit
			? new NeuralFoilSocketClient({ socketPath: path, manageProcess: false, requestTimeoutMs: 1500 })
			: withTemp(longTemp, () => new NeuralFoilSocketClient({ manageProcess: false, requestTimeoutMs: 1500 }));
		const reader = child.stdout.getReader();
		try {
			let ready = "";
			while (!ready.includes("READY")) {
				const frame = await reader.read();
				if (frame.done) throw new Error(`fixture exited before ready: ${await stderr}`);
				ready += new TextDecoder().decode(frame.value);
				if (ready.length > 8192) throw new Error("fixture readiness output exceeded bound");
			}
			const info = fs.lstatSync(path);
			expect(info.mode & 0o777).toBe(0o700);
			const result = await client.analyze({
				kulfan_parameters: { upper_weights: Array(8).fill(0), lower_weights: Array(8).fill(0),
					leading_edge_weight: 0, TE_thickness: 0 }, alpha: 0, Re: 1e6,
			});
			expect(result.CL).toBe(0.5);
			expect(result.analysis_confidence).toBe(0.9);
		} finally {
			client.stop();
			child.kill();
			await child.exited;
			while (!(await reader.read()).done) { /* drain the original reader */ }
			reader.releaseLock();
			try {
				expect(await stderr).toContain(`listening on ${path}`);
				expect(fs.existsSync(path)).toBe(false);
			} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
		}
	}, 12000);
});

describe("neuralfoil socket server ownership/protocol", () => {
	test("all python self-test checks pass (refuse steal, owned cleanup, frame cap, strict JSON)", () => {
		let result: { exitCode: number | null; stdout: Uint8Array; stderr: Uint8Array };
		try {
			result = Bun.spawnSync(["python3", SCRIPT], { timeout: 5000 });
		} catch (e) {
			throw new Error(`python3 not available: ${e}`);
		}
		const out = new TextDecoder().decode(result.stdout);
		const err = new TextDecoder().decode(result.stderr);
		expect(
			result.exitCode,
			`python self-test failed\nSTDOUT:\n${out}\nSTDERR:\n${err}`,
		).toBe(0);
		expect(out).toContain("ALL PASS");
	});

	test("neuralfoil_server.py still syntax-compiles (imports happen at runtime)", () => {
		const result = Bun.spawnSync(["python3", "-m", "py_compile", SERVER], { timeout: 5000 });
		expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
	});

	test("all self-tests also pass with a long Unicode TMPDIR", () => {
		const result = Bun.spawnSync(["python3", SCRIPT], {
			env: { ...process.env, TMPDIR: longTemp }, timeout: 5000,
		});
		expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
		expect(new TextDecoder().decode(result.stdout)).toContain("ALL PASS");
	});
});
