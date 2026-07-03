/**
 * Learn reading-progress store — pure logic tests (mirrors notes.test.ts).
 */

import { describe, expect, test } from "bun:test";
import {
	EMPTY_PROGRESS,
	isRead,
	markRead,
	moduleReadCount,
	parseProgress,
	serializeProgress,
} from "../../learn/progress";
import { notesToMarkdown } from "../../learn/notes-export";
import { COURSE } from "../../learn/content";

describe("learn progress", () => {
	test("markRead records first visit and the resume point", () => {
		const p = markRead(EMPTY_PROGRESS, "m1", "s1", 1000);
		expect(isRead(p, "m1", "s1")).toBe(true);
		expect(p.lastModuleId).toBe("m1");
		expect(p.lastSectionId).toBe("s1");
	});

	test("first-visit time wins on revisits, resume point still updates", () => {
		let p = markRead(EMPTY_PROGRESS, "m1", "s1", 1000);
		p = markRead(p, "m1", "s2", 2000);
		p = markRead(p, "m1", "s1", 3000); // revisit
		expect(p.read["m1/s1"]).toBe(1000);
		expect(p.lastSectionId).toBe("s1");
	});

	test("moduleReadCount counts only visited sections of that module", () => {
		let p = markRead(EMPTY_PROGRESS, "m1", "s1", 1);
		p = markRead(p, "m1", "s3", 2);
		p = markRead(p, "m2", "s1", 3);
		expect(moduleReadCount(p, "m1", ["s1", "s2", "s3"])).toBe(2);
	});

	test("serialize → parse round-trips", () => {
		let p = markRead(EMPTY_PROGRESS, "m1", "s1", 1000);
		p = markRead(p, "m2", "s9", 2000);
		const back = parseProgress(serializeProgress(p));
		expect(back).toEqual(p);
	});

	test("parse tolerates corrupt input", () => {
		expect(parseProgress("not json")).toEqual({ read: {} });
		expect(parseProgress('{"read": {"a/b": "nope", "c/d": 5}}').read).toEqual({ "c/d": 5 });
	});
});

describe("notes export", () => {
	test("groups notes by module/section in course order, block anchors labelled", () => {
		const mod = COURSE.modules[1]; // a real module with sections
		const sec = mod.sections[0];
		const md = notesToMarkdown(COURSE, {
			[`${mod.id}/${sec.id}`]: { text: "section-level thought", updatedAt: 0 },
			[`${mod.id}/${sec.id}#0`]: { text: "block-level thought", updatedAt: 0 },
		});
		expect(md).toContain(`## ${mod.title}`);
		expect(md).toContain(`### ${sec.title}`);
		expect(md).toContain("section-level thought");
		expect(md).toContain("block-level thought (on ");
	});

	test("empty notes produce a friendly hint", () => {
		expect(notesToMarkdown(COURSE, {})).toContain("No notes yet");
	});
});
