/**
 * Learn subsystem core tests: search, OSC-52 clipboard, word-wrap, and content
 * integrity (citations resolve, ids unique).
 */

import { describe, test, expect } from "bun:test";
import { searchCourse, blockText } from "../../learn/search";
import { osc52 } from "../../learn/clipboard";
import { wrapText } from "../../learn/text";
import { COURSE } from "../../learn/content";
import { decodeAsset } from "../../learn/image-asset";
import type { Course } from "../../learn/types";

describe("searchCourse", () => {
	test("finds a section by a body-text term and returns a snippet", () => {
		const hits = searchCourse(COURSE, "reynolds");
		expect(hits.length).toBeGreaterThan(0);
		expect(hits[0].snippet.toLowerCase()).toContain("reynolds");
		expect(hits[0].moduleId).toBe("governing-equations");
	});

	test("title matches outrank body matches", () => {
		// 'myth' is in the section TITLE 'The myth to unlearn…' (weight 100) and in
		// the body of other sections (weight 30) → the titled section ranks first.
		const hits = searchCourse(COURSE, "myth");
		expect(hits[0].sectionId).toBe("the-myth");
	});

	test("multi-token query is AND (every token must appear)", () => {
		expect(searchCourse(COURSE, "equal transit").length).toBeGreaterThan(0);
		expect(searchCourse(COURSE, "reynolds zzzznotaword")).toHaveLength(0);
	});

	test("empty query yields nothing", () => {
		expect(searchCourse(COURSE, "   ")).toHaveLength(0);
	});

	test("is accent-insensitive: 'coanda' matches 'Coandã'", () => {
		const hits = searchCourse(COURSE, "coanda");
		expect(hits.length).toBeGreaterThan(0);
		expect(hits.some((h) => h.moduleId === "how-wings-lift")).toBe(true);
	});

	test("at most one hit per section", () => {
		const hits = searchCourse(COURSE, "the");
		const keys = hits.map((h) => `${h.moduleId}/${h.sectionId}`);
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe("blockText", () => {
	test("math block is searchable by its unicode fallback + caption", () => {
		const t = blockText({ kind: "math", latex: "x^2", unicode: "x²", caption: "square" });
		expect(t).toContain("x²");
		expect(t).toContain("square");
	});
	test("code block is searchable by its code", () => {
		const t = blockText({ kind: "code", lang: "bash", code: "aerotui polar" });
		expect(t).toContain("aerotui polar");
	});

	test("quote block is searchable by text + attribution", () => {
		const t = blockText({ kind: "quote", text: "too difficult to solve", attribution: "NASA" });
		expect(t).toContain("too difficult");
		expect(t).toContain("NASA");
	});

	test("links block is searchable by labels", () => {
		const t = blockText({
			kind: "links",
			items: [{ label: "MIT OCW 16.100", url: "https://ocw.mit.edu" }],
		});
		expect(t).toContain("MIT OCW 16.100");
	});

	test("problem block is searchable by prompt + answer", () => {
		const t = blockText({ kind: "problem", prompt: "Find Re", answer: "Re ≈ 2.7e5" });
		expect(t).toContain("Find Re");
		expect(t).toContain("2.7e5");
	});

	test("xref block is searchable by its link labels", () => {
		const t = blockText({
			kind: "xref",
			items: [{ label: "How a Wing Makes Lift", moduleId: "how-wings-lift", sectionId: "the-myth" }],
		});
		expect(t).toContain("How a Wing Makes Lift");
	});
});

describe("problems content", () => {
	test("every problem has a non-empty answer", () => {
		for (const mod of COURSE.modules)
			for (const sec of mod.sections)
				for (const b of sec.blocks)
					if (b.kind === "problem") expect(b.answer.trim().length).toBeGreaterThan(0);
	});
});

describe("osc52", () => {
	test("wraps base64 of the text in the OSC-52 clipboard escape", () => {
		const seq = osc52("hi");
		expect(seq).toBe(`\x1b]52;c;${Buffer.from("hi").toString("base64")}\x07`);
	});
	test("primary-selection variant uses 'p'", () => {
		expect(osc52("x", "p")).toContain(";p;");
	});
	test("round-trips arbitrary text through base64", () => {
		const text = 'aerotui smooth "NACA 0012" 0.5 3 -o out.dat';
		// Strip the known prefix `ESC ] 52 ; c ;` and the trailing BEL, then decode.
		const seq = osc52(text);
		const b64 = seq.slice(seq.indexOf(";c;") + 3, -1);
		expect(Buffer.from(b64, "base64").toString("utf8")).toBe(text);
	});
});

describe("wrapText", () => {
	test("wraps to the column width without splitting words", () => {
		const lines = wrapText("the quick brown fox jumps", 10);
		for (const l of lines) expect(l.length).toBeLessThanOrEqual(10);
		expect(lines.join(" ")).toBe("the quick brown fox jumps");
	});
	test("preserves blank lines as paragraph breaks", () => {
		expect(wrapText("a\n\nb", 20)).toEqual(["a", "", "b"]);
	});
	test("hard-breaks an over-long token so it can't overflow", () => {
		const lines = wrapText("https://averyveryverylongurl.example/path", 12);
		for (const l of lines) expect(l.length).toBeLessThanOrEqual(12);
	});
});

describe("content integrity", () => {
	const course: Course = COURSE;
	test("every cited source id resolves in the bibliography", () => {
		for (const mod of course.modules) {
			for (const sec of mod.sections) {
				for (const b of sec.blocks) {
					if (b.kind === "citation") {
						for (const id of b.sources) {
							expect(course.sources[id], `missing source '${id}'`).toBeDefined();
						}
					}
				}
			}
		}
	});
	test("every xref cross-reference resolves to a real module + section", () => {
		const sectionExists = (moduleId: string, sectionId: string): boolean =>
			course.modules.some((m) => m.id === moduleId && m.sections.some((s) => s.id === sectionId));
		for (const mod of course.modules) {
			for (const sec of mod.sections) {
				for (const b of sec.blocks) {
					if (b.kind === "xref") {
						for (const it of b.items) {
							expect(
								sectionExists(it.moduleId, it.sectionId),
								`xref in ${mod.id}/${sec.id} → '${it.moduleId}/${it.sectionId}' does not resolve`,
							).toBe(true);
						}
					}
				}
			}
		}
	});
	test("module and section ids are unique", () => {
		const modIds = course.modules.map((m) => m.id);
		expect(new Set(modIds).size).toBe(modIds.length);
		for (const mod of course.modules) {
			const secIds = mod.sections.map((s) => s.id);
			expect(new Set(secIds).size, `dup section in ${mod.id}`).toBe(secIds.length);
		}
	});
	test("every math block carries a non-empty unicode fallback", () => {
		for (const mod of course.modules) {
			for (const sec of mod.sections) {
				for (const b of sec.blocks) {
					if (b.kind === "math") expect(b.unicode.trim().length).toBeGreaterThan(0);
				}
			}
		}
	});
	test("every image block carries alt text + a licence/credit line", () => {
		for (const mod of course.modules) {
			for (const sec of mod.sections) {
				for (const b of sec.blocks) {
					if (b.kind === "image") {
						expect(b.alt.trim().length, `${mod.id}/${sec.id} alt`).toBeGreaterThan(0);
						expect((b.credit ?? "").trim().length, `${mod.id}/${sec.id} credit`).toBeGreaterThan(0);
					}
				}
			}
		}
	});
	test("every image block's asset exists and decodes", async () => {
		const assets = new Set<string>();
		for (const mod of course.modules)
			for (const sec of mod.sections)
				for (const b of sec.blocks) if (b.kind === "image") assets.add(b.asset);
		expect(assets.size).toBeGreaterThan(0);
		for (const asset of assets) {
			const img = await decodeAsset(asset);
			expect(img, `asset '${asset}' should decode`).not.toBeNull();
			expect(img?.width ?? 0).toBeGreaterThan(0);
			expect(img?.height ?? 0).toBeGreaterThan(0);
		}
	});
});
