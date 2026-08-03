/**
 * Export the reader's personal notes (~/.aerotui/learn-notes.json) as a
 * Markdown study sheet, grouped by module → section in course order, with
 * block-anchored notes resolved to their block's position. Pure formatter —
 * the CLI supplies the notes map and writes the output.
 */

import type { Course } from "./types";
import type { NoteMap } from "./notes";

export function notesToMarkdown(course: Course, notes: NoteMap): string {
	const lines: string[] = ["# My Learn notes", ""];
	let count = 0;
	for (const mod of course.modules) {
		const moduleLines: string[] = [];
		for (const sec of mod.sections) {
			const base = `${mod.id}/${sec.id}`;
			// section-level note first, then block-anchored notes in BLOCK order (was
			// Object.entries insertion order, so the export listed blocks out of order).
			const entries: { label: string; text: string; at: number; idx: number }[] = [];
			const secNote = notes[base];
			if (secNote) entries.push({ label: "", text: secNote.text, at: secNote.updatedAt, idx: -1 });
			for (const [key, note] of Object.entries(notes)) {
				if (!key.startsWith(`${base}#`)) continue;
				const idx = Number(key.slice(base.length + 1));
				const block = sec.blocks[idx];
				const kind = block ? block.kind : "block";
				entries.push({ label: ` (on ${kind} ${idx + 1})`, text: note.text, at: note.updatedAt, idx });
			}
			entries.sort((a, b) => a.idx - b.idx);
			if (entries.length === 0) continue;
			moduleLines.push(`### ${sec.title}`, "");
			for (const e of entries) {
				const when = e.at ? new Date(e.at).toISOString().slice(0, 10) : "";
				moduleLines.push(`- ${e.text}${e.label}${when ? `  _(${when})_` : ""}`);
				count++;
			}
			moduleLines.push("");
		}
		if (moduleLines.length) lines.push(`## ${mod.title}`, "", ...moduleLines);
	}
	if (count === 0) lines.push("_No notes yet — press `n` in the Learn reader (Shift+L) to add one._", "");
	return `${lines.join("\n").trimEnd()}\n`;
}
