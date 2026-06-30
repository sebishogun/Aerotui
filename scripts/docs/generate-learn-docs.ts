/**
 * Generate the Learn course as Markdown docs under docs/learn/.
 *
 * The structured content in src/learn/ stays the single source of truth; this
 * script renders it to GitHub-readable Markdown (one file per module, an index,
 * and a bibliography) and rasterises each kitty diagram to a PNG the Markdown
 * embeds. Run via `bun run docs:learn`. A drift test (learn-docs.test.ts)
 * regenerates in memory and fails if the committed Markdown is stale.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COURSE } from "../../src/learn/content";
import {
	bibliographyToMarkdown,
	courseIndexToMarkdown,
	type MarkdownLinks,
	moduleToMarkdown,
} from "../../src/learn/to-markdown";
import { DIAGRAMS } from "../../src/visualization/learn-diagrams";
import { encodePng } from "../../src/visualization/png-encoder";

const OUT = "docs/learn";
const DIAG_W = 760;
const DIAG_H = 420;

/** Diagram ids actually referenced by the content (so we only render those). */
export function usedDiagramIds(): Set<string> {
	const used = new Set<string>();
	for (const m of COURSE.modules)
		for (const s of m.sections)
			for (const b of s.blocks)
				if (b.kind === "ascii" && b.diagramId && b.diagramId in DIAGRAMS) used.add(b.diagramId);
	return used;
}

/** Href helpers for a module page sitting in docs/learn/. */
export function docsLinks(used: Set<string>): MarkdownLinks {
	return {
		assetHref: (asset) => `../../src/learn/assets/${asset}`,
		diagramHref: (id) => (used.has(id) ? `diagrams/${id}.png` : null),
	};
}

function main(): void {
	const used = usedDiagramIds();
	mkdirSync(join(OUT, "diagrams"), { recursive: true });

	for (const id of used) {
		const { data } = DIAGRAMS[id](DIAG_W, DIAG_H);
		writeFileSync(join(OUT, "diagrams", `${id}.png`), encodePng(data, DIAG_W, DIAG_H));
	}

	const links = docsLinks(used);
	writeFileSync(join(OUT, "README.md"), courseIndexToMarkdown(COURSE));
	writeFileSync(join(OUT, "bibliography.md"), bibliographyToMarkdown(COURSE));
	for (const m of COURSE.modules) writeFileSync(join(OUT, `${m.id}.md`), moduleToMarkdown(m, COURSE, links));

	console.log(
		`Wrote ${COURSE.modules.length} module pages + README + bibliography and ${used.size} diagrams to ${OUT}/`,
	);
}

// Only generate when run directly (`bun run docs:learn`); importing this module
// (e.g. from the drift test) must NOT write files.
if (import.meta.main) main();
