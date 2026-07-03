/**
 * Editorial-rule regression guards for the Learn course.
 *
 * CI enforcement of the July-2026 editorial pass: diagram ids resolve, ascii
 * fallbacks stay ≤ 64 columns (no wrapping in the reader's center panel), and
 * course prose stays US English (verbatim quotes exempt). Citations, xrefs and
 * image assets are additionally covered here through the same shared checks
 * (learn-core.test.ts covers decode-ability of the assets).
 */

import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
	checkAsciiWidth,
	checkAssets,
	checkCitations,
	checkDiagramIds,
	checkSpelling,
	checkXrefs,
} from "../../learn/content-checks";
import { COURSE } from "../../learn/content";
import { DIAGRAMS } from "../../visualization/learn-diagrams";

const DIAGRAM_IDS = new Set(Object.keys(DIAGRAMS));
const fmt = (issues: { where: string; message: string }[]) =>
	issues.map((i) => `${i.where}: ${i.message}`).join("\n");

describe("learn editorial guards", () => {
	test("every diagramId used by content exists in DIAGRAMS", () => {
		const issues = checkDiagramIds(COURSE, DIAGRAM_IDS);
		expect(issues, fmt(issues)).toEqual([]);
	});

	test("every citation key exists in the bibliography", () => {
		const issues = checkCitations(COURSE);
		expect(issues, fmt(issues)).toEqual([]);
	});

	test("every xref resolves to a real module/section", () => {
		const issues = checkXrefs(COURSE);
		expect(issues, fmt(issues)).toEqual([]);
	});

	test("every image asset exists on disk", () => {
		const issues = checkAssets(COURSE, (a) => existsSync(`src/learn/assets/${a}`));
		expect(issues, fmt(issues)).toEqual([]);
	});

	test("ascii fallbacks stay within 64 columns", () => {
		const issues = checkAsciiWidth(COURSE, 64);
		expect(issues, fmt(issues)).toEqual([]);
	});

	test("every pre-rendered equation asset exists (rebuild with `bun run docs:eq`)", async () => {
		const { EQ_IMAGES } = await import("../../learn/eq-manifest");
		const missing = Object.entries(EQ_IMAGES).filter(([, a]) => !existsSync(`src/learn/assets/${a}`));
		expect(missing.map(([l]) => l.slice(0, 50)), "missing equation PNGs").toEqual([]);
	});

	test("course prose is US English (quotes exempt)", () => {
		const issues = checkSpelling(COURSE);
		expect(issues, fmt(issues)).toEqual([]);
	});
});
