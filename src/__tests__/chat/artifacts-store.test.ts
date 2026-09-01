import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ChatArtifact,
	attachArtifactsToMessage,
	collectTurnArtifacts,
	snapshotWorkspace,
} from "../../chat/artifacts";
import type { ChatMessage } from "../../core/types";
import type { WingDefinition } from "../../integrations/openvsp/wing-builder";
import type { Triangle } from "../../visualization/stl-wireframe";

const git = (dir: string, args: string[]) =>
	spawnSync("git", args, { cwd: dir, encoding: "utf8" });

const tri = (): Triangle => [
	[0, 0, 0],
	[1, 0, 0],
	[0, 1, 0],
];

const tri2 = (): Triangle => [
	[0, 0, 0],
	[0, 1, 0],
	[0, 0, 1],
];

function baseAssistantMessage(): ChatMessage {
	return {
		role: "assistant",
		content: "built a wing",
		timestamp: new Date(1750000000000),
		author: "opencode",
	};
}

const diffArtifact: ChatArtifact = {
	kind: "diff",
	title: "1 file changed",
	lines: [{ text: "+new wing", fg: "#22dd77" }],
	at: 1750000001000,
};

const modelArtifact: ChatArtifact = {
	kind: "model",
	png: "iVBORw0KGgo=",
	stage: "after",
	at: 1750000001000,
};

describe("attachArtifactsToMessage", () => {
	test("attaches artifacts and keeps prior fields", () => {
		const m = attachArtifactsToMessage(baseAssistantMessage(), [diffArtifact]);
		expect(m.artifacts?.[0]?.kind).toBe("diff");
		expect(m.role).toBe("assistant");
		expect(m.content).toBe("built a wing");
		expect(m.author).toBe("opencode");
		expect(m.timestamp.getTime()).toBe(1750000000000);
	});

	test("does not mutate the original message", () => {
		const original = baseAssistantMessage();
		const m = attachArtifactsToMessage(original, [diffArtifact]);
		expect(original.artifacts).toBeUndefined();
		expect(m).not.toBe(original);
	});

	test("appends to existing artifacts instead of replacing", () => {
		const withOne = attachArtifactsToMessage(baseAssistantMessage(), [diffArtifact]);
		const withTwo = attachArtifactsToMessage(withOne, [modelArtifact]);
		expect(withTwo.artifacts).toHaveLength(2);
		expect(withTwo.artifacts?.[0]?.kind).toBe("diff");
		expect(withTwo.artifacts?.[1]?.kind).toBe("model");
		// the intermediate message keeps only its own artifact
		expect(withOne.artifacts).toHaveLength(1);
	});
});

describe("turn artifact collection (store-free flow)", () => {
	let repo = "";
	let sessionDir = "";
	const SESSION = '<?xml version="1.0"?><Vsp_Geometry><Name>test</Name></Vsp_Geometry>';
	const sessionPath = () => join(sessionDir, "session.vsp3");

	beforeAll(() => {
		// The git repo and the session model live in SEPARATE dirs (like the app:
		// the session .vsp3 is never part of the workspace tree), so the session
		// file can't leak into changedFiles.
		repo = mkdtempSync(join(tmpdir(), "aerotui-collect-repo-"));
		expect(git(repo, ["init", "-q"]).status).toBe(0);
		expect(git(repo, ["config", "user.email", "t@t.t"]).status).toBe(0);
		expect(git(repo, ["config", "user.name", "t"]).status).toBe(0);
		writeFileSync(join(repo, "airfoil.dat"), "NACA 2412\n");
		expect(git(repo, ["add", "-A"]).status).toBe(0);
		expect(git(repo, ["commit", "-qm", "init"]).status).toBe(0);
		sessionDir = mkdtempSync(join(tmpdir(), "aerotui-collect-session-"));
		writeFileSync(sessionPath(), SESSION);
	});
	afterAll(() => {
		if (repo) rmSync(repo, { recursive: true, force: true });
		if (sessionDir) rmSync(sessionDir, { recursive: true, force: true });
	});

	test("collects diff + before/after model pair when the turn changed files and model", async () => {
		const before = await snapshotWorkspace(repo, sessionPath());
		// the turn: a file changed AND the session model changed
		writeFileSync(join(repo, "airfoil.dat"), "NACA 0012\n");
		writeFileSync(sessionPath(), SESSION.replace("test", "changed"));
		const after = await snapshotWorkspace(repo, sessionPath());

		const captured = await collectTurnArtifacts(before, after, [tri()], [tri2()], undefined, repo, sessionPath());
		expect(captured.diff).not.toBeNull();
		expect(captured.diff?.title).toContain("1 file");
		expect(captured.diff?.lines.length).toBeGreaterThan(0); // real git diff, not just names
		expect(captured.modelBefore).not.toBeNull();
		expect(captured.modelBefore?.stage).toBe("before");
		expect(captured.modelAfter).not.toBeNull();
		expect(captured.modelAfter?.stage).toBe("after");
	});

	test("no diff artifact when no files changed (git diff is gated)", async () => {
		// restore the tree, then change ONLY the session model
		expect(git(repo, ["checkout", "--", "airfoil.dat"]).status).toBe(0);
		const before = await snapshotWorkspace(repo, sessionPath());
		writeFileSync(sessionPath(), SESSION.replace("test", "again"));
		const after = await snapshotWorkspace(repo, sessionPath());
		expect(after.changedFiles).toHaveLength(0);

		const captured = await collectTurnArtifacts(before, after, [tri()], [tri2()], undefined, repo, sessionPath());
		expect(captured.diff).toBeNull();
		expect(captured.modelBefore).not.toBeNull();
		expect(captured.modelAfter).not.toBeNull();
	});

	test("the turn flow produces a message with artifacts attached (no store identity)", async () => {
		const before = await snapshotWorkspace(repo, sessionPath());
		writeFileSync(sessionPath(), SESSION.replace("test", "flow"));
		const after = await snapshotWorkspace(repo, sessionPath());
		expect(after.vspFingerprint).not.toBe(before.vspFingerprint);

		// the exact handleSend flow: collect, filter non-null, attach, push
		const captured = await collectTurnArtifacts(before, after, [tri()], [tri2()], undefined, repo, sessionPath());
		const artifacts = [captured.diff, captured.modelBefore, captured.modelAfter].filter(
			(a): a is ChatArtifact => a !== null,
		);
		const final = attachArtifactsToMessage(baseAssistantMessage(), artifacts);

		expect(final.artifacts?.length).toBe(2); // before + after pair (no file changes)
		expect(final.role).toBe("assistant");
		expect(final.content).toBe("built a wing");
		// base message stays pristine
		expect(baseAssistantMessage().artifacts).toBeUndefined();
	});

	test("parametric provenance flows through collectTurnArtifacts to the after-state", async () => {
		const before = await snapshotWorkspace(repo, sessionPath());
		writeFileSync(sessionPath(), SESSION.replace("test", "param"));
		const after = await snapshotWorkspace(repo, sessionPath());
		expect(after.vspFingerprint).not.toBe(before.vspFingerprint);
		const def: WingDefinition = {
			name: "PW",
			stations: [
				{ airfoil: "NACA 2412", chord: 1.5 },
				{ airfoil: "NACA 0012", chord: 0.8 },
			],
			segments: [{ span: 4, sweep: 2, dihedral: 1 }],
		};

		const captured = await collectTurnArtifacts(before, after, [tri()], [tri2()], def, repo, sessionPath());
		expect(captured.modelAfter?.parametric).toEqual(def);
	});
});
