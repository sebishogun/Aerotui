import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const readWorkflow = (filename: string): string =>
	readFileSync(resolve(root, ".github/workflows", filename), "utf8");

const WORKFLOW_FILES = [
	"ci.yml",
	"cfd-qualification.yml",
	"nightly-integration.yml",
	"pages.yml",
	"release.yml",
	"release-full.yml",
	"update-release-badge.yml",
] as const;

type WorkflowFileName = (typeof WORKFLOW_FILES)[number];

const APPROVED_ACTION_PINS: Record<string, { sha: string; comment: string }> = {
	"actions/cache": {
		sha: "55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
		comment: "v6.1.0",
	},
	"actions/checkout": {
		sha: "3d3c42e5aac5ba805825da76410c181273ba90b1",
		comment: "v7.0.1",
	},
	"actions/configure-pages": {
		sha: "45bfe0192ca1faeb007ade9deae92b16b8254a0d",
		comment: "v6.0.0",
	},
	"actions/deploy-pages": {
		sha: "368f82528645a54fb793d4d04e342629a3f51346",
		comment: "v5.0.1",
	},
	"actions/github-script": {
		sha: "3a2844b7e9c422d3c10d287c895573f7108da1b3",
		comment: "v9.0.0",
	},
	"actions/upload-artifact": {
		sha: "cf430e030ddbb5b0abf93d22962f4752f3646cd9",
		comment: "v7.0.2",
	},
	"actions/upload-pages-artifact": {
		sha: "184611a949513b20f61dfa428290541c8711cfdf",
		comment: "v5.0.1",
	},
	"actions/download-artifact": {
		sha: "9000827ccba6bdab643e8b6fd33ac0654aef8333",
		comment: "v8.0.2",
	},
	"oven-sh/setup-bun": {
		sha: "0c5077e51419868618aeaa5fe8019c62421857d6",
		comment: "v2.2.0",
	},
	"softprops/action-gh-release": {
		sha: "76df9a0d4636bcedaa4271df5a97749b18adabf5",
		comment: "v3.0.6",
	},
};

interface StepInfo {
	name?: string;
	uses?: string;
	usesRaw?: string;
	with?: Record<string, string>;
	run?: string;
	rawLines: string[];
}

interface JobInfo {
	id: string;
	name?: string;
	runsOn?: string;
	containerImage?: string;
	containerOptions?: string;
	containerVolumes?: string[];
	permissions?: Record<string, string>;
	steps: StepInfo[];
	rawContent: string;
}

interface ParsedWorkflow {
	filename: WorkflowFileName;
	raw: string;
	topLevelPermissions?: Record<string, string>;
	jobs: Map<string, JobInfo>;
}

function parseTopLevelPermissions(content: string): Record<string, string> | undefined {
	const lines = content.split("\n");
	const permissionsIndex = lines.findIndex((l) => /^permissions:\s*$/.test(l.trimEnd()));
	const jobsIndex = lines.findIndex((l) => /^jobs:\s*$/.test(l.trimEnd()));

	if (permissionsIndex === -1) return undefined;
	if (jobsIndex !== -1 && permissionsIndex > jobsIndex) return undefined;

	const perms: Record<string, string> = {};
	for (let i = permissionsIndex + 1; i < lines.length; i++) {
		const line = lines[i];
		if (!line.startsWith("  ") || line.startsWith("    ")) {
			if (line.trim() === "" || line.trim().startsWith("#")) continue;
			break;
		}
		const match = line.trim().match(/^([a-z_-]+):\s*([a-z_-]+)/i);
		if (match) {
			perms[match[1]] = match[2];
		}
	}
	return Object.keys(perms).length > 0 ? perms : undefined;
}

