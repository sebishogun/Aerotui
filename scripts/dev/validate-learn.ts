/**
 * Learn-content validator — structural cross-checks the type system can't do.
 *
 * Walks the whole COURSE and asserts: every ascii block's diagramId exists in
 * DIAGRAMS; every citation key exists in the bibliography; every image asset
 * file exists on disk; every xref targets a real module/section. Run with
 * `bun run scripts/dev/validate-learn.ts` — exits non-zero on any hard failure
 * (dangling xrefs are reported as soft warnings; the reader degrades gracefully).
 */

import { existsSync } from "node:fs";
import { COURSE } from "../../src/learn/content";
import { DIAGRAMS } from "../../src/visualization/learn-diagrams";

const okDiag = new Set(Object.keys(DIAGRAMS));
const okSrc = new Set(Object.keys(COURSE.sources));
const secIndex = new Set<string>();
for (const m of COURSE.modules) for (const s of m.sections) secIndex.add(`${m.id}/${s.id}`);

let hard = 0;
let soft = 0;
for (const m of COURSE.modules) {
	for (const s of m.sections) {
		for (const b of s.blocks) {
			if (b.kind === "ascii" && b.diagramId && !okDiag.has(b.diagramId)) {
				console.log(`BAD diagramId '${b.diagramId}' in ${m.id}/${s.id}`);
				hard++;
			}
			if (b.kind === "citation")
				for (const k of b.sources)
					if (!okSrc.has(k)) {
						console.log(`BAD citation '${k}' in ${m.id}/${s.id}`);
						hard++;
					}
			if (b.kind === "image" && !existsSync(`src/learn/assets/${b.asset}`)) {
				console.log(`MISSING asset '${b.asset}' in ${m.id}/${s.id}`);
				hard++;
			}
			if (b.kind === "xref")
				for (const it of b.items)
					if (!secIndex.has(`${it.moduleId}/${it.sectionId}`)) {
						console.log(`  dangling xref -> ${it.moduleId}/${it.sectionId} (in ${m.id}/${s.id})`);
						soft++;
					}
		}
	}
}
console.log(
	hard === 0
		? `VALID: diagram ids, citation keys and assets all resolve (${COURSE.modules.length} modules, ${secIndex.size} sections).`
		: `${hard} HARD failures.`,
);
if (soft) console.log(`${soft} dangling xrefs (soft — reader degrades gracefully).`);
process.exit(hard === 0 ? 0 : 1);
