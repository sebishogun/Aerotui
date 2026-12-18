import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { COMMANDS } from "../../tui/components/CommandMode";
import { HELP_KEYBINDINGS } from "../../tui/components/HelpOverlay";
import { TABS } from "../../tui/components/TabBar";
import { MCP_TOOLS, getCategoriesWithCounts } from "../../mcp/tools-registry";
import { CATEGORY_ORDER } from "../../mcp/catalog";
import { PROVIDER_DISPLAY_NAMES } from "../../ai/providers";

const repoRoot = path.resolve(import.meta.dir, "../../..");
const readRepoFile = (relativePath: string): string =>
	readFileSync(path.resolve(repoRoot, relativePath), "utf8");

const MAINTAINED_DOCS = [
	"README.md",
	"AGENTS.md",
	"CLAUDE.md",
	"docs/guides/PANELS_GUIDE.md",
	"docs/guides/QUICK_REFERENCE.md",
	"docs/guides/TOOLS.md",
	"docs/guides/GIT.md",
	"docs/guides/AI_AGENT_INTEGRATION.md",
	"docs/guides/openvsp-integration-guide.md",
	"docs/reference/keybindings.md",
	"docs/reference/commands.md",
	"docs/architecture/ARCHITECTURE.md",
	"docs/architecture/tui-design.md",
	"docs/api/neuralfoil-api.md",
	"docs/api/mcp-server.md",
	"docs/api/chat-api.md",
];

const MARKDOWN_LINK_RE =
	/!?\[[^\]]*\]\((?:(<[^>]*>)|([^)\s]+))(?:\s+"[^"]*")?\)/g;
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;