function parseSteps(stepsLines: string[]): StepInfo[] {
	const steps: StepInfo[] = [];
	let currentStep: StepInfo | null = null;
	let inWith = false;

	for (const line of stepsLines) {
		if (line.match(/^ {6}- /)) {
			if (currentStep) steps.push(currentStep);
			currentStep = { rawLines: [line] };
			inWith = false;

			const restOfLine = line.substring(line.indexOf("- ") + 2).trim();
			if (restOfLine.startsWith("name:")) {
				currentStep.name = restOfLine.replace(/^name:\s*/, "").replace(/^['"]|['"]$/g, "");
			} else if (restOfLine.startsWith("uses:")) {
				currentStep.usesRaw = restOfLine.replace(/^uses:\s*/, "");
				currentStep.uses = currentStep.usesRaw.trim();
			}
		} else if (currentStep) {
			currentStep.rawLines.push(line);

			if (line.match(/^ {8}name:\s*(.+)$/)) {
				const match = line.match(/^ {8}name:\s*(.+)$/);
				if (match) currentStep.name = match[1].replace(/^['"]|['"]$/g, "");
			} else if (line.match(/^ {8}uses:\s*(.+)$/)) {
				const match = line.match(/^ {8}uses:\s*(.+)$/);
				if (match) {
					currentStep.usesRaw = match[1];
					currentStep.uses = match[1].trim();
				}
			} else if (line.match(/^ {8}with:\s*$/)) {
				inWith = true;
				currentStep.with = currentStep.with || {};
			} else if (inWith && line.match(/^ {10}([a-zA-Z0-9_-]+):\s*(.+)$/)) {
				const match = line.match(/^ {10}([a-zA-Z0-9_-]+):\s*(.+)$/);
				if (match) {
					currentStep.with = currentStep.with || {};
					currentStep.with[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
				}
			} else if (line.match(/^ {8}run:\s*(.*)$/)) {
				inWith = false;
				const match = line.match(/^ {8}run:\s*(.*)$/);
				if (match) currentStep.run = match[1];
			} else if (!line.startsWith("          ") && inWith) {
				inWith = false;
			}
		}
	}
	if (currentStep) steps.push(currentStep);
	return steps;
}

function parseJob(id: string, jobLines: string[]): JobInfo {
	const rawContent = jobLines.join("\n");
	let runsOn: string | undefined;
	let containerImage: string | undefined;
	let containerOptions: string | undefined;
	const containerVolumes: string[] = [];
	let permissions: Record<string, string> | undefined;

	const runsOnMatch = rawContent.match(/runs-on:\s*([^\n]+)/);
	if (runsOnMatch) runsOn = runsOnMatch[1].trim();

	const imgMatch = rawContent.match(/image:\s*([^\n]+)/);
	if (imgMatch) containerImage = imgMatch[1].trim();

	const optMatch = rawContent.match(/options:\s*([^\n]+)/);
	if (optMatch) containerOptions = optMatch[1].trim();

	const volumesBlock = rawContent.match(/ {6}volumes:\n((?: {8}-\s+[^\n]+\n?)+)/);
	if (volumesBlock) {
		for (const line of volumesBlock[1].split("\n")) {
			const m = line.match(/^ {8}-\s+([^\n]+)/);
			if (m) containerVolumes.push(m[1].trim());
		}
	}

	const permsMatch = rawContent.match(/permissions:\n((?: {6}[a-z_-]+:\s*[a-z_-]+\n?)+)/i);
	if (permsMatch) {
		permissions = {};
		for (const line of permsMatch[1].split("\n")) {
			const m = line.trim().match(/^([a-z_-]+):\s*([a-z_-]+)/i);
			if (m) permissions[m[1]] = m[2];
		}
	}

	const stepsStart = jobLines.findIndex((l) => /^ {4}steps:\s*$/.test(l.trimEnd()));
	const stepsLines = stepsStart !== -1 ? jobLines.slice(stepsStart + 1) : [];
	const steps = parseSteps(stepsLines);

	return {
		id,
		runsOn,
		containerImage,
		containerOptions,
		containerVolumes,
		permissions,
		steps,
		rawContent,
	};
}

function parseWorkflow(filename: WorkflowFileName): ParsedWorkflow {
	const raw = readWorkflow(filename);
	const topLevelPermissions = parseTopLevelPermissions(raw);
	const jobs = new Map<string, JobInfo>();

	const lines = raw.split("\n");
	const jobsIndex = lines.findIndex((l) => /^jobs:\s*$/.test(l.trimEnd()));
	if (jobsIndex !== -1) {
		let currentJobId = "";
		let currentJobLines: string[] = [];

		for (let i = jobsIndex + 1; i < lines.length; i++) {
			const line = lines[i];
			const jobHeaderMatch = line.match(/^ {2}([a-zA-Z0-9_-]+):\s*$/);
			if (jobHeaderMatch) {
				if (currentJobId) {
					jobs.set(currentJobId, parseJob(currentJobId, currentJobLines));
				}
				currentJobId = jobHeaderMatch[1];
				currentJobLines = [];
			} else if (currentJobId) {
				currentJobLines.push(line);
			}
		}
		if (currentJobId) {
			jobs.set(currentJobId, parseJob(currentJobId, currentJobLines));
		}
	}

	return { filename, raw, topLevelPermissions, jobs };
}

describe("workflow security and trust boundaries", () => {
	const workflows = WORKFLOW_FILES.map(parseWorkflow);
	const workflowMap = new Map(workflows.map((w) => [w.filename, w]));

	test("no pull_request_target trigger in any workflow", () => {
		for (const wf of workflows) {
			expect(wf.raw, `${wf.filename} must not contain pull_request_target`).not.toContain(
				"pull_request_target",
			);
		}
	});

	test("all workflows declare top-level default permissions: contents: read", () => {
		for (const wf of workflows) {
			expect(
				wf.topLevelPermissions,
				`${wf.filename} must have top-level default permissions: contents: read`,
			).toEqual({ contents: "read" });
		}
	});

	test("all external actions are pinned to approved immutable full 40-char commit SHAs with version comments", () => {
		for (const wf of workflows) {
			for (const [jobId, job] of wf.jobs) {
				for (const step of job.steps) {
					if (!step.usesRaw) continue;
					const usesRaw = step.usesRaw.trim();

					// Format must be: action@sha40 # comment
					const match = usesRaw.match(/^([a-zA-Z0-9_/-]+)@([a-f0-9]{40})\s+#\s+(v\d+(?:\.\d+)*)$/);
					expect(
						match,
						`${wf.filename} job '${jobId}' step '${step.name || usesRaw}' must use an immutable 40-char SHA pin with version comment (got '${usesRaw}')`,
					).not.toBeNull();

					if (match) {
						const [, actionName, sha, comment] = match;
						const approved = APPROVED_ACTION_PINS[actionName];
						expect(
							approved,
							`${wf.filename} job '${jobId}' step uses unapproved action '${actionName}'`,
						).toBeDefined();

						if (approved) {
							expect(
								sha,
								`${wf.filename} job '${jobId}' action '${actionName}' SHA mismatch`,
							).toBe(approved.sha);
							expect(
								comment,
								`${wf.filename} job '${jobId}' action '${actionName}' version comment mismatch`,
							).toBe(approved.comment);
						}
					}
				}
			}
		}
	});

	test("all workflow container images use exact oven/bun:1.3.14 pin", () => {
		for (const wf of workflows) {
			// Find any container image in the workflow
			const bunMatches = wf.raw.matchAll(/image:\s*oven\/bun:([^\s\n]+)/g);
			for (const m of bunMatches) {
				expect(
					m[1],
					`${wf.filename} container image must be exactly oven/bun:1.3.14 (found oven/bun:${m[1]})`,
				).toBe("1.3.14");
			}

			for (const [jobId, job] of wf.jobs) {
				if (job.containerImage) {
					expect(
						job.containerImage,
						`${wf.filename} job '${jobId}' container image must be oven/bun:1.3.14`,
					).toBe("oven/bun:1.3.14");
				}
			}
		}
	});

	test("all workflows run on GitHub-hosted runners with ephemeral isolation (zero self-hosted)", () => {
		const ALLOWED_HOSTED_RUNNERS = new Set([
			"ubuntu-latest",
			"ubuntu-24.04-arm",
			"macos-latest",
			"macos-15-intel",
			"windows-latest",
		]);
		for (const wf of workflows) {
			for (const [jobId, job] of wf.jobs) {
				expect(
					job.runsOn && ALLOWED_HOSTED_RUNNERS.has(job.runsOn),
					`${wf.filename} job '${jobId}' must use a GitHub-hosted runner (got '${job.runsOn}')`,
				).toBe(true);
				expect(
					job.containerVolumes,
					`${wf.filename} job '${jobId}' must not mount persistent host Docker volumes`,
				).toEqual([]);
			}
		}

		const ci = workflowMap.get("ci.yml")!;
		const nightly = workflowMap.get("nightly-integration.yml")!;

		// ci.yml preserves pull_request trigger and isolated --init container
		expect(ci.raw, "ci.yml must retain pull_request trigger").toMatch(/pull_request:\s*$/m);
		const ciGate = ci.jobs.get("gate");
		expect(ciGate, "ci.yml must have gate job").toBeDefined();
		expect(ciGate?.runsOn, "ci.yml gate job must run on ubuntu-latest").toBe("ubuntu-latest");
		expect(ciGate?.containerOptions, "ci.yml gate job must retain --init").toBe("--init");

		for (const [jobId, job] of nightly.jobs) {
			expect(job.containerOptions, `nightly job '${jobId}' must reap native compiler descendants`).toBe("--init");
			expect(job.runsOn, `nightly-integration.yml job '${jobId}' must run on ubuntu-latest`).toBe("ubuntu-latest");
		}
	});

	test("checkout credential persistence policy is strictly enforced across all workflows", () => {
		for (const wf of workflows) {
			for (const [jobId, job] of wf.jobs) {
				for (const step of job.steps) {
					if (!step.uses?.includes("actions/checkout")) continue;

					const persistCreds = step.with?.["persist-credentials"];

					if (
						(wf.filename === "release-full.yml" && jobId === "create-tag") ||
						(wf.filename === "update-release-badge.yml" && jobId === "update-badge")
					) {
						expect(
							persistCreds,
							`${wf.filename} job '${jobId}' must explicitly set persist-credentials: true for trusted push step`,
						).toBe("true");
					} else {
						expect(
							persistCreds,
							`${wf.filename} job '${jobId}' must explicitly set persist-credentials: false (got '${persistCreds}')`,
						).toBe("false");
					}
				}
			}
		}
	});

	test("job-level write permissions adhere strictly to least-privilege boundaries", () => {
		// Only release.yml release, release-full.yml create-tag, update-release-badge.yml update-badge have contents: write
		// Only release-full.yml dispatch-release has actions: write
		for (const wf of workflows) {
			for (const [jobId, job] of wf.jobs) {
				const perms = job.permissions;

				if (wf.filename === "release.yml" && jobId === "release") {
					expect(perms, "release.yml release job must have contents: write only").toEqual({
						contents: "write",
					});
				} else if (wf.filename === "release-full.yml" && jobId === "create-tag") {
					expect(perms, "release-full.yml create-tag job must have contents: write").toEqual({
						contents: "write",
					});
				} else if (wf.filename === "release-full.yml" && jobId === "dispatch-release") {
					expect(
						perms,
						"release-full.yml dispatch-release job must have actions: write and contents: read",
					).toEqual({
						actions: "write",
						contents: "read",
					});
				} else if (wf.filename === "update-release-badge.yml" && jobId === "update-badge") {
					expect(
						perms,
						"update-release-badge.yml update-badge job must have contents: write",
					).toEqual({
						contents: "write",
					});
				} else if (wf.filename === "pages.yml" && jobId === "deploy") {
					expect(
						perms,
						"pages.yml deploy job must have pages: write and id-token: write",
					).toEqual({
						pages: "write",
						"id-token": "write",
					});
				} else {
					// All other jobs must have NO job-level write permissions
					if (perms) {
						for (const [scope, level] of Object.entries(perms)) {
							expect(
								level,
								`${wf.filename} job '${jobId}' must not have '${scope}: ${level}' write permission`,
							).not.toBe("write");
						}
					}
				}
			}
		}
	});

	test("ci.yml contains timeout 180s bun audit immediately after frozen install and before typecheck", () => {
		const ci = workflowMap.get("ci.yml")!;
		const gateJob = ci.jobs.get("gate")!;
		expect(gateJob).toBeDefined();

		const stepNames = gateJob.steps.map((s) => s.name || "");
		const installIndex = stepNames.findIndex((n) => n.toLowerCase().includes("install dependencies"));
		const auditIndex = stepNames.findIndex((n) => n.toLowerCase().includes("audit dependencies"));
		const typecheckIndex = stepNames.findIndex((n) => n.toLowerCase().includes("typecheck"));

		expect(installIndex, "ci.yml must have Install dependencies step").toBeGreaterThan(-1);
		expect(auditIndex, "ci.yml must have Audit dependencies step").toBeGreaterThan(-1);
		expect(typecheckIndex, "ci.yml must have Typecheck step").toBeGreaterThan(-1);

		expect(
			auditIndex,
			"Audit dependencies must immediately follow Install dependencies",
		).toBe(installIndex + 1);
		expect(
			typecheckIndex,
			"Typecheck must follow Audit dependencies",
		).toBeGreaterThan(auditIndex);

		const auditStep = gateJob.steps[auditIndex];
		const auditRun = auditStep.run || auditStep.rawLines.join("\n");
		expect(auditRun, "Audit step must execute 'timeout 180s bun audit'").toContain(
			"timeout 180s bun audit",
		);
	});
});
