import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DiffLine } from "../core/git-diff";
import { getDataDir } from "../core/paths";
import { deflateSync, inflateSync } from "node:zlib";
import { computeBounds } from "../visualization/gpu-renderer";
import { orientSpanHorizontal, trianglesToPositions } from "../visualization/fea-preview";
import { rasterizeScene } from "../visualization/mesh-raster";
import { encodePng } from "../visualization/png-encoder";
import type { Triangle } from "../visualization/stl-wireframe";

export interface ChatArtifactModelState {
	kind: "model";
	/** Base64 small PNG (~420×160) of the model AT THIS STATE. */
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
	/** Epoch ms the snapshot was taken (before/after pair timestamps). */
	capturedAt: number;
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
	return { gitChanged: changedFiles.length > 0, changedFiles, vspFingerprint, capturedAt: Date.now() };
}

/**
 * Render model triangles to a small PNG (base64) for chat artifacts — the SAME
 * raster path KittySceneImage uses (triangles → positions → orient → rasterize
 * → PNG), just at artifact size. Cheap enough to run per agent turn. The return is
 * a PLAIN (uncompressed) base64 PNG — do not wrap it in compressText.
 */
export async function renderModelPreview(
	triangles: Triangle[],
	width = 420,
	height = 160,
): Promise<string> {
	if (!triangles.length) return "";
	const positions = orientSpanHorizontal(trianglesToPositions(triangles));
	const fitBounds = computeBounds(positions);
	const rgba = rasterizeScene(
		[{ positions, color: [0.62, 0.66, 0.72], shade: true }],
		{ width, height, yaw: 0.6, pitch: 0.5, fitBounds, background: [0.039, 0.039, 0.102] },
	);
	return Buffer.from(encodePng(rgba, width, height)).toString("base64");
}

export interface TurnResult {
	changedFiles: string[];
	/** colorizeDiff-styled lines for the diff artifact (may be empty). */
	diffLines: DiffLine[];
	/** Triangles of the VSP model AFTER the turn (may be empty). */
	modelTrisAfter: Triangle[];
	/** True when the VSP session model changed during the turn. */
	vspChanged: boolean;
}

export interface ArtifactCapture {
	/** Diff artifact when files changed, else null. */
	diff: ChatArtifactDiff | null;
	/** Model artifact for the post-turn state when vspChanged, else null. */
	modelAfter: ChatArtifactModelState | null;
	/** Model artifact for the pre-turn state when a model existed, else null. */
	modelBefore: ChatArtifactModelState | null;
}

/**
 * After an agent turn: compare against the pre-turn snapshot and produce the
 * artifacts to attach (diff block + before/after model pair).
 */
export async function captureArtifacts(
	before: WorkspaceSnapshot,
	turn: TurnResult,
	modelTrisBefore: Triangle[] = [],
): Promise<ArtifactCapture> {
	const now = Date.now();
	const diff: ChatArtifactDiff | null =
		turn.changedFiles.length > 0
			? {
					kind: "diff",
					title: `${turn.changedFiles.length} file${turn.changedFiles.length === 1 ? "" : "s"} changed`,
					lines: turn.diffLines,
					at: now,
				}
			: null;

	let modelBefore: ChatArtifactModelState | null = null;
	let modelAfter: ChatArtifactModelState | null = null;
	if (turn.vspChanged && turn.modelTrisAfter.length > 0) {
		if (modelTrisBefore.length > 0) {
			const pngBefore = await renderModelPreview(modelTrisBefore);
			if (pngBefore) {
				modelBefore = {
					kind: "model",
					png: pngBefore,
					stage: "before",
					at: before.capturedAt,
				};
			}
		}
		const pngAfter = await renderModelPreview(turn.modelTrisAfter);
		if (pngAfter) {
			modelAfter = { kind: "model", png: pngAfter, stage: "after", at: now };
		}
	}

	return { diff, modelAfter, modelBefore };
}
