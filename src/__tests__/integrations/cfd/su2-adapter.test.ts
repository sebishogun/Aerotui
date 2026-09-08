import { cfdWindReferenceConvention } from "../../../integrations/cfd/reference";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	createSu2Backend,
	SU2_CONFIG_FILENAME,
	su2Backend,
} from "../../../integrations/cfd/backends/su2";
import type {
	CfdBackend,
	CfdCapabilityReport,
} from "../../../integrations/cfd/backend";
import { CASE_MARKER_FILE } from "../../../integrations/cfd/case-store";
import type { CfdArgvRunner } from "../../../integrations/cfd/mesh/types";
import type { GeneratedGmshMesh, MeshConversionMetadata } from "../../../integrations/cfd/mesh/types";
import { prepareCfdMeshPreview } from "../../../integrations/cfd/mesh/prepare-preview";
import { runCfd } from "../../../integrations/cfd/orchestrator";
import {
	clearCfdBackendsForTests,
	getCfdBackend,
	listCfdBackends,
	registerBuiltInCfdBackends,
	registerCfdBackend,
} from "../../../integrations/cfd/registry";
import {
	parseSu2Surface,
	type Su2SurfaceParseOptions,
} from "../../../integrations/cfd/su2/surface-parser";
import { SU2_LOW_SPEED_STEADY_PRESET } from "../../../integrations/cfd/su2/presets";
import { createSu2LowSpeedConfig } from "../../../integrations/cfd/su2/config";
import { activateSu2Setup, planSu2Setup } from "../../../integrations/cfd/su2/setup";
import { probeSu2Capabilities } from "../../../integrations/cfd/su2/discovery";
import {
	createCfdRequest,
	type CfdRequest,
	type CfdRequestInput,
} from "../../../integrations/cfd/types";
import type {
	RunCommandTreeArgvOptions,
	RunCommandTreeResult,
} from "../../../integrations/process-runner";

const encoder = new TextEncoder();
const validMesh = readFileSync(new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url));
const invalidMesh = readFileSync(new URL("../../fixtures/cfd/gmsh/invalid.msh", import.meta.url));
const missingMarkerMesh = encoder.encode(
	validMesh
		.toString("utf8")
		.replace('2 4 "back"\n', "")
		.replace("$PhysicalNames\n5", "$PhysicalNames\n4"),
);

const validSu2Mesh = [
	"NDIME= 3",
	"NELEM= 1",
	"13 0 1 2 3 4 5 0",
	"NPOIN= 6",
	"NMARK= 4",
	"MARKER_TAG= farfield",
	"MARKER_ELEMS= 1",
	"MARKER_TAG= airfoil-wall",
	"MARKER_ELEMS= 1",
	"MARKER_TAG= front",
	"MARKER_ELEMS= 1",
	"MARKER_TAG= back",
	"MARKER_ELEMS= 1",
	"",
].join("\n");

const convergedHistory = [
	'"Inner_Iter","rms[P]","rms[U]","rms[V]","rms[W]","rms[nu]","CL","CD","CMy"',
	"1,-6,-6.1,-6.2,-6.3,-6.4,0.4500,0.00820,-0.02000",
	"2,-7,-7.1,-7.2,-7.3,-7.4,0.4501,0.00821,-0.02005",
	"",
].join("\n");

const unconvergedHistory = [
	'"Inner_Iter","rms[P]","rms[U]","rms[V]","rms[W]","rms[nu]","CL","CD","CMy"',
	"0,-2,-2.1,-2.2,-2.3,-2.4,0.40,0.010,-0.01",
	"20,-2,-2.1,-2.2,-2.3,-2.4,0.55,0.020,-0.04",
	"",
].join("\n");

const validSurface = [
	'"PointID","x","y","z","Pressure_Coefficient","Y_Plus","Ignored"',
	"10,1,0,0,0.12,0.5,unused",
	"11,0,0,0,-0.31,1.5,unused",
	"",
].join("\n");

const baseInput: CfdRequestInput = {
	geometry: {
		name: "NACA 0012",
		x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
		y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
	},
	alpha: 5,
	reynolds: 6_000_000,
	mach: 0.15,
	preset: "low-speed-steady",
	mesh: "medium",
	backend: "su2",
	iterations: 2500,
	convergence: {
		minimumSamples: 2,
		windowSamples: 2,
		residualLimits: { p: 1e-5, U: 1e-5 },
		maximumWindowSpan: { CL: 1e-3, CD: 1e-4, CM: 1e-3 },
	},
	output: { sampleEvery: 1, maximumSamples: 10 },
	fieldExport: { surface: true, volume: true, fields: ["p", "U", "nuTilda"] },
};

let home = "";

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "aerotui-su2-adapter-"));
	process.env.AEROTUI_HOME = home;
	clearCfdBackendsForTests();
});

afterEach(() => {
	clearCfdBackendsForTests();
	delete process.env.AEROTUI_HOME;
	if (home) rmSync(home, { recursive: true, force: true });
});

function commandResult(overrides: Partial<RunCommandTreeResult> = {}): RunCommandTreeResult {
	const stdout = overrides.stdout ?? "";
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
		...overrides,
	};
}

