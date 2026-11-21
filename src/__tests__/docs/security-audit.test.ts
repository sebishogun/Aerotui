import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");

const requiredDocs = [
	"SECURITY.md",
	"docs/security/threat-model.md",
	"docs/security/audit-2026-09.md",
	"docs/security/audit-2026-09-inventory.tsv",
	"docs/security/oss-publication-checklist.md",
];

interface InventoryRow {
	path: string;
	batch: number;
	status: string;
}

const VALID_STATUSES = new Set([
	"pending",
	"reviewed-clean",
	"fixed",
	"disproved",
	"unreachable",
	"accepted",
]);

function inAuditScope(path: string): boolean {
	if (/^src\/.*\.(ts|tsx|py|sh|c|h)$/.test(path)) return true;
	if (/^tests\/.*\.(ts|tsx|py|sh)$/.test(path)) return true;
	if (/^native\/.*\.(c|h)$/.test(path)) return true;
	if (/^scripts\/.*\.(ts|py|sh|ps1|patch|json|c|C|cs|h|tmpl)$/.test(path)) return true;
	if (/^scripts\/cfd\/wall-distance\/Make\//.test(path)) return true;
	if (/^packaging\/.*\.tmpl$/.test(path)) return true;
	if (/^patches\/.*\.patch$/.test(path)) return true;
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

function parseInventory(tsvContent: string): InventoryRow[] {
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

function parseGateStatus(auditMarkdown: string): string {
	const match = auditMarkdown.match(/(?:^|\n)\s*[-*]\s+\*\*Gate status:\*\*\s*([^\r\n]+)/i);
	if (!match) {
		throw new Error("Could not find '**Gate status:**' in audit markdown");
	}
	return match[1].trim();
}

function validateAuditGate(auditContent: string, inventory: string | InventoryRow[]): void {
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
	test("lint excludes retained worktrees while still rejecting invalid shipped source", async () => {
		const fixture = await mkdtemp(join(tmpdir(), "aerotui-lint-boundary-"));
		try {
			await mkdir(join(fixture, "src"));
			await mkdir(join(fixture, ".worktrees", "retained"), { recursive: true });
			await writeFile(join(fixture, "biome.json"), read("biome.json"));
			await writeFile(join(fixture, "src", "probe.ts"), "export const answer = 42;\n");
			await writeFile(join(fixture, ".worktrees", "retained", "probe.ts"), "if (true) {}\n");
			const lint = () => Bun.spawnSync(
				[process.execPath, resolve(root, "node_modules/@biomejs/biome/bin/biome"), "check", "."],
				{ cwd: fixture, stdout: "pipe", stderr: "pipe", timeout: 10_000 },
			);
			const retained = lint();
			expect(new TextDecoder().decode(retained.stderr)).not.toContain(".worktrees/retained/probe.ts");
			expect(retained.exitCode).toBe(0);

			await writeFile(join(fixture, "src", "probe.ts"), "if (true) {}\n");
			const shipped = lint();
			expect(shipped.exitCode).toBe(1);
			expect(new TextDecoder().decode(shipped.stderr)).toContain("src/probe.ts");
		} finally {
			await rm(fixture, { recursive: true, force: true });
		}
	}, 30_000);

	test("durable security documents exist", () => {
		for (const path of requiredDocs) expect(existsSync(resolve(root, path)), path).toBe(true);
	});

	test("inventory covers every current source and workflow, including new worktree files", () => {
		const git = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"],
			{ cwd: root, stdout: "pipe", timeout: 5000 });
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

	test("security scope includes native executable and fixture C sources", () => {
		expect(inAuditScope("native/xfoil-supervisor/main.c")).toBe(true);
		expect(inAuditScope("native/xfoil-supervisor/fixture.c")).toBe(true);
		expect(inAuditScope("src/__tests__/fixtures/native-supervisor-preexec-faults.h")).toBe(true);
		expect(inAuditScope("src/__tests__/fixtures/native-supervisor-preexec-report.c")).toBe(true);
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

describe("dependency remediation contract", () => {
	const prodSourcePaths = parseInventory(read("docs/security/audit-2026-09-inventory.tsv"))
		.map((r) => r.path)
		.filter(
			(p) =>
				p.startsWith("src/") &&
				!p.startsWith("src/__tests__/") &&
				(p.endsWith(".ts") || p.endsWith(".tsx")),
		);

	test("toolchain and package manager pins are exact Bun 1.3.14", () => {
		const pkg = JSON.parse(read("package.json"));
		const toolVersions = read(".tool-versions").trim();
		expect(pkg.packageManager).toBe("bun@1.3.14");
		expect(toolVersions).toBe("bun 1.3.14");
	});

	test("xlsx dependency uses official SheetJS 0.20.3 tarball with exact integrity", () => {
		const pkg = JSON.parse(read("package.json"));
		const lock = read("bun.lock");
		const expectedUrl = "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz";
		const expectedIntegrity = "sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==";

		expect(pkg.dependencies?.xlsx).toBe(expectedUrl);
		expect(lock).toContain(`"xlsx": ["xlsx@${expectedUrl}"`);
		expect(lock).toContain(expectedIntegrity);
	});

	test("trustedDependencies is absent", () => {
		const pkg = JSON.parse(read("package.json"));
		expect(pkg.trustedDependencies).toBeUndefined();
	});

	test("security overrides and resolved package markers match exact approved versions", () => {
		const pkg = JSON.parse(read("package.json"));
		const lock = read("bun.lock");

		const expectedOverrides: Record<string, string> = {
			"@babel/core": "^7.29.7",
			"@hono/node-server": "^2.1.8",
			"@xmldom/xmldom": "0.9.12",
			ajv: "^8.20.0",
			"body-parser": "^2.4.0",
			browserslist: "^4.28.8",
			"express-rate-limit": "^8.7.0",
			"fast-uri": "^3.1.7",
			fflate: "^0.8.3",
			glob: "^14.0.6",
			hono: "^4.13.18",
			"ip-address": "^10.7.6",
			"path-to-regexp": "^8.4.2",
			"proxy-addr": "^2.0.8",
			qs: "^6.17.1",
		};

		expect(pkg.overrides).toEqual(expectedOverrides);
		expect(pkg.dependencies["@modelcontextprotocol/sdk"]).toBe("^1.32.2");
		expect(pkg.dependencies["solid-js"]).toBe("^1.9.19");
		expect(pkg.dependencies.zod).toBe("^4.6.7");

		const expectedResolvedMarkers = [
			`"@babel/core": ["@babel/core@7.29.7",`,
			`"@hono/node-server": ["@hono/node-server@2.1.8",`,
			`"@modelcontextprotocol/sdk": ["@modelcontextprotocol/sdk@1.32.2",`,
			`"@xmldom/xmldom": ["@xmldom/xmldom@0.9.12",`,
			`"ajv": ["ajv@8.20.0",`,
			`"body-parser": ["body-parser@2.4.0",`,
			`"browserslist": ["browserslist@4.28.8",`,
			`"express-rate-limit": ["express-rate-limit@8.7.0",`,
			`"fast-uri": ["fast-uri@3.1.9",`,
			`"fflate": ["fflate@0.8.3",`,
			`"glob": ["glob@14.0.6",`,
			`"hono": ["hono@4.13.18",`,
			`"ip-address": ["ip-address@10.7.6",`,
			`"minimatch": ["minimatch@11.0.8",`,
			`"path-to-regexp": ["path-to-regexp@8.4.2",`,
			`"proxy-addr": ["proxy-addr@2.0.8",`,
			`"qs": ["qs@6.17.1",`,
			`"seroval": ["seroval@1.6.12",`,
			`"solid-js": ["solid-js@1.9.19",`,
			`"zod": ["zod@4.6.7",`,
		];

		for (const marker of expectedResolvedMarkers) {
			expect(lock.includes(marker), `bun.lock missing resolved marker: ${marker}`).toBe(true);
		}
	});

	test("MCP server uses only stdio transport and imports no HTTP/body-parser/express modules", () => {
		expect(prodSourcePaths.length).toBeGreaterThan(0);
		const serverTs = read("src/mcp/server.ts");
		expect(serverTs.includes("StdioServerTransport")).toBe(true);

		for (const prodPath of prodSourcePaths) {
			const content = read(prodPath);
			expect(
				content.includes("StreamableHTTPServerTransport"),
				`StreamableHTTPServerTransport found in ${prodPath}`,
			).toBe(false);
			expect(
				content.includes("SSEServerTransport"),
				`SSEServerTransport found in ${prodPath}`,
			).toBe(false);
			expect(
				/from\s+["']express["']/.test(content),
				`Direct express import found in ${prodPath}`,
			).toBe(false);
			expect(
				/from\s+["']body-parser["']/.test(content),
				`Direct body-parser import found in ${prodPath}`,
			).toBe(false);
		}
	});

	test("no tracked production TypeScript/TSX source directly imports @babel/core", () => {
		expect(prodSourcePaths.length).toBeGreaterThan(0);

		for (const prodPath of prodSourcePaths) {
			const content = read(prodPath);
			expect(content.includes("@babel/core"), `Direct @babel/core found in ${prodPath}`).toBe(false);
		}
	});

	test("audit ledger tracks SEC-2026-004 and contains no pending Task 3 commit placeholders", () => {
		const ledger = read("docs/security/audit-2026-09.md");
		expect(ledger.includes("SEC-2026-004")).toBe(true);
		expect(ledger.includes("Commit: Pending Task 3 commit")).toBe(false);
	});
});
