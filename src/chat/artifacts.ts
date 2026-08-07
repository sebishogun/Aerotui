import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DiffLine } from "../core/git-diff";
import { getDataDir } from "../core/paths";
import { deflateSync, inflateSync } from "node:zlib";

export interface ChatArtifactModelState {
	kind: "model";
	/** Base64 zlib-compressed small PNG (~420×160) of the model AT THIS STATE. */
	png: string;
	/** Captured at: pre-turn (before) or post-turn (after). */
	stage: "initial" | "before" | "after";
	/** Epoch ms of the capture. */
	at: number;
	/** Parametric definition when the state was built through a designer. */
	parametric?: unknown;
	/** Zlib-compressed (compressText) session .vsp3 copy (base64) — uniform restore path; inflate with decompressText. */
	vsp3?: string;
	label?: string;
}
export interface ChatArtifactDiff {
	kind: "diff";
	title: string;
	lines: DiffLine[];
	at: number;
}
/** Chat artifact attached to a message — PNG/vsp3 payloads are carried inline (base64) in memory; may be split into ~/.aerotui/chat-artifacts/ files later. */
export type ChatArtifact = ChatArtifactModelState | ChatArtifactDiff;

/** zlib-compress a string to base64 (memory scrollback + .vsp3 copies). */
export function compressText(text: string): string {
	return deflateSync(Buffer.from(text, "utf8"), { level: 6 }).toString("base64");
}
/** Inflate a compressText() payload. */
export function decompressText(payload: string): string {
	return inflateSync(Buffer.from(payload, "base64")).toString("utf8");
}

export interface WorkspaceSnapshot {
	gitChanged: boolean;
	/** Paths changed since HEAD (from git status --porcelain). */
	changedFiles: string[];
	/** VSP session model fingerprint (mtime+size) or null when no session file. */
	vspFingerprint: string | null;
}

/** Pre-turn snapshot of the workspace state (git changes + VSP session model fingerprint). */
export function snapshotWorkspace(workspacePath = process.cwd()): WorkspaceSnapshot {
	let changedFiles: string[] = [];
	try {
		const r = spawnSync("git", ["status", "--porcelain", "-z"], { cwd: workspacePath, encoding: "utf8" });
		if (r.status === 0) {
			// -z: NUL-separated records; rename emits TWO records (new path first, bare
			// source second — the bare one has no space after the 2 status chars and is
			// skipped by the regex). No quoting, no trailing-slash collapse.
			const records = r.stdout.split("\0").filter(Boolean);
			changedFiles = records
				.filter((rec) => /^.{2} /.test(rec))
				.map((rec) => rec.slice(3));
		}
	} catch {
		/* not a git repo — treat as no changes */
	}
	let vspFingerprint: string | null = null;
	try {
		const p = join(getDataDir(), "aerotui-vsp-session.vsp3");
		if (existsSync(p)) {
			const st = statSync(p);
			vspFingerprint = `${st.mtimeMs}:${st.size}`;
		}
	} catch {
		/* no session model yet */
	}
	return { gitChanged: changedFiles.length > 0, changedFiles, vspFingerprint };
}
