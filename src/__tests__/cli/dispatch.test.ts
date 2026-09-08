/**
 * CLI dispatch tests — spawn the real entry point (src/cli/index.ts) and pin
 * argv → behavior: exit codes, help completeness, JSON output shape, and the
 * default-engine chain (NODE_ENV=test forces the deterministic analytical
 * path, so no Python bridge or XFOIL binary is needed — CI-safe).
 *
 * standalone.test.ts covers the core functions the commands call; this file
 * covers the wiring users actually type.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { VaultManager } from "../../core/vault";

interface CliRunOptions {
	cwd?: string;
	env?: Record<string, string>;
}

describe("CFD coefficient diagnostic CLI", () => {
	const preset = "naca0012-a10-re6e6";

	test("passing ranges do not claim scientific qualification", async () => {
		const run = await cli(["cfd", "verify", preset, "1.05", "0.015"]);
		expect(run.code).toBe(0);
		expect(run.stdout).toContain("Broad coefficient-range diagnostic");
		expect(run.stdout).toContain("PASS — within the broad coefficient ranges");
		expect(run.stdout).toContain("Scientific qualification: not assessed");
		expect(run.stdout).not.toContain("matches reference");
	});

	test("JSON preserves range checks and identifies their limited scope", async () => {
		const run = await cli(["cfd", "verify", preset, "1.05", "0.015", "-0.02", "--json"]);
		expect(run.code).toBe(0);
		const result = JSON.parse(run.stdout);
		expect(result).toMatchObject({
			preset, assessment: "coefficient-range", qualification: "not-assessed", pass: true,
			inputs: { cl: 1.05, cd: 0.015, cm: -0.02 },
			cl: { value: 1.05, ok: true, range: [0.9, 1.2] },
			cd: { value: 0.015, ok: true, range: [0.01, 0.022] },
		});
		expect(result.unchecked).toEqual([{ coefficient: "cm", reason: "No CM reference range for this preset." }]);
		expect(result.cm).toBeUndefined();
	});

	test("a supplied moment without a reference is explicitly unassessed", async () => {
		const run = await cli(["cfd", "verify", preset, "1.05", "0.015", "-0.02"]);
		expect(run.code).toBe(0);
		expect(run.stdout).toContain("CM -0.02  not assessed");
		expect(run.stdout).toContain("No CM reference range");
	});

	test("failing ranges return complete JSON and a nonzero exit", async () => {
		const run = await cli(["cfd", "verify", preset, "0.4", "0.015", "--json"]);
		expect(run.code).toBe(1);
		expect(JSON.parse(run.stdout)).toMatchObject({
			pass: false, qualification: "not-assessed", cl: { ok: false }, inputs: { cm: null },
		});
	});

	for (const coefficients of [
		["1.05"], ["", "0.015"], [" ", "0.015"], ["NaN", "0.015"],
		["1.05", "Infinity"], ["1.05", "0.015junk"], ["1.05", "0.015", "NaN"],
		["1.05", "0.015", "Infinity"], ["1.05", "0.015", ""],
	]) {
		test(`rejects invalid supplied coefficients ${JSON.stringify(coefficients)}`, async () => {
			const run = await cli(["cfd", "verify", preset, ...coefficients, "--json"]);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("finite numbers");
			expect(run.stdout).toBe("");
		});
	}

	test("file output alone writes the diagnostic JSON, including a failed check", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-cfd-verify-"));
		const output = join(root, "result.json");
		try {
			const run = await cli(["cfd", "verify", preset, "0.4", "0.015", "-o", output], {
				env: { AEROTUI_HOME: join(root, "home") },
			});
			expect(run.code).toBe(1);
			expect(await Bun.file(output).json()).toMatchObject({
				preset, pass: false, assessment: "coefficient-range", qualification: "not-assessed",
			});
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("preset listing describes the broad diagnostic scope", async () => {
		const run = await cli(["cfd", "presets"]);
		expect(run.code).toBe(0);
		expect(run.stdout).toContain("CFD coefficient diagnostic presets");
		expect(run.stdout).toContain("Scientific qualification: not assessed");
	}, 30000); // Routine cold detection has the shared 20-second report deadline.

	test("explicit CFD backend and preset options reach the shared validation boundary", async () => {
		for (const sub of ["run", "compare"]) {
			const args = ["cfd", sub, "NACA 0012", "--preset", "unknown", "--mesh", "fine", "--iterations", "4500"];
			if (sub === "run") args.push("--backend", "su2");
			const run = await cli(args);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain('Unknown --preset "unknown"');
			expect(run.stderr).not.toContain("Unknown option");
			expect(run.stdout).toBe("");
		}
	});

	test("owned CFD numeric validation rejects malformed values before detection", async () => {
		const run = await cli(["cfd", "run", "NACA 0012", "--backend", "su2", "--re", "6e6junk"]);
		expect(run.code).toBe(1);
		expect(run.stderr).toContain("--re must be a finite number");
		expect(run.stdout).toBe("");
	});
});

const CLI_ENTRY = resolve(import.meta.dir, "../../cli/index.ts");

async function cli(
	args: string[],
	options: CliRunOptions = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
	const proc = Bun.spawn([process.execPath, "run", CLI_ENTRY, ...args], {
		cwd: options.cwd,
		env: { ...process.env, NODE_ENV: "test", ...options.env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	const code = await proc.exited;
	return { code, stdout, stderr };
}

describe("cli dispatch", () => {
	test("--help exits 0 and names every documented command", async () => {
		const { code, stdout } = await cli(["--help"]);
		expect(code).toBe(0);
		for (const cmd of [
			"analyze",
			"polar",
			"clpolar",
			"resweep",
			"machsweep",
			"cp",
			"bl",
			"design",
			"inviscid",
			"compare",
			"stall",
			"render",
			"completion",
			"vault",
			"doctor",
			"learn notes",
		])
			expect(stdout).toContain(cmd);
		// the default-engine chain is documented right in the help
		expect(stdout).toContain("Default: auto = NeuralFoil");
	}, 20000);

	test("unknown command exits non-zero with a usage hint", async () => {
		const { code, stderr, stdout } = await cli(["frobnicate"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain('Unknown command "frobnicate"');
		expect(stdout).toContain("--help");
	}, 20000);

	test("analyze --json emits the documented shape with an honest source tag", async () => {
		const { code, stdout } = await cli(["analyze", "NACA 2412", "-a", "5", "-r", "1e6", "--json"]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		expect(out.airfoil).toBe("NACA 2412");
		expect(out.conditions).toMatchObject({ alpha: 5, Re: 1e6 });
		expect(out.result.source).toBe("analytical"); // test env: bridge disabled
		expect(out.result.CL).toBeGreaterThan(0);
		expect(out.result.converged).toBe(true);
	}, 20000);

	test("polar --json sweeps the requested alpha range", async () => {
		const { code, stdout } = await cli([
			"polar",
			"NACA 0012",
			"-r",
			"1e6",
			"--alpha-start",
			"0",
			"--alpha-end",
			"2",
			"--alpha-step",
			"1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		const points = out.points ?? out.polar?.points;
		expect(points).toHaveLength(3);
		expect(points.map((p: { alpha: number }) => p.alpha)).toEqual([0, 1, 2]);
	}, 20000);

	test("boolean flags do not consume a following negative positional", async () => {
		const { code, stdout, stderr } = await cli([
			"flap",
			"NACA 2412",
			"--json",
			"-2",
		]);
		expect(code).toBe(0);
		expect(stderr).not.toContain("does not take an argument");
		expect(() => JSON.parse(stdout)).not.toThrow();
	}, 20000);

	test("negative values for string options still parse", async () => {
		const { code, stdout } = await cli([
			"polar",
			"NACA 0012",
			"-r",
			"1e6",
			"--alpha-start",
			"-2",
			"--alpha-end",
			"0",
			"--alpha-step",
			"1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		const points = out.points ?? out.polar?.points;
		expect(points.map((point: { alpha: number }) => point.alpha)).toEqual([-2, -1, 0]);
	}, 20000);

	test("tokens after the option terminator remain separate positionals", async () => {
		// The first `--` terminates `bun run`; the second reaches AeroTUI's argv.
		const { code, stdout, stderr } = await cli(["--", "--", "-r", "-2"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain('Unknown command "-r"');
		expect(stderr + stdout).not.toContain('Unknown command "-r-2"');
	}, 20000);

	test("vault commands use AEROTUI_HOME/workspace outside the current directory", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-cli-vault-"));
		const dataDir = join(root, "data");
		const unrelatedCwd = join(root, "elsewhere");
		mkdirSync(unrelatedCwd, { recursive: true });
		try {
			await new VaultManager(join(dataDir, "workspace")).initializeWorkspace("audit-vault");
			const { code, stdout, stderr } = await cli(["vault", "list"], {
				cwd: unrelatedCwd,
				env: { AEROTUI_HOME: dataDir, AEROTUI_VAULT: "" },
			});
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("No polars stored in vault.");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 20000);

	test("vault commands migrate a legacy current-directory vault", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-cli-vault-migrate-"));
		const dataDir = join(root, "data");
		const legacyCwd = join(root, "legacy");
		mkdirSync(legacyCwd, { recursive: true });
		try {
			await new VaultManager(legacyCwd).initializeWorkspace("legacy-vault");
			const { code, stdout, stderr } = await cli(["vault", "list"], {
				cwd: legacyCwd,
				env: { AEROTUI_HOME: dataDir, AEROTUI_VAULT: "" },
			});
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("No polars stored in vault.");
			expect(await Bun.file(join(dataDir, "workspace", "aerotui.json")).exists()).toBe(true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 20000);

	test("vault help describes the centralized default path", async () => {
		const { code, stdout } = await cli(["vault"]);
		expect(code).toBe(0);
		expect(stdout).toContain("Initialize the configured default vault");
		expect(stdout).toContain("default: AEROTUI_HOME/workspace");
		expect(stdout).not.toContain("default: current dir");
	}, 20000);

	test("completion --shell bash emits a bash completion script", async () => {
		const { code, stdout } = await cli(["completion", "--shell", "bash"]);
		expect(code).toBe(0);
		expect(stdout).toContain("complete");
		expect(stdout).toContain("aerotui");
	}, 20000);

	test("learn notes exports the study sheet", async () => {
		const { code, stdout } = await cli(["learn", "notes"]);
		expect(code).toBe(0);
		expect(stdout).toContain("# My Learn notes");
	}, 20000);

	// -- OpenVSP session-model guard (round-1 finding) --------------------------
	// `vsp analyze`/`vsp export`/`vsp mass` operate on the SHARED session model
	// (what `vsp load` persists). With no session model they must fail fast,
	// before OpenVSP is even called — not silently analyze/export an empty model.
	// An isolated AEROTUI_HOME guarantees no real model can be picked up.

	const NO_SESSION_HINT = "No model loaded. Use 'aerotui vsp load <file.vsp3>' or build one first.";

	async function noSessionRun(args: string[]) {
		const root = mkdtempSync(join(tmpdir(), "aerotui-cli-vsp-nosession-"));
		try {
			return await cli(args, { env: { AEROTUI_HOME: root } });
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}

	test("vsp analyze fails before OpenVSP when no session model exists", async () => {
		const { code, stdout, stderr } = await noSessionRun(["vsp", "analyze"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain(NO_SESSION_HINT);
		// Must NOT reach the availability check or VSPAERO itself.
		expect(stderr + stdout).not.toContain("OpenVSP is not installed");
		expect(stdout).not.toContain("VSPAERO");
	}, 60000);

	test("vsp export fails before OpenVSP when no session model exists", async () => {
		const { code, stdout, stderr } = await noSessionRun([
			"vsp",
			"export",
			"stl",
			"out.stl",
		]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain(NO_SESSION_HINT);
		expect(stdout).not.toContain("Exported to");
		expect(stderr + stdout).not.toContain("OpenVSP is not installed");
	}, 60000);

	test("vsp mass fails before OpenVSP when no session model exists (consistency)", async () => {
		const { code, stdout, stderr } = await noSessionRun(["vsp", "mass"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain(NO_SESSION_HINT);
		expect(stdout).not.toContain("Mass Properties");
	}, 60000);

	// -----------------------------------------------------------------------
	// Round-1 OpenFOAM findings: Mach semantics on the CLI paths (F1/F4)
	// -----------------------------------------------------------------------

	test("analyze -e openfoam rejects a nonzero Mach before any solver spawn", async () => {
		const { code, stderr, stdout } = await cli([
			"analyze",
			"NACA 2412",
			"-e",
			"openfoam",
			"-a",
			"5",
			"-r",
			"1e6",
			"-M",
			"0.3",
		]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain("Mach must be 0");
	}, 60000);

	test("cfd run rejects a nonzero Mach with the shared boundary message", async () => {
		const { code, stderr, stdout } = await cli([
			"cfd",
			"run",
			"NACA 2412",
			"-a",
			"5",
			"-r",
			"1e6",
			"-M",
			"0.2",
		]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain("Mach must be 0");
	}, 60000);

	test("foampolar rejects a nonzero Mach before spawning a sweep", async () => {
		const { code, stderr, stdout } = await cli([
			"foampolar",
			"NACA 2412",
			"--alpha-start",
			"0",
			"--alpha-end",
			"2",
			"--alpha-step",
			"1",
			"-r",
			"1e6",
			"-M",
			"0.2",
		]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain("Mach must be 0");
	}, 60000);

	// -----------------------------------------------------------------------
	// Section-6 F7: parseArgs strict-parser failures are caught at the central
	// boundary — one concise error + a usage hint, exit 1, no Bun/source stack.
	// Production/runtime exceptions after parsing must NOT be swallowed, and
	// `--` / negative values / abort exit codes stay untouched (pinned above
	// and in terminal-abort.test.ts).
	// -----------------------------------------------------------------------

	const NO_STACK = ["index.ts", "Bun v"];

	test("unknown long option: exit 1, one-line error, --help hint, no stack", async () => {
		const { code, stderr } = await cli(["--frobnicate"]);
		expect(code).toBe(1);
		expect(stderr).toContain("Unknown option '--frobnicate'");
		expect(stderr).toContain("--help");
		for (const leak of NO_STACK) expect(stderr).not.toContain(leak);
	}, 20000);

	test("unknown short option: exit 1, concise, no stack", async () => {
		const { code, stderr } = await cli(["-z"]);
		expect(code).toBe(1);
		expect(stderr).toContain("Unknown option '-z'");
		for (const leak of NO_STACK) expect(stderr).not.toContain(leak);
	}, 20000);

	test("missing option value: exit 1, concise, hint, no stack", async () => {
		const { code, stderr } = await cli(["analyze", "NACA 2412", "--alpha"]);
		expect(code).toBe(1);
		expect(stderr).toContain("argument missing");
		expect(stderr).toContain("--help");
		for (const leak of NO_STACK) expect(stderr).not.toContain(leak);
	}, 20000);

	test("boolean option given a value (invalid shape): exit 1, concise, no stack", async () => {
		const { code, stderr } = await cli(["--json=5"]);
		expect(code).toBe(1);
		expect(stderr).toContain("'--json' does not take an argument");
		for (const leak of NO_STACK) expect(stderr).not.toContain(leak);
	}, 20000);

	test("post-parse runtime errors are not swallowed by the parse boundary", async () => {
		// `-e bogus` parses fine — the failure happens later in resolveEngine and
		// must surface with its own message, not be caught as a parse error.
		const { code, stderr, stdout } = await cli(["analyze", "NACA 2412", "-e", "bogus"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain('Unknown engine "bogus"');
	}, 20000);

	// -----------------------------------------------------------------------
	// Section-6 F8: `polar -o` rejects unsupported extensions BEFORE running
	// analysis or writing console output, lists the supported ones
	// (.plr/.xlsx/.py), leaves no file, and treats case deterministically
	// (extension match is case-insensitive — pinned by the .PLR test).
	// -----------------------------------------------------------------------

	const POLAR_BASE = [
		"polar",
		"NACA 0012",
		"-r",
		"1e6",
		"--alpha-start",
		"0",
		"--alpha-end",
		"2",
		"--alpha-step",
		"1",
	];

	async function polarExport(args: string[], ext: string) {
		const dir = mkdtempSync(join(tmpdir(), "aerotui-cli-polar-o-"));
		const out = join(dir, `out${ext}`);
		try {
			const run = await cli([...args, "-o", out]);
			return {
				...run,
				out,
				fileExists: () => Bun.file(out).exists(),
				cleanup: () => rmSync(dir, { recursive: true, force: true }),
			};
		} catch (error) {
			rmSync(dir, { recursive: true, force: true });
			throw error;
		}
	}

	test("polar -o unsupported extension: exit 1, lists supported, no output, no file", async () => {
		const run = await polarExport(POLAR_BASE, ".txt");
		try {
			expect(run.code).toBe(1);
			expect(run.stderr).toContain(".plr");
			expect(run.stderr).toContain(".xlsx");
			expect(run.stderr).toContain(".py");
			expect(run.stdout).toBe("");
			expect(await run.fileExists()).toBe(false);
		} finally {
			run.cleanup();
		}
	}, 20000);

	test("polar -o extension is validated before the airfoil is constructed", async () => {
		const run = await polarExport(["polar", "NO-SUCH-AIRFOIL", "-r", "1e6"], ".txt");
		try {
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("Unsupported output extension");
			expect(run.stderr).not.toContain("NO-SUCH-AIRFOIL");
		} finally {
			run.cleanup();
		}
	}, 20000);

	test("polar -o extension matching is case-insensitive (deterministic rule)", async () => {
		const run = await polarExport(POLAR_BASE, ".PLR");
		try {
			expect(run.code).toBe(0);
			expect(run.stdout).toContain("Wrote XFOIL polar");
			expect(await run.fileExists()).toBe(true);
		} finally {
			run.cleanup();
		}
	}, 20000);

	test("polar -o uppercase unsupported extension is still rejected", async () => {
		const run = await polarExport(POLAR_BASE, ".TXT");
		try {
			expect(run.code).toBe(1);
			expect(run.stderr).toContain(".plr");
			expect(await run.fileExists()).toBe(false);
		} finally {
			run.cleanup();
		}
	}, 20000);

	test("polar -o unsupported extension is rejected even with --json", async () => {
		const run = await polarExport([...POLAR_BASE, "--json"], ".txt");
		try {
			expect(run.code).toBe(1);
			expect(run.stdout).toBe("");
			expect(await run.fileExists()).toBe(false);
		} finally {
			run.cleanup();
		}
	}, 20000);

	test("polar -o .plr exporter preserved", async () => {
		const run = await polarExport(POLAR_BASE, ".plr");
		try {
			expect(run.code).toBe(0);
			expect(run.stdout).toContain("Wrote XFOIL polar");
			expect(await run.fileExists()).toBe(true);
		} finally {
			run.cleanup();
		}
	}, 20000);

	test("polar without -o keeps the human table on stdout", async () => {
		const { code, stdout } = await cli(POLAR_BASE);
		expect(code).toBe(0);
		expect(stdout).toContain("Polar: NACA 0012");
		expect(stdout).toContain("α[°]");
	}, 20000);
});
