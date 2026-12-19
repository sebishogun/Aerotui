import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpenFOAMBackend } from "../../../integrations/cfd/backends/openfoam";
import { createSu2Backend } from "../../../integrations/cfd/backends/su2";
import type { CfdCapabilityReport } from "../../../integrations/cfd/backend";
import {
	createOpenFOAMCaseDefinition,
	renderOpenFOAMCase,
} from "../../../integrations/cfd/openfoam/case";
import { parseOpenFoamRawSurface } from "../../../integrations/cfd/openfoam/surface";
import {
	analyzeUnsteadyForceSeries,
	computeIsentropicFlowState,
	computeLangtryMenterFreestream,
	computeUnsteadyTimeControls,
	criticalPressureCoefficient,
	detectCompressibleShock,
	detectTransitionLocations,
	langtryMenterFreestreamReThetat,
	mackTurbulenceIntensityFromNcrit,
} from "../../../integrations/cfd/physics/regimes";
import { createCfdResultStore } from "../../../integrations/cfd/result-store";
import { createSu2Config, renderSu2Config } from "../../../integrations/cfd/su2/config";
import {
	parseSu2RegimeHistory,
	SU2_COMPRESSIBLE_RESIDUAL_IDS,
	SU2_TRANSITION_RESIDUAL_IDS,
} from "../../../integrations/cfd/su2/history-parser";
import { createCfdRequest, type CfdPresetId } from "../../../integrations/cfd/types";
import type { RunCommandTreeArgvOptions, RunCommandTreeResult } from "../../../integrations/process-runner";

const sampleGeometry = {
	name: "NACA 0012",
	x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
	y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
};

function commandOk(stdout = ""): RunCommandTreeResult {
	return {
		success: true,
		output: stdout,
		stdout,
		stderr: "",
		code: 0,
		signal: null,
		timedOut: false,
		cancelled: false,
		outputLimitExceeded: false,
		spawnFailed: false,
	};
}

