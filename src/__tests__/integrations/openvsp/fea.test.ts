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
import {
	FEA_OUTPUT_DIR,
	FEA_PART_TYPE_NUM,
	type FeaPartType,
	feaPartTypeLabel,
} from "../../../integrations/openvsp/fea";
import { interpretVSPCrash } from "../../../integrations/openvsp/service";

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
	test("lives under the OS temp dir", () => {
		expect(FEA_OUTPUT_DIR.startsWith(tmpdir())).toBe(true);
		expect(FEA_OUTPUT_DIR).toContain("fea");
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
