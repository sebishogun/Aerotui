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

export interface InventoryRow {
	path: string;
	batch: number;
	status: string;
}

export const VALID_STATUSES = new Set([
	"pending",
	"reviewed-clean",
	"fixed",
	"disproved",
	"unreachable",
	"accepted",
]);

export function inAuditScope(path: string): boolean {
	if (/^src\/.*\.(ts|tsx|py|sh)$/.test(path)) return true;
	if (/^tests\/.*\.(ts|tsx|py|sh)$/.test(path)) return true;
	if (/^scripts\/.*\.(ts|py|sh)$/.test(path)) return true;
	if (/^examples\/.*\.(c|cc|cpp|h|hpp|rs|go|java|r|R|py|ts)$/.test(path)) return true;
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

export function parseInventory(tsvContent: string): InventoryRow[] {
	const lines = tsvContent.trim().split(/\r?\n/);
	if (lines.length === 0 || lines[0] !== "path\tbatch\tstatus") {
		throw new Error(`Invalid inventory header: expected "path\\tbatch\\tstatus", got "${lines[0]}"`);
	}

	const rows: InventoryRow[] = [];
	const seenPaths = new Set<string>();
	let prevPath = "";

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i];
		if (!line) continue;
		const cols = line.split("\t");
		if (cols.length !== 3) {
			throw new Error(`Row ${i + 1} does not have exactly 3 columns: "${line}"`);
		}
		const [filePath, batchStr, status] = cols;
		if (!filePath || filePath.trim() === "") {
			throw new Error(`Row ${i + 1} has an empty path: "${line}"`);
		}
		if (seenPaths.has(filePath)) {
			throw new Error(`Duplicate path "${filePath}" at row ${i + 1}`);
		}
		if (prevPath !== "" && filePath < prevPath) {
			throw new Error(`Inventory paths not sorted: "${filePath}" appears after "${prevPath}" at row ${i + 1}`);
		}
		if (!/^[1-8]$/.test(batchStr)) {
			throw new Error(`Row ${i + 1} has invalid batch "${batchStr}": must be integer 1..8`);
		}
		if (!VALID_STATUSES.has(status)) {
			throw new Error(`Row ${i + 1} has invalid status "${status}"`);
		}

		seenPaths.add(filePath);
		prevPath = filePath;
		rows.push({ path: filePath, batch: Number(batchStr), status });
	}

	return rows;
}

export function parseGateStatus(auditMarkdown: string): string {
	const match = auditMarkdown.match(/(?:^|\n)\s*[-*]\s+\*\*Gate status:\*\*\s*([^\r\n]+)/i);
	if (!match) {
		throw new Error("Could not find '**Gate status:**' in audit markdown");
	}
	return match[1].trim();
}

export function validateAuditGate(auditContent: string, inventory: string | InventoryRow[]): void {
	const status = parseGateStatus(auditContent);
	const normalized = status.toLowerCase();
	if (normalized !== "in progress" && normalized !== "complete") {
		throw new Error(`Invalid gate status "${status}": must be "in progress" or "complete"`);
	}
	const rows = typeof inventory === "string" ? parseInventory(inventory) : inventory;
	if (normalized === "complete") {
		const pending = rows.filter((r) => r.status === "pending");
		if (pending.length > 0) {
			throw new Error(`Gate marked complete but inventory contains ${pending.length} pending items`);
		}
	}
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
		const rows = parseInventory(read("docs/security/audit-2026-09-inventory.tsv"));
		expect(rows.map((r) => r.path)).toEqual(tracked);
	});

	test("a complete gate contains no pending inventory rows", () => {
		const audit = read("docs/security/audit-2026-09.md");
		const rows = parseInventory(read("docs/security/audit-2026-09-inventory.tsv"));
		validateAuditGate(audit, rows);
	});
});

