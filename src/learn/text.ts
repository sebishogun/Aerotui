/**
 * Word-wrapping for the Learn reader's prose column. Pure + unit-tested.
 */

/**
 * Greedy word-wrap to `width` columns. Preserves explicit newlines as paragraph
 * breaks, never splits a word shorter than the width, and hard-breaks a single
 * over-long token (e.g. a URL) so it can't overflow the column.
 */
export function wrapText(text: string, width: number): string[] {
	if (width < 1) return text.split("\n");
	const out: string[] = [];
	for (const paragraph of text.split("\n")) {
		if (paragraph.trim() === "") {
			out.push("");
			continue;
		}
		let line = "";
		for (const word of paragraph.split(/\s+/)) {
			let w = word;
			// Hard-break a token longer than the column.
			while (w.length > width) {
				if (line) {
					out.push(line);
					line = "";
				}
				out.push(w.slice(0, width));
				w = w.slice(width);
			}
			if (line.length === 0) {
				line = w;
			} else if (line.length + 1 + w.length <= width) {
				line += ` ${w}`;
			} else {
				out.push(line);
				line = w;
			}
		}
		if (line) out.push(line);
	}
	return out;
}
