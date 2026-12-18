import { cfdWindReferenceConvention } from "../../../integrations/cfd/reference";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	createOpenFOAMBackend,
	type OpenFOAMBackendDependencies,
} from "../../../integrations/cfd/backends/openfoam";
import type { CfdCapabilityReport } from "../../../integrations/cfd/backend";
import { CASE_MARKER_FILE } from "../../../integrations/cfd/case-store";
import type { CfdArgvRunner } from "../../../integrations/cfd/mesh/types";
import { CFD_MESH_PARAMETERS, type GeneratedGmshMesh, type MeshConversionMetadata } from "../../../integrations/cfd/mesh/types";
import { CGRID_GENERATOR_LABEL } from "../../../integrations/cfd/mesh/spec";
import { prepareCfdMeshPreview } from "../../../integrations/cfd/mesh/prepare-preview";
import type {
	OpenFOAMCapabilityProbeResult,
	OpenFOAMEnvironmentFacts,
} from "../../../integrations/cfd/openfoam/probe";
import { runOpenFOAMOwnedCapabilityProbe } from "../../../integrations/cfd/openfoam/probe";
import {
	createOpenFOAMLowSpeedCaseDefinition,
	renderOpenFOAMLowSpeedCase,
} from "../../../integrations/cfd/openfoam/case";
import { OPENFOAM_LOW_SPEED_STEADY_PRESET } from "../../../integrations/cfd/openfoam/presets";
import { SU2_LOW_SPEED_STEADY_PRESET } from "../../../integrations/cfd/su2/presets";
import { createCfdRequest } from "../../../integrations/cfd/types";
import type {
	RunCommandTreeArgvOptions,
	RunCommandTreeResult,
} from "../../../integrations/process-runner";

const validMesh = readFileSync(new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url));
let home = "";

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "aerotui-openfoam-owned-"));
	process.env.AEROTUI_HOME = home;
});

afterEach(() => {
	delete process.env.AEROTUI_HOME;
	if (home) rmSync(home, { recursive: true, force: true });
});

