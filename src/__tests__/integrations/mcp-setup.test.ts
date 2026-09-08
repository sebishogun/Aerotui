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
import { fileURLToPath } from "node:url";
import solidPlugin from "@opentui/solid/bun-plugin";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildContextFromState, setupSystemWideMCP } from "../../integrations/ai-cli/context";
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
			aerotui: { command: process.execPath },
		});

		const openCode = readJson(openCodePath);
		expect(openCode.theme).toBe("tokyonight");
		expect(openCode.provider).toEqual({ local: { npm: "local-provider" } });
		expect(openCode.mcp).toMatchObject({
			existing: { type: "remote", url: "https://example.test/mcp" },
			aerotui: {
				type: "local",
				command: [process.execPath, "run", expect.any(String)],
				enabled: true,
			},
		});
		expectNoTempFiles(standardPath);
		expectNoTempFiles(openCodePath);
		const launch = buildContextFromState().mcpServer;
		expect(launch).toEqual({
			command: process.execPath,
			args: ["run", fileURLToPath(new URL("../../cli/mcp-server.ts", import.meta.url))],
		});
		expect(standard.mcpServers).toMatchObject({ aerotui: launch });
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

test("compiled MCP entries launch the real server outside the checkout without Bun on PATH", async () => {
	const studentDir = join(root, "student setup é");
	const emptyPath = join(root, "empty-bin");
	mkdirSync(studentDir);
	mkdirSync(emptyPath);
	const fixture = join(root, "fixture.ts");
	const executable = join(studentDir, process.platform === "win32" ? "aerotui.exe" : "aerotui");
	const contextPath = fileURLToPath(new URL("../../integrations/ai-cli/context.ts", import.meta.url));
	const serverPath = fileURLToPath(new URL("../../mcp/server.ts", import.meta.url));
	const standardPath = join(root, "standard.json");
	const openCodePath = join(root, "opencode.json");
	writeFileSync(fixture, `
		import { setupSystemWideMCP, writeMCPConfig, buildContextFromState, validateMCPSetup } from ${JSON.stringify(contextPath)};
		if (process.argv.includes("--mcp")) {
			const { startMcpServer } = await import(${JSON.stringify(serverPath)});
			await startMcpServer();
		} else {
			const setup = await setupSystemWideMCP({ standardPaths: [${JSON.stringify(standardPath)}], openCodePath: ${JSON.stringify(openCodePath)} });
			const privateConfig = writeMCPConfig();
			const validation = await validateMCPSetup({ healthWindowMs: 1000 });
			console.log(JSON.stringify({ setup, privateConfig, validation, launch: buildContextFromState().mcpServer }));
		}
	`);
	const built = await Bun.build({
		entrypoints: [fixture], target: "bun", plugins: [solidPlugin],
		define: { __AEROTUI_COMPILED__: "true" },
		compile: { outfile: executable, autoloadBunfig: false },
	});
	expect(built.success, built.logs.map(String).join("\n")).toBe(true);
	rmSync(fixture); // The generated executable must not load its source entry.
	const env = {
		...process.env, PATH: emptyPath, AEROTUI_HOME: join(root, "home"),
		AEROTUI_DB_DIR: join(root, "db"), AEROTUI_VAULT: join(root, "vault"),
		AEROTUI_MCP_LAZY: "false",
	};
	const child = Bun.spawn([executable], { cwd: studentDir, env, stdout: "pipe", stderr: "pipe" });
	const deadline = setTimeout(() => child.kill(), 10000);
	let stdout: string;
	try {
		const [code, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		expect(code, error).toBe(0);
		stdout = output;
	} finally {
		clearTimeout(deadline);
		child.kill();
		await child.exited;
	}
	const report = JSON.parse(stdout) as {
		setup: { errors: string[] }; privateConfig: string;
		validation: { ok: boolean; error?: string }; launch: { command: string; args: string[] };
	};
	const expected = { command: executable, args: ["--mcp"] };
	expect(report.setup.errors).toEqual([]);
	expect(report.launch).toEqual(expected);
	expect(report.validation, report.validation.error).toEqual({ ok: true });
	for (const path of [standardPath, report.privateConfig]) {
		expect(readJson(path).mcpServers).toMatchObject({ aerotui: expected });
	}
	expect(readJson(openCodePath).mcp).toMatchObject({
		aerotui: { type: "local", command: [executable, "--mcp"], enabled: true },
	});
	const config = readJson(standardPath) as { mcpServers: { aerotui: { command: string; args: string[]; env: Record<string, string> } } };
	const entry = config.mcpServers.aerotui;
	const sourceLaunch = buildContextFromState().mcpServer;
	if (!sourceLaunch) throw new Error("Missing source MCP context launch");
	// Both source development and the compiled config must survive an unrelated
	// working directory and an empty PATH; each uses its actual runtime path.
	for (const launch of [entry, sourceLaunch]) {
		const transport = new StdioClientTransport({ ...launch, env: { ...env, ...entry.env }, cwd: studentDir, stderr: "pipe" });
		let stderr = "";
		transport.stderr?.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-4096); });
		const client = new Client({ name: "compiled-mcp-launch-test", version: "1.0.0" }, { capabilities: {} });
		try {
			await client.connect(transport, { timeout: 5000 });
			const { tools } = await client.listTools({}, { timeout: 5000 });
			expect(tools.some(tool => tool.name === "export_coordinates"), stderr).toBe(true);
			const result = await client.callTool({ name: "export_coordinates", arguments: { airfoil: "NACA 0012" } }, undefined, { timeout: 5000 });
			expect(result.isError, stderr).not.toBe(true);
			expect(JSON.stringify(result.content)).toContain("NACA 0012");
		} finally {
			await client.close();
			await transport.close();
		}
	}
}, 30000);