describe("v2.0 CFD physics calculators and detectors", () => {
	test("computes exact isentropic compressible state and critical Cp*", () => {
		const state = computeIsentropicFlowState(0.73, 6_500_000, 1.0);
		expect(state.density).toBeCloseTo(1.225, 3);
		expect(state.speedOfSound).toBeCloseTo(340.294, 2);
		expect(state.speed).toBeCloseTo(0.73 * state.speedOfSound, 6);
		expect((state.density * state.speed * state.chord) / state.dynamicViscosity).toBeCloseTo(
			6_500_000,
			4,
		);
		// Exact isentropic Cp* at M=0.73, gamma=1.4 is approximately -0.6634
		expect(state.cpStar).toBeCloseTo(criticalPressureCoefficient(0.73), 12);
		expect(state.cpStar).toBeGreaterThan(-0.7);
		expect(state.cpStar).toBeLessThan(-0.62);
		expect(state.totalTemperature / state.temperature).toBeCloseTo(1 + 0.2 * 0.73 * 0.73, 10);
	});

	test("maps Mack Ncrit to Langtry-Menter Tu and Re_theta_t across both correlation branches", () => {
		const tu9 = mackTurbulenceIntensityFromNcrit(9);
		const tu3 = mackTurbulenceIntensityFromNcrit(3);
		expect(tu9).toBeCloseTo(0.000704, 5);
		expect(tu3).toBeGreaterThan(tu9);

		// Low Tu branch (Tu% <= 1.3) vs high Tu branch (Tu% > 1.3)
		const reLow = langtryMenterFreestreamReThetat(0.005); // 0.5%
		const reHigh = langtryMenterFreestreamReThetat(0.03); // 3.0%
		expect(reLow).toBeGreaterThan(reHigh);
		expect(reHigh).toBeGreaterThan(100);

		const lm = computeLangtryMenterFreestream(50, 1.5e-5, 9);
		expect(lm.gammaInt).toBe(1);
		expect(lm.k).toBeGreaterThan(0);
		expect(lm.omega).toBeCloseTo(lm.k / (1.5e-5 * lm.viscosityRatio), 8);
	});

	test("detects transonic shock location and distinguishes shock-free subsonic flow", () => {
		const nPerSide = 80;
		const total = nPerSide * 2;
		const x = new Float64Array(total);
		const y = new Float64Array(total);
		const cpShocked = new Float64Array(total);
		const cpSubsonic = new Float64Array(total);

		for (let i = 0; i < nPerSide; i++) {
			const xc = (i + 0.5) / nPerSide;
			// Upper surface
			x[i] = xc;
			y[i] = 0.06 * Math.sin(Math.PI * xc);
			// Transonic suction plateau Cp ~ -1.15 with shock jump at xc = 0.55 to Cp ~ -0.15
			const shockStep = 1 / (1 + Math.exp(-(xc - 0.55) / 0.012));
			cpShocked[i] = -1.15 + 1.0 * shockStep + 0.35 * xc;
			cpSubsonic[i] = -0.65 * Math.sin(Math.PI * xc) + 0.25 * xc;

			// Lower surface (subsonic on both)
			const li = nPerSide + i;
			x[li] = xc;
			y[li] = -0.05 * Math.sin(Math.PI * xc);
			cpShocked[li] = -0.35 * Math.sin(Math.PI * xc) + 0.2 * xc;
			cpSubsonic[li] = -0.3 * Math.sin(Math.PI * xc) + 0.2 * xc;
		}

		const transonic = detectCompressibleShock(x, y, cpShocked, 0.73, 1.0);
		expect(transonic.hasShock).toBe(true);
		expect(transonic.primarySurface).toBe("upper");
		expect(transonic.primaryShockXc).not.toBeNull();
		expect(transonic.primaryShockXc!).toBeGreaterThan(0.52);
		expect(transonic.primaryShockXc!).toBeLessThan(0.58);
		expect(transonic.upper.hasSupersonicPocket).toBe(true);
		expect(transonic.upper.shockCpJump).toBeGreaterThan(0.6);
		expect(transonic.lower.hasShock).toBe(false);

		const subsonic = detectCompressibleShock(x, y, cpSubsonic, 0.4, 1.0);
		expect(subsonic.hasShock).toBe(false);
		expect(subsonic.upper.hasSupersonicPocket).toBe(false);
		expect(subsonic.primaryShockXc).toBeNull();
	});

	test("detects boundary-layer transition from Cf(x) and intermittency", () => {
		const nPerSide = 80;
		const total = nPerSide * 2;
		const x = new Float64Array(total);
		const y = new Float64Array(total);
		const cf = new Float64Array(total);
		const cfLaminar = new Float64Array(total);
		const gamma = new Float64Array(total);

		for (let i = 0; i < nPerSide; i++) {
			const xc = (i + 0.5) / nPerSide;
			// Upper surface: transition around x/c = 0.38
			x[i] = xc;
			y[i] = 0.06 * Math.sin(Math.PI * xc);
			const lam = 0.0008 / Math.sqrt(Math.max(xc, 0.02));
			const turbUpper = 0.0045 / (1 + Math.exp(-(xc - 0.38) / 0.015));
			cf[i] = lam + turbUpper;
			cfLaminar[i] = lam;
			gamma[i] = 1 / (1 + Math.exp(-(xc - 0.42) / 0.01));

			// Lower surface: transition around x/c = 0.62
			const li = nPerSide + i;
			x[li] = xc;
			y[li] = -0.06 * Math.sin(Math.PI * xc);
			const turbLower = 0.0042 / (1 + Math.exp(-(xc - 0.62) / 0.015));
			cf[li] = lam + turbLower;
			cfLaminar[li] = lam;
			gamma[li] = 1 / (1 + Math.exp(-(xc - 0.65) / 0.01));
		}

		const cfResult = detectTransitionLocations(x, y, cf, { chord: 1.0 });
		expect(cfResult.upper.detected).toBe(true);
		expect(cfResult.lower.detected).toBe(true);
		expect(cfResult.topTransition).toBeGreaterThan(0.32);
		expect(cfResult.topTransition).toBeLessThan(0.44);
		expect(cfResult.bottomTransition).toBeGreaterThan(0.56);
		expect(cfResult.bottomTransition).toBeLessThan(0.68);

		const gammaResult = detectTransitionLocations(x, y, cf, { chord: 1.0, intermittency: gamma });
		expect(gammaResult.upper.method).toBe("intermittency");
		expect(gammaResult.topTransition).toBeCloseTo(0.42, 1);
		expect(gammaResult.bottomTransition).toBeCloseTo(0.65, 1);

		const laminarResult = detectTransitionLocations(x, y, cfLaminar, { chord: 1.0 });
		expect(laminarResult.upper.detected).toBe(false);
		expect(laminarResult.topTransition).toBe(1.0);
	});

	test.each([512, 2048])("extracts vortex-shedding Strouhal number and discards startup transient (N=%i)", (n) => {
		const speed = 50;
		const chord = 1.0;
		const trueSt = 0.21;
		const trueFreq = (trueSt * speed) / chord; // 10.5 Hz
		const duration = 1.0; // 10.5 cycles -> ~7.35 cycles after 30% discard
		const dt = duration / n;
		const time = new Float64Array(n);
		const CL = new Float64Array(n);
		const CD = new Float64Array(n);
		const CM = new Float64Array(n);

		for (let i = 0; i < n; i++) {
			const t = (i + 1) * dt;
			time[i] = t;
			// Large decaying startup transient in first ~20% of time
			const startup = 1.2 * Math.exp(-t / 0.04);
			CL[i] = 0.95 + startup + 0.22 * Math.sin(2 * Math.PI * trueFreq * t);
			CD[i] = 0.28 + 0.3 * startup + 0.04 * Math.sin(4 * Math.PI * trueFreq * t);
			CM[i] = -0.09 + 0.05 * Math.cos(2 * Math.PI * trueFreq * t);
		}

		const analysis = analyzeUnsteadyForceSeries(time, CL, CD, CM, {
			chord,
			speed,
			completed: true,
		});
		expect(analysis.classification).toBe("periodic");
		// Non-integer shedding cycles (7.35) shift the finite-window sine mean by ~0.0076 analytically.
		expect(Math.abs(analysis.CL.mean - 0.95)).toBeLessThan(0.01);
		expect(Math.abs(analysis.CD.mean - 0.28)).toBeLessThan(0.01);
		expect(analysis.dominantFrequencyHz!).toBeCloseTo(trueFreq, 0);
		expect(analysis.strouhalNumber!).toBeCloseTo(trueSt, 2);
		expect(analysis.spectralConcentration).toBeGreaterThan(0.8);
		expect(analysis.estimatedCycles).toBeGreaterThan(6);
	});

	test("classifies drifting unsteady signal as unconverged and flat signal as converged", () => {
		const n = 200;
		const time = new Float64Array(n);
		const clDrift = new Float64Array(n);
		const cdDrift = new Float64Array(n);
		const cmFlat = new Float64Array(n);
		const clFlat = new Float64Array(n);
		const cdFlat = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			time[i] = (i + 1) * 0.001;
			clDrift[i] = 0.2 + 0.005 * i;
			cdDrift[i] = 0.05 + 0.001 * i;
			clFlat[i] = 0.55;
			cdFlat[i] = 0.012;
			cmFlat[i] = -0.03;
		}
		const drifting = analyzeUnsteadyForceSeries(time, clDrift, cdDrift, cmFlat, {
			chord: 1,
			speed: 50,
			completed: true,
		});
		expect(drifting.classification).toBe("unconverged");
		expect(drifting.reasons.join(" ")).toContain("stationarity");

		const settled = analyzeUnsteadyForceSeries(time, clFlat, cdFlat, cmFlat, {
			chord: 1,
			speed: 50,
			completed: true,
		});
		expect(settled.classification).toBe("converged");
	});

	test("derives sensible default unsteady physical time controls", () => {
		const controls = computeUnsteadyTimeControls(50, 1.0, 2000);
		expect(controls.convectiveTimeUnits).toBeCloseTo(10, 10);
		expect(controls.physicalTimeSeconds).toBeCloseTo(0.2, 10);
		expect(controls.deltaT).toBeCloseTo(1e-4, 12);
	});
});

