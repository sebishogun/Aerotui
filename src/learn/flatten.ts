/**
 * Flat, addressable list of a course's sections — the linear index the reader
 * navigates with j/k, and the resume/progress lookups key into.
 */

import type { Course, Module, Section } from "./types";

export interface FlatEntry {
	module: Module;
	section: Section;
	moduleIndex: number;
	sectionIndex: number;
	/** True on the first section of a module (renders a module header in nav). */
	moduleStart: boolean;
}

export function flattenCourse(course: Course): FlatEntry[] {
	return course.modules.flatMap((module, moduleIndex) =>
		module.sections.map((section, sectionIndex) => ({
			module,
			section,
			moduleIndex,
			sectionIndex,
			moduleStart: sectionIndex === 0,
		})),
	);
}
