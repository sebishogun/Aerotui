/**
 * OpenVSP FEA bridge — pure-logic unit tests.
 *
 * These run in CI without OpenVSP installed: they cover the part-type enum
 * mapping, human labels, output-dir contract, and the subprocess-crash
 * interpreter (the safety net that keeps a mesher segfault from looking like a
 * generic "exited with code null"). The live bridge (addStructure/addPart/
 * computeMesh) is exercised by the e2e harness against a real OpenVSP install.
 */

import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	FEA_PART_TYPE_NUM,
	type FeaPartType,
	feaMeshArtifactPaths,
	feaPartTypeLabel,
	getFeaOutputDir,
} from "../../../integrations/openvsp/fea";
import { interpretVSPCrash, getVSPTempDir } from "../../../integrations/openvsp/service";

describe("FEA part-type enum", () => {
	// Values must match OpenVSP's FEA_PART_TYPE enum exactly — a wrong number
	// silently builds the wrong part kind.
	test("maps each kind to its OpenVSP enum value", () => {
		expect(FEA_PART_TYPE_NUM.slice).toBe(0);
		expect(FEA_PART_TYPE_NUM.rib).toBe(1);
		expect(FEA_PART_TYPE_NUM.spar).toBe(2);
		expect(FEA_PART_TYPE_NUM.fixpoint).toBe(3);
		expect(FEA_PART_TYPE_NUM.dome).toBe(4);
		expect(FEA_PART_TYPE_NUM.ribarray).toBe(5);
		expect(FEA_PART_TYPE_NUM.trim).toBe(8);
		expect(FEA_PART_TYPE_NUM.polyspar).toBe(9);
	});

	test("every kind has a unique enum value", () => {
		const values = Object.values(FEA_PART_TYPE_NUM);
		expect(new Set(values).size).toBe(values.length);
	});

	test("every kind has a non-empty human label", () => {
		for (const kind of Object.keys(FEA_PART_TYPE_NUM) as FeaPartType[]) {
			expect(feaPartTypeLabel(kind).length).toBeGreaterThan(0);
		}
	});

	test("labels are distinct and human-readable", () => {
		expect(feaPartTypeLabel("rib")).toBe("Rib");
		expect(feaPartTypeLabel("spar")).toBe("Spar");
		expect(feaPartTypeLabel("polyspar")).toBe("Poly-spar");
		expect(feaPartTypeLabel("fixpoint")).toBe("Fix point");
	});
});

describe("FEA output dir", () => {
	// Round-1 finding: the old FEA_OUTPUT_DIR was a predictable world-writable
	// /tmp/aerotui-vsp-fea name. The output dir must now live inside the
	// owner-private VSP workspace (under the AEROTUI data dir).
	test("lives inside the owner-private VSP workspace", () => {
		expect(getFeaOutputDir().startsWith(join(getVSPTempDir()))).toBe(true);
		expect(getFeaOutputDir()).toContain("fea");
	});

	test("is not the legacy predictable /tmp name", () => {
		expect(getFeaOutputDir()).not.toBe(join(tmpdir(), "aerotui-vsp-fea"));
	});
});

