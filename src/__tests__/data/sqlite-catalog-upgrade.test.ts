import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("upgrades an older standalone catalogue once while preserving student records and edits", async () => {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-catalog-upgrade-"));
	try {
		const schema = resolve(import.meta.dir, "../../data/sqlite/schema.ts");
		const connection = resolve(import.meta.dir, "../../data/sqlite/connection.ts");
		const script = `
import { createSchema, initializeDatabase } from ${JSON.stringify(schema)};
import { closeDatabase, getDatabase, setSchemaVersion } from ${JSON.stringify(connection)};
createSchema(); setSchemaVersion(2);
const db = getDatabase();
// Model a v2 standalone installation with student data and a partial catalogue.
db.run("INSERT INTO airfoils (id, name, source, category) VALUES ('student-wing', 'My wing', 'custom', 'cambered'), ('uiuc-a18', 'My edited A18', 'uiuc', 'cambered')");
await initializeDatabase();
const count = db.query("SELECT count(*) AS n FROM airfoils WHERE source = 'uiuc'").get().n;
const student = db.query("SELECT name FROM airfoils WHERE id = 'student-wing'").get().name;
const edited = db.query("SELECT name FROM airfoils WHERE id = 'uiuc-a18'").get().name;
// An unchanged catalogue must not overwrite edits or resurrect a deleted record.
db.run("DELETE FROM airfoils WHERE id = 'uiuc-a18'");
await initializeDatabase();
const countAfterRepeat = db.query("SELECT count(*) AS n FROM airfoils WHERE source = 'uiuc'").get().n;
console.log(JSON.stringify({ count, student, edited, countAfterRepeat }));
closeDatabase();
`;
		const child = Bun.spawn([process.execPath, "-e", script], {
			cwd: directory, env: { ...process.env, AEROTUI_HOME: join(directory, "data"), AEROTUI_DB_DIR: join(directory, "db") },
			stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(12000),
		});
		const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		expect(exit, stderr).toBe(0);
		const result = JSON.parse(stdout) as { count: number; student: string; edited: string; countAfterRepeat: number };
		expect(result.count).toBeGreaterThan(1500);
		expect(result.student).toBe("My wing");
		expect(result.edited).toBe("My edited A18");
		expect(result.countAfterRepeat).toBe(result.count - 1);
	} finally { await rm(directory, { recursive: true, force: true }); }
}, 15000);

test("retries failed asset reads and preserves a record inserted while the upgrade was awaiting bytes", async () => {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-catalog-race-"));
	try {
		const source = resolve(import.meta.dir, "../..");
		const script = `
import { mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { closeDatabase, getDatabase, setSchemaVersion } from ${JSON.stringify(join(source, "data/sqlite/connection.ts"))};
const bytes = await Bun.file(${JSON.stringify(resolve(source, "../data/uiuc/coord_seligFmt/a18.dat"))}).bytes();
let reads = 0;
mock.module(${JSON.stringify(join(source, "core/runtime-assets.ts"))}, () => ({
  listRuntimeAssets: () => [{ key: 'data/uiuc/coord_seligFmt/a18.dat', sha256: createHash('sha256').update(bytes).digest('hex') }],
  readRuntimeAsset: async () => {
    if (++reads === 1) throw new Error('asset read failed');
    // Another app instance imported this record and the student edited/tagged it.
    getDatabase().run("INSERT INTO airfoils (id, name, source, category) VALUES ('uiuc-a18', 'Student edited A18', 'uiuc', 'cambered')");
    getDatabase().run("INSERT INTO airfoil_tags (airfoil_id, tag) VALUES ('uiuc-a18', 'my exercise')");
    return bytes;
  }
}));
const { createSchema, initializeDatabase } = await import(${JSON.stringify(join(source, "data/sqlite/schema.ts"))});
createSchema(); setSchemaVersion(2);
let error = '';
try { await initializeDatabase(); } catch (failure) { error = failure.message; }
const markedAfterFailure = getDatabase().query("SELECT count(*) AS n FROM runtime_catalog_state").get().n;
await initializeDatabase();
await initializeDatabase();
const row = getDatabase().query("SELECT name FROM airfoils WHERE id = 'uiuc-a18'").get();
const tag = getDatabase().query("SELECT tag FROM airfoil_tags WHERE airfoil_id = 'uiuc-a18'").get();
console.log(JSON.stringify({ error, markedAfterFailure, reads, name: row.name, tag: tag?.tag }));
closeDatabase();
`;
		const child = Bun.spawn([process.execPath, "-e", script], {
			cwd: directory, env: { ...process.env, AEROTUI_HOME: join(directory, "data"), AEROTUI_DB_DIR: join(directory, "db") },
			stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(12000),
		});
		const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		expect(exit, stderr).toBe(0);
		expect(JSON.parse(stdout)).toEqual({ error: "asset read failed", markedAfterFailure: 0, reads: 2, name: "Student edited A18", tag: "my exercise" });
	} finally { await rm(directory, { recursive: true, force: true }); }
}, 15000);
