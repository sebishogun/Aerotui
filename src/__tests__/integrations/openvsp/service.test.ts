/**
 * OpenVSP service — pure-logic unit tests that run without OpenVSP installed.
 *
 * Covers the canonical wing-type predicate (round-1 finding: the MCP
 * vsp_extract_airfoil guard rejected components the OpenVSP Python API reports
 * as "Wing" while accepting the internal "WING" spelling — one case-insensitive
 * predicate is the canonical fix).
 */

import { describe, expect, test } from "bun:test";
import { isWingType } from "../../../integrations/openvsp/service";

describe("isWingType", () => {
	test("accepts the OpenVSP Python API type name", () => {
		expect(isWingType("Wing")).toBe(true);
	});

	test("accepts the internal uppercase type name", () => {
		expect(isWingType("WING")).toBe(true);
	});

	test("accepts lowercase spellings", () => {
		expect(isWingType("wing")).toBe(true);
	});

	test("rejects non-wing component types", () => {
		expect(isWingType("Fuselage")).toBe(false);
		expect(isWingType("Pod")).toBe(false);
		expect(isWingType("Propeller")).toBe(false);
	});

	test("rejects empty and whitespace-only types", () => {
		expect(isWingType("")).toBe(false);
		expect(isWingType("   ")).toBe(false);
	});
});