function commandResult(stdout = ""): RunCommandTreeResult {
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

function fakeOpenFOAMTools(calls: RunCommandTreeArgvOptions[]): CfdArgvRunner {
	return async (command) => {
		calls.push(command);
		if (command.args.includes("--version")) return commandResult("4.15.2\n");
		if (command.args.includes("-3")) {
			writeFileSync(command.args[command.args.indexOf("-o") + 1], scaledFixture(validMesh, readFileSync(command.args[1], "utf8")));
			return commandResult();
		}
		if (command.args.some((argument) => argument.endsWith("gmshToFoam"))) {
			if (!command.cwd) throw new Error("gmshToFoam omitted cwd");
			const polyMesh = join(command.cwd, "constant", "polyMesh");
			mkdirSync(polyMesh, { recursive: true });
			writeFileSync(
				join(polyMesh, "boundary"),
				[...Array(16).fill("header"), "4", "(", "farfield", "{", "    type patch;", "}", "airfoil-wall", "{", "    type patch;", "}", "front", "{", "    type patch;", "}", "back", "{", "    type patch;", "}", ")", ""].join("\n"),
			);
			for (const name of ["faces", "neighbour", "owner", "points"]) {
				writeFileSync(join(polyMesh, name), `${name}\n`);
			}
			return commandResult();
		}
		if (command.args.some((argument) => argument.endsWith("checkMesh"))) {
			return commandResult(
				"cells: 1\nMesh non-orthogonality Max: 32 average: 4\nMax skewness = 1.5 OK.\nMesh OK.\n",
			);
		}
		throw new Error(`unexpected OpenFOAM tool argv: ${command.args.join(" ")}`);
	};
}

function fakeOpenFOAMSolver(calls: RunCommandTreeArgvOptions[]): CfdArgvRunner {
	return async (command) => {
		calls.push(command);
		if (!command.cwd) throw new Error("OpenFOAM solver omitted cwd");
		const iterations = readFileSync(join(command.cwd, "system/controlDict"), "utf8").match(/endTime\s+(\d+);/)![1];
		if (command.args.some((argument) => argument.endsWith("foamToVTK"))) {
			const index = command.args.includes("-legacy") ? 0 : iterations;
			const vtkDirectory = join(command.cwd, "VTK");
			const surfaceDirectory = join(vtkDirectory, "airfoil-wall");
			mkdirSync(surfaceDirectory, { recursive: true });
			writeFileSync(join(vtkDirectory, `owned_${index}.vtk`), "volume vtk\n");
			writeFileSync(join(surfaceDirectory, `airfoil-wall_${index}.vtk`), "surface vtk\n");
			return commandResult();
		}
		const finalDirectory = join(command.cwd, iterations);
		mkdirSync(finalDirectory, { recursive: true });
		for (const field of ["p", "U", "nuTilda", "nut", "phi", "yPlus"]) {
			writeFileSync(join(finalDirectory, field), `final ${field}\n`);
		}
		const forceDirectory = join(
			command.cwd,
			"postProcessing",
			"forceCoefficients",
			"0",
		);
		mkdirSync(forceDirectory, { recursive: true });
		const rows = new Array<string>(2501);
		rows[0] = "# Time Cd Cs Cl CmRoll CmPitch CmYaw Cd(f) Cd(r)";
		for (let index = 1; index <= 2500; index++) {
			rows[index] = `${index} ${0.0082 + index / 25 * 1e-8} 0 ${0.45 + index / 25 * 1e-7} 0 ${-0.02 + index / 25 * 1e-7} 0 0 0`;
		}
		writeFileSync(join(forceDirectory, "coefficient.dat"), `${rows.join("\n")}\n`);
		const yPlusDirectory = join(command.cwd, "postProcessing", "yPlus", "0");
		mkdirSync(yPlusDirectory, { recursive: true });
		writeFileSync(join(yPlusDirectory, "yPlus.dat"), "# Time patch min max average\n2500 airfoil-wall 0.2 1.5 0.8\n");
		for (const chunk of [
			"Time = 2500\nSolving for p, Initial residual = 1e-7, Final residual = 1e-9\n",
			"Solving for Ux, Initial residual = 2e-7, Final residual = 1e-9\n",
			"Solving for Uy, Initial residual = 1e-7, Final residual = 1e-9\n",
			"Solving for Uz, Initial residual = 2e-7, Final residual = 1e-9\n",
			"Solving for nuTilda, Initial residual = 3e-7, Final residual = 1e-9\n",
			"y+ : min = 0.2, max = 1.5, average = 0.8\n",
		]) {
			command.onOutput?.(chunk);
		}
		return commandResult("sigFpe : Enabling floating point exception trapping (FOAM_SIGFPE).\n");
	};
}

function request(alpha = 0, retainCase = true) {
	return createCfdRequest({
		geometry: {
			name: '{{UNTRUSTED}}; system("touch injected")',
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
		},
		alpha,
		reynolds: 6_000_000,
		mach: 0.15,
		chord: 1.5,
		reference: { area: 2.25, momentCenter: [0.375, 0.1, -0.05] },
		preset: "low-speed-steady",
		mesh: "medium",
		backend: "openfoam",
		iterations: 2500,
		output: { sampleEvery: 25, maximumSamples: 10_000 },
		fieldExport: { surface: true, volume: true, fields: ["p", "U", "nuTilda"] },
		retention: { retainCase },
	});
}

function capability(
	family: "foundation" | "opencfd" = "foundation",
	overrides: Partial<CfdCapabilityReport> = {},
): CfdCapabilityReport {
	const foundation = family === "foundation";
	return {
		backend: "openfoam",
		detected: true,
		available: true,
		distributionFamily: family,
		version: foundation ? "13" : "2312",
		executablePaths: {
			[foundation ? "foamRun" : "simpleFoam"]: foundation
				? "/opt/OpenFOAM 13/bin/foamRun"
				: "/opt/OpenFOAM v2312/bin/simpleFoam",
			gmsh: "/opt/Gmsh 4.15/bin/gmsh",
			gmshToFoam: "/opt/OpenFOAM/bin/gmshToFoam",
			checkMesh: "/opt/OpenFOAM/bin/checkMesh",
			foamToVTK: "/opt/OpenFOAM/bin/foamToVTK",
		},
		solverFamilies: [foundation ? "incompressibleFluid" : "simpleFoam"],
		turbulenceModels: ["SpalartAllmaras"],
		transitionModels: [],
		meshUtilities: ["gmshToFoam", "checkMesh"],
		fieldConverters: ["foamToVTK"],
		platform: "linux",
		architecture: "x64",
		support: "qualified",
		testedVersionRange: foundation ? "13" : "2312",
		supportManifestRevision: "reviewed-test-manifest",
		unsupportedReasons: [],
		activationScript: foundation
			? "/opt/OpenFOAM 13/etc/bashrc"
			: "/opt/OpenFOAM v2312/etc/bashrc",
		tutorialsDir: "/must/not/be/read",
		...overrides,
	};
}

describe("owned OpenFOAM low-speed case", () => {
	test("OpenFOAM converts and checks the exact preview without another mesher invocation", async () => {
		const calls: RunCommandTreeArgvOptions[] = [], cfdRequest = request(), tools = capability();
		const preview = await prepareCfdMeshPreview(cfdRequest, { temporaryRoot: home });
		try {
			const backend = createOpenFOAMBackend({ gmshRun: fakeOpenFOAMTools(calls), solverRun: async () => { throw new Error("Unexpected solve"); } });
			const prepared = await backend.prepare(cfdRequest, tools, undefined, preview.source);
			const metadata = prepared.metadata as unknown as { generatedMesh: GeneratedGmshMesh; convertedMesh: MeshConversionMetadata };
			expect(calls.some(call => call.args.includes("-3"))).toBe(false);
			expect(calls.some(call => call.args.some(arg => arg.endsWith("gmshToFoam")))).toBe(true);
			expect(calls.some(call => call.args.some(arg => arg.endsWith("checkMesh")))).toBe(true);
			expect(metadata.generatedMesh.metadata.digest).toBe(preview.source.meshDigest);
			expect(metadata.convertedMesh.sourceMeshDigest).toBe(preview.source.meshDigest);
			expect(readFileSync(metadata.generatedMesh.meshPath)).toEqual(readFileSync(preview.files.meshPath));
			expect(metadata.generatedMesh.meshPath).not.toBe(preview.files.meshPath);
		} finally { await preview.release(); }
	});
	test.each([false, true])("retains bounded plain-text failed checkMesh criteria (oversized: %s)", async (oversized) => {
		const original = fakeOpenFOAMTools([]);
		// Aspect ratio alone is accepted for wall-resolved meshes; this is a real defect.
		const reason = "Error in face pyramids: 22 faces are incorrectly oriented.";
		const report = `cells: 11026\n \x1b[31m***${reason}\x1b[0m\x00\x07\n`
			+ (oversized ? Array.from({ length: 40 }, () => ` ***${"x".repeat(1000)}\n`).join("") : "")
			+ "Mesh non-orthogonality Max: 29.42344637 average: 3.3\nMax skewness = 0.4342941872 OK.\nFailed 1 mesh checks.\n";
		const backend = createOpenFOAMBackend({ gmshRun: async (command) => {
			if (command.args.some((argument) => argument.endsWith("checkMesh"))) return commandResult(report);
			return original(command);
		} });
		const error = await backend.prepare(request(), capability()).then(() => { throw new Error("expected invalid mesh"); }, (error: unknown) => error);
		expect(error).toBeInstanceOf(Error);
		expect((error as { code: string }).code).toBe("invalid-mesh");
		expect((error as Error).message).toContain(reason);
		expect((error as Error).message).not.toContain("\x1b");
		expect((error as Error).message).not.toContain("\x00");
		expect((error as Error).message).not.toContain("\x07");
		expect((error as Error).message.length).toBeLessThan(2300);
	});

	test.each(["2500", "2500s", "2500 s", "2.5e3s"])("recognizes final solver time %s and emits progress across chunks", async (time) => {
		const solver = fakeOpenFOAMSolver([]);
		const progress: number[] = [];
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: (command) => solver({ ...command, onOutput: (chunk) => {
				const text = chunk.replace("Time = 2500", `Time = ${time}`);
				for (let index = 0; index < text.length; index += 3) command.onOutput?.(text.slice(index, index + 3));
			} }),
		});
		const result = await backend.execute(await backend.prepare(request(), capability()), (event) => {
			if (event.phase === "iterating") progress.push(event.progress!);
		});
		expect(result.convergence.state).toBe("converged");
		expect(result.convergence.reasons.join(" ")).not.toContain("residual iteration");
		expect(progress).toContain(1);
	});

	test.each([0.9, 1, 1.5])("uses final maximum y+ %s to gate an otherwise qualified result without optional exports", async (maximum) => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				const output = await solver(command);
				writeFileSync(join(command.cwd!, "postProcessing/yPlus/0/yPlus.dat"), `2500 airfoil-wall 0.2 ${maximum} 0.8\n`);
				return output;
			},
		});
		const cfdRequest = { ...request(), fieldExport: { surface: false, volume: false, fields: [] } };
		const result = await backend.execute(await backend.prepare(cfdRequest, capability()));
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe(maximum <= 1 ? "qualified" : "diagnostic-only");
		expect(result.wallResolution).toMatchObject({ state: maximum <= 1 ? "passed" : "failed", maximumYPlus: 1, measuredMaximumYPlus: maximum });
		expect(result.provenance.model?.wallResolution).toEqual({ maximumYPlus: 1 });
	});

	test.each(["missing", "empty"])("rejects a %s final field without converting an earlier snapshot", async (kind) => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const solver = fakeOpenFOAMSolver(calls);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				const output = await solver(command);
				if (command.args.some((argument) => argument.endsWith("foamToVTK"))) return output;
				const oldDirectory = join(command.cwd!, "2475");
				mkdirSync(oldDirectory, { recursive: true });
				writeFileSync(join(oldDirectory, "p"), "old p\n");
				const finalField = join(command.cwd!, "2500", "p");
				if (kind === "missing") rmSync(finalField);
				else writeFileSync(finalField, "");
				return output;
			},
		});
		const prepared = await backend.prepare(request(), capability());
		await expect(backend.execute(prepared)).rejects.toMatchObject({ code: "field-conversion-failure" });
		expect(calls).toHaveLength(1);
	});
	test.each(["p", "nuTilda"])("retains the worst %s initial residual across correctors in the final iteration", async (field) => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: (command) => solver({ ...command, onOutput: (chunk) => {
				command.onOutput?.(chunk);
				if (chunk.includes("Time = 2500")) command.onOutput?.(`Solving for ${field}, Initial residual = 0.001, Final residual = 1e-9\n`);
				if (chunk.includes("nuTilda")) command.onOutput?.(`Solving for ${field}, Initial residual = 1e-7, Final residual = 1e-9\n`);
			} }),
		});
		const result = await backend.execute(await backend.prepare(request(), capability()));
		expect(result.convergence.residuals[field]).toBe(0.001);
		expect(result.convergence.state).toBe("unconverged");
	});

	test.each(["2499", "2499s", "2500.5", "2500.5s", "invalid", "2500ms", "2500s garbage", "0x9c4", ""])("does not qualify residuals at time %s against final forces at 2500", async (time) => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: (command) => solver({ ...command, onOutput: (chunk) => command.onOutput?.(chunk.replace("Time = 2500", `Time = ${time}`)) }),
		});
		const result = await backend.execute(await backend.prepare(request(), capability()));
		expect(result.convergence.state).toBe("unconverged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.convergence.reasons.join(" ")).toContain("residual iteration does not match final force iteration 2500");
	});

	test.each([99, 2500])("accepts initial-time output while counting only the %i solved iterations", async (iterations) => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				const output = await solver({ ...command, onOutput: (chunk) => command.onOutput?.(chunk.replace("Time = 2500", `Time = ${iterations}`)) });
				if (command.args.some((argument) => argument.endsWith("foamToVTK"))) return output;
				const path = join(command.cwd!, "postProcessing/forceCoefficients/0/coefficient.dat");
				const [header, ...rows] = readFileSync(path, "utf8").trim().split("\n");
				writeFileSync(path, [header, "0 0 0 0 0 0 0 0 0", ...rows.slice(0, iterations), ""].join("\n"));
				writeFileSync(join(command.cwd!, "postProcessing/yPlus/0/yPlus.dat"), `${iterations} airfoil-wall 0.2 1.5 0.8\n`);
				return output;
			},
		});
		const result = await backend.execute(await backend.prepare({ ...request(), iterations }, capability()));
		expect(result.convergence.forceWindowSamples).toBe(Math.min(100, iterations));
		expect(result.convergence.state).toBe(iterations < 100 ? "indeterminate" : "converged");
		expect(result.coefficientHistory.sample[0]).toBe(0);
	});
	test.each(["foundation", "opencfd"] as const)("keeps complete evidence and the explicit iteration budget for %s", (family) => {
		const definition = createOpenFOAMLowSpeedCaseDefinition(request(), family);
		const files = new Map(renderOpenFOAMLowSpeedCase(definition).files.map((file) => [file.path, file.text]));
		const control = files.get("system/controlDict")!;
		expect(control).toMatch(/endTime\s+2500;/);
		expect(control).toMatch(/writeInterval\s+25;/);
		for (const name of ["forceCoefficients", "yPlus"]) {
			expect(control.split(`${name}\n`)[1].split("}")[0]).toMatch(/writeInterval\s+1;/);
		}
		const wallOutput = control.split("    yPlus\n")[1].split("}")[0];
		expect(wallOutput).toMatch(family === "foundation" ? /objects\s+\(\);/ : /writeFields\s+false;/);
		const finalOutput = control.split("    finalFields\n")[1]?.split("}")[0] ?? "";
		expect(finalOutput).toMatch(/type\s+writeObjects;/);
		expect(finalOutput).toMatch(/writeInterval\s+2500;/);
		expect(finalOutput).toMatch(/objects\s+\(p U nuTilda nut phi yPlus\);/);
		expect(files.get("system/fvSolution")).not.toContain("residualControl");
	});

	test("honours tighter request criteria in acceptance and provenance", async () => {
		const original = request();
		const tighter = { ...original, convergence: {
			minimumSamples: 200, windowSamples: 150,
			residualLimits: { p: 1e-8 },
			maximumWindowSpan: { CL: 1e-4, CD: 1e-5, CM: 1e-4 },
		} };
		const backend = createOpenFOAMBackend({ gmshRun: fakeOpenFOAMTools([]), solverRun: fakeOpenFOAMSolver([]) });
		const result = await backend.execute(await backend.prepare(tighter, capability()));
		expect(result.convergence.state).toBe("unconverged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.convergence.reasons).toContain("p residual exceeded 1e-8");
		expect(result.provenance.model?.convergence).toEqual({
			...tighter.convergence, residualLimits: { p: 1e-8, U: 1e-5, nuTilda: 1e-5 },
		});
	});

	test("rejects unsupported residual names before meshing", async () => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const backend = createOpenFOAMBackend({ gmshRun: fakeOpenFOAMTools(calls) });
		const original = request();
		await expect(backend.prepare({ ...original, convergence: {
			...original.convergence, residualLimits: { ...original.convergence.residualLimits, temperature: 1e-5 },
		} }, capability())).rejects.toMatchObject({ code: "unsupported-request" });
		expect(calls).toHaveLength(0);
	});

	test.each(["sparse", "premature", "duplicate", "unordered", "gap"])("does not qualify %s iteration evidence", async (kind) => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				const output = await solver(command);
				if (command.args.some((argument) => argument.endsWith("foamToVTK"))) return output;
				const path = join(command.cwd!, "postProcessing/forceCoefficients/0/coefficient.dat");
				const [header, ...rows] = readFileSync(path, "utf8").trim().split("\n");
				let changed = rows;
				if (kind === "sparse") changed = rows.filter((_, index) => (index + 1) % 25 === 0);
				if (kind === "premature") changed = rows.slice(0, 100);
				if (kind === "duplicate") changed.splice(500, 0, rows[500]);
				if (kind === "unordered") [changed[500], changed[501]] = [changed[501], changed[500]];
				if (kind === "gap") changed.splice(500, 1);
				writeFileSync(path, [header, ...changed, ""].join("\n"));
				if (kind === "premature") {
					writeFileSync(join(command.cwd!, "postProcessing/yPlus/0/yPlus.dat"), "100 airfoil-wall 0.2 1.5 0.8\n");
				}
				return output;
			},
		});
		const result = await backend.execute(await backend.prepare(request(), capability()));
		expect(result.status).toBe("completed");
		expect(result.convergence.state).toBe("unconverged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.convergence.reasons.join(" ")).toContain("every step from 1 through 2500");
	});

	test("validates oscillations between field writes before bounding returned history", async () => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				const output = await solver(command);
				if (command.args.some((argument) => argument.endsWith("foamToVTK"))) return output;
				const path = join(command.cwd!, "postProcessing/forceCoefficients/0/coefficient.dat");
				const rows = Array.from({ length: 2500 }, (_, index) => `${index + 1} 0.0082 0 ${(index + 1) % 25 === 0 ? 0.45 : 0.5} 0 -0.02 0 0 0`);
				writeFileSync(path, ["# Time Cd Cs Cl CmRoll CmPitch CmYaw", ...rows, ""].join("\n"));
				return output;
			},
		});
		const original = request();
		const result = await backend.execute(await backend.prepare({ ...original, output: { sampleEvery: 25, maximumSamples: 2 } }, capability()));
		expect(result.coefficientHistory.sample).toEqual(new Float64Array([2499, 2500]));
		expect(result.convergence.state).toBe("unconverged");
		expect(result.convergence.forceWindowSamples).toBe(100);
		expect(result.convergence.windowSpan.CL).toBeCloseTo(0.05);
	});

	test("reads final y-plus evidence without console logging and retains its artifact", async () => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools(calls),
			solverRun: async (command) => {
				const result = await solver({
					...command,
					onOutput: (chunk) => { if (!chunk.includes("y+")) command.onOutput?.(chunk); },
				});
				const directory = join(command.cwd!, "postProcessing", "yPlus", "0");
				mkdirSync(directory, { recursive: true });
				writeFileSync(join(directory, "yPlus.dat"), "# Time patch min max average\n0 airfoil-wall 0.1 0.5 0.2\n2500 airfoil-wall 11.9 174.5 59.6\n");
				return result;
			},
		});
		const prepared = await backend.prepare(request(), capability());
		const result = await backend.execute(prepared);
		expect(result.yPlus).toEqual({ minimum: 11.9, maximum: 174.5, average: 59.6 });
		expect(result.artifacts).toContainEqual(expect.objectContaining({
			kind: "log", format: "openfoam-y-plus", path: join(prepared.caseDir, "postProcessing", "yPlus", "0", "yPlus.dat"),
		}));
	});
	test("does not substitute console y-plus when the owned measurement file is missing", async () => {
		const solver = fakeOpenFOAMSolver([]);
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				const output = await solver(command);
				rmSync(join(command.cwd!, "postProcessing", "yPlus"), { recursive: true, force: true });
				return output;
			},
		});
		const prepared = await backend.prepare(request(), capability());
		await expect(backend.execute(prepared)).rejects.toMatchObject({ code: "malformed-output" });
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});
	test.each([
		"Floating point exception (core dumped)\n",
		"Initial residual = nan\n",
		"Solver divergence detected\n",
		"sigFpe : Enabling floating point exception trapping (FOAM_SIGFPE).\nFloating point exception\n",
	])("rejects actual divergence after the normal startup banner: %s", async (failure) => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools(calls),
			solverRun: async () => commandResult(failure),
		});
		const prepared = await backend.prepare(request(), capability());
		await expect(backend.execute(prepared)).rejects.toMatchObject({ code: "divergence" });
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test("pins the shared coefficient directions and signs in the peer SU2 preset", () => {
		expect(SU2_LOW_SPEED_STEADY_PRESET.referenceConvention).toEqual({
			coordinates: "x-streamwise-y-spanwise-z-up",
			dragDirection: [1, 0, 0],
			liftDirection: [0, 0, 1],
			pitchAxis: [0, 1, 0],
			coefficientSigns: { CL: 1, CD: 1, CM: 1 },
		});
	});

	test("aligns the peer preset physical model and convergence policy", () => {
		expect(SU2_LOW_SPEED_STEADY_PRESET).toMatchObject({
			physicalModel: OPENFOAM_LOW_SPEED_STEADY_PRESET.physicalModel,
			numericalModel: "steady-implicit-second-order",
			wallTreatment: OPENFOAM_LOW_SPEED_STEADY_PRESET.wallTreatment,
			spatialOrder: OPENFOAM_LOW_SPEED_STEADY_PRESET.spatialOrder,
			convergence: OPENFOAM_LOW_SPEED_STEADY_PRESET.convergence,
		});
	});

	test("defines a distribution-specific matched-model preset", async () => {
		const presetUrl = new URL(
			"../../../integrations/cfd/openfoam/presets.ts",
			import.meta.url,
		).href;
		const module = await import(presetUrl).catch(() => null);
		const preset = module?.OPENFOAM_LOW_SPEED_STEADY_PRESET;

		expect(preset).toMatchObject({
			id: "low-speed-steady-v4",
			cfdPreset: "low-speed-steady",
			physicalModel: "constant-density-incompressible-rans",
			turbulenceModel: "SpalartAllmaras",
			wallTreatment: "wall-resolved-first-cell",
			spatialOrder: 2,
			families: {
				foundation: {
					solverFamily: "incompressibleFluid",
					executableName: "foamRun",
				},
				opencfd: {
					solverFamily: "simpleFoam",
					executableName: "simpleFoam",
				},
			},
		});
		expect(preset?.referenceConvention).toEqual(
			SU2_LOW_SPEED_STEADY_PRESET.referenceConvention,
		);
	});

	test("versions SIMPLEC, monotone SA upwind, and exact wallDist without weakening acceptance limits", () => {
		expect(OPENFOAM_LOW_SPEED_STEADY_PRESET.id).toBe("low-speed-steady-v4");
		expect(OPENFOAM_LOW_SPEED_STEADY_PRESET.physicalContract).toBe("openfoam-inc-rans-sa-low-speed-steady-v2");
		for (const family of ["foundation", "opencfd"] as const) {
			const definition = createOpenFOAMLowSpeedCaseDefinition(request(), family);
			expect(definition.numericalModel).toBe("steady-simplec-second-order-u-upwind-sa-exact-walldist-v1");
			expect(definition.convergence.residualLimits).toEqual({ p: 1e-5, U: 1e-5, nuTilda: 1e-5 });
			expect(definition.convergence.maximumWindowSpan).toEqual({ CL: 1e-3, CD: 1e-4, CM: 1e-3 });
			const files = renderOpenFOAMLowSpeedCase(definition).files;
			const schemes = files.find(file => file.path === "system/fvSchemes")!.text;
			const solution = files.find(file => file.path === "system/fvSolution")!.text;
			expect(schemes).toMatch(/grad\(U\)\s+cellLimited Gauss linear 1;/);
			expect(schemes).toMatch(/div\(phi,nuTilda\)\s+bounded Gauss upwind;/);
			expect(schemes).toMatch(family === "foundation"
				? /default\s+Gauss linear;/ : /default\s+cellLimited Gauss linear 1;/);
			expect(schemes).not.toMatch(/\bgrad\(nuTilda\)\s+cellLimited/);
			expect(schemes).toContain("div(phi,U) bounded Gauss linearUpwind grad(U);");
			expect(schemes).toMatch(family === "foundation"
				? /wallDist\s*\{\s*method meshWave;\s*nCorrectors -1;\s*\}/
				: /wallDist\s*\{\s*method exactDistance;\s*\}/);
			expect(solution).toMatch(/consistent\s+yes;/);
		}
	});

	test("renders complete deterministic owned dictionaries for both distributions", async () => {
		const expectedCommon = ["0/U", "0/p", "0/nuTilda", "0/nut"];
		for (const [family, transport, turbulence] of [
			["foundation", "constant/physicalProperties", "constant/momentumTransport"],
			["opencfd", "constant/transportProperties", "constant/turbulenceProperties"],
		] as const) {
			const definition = createOpenFOAMLowSpeedCaseDefinition(request(), family);
			const first = renderOpenFOAMLowSpeedCase(definition);
			const second = renderOpenFOAMLowSpeedCase(definition);
			expect(first).toEqual(second);
			expect(first.files.map(({ path }: { path: string }) => path)).toEqual([
				...expectedCommon,
				transport,
				turbulence,
				"system/controlDict",
				"system/fvSchemes",
				"system/fvSolution",
			]);
			expect(first.configDigest).toMatch(/^[a-f0-9]{64}$/);
			const files = new Map(first.files.map((file) => [file.path, file.text]));
			expect(files.get("0/U")).toMatch(/type\s+freestreamVelocity;/);
			expect(files.get("0/p")).toMatch(/type\s+freestreamPressure;/);
			for (const file of first.files) {
				expect(file.text.endsWith("\n")).toBe(true);
				expect(file.text).not.toContain("{{");
				expect(file.text).not.toContain("UNTRUSTED");
				expect(file.digest).toMatch(/^[a-f0-9]{64}$/);
			}
		}
	});

	test("keeps the alpha-zero flow and force setup symmetric", () => {
		const definition = createOpenFOAMLowSpeedCaseDefinition(request(), "foundation");
		const rendered = renderOpenFOAMLowSpeedCase(definition);
		expect(rendered.definition).toBe(definition);
		expect(definition.flow.velocity).toEqual([definition.flow.speed, 0, 0]);
		expect(definition).toMatchObject({
			physicalModel: "constant-density-incompressible-rans",
			numericalModel: "steady-simplec-second-order-u-upwind-sa-exact-walldist-v1",
			turbulenceModel: "SpalartAllmaras",
			wallTreatment: "wall-resolved-first-cell",
		});

		const files = new Map(rendered.files.map((file) => [file.path, file.text]));
		expect(files.get("0/U")).toContain("uniform (51.0441 0 0);");
		expect(files.get("constant/momentumTransport")).toContain(
			"model       SpalartAllmaras;",
		);
		expect(files.get("system/fvSchemes")).toContain(
			"bounded Gauss linearUpwind grad(U)",
		);
		expect(files.get("system/controlDict")).toContain(
			`dragDir       (${OPENFOAM_LOW_SPEED_STEADY_PRESET.referenceConvention.dragDirection.join(" ")});`,
		);
		expect(files.get("system/controlDict")).toContain(
			`liftDir       (${OPENFOAM_LOW_SPEED_STEADY_PRESET.referenceConvention.liftDirection.join(" ")});`,
		);
		expect(files.get("system/controlDict")).toContain(
			`pitchAxis     (${OPENFOAM_LOW_SPEED_STEADY_PRESET.referenceConvention.pitchAxis.join(" ")});`,
		);
	});

	test("rejects every unproven distribution and model tuple", () => {
		const backend = createOpenFOAMBackend();
		expect(backend.validate(request(), capability())).toEqual({ supported: true, reasons: [] });
		expect(backend.validate(request(), capability("opencfd"))).toEqual({
			supported: true,
			reasons: [],
		});

		for (const [report, reason] of [
			[
				capability("foundation", { distributionFamily: "unknown" }),
				"OpenFOAM distribution family is not supported",
			],
			[
				capability("foundation", { solverFamilies: [] }),
				"incompressibleFluid was not proven by the OpenFOAM solver probe",
			],
			[
				capability("foundation", { turbulenceModels: [] }),
				"SpalartAllmaras was not proven by the OpenFOAM model probe",
			],
			[
				capability("foundation", { meshUtilities: ["checkMesh"] }),
				"gmshToFoam was not proven by the OpenFOAM utility probe",
			],
			[
				capability("foundation", { fieldConverters: [] }),
				"foamToVTK was not proven by the OpenFOAM field-converter probe",
			],
		] as const) {
			const validation = backend.validate(request(), report);
			expect(validation.supported).toBe(false);
			expect(validation.reasons).toContain(reason);
		}
	});

	test("selects owned and tutorial behavior by explicit backend mode, not injected functions", () => {
		const injectedTutorial = createOpenFOAMBackend({
			mode: "owned",
			prepareCase: () => {
				throw new Error("owned validation must not select tutorial preparation");
			},
		});
		expect(injectedTutorial.validate(request(), capability()).supported).toBe(true);

		const explicitTutorial = createOpenFOAMBackend({ mode: "tutorial-diagnostic" });
		const tutorialRequest = createCfdRequest({
			reference: { area: 1 },
			geometry: {
				name: "NACA 0012",
				x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
				y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
			},
			alpha: 5,
			reynolds: 1_000_000,
			mach: 0,
			preset: "low-speed-steady",
			mesh: "medium",
			backend: "openfoam",
		});
		const tutorialCapability = capability("foundation", {
			turbulenceModels: ["kOmegaSST"],
			tutorialsDir: "/opt/OpenFOAM/tutorials",
		});
		expect(explicitTutorial.validate(tutorialRequest, tutorialCapability).supported).toBe(true);
	});

	test("prepares an owned case without reading the installed tutorials", async () => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const dependencies = {
			gmshRun: fakeOpenFOAMTools(calls),
			now: () => new Date("2026-09-02T00:00:00.000Z"),
		} satisfies OpenFOAMBackendDependencies;
		const backend = createOpenFOAMBackend(dependencies);
		const prepared = await backend.prepare(request(), capability());

		expect(dirname(prepared.caseDir)).toBe(join(home, "cfd", "runs", "openfoam"));
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(true);
		// The mesh is generated in-process: no Gmsh call, only OpenFOAM's reader and checker.
		expect(calls).toHaveLength(2);
		expect(JSON.parse(readFileSync(join(prepared.caseDir, "airfoil.mesh.json"), "utf8"))).toMatchObject({ generator: "aerotui-cgrid", chord: 1.5 });
		for (const call of calls) {
			expect(call.args[0]).toBe("bash");
			expect(call.args[1]).toBe("-c");
			expect(call.args[3]).toBe("aerotui-openfoam-command");
			expect(call.args[4]).toBe("/opt/OpenFOAM 13/etc/bashrc");
		}
		expect(calls[0].args.slice(5)).toEqual([
			"/opt/OpenFOAM/bin/gmshToFoam",
			"-case",
			prepared.caseDir,
			join(prepared.caseDir, "airfoil.msh"),
		]);
		expect(calls[1].args.slice(5)).toEqual([
			"/opt/OpenFOAM/bin/checkMesh",
			"-case",
			prepared.caseDir,
			"-constant",
		]);
		expect(calls.flatMap(({ args }) => args)).not.toContain("/must/not/be/read");
		expect(readFileSync(join(prepared.caseDir, "system", "controlDict"), "utf8")).toContain(
			"solver          incompressibleFluid;",
		);
		const boundary = readFileSync(
			join(prepared.caseDir, "constant", "polyMesh", "boundary"),
			"utf8",
		);
		expect(boundary).toMatch(/airfoil-wall\s*\{\s*type wall;/);
		expect(boundary).toMatch(/front\s*\{\s*type empty;/);
		expect(boundary).toMatch(/back\s*\{\s*type empty;/);
		expect(readdirSync(join(prepared.caseDir, "0")).sort()).toEqual([
			"U",
			"nuTilda",
			"nut",
			"p",
		]);
		expect(prepared.metadata).toMatchObject({
			configDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
			family: "foundation",
		});
	});

	test("executes the owned case and records complete model provenance", async () => {
		const toolCalls: RunCommandTreeArgvOptions[] = [];
		const solverCalls: RunCommandTreeArgvOptions[] = [];
		let tick = 0;
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools(toolCalls),
			solverRun: fakeOpenFOAMSolver(solverCalls),
			solverTimeoutMs: 123_456,
			now: () => new Date(Date.UTC(2026, 8, 2, 0, 0, tick++)),
			aerotuiVersion: "test-version",
			aerotuiCommit: "test-commit",
		});
		const cfdRequest = request(10);
		const prepared = await backend.prepare(cfdRequest, capability());
		const result = await backend.execute(prepared);

		expect(solverCalls).toHaveLength(2);
		expect(solverCalls[0]).toMatchObject({
			cwd: prepared.caseDir,
			timeout: 123_456,
			stdio: "pipe",
			stdin: "ignore",
			signal: cfdRequest.signal,
		});
		expect(solverCalls[0].args[0]).toBe("bash");
		expect(solverCalls[0].args.slice(-3)).toEqual([
			"aerotui-openfoam-owned",
			"/opt/OpenFOAM 13/etc/bashrc",
			"/opt/OpenFOAM 13/bin/foamRun",
		]);
		expect(solverCalls[1].args.slice(3)).toEqual([
			"aerotui-openfoam-fields",
			"/opt/OpenFOAM 13/etc/bashrc",
			"/opt/OpenFOAM/bin/foamToVTK",
			"-ascii",
			"-useTimeName",
			"-time",
			"2500:2500",
			"-fields",
			"(p U nuTilda)",
		]);
		expect(result).toMatchObject({
			requestId: cfdRequest.id,
			backend: "openfoam",
			status: "completed",
			support: "diagnostic-only",
			mesh: { cellCount: 1, dimensionality: "3d", generator: CGRID_GENERATOR_LABEL, physicalChord: 1.5, span: 0.1 * 1.5,
				firstCellHeight: CFD_MESH_PARAMETERS.medium.firstCellHeight * 1.5 },
			yPlus: { minimum: 0.2, maximum: 1.5, average: 0.8 },
			wallResolution: { state: "failed", maximumYPlus: 1, measuredMaximumYPlus: 1.5 },
		});
		expect(result.convergence.state).toBe("converged");
		expect(result.CL).toBeCloseTo(0.45001);
		expect(result.CD).toBeCloseTo(0.008201);
		expect(result.CM).toBeCloseTo(-0.01999);
		expect(result.convergence.residuals).toEqual({ p: 1e-7, U: 2e-7, nuTilda: 3e-7 });
		expect(result.coefficientHistory.sample).toHaveLength(2500);
		expect(result.provenance).toMatchObject({
			aerotuiVersion: "test-version",
			aerotuiCommit: "test-commit",
			backend: "openfoam",
			backendFamily: "foundation",
			backendVersion: "13",
			executable: "/opt/OpenFOAM 13/bin/foamRun",
			preset: "low-speed-steady",
			physicalContract: "openfoam-inc-rans-sa-low-speed-steady-v2",
			conditions: { alpha: 10, reynolds: 6_000_000, mach: 0.15, actualMach: 0.15 },
			reference: cfdRequest.reference,
			model: {
				physicalModel: "constant-density-incompressible-rans",
				numericalModel: "steady-simplec-second-order-u-upwind-sa-exact-walldist-v1",
				turbulenceModel: "SpalartAllmaras",
				wallTreatment: "wall-resolved-first-cell",
				solverFamily: "incompressibleFluid",
				spatialOrder: 2,
				referenceConvention: cfdWindReferenceConvention(10),
				convergence: OPENFOAM_LOW_SPEED_STEADY_PRESET.convergence,
			},
			exitCode: 0,
			exitSignal: null,
			supportManifestRevision: "reviewed-test-manifest",
		});
		expect(result.provenance.configDigest).toBe(
			(prepared.metadata as { readonly configDigest: string }).configDigest,
		);
		expect(result.provenance.command).toEqual(solverCalls[0].args);
		expect(result.provenance.meshDigest).toMatch(/^[a-f0-9]{64}$/);
		expect(result.artifacts.map(({ kind }) => kind)).toEqual([
			"log",
			"log",
			"surface",
			"volume",
			"case",
		]);
		expect(result.artifacts.every(({ path }) => existsSync(path))).toBe(true);
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test("requests OpenCFD's legacy VTK layout for stable artifact discovery", async () => {
		const solverCalls: RunCommandTreeArgvOptions[] = [];
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: fakeOpenFOAMSolver(solverCalls),
		});
		const prepared = await backend.prepare(request(), capability("opencfd"));
		const result = await backend.execute(prepared);

		expect(solverCalls).toHaveLength(2);
		expect(solverCalls[1].args.slice(5, 10)).toEqual([
			"/opt/OpenFOAM/bin/foamToVTK",
			"-ascii",
			"-legacy",
			"-time",
			"2500:2500",
		]);
		expect(result.artifacts.map(({ kind }) => kind)).toEqual([
			"log",
			"log",
			"surface",
			"volume",
			"case",
		]);
	});

	test("an ephemeral run removes its case and returns no dead artifact paths", async () => {
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: fakeOpenFOAMSolver([]),
		});
		const retained = await backend.prepare(request(), capability());
		await backend.execute(retained);
		const ephemeral = await backend.prepare(request(0, false), capability());
		const result = await backend.execute(ephemeral);

		expect(existsSync(retained.caseDir)).toBe(true);
		expect(existsSync(ephemeral.caseDir)).toBe(false);
		expect(result.artifacts).toEqual([]);
	});

	test("probes the owned matched model without reading tutorials", async () => {
		const probeUrl = new URL("../../../integrations/cfd/openfoam/probe.ts", import.meta.url).href;
		const module = (await import(probeUrl)) as Readonly<Record<string, unknown>>;
		const candidate = module.runOpenFOAMOwnedCapabilityProbe as
			| ((
				facts: OpenFOAMEnvironmentFacts,
				options: { readonly run: CfdArgvRunner; readonly temporaryRoot: string },
			) => Promise<OpenFOAMCapabilityProbeResult>)
			| undefined;
		expect(typeof candidate).toBe("function");
		if (!candidate) return;

		const calls: RunCommandTreeArgvOptions[] = [];
		const tools = fakeOpenFOAMTools(calls);
		const run: CfdArgvRunner = async (command) => {
			if (command.args.includes("-help") || command.args.some((arg) => arg.endsWith("foamRun"))) {
				calls.push(command);
				if (!command.args.includes("-help")) {
					const directory = join(command.cwd!, "postProcessing", "forceCoefficients", "0");
					mkdirSync(directory, { recursive: true });
					writeFileSync(join(directory, "forceCoeffs.dat"), "# Time Cm Cd Cl\n1 -0.01 0.2 0.01\n");
				}
				return commandResult();
			}
			return tools(command);
		};
		const facts: OpenFOAMEnvironmentFacts = {
			activationScript: "/opt/OpenFOAM 13/etc/bashrc",
			project: "OpenFOAM",
			projectDir: "/opt/OpenFOAM 13",
			version: "13",
			tutorialsDir: "/must/not/be/read",
			executablePaths: {
				foamRun: "/opt/OpenFOAM 13/bin/foamRun",
				gmsh: "/opt/Gmsh 4.15/bin/gmsh",
				gmshToFoam: "/opt/OpenFOAM/bin/gmshToFoam",
				checkMesh: "/opt/OpenFOAM/bin/checkMesh",
			},
		};
		const temporaryRoot = join(home, "owned-model-probe");
		const probed = await candidate(facts, { run, temporaryRoot });

		expect(probed).toEqual({
			executableProbePassed: true,
			modelProbePassed: true,
			unsupportedReasons: [],
			solverFamilies: ["incompressibleFluid"],
			turbulenceModels: ["SpalartAllmaras"],
			transitionModels: [],
			modelEvidence: { iterations: 1, CL: 0.01, CD: 0.2, CM: -0.01 },
		});
		expect(calls.flatMap(({ args }) => args)).not.toContain(facts.tutorialsDir);
		expect(existsSync(temporaryRoot)).toBe(false);
	});

	test.each(["valid", "malformed", "missing-snapshot", "timeout", "cancel"] as const)("owned field verification cleans up after %s export", async mode => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const tools = fakeOpenFOAMTools(calls), solver = fakeOpenFOAMSolver(calls);
		const facts: OpenFOAMEnvironmentFacts = {
			activationScript: "/fake/etc/bashrc", project: "OpenFOAM", projectDir: "/fake", version: "13", tutorialsDir: "",
			executablePaths: { foamRun: "/fake/foamRun", gmsh: "/fake/gmsh", gmshToFoam: "/fake/gmshToFoam", checkMesh: "/fake/checkMesh", foamToVTK: "/fake/foamToVTK" },
		};
		const controller = new AbortController(), temporaryRoot = join(home, "field-probe");
		let exported = false;
		const result = await runOpenFOAMOwnedCapabilityProbe(facts, { temporaryRoot, verifyFields: true, signal: controller.signal, run: async command => {
			if (command.args.includes("-help")) return commandResult();
			if (command.args.includes(facts.executablePaths.foamRun)) {
				await solver(command);
				writeFileSync(join(command.cwd!, "postProcessing/forceCoefficients/0/coefficient.dat"), "# Time Cm Cd Cl\n1 -0.01 0.2 0.01\n");
				if (mode === "missing-snapshot") rmSync(join(command.cwd!, "1/U"));
				return commandResult();
			}
			if (command.args.includes(facts.executablePaths.foamToVTK)) {
				exported = true;
				expect(command.args.slice(-6)).toEqual(["-ascii", "-useTimeName", "-time", "1:1", "-fields", "(p U)"]);
				if (mode === "timeout") return { ...commandResult(), success: false, timedOut: true };
				if (mode === "cancel") { controller.abort(); return { ...commandResult(), success: false, cancelled: true }; }
				const directory = join(command.cwd!, "VTK"); mkdirSync(join(directory, "airfoil-wall"), { recursive: true });
				for (const kind of ["surface", "volume"] as const) {
					const geometry = kind === "surface" ? "DATASET POLYDATA\n" : "DATASET UNSTRUCTURED_GRID\n";
					const elements = kind === "surface" ? "POLYGONS 1 5\n4 0 1 2 3\n" : "CELLS 1 5\n4 0 1 2 3\nCELL_TYPES 1\n10\n";
					const text = "# vtk DataFile Version 2.0\nowned\nASCII\n" + geometry + "POINTS 4 float\n0 0 0 1 0 0 0 1 0 0 0 1\n" + elements + "POINT_DATA 4\nFIELD attributes 2\np 1 4 float\n0 0 0 0\nU 3 4 float\n0 0 0 0 0 0 0 0 0 0 0 0\n";
					writeFileSync(join(directory, kind === "surface" ? "airfoil-wall/airfoil-wall_1.vtk" : "case_1.vtk"), mode === "malformed" ? "bad vtk\n" : text);
				}
				return commandResult();
			}
			return tools(command);
		} });
		expect(result.modelProbePassed).toBe(true);
		expect(result.modelEvidence?.iterations).toBe(1);
		expect(result.fieldExportPassed).toBe(mode === "valid");
		expect(exported).toBe(mode !== "missing-snapshot");
		if (mode === "valid") expect(result.fieldEvidence).toMatchObject({ iteration: 1, fields: ["p", "U"], surfacePoints: 4, volumeElements: 1 });
		else expect(result.fieldEvidence).toBeUndefined();
		expect(existsSync(temporaryRoot)).toBe(false);
	});

	test.each([
		["missing", undefined], ["initial-only", "0 0 0.1 0\n"], ["wrong iteration", "2 0 0.1 0\n"],
		["non-finite", "1 0 NaN 0\n"], ["duplicate", "1 0 0.1 0\n1 0 0.2 0\n"],
		["oversized", "#".repeat(65 * 1024)],
	] as const)("an exit-zero owned probe rejects %s coefficient evidence", async (_name, output) => {
		const tools = fakeOpenFOAMTools([]);
		const facts: OpenFOAMEnvironmentFacts = {
			activationScript: "/fake/etc/bashrc", project: "OpenFOAM", projectDir: "/fake", version: "13", tutorialsDir: "",
			executablePaths: { foamRun: "/fake/foamRun", gmsh: "/fake/gmsh", gmshToFoam: "/fake/gmshToFoam", checkMesh: "/fake/checkMesh" },
		};
		const temporaryRoot = join(home, "probe-evidence");
		const result = await runOpenFOAMOwnedCapabilityProbe(facts, { temporaryRoot, run: async command => {
			if (command.args.includes("-help")) return commandResult();
			if (command.args.at(-1) === facts.executablePaths.foamRun) {
				if (output !== undefined) {
					const directory = join(command.cwd!, "postProcessing", "forceCoefficients", "0");
					mkdirSync(directory, { recursive: true });
					writeFileSync(join(directory, "forceCoeffs.dat"), output);
				}
				return commandResult();
			}
			return tools(command);
		} });
		expect(result.executableProbePassed).toBe(true);
		expect(result.modelProbePassed).toBe(false);
		expect(existsSync(temporaryRoot)).toBe(false);
	});

	test("reports mesh failure metrics without treating the solver as missing", async () => {
		const calls: RunCommandTreeArgvOptions[] = [];
		const tools = fakeOpenFOAMTools(calls);
		const facts: OpenFOAMEnvironmentFacts = {
			activationScript: "/opt/OpenFOAM 13/etc/bashrc",
			project: "OpenFOAM",
			projectDir: "/opt/OpenFOAM 13",
			version: "13",
			tutorialsDir: "/must/not/be/read",
			executablePaths: {
				foamRun: "/opt/OpenFOAM 13/bin/foamRun",
				gmsh: "/opt/Gmsh/bin/gmsh",
				gmshToFoam: "/opt/OpenFOAM/bin/gmshToFoam",
				checkMesh: "/opt/OpenFOAM/bin/checkMesh",
			},
		};
		const result = await runOpenFOAMOwnedCapabilityProbe(facts, {
			temporaryRoot: join(home, "failed-mesh-probe"),
			run: async (command) => {
				if (command.args.includes("-help")) return commandResult();
				if (command.args.some((arg) => arg.endsWith("checkMesh"))) {
					return commandResult(
						"cells: 6359\nMesh non-orthogonality Max: 88.65 average: 28.86\n" +
						"***Max skewness = 17.79, 21 highly skew faces\nFailed 1 mesh checks.\n",
					);
				}
				return tools(command);
			},
		});
		expect(result.executableProbePassed).toBe(true);
		expect(result.modelProbePassed).toBe(false);
		expect(result.unsupportedReasons.join(" ")).toContain("invalid-mesh");
		expect(result.unsupportedReasons.join(" ")).toContain("88.65");
		expect(result.unsupportedReasons.join(" ")).toContain("17.79");
		expect(calls.some((call) => call.args.at(-1)?.endsWith("foamRun"))).toBe(false);
	});

	test("keeps the installed tutorial probe on the diagnostic-only path", async () => {
		const probeUrl = new URL("../../../integrations/cfd/openfoam/probe.ts", import.meta.url).href;
		const module = (await import(probeUrl)) as Readonly<Record<string, unknown>>;
		const candidate = module.runOpenFOAMTutorialCapabilityProbe as
			| ((
				facts: OpenFOAMEnvironmentFacts,
				options: { readonly run: CfdArgvRunner; readonly temporaryRoot: string },
			) => Promise<OpenFOAMCapabilityProbeResult>)
			| undefined;
		expect(typeof candidate).toBe("function");
		if (!candidate) return;

		const calls: RunCommandTreeArgvOptions[] = [];
		const run: CfdArgvRunner = async (command) => {
			calls.push(command);
			return commandResult();
		};
		const facts: OpenFOAMEnvironmentFacts = {
			activationScript: "/opt/OpenFOAM 13/etc/bashrc",
			project: "OpenFOAM",
			projectDir: "/opt/OpenFOAM 13",
			version: "13",
			tutorialsDir: "/opt/OpenFOAM 13/tutorials",
			executablePaths: { foamRun: "/opt/OpenFOAM 13/bin/foamRun" },
		};
		const temporaryRoot = join(home, "tutorial-model-probe");
		const probed = await candidate(facts, { run, temporaryRoot });

		expect(probed).toEqual({
			executableProbePassed: true,
			modelProbePassed: true,
			unsupportedReasons: [],
			solverFamilies: ["foamRun"],
			turbulenceModels: ["kOmegaSST"],
			transitionModels: [],
		});
		expect(calls.flatMap(({ args }) => args)).toContain(facts.tutorialsDir);
		expect(existsSync(temporaryRoot)).toBe(false);
	});

	test.each(["foundation", "opencfd"] as const)("renders potentialFlow solver settings in fvSolution for %s", (family) => {
		const definition = createOpenFOAMLowSpeedCaseDefinition(request(), family);
		const files = new Map(renderOpenFOAMLowSpeedCase(definition).files.map((file) => [file.path, file.text]));
		const fvSolution = files.get("system/fvSolution")!;
		expect(fvSolution).toContain("Phi { solver GAMG;");
		expect(fvSolution).toContain("potentialFlow");
		expect(fvSolution).toContain("nNonOrthogonalCorrectors 3;");
	});

	test("runs potentialFoam before the RANS solver when potentialFoam is detected", async () => {
		const solverCalls: RunCommandTreeArgvOptions[] = [];
		const baseSolver = fakeOpenFOAMSolver(solverCalls);
		const phases: string[] = [];
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				if (command.args.some((argument) => argument.endsWith("potentialFoam"))) {
					solverCalls.push(command);
					return commandResult("Interpolated velocity error = 0.0008346\n");
				}
				return baseSolver(command);
			},
		});
		const caps = capability("foundation", {
			executablePaths: {
				...capability("foundation").executablePaths,
				potentialFoam: "/opt/OpenFOAM 13/bin/potentialFoam",
			},
		});
		const prepared = await backend.prepare(request(10), caps);
		const result = await backend.execute(prepared, (event) => phases.push(`${event.phase}:${event.message}`));

		expect(result.status).toBe("completed");
		expect(solverCalls).toHaveLength(3);
		expect(solverCalls[0].args.slice(-3)).toEqual([
			"aerotui-openfoam-potential-init",
			"/opt/OpenFOAM 13/etc/bashrc",
			"/opt/OpenFOAM 13/bin/potentialFoam",
		]);
		expect(solverCalls[0].cwd).toBe(prepared.caseDir);
		expect(solverCalls[1].args.at(-1)).toBe("/opt/OpenFOAM 13/bin/foamRun");
		expect(phases).toContain("launching:Initializing flow field with potentialFoam");
	});

	test("aborts before launching foamRun when potentialFoam fails and cleans up the case marker", async () => {
		const solverCalls: RunCommandTreeArgvOptions[] = [];
		const backend = createOpenFOAMBackend({
			gmshRun: fakeOpenFOAMTools([]),
			solverRun: async (command) => {
				solverCalls.push(command);
				return {
					...commandResult(),
					success: false,
					code: 1,
					stderr: "potentialFoam failed",
				};
			},
		});
		const caps = capability("foundation", {
			executablePaths: {
				...capability("foundation").executablePaths,
				potentialFoam: "/opt/OpenFOAM 13/bin/potentialFoam",
			},
		});
		const prepared = await backend.prepare(request(10), caps);
		await expect(backend.execute(prepared)).rejects.toMatchObject({ code: "launch-failure" });
		expect(solverCalls).toHaveLength(1);
		expect(solverCalls[0].args.at(-1)).toBe("/opt/OpenFOAM 13/bin/potentialFoam");
		expect(existsSync(join(prepared.caseDir, CASE_MARKER_FILE))).toBe(false);
	});
});
