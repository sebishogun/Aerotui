/**
 * Render the structured Learn course (see ./types.ts) to GitHub-flavoured
 * Markdown, so the curriculum + manuals are also readable as plain docs in the
 * repo. The structured content stays the single source of truth — these docs
 * are GENERATED (scripts/docs/generate-learn-docs.ts), never hand-edited, so
 * they can't drift (a test regenerates and diffs them).
 *
 * Pure: block/module/index/bibliography → string. The caller supplies href
 * helpers so this module never touches the filesystem.
 */

import type { Block, Course, Module, Source } from "./types";

/** How to link assets/diagrams from a generated page (kept out of this pure module). */
export interface MarkdownLinks {
	/** Href for a bundled image asset (e.g. a relative path to src/learn/assets). */
	assetHref(asset: string): string;
	/** Href for a rendered diagram PNG, or null to fall back to ASCII only. */
	diagramHref(diagramId: string): string | null;
}

const ALERT: Record<string, string> = {
	note: "NOTE",
	tip: "TIP",
	warning: "WARNING",
	insight: "IMPORTANT",
	history: "NOTE",
};

/** Format a bibliographic source as a one-line citation (with a link if present). */
export function formatSource(s: Source): string {
	const bits = [s.authors, `*${s.title}*`, s.publisher];
	if (s.year) bits.push(String(s.year));
	let out = bits.join(", ");
	if (s.locator) out += ` (${s.locator})`;
	if (s.url) out += ` — <${s.url}>`;
	return out;
}

/** Quote every line of a (possibly multi-line) string for a Markdown blockquote. */
function quoteLines(text: string): string {
	return text
		.split("\n")
		.map((l) => `> ${l}`.trimEnd())
		.join("\n");
}

