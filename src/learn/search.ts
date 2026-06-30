/**
 * Full-text search across a Learn course — modules, sections, and block text.
 *
 * Mirrors the app's "search everything" feel: a case-insensitive, token-AND
 * matcher with field weighting (module/section titles rank above prose) and a
 * snippet around the first match. Pure + unit-tested.
 */

import type { Block, ContentRef, Course, Module, Section } from "./types";

export interface SearchHit extends ContentRef {
	/** Where the match landed, for labelling. */
	moduleTitle: string;
	sectionTitle: string;
	/** Best matching text (block text or a title). */
	snippet: string;
	score: number;
}

/** Plain searchable text for a block (empty for non-text blocks like math images). */
export function blockText(block: Block): string {
	switch (block.kind) {
		case "heading":
		case "prose":
		case "callout":
			return block.text;
		case "list":
			return block.items.join(" ");
		case "math":
			return `${block.unicode} ${block.caption ?? ""}`.trim();
		case "code":
			return `${block.code} ${block.caption ?? ""}`.trim();
		case "ascii":
			return block.caption ?? "";
		case "image":
			return `${block.alt} ${block.caption ?? ""}`.trim();
		case "quote":
			return `${block.text} ${block.attribution}`;
		case "links":
			return block.items.map((l) => `${l.label} ${l.note ?? ""}`).join(" ");
		case "problem":
			return `${block.prompt} ${block.answer} ${(block.given ?? []).join(" ")}`;
		case "citation":
			return block.note ?? "";
		case "xref":
			return block.items.map((i) => i.label).join(" ");
	}
}

/** Lowercase + strip diacritics so "coanda" matches "Coandã", "reθ" → "re", etc. */
export function fold(s: string): string {
	// NFD splits accented letters into base + combining marks; strip the marks
	// (Unicode Mark category) so "Coandã" folds to "coanda".
	return s
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase();
}

function snippetAround(text: string, queryTokens: string[], width = 90): string {
	const folded = fold(text);
	let at = -1;
	for (const t of queryTokens) {
		const i = folded.indexOf(t);
		if (i >= 0 && (at < 0 || i < at)) at = i;
	}
	if (at < 0) return text.slice(0, width).trim();
	const start = Math.max(0, at - Math.floor(width / 3));
	const slice = text.slice(start, start + width).trim();
	return (start > 0 ? "…" : "") + slice + (start + width < text.length ? "…" : "");
}

/** True when every query token appears in `text` (case- and accent-insensitive). */
function matchesAll(text: string, tokens: string[]): boolean {
	const folded = fold(text);
	return tokens.every((t) => folded.includes(t));
}

/**
 * Search a course. Returns hits ranked by a field-weighted score (title matches
 * beat summary beat body), most-relevant first, capped at `limit`.
 */
export function searchCourse(course: Course, query: string, limit = 30): SearchHit[] {
	const tokens = fold(query).split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return [];
	const hits: SearchHit[] = [];

	const consider = (
		text: string,
		weight: number,
		ref: ContentRef,
		mod: Module,
		sec: Section,
	): void => {
		if (!text || !matchesAll(text, tokens)) return;
		// Bonus when the whole query appears contiguously.
		const contiguous = fold(text).includes(tokens.join(" ")) ? 1.5 : 1;
		hits.push({
			...ref,
			moduleTitle: mod.title,
			sectionTitle: sec.title,
			snippet: snippetAround(text, tokens),
			score: weight * contiguous,
		});
	};

	for (const mod of course.modules) {
		for (const sec of mod.sections) {
			const ref = { moduleId: mod.id, sectionId: sec.id };
			consider(sec.title, 100, ref, mod, sec);
			if (sec.summary) consider(sec.summary, 60, ref, mod, sec);
			sec.blocks.forEach((b, blockIndex) => {
				const weight = b.kind === "heading" ? 80 : b.kind === "code" ? 40 : 30;
				consider(blockText(b), weight, { ...ref, blockIndex }, mod, sec);
			});
		}
	}

	// Keep the best hit per section so results aren't dominated by one long section.
	const bestPerSection = new Map<string, SearchHit>();
	for (const h of hits) {
		const key = `${h.moduleId}/${h.sectionId}`;
		const prev = bestPerSection.get(key);
		if (!prev || h.score > prev.score) bestPerSection.set(key, h);
	}
	return [...bestPerSection.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
