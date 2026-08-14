import { beforeEach, describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import type { VSPModel } from "../../integrations/openvsp/types";
import { findCommand } from "../../tui/components/CommandMode";
import {
	selectAirfoil,
	setEditorVimMode,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";
import {
	loadVspModelIntoStore,
	setVspResults,
	vspGeoms,
	vspModel,
	vspResults,
} from "../../tui/stores/vspStore";

const noop = (): void => {};

beforeEach(() => {
	selectAirfoil(generateNACA4("2412"));
	setEditorVimMode(false);
	setStatusMessage(null);
});

describe(":set vim", () => {
	test("turns the global editor vim mode on and off via the shared setter", () => {
		expect(state.editorVimMode).toBe(false);

		findCommand("set")!.action(["vim", "on"], noop, noop);
		expect(state.editorVimMode).toBe(true);
		expect(state.statusMessage).toBe("Vim mode ON");

		findCommand("set")!.action(["vim", "off"], noop, noop);
		expect(state.editorVimMode).toBe(false);
		expect(state.statusMessage).toBe("Vim mode OFF");
	});

	test("accepts the numeric and boolean spellings", () => {
		findCommand("set")!.action(["vim", "1"], noop, noop);
		expect(state.editorVimMode).toBe(true);
		findCommand("set")!.action(["vim", "false"], noop, noop);
		expect(state.editorVimMode).toBe(false);
	});

	test("an invalid vim value shows usage and does not mutate", () => {
		findCommand("set")!.action(["vim", "maybe"], noop, noop);
		expect(state.editorVimMode).toBe(false);
		expect(state.statusMessage).toContain("Invalid vim");
	});

	test("a missing vim value shows usage and does not mutate", () => {
		findCommand("set")!.action(["vim"], noop, noop);
		expect(state.editorVimMode).toBe(false);
		expect(state.statusMessage).toContain("Usage: :set <param> <value>");
	});
});

describe("geometry commands", () => {
	for (const [name, args] of [
		["tfac", ["1.2"]],
		["cfac", ["1.5"]],
		["tset", ["15"]],
		["flap", ["10", "0.75"]],
	] as const) {
		test(`${name} replaces the selected geometry and clears stale Kulfan data`, async () => {
			const before = state.selectedAirfoil!;
			const beforeId = before.id;
			const beforeY = [...before.coordinates!.y];
			await findCommand(name)!.action([...args], noop, noop);

			expect(state.selectedAirfoil?.id).not.toBe(beforeId);
			expect(state.selectedAirfoil?.coordinates?.y).not.toEqual(beforeY);
			expect(state.selectedAirfoil?.kulfan).toBeUndefined();
		});
	}
});

describe("VSP load action", () => {
	test("publishes the loaded model and clears prior analysis", async () => {
		const model: VSPModel = {
			name: "Loaded Aircraft",
			filePath: "/tmp/loaded.vsp3",
			modified: false,
			geometries: [
				{ id: "wing-1", name: "Wing", type: "WING", children: [] },
			],
		};
		let publishedPath = "";
		setVspResults([
			{
				alpha: 0,
				beta: 0,
				mach: 0,
				CL: 0,
				CDi: 0,
				CY: 0,
				CMx: 0,
				CMy: 0,
				CMz: 0,
				CFx: 0,
				CFy: 0,
				CFz: 0,
				E: 0,
				converged: true,
			},
		]);

		await loadVspModelIntoStore("/tmp/loaded.vsp3", {
			loadModel: async () => model,
			publishModel: (path) => {
				publishedPath = path;
			},
		});

		expect(publishedPath).toBe("/tmp/loaded.vsp3");
		expect(vspModel()).toEqual(model);
		expect(vspGeoms()).toEqual(model.geometries);
		expect(vspResults()).toEqual([]);
	});
});
