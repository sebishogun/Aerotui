import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const workflowPath = resolve(import.meta.dir, "../../../.github/workflows/cfd-qualification.yml");
const workflow = readFileSync(workflowPath, "utf8");
const releaseWorkflow = readFileSync(
	resolve(import.meta.dir, "../../../.github/workflows/release.yml"),
	"utf8",
);

describe("CFD qualification workflow", () => {
	test("runs only on a schedule or an explicit dispatch", () => {
		expect(workflow).toMatch(/^on:\n(?:[\s\S]*?)^ {2}schedule:\n/m);
		expect(workflow).toMatch(/^ {2}workflow_dispatch:\s*$/m);
		expect(workflow).not.toMatch(/^\s{2}(?:pull_request|pull_request_target|push):/m);
	});

	test("fails closed unless every external input has an immutable pin", () => {
		const actionUses = [
			...workflow.matchAll(/^\s+(?:-\s+)?uses:\s*([^\s]+)(?:\s+#\s*(\S+))?$/gm),
		];
		expect(actionUses.length).toBeGreaterThanOrEqual(4);
		for (const [, action, versionComment] of actionUses) {
			expect(action).toMatch(/^[a-zA-Z0-9_/-]+@[a-f0-9]{40}$/);
			expect(versionComment).toMatch(/^v\d/);
		}
		expect(workflow).toContain(
			"actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
		);
		expect(workflow).toContain(
			"actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2",
		);
		expect(workflow).toMatch(/^\s+QUALIFICATION_IMAGE:\s*(?:UNREVIEWED|\S+@sha256:[a-f0-9]{64})$/gm);
		expect(workflow).toContain('$QUALIFICATION_IMAGE" == "UNREVIEWED"');
		expect(workflow).toContain("No reviewed immutable qualification image is pinned");
		expect(workflow).not.toMatch(/(?:image|container):\s*\S+:latest\b/);
		expect(workflow).toMatch(/^\s+GMSH_VERSION:\s*"4\.15\.2"$/m);
		expect(workflow).toMatch(/^\s+GMSH_SHA256:\s*(?:UNREVIEWED|[a-f0-9]{64})$/m);
	});

	test("bounds jobs and orders OpenFOAM before SU2", () => {
		const openfoamIndex = workflow.indexOf("qualify-openfoam:");
		const su2Index = workflow.indexOf("qualify-su2:");
		expect(openfoamIndex).toBeGreaterThan(-1);
		expect(su2Index).toBeGreaterThan(openfoamIndex);
		const su2Job = workflow.slice(su2Index);
		expect(su2Job).toMatch(
			/^ {4}needs:\s*qualify-openfoam\n {4}if:\s*\$\{\{\s*always\(\)\s*\}\}$/m,
		);
		const timeouts = [...workflow.matchAll(/^\s{4}timeout-minutes:\s*(\d+)$/gm)].map((match) =>
			Number(match[1]),
		);
		expect(timeouts).toEqual([370, 370]);
		expect(workflow.match(/timeout 21600s bun run cfd:qualify/g)).toHaveLength(2);
	});

	test("uploads raw and summarized evidence without publication authority", () => {
		expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);
		expect(workflow).not.toMatch(/^\s+(?:contents|packages|actions|id-token): write$/m);
		expect(workflow).not.toMatch(/\bgit push\b|\bgh pr create\b|softprops\/action-gh-release/);
		expect(workflow.match(/name: Upload raw evidence/g)).toHaveLength(2);
		expect(workflow.match(/name: Upload qualification summary/g)).toHaveLength(2);
		expect(workflow).toContain("raw/**");
		expect(workflow).toContain("evidence.json");
		expect(workflow).toContain("summary.json");
		expect(workflow).toContain("SHA256SUMS");
		expect(workflow).toContain("candidate-support-manifest.json");
		expect(workflow).toContain("support-manifest.patch");
		expect(workflow.match(/summary\.qualified/g)).toHaveLength(2);
	});

	test("remains decoupled from Tier 1 releases while qualification images are unreviewed", () => {
		expect(releaseWorkflow).not.toContain("Require fresh CFD qualification");
		expect(releaseWorkflow).toContain("softprops/action-gh-release");
		expect(releaseWorkflow).toMatch(/permissions:\n {6}contents: write/);
	});
});
