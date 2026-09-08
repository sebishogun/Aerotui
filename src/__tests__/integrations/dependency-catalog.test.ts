import { describe, expect, test } from "bun:test";
import { AGENTS } from "../../integrations/ai-cli/agents";
import { PROVIDER_DISPLAY_NAMES } from "../../ai/providers";
import { DEPENDENCY_GROUPS, PACKAGE_MAPPINGS } from "../../integrations/deps/package-manager";
import {
	DEPENDENCY_CATALOG, FEATURE_CATALOG, isDependencyId, isFeatureId,
} from "../../integrations/deps/catalog";

describe("complete dependency and feature catalog", () => {
	test("covers every existing package and route prerequisite", () => {
		const identifiers = new Set([...Object.keys(PACKAGE_MAPPINGS), ...Object.values(DEPENDENCY_GROUPS).flat()]);
		for (const id of identifiers) expect(isDependencyId(id), id).toBe(true);
	});
	test("covers all AI CLIs and local/cloud providers with separate identities", () => {
		for (const tool of Object.keys(AGENTS)) expect(isDependencyId(`ai-cli:${tool}`), tool).toBe(true);
		for (const provider of Object.keys(PROVIDER_DISPLAY_NAMES)) expect(isDependencyId(`ai-provider:${provider}`), provider).toBe(true);
	});
	test("covers current engines, viewers, runtime alternatives and Git helpers", () => {
		for (const id of ["python", "neuralfoil", "xfoil", "xfonts", "openvsp", "openvspPythonApi", "vspaero", "vspscript", "openfoam", "su2", "gmsh", "paraview", "calculix", "docker", "podman", "git", "hunk"]) {
			expect(isDependencyId(id), id).toBe(true);
		}
		expect(DEPENDENCY_CATALOG.hunk.executables).toEqual(["hunk"]);
		expect(DEPENDENCY_CATALOG.calculix.executables).toEqual(["ccx"]);
	});
	test("keeps core independent and models container alternatives", () => {
		expect(FEATURE_CATALOG.core.requirements).toEqual([]);
		expect(FEATURE_CATALOG.containers.requirements).toEqual([["docker", "podman"]]);
		expect(FEATURE_CATALOG.neuralfoil.requirements).toEqual([["neuralfoil"]]);
		// The bridge's own Python environment is verified by its probe; another
		// system Python must not be mandatory when that environment already works.
		expect(FEATURE_CATALOG.openvsp.requirements).toEqual([["openvspPythonApi"]]);
	});
	test("requires owned mesh utilities and makes field conversion an explicit feature", () => {
		const requirements = FEATURE_CATALOG.openfoam.requirements.flat();
		for (const id of ["openfoam", "gmsh", "gmshToFoam", "checkMesh"] as const) expect(requirements).toContain(id);
		expect(requirements).not.toContain("foamToVTK");
		expect(FEATURE_CATALOG["openfoam-fields"].requirements.flat()).toEqual([...requirements, "foamToVTK"]);
		expect(FEATURE_CATALOG.su2.requirements.flat()).toEqual(["su2", "gmsh"]);
	});
	test("keeps build-only tools and library checks out of ordinary feature detection", () => {
		for (const id of ["cmake", "gcc", "swig", "glm", "eigen", "cminpack", "make"] as const) {
			expect(DEPENDENCY_CATALOG[id].scope).toBe("route");
		}
		expect(DEPENDENCY_CATALOG.glm.kind).toBe("library");
		expect(DEPENDENCY_CATALOG.glm.executables).toEqual([]);
		expect<string[]>(FEATURE_CATALOG["openvsp-build"].requirements.flat()).toEqual(DEPENDENCY_GROUPS.openvsp_build);
	});
	test("all feature requirements reference known dependencies", () => {
		for (const feature of Object.values(FEATURE_CATALOG)) {
			for (const alternatives of feature.requirements) {
				expect(alternatives.length).toBeGreaterThan(0);
				for (const dependency of alternatives) expect(isDependencyId(dependency)).toBe(true);
			}
		}
	});
	test("rejects unknown and prototype-property identifiers", () => {
		for (const id of ["unknown", "toString", "constructor", "__proto__"]) {
			expect(isDependencyId(id)).toBe(false);
			expect(isFeatureId(id)).toBe(false);
		}
	});
	test("catalog descriptions and nested requirements are immutable", () => {
		expect(Object.isFrozen(DEPENDENCY_CATALOG)).toBe(true);
		for (const dependency of Object.values(DEPENDENCY_CATALOG)) {
			expect(dependency.displayName.length).toBeGreaterThan(0);
			expect(Object.isFrozen(dependency)).toBe(true);
			expect(Object.isFrozen(dependency.executables)).toBe(true);
		}
		expect(Object.isFrozen(FEATURE_CATALOG)).toBe(true);
		for (const feature of Object.values(FEATURE_CATALOG)) {
			expect(Object.isFrozen(feature)).toBe(true);
			expect(Object.isFrozen(feature.requirements)).toBe(true);
			for (const alternatives of feature.requirements) expect(Object.isFrozen(alternatives)).toBe(true);
		}
	});
});
