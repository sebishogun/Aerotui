/**
 * OpenFOAM run-hardening regressions (round-1 audit findings):
 *  - F1: Mach semantics — nonzero Mach rejects BEFORE any solver spawn; Mach 0
 *        (the tutorial request sentinel) works.
 *  - F2: default CFD calls get collision-safe per-run case directories;
 *        concurrent calls in the same tick/process never share a caseDir.
 *  - F3: diverged/partial solves carry a truthful `completed`; polar
 *        generation keeps only completed points, counts failures, preserves
 *        order.
 *  - F4: Re/alpha/Mach validation at the earliest shared boundary.
 *
 * No real OpenFOAM is needed: detection is stubbed via the cached-status seam
 * and every solver spawn is a fake child that materialises a force-coefficient
 * file and then "closes".
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ChildProcess } from "node:child_process";
import { generateNACA4 } from "../../core/airfoil";
import type { Airfoil, Polar } from "../../core/types";
import { analyze } from "../../analysis/router";
import {
	createManagedCaseDir,
	DEFAULT_TUTORIAL_ITERATIONS,
	parseForceCoeffText,
	prepareOpenFOAMTutorialCase,
	runAirfoilCFD,
	runAirfoilPolarCFD,
	validateCfdConditions,
	__setOpenFOAMStatusForTests,
	__setSpawnForTests,
	type FoamResult,
} from "../../integrations/openfoam/service";

const CONVERGED: FoamResult["convergence"] = {
	state: "converged",
	residuals: { p: 1e-7, U: 1e-7 },
	forceWindowSamples: 100,
	windowSpan: { CL: 0, CD: 0, CM: 0 },
	reasons: [],
};

const UNCONVERGED: FoamResult["convergence"] = {
	state: "unconverged",
	residuals: { p: 1e-3, U: 1e-3 },
	forceWindowSamples: 100,
	windowSpan: { CL: 0.1, CD: 0.01, CM: 0.1 },
	reasons: ["CL rolling-window span exceeded 0.001"],
};

const TUTORIAL_METADATA: FoamResult["metadata"] = {
	requestedMach: 0,
	speedMps: 50,
	temperatureK: 298,
	speedOfSoundMps: 346,
	actualMach: 50 / 346,
	densityConvention: "force-reference",
	referenceDensityKgPerM3: 1.2,
	dynamicViscosityPaS: 6e-5,
	turbulenceModel: "kOmegaSST",
	wallTreatment: "tutorial-wall-functions",
	templateContractId: "openfoam-foundation-aerofoil-tutorial-v1",
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FORCE_ROWS = `# Force coefficients
Time            Cm        Cd        Cl       Cl(f)      Cl(r)
0         -0.0012   0.0065   0.1100   0.1100   0.1100
100       -0.0040   0.0082   0.4500   0.4500   0.4500
`;

const FAKE_STATUS = {
	available: true,
	version: "test",
	bashrc: "/fake/bashrc",
	tutorialsDir: "/fake/tutorials",
	paraviewAvailable: false,
};

const naca2412: Airfoil = generateNACA4("2412");

/** A fake child process: materialises the case + force rows, then closes. */
function fakeChild(script: string, opts: { exitCode: number | null; stdout?: string; forceRows?: string }, onSpawn: (script: string) => void) {
	onSpawn(script);
	// Managed run scripts no longer wipe the fresh case dir (no `rm -rf` line) —
	// locate it via the `cd` step instead, falling back to the caller-dir wipe.
	const m = script.match(/rm -rf '([^']+)'/) ?? script.match(/cd '([^']+)'/);
	const caseDir = m ? m[1] : "/nonexistent";
	if (existsSync(caseDir)) {
		mkdirSync(join(caseDir, "postProcessing/forceCoeffsCompressible/0"), { recursive: true });
		writeFileSync(
			join(caseDir, "postProcessing/forceCoeffsCompressible/0/forceCoeffs.dat"),
			opts.forceRows ?? FORCE_ROWS,
		);
	}
	const proc = new EventEmitter() as unknown as ChildProcess;
	Object.defineProperty(proc, "pid", { value: 424200, configurable: true });
	Object.defineProperty(proc, "stdout", { value: new EventEmitter(), configurable: true });
	Object.defineProperty(proc, "stderr", { value: new EventEmitter(), configurable: true });
	Object.defineProperty(proc, "kill", { value: () => true, configurable: true });
	queueMicrotask(() => {
		if (opts.stdout) (proc.stdout as unknown as EventEmitter).emit("data", Buffer.from(opts.stdout));
		(proc as unknown as EventEmitter).emit("close", opts.exitCode, null);
	});
	return proc;
}

