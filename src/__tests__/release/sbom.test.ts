import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { normalizeSpdx, validateSpdxDocument } from "../../../scripts/release/generate-sbom";
import { SYFT_VERSION } from "../../../scripts/release/syft-pins";
import type { BuildInputs } from "../../../scripts/release/build-inputs";
import { assetFor, sha256 } from "../../../scripts/release/manifest";

const inventory: BuildInputs = { schemaVersion: 2, target: "bun-linux-x64", bunVersion: "1.3.14", binarySha256: "a".repeat(64),
	inputs: [{ path: "node_modules/example/index.js", size: 3, sha256: "b".repeat(64), bytesInOutput: 3 }],
	packages: [{ name: "example", version: "1.0.0", manifestPath: "node_modules/example/package.json", manifestSha256: "c".repeat(64) }], nativeLibraries: [], externalImports: [] };
const context = { version: "0.7.2", sourceCommit: "d".repeat(40), sourceDateEpoch: 1788307200, target: "bun-linux-x64" as const,
	archive: assetFor("0.7.2", "aerotui-0.7.2-linux-x64.tar.gz", Buffer.from("archive fixture")) };
function scan() {
	return { spdxVersion: "SPDX-2.3", dataLicense: "CC0-1.0", SPDXID: "SPDXRef-DOCUMENT", name: "scan", documentNamespace: `https://example.org/${crypto.randomUUID()}`,
		creationInfo: { created: new Date().toISOString(), creators: [`Tool: syft-${SYFT_VERSION}`] },
		packages: [{ SPDXID: "SPDXRef-DocumentRoot-Directory-scan", name: "scan", versionInfo: "0.7.2", downloadLocation: "NOASSERTION" }, { SPDXID: "SPDXRef-example", name: "example", versionInfo: "1.0.0", downloadLocation: "NOASSERTION" }],
		files: [{ SPDXID: "SPDXRef-directory", fileName: "", checksums: [{ algorithm: "SHA1", checksumValue: "0".repeat(40) }] },
			{ SPDXID: "SPDXRef-executable", fileName: "aerotui", checksums: [{ algorithm: "SHA256", checksumValue: inventory.binarySha256 }] },
			{ SPDXID: "SPDXRef-manifest", fileName: "node_modules/example/package.json", checksums: [{ algorithm: "SHA256", checksumValue: "c".repeat(64) }] }],
		relationships: [{ spdxElementId: "SPDXRef-DOCUMENT", relatedSpdxElement: "SPDXRef-DocumentRoot-Directory-scan", relationshipType: "DESCRIBES" }] };
}
describe("compiled-input SPDX evidence", () => {
	test("uses the unmodified pinned SPDX 2.3 schema", () => {
		expect(sha256(readFileSync(new URL("../../../scripts/release/spdx-schema.json", import.meta.url)))).toBe("239208b7ac287b3cf5d9a9af23f9d69863971102a5e1587a27a398b43490b89b");
	});
	test("normalizes only volatile scan metadata and records actual artifact identities", () => {
		const first = scan(), second = scan(); second.files.reverse(); second.packages.reverse();
		expect(normalizeSpdx(first, inventory, context)).toEqual(normalizeSpdx(second, inventory, context));
		const result = JSON.parse(normalizeSpdx(first, inventory, context).toString());
		expect(result.creationInfo.created).toBe("2026-09-02T00:00:00Z");
		expect(result.files).toHaveLength(2);
		expect(result.packages.map((pkg: { name: string }) => pkg.name).sort()).toEqual(["aerotui", "bun", "example"]);
		expect(result.comment).toContain("not a reviewed transitive native-runtime SBOM");
		expect(() => validateSpdxDocument(result)).not.toThrow();
	});
	test("the official schema rejects nonstandard document fields", () => {
		const data = scan(); Object.assign(data, { documentComment: "This field is not in SPDX 2.3" });
		expect(() => validateSpdxDocument(data)).toThrow("schema validation");
	});
	test("preserves scanner relationship comments", () => {
		const data = scan();
		Object.assign(data.relationships[0], { comment: "Observed by javascript-package-cataloger" });
		const result = JSON.parse(normalizeSpdx(data, inventory, context).toString());
		expect(result.relationships.some((edge: { comment?: string }) => edge.comment === "Observed by javascript-package-cataloger")).toBe(true);
	});
	test.each(["missing package", "wrong version", "wrong binary", "omitted file", "unknown file", "dangling edge"])("rejects %s", name => {
		const data = scan();
		if (name === "missing package") data.packages.pop();
		if (name === "wrong version") data.packages[1].versionInfo = "9.0.0";
		if (name === "wrong binary") data.files[1].checksums[0].checksumValue = "f".repeat(64);
		if (name === "omitted file") data.files.pop();
		if (name === "unknown file") data.files[0].fileName = "../private";
		if (name === "dangling edge") data.relationships[0].relatedSpdxElement = "SPDXRef-missing";
		expect(() => normalizeSpdx(data, inventory, context)).toThrow();
	});

	test("normalizes Windows Syft scan-root (including 8.3 short/long aliases) and backslash paths without leaking private directories", () => {
		const winShortRoot = "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\aerotui-sbom-rJrTsv\\input";
		const winScanRoot = "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\aerotui-sbom-rJrTsv\\input";
		const winInventory: BuildInputs = {
			...inventory,
			target: "bun-windows-x64",
		};
		const winContext = {
			...context,
			target: "bun-windows-x64" as const,
			archive: assetFor("0.7.2", "aerotui-0.7.2-windows-x64.zip", Buffer.from("archive fixture")),
			scanRoot: [winShortRoot, winScanRoot],
		};
		const data = scan();
		Object.assign(data.packages[1], {
			sourceInfo: `acquired package info from installed node module manifest file: ${winScanRoot}\\node_modules\\example\\package.json`,
		});
		data.files = [
			{ SPDXID: "SPDXRef-root", fileName: winScanRoot, checksums: [{ algorithm: "SHA1", checksumValue: "0".repeat(40) }] },
			{ SPDXID: "SPDXRef-dir", fileName: `${winScanRoot}\\node_modules\\example`, checksums: [{ algorithm: "SHA1", checksumValue: "0".repeat(40) }] },
			{ SPDXID: "SPDXRef-executable", fileName: `${winScanRoot}\\aerotui.exe`, checksums: [{ algorithm: "SHA256", checksumValue: inventory.binarySha256 }] },
			{ SPDXID: "SPDXRef-manifest", fileName: "node_modules\\example\\package.json", checksums: [{ algorithm: "SHA256", checksumValue: "c".repeat(64) }] },
		];
		const out = normalizeSpdx(data, winInventory, winContext);
		const text = out.toString("utf8");
		expect(text.toLowerCase()).not.toContain("runneradmin");
		expect(text.toLowerCase()).not.toContain("aerotui-sbom-");
		const parsed = JSON.parse(text);
		expect(parsed.files.map((file: { fileName: string }) => file.fileName).sort()).toEqual([
			"aerotui.exe",
			"node_modules/example/package.json",
		]);
		expect(parsed.packages.find((pkg: { name: string }) => pkg.name === "example").sourceInfo).toBe(
			"acquired package info from installed node module manifest file: /node_modules/example/package.json",
		);
		expect(() => validateSpdxDocument(parsed)).not.toThrow();

		// Files outside scanRoot must still fail closed.
		const outside = scan();
		outside.files[0] = { SPDXID: "SPDXRef-evil", fileName: "C:\\Windows\\win.ini", checksums: [{ algorithm: "SHA1", checksumValue: "0".repeat(40) }] };
		expect(() => normalizeSpdx(outside, winInventory, winContext)).toThrow("Unexpected scanner file");
	});
});
