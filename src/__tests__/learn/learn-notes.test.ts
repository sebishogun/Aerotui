/**
 * Learn notes store — pure key/merge/serialise logic.
 */

import { describe, test, expect } from "bun:test";
import {
	noteKey,
	getNote,
	setNote,
	countNotes,
	sectionHasNote,
	serializeNotes,
	parseNotes,
	type NoteMap,
} from "../../learn/notes";

describe("noteKey", () => {
	test("joins module and section ids", () => {
		expect(noteKey("how-wings-lift", "the-myth")).toBe("how-wings-lift/the-myth");
	});

	test("a block-anchored note appends the block index", () => {
		expect(noteKey("how-wings-lift", "the-myth", 3)).toBe("how-wings-lift/the-myth#3");
		expect(noteKey("m", "s", 0)).toBe("m/s#0");
	});
});

describe("setNote / getNote", () => {
	test("adds a note and reads it back", () => {
		const m = setNote({}, "wind-turbine", "momentum-betz", "Betz = 16/27", 1000);
		expect(getNote(m, "wind-turbine", "momentum-betz")?.text).toBe("Betz = 16/27");
		expect(getNote(m, "wind-turbine", "momentum-betz")?.updatedAt).toBe(1000);
	});

	test("is pure — does not mutate the input map", () => {
		const original: NoteMap = {};
		const next = setNote(original, "m", "s", "hi", 1);
		expect(countNotes(original)).toBe(0);
		expect(countNotes(next)).toBe(1);
	});

	test("updating overwrites text + timestamp", () => {
		let m = setNote({}, "m", "s", "first", 1);
		m = setNote(m, "m", "s", "second", 2);
		expect(getNote(m, "m", "s")).toEqual({ text: "second", updatedAt: 2 });
		expect(countNotes(m)).toBe(1);
	});

	test("clearing to empty/whitespace deletes the note", () => {
		let m = setNote({}, "m", "s", "temp", 1);
		expect(countNotes(m)).toBe(1);
		m = setNote(m, "m", "s", "   ", 2);
		expect(countNotes(m)).toBe(0);
		expect(getNote(m, "m", "s")).toBeUndefined();
	});

	test("block-anchored notes store under the #index key and read back", () => {
		let m = setNote({}, "m", "s", "on the figure", 5, 2);
		expect(countNotes(m)).toBe(1);
		expect(getNote(m, "m", "s", 2)?.text).toBe("on the figure");
		expect(getNote(m, "m", "s", 2)?.updatedAt).toBe(5);
	});

	test("a section note and a block-anchored note coexist under one section", () => {
		let m = setNote({}, "m", "s", "section note", 1);
		m = setNote(m, "m", "s", "block note", 2, 0);
		expect(countNotes(m)).toBe(2);
		expect(getNote(m, "m", "s")?.text).toBe("section note");
		expect(getNote(m, "m", "s", 0)?.text).toBe("block note");
	});

	test("clearing a block anchor leaves the section note intact", () => {
		let m = setNote({}, "m", "s", "section note", 1);
		m = setNote(m, "m", "s", "block note", 2, 0);
		m = setNote(m, "m", "s", "   ", 3, 0);
		expect(countNotes(m)).toBe(1);
		expect(getNote(m, "m", "s")).toEqual({ text: "section note", updatedAt: 1 });
	});

	test("sectionHasNote sees block-anchored notes", () => {
		const m = setNote({}, "m", "s", "block note", 1, 4);
		expect(sectionHasNote(m, "m", "s")).toBe(true);
		const plain = setNote({}, "m", "s", "section note", 1);
		expect(sectionHasNote(plain, "m", "s")).toBe(true);
		expect(sectionHasNote({}, "m", "s")).toBe(false);
	});

	test("notes for different sections are independent", () => {
		let m = setNote({}, "m", "a", "note A", 1);
		m = setNote(m, "m", "b", "note B", 2);
		expect(countNotes(m)).toBe(2);
		expect(getNote(m, "m", "a")?.text).toBe("note A");
		expect(getNote(m, "m", "b")?.text).toBe("note B");
	});
});

describe("serialize / parse", () => {
	test("round-trips a populated map", () => {
		let m = setNote({}, "m", "s", "keep this", 1234);
		m = setNote(m, "n", "t", "and this", 5678);
		expect(parseNotes(serializeNotes(m))).toEqual(m);
	});

	test("serialised form is versioned JSON", () => {
		const json = serializeNotes(setNote({}, "m", "s", "x", 1));
		expect(JSON.parse(json).version).toBe(1);
		expect(JSON.parse(json).notes["m/s"].text).toBe("x");
	});

	test("parse tolerates garbage → empty map", () => {
		expect(parseNotes("not json at all")).toEqual({});
		expect(parseNotes("{}")).toEqual({});
		expect(parseNotes('{"notes": null}')).toEqual({});
		expect(parseNotes('{"notes": 42}')).toEqual({});
	});

	test("parse drops malformed / empty entries", () => {
		const json = JSON.stringify({
			version: 1,
			notes: {
				"good/one": { text: "real", updatedAt: 9 },
				"bad/empty": { text: "   " },
				"bad/missing": { updatedAt: 3 },
				"bad/type": { text: 12 },
			},
		});
		const m = parseNotes(json);
		expect(countNotes(m)).toBe(1);
		expect(m["good/one"]).toEqual({ text: "real", updatedAt: 9 });
	});

	test("missing updatedAt defaults to 0", () => {
		const m = parseNotes(JSON.stringify({ version: 1, notes: { "m/s": { text: "hi" } } }));
		expect(m["m/s"]).toEqual({ text: "hi", updatedAt: 0 });
	});
});
