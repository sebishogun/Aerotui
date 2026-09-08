import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { Show, createSignal } from "solid-js";
import { testRender } from "@opentui/solid";
import type { TestRendererSetup } from "@opentui/core/testing";
import * as service from "../../integrations/openfoam/service";
import { createCfdFieldViewer } from "../../tui/components/cfd/CfdFieldViewer";
let setup: TestRendererSetup | undefined;
afterEach(() => { setup?.renderer.destroy(); setup = undefined; mock.restore(); });
const field = (value: number): service.SurfaceField => ({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), scalars: new Float32Array([value, value, value]), field: "p", range: [value, value + 1] });
async function settle() { await setup!.flush(); await new Promise(resolve => setTimeout(resolve, 5)); await setup!.flush(); }

test("a late field extraction cannot replace the current case", async () => {
	let release!: (field: service.SurfaceField) => void;
	spyOn(service, "extractVolumeField").mockImplementation(path => path === "/old" ? new Promise(done => { release = done; }) : Promise.resolve(field(42)));
	const [path, setPath] = createSignal("/old");
	setup = await testRender(() => createCfdFieldViewer({ caseDir: path, fields: () => ["p"], external: () => true, active: () => false, message: () => {} }).view(), { width: 80, height: 24 });
	await settle(); setPath("/new"); await settle(); expect(setup.captureCharFrame()).toContain("42.0");
	release(field(7)); await settle(); expect(setup.captureCharFrame()).toContain("42.0"); expect(setup.captureCharFrame()).not.toContain("7.00");
});

test("case changes and disabled overlays suppress stale glyph and streamline errors", async () => {
	let rejectGlyph!: (error: Error) => void, rejectStream!: (error: Error) => void;
	spyOn(service, "extractVolumeField").mockResolvedValue(field(42));
	spyOn(service, "extractVelocityGlyphs").mockImplementation(path => path === "/old" ? new Promise((_done, reject) => { rejectGlyph = reject; }) : Promise.resolve({ positions: new Float32Array(), scalars: new Float32Array(), range: [0, 1] }));
	spyOn(service, "extractStreamlines").mockImplementation(() => new Promise((_done, reject) => { rejectStream = reject; }));
	const [path, setPath] = createSignal("/old"); let viewer!: ReturnType<typeof createCfdFieldViewer>;
	setup = await testRender(() => { viewer = createCfdFieldViewer({ caseDir: path, fields: () => ["p"], external: () => true, active: () => false, message: () => {} }); return viewer.view(); }, { width: 80, height: 24 });
	await settle(); viewer.handleKey({ name: "g" }, true); await settle(); setPath("/new"); await settle(); rejectGlyph(new Error("old glyph failure"));
	viewer.handleKey({ name: "s" }, true); await settle(); viewer.handleKey({ name: "s" }, true); await settle(); rejectStream(new Error("old stream failure")); await settle();
	const frame = setup.captureCharFrame(); expect(frame).not.toContain("old glyph failure"); expect(frame).not.toContain("old stream failure"); expect(frame).toContain("42.0");
});

test("field viewing can remount after switching to the mesh preview", async () => {
	spyOn(service, "extractVolumeField").mockResolvedValue(field(42));
	const [visible, setVisible] = createSignal(true);
	setup = await testRender(() => {
		const viewer = createCfdFieldViewer({ caseDir: () => "/retained", fields: () => ["p"], external: () => true, active: () => false, message: () => {} });
		return <Show when={visible()}>{viewer.view()}</Show>;
	}, { width: 80, height: 24 });
	await settle(); expect(setup.captureCharFrame()).toContain("42.0");
	setVisible(false); await settle(); expect(setup.captureCharFrame()).not.toContain("42.0");
	setVisible(true); await settle(); expect(setup.captureCharFrame()).toContain("42.0");
});
