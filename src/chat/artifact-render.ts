/**
 * Pure rendering helpers for chat artifacts — pairing, labels, and headers.
 * No TUI/runtime imports so these stay unit-testable (and the components that
 * render artifacts stay thin).
 */
import type { DiffLine } from "../core/git-diff";
import type { ChatArtifact, ChatArtifactModelState } from "./artifacts";

/** A before/after pair of model states: the same model at two points in time. */
export interface ArtifactModelPair {
	before: ChatArtifactModelState;
	after: ChatArtifactModelState;
	label?: string;
}

export const PAIR_LABEL_BEFORE = "◀ before";
export const PAIR_LABEL_AFTER = "after ▶";

/** Labels for the two images of a before/after pair. */
export function artifactPairLabels(pair: ArtifactModelPair): [string, string] {
	return [PAIR_LABEL_BEFORE, PAIR_LABEL_AFTER];
}

/** Stage label for a standalone model state (no pair context). */
export function artifactStageLabel(stage: ChatArtifactModelState["stage"]): string {
	switch (stage) {
		case "before":
			return PAIR_LABEL_BEFORE;
		case "after":
			return PAIR_LABEL_AFTER;
		case "initial":
			return "initial";
	}
}

/**
 * "N files changed" header for a diff block. The artifact title already carries
 * the snapshot-accurate count ("N files changed" from capture) — keep it. When
 * the title is something else, derive the count from the `diff --git` headers in
 * the lines; if nothing is countable, fall back to the title.
 */
export function diffBlockHeader(title: string, lines: DiffLine[]): string {
	if (/^\d+ file(?:s)? changed$/.test(title)) return title;
	const fileCount = lines.filter((l) => l.text.startsWith("diff --git")).length;
	if (fileCount > 0) return `${fileCount} file${fileCount === 1 ? "" : "s"} changed`;
	return title;
}

/** A message's model artifacts, grouped for rendering. */
export type ModelArtifactRender =
	| { kind: "pair"; pair: ArtifactModelPair }
	| { kind: "single"; state: ChatArtifactModelState };

/**
 * Group a message's model artifacts into before/after pairs and singles, in
 * capture order. A "before" pairs with the immediately following "after" when
 * their labels match (undefined labels pair too — the capture default). Non-model
 * artifacts (diffs) are ignored.
 */
export function groupModelArtifacts(artifacts: ChatArtifact[]): ModelArtifactRender[] {
	const states = artifacts.filter((a): a is ChatArtifactModelState => a.kind === "model");
	const groups: ModelArtifactRender[] = [];
	for (let i = 0; i < states.length; i++) {
		const cur = states[i];
		const next = states[i + 1];
		if (
			cur.stage === "before" &&
			next &&
			next.stage === "after" &&
			(cur.label ?? null) === (next.label ?? null)
		) {
			groups.push({
				kind: "pair",
				pair: { before: cur, after: next, label: cur.label },
			});
			i++;
		} else {
			groups.push({ kind: "single", state: cur });
		}
	}
	return groups;
}

/** "HH:MM" local-time label for chat meta rows / artifact captions. */
export function chatTimeLabel(ms: number): string {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