function su2Capability(
	overrides: Partial<CfdCapabilityReport> = {},
): CfdCapabilityReport {
	return {
		backend: "su2",
		detected: true,
		available: true,
		distributionFamily: "su2",
		version: "8.5.0",
		executablePaths: { SU2_CFD: "/opt/SU2 8.5/bin/SU2_CFD" },
		solverFamilies: ["INC_RANS"],
		turbulenceModels: ["SA"],
		transitionModels: [],
		meshUtilities: ["gmsh"],
		fieldConverters: ["SURFACE_CSV", "PARAVIEW"],
		platform: "linux",
		architecture: "x64",
		support: "qualified",
		testedVersionRange: "8.5.0",
		supportManifestRevision: "reviewed-test-manifest",
		unsupportedReasons: [],
		...overrides,
	};
}

function request(overrides: Partial<CfdRequestInput> = {}): CfdRequest {
	return createCfdRequest({ ...baseInput, ...overrides });
}

interface FakeGmshOptions {
	readonly sourceMesh?: Uint8Array;
	readonly convertedMesh?: string;
	readonly conversionResult?: RunCommandTreeResult;
}

function scaledFixture(mesh: Uint8Array, script: string): string {
	const span = Number(script.match(/^span = ([^;]+);/m)?.[1]);
	if (!Number.isFinite(span) || span <= 0) throw new Error("fixture requires a physical span");
	const scale = span / 0.1;
	return new TextDecoder().decode(mesh).replace(/(\$Nodes\n\d+\n)([\s\S]*?)(\$EndNodes)/, (_, head, nodes: string, tail) => {
		const scaled = nodes.trimEnd().split("\n").map((row) => {
			const [id, ...coordinates] = row.trim().split(/\s+/).map(Number);
			return [id, ...coordinates.map((value) => value * scale)].join(" ");
		});
		return head + scaled.join("\n") + "\n" + tail;
	});
}

function fakeGmsh(
	calls: RunCommandTreeArgvOptions[],
	options: FakeGmshOptions = {},
): CfdArgvRunner {
	return async (command) => {
		calls.push(command);
		if (command.args.includes("--version")) return commandResult({ stdout: "4.15.2\n" });
		if (command.args.includes("-3")) {
			const outputPath = command.args[command.args.indexOf("-o") + 1];
			writeFileSync(outputPath, options.sourceMesh ?? scaledFixture(validMesh, readFileSync(command.args[1], "utf8")));
			return commandResult();
		}
		if (command.args.includes("-save")) {
			if (options.conversionResult) return options.conversionResult;
			const outputPath = command.args[command.args.indexOf("-o") + 1];
			writeFileSync(outputPath, options.convertedMesh ?? validSu2Mesh);
			return commandResult();
		}
		throw new Error(`unexpected Gmsh argv: ${command.args.join(" ")}`);
	};
}

interface FakeSolverOptions {
	readonly result?: RunCommandTreeResult;
	readonly writeDefaultOutputs?: boolean;
	readonly history?: string | null;
	readonly surface?: string | null;
	readonly restart?: string | null;
	readonly volume?: string | null;
	readonly outputChunks?: readonly string[];
}

function fakeSolver(
	calls: RunCommandTreeArgvOptions[],
	options: FakeSolverOptions = {},
): CfdArgvRunner {
	return async (command) => {
		calls.push(command);
		for (const chunk of options.outputChunks ?? []) command.onOutput?.(chunk);
		const writeDefaults = options.writeDefaultOutputs ?? true;
		const history = options.history === undefined
			? writeDefaults ? convergedHistory : null
			: options.history;
		const surface = options.surface === undefined
			? writeDefaults ? validSurface : null
			: options.surface;
		const restart = options.restart === undefined
			? writeDefaults ? "restart" : null
			: options.restart;
		const volume = options.volume === undefined
			? writeDefaults ? "volume" : null
			: options.volume;
		if (!command.cwd) throw new Error("SU2 command omitted cwd");
		if (history !== null) writeFileSync(join(command.cwd, "history.csv"), history);
		if (surface !== null) writeFileSync(join(command.cwd, "surface_flow.csv"), surface);
		if (restart !== null) writeFileSync(join(command.cwd, "restart_flow.dat"), restart);
		if (volume !== null) writeFileSync(join(command.cwd, "flow.vtu"), volume);
		return options.result ?? commandResult();
	};
}

interface BackendFixtureOptions {
	readonly gmsh?: FakeGmshOptions;
	readonly solver?: FakeSolverOptions;
	readonly capability?: CfdCapabilityReport;
	readonly solverTimeoutMs?: number;
	readonly now?: () => Date;
}

function backendFixture(options: BackendFixtureOptions = {}) {
	const gmshCalls: RunCommandTreeArgvOptions[] = [];
	const solverCalls: RunCommandTreeArgvOptions[] = [];
	let tick = 0;
	const capability = options.capability ?? su2Capability();
	const backend = createSu2Backend({
		gmshRun: fakeGmsh(gmshCalls, options.gmsh),
		solverRun: fakeSolver(solverCalls, options.solver),
		probe: async () => capability,
		now: options.now ?? (() => new Date(Date.UTC(2026, 8, 2, 0, 0, tick++))),
		aerotuiVersion: "test-version",
		aerotuiCommit: "test-commit",
		solverTimeoutMs: options.solverTimeoutMs,
	});
	return { backend, capability, gmshCalls, solverCalls };
}