describe("OpenFOAM & SU2 v2.0 case generation and parsing", () => {
	const cases: { preset: CfdPresetId; mach: number; extra?: Record<string, unknown> }[] = [
		{ preset: "compressible-steady", mach: 0.73 },
		{ preset: "low-re-transition", mach: 0.12, extra: { transition: { ncrit: 6 } } },
		{ preset: "unsteady-separated", mach: 0.15, extra: { physicalTimeSeconds: 0.25 } },
	];

	test.each(cases)("renders complete deterministic OpenFOAM dicts for $preset (Foundation & OpenCFD)", ({ preset, mach, extra }) => {
		const req = createCfdRequest({
			geometry: sampleGeometry,
			alpha: 8,
			reynolds: 500_000,
			mach,
			preset,
			mesh: "coarse",
			backend: "openfoam",
			iterations: 500,
			...extra,
		});
		for (const family of ["foundation", "opencfd"] as const) {
			const def = createOpenFOAMCaseDefinition(req, family);
			const rendered = renderOpenFOAMCase(def);
			expect(rendered.configDigest).toMatch(/^[a-f0-9]{64}$/);
			expect(rendered.files.length).toBeGreaterThanOrEqual(9);
			for (const file of rendered.files) {
				expect(file.text).not.toContain("{{");
				expect(file.text).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/);
				expect(file.text.endsWith("\n")).toBe(true);
			}
			const controlDict = rendered.files.find((f) => f.path === "system/controlDict")!.text;
			const fvSchemes = rendered.files.find((f) => f.path === "system/fvSchemes")!.text;
			expect(fvSchemes).toContain(family === "foundation" ? "nCorrectors -1" : "exactDistance");
			if (preset === "compressible-steady") {
				expect(controlDict).toContain(family === "foundation" ? "solver          fluid;" : "application     rhoSimpleFoam;");
				expect(controlDict).toContain("pInf");
				expect(def.usePotentialInit).toBe(false);
			} else if (preset === "low-re-transition") {
				expect(rendered.files.some((f) => f.path === "0/gammaInt")).toBe(true);
				expect(rendered.files.some((f) => f.path === "0/ReThetat")).toBe(true);
				expect(def.transitionModel).toBe("LangtryMenter-gamma-ReThetat");
			} else if (preset === "unsteady-separated") {
				expect(controlDict).toContain("endTime         0.25;");
				expect(controlDict).toContain("deltaT          0.0005;");
				expect(fvSchemes).toContain("default Euler;");
			}
		}
	});

	test.each(cases)("renders valid typed SU2 configs for $preset", ({ preset, mach, extra }) => {
		const req = createCfdRequest({
			geometry: sampleGeometry,
			alpha: 4,
			reynolds: 1_000_000,
			mach,
			preset,
			mesh: "coarse",
			backend: "su2",
			iterations: 400,
			...extra,
		});
		const cfg = createSu2Config(req);
		const text = renderSu2Config(cfg);
		expect(text).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/);
		expect(text.endsWith("\n")).toBe(true);
		const keys = text.trimEnd().split("\n").map((l) => l.split("=")[0]);
		expect(new Set(keys).size).toBe(keys.length);
		if (preset === "compressible-steady") {
			expect(text).toContain("SOLVER= RANS\n");
			expect(text).toContain("CONV_NUM_METHOD_FLOW= ROE\n");
			expect(text).toContain("MACH_NUMBER= 0.73\n");
			expect(text).toContain("RMS_DENSITY");
		} else if (preset === "low-re-transition") {
			expect(text).toContain("KIND_TURB_MODEL= SST\n");
			expect(text).toContain("KIND_TRANS_MODEL= LM\n");
			expect(text).toContain("FREESTREAM_TURBULENCEINTENSITY=");
			expect(text).toContain("RMS_INTERMITTENCY");
		} else if (preset === "unsteady-separated") {
			expect(text).toContain("TIME_DOMAIN= YES\n");
			expect(text).toContain("TIME_MARCHING= DUAL_TIME_STEPPING-2ND_ORDER\n");
			expect(text).toContain("TIME_STEP= 0.000625\n");
			expect(text).toContain("TIME_ITER= 400\n");
		}
	});

	test("parses SU2 compressible and transition regime CSV histories with zero allocations", () => {
		const compCsv = [
			'"Inner_Iter","CL","CD","CMy","rms[Rho]","rms[RhoU]","rms[RhoV]","rms[RhoW]","rms[RhoE]","rms[nu]"',
			"0,0.45,0.014,-0.02,-6.1,-6.2,-6.3,-6.4,-6.5,-6.6",
			"1,0.46,0.013,-0.02,-7.1,-7.2,-7.3,-7.4,-7.5,-7.6",
		].join("\n");
		const comp = parseSu2RegimeHistory(new TextEncoder().encode(compCsv), SU2_COMPRESSIBLE_RESIDUAL_IDS);
		expect(comp.count).toBe(2);
		expect(comp.residuals.rho[1]).toBe(-7.1);
		expect(comp.residuals.e[1]).toBe(-7.5);

		const transCsv = [
			'"Inner_Iter","CL","CD","CMy","rms[P]","rms[U]","rms[V]","rms[W]","rms[k]","rms[w]","rms[Gamma]","rms[ReTheta]"',
			"0,0.40,0.009,-0.01,-6.0,-6.0,-6.0,-6.0,-6.0,-6.0,-6.0,-6.0",
		].join("\n");
		const trans = parseSu2RegimeHistory(new TextEncoder().encode(transCsv), SU2_TRANSITION_RESIDUAL_IDS);
		expect(trans.count).toBe(1);
		expect(trans.residuals.gammaInt[0]).toBe(-6.0);
		expect(trans.residuals.ReThetat[0]).toBe(-6.0);
	});

	test("parses OpenFOAM raw scalar and vector wall surfaces", () => {
		const rawVec = [
			"# x y z wallShearStress_x wallShearStress_y wallShearStress_z",
			"0.1 0.0 0.04 -0.02 0.0 -0.001",
			"0.5 0.0 -0.05 (-0.01 0.0 0.002)",
		].join("\n");
		const parsed = parseOpenFoamRawSurface(rawVec);
		expect(parsed.count).toBe(2);
		expect(parsed.isVector).toBe(true);
		expect(parsed.x[0]).toBeCloseTo(0.1);
		expect(parsed.z[1]).toBeCloseTo(-0.05);
		expect(parsed.v0[0]).toBeCloseTo(-0.02);
		expect(parsed.v2[1]).toBeCloseTo(0.002);
	});
});

