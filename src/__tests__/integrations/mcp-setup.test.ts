import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setupSystemWideMCP } from "../../integrations/ai-cli/context";
import { findCommand } from "../../tui/components/CommandMode";

interface SetupOptions {
	standardPaths: string[];
	openCodePath: string | null;
}

type Setup = (options: SetupOptions) => Promise<{ locations: string[]; errors: string[] }>;

let root = "";

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "aerotui-mcp-setup-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function write(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content);
}

function readJson(path: string): Record<string, unknown> {
	return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

function expectNoTempFiles(path: string): void {
	expect(readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
}

describe("explicit MCP setup", () => {
	test("preserves unrelated settings and servers, creates backups, and atomically replaces targets", async () => {
		const standardPath = join(root, "claude", "mcp.json");
		const openCodePath = join(root, "opencode", "opencode.json");
		const standardOriginal = JSON.stringify({
			theme: "dark",
			mcpServers: { existing: { command: "existing-server", args: ["--safe"] } },
		}, null, 2);
		const openCodeOriginal = JSON.stringify({
			$schema: "https://opencode.ai/config.json",
			theme: "tokyonight",
			provider: { local: { npm: "local-provider" } },
			mcp: { existing: { type: "remote", url: "https://example.test/mcp" } },
		}, null, 2);
		write(standardPath, standardOriginal);
		write(openCodePath, openCodeOriginal);

		// The legacy zero-argument function ignores injected paths and would write
		// real user config. Fail before calling it until the safe API exists.
		expect(setupSystemWideMCP.length).toBe(1);
		const result = await (setupSystemWideMCP as unknown as Setup)({
			standardPaths: [standardPath],
			openCodePath,
		});

		expect(result.errors).toEqual([]);
		expect(result.locations).toEqual([standardPath, openCodePath]);
		expect(readFileSync(`${standardPath}.aerotui.bak`, "utf8")).toBe(standardOriginal);
		expect(readFileSync(`${openCodePath}.aerotui.bak`, "utf8")).toBe(openCodeOriginal);

		const standard = readJson(standardPath);
		expect(standard.theme).toBe("dark");
		expect(standard.mcpServers).toMatchObject({
			existing: { command: "existing-server", args: ["--safe"] },
			aerotui: { command: "bun" },
		});

		const openCode = readJson(openCodePath);
		expect(openCode.theme).toBe("tokyonight");
		expect(openCode.provider).toEqual({ local: { npm: "local-provider" } });
		expect(openCode.mcp).toMatchObject({
			existing: { type: "remote", url: "https://example.test/mcp" },
			aerotui: {
				type: "local",
				command: ["bun", "run", expect.any(String)],
				enabled: true,
			},
		});
		expectNoTempFiles(standardPath);
		expectNoTempFiles(openCodePath);
	});

	test("refuses malformed JSON without changing or backing up the originals", async () => {
		const standardPath = join(root, "claude", "mcp.json");
		const openCodePath = join(root, "opencode", "opencode.json");
		const malformedStandard = '{"mcpServers": {';
		const malformedOpenCode = '{"mcp": {';
		write(standardPath, malformedStandard);
		write(openCodePath, malformedOpenCode);

		expect(setupSystemWideMCP.length).toBe(1);
		const result = await (setupSystemWideMCP as unknown as Setup)({
			standardPaths: [standardPath],
			openCodePath,
		});

		expect(result.locations).toEqual([]);
		expect(result.errors).toHaveLength(2);
		expect(readFileSync(standardPath, "utf8")).toBe(malformedStandard);
		expect(readFileSync(openCodePath, "utf8")).toBe(malformedOpenCode);
		expect(existsSync(`${standardPath}.aerotui.bak`)).toBe(false);
		expect(existsSync(`${openCodePath}.aerotui.bak`)).toBe(false);
		expectNoTempFiles(standardPath);
		expectNoTempFiles(openCodePath);
	});

	test("normal startup and agent execution contain no implicit MCP setup calls", () => {
		const sources = [
			"src/index.tsx",
			"src/integrations/ai-cli/providers/opencode.ts",
			"src/integrations/ai-cli/providers/claude-code.ts",
			"src/integrations/ai-cli/providers/generic.ts",
		];
		for (const source of sources) {
			expect(readFileSync(join(process.cwd(), source), "utf8")).not.toContain("setupSystemWideMCP");
		}
	});

	test("registers an explicit mcp-setup command", () => {
		const command = findCommand("mcp-setup");
		expect(command?.usage).toBe(":mcp-setup");
		expect(command?.description.toLowerCase()).toContain("mcp");
	});

	test("generated entries use canonical AEROTUI_VAULT and omit AEROTUI_VAULT_DIR", async () => {
		const standardPath = join(root, "claude", "mcp.json");
		const openCodePath = join(root, "opencode", "opencode.json");
		const customVault = join(root, "custom", "vault");
		const prevVault = process.env.AEROTUI_VAULT;
		process.env.AEROTUI_VAULT = customVault;
		try {
			const result = await (setupSystemWideMCP as unknown as Setup)({
				standardPaths: [standardPath],
				openCodePath,
			});

			expect(result.errors).toEqual([]);

			const standard = readJson(standardPath) as {
				mcpServers?: { aerotui?: { env?: Record<string, unknown> } };
			};
			const standardEntry = standard.mcpServers?.aerotui;
			expect(standardEntry?.env?.AEROTUI_VAULT).toBe(customVault);
			expect(standardEntry?.env?.AEROTUI_VAULT_DIR).toBeUndefined();

			const openCode = readJson(openCodePath) as {
				mcp?: { aerotui?: { environment?: Record<string, unknown> } };
			};
			const openCodeEntry = openCode.mcp?.aerotui;
			expect(openCodeEntry?.environment?.AEROTUI_VAULT).toBe(customVault);
			expect(openCodeEntry?.environment?.AEROTUI_VAULT_DIR).toBeUndefined();
		} finally {
			if (prevVault === undefined) delete process.env.AEROTUI_VAULT;
			else process.env.AEROTUI_VAULT = prevVault;
		}
	});
});