/** Render one content block to Markdown. */
export function blockToMarkdown(block: Block, course: Course, links: MarkdownLinks): string {
	const b = block;
	switch (b.kind) {
		case "heading":
			return `${b.level === 3 ? "####" : "###"} ${b.text}`;
		case "prose":
			return b.text;
		case "list":
			return b.items.map((it, i) => (b.ordered ? `${i + 1}. ${it}` : `- ${it}`)).join("\n");
		case "math": {
			// GitHub renders $$…$$; keep the Unicode form as an always-legible caption.
			const cap = b.caption ? `\n\n_${b.caption}_` : "";
			return `$$\n${b.latex}\n$$\n\n> ${b.unicode}${cap}`;
		}
		case "code": {
			const cap = b.caption ? `\n\n_${b.caption}_` : "";
			return `\`\`\`${b.lang}\n${b.code}\n\`\`\`${cap}`;
		}
		case "ascii": {
			const href = b.diagramId ? links.diagramHref(b.diagramId) : null;
			const cap = b.caption ?? (b.diagramId ?? "diagram");
			const ascii = `<details>\n<summary>ASCII version</summary>\n\n\`\`\`text\n${b.art}\n\`\`\`\n</details>`;
			if (href) return `![${cap}](${href})\n\n_${cap}_\n\n${ascii}`;
			return `\`\`\`text\n${b.art}\n\`\`\`${b.caption ? `\n\n_${b.caption}_` : ""}`;
		}
		case "image": {
			const cap = b.caption ? `\n\n_${b.caption}_` : "";
			const credit = b.credit ? `\n\n<sub>${b.credit}</sub>` : "";
			return `![${b.alt}](${links.assetHref(b.asset)})${cap}${credit}`;
		}
		case "callout":
			return `> [!${ALERT[b.tone] ?? "NOTE"}]\n${quoteLines(b.text)}`;
		case "quote": {
			const url = b.url ? `  \n> <${b.url}>` : "";
			return `> ${b.text}\n>\n> — ${b.attribution}${url}`;
		}
		case "links":
			return `**Learn more:**\n\n${b.items
				.map((l) => `- [${l.label}](${l.url})${l.note ? ` — ${l.note}` : ""}`)
				.join("\n")}`;
		case "problem": {
			const given = b.given?.length ? `\n>\n> **Given:** ${b.given.join("; ")}` : "";
			const hint = b.hint ? `\n>\n> **Hint:** ${b.hint}` : "";
			const working = b.working?.length ? `${b.working.join("\n")}\n\n` : "";
			return (
				`> **✎ Problem.** ${b.prompt}${given}${hint}\n\n` +
				`<details>\n<summary>Show solution</summary>\n\n${working}**Answer:** ${b.answer}\n</details>`
			);
		}
		case "citation": {
			const note = b.note ? `${b.note}\n\n` : "";
			const refs = b.sources
				.map((id) => (course.sources[id] ? `- ${formatSource(course.sources[id])}` : null))
				.filter(Boolean)
				.join("\n");
			return `${note}${refs}`;
		}
		case "xref":
			return `**See also:**\n\n${b.items.map((i) => `- [${i.label}](${i.moduleId}.md#${i.sectionId})`).join("\n")}`;
	}
}

/** Render a whole module to a Markdown page. */
export function moduleToMarkdown(module: Module, course: Course, links: MarkdownLinks): string {
	const meta = [module.level, module.minutes ? `${module.minutes} min read` : null]
		.filter(Boolean)
		.join(" · ");
	const head = [
		`# ${module.title}`,
		module.subtitle ? `> ${module.subtitle}` : null,
		meta ? `_${meta}_` : null,
		"_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._",
	].filter(Boolean);

	const body: string[] = [];
	for (const sec of module.sections) {
		body.push(`<a id="${sec.id}"></a>`);
		body.push(`## ${sec.title}`);
		if (sec.summary) body.push(`_${sec.summary}_`);
		for (const block of sec.blocks) body.push(blockToMarkdown(block, course, links));
	}
	return `${[...head, ...body].join("\n\n")}\n`;
}

/** Render the course index (README) listing every module. */
export function courseIndexToMarkdown(course: Course): string {
	const rows = course.modules.map((m) => {
		const meta = [m.level, m.minutes ? `${m.minutes} min` : null].filter(Boolean).join(" · ");
		return `| [${m.title}](${m.id}.md) | ${m.subtitle ?? ""} | ${meta} |`;
	});
	// The table header, separator and rows must be on contiguous lines (no blank
	// line between them) or GitHub won't render it as a table.
	const table = ["| Module | About | Length |", "|--------|-------|--------|", ...rows].join("\n");
	return [
		`# ${course.title}`,
		"The AeroTUI in-app curriculum + tool manuals, written out as docs.",
		"Read it interactively in the app (`bun run dev` → **Shift+L**), where the diagrams and photos render as kitty/sixel graphics, code blocks are copy-to-clipboard, problems reveal on `a`, and you can pin notes with `n`. These pages are generated from the same structured content.",
		table,
		"See [bibliography.md](bibliography.md) for the cited sources.",
		NOTES_WHILE_READING,
		"_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._",
	].join("\n\n").concat("\n");
}

/** The interactive note-editor workflow, appended to the README index. */
export const NOTES_WHILE_READING = `## Notes while you read

Press \`n\` anywhere in a lesson to open the shared note editor, anchored to the
**current section** — and inside a section, to the block or figure under the
cursor. It is the same editor the Chat composer and the Vault/Design note
editors use:

- **Multiline** — \`Enter\` inserts a newline; \`Esc\` returns to reading
- \`Ctrl+S\` or \`:w\` saves and stays open · \`:q\` closes only when clean ·
  \`:q!\` discards · \`:wq\` saves then closes (a failed save stays open)
- \`Alt+V\` toggles Vim editing **app-wide** — one persisted preference for
  Chat and every note editor (\`:set vim on|off\` and the Settings overlay use
  the same state): motions, counts, text objects, \`u\`/\`Ctrl+R\`/\`.\`
- \`Ctrl+V\` pastes the system clipboard in insert mode; bracketed terminal
  paste works too`;

/** Render the shared bibliography page. */
export function bibliographyToMarkdown(course: Course): string {
	const sources = Object.values(course.sources).sort((a, b) => a.authors.localeCompare(b.authors));
	const items = sources.map((s) => `- ${formatSource(s)}`).join("\n");
	return [
		"# Bibliography",
		"Sources cited across the AeroTUI Learn curriculum and manuals.",
		items,
		"_Generated from `src/learn/content/sources.ts` — do not edit by hand (run `bun run docs:learn`)._",
	].join("\n\n").concat("\n");
}
