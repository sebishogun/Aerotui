import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VSPGeomInfo, WingGeomParams } from "../../integrations/openvsp/types";
import {
	createWingViaVspscript,
	setVspGeoms,
	setVspModel,
	setVspModelTris,
	setVspView,
	vspGeoms,
	vspModel,
	vspModelTris,
	vspView,
} from "../../tui/stores/vspStore";

const wingParams: WingGeomParams = {
	name: "Test Wing",
	span: 12,
	rootChord: 1.5,
	tipChord: 1.0,
	sweep: 2,
	dihedral: 3,
};

let tempHome = "";

beforeEach(() => {
	// Fake-environment hygiene: every write the helper makes lands in a throwaway
	// home. VSP_TEMP_MODEL_PATH is fixed at service-module load, so set the env
	// before the FIRST import of the service module (inside the tests below) —
	// getDataDir itself is read at call time.
	tempHome = mkdtempSync(join(tmpdir(), "aerotui-vsp-create-"));
	process.env.AEROTUI_HOME = tempHome;
	setSystemTime(new Date("2026-08-30T12:00:00Z"));
	setVspModel(null);
	setVspGeoms([]);
	setVspModelTris([]);
	setVspView("status");
});

afterEach(() => {
	setVspModel(null);
	setVspGeoms([]);
	setVspModelTris([]);
	setVspView("status");
	delete process.env.AEROTUI_HOME;
	setSystemTime();
	rmSync(tempHome, { recursive: true, force: true });
});

const createdOutputPath = (): string => join(tempHome, "models", `wing_${Date.now()}.vsp3`);

// The exact session path the REAL publishModelToSession/publishSessionModel write
// to. Imported lazily AFTER AEROTUI_HOME is set so the module-level constant
// points at the temp home.
const sessionModelPath = async (): Promise<string> => {
	const { VSP_TEMP_MODEL_PATH } = await import("../../integrations/openvsp/service");
	return VSP_TEMP_MODEL_PATH;
};

describe("vspscript wing creation branch (pythonApiAvailable: false)", () => {
	test("stores the actual returned geometry and switches to the Model view with zero Python loader calls", async () => {
		// A vspscript-only installation: the fake vspscript returns the real geom
		// id/type/name from its own run — the store must reflect THOSE, and the
		// flow must never touch a Python loader (there is none to touch).
		const calls: string[] = [];
		const geomId = "Geom_7F3A2C";
		const deps = {
			createWing: async (params: WingGeomParams, outputPath: string) => {
				calls.push("createWing");
				expect(params).toEqual(wingParams);
				expect(outputPath).toBe(createdOutputPath());
				writeFileSync(outputPath, "fake vsp3 payload");
				return {
					success: true,
					output:
						"Wing created: Test Wing (span=12m)\n" +
						`AEROTUI_META:{"geomId":"${geomId}","name":"Test Wing","type":"WING"}`,
					model: {
						name: `wing_${Date.now()}`,
						filePath: outputPath,
						geometries: [
							{ id: geomId, name: "Test Wing", type: "WING", children: [] } satisfies VSPGeomInfo,
						],
						modified: false,
					},
				};
			},
			publishModel: async (path: string) => {
				calls.push("publishModel");
				copyFileSync(path, await sessionModelPath());
			},
		};

		const outcome = await createWingViaVspscript(wingParams, deps);

		expect(outcome.ok).toBe(true);
		// The only calls that happened are the vspscript create and the session
		// publish — no Python loader was constructed or invoked.
		expect(calls).toEqual(["createWing", "publishModel"]);
		// The store holds the ACTUAL fake-returned geom id/type/name, the
		// parametric tris, and the view switched to model immediately.
		expect(vspModel()).toEqual({
			name: `wing_${Date.now()}`,
			filePath: createdOutputPath(),
			geometries: [{ id: geomId, name: "Test Wing", type: "WING", children: [] }],
			modified: false,
		});
		expect(vspGeoms()).toEqual([{ id: geomId, name: "Test Wing", type: "WING", children: [] }]);
		expect(vspModelTris().length).toBeGreaterThan(0);
		expect(vspView()).toBe("model");
		// The .vsp3 was published to the EXACT session path under the temp home.
		expect(existsSync(await sessionModelPath())).toBe(true);
	});

	test("reports missing/malformed metadata without claiming a model", async () => {
		const deps = {
			createWing: async () => ({
				success: true,
				output: "Wing created: Test Wing (span=12m)",
				// no model — the metadata record was missing/malformed
			}),
			publishModel: () => {
				throw new Error("must not publish without model metadata");
			},
		};

		const outcome = await createWingViaVspscript(wingParams, deps);

		expect(outcome.ok).toBe(false);
		expect(outcome.error).toContain("metadata");
		// Prior store state and view are left intact — nothing was claimed.
		expect(vspModel()).toBeNull();
		expect(vspGeoms()).toEqual([]);
		expect(vspModelTris()).toEqual([]);
		expect(vspView()).toBe("status");
	});

	test("reports a vspscript create/write failure without touching the store", async () => {
		const deps = {
			createWing: async () => ({ success: false, output: "", error: "vspscript crashed" }),
			publishModel: () => {
				throw new Error("must not publish on failure");
			},
		};

		const outcome = await createWingViaVspscript(wingParams, deps);

		expect(outcome.ok).toBe(false);
		expect(outcome.error).toContain("vspscript crashed");
		expect(vspModel()).toBeNull();
		expect(vspGeoms()).toEqual([]);
		expect(vspView()).toBe("status");
	});

	test("reports session publication failure without touching the store", async () => {
		const outputPath = createdOutputPath();
		const deps = {
			createWing: async () => ({
				success: true,
				model: {
					name: "Test Wing",
					filePath: outputPath,
					geometries: [
						{
							id: "Wing_1",
							name: "Test Wing",
							type: "WING",
							children: [],
						} satisfies VSPGeomInfo,
					],
					modified: false,
				},
			}),
			publishModel: () => {
				throw new Error("session disk full");
			},
		};

		const outcome = await createWingViaVspscript(wingParams, deps);

		expect(outcome.ok).toBe(false);
		expect(outcome.error).toContain("session disk full");
		expect(vspModel()).toBeNull();
		expect(vspGeoms()).toEqual([]);
		expect(vspModelTris()).toEqual([]);
		expect(vspView()).toBe("status");
	});

	test("waits for asynchronous session publication before touching the store", async () => {
		let releasePublication = () => {};
		const publicationGate = new Promise<void>((resolve) => {
			releasePublication = resolve;
		});
		const outputPath = createdOutputPath();
		const pending = createWingViaVspscript(wingParams, {
			createWing: async () => ({
				success: true,
				model: {
					name: "Test Wing",
					filePath: outputPath,
					geometries: [
						{
							id: "Wing_1",
							name: "Test Wing",
							type: "WING",
							children: [],
						} satisfies VSPGeomInfo,
					],
					modified: false,
				},
			}),
			publishModel: async () => publicationGate,
		});

		await Promise.resolve();
		const modelBeforePublication = vspModel();
		releasePublication();
		const outcome = await pending;

		expect(modelBeforePublication).toBeNull();
		expect(outcome.ok).toBe(true);
		expect(vspModel()?.name).toBe("Test Wing");
		expect(vspView()).toBe("model");
	});
});