describe("documentation and in-app guidance synchronization", () => {
	test("numeric headings in PANELS_GUIDE follow canonical TABS order and shortcuts", () => {
		const panelsGuide = readRepoFile("docs/guides/PANELS_GUIDE.md");
		const matches = [
			...panelsGuide.matchAll(/^##\s+(\d+)\s+[·\-]\s+([^\n—\-]+)/gm),
		];
		const headings = matches.map((m) => ({
			shortcut: m[1],
			title: m[2].trim(),
		}));

		expect(headings.length).toBe(TABS.length);
		expect(headings.map((h) => h.shortcut)).toEqual(
			TABS.map((t) => t.shortcut),
		);
		for (let i = 0; i < TABS.length; i++) {
			expect(headings[i].title.toLowerCase()).toContain(
				TABS[i].label.toLowerCase(),
			);
		}
	});

	test("Chat Help documents Ctrl+L clear", () => {
		const chatGroup = HELP_KEYBINDINGS.find((g) => g.title === "Chat");
		expect(chatGroup).toBeDefined();

		const ctrlL = chatGroup?.bindings.find(
			(b) => b.key === "Ctrl+L" || b.key.includes("Ctrl+L"),
		);
		expect(ctrlL).toBeDefined();
		expect(ctrlL?.description.toLowerCase()).toMatch(/clear/);
	});

	test("Vault source no longer contains 'Git tab (5)' and references Git tab (8)", () => {
		const vaultSource = readRepoFile("src/tui/tabs/VaultTab.tsx");
		expect(vaultSource).not.toContain("Git tab (5)");
		expect(vaultSource).toContain("Switch to Git tab (8)");
	});

	test("CFD condition guidance follows the dedicated controls component", () => {
		const cfdSource = readRepoFile("src/tui/tabs/CfdTab.tsx");
		const controls = readRepoFile("src/tui/components/cfd/CfdControls.tsx");
		expect(cfdSource).toContain("<CfdControls");
		expect(cfdSource + controls).not.toContain("j/k: alpha");
		expect(cfdSource + controls).not.toContain("h/l: iterations");
		expect(controls).toContain("j/k choose · h/l adjust");
		expect(controls).toContain("Enter edit · Esc back");
	});

	test("the command reference covers every registered command and alias", () => {
		const reference = readRepoFile("docs/reference/commands.md");
		for (const command of COMMANDS) {
			for (const key of [command.name, ...command.aliases]) {
				expect(reference, `missing :${key}`).toContain(`\`:${key}\``);
			}
		}
	});

	test("Help display group contains y/ASCII, k/Kitty, and g/graphs controls", () => {
		const displayGroup = HELP_KEYBINDINGS.find(
			(g) =>
				g.title.includes("Preview & Plot Views") ||
				g.title.toLowerCase().includes("display") ||
				g.title.toLowerCase().includes("preview"),
		);
		expect(displayGroup).toBeDefined();

		const bindings = displayGroup?.bindings ?? [];
		const yBinding = bindings.find((b) => b.key.includes("y") || b.key === "y");
		const kBinding = bindings.find((b) => b.key.includes("k") || b.key === "k");
		const gBinding = bindings.find((b) => b.key.includes("g") || b.key === "g");

		expect(yBinding).toBeDefined();
		expect(yBinding?.description.toLowerCase()).toContain("ascii");

		expect(kBinding).toBeDefined();
		expect(kBinding?.description.toLowerCase()).toContain("kitty");

		expect(gBinding).toBeDefined();
		expect(gBinding?.description.toLowerCase()).toMatch(/graph|kitty|sixel/i);
	});

	test("the command reference does not document unsupported command aliases", () => {
		const reference = readRepoFile("docs/reference/commands.md");
		expect(reference).not.toMatch(/`:model(?:\s|`)/);
		expect(reference).not.toMatch(/`:solver(?:\s|`)/);
	});

	test("AI_AGENT_INTEGRATION documents current launch syntax and omits 'aerotui mcp'", () => {
		const aiDoc = readRepoFile("docs/guides/AI_AGENT_INTEGRATION.md");
		expect(aiDoc).toContain("aerotui --mcp");
		expect(aiDoc).not.toContain("aerotui mcp");
		expect(aiDoc).not.toMatch(/aerotui\s+mcp(?:\s|$)/);
		expect(aiDoc).not.toContain("~/.aerotui/vault");
	});

	test("MCP server documentation records registered tool count and covers canonical tools", () => {
		const mcpDoc = readRepoFile("docs/api/mcp-server.md");
		expect(mcpDoc).toContain(`Registered tools: ${MCP_TOOLS.length}`);
		for (const tool of MCP_TOOLS) {
			expect(mcpDoc, `missing tool ${tool.name}`).toContain(`\`${tool.name}\``);
		}
		expect(mcpDoc).not.toContain("`analyze_openfoam`");
		expect(mcpDoc).not.toContain("`list_cfd_presets`");
		expect(mcpDoc).not.toContain("`verify_cfd`");
		expect(mcpDoc).toContain("`airfoil://naca`");
		expect(mcpDoc).toContain("`settings://defaults`");
		expect(mcpDoc).toContain("`docs://analysis`");
	});

	test("Chat API documentation does not claim artifacts are stored in sidecar directories", () => {
		const chatDoc = readRepoFile("docs/api/chat-api.md");
		expect(chatDoc).not.toContain("~/.aerotui/chat-artifacts");
	});

	test("the Quick Reference MCP category counts match the canonical catalog", () => {
		const quick = readRepoFile("docs/guides/QUICK_REFERENCE.md");
		for (const { category, count } of getCategoriesWithCounts()) {
			expect(
				quick,
				`missing category row for ${category} with ${count} tools`,
			).toContain(`| \`${category}\` | ${count} |`);
		}
	});

	test("the Quick Reference documents the current VSP section-extraction syntax", () => {
		const quick = readRepoFile("docs/guides/QUICK_REFERENCE.md");
		expect(quick).not.toContain("extract-airfoil");
		expect(quick).not.toMatch(/--wing\b/);
		expect(quick).toContain("vsp extract");
		expect(quick).toContain("--station");
	});

	test("the Quick Reference files table lists the current OpenCode and VSP session paths", () => {
		const quick = readRepoFile("docs/guides/QUICK_REFERENCE.md");
		expect(quick).toContain("~/.config/opencode/opencode.json");
		expect(quick).not.toContain("~/.config/opencode/config.json");
		expect(quick).toContain("~/.aerotui/aerotui-vsp-session.vsp3");
		expect(quick).not.toContain("/tmp/aerotui-vsp-session.vsp3");
	});

	test("AI_AGENT_INTEGRATION documents the model palette as plain 'm' in the Chat provider browser, not ':model' or 'Ctrl+m'", () => {
		const aiDoc = readRepoFile("docs/guides/AI_AGENT_INTEGRATION.md");
		expect(aiDoc).not.toMatch(/`:`model`/);
		expect(aiDoc).not.toMatch(/Ctrl\+m/);
		expect(aiDoc).toContain("[m] model palette");
	});

	test("AI_AGENT_INTEGRATION discovery trace covers every live MCP category", () => {
		const aiDoc = readRepoFile("docs/guides/AI_AGENT_INTEGRATION.md");
		const trace = aiDoc.match(/Returns categories: \[([^\]]+)\]/);
		expect(trace).not.toBeNull();
		const documented = new Set(
			trace![1].split(",").map((category) => category.trim()),
		);
		for (const category of CATEGORY_ORDER) {
			expect(documented, `missing category ${category}`).toContain(category);
		}
	});

	test("AI_AGENT_INTEGRATION enumerates only built-in Chat providers", () => {
		const aiDoc = readRepoFile("docs/guides/AI_AGENT_INTEGRATION.md");
		const canonical = `(${Object.values(PROVIDER_DISPLAY_NAMES).join(", ")})`;
		expect(aiDoc).toContain(
			`powered by configured AI providers ${canonical}`,
		);
		expect(aiDoc).not.toMatch(/configured AI providers \([^)]*DeepSeek/);
		expect(aiDoc).not.toMatch(/configured AI providers \([^)]*Grok/);
		expect(aiDoc).toContain(
			"OpenCode and Claude Code are separate CLI agents",
		);
	});

	test("ARCHITECTURE describes the ai/ directory with canonical provider clients", () => {
		const arch = readRepoFile("docs/architecture/ARCHITECTURE.md");
		const canonical = Object.values(PROVIDER_DISPLAY_NAMES).join(", ");
		expect(arch).toContain(`AI provider clients: ${canonical}`);
		expect(arch).not.toMatch(/AI provider clients: [^\n]*(DeepSeek|Grok)/);
	});

	test("AI_AGENT_INTEGRATION states the aerotui_ prefix applies in both MCP modes", () => {
		const aiDoc = readRepoFile("docs/guides/AI_AGENT_INTEGRATION.md");
		expect(aiDoc).toContain(
			"exposes the `aerotui` server's tools with the `aerotui_` prefix",
		);
		expect(aiDoc).toContain("in both standard and lazy modes");
		expect(aiDoc).not.toContain("prefix in lazy router mode");
		expect(aiDoc).not.toContain("appear directly in standard mode");
	});

	test("mcp-server documentation lists every automated setup target", () => {
		const mcpDoc = readRepoFile("docs/api/mcp-server.md");
		expect(mcpDoc).toContain(
			"(`~/.aerotui/.mcp.json`, `~/.config/opencode/opencode.json`, `~/.claude/mcp.json`, `~/.config/mcp/servers.json`, `~/.mcp.json`)",
		);
	});

	test("the Quick Reference describes aerotui --mcp as the headless server", () => {
		const quick = readRepoFile("docs/guides/QUICK_REFERENCE.md");
		expect(quick).toMatch(
			/aerotui --mcp\s*# Start the headless MCP server/,
		);
	});

	test("README accurately documents both the standalone compiled binary and source development routes", () => {
		const readme = readRepoFile("README.md");
		expect(readme).not.toContain("JSX pipeline is not compiled into the binary");
		expect(readme).not.toMatch(/the TUI itself always runs from source under Bun/);
		expect(readme).toContain("bun run dev");
		expect(readme).toContain("bun run start");
		expect(readme).toContain("./aerotui");
		expect(readme).toContain("bun run build");
	});

	test("ARCHITECTURE describes the auto-managed NeuralFoil bridge, not a manual start script", () => {
		const arch = readRepoFile("docs/architecture/ARCHITECTURE.md");
		expect(arch).not.toContain("bun run neuralfoil:start");
		expect(arch).toContain("auto-managed");
		expect(arch).toContain("analytical");
	});

	test("NeuralFoil API doc documents the auto-managed uid-suffixed socket, not manual start or cleanup", () => {
		const api = readRepoFile("docs/api/neuralfoil-api.md");
		expect(api).not.toContain("bun run neuralfoil:start");
		expect(api).not.toContain("rm /tmp/aerotui-neuralfoil.sock");
		expect(api).not.toContain("`aerotui-neuralfoil.sock`");
		expect(api).not.toContain("/tmp/*.sock");
		expect(api).toContain("aerotui-neuralfoil-<uid>.sock");
		expect(api).toContain("analytical");
	});

	test("TOOLS describes NeuralFoil as a Python bridge with a TypeScript analytical fallback", () => {
		const tools = readRepoFile("docs/guides/TOOLS.md");
		expect(tools).not.toContain("pure-TypeScript implementation of the inference");
		expect(tools).not.toMatch(/NeuralFoil \(TS,/);
		expect(tools).toContain("Python bridge");
		expect(tools).toContain("analytical");
	});

	test("Chat API documents inline artifacts at the active component paths", () => {
		const chat = readRepoFile("docs/api/chat-api.md");
		expect(chat).not.toContain("~/.aerotui/chat-artifacts/<session>/");
		expect(chat).not.toContain("chatArtifactsDir");
		expect(chat).toContain("src/tui/components/ArtifactImage");
		expect(chat).toContain("src/tui/components/ArtifactDiffBlock");
		expect(chat).toContain("ChatMessage.artifacts");
	});

	test("AGENTS reflects current counts, transports, and component scale", () => {
		const agents = readRepoFile("AGENTS.md");
		expect(agents).not.toContain("C++ FFI");
		expect(agents).not.toContain("OpenVSP FFI from multiple threads");
		expect(agents).not.toContain("GetErrorStringTotalCount");
		expect(agents).not.toContain("16 reusable UI components");
		expect(agents).not.toContain("7 tab views");
		expect(agents).not.toContain("31 tools");
		expect(agents).not.toContain("11 test suites");
		expect(agents).toContain("8 tabs");
		expect(agents).toContain("40+ TUI components");
		expect(agents).toContain("60 MCP tools");
		expect(agents).toContain("200+ test files");
		expect(agents).toMatch(/Python subprocess bridge/);
	});

	test("README marks CFD as experimental and Chat as stable matching TabBar wip flags", () => {
		const readme = readRepoFile("README.md");
		expect(readme).toMatch(/\| AI chat tab[^\n]*✅ Stable/);
		expect(readme).toMatch(/\| CFD[^\n]*?(🧪|🟡)/);
		expect(TABS.find((t) => t.id === "cfd")?.wip).toBe(true);
		expect(TABS.find((t) => t.id === "chat")?.wip).toBeUndefined();
	});

	test("AGENTS documents OpenVSP as a Python bridge with real error handling", () => {
		const agents = readRepoFile("AGENTS.md");
		expect(agents).not.toContain("OpenVSP FFI bindings");
		expect(agents).not.toContain("Always wrap FFI calls");
		expect(agents).not.toContain("safeVSPCall");
		expect(agents).not.toContain("checkVSPError");
		expect(agents).toMatch(/`docs\/api\/openvsp-api\.md`\s*\|\s*OpenVSP Python bridge/);
		expect(agents).toContain("runVSPPythonScript");
		expect(agents).toMatch(/result\.success/);
	});

	test("CLAUDE.md describes vault init against the configured default vault", () => {
		const claude = readRepoFile("CLAUDE.md");
		expect(claude).not.toContain("Initialize vault in current directory");
		expect(claude).not.toMatch(/vault init "My Project"[^\n]*current directory/);
		expect(claude).toMatch(/vault init "My Project"[^\n]*default vault/);
		expect(claude).toContain("AEROTUI_VAULT");
		expect(claude).toContain("~/.aerotui/workspace");
	});

	test("AGENTS MCP example shows the catalog descriptor and handler registration, not raw server.tool", () => {
		const agents = readRepoFile("AGENTS.md");
		expect(agents).not.toContain("server.tool(");
		expect(agents).toContain("TOOL_CATALOG");
		expect(agents).toContain("registerTool");
		expect(agents).toContain("schema");
	});

	test("AGENTS examples use only real error/status APIs and the serialized bridge", () => {
		const agents = readRepoFile("AGENTS.md");
		expect(agents).not.toContain("AeroTUIError");
		expect(agents).not.toContain("status.detail");
		expect(agents).toContain("new Error");
		expect(agents).toContain("status.error");
		expect(agents).toContain("sessionFileLock");
	});

	test("NeuralFoil API subprocess latency matches bridge guidance", () => {
		const api = readRepoFile("docs/api/neuralfoil-api.md");
		expect(api).not.toContain("~0.8ms");
		expect(api).toContain("~1-2ms");
	});

	test("NeuralFoil API socket overhead figure matches bridge guidance, not the stale ~0.4ms", () => {
		const api = readRepoFile("docs/api/neuralfoil-api.md");
		expect(api).not.toContain("~0.4ms");
		expect(api).toContain("~0.5-1ms");
	});

	test("CLI registry describes vault init against the configured default vault, not the current directory", () => {
		const registry = readRepoFile("src/cli/registry.ts");
		expect(registry).not.toContain("Initialize vault in current directory");
		expect(registry).toContain("default vault");
		expect(registry).toContain("AEROTUI_VAULT");
	});

	test("maintained in-app guidance advertises no nonexistent neuralfoil:start script and describes auto-managed startup", () => {
		const appStore = readRepoFile("src/tui/stores/appStore.ts");
		expect(appStore).not.toContain("bun run neuralfoil:start");
		expect(appStore).toContain("aerotui neuralfoil install");
		expect(appStore).toContain("auto-start");

		const manual = readRepoFile("src/learn/content/neuralfoil-manual.ts");
		expect(manual).not.toContain("bun run neuralfoil:start");
		expect(manual).toContain("auto-start");
		expect(manual).toContain("aerotui neuralfoil install");

		const panels = readRepoFile("docs/guides/PANELS_GUIDE.md");
		expect(panels).not.toContain("bun run neuralfoil:start");
		expect(panels).toContain("aerotui neuralfoil install");
	});

	test("every local link and image in maintained docs resolves to an existing repository path", () => {
		const broken: string[] = [];
		for (const doc of MAINTAINED_DOCS) {
			const fullPath = path.resolve(repoRoot, doc);
			const content = readFileSync(fullPath, "utf8");
			for (const match of content.matchAll(MARKDOWN_LINK_RE)) {
				const raw = match[0];
				const rawTarget = match[1] ? match[1].slice(1, -1) : match[2];
				if (
					!rawTarget ||
					rawTarget.startsWith("#") ||
					URI_SCHEME_RE.test(rawTarget)
				) {
					continue;
				}
				let withoutQueryOrFragment = rawTarget;
				try {
					withoutQueryOrFragment = decodeURIComponent(
						rawTarget.split(/[?#]/, 1)[0],
					);
				} catch {
					withoutQueryOrFragment = rawTarget.split(/[?#]/, 1)[0];
				}
				const resolved = path.resolve(
					path.dirname(fullPath),
					withoutQueryOrFragment,
				);
				if (!resolved.startsWith(repoRoot + path.sep)) {
					broken.push(
						`${doc}: ${raw} resolves outside the repository root (${resolved}); root-relative GitHub links must use a fully-qualified URL`,
					);
					continue;
				}
				if (!existsSync(resolved)) {
					broken.push(
						`${doc}: ${raw} targets ${rawTarget}, which resolves to ${resolved} (missing)`,
					);
				}
			}
		}
		expect(broken, broken.join("\n")).toEqual([]);
	});
});