describe("end-to-end backend execution & result-store persistence for v2.0 regimes", () => {
	let home = "";

	beforeEach(() => {
		home = mkdtempSync(join(tmpdir(), "aerotui-v2-regimes-"));
		process.env.AEROTUI_HOME = home;
	});

	afterEach(() => {
		delete process.env.AEROTUI_HOME;
		if (home) rmSync(home, { recursive: true, force: true });
	});

	const ofCap: CfdCapabilityReport = {
		backend: "openfoam",
		detected: true,
		available: true,
		distributionFamily: "foundation",
		version: "14",
		executablePaths: {
			foamRun: "/opt/OpenFOAM/bin/foamRun",
			gmshToFoam: "/opt/OpenFOAM/bin/gmshToFoam",
			checkMesh: "/opt/OpenFOAM/bin/checkMesh",
			foamToVTK: "/opt/OpenFOAM/bin/foamToVTK",
		},
		solverFamilies: ["incompressibleFluid"],
		turbulenceModels: ["SpalartAllmaras"],
		transitionModels: [],
		meshUtilities: ["gmshToFoam", "checkMesh"],
		fieldConverters: ["foamToVTK"],
		platform: "linux",
		architecture: "x64",
		// Even if low-speed-steady were qualified, v2.0 regimes MUST stay diagnostic-only.
		support: "qualified",
		testedVersionRange: "14",
		supportManifestRevision: "test-rev",
		unsupportedReasons: [],
		activationScript: "/opt/OpenFOAM/etc/bashrc",
	};

	const fakeMeshRunner = async (command: RunCommandTreeArgvOptions): Promise<RunCommandTreeResult> => {
		if (command.args.some((a) => a.endsWith("gmshToFoam"))) {
			const polyMesh = join(command.cwd!, "constant", "polyMesh");
			mkdirSync(polyMesh, { recursive: true });
			writeFileSync(
				join(polyMesh, "boundary"),
				[...Array(16).fill("header"), "4", "(", "farfield", "{", "    type patch;", "}", "airfoil-wall", "{", "    type patch;", "}", "front", "{", "    type patch;", "}", "back", "{", "    type patch;", "}", ")", ""].join("\n"),
			);
			for (const name of ["faces", "neighbour", "owner", "points"]) writeFileSync(join(polyMesh, name), `${name}\n`);
			return commandOk();
		}
		if (command.args.some((a) => a.endsWith("checkMesh"))) {
			return commandOk("cells: 16800\nMesh non-orthogonality Max: 27.6 average: 4\nMax skewness = 1.2 OK.\nMesh OK.\n");
		}
		return commandOk();
	};

	test("OpenFOAM unsteady-separated returns periodic time-averaged result and persists cleanly", async () => {
		const backend = createOpenFOAMBackend({
			gmshRun: fakeMeshRunner,
			solverRun: async (command) => {
				const cwd = command.cwd!;
				const forceDir = join(cwd, "postProcessing", "forceCoefficients", "0");
				mkdirSync(forceDir, { recursive: true });
				const dt = 0.002;
				const n = 200;
				const rows = ["# Time Cd Cs Cl CmRoll CmPitch CmYaw"];
				for (let i = 1; i <= n; i++) {
					const t = i * dt;
					const cl = 1.15 + 0.18 * Math.sin(2 * Math.PI * 15 * t);
					const cd = 0.22 + 0.03 * Math.sin(4 * Math.PI * 15 * t);
					rows.push(`${t.toFixed(6)} ${cd.toFixed(6)} 0 ${cl.toFixed(6)} 0 -0.08 0`);
				}
				writeFileSync(join(forceDir, "coefficient.dat"), `${rows.join("\n")}\n`);
				const yDir = join(cwd, "postProcessing", "yPlus", "0");
				mkdirSync(yDir, { recursive: true });
				writeFileSync(join(yDir, "yPlus.dat"), `# Time patch min max average\n${(n * dt).toFixed(6)} airfoil-wall 0.05 0.65 0.25\n`);
				command.onOutput?.(`Time = ${(n * dt).toFixed(6)}\nSolving for p, Initial residual = 1e-7, Final residual = 1e-9\nSolving for Ux, Initial residual = 1e-7, Final residual = 1e-9\nSolving for nuTilda, Initial residual = 1e-7, Final residual = 1e-9\n`);
				return commandOk();
			},
		});
		const req = createCfdRequest({
			geometry: sampleGeometry,
			alpha: 18,
			reynolds: 200_000,
			mach: 0.15,
			preset: "unsteady-separated",
			mesh: "coarse",
			backend: "openfoam",
			iterations: 200,
			physicalTimeSeconds: 0.4,
			fieldExport: { surface: false, volume: false, fields: [] },
		});
		const prepared = await backend.prepare(req, ofCap);
		const result = await backend.execute(prepared);
		expect(result.convergence.state).toBe("periodic");
		expect(result.support).toBe("diagnostic-only");
		expect(result.CL).toBeCloseTo(1.15, 1);
		expect(result.CD).toBeCloseTo(0.22, 2);
		expect(result.provenance.physicalContract).toBe("openfoam-inc-urans-sa-unsteady-separated-v1");

		const store = createCfdResultStore(join(home, "results"));
		const saved = await store.save(result);
		const loaded = await store.read(saved.id);
		expect(loaded.summary.convergence.state).toBe("periodic");
		expect(loaded.summary.provenance.preset).toBe("unsteady-separated");
	});

	test("OpenFOAM low-re-transition extracts top/bottom transitions from raw wallShearStress", async () => {
		const backend = createOpenFOAMBackend({
			gmshRun: fakeMeshRunner,
			solverRun: async (command) => {
				const cwd = command.cwd!;
				const forceDir = join(cwd, "postProcessing", "forceCoefficients", "0");
				mkdirSync(forceDir, { recursive: true });
				const rows = ["# Time Cd Cs Cl CmRoll CmPitch CmYaw"];
				for (let i = 1; i <= 150; i++) rows.push(`${i} 0.0085 0 0.42 0 -0.02 0`);
				writeFileSync(join(forceDir, "coefficient.dat"), `${rows.join("\n")}\n`);
				const yDir = join(cwd, "postProcessing", "yPlus", "0");
				mkdirSync(yDir, { recursive: true });
				writeFileSync(join(yDir, "yPlus.dat"), "# Time patch min max average\n150 airfoil-wall 0.05 0.4 0.15\n");

				// Write synthetic raw wallShearStress showing transition at x/c ~ 0.35 (upper) & 0.60 (lower)
				const wallDir = join(cwd, "postProcessing", "wallTransition", "150");
				mkdirSync(wallDir, { recursive: true });
				const speed = 0.12 * 340.294;
				const q = 0.5 * speed * speed;
				const rawLines = ["# x y z wx wy wz"];
				for (let i = 0; i < 60; i++) {
					const xc = (i + 0.5) / 60;
					const lam = 0.0007 / Math.sqrt(Math.max(xc, 0.02));
					const cfUp = lam + 0.0045 / (1 + Math.exp(-(xc - 0.35) / 0.015));
					const cfLo = lam + 0.0042 / (1 + Math.exp(-(xc - 0.60) / 0.015));
					rawLines.push(`${xc.toFixed(5)} 0.0 ${(0.06 * Math.sin(Math.PI * xc)).toFixed(5)} ${(-cfUp * q).toFixed(6)} 0 0`);
					rawLines.push(`${xc.toFixed(5)} 0.0 ${(-0.06 * Math.sin(Math.PI * xc)).toFixed(5)} ${(-cfLo * q).toFixed(6)} 0 0`);
				}
				writeFileSync(join(wallDir, "airfoilWall.raw"), `${rawLines.join("\n")}\n`);
				command.onOutput?.(
					"Time = 150\n"
					+ "Solving for p, Initial residual = 1e-7, Final residual = 1e-9\n"
					+ "Solving for Ux, Initial residual = 1e-7, Final residual = 1e-9\n"
					+ "Solving for k, Initial residual = 1e-7, Final residual = 1e-9\n"
					+ "Solving for omega, Initial residual = 1e-7, Final residual = 1e-9\n"
					+ "Solving for gammaInt, Initial residual = 1e-7, Final residual = 1e-9\n"
					+ "Solving for ReThetat, Initial residual = 1e-7, Final residual = 1e-9\n",
				);
				return commandOk();
			},
		});
		const req = createCfdRequest({
			geometry: sampleGeometry,
			alpha: 2,
			reynolds: 300_000,
			mach: 0.12,
			preset: "low-re-transition",
			mesh: "coarse",
			backend: "openfoam",
			iterations: 150,
			transition: { ncrit: 7 },
			fieldExport: { surface: false, volume: false, fields: [] },
		});
		const result = await backend.execute(await backend.prepare(req, ofCap));
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.topTransition).toBeGreaterThan(0.30);
		expect(result.topTransition).toBeLessThan(0.42);
		expect(result.bottomTransition).toBeGreaterThan(0.55);
		expect(result.bottomTransition).toBeLessThan(0.67);
		expect(result.provenance.model?.transitionModel).toBe("LangtryMenter-gamma-ReThetat");
	});

	test("SU2 compressible-steady backend executes, validates, and remains diagnostic-only", async () => {
		const su2Cap: CfdCapabilityReport = {
			backend: "su2",
			detected: true,
			available: true,
			distributionFamily: "su2",
			version: "8.5.0",
			executablePaths: { SU2_CFD: "/opt/su2/bin/SU2_CFD", gmsh: "/usr/bin/gmsh" },
			solverFamilies: [],
			turbulenceModels: [],
			transitionModels: [],
			meshUtilities: [],
			fieldConverters: [],
			platform: "linux",
			architecture: "x64",
			support: "qualified",
			testedVersionRange: "8.5.0",
			supportManifestRevision: "test-rev",
			unsupportedReasons: [],
		};
		const validSu2Mesh = [
			"NDIME= 3",
			"NELEM= 1",
			"12 0 1 2 3 4 5 6 7 0",
			"NPOIN= 8",
			"0 0 0 0", "1 0 0 1", "1 1 0 2", "0 1 0 3",
			"0 0 1 4", "1 0 1 5", "1 1 1 6", "0 1 1 7",
			"NMARK= 4",
			"MARKER_TAG= farfield", "MARKER_ELEMS= 1", "9 0 1 5 4",
			"MARKER_TAG= airfoil-wall", "MARKER_ELEMS= 1", "9 3 2 6 7",
			"MARKER_TAG= front", "MARKER_ELEMS= 1", "9 0 1 2 3",
			"MARKER_TAG= back", "MARKER_ELEMS= 1", "9 4 5 6 7",
			"",
		].join("\n");
		const backend = createSu2Backend({
			gmshRun: async (cmd) => {
				const outIdx = cmd.args.indexOf("-o");
				if (outIdx >= 0) writeFileSync(cmd.args[outIdx + 1], validSu2Mesh);
				return commandOk();
			},
			solverRun: async (cmd) => {
				const cwd = cmd.cwd!;
				expect(cmd.args[1]).toBe("compressible-steady.cfg");
				expect(readFileSync(join(cwd, "compressible-steady.cfg"), "utf8")).toContain("SOLVER= RANS\n");
				const rows = ['"Inner_Iter","CL","CD","CMy","rms[Rho]","rms[RhoU]","rms[RhoV]","rms[RhoW]","rms[RhoE]","rms[nu]"'];
				for (let i = 0; i < 120; i++) rows.push(`${i},0.78,0.0165,-0.04,-6.5,-6.5,-6.5,-6.5,-6.5,-6.5`);
				writeFileSync(join(cwd, "history.csv"), `${rows.join("\n")}\n`);
				writeFileSync(join(cwd, "restart_flow.dat"), "restart");
				writeFileSync(
					join(cwd, "surface_flow.csv"),
					'"x","y","z","Pressure_Coefficient","Y_Plus"\n0.1,0,0.05,-0.8,0.3\n0.5,0,0.05,-1.1,0.4\n0.6,0,0.05,-0.2,0.4\n0.9,0,0.02,0.1,0.3\n',
				);
				return commandOk();
			},
		});
		const req = createCfdRequest({
			geometry: sampleGeometry,
			alpha: 2.5,
			reynolds: 6_500_000,
			mach: 0.73,
			preset: "compressible-steady",
			mesh: "coarse",
			backend: "su2",
			iterations: 120,
			fieldExport: { surface: false, volume: false, fields: [] },
		});
		const result = await backend.execute(await backend.prepare(req, su2Cap));
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.provenance.physicalContract).toBe("su2-comp-rans-sa-compressible-steady-v1");
		expect(result.CL).toBeCloseTo(0.78, 4);
	});
});
