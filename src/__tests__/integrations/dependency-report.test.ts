import { describe, expect, test } from "bun:test";
import { DEPENDENCY_CATALOG } from "../../integrations/deps/catalog";
import { createDependencyReport, type DependencyObservation } from "../../integrations/deps/report";

const platform = { os: "linux", architecture: "x64" } as const;
const observation = (id: DependencyObservation["id"], state: DependencyObservation["state"] = "operational"): DependencyObservation => ({
	id, state,
	checks: [{ name: "fixture capability check", level: state === "operational" ? "operation" : "detection", outcome: "passed", detail: "controlled evidence" }],
	checkedAt: "2026-09-06T00:00:00.000Z",
});

describe("shared dependency report readiness", () => {
	test("setup-specific Gmsh evidence cannot certify another CFD feature", () => {
		const report = createDependencyReport({ platform, features: ["su2"], observations: [
			observation("su2"), observation("openfoam"), observation("gmshToFoam"), observation("checkMesh"),
			{ ...observation("gmsh"), applicableFeatures: ["su2"] },
		] });
		expect(report.features.su2.ready).toBe(true);
		expect(report.features.openfoam.ready).toBe(false);
		expect(report.dependencies.gmsh.applicableFeatures).toEqual(["su2"]);
	});
	test("always includes the entire inventory, with missing evidence explicitly unchecked", () => {
		const report = createDependencyReport({ platform, observations: [] });
		expect(report.schemaVersion).toBe(1);
		expect(Object.keys(report.dependencies).sort()).toEqual(Object.keys(DEPENDENCY_CATALOG).sort());
		expect(report.dependencies.neuralfoil.state).toBe("not-checked");
		expect(report.dependencies.glm.state).toBe("not-checked");
		expect(report.dependencies.neuralfoil.checks).toEqual([]);
		expect(report.selectedFeatures).toEqual(["core"]);
		expect(report.ready).toBe(true);
		expect(report.features.neuralfoil.ready).toBe(false);
	});
	test("distinguishes detected tools from operational features", () => {
		const report = createDependencyReport({ platform, features: ["su2"], observations: [observation("su2", "detected"), observation("gmsh")] });
		expect(report.ready).toBe(false);
		expect(report.features.su2.unmetRequirements).toEqual([["su2"]]);
		expect(report.dependencies.su2.state).toBe("detected");
	});
	test("an operational container alternative satisfies the feature", () => {
		const report = createDependencyReport({ platform, features: ["containers"], observations: [observation("podman")] });
		expect(report.ready).toBe(true);
		expect(report.features.containers.unmetRequirements).toEqual([]);
		expect(report.dependencies.docker.state).toBe("not-checked");
	});
	test("a verified managed bridge does not require a separate system Python", () => {
		const report = createDependencyReport({ platform, features: ["neuralfoil", "openvsp"], observations: [observation("neuralfoil"), observation("openvspPythonApi")] });
		expect(report.ready).toBe(true);
		expect(report.dependencies.python.state).toBe("not-checked");
	});
	test("operational CFD does not imply scientific qualification", () => {
		const su2 = { ...observation("su2"), qualification: { status: "diagnostic-only", manifestRevision: "empty-test-manifest", reasons: ["no qualified support tuple"] } } as const;
		const report = createDependencyReport({ platform, features: ["su2"], observations: [su2, observation("gmsh")] });
		expect(report.ready).toBe(true);
		expect(report.dependencies.su2.qualification).toEqual(su2.qualification);
		expect(report.dependencies.gmsh.qualification).toBeUndefined();
	});
	test.each(["missing", "activation-required", "incompatible", "broken", "not-checked"] as const)("keeps %s distinct and does not call it ready", (state) => {
		const report = createDependencyReport({ platform, features: ["xfoil"], observations: [{ ...observation("xfoil", state), reason: `fixture ${state}`, checks: [] }] });
		expect(report.dependencies.xfoil.state).toBe(state);
		expect(report.ready).toBe(false);
	});
	test("rejects unknown or duplicate observations instead of silently overlooking them", () => {
		expect(() => createDependencyReport({ platform, observations: [observation("git"), observation("git")] })).toThrow(/duplicate/i);
		expect(() => createDependencyReport({ platform, observations: [{ ...observation("git"), id: "constructor" as DependencyObservation["id"] }] })).toThrow(/unknown dependency/i);
		expect(() => createDependencyReport({ platform, features: ["no-such-feature"], observations: [] })).toThrow(/unknown feature/i);
	});
	test("rejects unsupported operational claims and contradictory operation checks", () => {
		const ready = observation("xfoil");
		expect(() => createDependencyReport({ platform, observations: [{ ...ready, checks: [] }] })).toThrow(/operational.*evidence/i);
		expect(() => createDependencyReport({ platform, observations: [{ ...ready, checks: [...ready.checks, { name: "failed launch", level: "operation", outcome: "failed", detail: "could not start" }] }] })).toThrow(/operational.*evidence/i);
	});
	test("retains unknown platform facts without guessing Linux or x64", () => {
		const report = createDependencyReport({ platform: { os: "freebsd", architecture: "riscv64" }, observations: [] });
		expect(report.platform).toEqual({ os: "freebsd", architecture: "riscv64" });
	});
	test("takes immutable snapshots of caller evidence", () => {
		const check = { ...observation("git").checks[0] };
		const source = { ...observation("git"), checks: [check] };
		const report = createDependencyReport({ platform, observations: [source] });
		check.detail = "modified later";
		expect(report.dependencies.git.checks[0].detail).toBe("controlled evidence");
		expect(Object.isFrozen(report)).toBe(true);
		expect(Object.isFrozen(report.dependencies.git.checks[0])).toBe(true);
		expect(Object.isFrozen(report.features.containers.unmetRequirements[0])).toBe(true);
	});
});
