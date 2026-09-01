import { stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { colorizeDiff, getGitDiff, runGit, type DiffLine, type GitDiffOptions } from "../core/git-diff";
import { getDataDir } from "../core/paths";
import { deflate, deflateSync, inflateSync } from "node:zlib";
import { computeBounds } from "../visualization/gpu-renderer";
import { orientSpanHorizontal, trianglesToPositions } from "../visualization/fea-preview";
import { rasterizeScene } from "../visualization/mesh-raster";
import { encodePng } from "../visualization/png-encoder";
import { type WingDefinition, type WingSegment, type WingStation, validateWing } from "../integrations/openvsp/wing-builder";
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
/**
 * zlib-compress a string to base64 OFF the main thread (the async zlib API runs
 * on the threadpool) — the per-turn .vsp3 capture path, where a multi-MB
 * session model must not freeze the UI while it compresses. Same payload
 * format as compressText; decompressText restores both.
 */
export function compressTextAsync(text: string): Promise<string> {
	return new Promise((resolve, reject) => {
		deflate(Buffer.from(text, "utf8"), { level: 6 }, (err, buf) => {
			if (err) reject(err);
			else resolve(buf.toString("base64"));
		});
	});
}
/** Inflate a compressText() payload. */
export function decompressText(payload: string): string {
	return inflateSync(Buffer.from(payload, "base64")).toString("utf8");
}

/**
 * Restore a captured .vsp3 payload (compressText'd session copy) back to the
 * original bytes — the uniform file-based restore path. The caller writes these
 * to a temp file and publishes it as the session model.
 */
export function restoreVsp3(gzPayload: string): Uint8Array {
	return Buffer.from(decompressText(gzPayload), "utf8");
}

/**
 * Restore the parametric provenance of a captured model state: validate the
 * stored WingDefinition (required fields, finite numbers) and return it typed,
 * normalizing missing optional angles (sweep/dihedral) to 0. Throws with a
 * human message when the payload isn't a sound definition — the caller
 * surfaces the failure and falls back to the .vsp3 copy / a note.
 */
export function restoreParametric(def: unknown): WingDefinition {
	if (typeof def !== "object" || def === null) throw new Error("parametric payload is not an object");
	const w = def as Partial<WingDefinition>;
	if (typeof w.name !== "string" || w.name.trim().length === 0)
		throw new Error("parametric payload is missing a name");
	if (!Array.isArray(w.stations) || w.stations.length < 2)
		throw new Error("parametric payload needs at least 2 stations");
	if (!Array.isArray(w.segments)) throw new Error("parametric payload is missing segments");
	if (w.segments.length !== w.stations.length - 1)
		throw new Error(`parametric payload segments (${w.segments.length}) must be exactly stations−1 (${w.stations.length - 1})`);
	const stations: WingStation[] = w.stations.map((raw, i) => {
		const s = raw as Partial<WingStation>;
		if (typeof s.airfoil !== "string" || s.airfoil.trim().length === 0)
			throw new Error(`parametric station ${i + 1} is missing an airfoil`);
		if (typeof s.chord !== "number" || !Number.isFinite(s.chord) || s.chord <= 0)
			throw new Error(`parametric station ${i + 1} chord must be a positive number (got ${s.chord})`);
		const station: WingStation = { airfoil: s.airfoil, chord: s.chord };
		if (typeof s.twist === "number" && Number.isFinite(s.twist)) station.twist = s.twist;
		return station;
	});
	const segments: WingSegment[] = w.segments.map((raw, i) => {
		const s = raw as Partial<WingSegment>;
		if (typeof s.span !== "number" || !Number.isFinite(s.span) || s.span <= 0)
			throw new Error(`parametric segment ${i + 1} span must be a positive number (got ${s.span})`);
		const seg: WingSegment = { span: s.span };
		seg.sweep = typeof s.sweep === "number" && Number.isFinite(s.sweep) ? s.sweep : 0;
		seg.dihedral = typeof s.dihedral === "number" && Number.isFinite(s.dihedral) ? s.dihedral : 0;
		return seg;
	});
	const normalized: WingDefinition = { name: w.name, stations, segments };
	const err = validateWing(normalized);
	if (err) throw new Error(`parametric restore: ${err}`);
	return normalized;
}

/**
 * Return a NEW message with `artifacts` appended (the original message is left
 * untouched — Solid stores must never get mutated objects). When the message has
 * no artifacts yet this is equivalent to a shallow copy plus the list.
 */
export function attachArtifactsToMessage(
	message: import("../core/types").ChatMessage,
	artifacts: ChatArtifact[],
): import("../core/types").ChatMessage {
	if (artifacts.length === 0) return message;
	return {
		...message,
		artifacts: [...(message.artifacts ?? []), ...artifacts],
	};
}

export interface WorkspaceSnapshot {
	gitChanged: boolean;
	/** Paths changed since HEAD (from git status --porcelain). */
	changedFiles: string[];
	/** VSP session model fingerprint (mtime+size) or null when no session file. */
	vspFingerprint: string | null;
	/** Epoch ms the snapshot was taken (before/after pair timestamps). */
	capturedAt: number;
	/** Zlib-compressed (compressText) session .vsp3 copy (base64), or undefined when no session file exists. */
	vsp3?: string;
}

export interface SnapshotOptions {
	/** Kill a hung `git status` after this many ms (default 5000) — the repo is then treated as unchanged. */
	gitTimeoutMs?: number;
	/** The git binary to spawn (default "git") — injectable for tests. */
	gitCommand?: string;
}

/**
 * Pre-turn snapshot of the workspace state (git changes + VSP session model
 * fingerprint + .vsp3 copy). Fully async end-to-end: git status runs as a
 * bounded, reaped subprocess (killed on timeout; a stalled repo never fails or
 * blocks the turn), the session model is stat+read asynchronously, and its
 * deflate runs off the main thread. Missing model files, non-repos, and
 * stat→read deletion races all degrade to "no change" — never a throw.
 */
export async function snapshotWorkspace(
	workspacePath = process.cwd(),
	sessionPath = join(getDataDir(), "aerotui-vsp-session.vsp3"),
	options: SnapshotOptions = {},
): Promise<WorkspaceSnapshot> {
	const [status, session] = await Promise.all([
		gitStatusPorcelain(workspacePath, options),
		readSessionVsp3(sessionPath),
	]);
	return {
		gitChanged: status.changedFiles.length > 0,
		changedFiles: status.changedFiles,
		vspFingerprint: session?.fingerprint ?? null,
		capturedAt: Date.now(),
		vsp3: session?.vsp3,
	};
}

async function gitStatusPorcelain(
	workspacePath: string,
	options: SnapshotOptions,
): Promise<{ changedFiles: string[] }> {
	try {
		const r = await runGit(["status", "--porcelain", "-z"], workspacePath, {
			timeoutMs: options.gitTimeoutMs ?? 5000,
			command: options.gitCommand ?? "git",
		});
		// Not a repo (128), spawn failure, or a timeout kill all read as "no changes".
		if (r.status !== 0) return { changedFiles: [] };
		// -z: NUL-separated records; rename emits TWO records (new path first, bare
		// source second — the bare one has no space after the 2 status chars and is
		// skipped by the regex). No quoting, no trailing-slash collapse.
		const records = r.stdout.split("\0").filter(Boolean);
		return {
			changedFiles: records
				.filter((rec) => /^.{2} /.test(rec))
				.map((rec) => rec.slice(3)),
		};
	} catch {
		return { changedFiles: [] };
	}
}

/**
 * Fingerprint + zlib-compressed copy of the session .vsp3, from ONE stat and
 * ONE read. A model that disappears between stat and read (or any read error)
 * reads as "no session model" — the snapshot never throws on a vanished file.
 */
async function readSessionVsp3(
	sessionPath: string,
): Promise<{ fingerprint: string; vsp3: string } | null> {
	try {
		const st = await stat(sessionPath);
		if (!st.isFile()) return null;
		const text = await readFile(sessionPath, "utf8");
		return {
			fingerprint: `${st.mtimeMs}:${st.size}`,
			vsp3: await compressTextAsync(text),
		};
	} catch {
		return null;
	}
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

/**
 * Collect the model states for the Workspace evolution filmstrip: every captured
 * model state, ordered by capture time, deduped by PNG fingerprint (identical
 * render = the same state — keep the EARLIEST capture, so the strip reads as a
 * timeline of first appearances). Non-model artifacts (diffs) and unrenderable
 * states (no png) are skipped.
 *
 * Scans the session's message artifacts — the capture pipeline's actual storage
 * (PNG/vsp3 ride inline on messages; the sidecar `~/.aerotui/chat-artifacts/`
 * directory is deferred). Restore payloads (vsp3/parametric) survive on the
 * returned state untouched.
 */
export function listArtifactStates(artifacts: readonly ChatArtifact[]): ChatArtifactModelState[] {
	return mergeArtifactStates([], artifacts);
}

/**
 * Merge a batch of artifact states into an existing all-time model-state index
 * (the Workspace filmstrip's source): deduped by PNG fingerprint (identical
 * render = the same state — keep the EARLIEST capture, so the strip reads as a
 * timeline of first appearances), capture-ordered. Non-model artifacts (diffs)
 * and unrenderable states (no png) are skipped. The store feeds every message
 * push through this, so windowing/compressing messages out of view never makes
 * a captured state vanish from the filmstrip.
 */
export function mergeArtifactStates(
	existing: readonly ChatArtifactModelState[],
	incoming: readonly ChatArtifact[],
): ChatArtifactModelState[] {
	const byFingerprint = new Map<string, ChatArtifactModelState>();
	for (const s of existing) byFingerprint.set(s.png, s);
	for (const a of incoming) {
		if (a.kind !== "model" || a.png === "") continue;
		const existingState = byFingerprint.get(a.png);
		if (!existingState || a.at < existingState.at) {
			byFingerprint.set(a.png, a);
		} else if (existingState.at === a.at) {
			// Same capture time: prefer the state with the richer restore
			// payload (vsp3 beats parametric beats neither), so a tie never
			// leaves the filmstrip with an unrestorable duplicate.
			const richer =
				(a.vsp3 !== undefined ? 2 : 0) + (a.parametric !== undefined ? 1 : 0);
			const existingScore =
				(existingState.vsp3 !== undefined ? 2 : 0) +
				(existingState.parametric !== undefined ? 1 : 0);
			if (richer > existingScore) byFingerprint.set(a.png, a);
		}
	}
	return [...byFingerprint.values()].sort((a, b) => a.at - b.at);
}

export interface TurnResult {
	changedFiles: string[];
	/** colorizeDiff-styled lines for the diff artifact (may be empty). */
	diffLines: DiffLine[];
	/** Triangles of the VSP model AFTER the turn (may be empty). */
	modelTrisAfter: Triangle[];
	/** True when the VSP session model changed during the turn. */
	vspChanged: boolean;
	/** Parametric provenance of the post-turn model: the WingDefinition that
	 *  built it when it came from the Wing Designer (else undefined). Restores
	 *  into the designer preloaded — the editable path over raw .vsp3 bytes. */
	parametricAfter?: unknown;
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
 *
 * Caller contract:
 * - `turn.vspChanged` must be computed by the CALLER (e.g.
 *   `before.vspFingerprint !== fingerprintAfter`) — this function does not compare.
 * - `turn.changedFiles`/`diffLines` are the POST-TURN working tree (cumulative
 *   across turns in an agentic session, not a per-turn delta — deliberate
 *   opencode-style choice).
 * - A deleted session model renders no after artifact (empty `modelTrisAfter`
 *   skips the pair).
 */
export async function captureArtifacts(
	before: WorkspaceSnapshot,
	turn: TurnResult,
	modelTrisBefore: Triangle[] = [],
	sessionPath = join(getDataDir(), "aerotui-vsp-session.vsp3"),
): Promise<ArtifactCapture> {
	const now = Date.now();
	const diff: ChatArtifactDiff | null =
		turn.changedFiles.length > 0
			? {
					kind: "diff",
					title: `${turn.changedFiles.length} file${turn.changedFiles.length === 1 ? "" : "s"} changed`,
					lines:
						turn.diffLines.length > 0
							? turn.diffLines
							: turn.changedFiles.map((f) => ({ text: f, fg: "#bbbbbb" })),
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
					...(before.vsp3 ? { vsp3: before.vsp3 } : {}),
				};
			}
		}
		const pngAfter = await renderModelPreview(turn.modelTrisAfter);
		if (pngAfter) {
			const vsp3After = (await readSessionVsp3(sessionPath))?.vsp3; // post-turn file read at capture time
			modelAfter = {
				kind: "model",
				png: pngAfter,
				stage: "after",
				at: now,
				...(turn.parametricAfter !== undefined ? { parametric: turn.parametricAfter } : {}),
				...(vsp3After ? { vsp3: vsp3After } : {}),
			};
		}
	}

	return { diff, modelAfter, modelBefore };
}