function managedCases(): string[] {
	const root = join(home, "cfd", "runs", "su2");
	try {
		return readdirSync(root).map((name) => join(root, name));
	} catch {
		return [];
	}
}

test("SU2 converts the exact inspected preview without invoking the mesher again", async () => {
	const fixture = backendFixture(), cfdRequest = request();
	const preview = await prepareCfdMeshPreview(cfdRequest, { executable: "gmsh", temporaryRoot: home, run: fakeGmsh([]) });
	try {
		const prepared = await fixture.backend.prepare(cfdRequest, fixture.capability, undefined, preview.source);
		const metadata = prepared.metadata as unknown as { generatedMesh: GeneratedGmshMesh; convertedMesh: MeshConversionMetadata };
		expect(fixture.gmshCalls.some(call => call.args.includes("-3"))).toBe(false);
		expect(fixture.gmshCalls.some(call => call.args.includes("su2"))).toBe(true);
		expect(metadata.generatedMesh.metadata.digest).toBe(preview.source.meshDigest);
		expect(metadata.convertedMesh.sourceMeshDigest).toBe(preview.source.meshDigest);
		expect(readFileSync(metadata.generatedMesh.meshPath)).toEqual(readFileSync(preview.files.meshPath));
		expect(metadata.generatedMesh.meshPath).not.toBe(preview.files.meshPath);
		expect(fixture.solverCalls).toEqual([]);
	} finally { await preview.release(); }
});

describe("SU2 surface parser", () => {
	test("parses official SU2 coordinate, Cp, and y-plus names into typed columns", () => {
		const surface = parseSu2Surface(encoder.encode(validSurface));

		expect(surface.count).toBe(2);
		expect(Array.from(surface.x)).toEqual([1, 0]);
		expect(Array.from(surface.y)).toEqual([0, 0]);
		expect(Array.from(surface.z)).toEqual([0, 0]);
		expect(Array.from(surface.pressureCoefficient)).toEqual([0.12, -0.31]);
		expect(Array.from(surface.yPlus)).toEqual([0.5, 1.5]);
		expect(surface.yPlusSummary).toEqual({ minimum: 0.5, maximum: 1.5, average: 1 });
		for (const column of [
			surface.x,
			surface.y,
			surface.z,
			surface.pressureCoefficient,
			surface.yPlus,
		]) {
			expect(column).toBeInstanceOf(Float64Array);
		}
		expect(Object.isFrozen(surface)).toBe(true);
	});

	test("accepts stable aliases and ignores unrelated non-numeric columns", () => {
		const bytes = encoder.encode(
			"X_COORD,Y_COORD,Z_COORD,CP,YPLUS,label\r\n1e0,+0,-0,1.2e-1,5e-1,wall\r\n",
		);
		const surface = parseSu2Surface(bytes);

		expect(surface.pressureCoefficient[0]).toBe(0.12);
		expect(surface.yPlus[0]).toBe(0.5);
	});

	test("keeps the y-plus average finite when valid large values would overflow a sum", () => {
		const surface = parseSu2Surface(
			encoder.encode(
				"x,y,z,Pressure_Coefficient,Y_Plus\n0,0,0,0,1e308\n1,0,0,0,1e308\n",
			),
		);

		expect(surface.yPlusSummary.average).toBe(surface.yPlus[0]);
		expect(Number.isFinite(surface.yPlusSummary.average)).toBe(true);
	});

	test("fails closed on missing, non-finite, negative y-plus, and bounded data", () => {
		const cases: readonly [Uint8Array, Su2SurfaceParseOptions][] = [
			[encoder.encode("x,y,z,Y_Plus\n1,0,0,1\n"), {}],
			[encoder.encode("x,y,z,Pressure_Coefficient,Y_Plus\n1,0,0,NaN,1\n"), {}],
			[encoder.encode("x,y,z,Pressure_Coefficient,Y_Plus\n1,0,0,0.1,-1\n"), {}],
			[encoder.encode(validSurface), { maximumRows: 1 }],
			[encoder.encode(validSurface), { maximumBytes: 16 }],
		];
		for (const [bytes, bounds] of cases) {
			expect(() => parseSu2Surface(bytes, bounds)).toThrow(/surface/i);
		}
	});
});

