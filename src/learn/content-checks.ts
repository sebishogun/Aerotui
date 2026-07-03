/**
 * Pure structural + style checks over the Learn course content.
 *
 * Single source of truth for the editorial rules the July-2026 pass
 * established: every check here is enforced in CI by
 * src/__tests__/learn/learn-style.test.ts and runnable standalone via
 * scripts/dev/validate-learn.ts. Pure functions over the Course object —
 * no filesystem access (asset existence takes a predicate).
 */

import type { Block, Course } from "./types";

export interface ContentIssue {
	/** "moduleId/sectionId" the issue was found in. */
	where: string;
	message: string;
}

/** Every ascii block's diagramId must exist in the DIAGRAMS registry. */
export function checkDiagramIds(course: Course, diagramIds: ReadonlySet<string>): ContentIssue[] {
	const issues: ContentIssue[] = [];
	forEachBlock(course, (b, where) => {
		if (b.kind === "ascii" && b.diagramId && !diagramIds.has(b.diagramId))
			issues.push({ where, message: `unknown diagramId '${b.diagramId}'` });
	});
	return issues;
}

/** Every citation key must exist in the shared bibliography. */
export function checkCitations(course: Course): ContentIssue[] {
	const issues: ContentIssue[] = [];
	forEachBlock(course, (b, where) => {
		if (b.kind === "citation")
			for (const key of b.sources)
				if (!course.sources[key]) issues.push({ where, message: `unknown citation source '${key}'` });
	});
	return issues;
}

/** Every xref must target a real module + section. */
export function checkXrefs(course: Course): ContentIssue[] {
	const sections = new Set<string>();
	for (const m of course.modules) for (const s of m.sections) sections.add(`${m.id}/${s.id}`);
	const issues: ContentIssue[] = [];
	forEachBlock(course, (b, where) => {
		if (b.kind === "xref")
			for (const it of b.items)
				if (!sections.has(`${it.moduleId}/${it.sectionId}`))
					issues.push({ where, message: `dangling xref → ${it.moduleId}/${it.sectionId}` });
	});
	return issues;
}

/** Every image block's asset file must exist (existence is injected). */
export function checkAssets(course: Course, assetExists: (asset: string) => boolean): ContentIssue[] {
	const issues: ContentIssue[] = [];
	forEachBlock(course, (b, where) => {
		if (b.kind === "image" && !assetExists(b.asset))
			issues.push({ where, message: `missing asset '${b.asset}'` });
	});
	return issues;
}

/**
 * ASCII fallbacks must stay ≤ maxCols so they never wrap in the reader's
 * center panel (the editorial cap is 64).
 */
export function checkAsciiWidth(course: Course, maxCols = 64): ContentIssue[] {
	const issues: ContentIssue[] = [];
	forEachBlock(course, (b, where) => {
		if (b.kind === "ascii")
			for (const line of b.art.split("\n"))
				if (line.length > maxCols)
					issues.push({ where, message: `art line ${line.length} cols (max ${maxCols}): "${line.slice(0, 40)}…"` });
	});
	return issues;
}

/**
 * Course prose is US English. Verbatim quotes (and their attributions) are
 * exempt — they must stay as their authors wrote them.
 */
const UK_SPELLINGS =
	/\b(colour(?:s|ed)?|centre(?:d|line)?|optimis(?:e|es|ed|ing|ation|ations|er|ers)|analys(?:e|es(?!\b\s+(?:of|show))|ed|ing)|behaviours?|modell(?:ed|ing)|aerofoils?|normalis(?:e|ed|ing)|minimis(?:e|ed|ing)|maximis(?:e|ed|ing)|summaris(?:e|es|ed|ing)|organis(?:e|ed|ing|es)|licence[sd]?|greys?|metres?|kilometres?|travelled|anticlockwise|maths|parametris(?:e|ed|ation))\b/;

export function checkSpelling(course: Course): ContentIssue[] {
	const issues: ContentIssue[] = [];
	forEachBlock(course, (b, where) => {
		if (b.kind === "quote") return; // verbatim
		for (const text of proseStrings(b)) {
			const m = UK_SPELLINGS.exec(text);
			if (m) issues.push({ where, message: `UK spelling '${m[0]}' in ${b.kind}: "…${text.slice(Math.max(0, m.index - 20), m.index + 24)}…"` });
		}
	});
	// module/section chrome too
	for (const mod of course.modules) {
		for (const s of [mod.title, mod.subtitle ?? ""]) {
			const m = UK_SPELLINGS.exec(s);
			if (m) issues.push({ where: mod.id, message: `UK spelling '${m[0]}' in module title/subtitle` });
		}
		for (const sec of mod.sections) {
			const m = UK_SPELLINGS.exec(`${sec.title} ${sec.summary ?? ""}`);
			if (m) issues.push({ where: `${mod.id}/${sec.id}`, message: `UK spelling '${m[0]}' in section title/summary` });
		}
	}
	return issues;
}

/** The prose-bearing strings of a block (code/art/latex/urls excluded). */
function proseStrings(b: Block): string[] {
	switch (b.kind) {
		case "heading":
		case "prose":
			return [b.text];
		case "list":
			return b.items;
		case "math":
			return b.caption ? [b.caption] : [];
		case "code":
			return b.caption ? [b.caption] : [];
		case "ascii":
			return b.caption ? [b.caption] : [];
		case "image":
			return [b.alt, b.caption ?? ""];
		case "callout":
			return [b.text];
		case "links":
			return b.items.flatMap((it) => [it.label, it.note ?? ""]);
		case "problem":
			return [b.prompt, b.hint ?? "", b.answer, ...(b.given ?? []), ...(b.working ?? [])];
		case "citation":
			return b.note ? [b.note] : [];
		case "xref":
			return b.items.map((it) => it.label);
		default:
			return [];
	}
}

function forEachBlock(course: Course, fn: (b: Block, where: string) => void): void {
	for (const m of course.modules)
		for (const s of m.sections) for (const b of s.blocks) fn(b, `${m.id}/${s.id}`);
}

/** Run every check; returns all issues (assets skipped if no predicate given). */
export function checkAll(
	course: Course,
	diagramIds: ReadonlySet<string>,
	assetExists?: (asset: string) => boolean,
): ContentIssue[] {
	return [
		...checkDiagramIds(course, diagramIds),
		...checkCitations(course),
		...checkXrefs(course),
		...(assetExists ? checkAssets(course, assetExists) : []),
		...checkAsciiWidth(course),
		...checkSpelling(course),
	];
}
