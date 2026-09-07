import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	planOpenFOAMSetup,
	activateOpenFOAMSetup,
	type OpenFOAMSetupPlan,
} from "../../../integrations/cfd/openfoam/setup";
import {
	OPENFOAM_SETUP_TOOLS,
	readOpenFOAMActivation,
	resolveOpenFOAMSelection,
	resolveOpenFOAMSelectionSync,
} from "../../../integrations/cfd/openfoam/selection";
import {
	findOpenFOAMActivationScript,
	findOpenFOAMActivationScriptAsync,
} from "../../../integrations/cfd/openfoam/probe";
import { OpenFOAMDetectionCache } from "../../../integrations/cfd/openfoam/detection-cache";
import { runOpenFOAMCommand } from "../../../integrations/cfd/openfoam/command";
import { createCfdDependencyProbe } from "../../../integrations/deps/cfd-probe";

let root = "",
	savedHome: string | undefined,
	savedBashrc: string | undefined;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "aerotui-openfoam-selection-"));
	savedHome = process.env.AEROTUI_HOME;
	savedBashrc = process.env.OPENFOAM_BASHRC;
	process.env.AEROTUI_HOME = join(root, "data");
	process.env.OPENFOAM_BASHRC = join(root, "unselected-bashrc");
	await writeFile(process.env.OPENFOAM_BASHRC, "# unselected\n");
});
afterEach(async () => {
	if (savedHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = savedHome;
	if (savedBashrc === undefined) delete process.env.OPENFOAM_BASHRC;
	else process.env.OPENFOAM_BASHRC = savedBashrc;
	await rm(root, { recursive: true, force: true });
});
async function candidate(name = "installation") {
	const project = join(root, name),
		activationScript = join(project, "etc/bashrc"),
		bin = join(project, "platforms/linux64GccDPInt32Opt/bin");
	await mkdir(join(project, "etc"), { recursive: true });
	await mkdir(bin, { recursive: true });
	await writeFile(activationScript, `touch '${join(root, "unexpected-execution")}'\n`, { mode: 0o600 });
	for (const key of OPENFOAM_SETUP_TOOLS)
		await writeFile(join(bin, key), `#!/bin/sh\ntouch '${join(root, "unexpected-execution")}'\n`, { mode: 0o700 });
	return { activationScript, gmshExecutable: join(bin, "gmsh") };
}
function evidence(plan: OpenFOAMSetupPlan) {
	return {
		facts: {
			activationScript: plan.activation.realPath,
			project: "OpenFOAM",
			projectDir: plan.projectDir,
			version: "13",
			tutorialsDir: join(plan.projectDir, "tutorials"),
			executablePaths: Object.fromEntries(OPENFOAM_SETUP_TOOLS.map((key) => [key, plan.tools[key].realPath])),
		},
		verification: {
			executableProbePassed: true,
			modelProbePassed: true,
			unsupportedReasons: [],
			modelEvidence: { iterations: 1, CL: 0, CD: 0.1, CM: 0 },
			fieldExportPassed: true,
			fieldEvidence: {
				iteration: 1,
				surfacePoints: 4,
				surfaceElements: 1,
				volumePoints: 8,
				volumeElements: 1,
				fields: ["p", "U"] as const,
			},
		},
	};
}
const activate = (plan: OpenFOAMSetupPlan) =>
	activateOpenFOAMSetup(plan, { approvedDigest: plan.digest, verify: async (fresh) => evidence(fresh) });

test("preview creates no setup directories and executes no selected program", async () => {
	const input = await candidate(),
		plan = await planOpenFOAMSetup(input);
	expect(plan.tools.foamRun.sha256).toMatch(/^[a-f0-9]{64}$/);
	expect(plan.operation.fields).toEqual(["p", "U"]);
	expect(await Bun.file(join(root, "unexpected-execution")).exists()).toBe(false);
	await expect(readFile(plan.destination)).rejects.toThrow();
	expect((await readOpenFOAMActivation()).revision).toBe("absent");
});
test("unapproved plans cannot run verification", async () => {
	const plan = await planOpenFOAMSetup(await candidate());
	let calls = 0;
	await expect(
		activateOpenFOAMSetup(plan, {
			approvedDigest: "unapproved",
			verify: async (fresh) => {
				calls++;
				return evidence(fresh);
			},
		}),
	).rejects.toThrow(/reviewed plan/);
	expect(calls).toBe(0);
});
test("successful selection is shared by async and legacy discovery and Gmsh reports", async () => {
	const plan = await planOpenFOAMSetup(await candidate());
	await activate(plan);
	expect((await resolveOpenFOAMSelection()).active?.tools.gmsh.realPath).toBe(plan.tools.gmsh.realPath);
	expect(await findOpenFOAMActivationScriptAsync()).toBe(plan.activation.realPath);
	expect(findOpenFOAMActivationScript()).toBe(plan.activation.realPath);
	const probe = createCfdDependencyProbe({ resolve: async () => ({ state: "found", path: "/unselected/gmsh" }) });
	const status = await probe("gmsh", { mode: "detect", signal: new AbortController().signal, features: ["openfoam"] });
	expect(status.path).toBe(plan.tools.gmsh.realPath);
	expect(await Bun.file(join(root, "unexpected-execution")).exists()).toBe(false);
});
test.each(["activation", "foamRun", "gmsh", "foamToVTK", "configuration"] as const)(
	"a changed %s rejects the stale plan before verification",
	async (key) => {
		const plan = await planOpenFOAMSetup(await candidate());
		let calls = 0;
		const path =
			key === "activation"
				? plan.activation.path
				: key === "configuration"
					? join(plan.projectDir, "etc/new-setting")
					: plan.tools[key].path;
		await writeFile(path, "changed\n");
		await expect(
			activateOpenFOAMSetup(plan, {
				approvedDigest: plan.digest,
				verify: async (fresh) => {
					calls++;
					return evidence(fresh);
				},
			}),
		).rejects.toThrow(/changed/);
		expect(calls).toBe(0);
	},
);
test.each(["failure", "cancel", "replacement"] as const)(
	"%s during replacement preserves the previous selection",
	async (mode) => {
		const original = await planOpenFOAMSetup(await candidate());
		await activate(original);
		const before = await readFile(original.destination, "utf8");
		const plan = await planOpenFOAMSetup(await candidate("replacement")),
			controller = new AbortController();
		await expect(
			activateOpenFOAMSetup(plan, {
				approvedDigest: plan.digest,
				signal: controller.signal,
				verify: async (fresh) => {
					if (mode === "failure") throw new Error("solver failed");
					if (mode === "cancel") controller.abort();
					if (mode === "replacement") await writeFile(fresh.tools.foamToVTK.path, "changed\n");
					return evidence(fresh);
				},
			}),
		).rejects.toThrow();
		expect(await readFile(original.destination, "utf8")).toBe(before);
	},
);
test("field evidence is mandatory even after a successful solver step", async () => {
	const plan = await planOpenFOAMSetup(await candidate());
	await expect(
		activateOpenFOAMSetup(plan, {
			approvedDigest: plan.digest,
			verify: async (fresh) => ({
				...evidence(fresh),
				verification: { ...evidence(fresh).verification, fieldExportPassed: false },
			}),
		}),
	).rejects.toThrow(/verification/);
	expect((await readOpenFOAMActivation()).active).toBeUndefined();
});
test("competing selection invalidates the earlier preview", async () => {
	const input = await candidate(),
		old = await planOpenFOAMSetup(input);
	await activate(old);
	let calls = 0;
	await expect(
		activateOpenFOAMSetup(old, {
			approvedDigest: old.digest,
			verify: async (fresh) => {
				calls++;
				return evidence(fresh);
			},
		}),
	).rejects.toThrow(/changed/);
	expect(calls).toBe(0);
});
test("cancellation after the atomic rename does not hide activation", async () => {
	const plan = await planOpenFOAMSetup(await candidate()),
		controller = new AbortController();
	const result = await activateOpenFOAMSetup(plan, {
		approvedDigest: plan.digest,
		signal: controller.signal,
		verify: async (fresh) => evidence(fresh),
		publish: async (from, to) => {
			await rename(from, to);
			controller.abort();
		},
	});
	expect((await readOpenFOAMActivation()).active?.generation).toBe(result.generation);
});
test.each(["removed-tool", "corrupt-record"] as const)("%s cannot fall back to another installation", async (mode) => {
	const plan = await planOpenFOAMSetup(await candidate());
	await activate(plan);
	if (mode === "removed-tool") await rm(plan.tools.foamRun.path);
	else await writeFile(plan.destination, "invalid-json\n");
	expect((await resolveOpenFOAMSelection()).error).toBeDefined();
	expect(resolveOpenFOAMSelectionSync().error).toBeDefined();
	expect(await findOpenFOAMActivationScriptAsync()).toBeNull();
	expect(findOpenFOAMActivationScript()).toBeNull();
});
test("symlinks inside the owned setup tree are rejected before writes", async () => {
	const input = await candidate();
	await mkdir(join(root, "data"), { mode: 0o700 });
	await mkdir(join(root, "other"), { mode: 0o700 });
	await symlink(join(root, "other"), join(root, "data/setups"));
	await expect(planOpenFOAMSetup(input)).rejects.toThrow(/symlink/);
});
test("selection changes invalidate a second cache instance even when the script is unchanged", async () => {
	const input = await candidate(),
		plan = await planOpenFOAMSetup(input),
		facts = evidence(plan).facts;
	let inspections = 0;
	const options = {
		find: async () => plan.activation.realPath,
		inspect: async () => {
			inspections++;
			return facts;
		},
		cacheDir: () => join(root, "independent-cache"),
	};
	const first = new OpenFOAMDetectionCache(options);
	expect(await first.detect()).not.toBeNull();
	expect(inspections).toBe(2);
	const second = new OpenFOAMDetectionCache(options);
	expect(await second.detect()).not.toBeNull();
	expect(inspections).toBe(2);
	await activate(plan);
	expect(await second.detect()).not.toBeNull();
	expect(inspections).toBe(4);
});

test("verification cannot publish facts for a different executable", async () => {
	const plan = await planOpenFOAMSetup(await candidate());
	await expect(
		activateOpenFOAMSetup(plan, {
			approvedDigest: plan.digest,
			verify: async (fresh) => {
				const result = evidence(fresh);
				result.facts.executablePaths.foamRun = "/different/foamRun";
				return result;
			},
		}),
	).rejects.toThrow(/inconsistent installation/);
	expect((await readOpenFOAMActivation()).active).toBeUndefined();
});

for (const mode of ["success", "failure", "cancel"] as const)
	test(`OpenFOAM case alias preserves the real case and cleans up after ${mode}`, async () => {
		const caseDir = join(root, "case with spaces");
		await mkdir(caseDir);
		await writeFile(join(caseDir, "mesh.msh"), "mesh");
		const controller = new AbortController();
		let aliasRoot: string | undefined;
		const operation = runOpenFOAMCommand(
			async (command) => {
				aliasRoot = command.cwd;
				expect(aliasRoot).not.toContain(" ");
				const alias = command.args[command.args.indexOf("-case") + 1];
				expect(alias).toBeDefined();
				expect(command.args.at(-1)).toBe(join(alias, "mesh.msh"));
				expect(await readFile(join(alias, "mesh.msh"), "utf8")).toBe("mesh");
				await writeFile(join(alias, "result"), "retained");
				if (mode === "failure") throw new Error("converter failed");
				if (mode === "cancel") controller.abort();
				return {
					success: mode === "success",
					code: mode === "success" ? 0 : null,
					signal: null,
					stdout: "",
					stderr: "",
					output: "",
					timedOut: false,
					cancelled: mode === "cancel",
					outputLimitExceeded: false,
					spawnFailed: false,
				};
			},
			{ args: ["gmshToFoam", "-case", caseDir, join(caseDir, "mesh.msh")], cwd: caseDir, signal: controller.signal },
		);
		if (mode === "failure") await expect(operation).rejects.toThrow(/converter failed/);
		else expect((await operation).success).toBe(mode === "success");
		expect(await readFile(join(caseDir, "result"), "utf8")).toBe("retained");
		expect(await Bun.file(join(aliasRoot!, "case/result")).exists()).toBe(false);
	});