/**
 * Collect the artifacts for a completed turn from the BEFORE and AFTER workspace
 * snapshots. Store-free (pure-ish), so the turn flow is testable without the TUI
 * store — and structurally immune to store-proxy identity issues: the caller
 * attaches the returned artifacts to the message BEFORE pushing it.
 *
 * The git diff only runs when the after-snapshot saw changed files: getGitDiff
 * spawns up to 100 `git diff --no-index` processes for untracked files, and
 * agentic sessions accumulate untracked files — running it unconditionally
 * froze the UI after every turn.
 */
export async function collectTurnArtifacts(
	before: WorkspaceSnapshot,
	after: WorkspaceSnapshot,
	modelTrisBefore: Triangle[],
	modelTrisAfter: Triangle[],
	parametricAfter: unknown = undefined,
	workspacePath = process.cwd(),
	sessionPath = join(getDataDir(), "aerotui-vsp-session.vsp3"),
	diffOptions: GitDiffOptions = {},
): Promise<ArtifactCapture> {
	// Changed when a model existed before and differs now, OR a model was created
	// during the turn from nothing. A model DELETED during the turn (after null)
	// renders no pair — captureArtifacts skips it anyway.
	const vspChanged =
		after.vspFingerprint !== null && after.vspFingerprint !== before.vspFingerprint;
	const diffLines =
		after.changedFiles.length > 0 ? colorizeDiff(await getGitDiff(workspacePath, diffOptions)) : [];
	return captureArtifacts(
		before,
		{
			changedFiles: after.changedFiles,
			diffLines,
			modelTrisAfter,
			vspChanged,
			...(parametricAfter !== undefined ? { parametricAfter } : {}),
		},
		modelTrisBefore,
		sessionPath,
	);
}
