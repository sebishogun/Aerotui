import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CfdError } from "../../../integrations/cfd/errors";
import { discoverSu2Artifacts } from "../../../integrations/cfd/su2/artifacts";

let home = "";
let ownedRoot = "";
let caseDir = "";

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "aerotui-su2-artifacts-"));
	ownedRoot = join(home, "runs", "su2");
	caseDir = join(ownedRoot, "case-test");
	mkdirSync(caseDir, { recursive: true });
});

afterEach(() => {
	if (home) rmSync(home, { recursive: true, force: true });
});

function writeArtifact(name: string, contents: string): string {
	const path = join(caseDir, name);
	writeFileSync(path, contents);
	return path;
}

function thrownCfdError(run: () => unknown): CfdError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(CfdError);
		return error as CfdError;
	}
	throw new Error("expected a CfdError");
}

describe("SU2 artifact discovery", () => {
	test("returns bounded lazy descriptors for fixed history, surface, restart, and VTU names", () => {
		const files = [
			["history.csv", "history"],
			["surface_flow.csv", "surface-current"],
			["surface_flow_00025.csv", "surface-snapshot"],
			["restart_flow.csv", "restart-ascii"],
			["restart_flow_00025.dat", "restart-binary"],
			["flow.vtu", "volume-current"],
			["flow_00025.vtu", "volume-snapshot"],
		] as const;
		for (const [name, contents] of files) writeArtifact(name, contents);
		writeArtifact("mesh.su2", "input mesh");
		writeArtifact("other.vtu", "not a preset-owned output");

		const artifacts = discoverSu2Artifacts({ ownedRoot, caseDir });

		expect(artifacts.map(({ kind, path, format }) => ({ kind, name: path.split(/[\\/]/).at(-1), format }))).toEqual([
			{ kind: "log", name: "history.csv", format: "su2-history-csv" },
			{ kind: "surface", name: "surface_flow.csv", format: "csv" },
			{ kind: "surface", name: "surface_flow_00025.csv", format: "csv" },
			{ kind: "restart", name: "restart_flow.csv", format: "su2-restart-ascii" },
			{ kind: "restart", name: "restart_flow_00025.dat", format: "su2-restart-binary" },
			{ kind: "volume", name: "flow.vtu", format: "vtu" },
			{ kind: "volume", name: "flow_00025.vtu", format: "vtu" },
		]);
		expect(artifacts.map((artifact) => artifact.bytes)).toEqual(
			files.map(([name]) => statSync(join(caseDir, name)).size),
		);
		expect(artifacts.every((artifact) => !("sha256" in artifact))).toBe(true);
		expect(Object.isFrozen(artifacts)).toBe(true);
		expect(artifacts.every(Object.isFrozen)).toBe(true);
	});

	test("rejects a missing required history file", () => {
		writeArtifact("flow.vtu", "volume");
		const error = thrownCfdError(() => discoverSu2Artifacts({ ownedRoot, caseDir }));

		expect(error.code).toBe("malformed-output");
		expect(error.backend).toBe("su2");
		expect(error.message).toMatch(/history\.csv/i);
	});

	test("rejects ambiguous required history files", () => {
		writeArtifact("history.csv", "current");
		writeArtifact("history_00025.csv", "snapshot");
		const error = thrownCfdError(() => discoverSu2Artifacts({ ownedRoot, caseDir }));

		expect(error.code).toBe("malformed-output");
		expect(error.message).toMatch(/ambiguous.*history/i);
	});

	test("rejects a case outside the canonical owned root", () => {
		const outside = join(home, "outside-case");
		mkdirSync(outside);
		writeFileSync(join(outside, "history.csv"), "outside");
		const error = thrownCfdError(() => discoverSu2Artifacts({ ownedRoot, caseDir: outside }));

		expect(error.code).toBe("malformed-output");
		expect(error.message).toMatch(/outside.*owned root/i);
	});

	test("does not follow case or result symlinks", () => {
		if (process.platform === "win32") return;
		const outside = join(home, "outside");
		mkdirSync(outside);
		writeFileSync(join(outside, "history.csv"), "outside history");
		const caseLink = join(ownedRoot, "case-link");
		symlinkSync(outside, caseLink, "dir");
		const caseError = thrownCfdError(() =>
			discoverSu2Artifacts({ ownedRoot, caseDir: caseLink }),
		);
		expect(caseError.message).toMatch(/symbolic link/i);

		writeArtifact("history.csv", "owned history");
		const outsideSurface = join(outside, "surface.csv");
		writeFileSync(outsideSurface, "precious surface");
		symlinkSync(outsideSurface, join(caseDir, "surface_flow.csv"));
		const artifacts = discoverSu2Artifacts({ ownedRoot, caseDir });

		expect(artifacts.map((artifact) => artifact.kind)).toEqual(["log"]);
		expect(lstatSync(join(caseDir, "surface_flow.csv")).isSymbolicLink()).toBe(true);
		expect(readFileSync(outsideSurface, "utf8")).toBe("precious surface");
	});

	test("stops when the configured file-count bound is exceeded", () => {
		writeArtifact("history.csv", "history");
		writeArtifact("flow.vtu", "current");
		writeArtifact("flow_00001.vtu", "snapshot");
		const error = thrownCfdError(() =>
			discoverSu2Artifacts({ ownedRoot, caseDir, maximumFiles: 2 }),
		);

		expect(error.code).toBe("malformed-output");
		expect(error.message).toMatch(/more than 2 files/i);
	});

	test("ignores matching directories and unrelated files", () => {
		writeArtifact("history.csv", "history");
		mkdirSync(join(caseDir, "flow.vtu"));
		writeArtifact("history-copy.csv", "not history");
		const artifacts = discoverSu2Artifacts({ ownedRoot, caseDir });

		expect(artifacts).toHaveLength(1);
		expect(artifacts[0]?.path).toBe(join(caseDir, "history.csv"));
		expect(existsSync(join(caseDir, "flow.vtu"))).toBe(true);
	});
});
