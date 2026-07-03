/**
 * Learn-content validator — standalone runner for the shared content checks.
 *
 * The same checks are enforced in CI by src/__tests__/learn/learn-style.test.ts;
 * this script exists for a fast manual run while authoring content:
 * `bun run scripts/dev/validate-learn.ts`. Exits non-zero on any issue.
 */

import { existsSync } from "node:fs";
import { checkAll } from "../../src/learn/content-checks";
import { COURSE } from "../../src/learn/content";
import { DIAGRAMS } from "../../src/visualization/learn-diagrams";

const issues = checkAll(COURSE, new Set(Object.keys(DIAGRAMS)), (a) =>
	existsSync(`src/learn/assets/${a}`),
);

for (const i of issues) console.log(`${i.where}: ${i.message}`);
const sections = COURSE.modules.reduce((n, m) => n + m.sections.length, 0);
console.log(
	issues.length === 0
		? `VALID: all checks pass (${COURSE.modules.length} modules, ${sections} sections).`
		: `${issues.length} issue(s).`,
);
process.exit(issues.length === 0 ? 0 : 1);