function spawnSeam(exitCode: number | null, onSpawn: (script: string) => void = () => {}) {
	return ((_cmd: string, args: string[], _opts: unknown) =>
		fakeChild(args[1] ?? "", { exitCode }, onSpawn)) as unknown as typeof import("node:child_process").spawn;
}

function completedResult(over: Partial<FoamResult> = {}): FoamResult {
	return {
		Cl: 0.45,
		Cd: 0.0082,
		Cm: -0.004,
		iterations: 100,
		completed: true,
		convergence: CONVERGED,
		metadata: TUTORIAL_METADATA,
		caseDir: "/case",
		history: [],
		...over,
	};
}

let home: string;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "aerotui-cfd-run-"));
	process.env.AEROTUI_HOME = home;
	__setOpenFOAMStatusForTests(FAKE_STATUS);
});

afterEach(() => {
	__setOpenFOAMStatusForTests(null);
	__setSpawnForTests(null);
	delete process.env.AEROTUI_HOME;
});

// ---------------------------------------------------------------------------
// F1 + F4: Mach semantics and input validation at the shared boundary
// ---------------------------------------------------------------------------

describe("validateCfdConditions (F4 shared boundary)", () => {
	test("accepts the tutorial request sentinel and valid boundary values", () => {
		expect(validateCfdConditions({ alpha: 0, reynolds: 1e-6, Mach: 0 })).toBeNull();
		expect(validateCfdConditions({ alpha: -20, reynolds: 1 })).toBeNull();
		expect(validateCfdConditions({ alpha: 90, reynolds: 1e9, Mach: undefined })).toBeNull();
	});

	test("rejects zero, negative, and non-finite Re", () => {
		expect(validateCfdConditions({ alpha: 5, reynolds: 0 })).toMatch(/Re must be > 0/);
		expect(validateCfdConditions({ alpha: 5, reynolds: -1e6 })).toMatch(/Re must be > 0/);
		expect(validateCfdConditions({ alpha: 5, reynolds: Number.NaN })).toMatch(/finite/);
		expect(validateCfdConditions({ alpha: 5, reynolds: Number.POSITIVE_INFINITY })).toMatch(/finite/);
		expect(validateCfdConditions({ alpha: 5, reynolds: Number.NEGATIVE_INFINITY })).toMatch(/finite/);
	});

	test("rejects non-finite alpha", () => {
		expect(validateCfdConditions({ alpha: Number.NaN, reynolds: 1e6 })).toMatch(/finite/);
		expect(validateCfdConditions({ alpha: Number.POSITIVE_INFINITY, reynolds: 1e6 })).toMatch(/finite/);
	});

	test("rejects finite nonzero requested Mach and non-finite Mach", () => {
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, Mach: 0.3 })).toMatch(/Mach must be 0/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, Mach: -0.1 })).toMatch(/Mach must be 0/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, Mach: Number.NaN })).toMatch(/finite/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, Mach: Number.POSITIVE_INFINITY })).toMatch(/finite/);
	});

	test("rejects zero, negative, and non-finite freestream speeds", () => {
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: 0 })).toMatch(/speed must be > 0/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: -50 })).toMatch(/speed must be > 0/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: Number.NaN })).toMatch(/finite/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: Number.POSITIVE_INFINITY })).toMatch(/finite/);
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: Number.NEGATIVE_INFINITY })).toMatch(/finite/);
		// Valid boundary: a small but positive speed is accepted.
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: 1 })).toBeNull();
		// Mach stays the tutorial request sentinel alongside the speed check.
		expect(validateCfdConditions({ alpha: 5, reynolds: 1e6, speed: 50, Mach: 0 })).toBeNull();
	});
});

