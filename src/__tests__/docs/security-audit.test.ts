import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");

const requiredDocs = [
	"SECURITY.md",
	"docs/security/threat-model.md",
	"docs/security/audit-2026-09.md",
	"docs/security/audit-2026-09-inventory.tsv",
	"docs/security/oss-publication-checklist.md",
];

function inAuditScope(path: string): boolean {
	if (/^src\/.*\.(ts|tsx)$/.test(path)) return true;
	if (/^tests\/.*\.(ts|tsx|py|sh)$/.test(path)) return true;
	if (/^scripts\/.*\.(ts|py|sh)$/.test(path)) return true;
	if (/^examples\/.*\.(c|cc|cpp|h|hpp|rs|py|ts)$/.test(path)) return true;
	if (/^\.github\/workflows\/.*\.ya?ml$/.test(path)) return true;
	if (/^docker\//.test(path)) return true;
	return [
		"package.json",
		"bun.lock",
		"bunfig.toml",
		".tool-versions",
		"tsconfig.json",
		"biome.json",
		"aerotui.json",
		".gitignore",
		".gitattributes",
	].includes(path);
}

describe("private readiness security audit", () => {
	test("durable security documents exist", () => {
		for (const path of requiredDocs) expect(existsSync(resolve(root, path)), path).toBe(true);
	});

	test("inventory covers every current shipped source and workflow", () => {
		const git = Bun.spawnSync(["git", "ls-files"], { cwd: root, stdout: "pipe" });
		expect(git.exitCode).toBe(0);
		const tracked = new TextDecoder()
			.decode(git.stdout)
			.trim()
			.split("\n")
			.filter(inAuditScope)
			.sort();
		const rows = read("docs/security/audit-2026-09-inventory.tsv")
			.trim()
			.split("\n")
			.slice(1)
			.map((line) => line.split("\t")[0])
			.sort();
		expect(rows).toEqual(tracked);
	});

	test("a complete gate contains no pending inventory rows", () => {
		const audit = read("docs/security/audit-2026-09.md");
		if (!audit.includes("Gate status: complete")) return;
		const pending = read("docs/security/audit-2026-09-inventory.tsv")
			.split("\n")
			.filter((line) => line.endsWith("\tpending"));
		expect(pending).toEqual([]);
	});
});
