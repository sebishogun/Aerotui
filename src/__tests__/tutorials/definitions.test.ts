/**
 * Tutorial definitions — structural integrity of the shipped tutorials.
 */

import { describe, expect, test } from "bun:test";
import { ALL_TUTORIALS, getTutorialById } from "../../tutorials/definitions";

const TRIGGER_TYPES = ["key", "action", "navigation", "selection", "manual"];

describe("ALL_TUTORIALS", () => {
	test("is non-empty with unique ids", () => {
		expect(ALL_TUTORIALS.length).toBeGreaterThan(0);
		const ids = ALL_TUTORIALS.map((t) => t.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("every tutorial has name, description, duration and at least one step", () => {
		for (const t of ALL_TUTORIALS) {
			expect(t.id.length).toBeGreaterThan(0);
			expect(t.name.length).toBeGreaterThan(0);
			expect(t.description.length).toBeGreaterThan(0);
			expect(t.duration.length).toBeGreaterThan(0);
			expect(t.steps.length).toBeGreaterThan(0);
		}
	});

	test("every step is well-formed with a valid trigger", () => {
		for (const t of ALL_TUTORIALS) {
			const stepIds = t.steps.map((s) => s.id);
			expect(new Set(stepIds).size).toBe(stepIds.length); // unique within tutorial
			for (const s of t.steps) {
				expect(s.id.length).toBeGreaterThan(0);
				expect(s.title.length).toBeGreaterThan(0);
				expect(s.instruction.length).toBeGreaterThan(0);
				expect(TRIGGER_TYPES).toContain(s.trigger.type);
			}
		}
	});

	test("prerequisites reference real tutorial ids", () => {
		const ids = new Set(ALL_TUTORIALS.map((t) => t.id));
		for (const t of ALL_TUTORIALS) {
			for (const prereq of t.prerequisites ?? []) {
				expect(ids.has(prereq)).toBe(true);
			}
		}
	});

	test("prerequisite chains are acyclic", () => {
		// A prerequisite must not (transitively) require the tutorial itself.
		const byId = new Map(ALL_TUTORIALS.map((t) => [t.id, t]));
		const reaches = (start: string, target: string, seen = new Set<string>()): boolean => {
			if (seen.has(start)) return false;
			seen.add(start);
			for (const p of byId.get(start)?.prerequisites ?? []) {
				if (p === target || reaches(p, target, seen)) return true;
			}
			return false;
		};
		for (const t of ALL_TUTORIALS) {
			expect(reaches(t.id, t.id)).toBe(false);
		}
	});
});

describe("getTutorialById", () => {
	test("round-trips every tutorial", () => {
		for (const t of ALL_TUTORIALS) {
			expect(getTutorialById(t.id)?.id).toBe(t.id);
		}
	});

	test("returns undefined for an unknown id", () => {
		expect(getTutorialById("no-such-tutorial")).toBeUndefined();
	});

	test("the welcome tutorial exists and has no prerequisites", () => {
		const welcome = getTutorialById("welcome");
		expect(welcome).toBeDefined();
		expect(welcome?.prerequisites ?? []).toEqual([]);
	});
});