describe("SU2 neutral backend", () => {
	test("an existing backend uses the activated pair and refuses a later setup change", async () => {
		const meshCalls: RunCommandTreeArgvOptions[] = [], solverCalls: RunCommandTreeArgvOptions[] = [];
		const backend = createSu2Backend({ gmshRun: fakeGmsh(meshCalls), solverRun: fakeSolver(solverCalls) });
		const solver = join(home, "selected SU2"), gmsh = join(home, "selected Gmsh");
		for (const path of [solver, gmsh]) writeFileSync(path, "fixture executable", { mode: 0o700 });
		const verify = async () => ({ version: "8.5.0", iterations: 1, lastIteration: 0, CL: 0, CD: 0.1, CM: 0,
			residuals: { p: 0.1, U: 0.1, V: 0.1, W: 0.1, nuTilda: 0.1 }, surfacePoints: 20, maximumYPlus: 30 });
		const first = await planSu2Setup({ executable: solver, gmshExecutable: gmsh, dataDir: home });
		await activateSu2Setup(first, { approvedDigest: first.digest, verify });
		const capability = await probeSu2Capabilities({ run: async () => commandResult({ stdout: "SU2 v8.5.0\n" }) });
		const prepared = await backend.prepare(request({ mesh: "coarse" }), capability);
		expect(meshCalls.length).toBeGreaterThan(0);
		expect(meshCalls.every(call => call.args[0] === gmsh)).toBe(true);
		const second = await planSu2Setup({ executable: solver, gmshExecutable: gmsh, dataDir: home });
		await activateSu2Setup(second, { approvedDigest: second.digest, verify });
		await expect(backend.execute(prepared)).rejects.toThrow(/setup changed/);
		expect(solverCalls).toHaveLength(0);
	});
	test("prepares one owned case with validated shared mesh and immutable typed config metadata", async () => {
		const fixture = backendFixture();
		const cfdRequest = request({ chord: 2 });
		const prepared = await fixture.backend.prepare(cfdRequest, fixture.capability);

		expect(dirname(prepared.caseDir)).toBe(join(home, "cfd", "runs", "su2"));
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(true);
		expect(fixture.gmshCalls.map(({ args }) => args)).toEqual([
			["gmsh", "--version"],
			[
				"gmsh",
				join(prepared.caseDir, "airfoil.geo"),
				"-3",
				"-format",
				"msh2",
				"-o",
				join(prepared.caseDir, "airfoil.msh"),
				"-v",
				"2",
			],
			[
				"gmsh",
				join(prepared.caseDir, "airfoil.msh"),
				"-save",
				"-format",
				"su2",
				"-o",
				join(prepared.caseDir, "mesh.su2"),
				"-v",
				"2",
			],
		]);
		const config = readFileSync(join(prepared.caseDir, SU2_CONFIG_FILENAME), "utf8");
		expect(config).toContain("SOLVER= INC_RANS");
		expect(config).toContain("REF_AREA= 0.4");
		expect(readFileSync(join(prepared.caseDir, "airfoil.geo"), "utf8")).toContain("Point(1) = { 2, 0, 0, surfaceSize };");
		expect(config).toContain("MESH_FILENAME= mesh.su2");
		expect(config).toContain("MARKER_HEATFLUX= (airfoil-wall, 0)");
		expect(config).toContain("MARKER_FAR= (farfield)");
		expect(config).toContain("MARKER_SYM= (front, back)");
		expect(Object.isFrozen(prepared)).toBe(true);
		expect(Object.isFrozen(prepared.metadata)).toBe(true);
		expect(prepared.metadata).toMatchObject({
			configFilename: SU2_CONFIG_FILENAME,
			configDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
		});
	});

	test("executes literal argv, streams progress, parses outputs once, and maps complete provenance", async () => {
		const fixture = backendFixture({
			solverTimeoutMs: 123_456,
			solver: {
				outputChunks: [
					"| Inner_Iter | rms[P] | rms[nu] | CL | CD |\n| 1 | -6 | -6.4 | 0.45 | ",
					"0.0082 |\n| 2 | -7 | -7.4 | 0.4501 | 0.00821 |\n",
				],
			},
		});
		const events: { phase: string; progress?: number; message: string }[] = [];
		const cfdRequest = request();
		const prepared = await fixture.backend.prepare(cfdRequest, fixture.capability, (event) =>
			events.push(event),
		);
		const result = await fixture.backend.execute(prepared, (event) => events.push(event));

		expect(fixture.solverCalls).toHaveLength(1);
		expect(fixture.solverCalls[0]).toMatchObject({
			args: ["/opt/SU2 8.5/bin/SU2_CFD", SU2_CONFIG_FILENAME],
			cwd: prepared.caseDir,
			stdio: "pipe",
			stdin: "ignore",
			signal: cfdRequest.signal,
		});
		expect(fixture.solverCalls[0].timeout).toBe(123_456);
		expect(fixture.solverCalls[0].maxOutputBytes).toBeGreaterThan(0);
		expect(events.map(({ phase }) => phase)).toEqual([
			"preparing-geometry",
			"meshing",
			"launching",
			"iterating",
			"iterating",
			"postprocessing",
			"validating-result",
		]);
		expect(events.filter(({ progress }) => progress !== undefined)).toEqual([
			expect.objectContaining({ message: "SU2 iteration 1/2500", progress: 1 / 2500 }),
			expect.objectContaining({ message: "SU2 iteration 2/2500", progress: 2 / 2500 }),
		]);
		expect(result).toMatchObject({
			requestId: cfdRequest.id,
			backend: "su2",
			status: "completed",
			support: "diagnostic-only",
			CL: 0.4501,
			CD: 0.00821,
			CM: -0.02005,
			mesh: {
				cellCount: 1,
				dimensionality: "3d",
				generator: "Gmsh 4.15.2",
				physicalChord: 1,
				span: 0.1,
				firstCellHeight: 0.00025,
			},
			yPlus: { minimum: 0.5, maximum: 1.5, average: 1 },
		});
		expect(result.convergence.state).toBe("unconverged");
		expect(result.convergence.reasons).toContain("insufficient force samples: need 100, got 2");
		expect(Array.from(result.coefficientHistory.sample)).toEqual([1, 2]);
		expect(Array.from(result.coefficientHistory.CL)).toEqual([0.45, 0.4501]);
		expect(Array.from(result.residualHistory.fields.p)).toEqual([1e-6, 1e-7]);
		expect(result.artifacts.map(({ kind }) => kind)).toEqual([
			"log",
			"surface",
			"restart",
			"volume",
		]);
		expect(result.provenance).toMatchObject({
			aerotuiVersion: "test-version",
			aerotuiCommit: "test-commit",
			backend: "su2",
			backendFamily: "su2",
			backendVersion: "8.5.0",
			executable: "/opt/SU2 8.5/bin/SU2_CFD",
			preset: "low-speed-steady",
			physicalContract: "su2-inc-rans-sa-low-speed-steady-v2",
			model: {
				physicalModel: "constant-density-incompressible-rans",
				numericalModel: "steady-implicit-second-order",
				turbulenceModel: "SpalartAllmaras",
				wallTreatment: "wall-resolved-first-cell",
				solverFamily: "INC_RANS",
				spatialOrder: 2,
				referenceConvention: cfdWindReferenceConvention(5),
				convergence: createSu2LowSpeedConfig(cfdRequest).convergence.acceptance,
			},
			geometryDigest: cfdRequest.geometry.digest,
			conditions: { alpha: 5, reynolds: 6_000_000, mach: 0.15, actualMach: 0.15 },
			reference: cfdRequest.reference,
			command: ["/opt/SU2 8.5/bin/SU2_CFD", SU2_CONFIG_FILENAME],
			exitCode: 0,
			exitSignal: null,
			supportManifestRevision: "reviewed-test-manifest",
		});
		expect(result.provenance.configDigest).toMatch(/^[a-f0-9]{64}$/);
		expect(result.provenance.meshDigest).toMatch(/^[a-f0-9]{64}$/);
		expect(result.provenance.startedAt).toBe(prepared.preparedAt);
		expect("env" in result.provenance).toBe(false);
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test.each([
		{ name: "complete stable window", iterations: 100, nu: -7, drift: 0, state: "converged" },
		{ name: "premature solver stop", iterations: 200, nu: -7, drift: 0, state: "unconverged" },
		{ name: "unconverged SA omitted by request", iterations: 100, nu: -2, drift: 0, state: "unconverged" },
		{ name: "drifting force window", iterations: 100, nu: -7, drift: 0.001, state: "unconverged" },
		{ name: "tighter requested residual", iterations: 100, nu: -7, drift: 0, pressureLimit: 1e-9, state: "unconverged" },
		{ name: "unconverged velocity Y", iterations: 100, nu: -7, drift: 0, velocityY: -2, state: "unconverged" },
		{ name: "unconverged velocity Z", iterations: 100, nu: -7, drift: 0, velocityZ: -2, state: "unconverged" },
	])("applies the resolved acceptance to $name", async ({ iterations, nu, drift, pressureLimit, velocityY = -7, velocityZ = -7, state: expected }) => {
		const history = [convergedHistory.split("\n")[0], ...Array.from({ length: 100 }, (_, index) =>
			`${index},-7,-7,${velocityY},${velocityZ},${nu},${0.45 + index * drift},0.0082,-0.02`), ""].join("\n");
		const fixture = backendFixture({ solver: { history, surface: validSurface.replace("1.5", "1.0") } });
		const cfdRequest = request({ iterations, ...(pressureLimit ? { convergence: {
			...baseInput.convergence!, residualLimits: { p: pressureLimit, U: 1e-5 },
		} } : {}) });
		const result = await fixture.backend.execute(await fixture.backend.prepare(cfdRequest, fixture.capability));
		expect(result.status).toBe("completed");
		expect(result.convergence.state).toBe(expected);
		expect(result.convergence.forceWindowSamples).toBe(100);
		expect(result.support).toBe(expected === "converged" ? "qualified" : "diagnostic-only");
		expect(result.provenance.model?.convergence.residualLimits).toHaveProperty("nuTilda", 1e-5);
		if (iterations === 200) expect(result.convergence.reasons).toContain("unexpected final solver iteration: expected 199, got 99");
	});

	test.each([0.9, 1, 1.5])("measures final wall y+ %s even when surface export is disabled", async (maximum) => {
		const history = [convergedHistory.split("\n")[0], ...Array.from({ length: 100 }, (_, index) =>
			`${index},-7,-7,-7,-7,-7,0.45,0.0082,-0.02`), ""].join("\n");
		const fixture = backendFixture({ solver: { history, surface: validSurface.replace("1.5", String(maximum)) } });
		const cfdRequest = request({ iterations: 100, fieldExport: { surface: false, volume: false } });
		const result = await fixture.backend.execute(await fixture.backend.prepare(cfdRequest, fixture.capability));
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe(maximum <= 1 ? "qualified" : "diagnostic-only");
		expect(result.yPlus?.maximum).toBe(maximum);
		expect(result.wallResolution).toMatchObject({ state: maximum <= 1 ? "passed" : "failed", maximumYPlus: 1, measuredMaximumYPlus: maximum });
		expect(result.provenance.model?.wallResolution).toEqual({ maximumYPlus: 1 });
		expect(result.artifacts.some(({ kind }) => kind === "surface")).toBe(false);
		expect(result.artifacts).toContainEqual(expect.objectContaining({
			kind: "log", format: "su2-wall-y-plus", sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		}));
	});

	test.each([false, true])("rejects numbered wall evidence instead of choosing a possibly earlier measurement (canonical present: %s)", async (canonical) => {
		const fixture = backendFixture({ solver: { surface: canonical ? validSurface : null } });
		const prepared = await fixture.backend.prepare(request(), fixture.capability);
		writeFileSync(join(prepared.caseDir, "surface_flow_00001.csv"), validSurface);
		await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({ code: "malformed-output" });
	});

	test("rejects missing wall output even when optional surface export is disabled", async () => {
		const fixture = backendFixture({ solver: { surface: null } });
		const cfdRequest = request({ fieldExport: { surface: false, volume: false } });
		await expect(fixture.backend.execute(await fixture.backend.prepare(cfdRequest, fixture.capability)))
			.rejects.toMatchObject({ code: "field-conversion-failure" });
	});

	test("keeps completed, unconverged, and diagnostic support states separate", async () => {
		// Process completion alone is independent of both convergence and wall resolution.
		const fixture = backendFixture({ solver: { history: unconvergedHistory } });
		const prepared = await fixture.backend.prepare(
			request({ iterations: 25, output: { sampleEvery: 20, maximumSamples: 10 } }),
			fixture.capability,
		);
		const result = await fixture.backend.execute(prepared);

		expect(result.status).toBe("completed");
		expect(result.convergence.state).toBe("unconverged");
		expect(result.convergence.reasons).toContain("unconverged-completion");
		expect(result.support).toBe("diagnostic-only");
		expect(result.provenance.exitCode).toBe(0);
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test.each(["duplicate", "unordered", "gap"])("cannot qualify a %s iteration history", async (shape) => {
		const indices = Array.from({ length: 100 }, (_, index) => index);
		if (shape === "duplicate") indices[98] = 97;
		if (shape === "unordered") [indices[97], indices[98]] = [indices[98], indices[97]];
		if (shape === "gap") indices.splice(50, 1);
		const history = [convergedHistory.split("\n")[0], ...indices.map((index) =>
			`${index},-7,-7,-7,-7,-7,0.45,0.0082,-0.02`), ""].join("\n");
		const fixture = backendFixture({ solver: { history } });
		const result = await fixture.backend.execute(await fixture.backend.prepare(request({ iterations: 100 }), fixture.capability));
		expect(result.convergence.state).toBe("unconverged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.convergence.reasons).toContain("iteration history must contain every step from 0 through 99 exactly once in order");
	});

	test("does not hide force oscillations between sparse field/display samples", async () => {
		const history = [convergedHistory.split("\n")[0], ...Array.from({ length: 100 }, (_, index) =>
			`${index},-7,-7,-7,-7,-7,${index % 25 === 0 || index === 99 ? 0.45 : 0.50},0.0082,-0.02`), ""].join("\n");
		const fixture = backendFixture({ solver: { history } });
		const cfdRequest = request({ iterations: 100, output: { sampleEvery: 25, maximumSamples: 2 } });
		const result = await fixture.backend.execute(await fixture.backend.prepare(cfdRequest, fixture.capability));
		expect(result.coefficientHistory.sample).toHaveLength(2);
		expect(result.convergence.forceWindowSamples).toBe(100);
		expect(result.convergence.windowSpan.CL).toBeCloseTo(0.05, 12);
		expect(result.convergence.state).toBe("unconverged");
		expect(result.support).toBe("diagnostic-only");
	});

	test("returns a failed diagnostic result when a nonzero process leaves valid partial history", async () => {
		const fixture = backendFixture({
			solver: {
				writeDefaultOutputs: false,
				history: convergedHistory,
				result: commandResult({ success: false, code: 1, stderr: "linear solve stopped" }),
			},
		});
		const prepared = await fixture.backend.prepare(request(), fixture.capability);
		const result = await fixture.backend.execute(prepared);

		expect(result.status).toBe("failed");
		expect(result.convergence.state).toBe("unconverged");
		expect(result.convergence.reasons).toContain("process did not complete");
		expect(result.support).toBe("diagnostic-only");
		expect(result.CL).toBe(0.4501);
		expect(result.artifacts.map(({ kind }) => kind)).toEqual(["log"]);
		expect(result.provenance.exitCode).toBe(1);
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test("maps launch, dependency, timeout, cancellation, and divergence failures before settling cleanup", async () => {
		const cases: readonly [string, RunCommandTreeResult, string][] = [
			[
				"launch-failure",
				commandResult({
					success: false,
					code: null,
					spawnFailed: true,
					spawnErrorCode: "EACCES",
					error: "permission denied",
				}),
				"launch-failure",
			],
			[
				"missing-dependency",
				commandResult({
					success: false,
					code: null,
					spawnFailed: true,
					spawnErrorCode: "ENOENT",
					error: "not found",
				}),
				"missing-dependency",
			],
			[
				"timeout",
				commandResult({
					success: false,
					code: null,
					signal: "SIGKILL",
					timedOut: true,
					stderr: "Divergence detected before termination",
				}),
				"timeout",
			],
			[
				"cancellation",
				commandResult({ success: false, code: null, signal: "SIGTERM", cancelled: true }),
				"cancellation",
			],
			[
				"divergence",
				commandResult({ stderr: "Divergence detected in the linear solver" }),
				"divergence",
			],
		];
		for (const [, processResult, expectedCode] of cases) {
			const fixture = backendFixture({
				solver: { result: processResult, writeDefaultOutputs: false },
			});
			const prepared = await fixture.backend.prepare(request(), fixture.capability);
			await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({
				code: expectedCode,
				backend: "su2",
			});
			expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
		}
	});

	test("rejects non-finite mesh statistics as unverified mesh evidence, not solver divergence", async () => {
		// Exact table from the unchanged official SU2 8.5.0 binary (#340).
		const table = [
			"|           Mesh Quality Metric|        Minimum|        Maximum|",
			"|    Orthogonality Angle (deg.)|           -nan|           -nan|",
			"|     CV Face Area Aspect Ratio|        1.08154|        206.345|",
			"|           CV Sub-Volume Ratio|              1|        847.896|",
		].join("\n");
		for (const [metric, metricOutput] of [
			["Orthogonality Angle (deg.)", table],
			["Orthogonality Angle (deg.)", table.replaceAll("-nan", "NaN")],
			["Orthogonality Angle (deg.)", table.replaceAll("-nan", "+inf")],
			["Orthogonality Angle (deg.)", table.replaceAll("-nan", "1e309")],
			["CV Face Area Aspect Ratio", "| CV Face Area Aspect Ratio| 1.08154| Infinity|\r\n"],
			["CV Sub-Volume Ratio", "| CV Sub-Volume Ratio| NaN| 847.896|\n"],
		]) {
			for (const stream of ["stdout", "stderr"] as const) {
				const fixture = backendFixture({ solver: {
					result: commandResult({ [stream]: metricOutput }),
				} });
				const prepared = await fixture.backend.prepare(request(), fixture.capability);
				await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({
					code: "malformed-output", backend: "su2", retryable: false,
					message: expect.stringContaining("mesh quality is unverified"),
					details: { stage: "mesh-quality", metric },
				});
				expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
				// Finite solution files must not override invalid mesh evidence.
				expect(existsSync(join(prepared.caseDir, "history.csv"))).toBe(true);
			}
		}
	});

	test("finite mesh statistics do not bypass malformed solution validation", async () => {
		const fixture = backendFixture({ solver: {
			result: commandResult({ stdout: "| Orthogonality Angle (deg.)| 60.25| 90|\n" }),
			history: convergedHistory.replace("0.4500", "NaN"),
		} });
		const prepared = await fixture.backend.prepare(request(), fixture.capability);
		await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({
			code: "malformed-output", message: expect.stringContaining("non-finite numeric cell"),
		});
	});

	test("mesh statistics cannot hide actual solver divergence or interruption", async () => {
		const table = "|    Orthogonality Angle (deg.)| -nan| -nan|\n";
		for (const diagnostic of ["Divergence detected in the linear solver", "rms[P] = NaN",
			"Floating point exception", "| Orthogonality Angle (deg.)| -nan| -nan| Divergence detected"]) {
			const fixture = backendFixture({ solver: { result: commandResult({
				stdout: table, stderr: diagnostic,
			}) } });
			const prepared = await fixture.backend.prepare(request(), fixture.capability);
			await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({ code: "divergence" });
		}
		for (const [flag, code] of [["timedOut", "timeout"], ["cancelled", "cancellation"]] as const) {
			const fixture = backendFixture({ solver: { result: commandResult({
				success: false, code: null, [flag]: true, stdout: table,
			}) } });
			const prepared = await fixture.backend.prepare(request(), fixture.capability);
			await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({ code });
		}
	});

	test("rejects malformed history after the process completes and removes the activity marker", async () => {
		const fixture = backendFixture({
			solver: { history: "Inner_Iter,CL\n1,0.2\n" },
		});
		const prepared = await fixture.backend.prepare(request(), fixture.capability);

		await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({
			code: "malformed-output",
			backend: "su2",
		});
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test("rejects missing requested surface, volume, or restart outputs as conversion loss", async () => {
		for (const solver of [
			{ surface: null },
			{ volume: null },
			{ restart: null },
		] as const) {
			const fixture = backendFixture({ solver });
			const prepared = await fixture.backend.prepare(request(), fixture.capability);
			await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({
				code: "field-conversion-failure",
				backend: "su2",
			});
			expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
		}
	});

	test("rejects empty required restart or volume outputs as conversion loss", async () => {
		for (const solver of [{ restart: "" }, { volume: "" }] as const) {
			const fixture = backendFixture({ solver });
			const prepared = await fixture.backend.prepare(request(), fixture.capability);
			await expect(fixture.backend.execute(prepared)).rejects.toMatchObject({
				code: "field-conversion-failure",
				backend: "su2",
			});
			expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
		}
	});

	test("fails preparation for missing markers and invalid cells without launching SU2", async () => {
		for (const sourceMesh of [missingMarkerMesh, invalidMesh]) {
			const fixture = backendFixture({ gmsh: { sourceMesh } });
			await expect(fixture.backend.prepare(request(), fixture.capability)).rejects.toMatchObject({
				code: "invalid-mesh",
				backend: "su2",
			});
			expect(fixture.solverCalls).toHaveLength(0);
			const caseDir = managedCases().at(-1);
			expect(caseDir).toBeDefined();
			expect(existsSync(join(caseDir!, CASE_MARKER_FILE))).toBe(false);
			expect(existsSync(join(caseDir!, SU2_CONFIG_FILENAME))).toBe(false);
		}
	});

	test("preserves field-conversion failures and finishes preparation cleanup", async () => {
		const fixture = backendFixture({
			gmsh: {
				conversionResult: commandResult({ success: false, code: 2, stderr: "conversion failed" }),
			},
		});
		await expect(fixture.backend.prepare(request(), fixture.capability)).rejects.toMatchObject({
			code: "field-conversion-failure",
			backend: "su2",
		});
		expect(fixture.solverCalls).toHaveLength(0);
		const caseDir = managedCases()[0];
		expect(existsSync(join(caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test("guards marker cleanup when preparation timestamp capture fails", async () => {
		const fixture = backendFixture({
			now: () => {
				throw new Error("clock failed");
			},
		});
		const failure = await fixture.backend
			.prepare(request(), fixture.capability)
			.catch((error: unknown) => error);
		const caseDir = managedCases()[0];

		expect(caseDir).toBeDefined();
		expect(existsSync(join(caseDir, CASE_MARKER_FILE))).toBe(false);
		expect(failure).toMatchObject({ code: "launch-failure", backend: "su2" });
	});

	test("guards marker cleanup when execution timestamp capture fails", async () => {
		let clockCalls = 0;
		const fixture = backendFixture({
			now: () => {
				if (clockCalls++ === 0) return new Date(Date.UTC(2026, 8, 2));
				throw new Error("clock failed");
			},
		});
		const prepared = await fixture.backend.prepare(request(), fixture.capability);
		const failure = await fixture.backend.execute(prepared).catch((error: unknown) => error);

		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
		expect(failure).toMatchObject({ code: "malformed-output", backend: "su2" });
	});

	test("an ephemeral run removes only its case and returns no dead artifact paths", async () => {
		const fixture = backendFixture();
		const retained = await fixture.backend.prepare(request(), fixture.capability);
		await fixture.backend.execute(retained);
		expect(existsSync(retained.caseDir)).toBe(true);

		const ephemeral = await fixture.backend.prepare(
			request({ retention: { retainCase: false } }),
			fixture.capability,
		);
		const result = await fixture.backend.execute(ephemeral);

		expect(existsSync(retained.caseDir)).toBe(true);
		expect(existsSync(ephemeral.caseDir)).toBe(false);
		expect(result.artifacts).toEqual([]);
	});

	test("a later ephemeral request prunes an abandoned completed ephemeral case", async () => {
		const fixture = backendFixture();
		const abandoned = await fixture.backend.prepare(
			request({ retention: { retainCase: false } }),
			fixture.capability,
		);
		rmSync(join(abandoned.caseDir, CASE_MARKER_FILE));

		const replacement = await fixture.backend.prepare(
			request({ retention: { retainCase: false } }),
			fixture.capability,
		);

		expect(existsSync(abandoned.caseDir)).toBe(false);
		await fixture.backend.execute(replacement);
		expect(existsSync(replacement.caseDir)).toBe(false);
	});

	test("registers both built-ins without replacing explicit test backends", () => {
		registerBuiltInCfdBackends();
		expect(listCfdBackends().map(({ id }) => id)).toEqual(["openfoam", "su2"]);
		expect(getCfdBackend("su2")).toBe(su2Backend);

		clearCfdBackendsForTests();
		const fixture = backendFixture();
		registerCfdBackend(fixture.backend);
		registerBuiltInCfdBackends();
		expect(getCfdBackend("su2")).toBe(fixture.backend);
	});

	test("never invokes OpenFOAM after explicit SU2 execution fails", async () => {
		let openfoamCalls = 0;
		const openfoam: CfdBackend = {
			id: "openfoam",
			displayName: "OpenFOAM",
			async probe() {
				openfoamCalls++;
				return {
					...su2Capability(),
					backend: "openfoam",
					distributionFamily: "foundation",
					executablePaths: { foamRun: "/bin/foamRun" },
				};
			},
			validate() {
				openfoamCalls++;
				return { supported: true, reasons: [] };
			},
			async prepare(cfdRequest) {
				openfoamCalls++;
				return {
					backend: "openfoam",
					request: cfdRequest,
					caseDir: "/tmp/openfoam-must-not-run",
					preparedAt: "2026-09-02T00:00:00.000Z",
				};
			},
			async execute() {
				openfoamCalls++;
				throw new Error("OpenFOAM must not execute");
			},
		};
		const fixture = backendFixture({
			solver: {
				writeDefaultOutputs: false,
				result: commandResult({ success: false, code: 1, stderr: "Divergence detected" }),
			},
		});
		registerCfdBackend(openfoam);
		registerCfdBackend(fixture.backend);

		await expect(runCfd({ ...baseInput, backend: "su2" })).rejects.toMatchObject({
			code: "divergence",
			backend: "su2",
		});
		expect(openfoamCalls).toBe(0);
		const caseDir = managedCases()[0];
		expect(existsSync(join(caseDir, CASE_MARKER_FILE))).toBe(false);
	});
});
