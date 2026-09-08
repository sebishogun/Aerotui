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
			"actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # v5",
		);
		expect(workflow).toContain(
			"actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2",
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

	test("blocks release unless the newest qualification for the release commit passed recently", () => {
		const gate = releaseWorkflow.indexOf("Require fresh CFD qualification");
		const publication = releaseWorkflow.indexOf("softprops/action-gh-release");
		expect(gate).toBeGreaterThan(-1);
		expect(publication).toBeGreaterThan(gate);
		expect(releaseWorkflow).toContain('workflow_id: "cfd-qualification.yml"');
		expect(releaseWorkflow).toContain("head_sha: context.sha");
		expect(releaseWorkflow).toContain('latest.status !== "completed"');
		expect(releaseWorkflow).toContain('latest.conclusion !== "success"');
		expect(releaseWorkflow).toContain("right.run_number - left.run_number");
		expect(releaseWorkflow).toContain("const maximumAgeMs = 8 * 24 * 60 * 60 * 1000;");
		expect(releaseWorkflow).toMatch(/permissions:\n {6}actions: read\n {6}contents: write/);
	});
});