describe("runAirfoilCFD Mach gate (F1)", () => {
	test("rejects a finite nonzero Mach BEFORE any solver spawn", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		await expect(
			runAirfoilCFD({ alpha: 5, reynolds: 1e6, Mach: 0.3 }),
		).rejects.toThrow(/Mach must be 0/);
		expect(spawns).toBe(0);
	});

	test("rejects a non-finite Mach before any solver spawn", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		await expect(
			runAirfoilCFD({ alpha: 5, reynolds: 1e6, Mach: Number.NaN }),
		).rejects.toThrow(/finite/);
		await expect(
			runAirfoilCFD({ alpha: 5, reynolds: 1e6, Mach: Number.POSITIVE_INFINITY }),
		).rejects.toThrow(/finite/);
		expect(spawns).toBe(0);
	});

	test("Mach 0 (and absent) runs the solve", async () => {
		const scripts: string[] = [];
		__setSpawnForTests(spawnSeam(0, (s) => scripts.push(s)));
		const r0 = await runAirfoilCFD({ alpha: 5, reynolds: 1e6, Mach: 0 });
		const rAbs = await runAirfoilCFD({ alpha: 5, reynolds: 1e6 });
		expect(r0.completed).toBe(true);
		expect(rAbs.completed).toBe(true);
		expect(r0.Cl).toBeCloseTo(0.45, 3);
		expect(rAbs.Cd).toBeCloseTo(0.0082, 4);
		// Cm comes from the same final row as Cl/Cd (single parse pass).
		expect(r0.Cm).toBeCloseTo(-0.004, 3);
		expect(rAbs.Cm).toBeCloseTo(-0.004, 3);
		expect(r0.iterations).toBe(100);
		expect(r0.history.length).toBe(2);
		expect(r0.metadata).toMatchObject({
			requestedMach: 0,
			speedMps: 50,
			temperatureK: 298,
			densityConvention: "force-reference",
			referenceDensityKgPerM3: 1.2,
			dynamicViscosityPaS: 6e-5,
			turbulenceModel: "kOmegaSST",
			wallTreatment: "tutorial-wall-functions",
			templateContractId: "openfoam-foundation-aerofoil-tutorial-v1",
		});
		expect(r0.metadata.actualMach).toBeGreaterThan(0.13);
		expect(r0.metadata.actualMach).toBeLessThan(0.16);
		expect(scripts.length).toBe(2);
	});

	test("rejects zero/negative/NaN Re and NaN alpha at the boundary, before spawn", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		for (const bad of [
			{ alpha: 5, reynolds: 0 },
			{ alpha: 5, reynolds: -1e6 },
			{ alpha: 5, reynolds: Number.NaN },
			{ alpha: Number.NaN, reynolds: 1e6 },
		]) {
			await expect(runAirfoilCFD(bad)).rejects.toThrow();
		}
		expect(spawns).toBe(0);
	});

	test("valid boundary values (alpha 0, Re 1) reach the solve", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		const r = await runAirfoilCFD({ alpha: 0, reynolds: 1, Mach: 0 });
		expect(r.completed).toBe(true);
		expect(spawns).toBe(1);
	});

	test("a bad freestreamSpeed rejects BEFORE any solver spawn", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		for (const bad of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
			await expect(
				runAirfoilCFD({ alpha: 5, reynolds: 1e6, freestreamSpeed: bad }),
			).rejects.toThrow();
		}
		expect(spawns).toBe(0);
	});

	test("a valid boundary freestreamSpeed reaches the solve", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		const r = await runAirfoilCFD({ alpha: 5, reynolds: 1e6, freestreamSpeed: 1 });
		expect(r.completed).toBe(true);
		expect(spawns).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F2: collision-safe per-run case directories
// ---------------------------------------------------------------------------

describe("createManagedCaseDir (F2)", () => {
	test("returns a unique existing dir per call, under the data dir", () => {
		const dirs = new Set<string>();
		for (let i = 0; i < 100; i++) dirs.add(createManagedCaseDir());
		expect(dirs.size).toBe(100);
		const root = resolve(join(home, "openfoam", "runs"));
		for (const d of dirs) {
			expect(existsSync(d)).toBe(true);
			expect(resolve(join(d, ".."))).toBe(root);
		}
	});
});

describe("runAirfoilCFD default caseDir (F2)", () => {
	test("concurrent calls in the same tick get distinct per-run case dirs", async () => {
		const scripts: string[] = [];
		__setSpawnForTests(spawnSeam(0, (s) => scripts.push(s)));
		const [a, b] = await Promise.all([
			runAirfoilCFD({ alpha: 5, reynolds: 1e6 }),
			runAirfoilCFD({ alpha: 5, reynolds: 1e6 }),
		]);
		expect(a.caseDir).not.toBe(b.caseDir);
		expect(a.completed).toBe(true);
		expect(b.completed).toBe(true);
		expect(scripts.length).toBe(2);
		// Both returned dirs are real, inspectable cases (force rows present).
		for (const s of scripts) {
			const m = s.match(/rm -rf '([^']+)'/) ?? s.match(/cd '([^']+)'/);
			expect(m).not.toBeNull();
			if (!m) continue;
			expect(existsSync(join(m[1], "postProcessing/forceCoeffsCompressible/0/forceCoeffs.dat"))).toBe(true);
		}
	});

	test("a 25-call same-tick burst never collides", async () => {
		const scripts: string[] = [];
		__setSpawnForTests(spawnSeam(0, (s) => scripts.push(s)));
		const dirs = await Promise.all(
			Array.from({ length: 25 }, () => runAirfoilCFD({ alpha: 5, reynolds: 1e6 })),
		);
		expect(new Set(dirs.map((d) => d.caseDir)).size).toBe(25);
	});

	test("an explicit caller caseDir keeps caller-owned semantics", async () => {
		const scripts: string[] = [];
		__setSpawnForTests(spawnSeam(0, (s) => scripts.push(s)));
		const callerDir = mkdtempSync(join(tmpdir(), "caller-case-"));
		const r = await runAirfoilCFD({ alpha: 5, reynolds: 1e6, caseDir: callerDir });
		expect(r.caseDir).toBe(resolve(callerDir));
		expect(scripts[0]).toContain(`rm -rf '${resolve(callerDir)}'`);
	});

	test("an explicit caller caseDir that is non-empty and not a case is refused", async () => {
		const callerDir = mkdtempSync(join(tmpdir(), "caller-junk-"));
		writeFileSync(join(callerDir, "precious.txt"), "do not delete");
		await expect(
			runAirfoilCFD({ alpha: 5, reynolds: 1e6, caseDir: callerDir }),
		).rejects.toThrow(/Refusing to overwrite/);
		expect(readdirSync(callerDir)).toContain("precious.txt");
	});
});

// ---------------------------------------------------------------------------
// F3: truthful completed flags — single point and polar
// ---------------------------------------------------------------------------

describe("runAirfoilCFD completion (F3)", () => {
	test.each(["kOmegaSST", "kOmega", "SpalartAllmaras", "laminar"] as const)("public %s run assesses every solved equation over its final window", async turbulenceModel => {
		const fields = turbulenceModel === "laminar" ? ["p", "Ux", "h"] : turbulenceModel === "SpalartAllmaras" ? ["p", "Ux", "h", "nuTilda"] : ["p", "Ux", "h", "k", "omega"];
		const stdout = Array.from({ length: 100 }, (_, i) => `Time = ${i + 1}s\n${fields.map(field => `Solving for ${field}, Initial residual = 1e-7, Final residual = 1e-10\n`).join("")}`).join("");
		const forceRows = Array.from({ length: 101 }, (_, i) => `${i} -0.01 0.01 0.5 0 0\n`).join("");
		__setSpawnForTests(((_cmd: string, args: string[]) => fakeChild(args[1], { exitCode: 0, stdout, forceRows }, () => {})) as typeof import("node:child_process").spawn);
		const result = await runAirfoilCFD({ alpha: 5, reynolds: 1e6, turbulenceModel });
		expect(result.convergence.state).toBe("converged");
		expect(result.convergence.residualWindow?.samples).toBe(100);
		expect(Object.keys(result.convergence.residualWindow!.limits).sort()).toEqual(fields.map(field => field === "Ux" ? "U" : field).sort());
	});
	test("retains raw logs and all captured residual equations through the public run", async () => {
		const stdout = [99, 100].map(iteration => `Time = ${iteration}s\nSolving for p, Initial residual = 4e-5, Final residual = 1e-8\nSolving for Ux, Initial residual = 1e-6, Final residual = 1e-9\nSolving for k, Initial residual = 1.56e-4, Final residual = 1e-8\nSolving for omega, Initial residual = 2e-6, Final residual = 1e-9\nSolving for h, Initial residual = 1e-6, Final residual = 1e-9\n`).join("");
		__setSpawnForTests(((_cmd: string, args: string[]) => fakeChild(args[1], { exitCode: 0, stdout }, () => {})) as typeof import("node:child_process").spawn);
		const result = await runAirfoilCFD({ alpha: 5, reynolds: 1e6 });
		expect(result.residualHistory?.map(row => row.iteration)).toEqual([99, 100]);
		expect(result.residualHistory?.at(-1)?.residuals).toEqual({ p: 4e-5, U: 1e-6, k: 1.56e-4, omega: 2e-6, h: 1e-6 });
		expect(result.logFiles).toHaveLength(2);
		expect(readFileSync(result.logFiles![0], "utf8")).toBe(stdout);
		expect(readFileSync(result.logFiles![1], "utf8")).toBe("");
		expect(result.process?.stdout).toBeUndefined();
		expect(result.process?.stderr).toBeUndefined();
	});
	test("raw log persistence cannot overwrite a symlink target", async () => {
		const target = join(home, "keep.txt"); writeFileSync(target, "keep");
		__setSpawnForTests(spawnSeam(0, script => {
			const caseDir = script.match(/cd '([^']+)'/)![1];
			symlinkSync(target, join(caseDir, "aerotui-solver.stdout.log"));
		}));
		await expect(runAirfoilCFD({ alpha: 5, reynolds: 1e6 })).rejects.toThrow("EEXIST");
		expect(readFileSync(target, "utf8")).toBe("keep");
	});
	test("residuals from an earlier iteration cannot validate the final force row", async () => {
		const stdout = "Time = 99s\nSolving for p, Initial residual = 1e-8, Final residual = 1e-10\nSolving for Ux, Initial residual = 1e-8, Final residual = 1e-10\n";
		__setSpawnForTests(((_cmd: string, args: string[]) => fakeChild(args[1], { exitCode: 0, stdout }, () => {})) as typeof import("node:child_process").spawn);
		const result = await runAirfoilCFD({ alpha: 5, reynolds: 1e6 });
		expect(result.iterations).toBe(100);
		expect(result.convergence.residuals).toEqual({});
		expect(result.convergence.reasons).toContain("missing p residual");
		expect(result.convergence.state).not.toBe("converged");
	});
	test("nonzero exit with partial force rows resolves completed:false (not reinterpreted)", async () => {
		__setSpawnForTests(spawnSeam(1));
		const r = await runAirfoilCFD({ alpha: 5, reynolds: 1e6 });
		expect(r.completed).toBe(false);
		expect(r.convergence.state).toBe("unconverged");
		// Partial coefficients are still the last written row — flagged, not hidden.
		expect(r.Cl).toBeCloseTo(0.45, 3);
		expect(r.Cd).toBeCloseTo(0.0082, 4);
		expect(r.iterations).toBe(100);
	});
});

