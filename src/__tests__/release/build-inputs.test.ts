import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectBuildInputs, verifyBuildInputs } from "../../../scripts/release/build-inputs";
import { sha256 } from "../../../scripts/release/manifest";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "aerotui-build-inputs-")); directories.push(root);
	await mkdir(join(root, "src"));
	for (const name of ["used", "unused"]) {
		await mkdir(join(root, "node_modules", name), { recursive: true });
		await writeFile(join(root, "node_modules", name, "package.json"), JSON.stringify({ name, version: "1.2.3", license: "MIT" }));
		await writeFile(join(root, "node_modules", name, "index.js"), "export const value = 1;");
	}
	await writeFile(join(root, "src/main.ts"), "import {value} from 'used'; console.log(value);");
	const inputs = Object.fromEntries(["src/main.ts", "node_modules/used/index.js", "node_modules/unused/index.js"].map(path => [path, { bytes: 50, imports: [] }]));
	const metafile: Bun.BuildMetafile = { inputs, outputs: { "./main.js": { bytes: 70, imports: [], exports: [], entryPoint: "src/main.ts", inputs: { "src/main.ts": { bytesInOutput: 50 }, "node_modules/used/index.js": { bytesInOutput: 20 }, "node_modules/unused/index.js": { bytesInOutput: 0 } } } } };
	const binary = Buffer.from("compiled fixture");
	return { root, metafile, binary, target: "bun-linux-x64" as const, nativeLibraries: [] };
}

describe("compiled build input inventory", () => {
	test("records contributing packages, excludes unused dependencies, and verifies bytes", async () => {
		const args = await fixture();
		const inventory = await collectBuildInputs({ ...args, metadataBase: args.root });
		expect(inventory.binarySha256).toBe(sha256(args.binary));
		expect(inventory.packages.map(pkg => `${pkg.name}@${pkg.version}`)).toEqual(["used@1.2.3"]);
		expect(inventory.inputs.map(input => input.path)).toEqual(["node_modules/used/index.js", "src/main.ts"]);
		await expect(verifyBuildInputs(inventory, args.root, args.binary, args.target)).resolves.toBeUndefined();
		await writeFile(join(args.root, "node_modules/used/index.js"), "changed after compilation");
		await expect(verifyBuildInputs(inventory, args.root, args.binary, args.target)).rejects.toThrow("input changed");
	});

	test("different roots produce identical inventory metadata", async () => {
		const first = await fixture(), second = await fixture();
		expect(await collectBuildInputs({ ...first, metadataBase: first.root })).toEqual(await collectBuildInputs({ ...second, metadataBase: second.root }));
	});

	test("refuses foreign paths and symlinked contributing files", async () => {
		const args = await fixture();
		args.metafile.outputs["./main.js"].inputs["../outside.js"] = { bytesInOutput: 5 };
		await expect(collectBuildInputs({ ...args, metadataBase: args.root })).rejects.toThrow("outside");
		delete args.metafile.outputs["./main.js"].inputs["../outside.js"];
		await rm(join(args.root, "src/main.ts"));
		await symlink(join(args.root, "node_modules/used/index.js"), join(args.root, "src/main.ts"));
		await expect(collectBuildInputs({ ...args, metadataBase: args.root })).rejects.toThrow("symlink");
	});

	test("rejects changed package metadata, target, binary and missing input graph", async () => {
		const args = await fixture();
		const inventory = await collectBuildInputs({ ...args, metadataBase: args.root });
		await expect(verifyBuildInputs(inventory, args.root, Buffer.from("other binary"), args.target)).rejects.toThrow("binary");
		await expect(verifyBuildInputs(inventory, args.root, args.binary, "bun-linux-arm64")).rejects.toThrow("target");
		await writeFile(join(args.root, "node_modules/used/package.json"), JSON.stringify({ name: "used", version: "9.0.0" }));
		await expect(verifyBuildInputs(inventory, args.root, args.binary, args.target)).rejects.toThrow("package metadata changed");
		await expect(collectBuildInputs({ ...args, metadataBase: args.root, metafile: { inputs: {}, outputs: {} } })).rejects.toThrow("empty");
	});
});