describe("FEA mesh artifact paths", () => {
	// A fixed struct_<index> name let one geometry's mesh silently become another
	// geometry's mesh (round-1 finding) — every computeMesh call must get its own
	// unique artifact set, distinct across geomId, structIndex, calls AND the
	// process that meshes (concurrent AeroTUI processes share AEROTUI_HOME, so a
	// per-process seq alone collides at seq 0 — round-2 finding).
	const PID_A = 1001;
	const PID_B = 1002;

	test("differs across geomId for the same structIndex", () => {
		const a = feaMeshArtifactPaths("Geom_1", 0, 0, "/tmp/x", PID_A);
		const b = feaMeshArtifactPaths("Geom_2", 0, 0, "/tmp/x", PID_A);
		expect(a.stlPath).not.toBe(b.stlPath);
		expect(a.calculixPath).not.toBe(b.calculixPath);
	});

	test("differs across structIndex for the same geomId", () => {
		const a = feaMeshArtifactPaths("Geom_1", 0, 0, "/tmp/x", PID_A);
		const b = feaMeshArtifactPaths("Geom_1", 1, 0, "/tmp/x", PID_A);
		expect(a.stlPath).not.toBe(b.stlPath);
		expect(a.calculixPath).not.toBe(b.calculixPath);
	});

	test("differs across repeated calls (concurrent meshes of one structure)", () => {
		const a = feaMeshArtifactPaths("Geom_1", 0, 0, "/tmp/x", PID_A);
		const b = feaMeshArtifactPaths("Geom_1", 0, 1, "/tmp/x", PID_A);
		expect(a.stlPath).not.toBe(b.stlPath);
		expect(a.calculixPath).not.toBe(b.calculixPath);
	});

	test("differs across process identities for the same geom/struct/seq", () => {
		// Two AeroTUI processes sharing AEROTUI_HOME both start their mesh seq at
		// 0 — without a process-unique path component one overwrites the other's
		// mesh while reporting a path the other trusts.
		const a = feaMeshArtifactPaths("Geom_1", 0, 0, "/tmp/x", PID_A);
		const b = feaMeshArtifactPaths("Geom_1", 0, 0, "/tmp/x", PID_B);
		expect(a.stlPath).not.toBe(b.stlPath);
		expect(a.calculixPath).not.toBe(b.calculixPath);
	});

	test("pairs stay coupled (stl and calculix share one base)", () => {
		const p = feaMeshArtifactPaths("Geom_1", 2, 5, "/tmp/x", PID_A);
		expect(p.stlPath).toBe(`${p.calculixPath.replace(/\.inp$/, "")}.stl`);
	});

	test("lives under the given output dir", () => {
		const p = feaMeshArtifactPaths("Geom_1", 0, 0, "/tmp/x", PID_A);
		expect(p.stlPath.startsWith(join("/tmp/x", "mesh_"))).toBe(true);
		expect(p.calculixPath.startsWith(join("/tmp/x", "mesh_"))).toBe(true);
	});

	test("sanitizes identifier characters unsafe in filenames", () => {
		const p = feaMeshArtifactPaths("Geom/1 ..", 0, 0, "/tmp/x", PID_A);
		// Identifier portion (before the extension) must be clean: no path
		// separators, no whitespace, no dots (a ".." can't slip into the name).
		const stlBase = p.stlPath.split("/").pop()!.replace(/\.stl$/, "");
		expect(stlBase).not.toContain("/");
		expect(stlBase).not.toContain(" ");
		expect(stlBase).not.toContain(".");
		expect(p.calculixPath.split("/").pop()!.replace(/\.inp$/, "")).not.toContain("/");
	});
});

describe("interpretVSPCrash", () => {
	test("detects the FEA mesher LookupPnt failure from stdout", () => {
		const msg = interpretVSPCrash(null, "meshing…\nCan't find point in LookupPnt", "");
		expect(msg).toMatch(/mesher/i);
		expect(msg).toMatch(/intersection|degenerate/i);
	});

	test("detects LookupPnt from stderr too", () => {
		const msg = interpretVSPCrash(null, "", "Can't find point in LookupPnt");
		expect(msg).toMatch(/mesher/i);
	});

	test("reports a bare null exit as a likely segfault", () => {
		const msg = interpretVSPCrash(null, "", "");
		expect(msg).toMatch(/crash|segfault/i);
	});

	test("reports a clean non-zero exit code with the number", () => {
		const msg = interpretVSPCrash(2, "", "boom");
		expect(msg).toContain("2");
		expect(msg).toMatch(/boom/);
	});

	test("includes a stderr tail for context", () => {
		const msg = interpretVSPCrash(1, "", "line1\nline2\nfatal: the real reason");
		expect(msg).toContain("the real reason");
	});
});