describe("runAirfoilPolarCFD mixed results (F3)", () => {
	const polarOpts = {
		alphas: [-2, 0, 5, 10],
		reynolds: 1e6,
		airfoil: naca2412,
		runPoint: async (alpha: number): Promise<FoamResult> =>
			alpha === 0 || alpha === 10
				? completedResult({ completed: false, Cl: 9.9 })
				: completedResult({ Cl: 0.1 + alpha * 0.05 }),
	};

	test("keeps only completed points, in order, and counts the failures", async () => {
		const polar = await runAirfoilPolarCFD(polarOpts);
		expect(polar.points.map((p) => p.alpha)).toEqual([-2, 5]);
		for (const p of polar.points) {
			expect(p.converged).toBe(true);
			expect(p.CL).not.toBe(9.9);
		}
		expect(polar.convergenceStats).toEqual({
			totalPoints: 4,
			convergedPoints: 2,
			failedAlphas: [0, 10],
		});
		expect(polar.Mach).toBe(0);
		expect(polar.source).toBe("openfoam");
	});

	test("omits completed but unconverged points", async () => {
		const polar = await runAirfoilPolarCFD({
			...polarOpts,
			alphas: [0, 5],
			runPoint: async (alpha: number) =>
				completedResult(alpha === 0 ? { convergence: UNCONVERGED } : {}),
		});

		expect(polar.points.map((point) => point.alpha)).toEqual([5]);
		expect(polar.convergenceStats).toEqual({
			totalPoints: 2,
			convergedPoints: 1,
			failedAlphas: [0],
		});
	});

	test("a throwing point is counted as a failure and the sweep continues", async () => {
		const polar = await runAirfoilPolarCFD({
			...polarOpts,
			runPoint: async (alpha: number): Promise<FoamResult> => {
				if (alpha === 5) throw new Error("diverged");
				return completedResult();
			},
		});
		expect(polar.points.map((p) => p.alpha)).toEqual([-2, 0, 10]);
		expect(polar.convergenceStats?.failedAlphas).toEqual([5]);
	});

	test("all-failed sweep yields no points and a full failure count", async () => {
		const polar = await runAirfoilPolarCFD({
			...polarOpts,
			runPoint: async () => completedResult({ completed: false }),
		});
		expect(polar.points).toEqual([]);
		expect(polar.convergenceStats?.totalPoints).toBe(4);
		expect(polar.convergenceStats?.failedAlphas).toEqual([-2, 0, 5, 10]);
	});

	test("rejects nonzero Mach before any point runs", async () => {
		let calls = 0;
		await expect(
			runAirfoilPolarCFD({
				...polarOpts,
				Mach: 0.3,
				runPoint: async () => {
					calls++;
					return completedResult();
				},
			}),
		).rejects.toThrow(/Mach must be 0/);
		expect(calls).toBe(0);
	});

	test("rejects a non-finite alpha list before any point runs", async () => {
		let calls = 0;
		await expect(
			runAirfoilPolarCFD({
				...polarOpts,
				alphas: [0, Number.NaN, 5],
				runPoint: async () => {
					calls++;
					return completedResult();
				},
			}),
		).rejects.toThrow(/finite/);
		expect(calls).toBe(0);
	});

	test("rejects a bad freestreamSpeed before any point runs", async () => {
		let calls = 0;
		for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
			await expect(
				runAirfoilPolarCFD({
					...polarOpts,
					freestreamSpeed: bad,
					runPoint: async () => {
						calls++;
						return completedResult();
					},
				}),
			).rejects.toThrow(/speed/);
		}
		expect(calls).toBe(0);
	});

	test("a valid boundary freestreamSpeed runs the polar", async () => {
		const polar = await runAirfoilPolarCFD({
			...polarOpts,
			freestreamSpeed: 1,
		});
		expect(polar.points.length).toBe(2);
	});
});

