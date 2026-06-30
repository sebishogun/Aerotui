/**
 * Learn / Theory subsystem — content model.
 *
 * The in-app aerospace curriculum + tool manuals are authored as structured,
 * data-driven content (not free markdown) so they can be navigated, searched,
 * cross-referenced and annotated like the rest of AeroTUI. A Course is a tree:
 *
 *   Course → Module → Section → Block[]
 *
 * Blocks are a small typed union (prose, heading, math, code, callout, citation,
 * list). Math carries BOTH a LaTeX source (rendered to an image where kitty/sixel
 * is available) and a Unicode fallback (always renders). Code blocks are
 * copy-to-clipboard targets. Citations reference a shared bibliography so claims
 * are sourced (Anderson, Drela, Batchelor, NASA, Cambridge, …).
 */

/** A bibliographic source, referenced from `citation` blocks by id. */
export interface Source {
	id: string;
	/** e.g. "Anderson, J. D." */
	authors: string;
	title: string;
	/** Publisher / journal / site, e.g. "Cambridge Univ. Press" or "NASA GRC". */
	publisher: string;
	year?: number;
	/** Page / chapter / section pointer, e.g. "§4.3" or "ch. 9". */
	locator?: string;
	url?: string;
}

export type Tone = "note" | "tip" | "warning" | "insight" | "history";

/** A single renderable unit within a section. */
export type Block =
	| { kind: "heading"; text: string; level?: 2 | 3 }
	| { kind: "prose"; text: string }
	| { kind: "list"; ordered?: boolean; items: string[] }
	/**
	 * An equation. `latex` is the source of truth (rendered to an image when the
	 * terminal supports graphics); `unicode` is the always-available fallback.
	 * `display` true => own line / centred; false => inline-ish.
	 */
	| { kind: "math"; latex: string; unicode: string; display?: boolean; caption?: string }
	/** A copyable command/code block. `lang` tags it (bash, fortran, ts, …). */
	| { kind: "code"; lang: string; code: string; caption?: string }
	/**
	 * Preformatted ASCII/Unicode diagram, rendered verbatim (no word-wrap). When
	 * `diagramId` is set and the terminal supports graphics, the reader can also
	 * render a real kitty/sixel line drawing (see visualization/learn-diagrams);
	 * the ASCII `art` is the always-available fallback.
	 */
	| { kind: "ascii"; art: string; caption?: string; diagramId?: string }
	/**
	 * A bundled (openly-licensed) raster image, shown in the diagram viewer via
	 * the PNG decoder → kitty/sixel. `asset` is a filename under src/learn/assets;
	 * `alt` is the text fallback; `credit` is the licence/attribution line.
	 */
	| { kind: "image"; asset: string; alt: string; caption?: string; credit?: string }
	| { kind: "callout"; tone: Tone; text: string }
	/** A verbatim quotation with attribution (and optional source URL). */
	| { kind: "quote"; text: string; attribution: string; url?: string }
	/** Curated external links (Wikipedia / NASA / MIT OCW / canonical texts). */
	| { kind: "links"; items: { label: string; url: string; note?: string }[] }
	/**
	 * A practice problem: prompt + givens + an optional hint shown always; the
	 * worked solution and answer are hidden until the reader reveals them (key
	 * `a`) — the "solve it, then check" flow.
	 */
	| {
			kind: "problem";
			prompt: string;
			given?: string[];
			hint?: string;
			working?: string[];
			answer: string;
	  }
	/** Cites one or more Sources by id, with optional inline note. */
	| { kind: "citation"; sources: string[]; note?: string }
	/**
	 * Navigable cross-references to OTHER sections of the course — "see also".
	 * Each item targets a module+section; the reader numbers them and a digit key
	 * jumps there (so the curriculum links to itself).
	 */
	| { kind: "xref"; items: { label: string; moduleId: string; sectionId: string }[] };

export interface Section {
	id: string;
	title: string;
	/** One-line summary shown in the nav + used as a search snippet. */
	summary?: string;
	blocks: Block[];
}

export interface Module {
	id: string;
	title: string;
	subtitle?: string;
	/** Rough difficulty, for ordering / labelling. */
	level?: "intro" | "core" | "advanced";
	/** Estimated read time in minutes (shown in nav). */
	minutes?: number;
	sections: Section[];
}

export interface Course {
	id: string;
	title: string;
	modules: Module[];
	/** Shared bibliography, keyed by Source.id. */
	sources: Record<string, Source>;
}

/** A flattened, addressable location within a course (for search + notes). */
export interface ContentRef {
	moduleId: string;
	sectionId: string;
	/** Index of the block within the section, when the hit is block-level. */
	blockIndex?: number;
}
