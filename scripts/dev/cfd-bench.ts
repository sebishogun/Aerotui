/**
 * CFD viewer micro-benchmark — the parse cache makes colour-by-field switches and
 * overlay toggles reuse one parse instead of re-reading + re-parsing the ~6 MB VTK.
 * Run:  bun run scripts/dev/cfd-bench.ts [caseDir]
 */
import { homedir } from "node:os";
import { join } from "node:path";
import {
	extractStreamlines,
	extractVelocityGlyphs,
	extractVolumeField,
} from "../../src/integrations/openfoam/service";

const caseDir =
	process.argv[2] ?? join(homedir(), ".local", "share", "aerotui", "openfoam", "run");
const ms = (t: number) => `${(performance.now() - t).toFixed(1)}ms`;

let t = performance.now();
await extractVolumeField(caseDir, "p"); // first call: foamToVTK (if needed) + parse + cache
console.log(`first field   (parse + cache all fields): ${ms(t)}`);

const fields = ["U", "Ma", "T", "k", "omega", "p", "U", "Ma"];
t = performance.now();
for (const f of fields) await extractVolumeField(caseDir, f);
console.log(`${fields.length} field switches (cached): ${ms(t)} total, ${((performance.now() - t) / fields.length).toFixed(1)}ms each`);

t = performance.now();
await extractVelocityGlyphs(caseDir);
console.log(`glyphs   (cached raw): ${ms(t)}`);
t = performance.now();
await extractStreamlines(caseDir);
console.log(`streamlines (cached raw): ${ms(t)}`);