describe("cancelled polar (F5 semantics)", () => {
	test("returns completed points with an explicit cancelled flag; the in-flight point is omitted", async () => {
		const ac = new AbortController();
		let first = true;
		const polar: Polar = await runAirfoilPolarCFD({
			alphas: [0, 5, 10],
			reynolds: 1e6,
			airfoil: naca2412,
			signal: ac.signal,
			runPoint: async (alpha: number): Promise<FoamResult> => {
				if (first) {
					first = false;
					return completedResult({ Cl: 0.3 + alpha * 0.1 });
				}
				ac.abort();
				throw new Error("cancelled mid-point");
			},
		});
		expect(polar.cancelled).toBe(true);
		expect(polar.points.map((p) => p.alpha)).toEqual([0]);
		expect(polar.convergenceStats?.convergedPoints).toBe(1);
		expect(polar.convergenceStats?.totalPoints).toBe(3);
	});

	test("abort before the first point yields an empty cancelled polar", async () => {
		const ac = new AbortController();
		ac.abort();
		const polar = await runAirfoilPolarCFD({
			alphas: [0, 5],
			reynolds: 1e6,
			airfoil: naca2412,
			signal: ac.signal,
			runPoint: async () => completedResult(),
		});
		expect(polar.cancelled).toBe(true);
		expect(polar.points).toEqual([]);
	});
});

