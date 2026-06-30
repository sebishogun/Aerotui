/**
 * Drift guard for the generated Learn docs (docs/learn/*.md).
 *
 * The Markdown is generated from the structured content; if someone edits the
 * content without re-running `bun run docs:learn`, these tests fail — keeping
 * the committed docs in sync with the source of truth.
 */

import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { COURSE } from "../../learn/content";
import {
	bibliographyToMarkdown,
	courseIndexToMarkdown,
	moduleToMarkdown,
} from "../../learn/to-markdown";
import { docsLinks, usedDiagramIds } from "../../../scripts/docs/generate-learn-docs";

const links = docsLinks(usedDiagramIds());
const read = (name: string): string => readFileSync(`docs/learn/${name}`, "utf8");

describe("generated Learn docs are in sync (run `bun run docs:learn` if this fails)", () => {
	test("README index matches", () => {
		expect(read("README.md")).toBe(courseIndexToMarkdown(COURSE));
	});

	test("bibliography matches", () => {
		expect(read("bibliography.md")).toBe(bibliographyToMarkdown(COURSE));
	});

	test("every module page matches its content", () => {
		for (const m of COURSE.modules) {
			expect(read(`${m.id}.md`), `docs/learn/${m.id}.md is stale`).toBe(moduleToMarkdown(m, COURSE, links));
		}
	});
});
