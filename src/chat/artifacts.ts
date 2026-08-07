import type { DiffLine } from "../core/git-diff";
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