describe("parseForceCoeffText (single-pass, final-row consistency)", () => {
	test("parses Cm from the SAME final row as Cl/Cd in one pass, history intact", () => {
		const r = parseForceCoeffText(FORCE_ROWS);
		expect(r.history).toEqual([
			{ iter: 0, Cl: 0.11, Cd: 0.0065, Cm: -0.0012 },
			{ iter: 100, Cl: 0.45, Cd: 0.0082, Cm: -0.004 },
		]);
		expect(r.Cl).toBeCloseTo(0.45, 5);
		expect(r.Cd).toBeCloseTo(0.0082, 5);
		expect(r.Cm).toBeCloseTo(-0.004, 5);
		expect(r.iterations).toBe(100);
	});

	test("a trailing garbage line must not poison Cm — the final row is the last VALID row", () => {
		// The old two-read implementation took the raw last line for Cm, so a
		// trailing junk line returned Cm NaN; the single-pass must not.
		const r = parseForceCoeffText(`${FORCE_ROWS}junk 999 tail words\n`);
		expect(r.Cm).toBeCloseTo(-0.004, 5);
		expect(r.Cl).toBeCloseTo(0.45, 5);
		expect(r.history.length).toBe(2);
	});

	test("garbage-only and empty files yield no rows", () => {
		expect(() => parseForceCoeffText("# nothing\n\n")).toThrow(/empty/);
		expect(() => parseForceCoeffText("not numbers at all\n")).toThrow(/empty/);
	});
});

