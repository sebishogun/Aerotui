import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectGmshMesh, visitGmshMesh } from "../../../integrations/cfd/mesh/inspect";
import { readGmshPlanarMesh } from "../../../integrations/cfd/mesh/planar";
import { MeshPreviewLoader } from "../../../integrations/cfd/mesh/preview-loader";

const valid = await readFile(new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url), "utf8");
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("Gmsh parser allocation bounds", () => {
	test("rejects impossible node declarations before allocation or visitor notification", () => {
		for (const count of [1_000_000, Number.MAX_SAFE_INTEGER]) {
			let reachedAllocation = false;
			expect(() => visitGmshMesh(bytes(`$Nodes\n${count}\n$EndNodes\n`), {
				startNodes() {
					reachedAllocation = true;
					// Abort before the old reader can allocate from this declaration.
					throw new Error("unchecked allocation reached");
				},
			})).toThrow("declared node count");
			expect(reachedAllocation).toBe(false);
		}
	});

	for (const [label, input] of [
		["node fields", valid.replace("1 0 0 0", `1 ${"0 ".repeat(10_000)}`)],
		["element fields", valid.replace("6 6 2 5 1 1 2 3 4 5 6", `6 6 2 5 1 ${"1 ".repeat(10_000)}`)],
		["format metadata", valid.replace("2.2 0 8", `2.2 0 8 ${"0 ".repeat(10_000)}`)],
		["unrecognized lines", `${" ".repeat(20_000)}\n${valid}`],
	] as const) {
		test(`bounds ${label} before expanding numeric fields or metadata`, () => {
			for (const parse of [inspectGmshMesh, readGmshPlanarMesh]) {
				expect(() => parse(bytes(input))).toThrow("mesh line exceeds");
			}
		});
	}

	test("preserves valid LF/CRLF files with scientific notation and generously spaced records", () => {
		const spaced = valid.replace("1 0 0 0", `1${" ".repeat(1_024)}+0.0e+0\t0\t-0`);
		for (const input of [spaced, spaced.replaceAll("\n", "\r\n")]) {
			expect(inspectGmshMesh(bytes(input)).cellCount).toBe(1);
			expect(readGmshPlanarMesh(bytes(input)).edges.length).toBe(6);
		}
	});

	test("background loading rejects oversized records and recovers without caching the failure", async () => {
		const directory = await mkdtemp(join(tmpdir(), "aerotui-mesh-bounds-"));
		const loader = new MeshPreviewLoader();
		const request = { path: join(directory, "airfoil.msh"), contextKey: "mesh-bounds" };
		try {
			await writeFile(request.path, valid.replace("2.2 0 8", `2.2 0 8 ${"0 ".repeat(10_000)}`));
			await expect(loader.load(request)).rejects.toMatchObject({ code: "invalid-mesh" });
			await writeFile(request.path, valid);
			const recovered = await loader.load(request);
			expect(recovered.cacheHit).toBe(false);
			expect(recovered.mesh.inspection.cellCount).toBe(1);
			expect((await loader.load(request)).cacheHit).toBe(true);
		} finally {
			await loader.dispose();
			await rm(directory, { recursive: true, force: true });
		}
	});
});