describe("security audit validator unit tests", () => {
	test("regression: formatted complete marker is recognized and rejects pending rows", () => {
		const completeAudit = "# AeroTUI Security Audit Ledger\n\n- **Gate status:** complete\n";
		const tsvWithPending = "path\tbatch\tstatus\nsrc/index.ts\t1\tpending\n";
		expect(() => validateAuditGate(completeAudit, tsvWithPending)).toThrow(
			/Gate marked complete but inventory contains 1 pending items/,
		);
	});

	test("gate validation passes when gate is in progress with pending rows", () => {
		const inProgressAudit = "# AeroTUI Security Audit Ledger\n\n- **Gate status:** in progress\n";
		const tsvWithPending = "path\tbatch\tstatus\nsrc/index.ts\t1\tpending\n";
		expect(() => validateAuditGate(inProgressAudit, tsvWithPending)).not.toThrow();
	});

	test("gate validation passes when gate is complete with no pending rows", () => {
		const completeAudit = "# AeroTUI Security Audit Ledger\n\n- **Gate status:** complete\n";
		const tsvClean = "path\tbatch\tstatus\nsrc/index.ts\t1\treviewed-clean\n";
		expect(() => validateAuditGate(completeAudit, tsvClean)).not.toThrow();
	});

	test("gate validation throws when Gate status marker is missing", () => {
		const invalidAudit = "# AeroTUI Security Audit Ledger\n\nNo gate status marker\n";
		const tsvClean = "path\tbatch\tstatus\nsrc/index.ts\t1\treviewed-clean\n";
		expect(() => validateAuditGate(invalidAudit, tsvClean)).toThrow(/Could not find '\*\*Gate status:\*\*'/);
	});

	test("gate validation throws on unknown gate status", () => {
		const typoAudit = "# AeroTUI Security Audit Ledger\n\n- **Gate status:** complete.\n";
		const doneAudit = "# AeroTUI Security Audit Ledger\n\n- **Gate status:** done\n";
		const tsvClean = "path\tbatch\tstatus\nsrc/index.ts\t1\treviewed-clean\n";
		expect(() => validateAuditGate(typoAudit, tsvClean)).toThrow(/Invalid gate status/);
		expect(() => validateAuditGate(doneAudit, tsvClean)).toThrow(/Invalid gate status/);
	});

	test("parseInventory rejects invalid header", () => {
		expect(() => parseInventory("path,batch,status\nsrc/a.ts\t1\tpending")).toThrow(/Invalid inventory header/);
		expect(() => parseInventory("path\tbatch\nsrc/a.ts\t1")).toThrow(/Invalid inventory header/);
	});

	test("parseInventory rejects row with wrong column count", () => {
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t1")).toThrow(/3 columns/);
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t1\tpending\textra")).toThrow(/3 columns/);
	});

	test("parseInventory rejects empty path", () => {
		expect(() => parseInventory("path\tbatch\tstatus\n\t1\tpending")).toThrow(/empty path/);
	});

	test("parseInventory rejects invalid batch", () => {
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t0\tpending")).toThrow(/invalid batch/);
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t9\tpending")).toThrow(/invalid batch/);
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\tfoo\tpending")).toThrow(/invalid batch/);
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t1.5\tpending")).toThrow(/invalid batch/);
	});

	test("parseInventory rejects invalid status", () => {
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t1\tcompleted")).toThrow(/invalid status/);
		expect(() => parseInventory("path\tbatch\tstatus\nsrc/a.ts\t1\tunknown")).toThrow(/invalid status/);
	});

	test("parseInventory rejects unsorted path order", () => {
		const unsorted = "path\tbatch\tstatus\nsrc/z.ts\t1\tpending\nsrc/a.ts\t1\tpending\n";
		expect(() => parseInventory(unsorted)).toThrow(/not sorted/);
	});

	test("parseInventory rejects duplicate paths", () => {
		const dup = "path\tbatch\tstatus\nsrc/a.ts\t1\tpending\nsrc/a.ts\t1\tpending\n";
		expect(() => parseInventory(dup)).toThrow(/Duplicate path/);
	});
});