// ---------------------------------------------------------------------------
// F1 + F3 through the router: the routed path cannot relabel Mach or drop
// the completed flag
// ---------------------------------------------------------------------------

describe("router openfoam path (F1/F3)", () => {
	test("rejects a nonzero Mach before any solver spawn", async () => {
		let spawns = 0;
		__setSpawnForTests(spawnSeam(0, () => spawns++));
		await expect(
			analyze(naca2412, { alpha: 5, Re: 1e6, Mach: 0.3 }, { engine: "openfoam" }),
		).rejects.toThrow(/Mach must be 0/);
		expect(spawns).toBe(0);
	});

	// Completion/convergence projection now uses the shared backend. Its routing
	// coverage (including both backends and cancellation) lives in
	// analysis/cfd-engine-routing.test.ts; legacy service parsing stays above.

});

describe("OpenFOAM tutorial convergence hardening (#399)", () => {
	test("default tutorial prepares SIMPLEC low-Mach coupling, 5000-iter cap, and OpenFOAM 14 [deg] guard", async () => {
		const prepared = await prepareOpenFOAMTutorialCase({ alpha: 5, reynolds: 1e6 });
		expect(DEFAULT_TUTORIAL_ITERATIONS).toBe(5000);
		expect(prepared.script).toContain("endTime -set '5000'");
		expect(prepared.script).toContain("PIMPLE/consistent' -set 'yes'");
		expect(prepared.script).toContain("PIMPLE/nNonOrthogonalCorrectors' -set '1'");
		expect(prepared.script).toContain("relaxationFactors/fields/p' -set '0.5'");
		expect(prepared.script).toContain("relaxationFactors/fields/rho' -set '0.3'");
		expect(prepared.script).toContain("PIMPLE/residualControl/p' -set '1e-6'");
		// OpenFOAM 14 unit-annotated [deg] & right-handed Ry guard plus OpenFOAM 12/13 fallback
		expect(prepared.script).toContain("angleOfAttack -set '-5 [deg]' 0/U");
		expect(prepared.script).toContain("angleOfAttack -set '5' 0/U");
	});

	test("continueFromLatest rejects managed or missing cases and continues caller-owned cases without re-meshing", async () => {
		await expect(
			prepareOpenFOAMTutorialCase({ alpha: 5, reynolds: 1e6, continueFromLatest: true }),
		).rejects.toThrow(/explicit existing OpenFOAM caseDir/i);

		const emptyDir = mkdtempSync(join(tmpdir(), "aerotui-foam-cont-empty-"));
		await expect(
			prepareOpenFOAMTutorialCase({ alpha: 5, reynolds: 1e6, caseDir: emptyDir, continueFromLatest: true }),
		).rejects.toThrow(/controlDict not found/i);

		const existingDir = mkdtempSync(join(tmpdir(), "aerotui-foam-cont-ok-"));
		mkdirSync(join(existingDir, "system"), { recursive: true });
		writeFileSync(join(existingDir, "system", "controlDict"), "endTime 2000;\n");
		const cont = await prepareOpenFOAMTutorialCase({
			alpha: 5,
			reynolds: 1e6,
			iterations: 5000,
			caseDir: existingDir,
			continueFromLatest: true,
		});
		expect(cont.script).toContain("startFrom -set 'latestTime'");
		expect(cont.script).toContain("endTime -set '5000'");
		expect(cont.script).not.toContain("blockMesh");
		expect(cont.script).not.toContain("rm -rf");
	});
});
