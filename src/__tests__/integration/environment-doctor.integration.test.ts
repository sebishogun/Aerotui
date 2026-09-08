import { afterEach, beforeEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough, Writable } from "node:stream";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { JSONRPCMessage, RequestId } from "@modelcontextprotocol/sdk/types.js";
import { OwnedStdioServerTransport } from "../../mcp/stdio-lifecycle";
import { DEPENDENCY_CATALOG } from "../../integrations/deps/catalog";
import type { CollectedDependencyReport } from "../../integrations/deps/collector";

const cliPath = fileURLToPath(new URL("../../cli/index.ts", import.meta.url));
const mcpPath = fileURLToPath(new URL("../../cli/mcp-server.ts", import.meta.url));
let root: string;
let environment: Record<string, string>;

test("transport keeps cancellation and bidirectional IDs in their own namespaces", async () => {
	const input = new PassThrough();
	const output = new PassThrough();
	let wire = "";
	output.on("data", chunk => { wire += String(chunk); });
	const transport = new OwnedStdioServerTransport(input, output);
	const received: JSONRPCMessage[] = [];
	transport.onmessage = message => received.push(message);
	const send = (value: unknown) => input.write(`${JSON.stringify(value)}\n`);
	const call = (id: RequestId) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { _meta: { progressToken: "student-progress" } } });
	try {
		await transport.start();
		send(call(0));
		const first = received[0] as { id: number };
		expect(first.id).toBeGreaterThan(0);
		expect(received[0]).toMatchObject({ params: { _meta: { progressToken: "student-progress" } } });
		send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: first.id } });
		expect(received).toHaveLength(1); // Unknown wire ID cannot cancel an unrelated internal ID.
		await transport.send({ jsonrpc: "2.0", id: first.id, method: "ping" });
		send({ jsonrpc: "2.0", id: first.id, result: {} });
		expect(received[1]).toEqual({ jsonrpc: "2.0", id: first.id, result: {} });
		send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 0 } });
		expect(received[2]).toMatchObject({ params: { requestId: first.id } });
		send(call(0));
		send(call("0"));
		const successor = received[3] as { id: number };
		const stringId = received[4] as { id: number };
		expect(successor.id).not.toBe(first.id);
		await transport.send({ jsonrpc: "2.0", id: first.id, result: { stale: true } });
		await transport.send({ jsonrpc: "2.0", id: successor.id, result: { current: true } });
		await transport.send({ jsonrpc: "2.0", id: stringId.id, error: { code: -32602, message: "Invalid input" } });
		expect(wire.trim().split("\n").map(line => JSON.parse(line))).toEqual([
			{ jsonrpc: "2.0", id: first.id, method: "ping" },
			{ jsonrpc: "2.0", id: 0, result: { current: true } },
			{ jsonrpc: "2.0", id: "0", error: { code: -32602, message: "Invalid input" } },
		]);
	} finally { await transport.close(); input.destroy(); output.destroy(); }
});

test("transport preserves wire IDs and reused request cancellation across output backpressure", async () => {
	const input = new PassThrough();
	let release: () => void = () => {};
	const output = new Writable({ highWaterMark: 1, write(_chunk, _encoding, callback) { release = () => callback(); } });
	const transport = new OwnedStdioServerTransport(input, output);
	const received: JSONRPCMessage[] = [];
	const errors: Error[] = [];
	transport.onmessage = message => received.push(message);
	transport.onerror = error => errors.push(error);
	const request = { jsonrpc: "2.0", id: 0, method: "tools/call", params: {} };
	try {
		await transport.start();
		input.write(`${JSON.stringify(request)}\n`);
		const old = received[0] as { id: RequestId };
		const sent = transport.send({ jsonrpc: "2.0", id: old.id, result: {} });
		input.write(`${JSON.stringify(request)}\n`);
		const fresh = received[1] as { id: RequestId };
		expect(errors).toEqual([]);
		release(); await sent;
		input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 0 } })}\n`);
		expect(received.at(-1)).toMatchObject({ method: "notifications/cancelled", params: { requestId: fresh.id } });
	} finally { await transport.close(); input.destroy(); output.destroy(); }
});

test("transport releases cancelled schema failures and preserves original response IDs", async () => {
	const input = new PassThrough();
	const output = new PassThrough();
	let wire = "";
	output.on("data", chunk => { wire += String(chunk); });
	const transport = new OwnedStdioServerTransport(input, output);
	const server = new McpServer({ name: "transport-regression", version: "1" });
	let invoked = 0;
	server.registerTool("probe", { inputSchema: { n: z.number() } }, async () => { invoked++; return { content: [] }; });
	const send = (value: unknown) => input.write(`${JSON.stringify(value)}\n`);
	try {
		await server.connect(transport);
		send({ jsonrpc: "2.0", id: "setup", method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "regression", version: "1" } } });
		await Bun.sleep(0);
		send({ jsonrpc: "2.0", method: "notifications/initialized" });
		const call = { jsonrpc: "2.0", id: "", method: "tools/call", params: { name: "probe", arguments: { n: "invalid" } } };
		input.write([call, { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: "" } }].map(value => JSON.stringify(value)).join("\n") + "\n");
		await Bun.sleep(0);
		expect(invoked).toBe(0);
		send({ ...call, params: { name: "probe", arguments: { n: 1 } } });
		await Bun.sleep(0);
		expect(invoked).toBe(1);
		const responses = wire.trim().split("\n").map(line => JSON.parse(line));
		expect(responses.map(value => value.id)).toEqual(["setup", ""]);
		expect(responses[1].result).toEqual({ content: [] });
		await transport.close();
		expect(input.listenerCount("data")).toBe(0);
		expect(input.listenerCount("error")).toBe(0);
		expect(output.listenerCount("error")).toBe(0);
	} finally { await transport.close(); input.destroy(); output.destroy(); }
});

test("transport owns delayed output failures after EOF and settles accepted sends", async () => {
	const source = `import { PassThrough, Writable } from "node:stream";
import { OwnedStdioServerTransport } from ${JSON.stringify(fileURLToPath(new URL("../../mcp/stdio-lifecycle.ts", import.meta.url)))};
const input = new PassThrough();
const errors = [];
process.on("uncaughtException", error => errors.push(error.message));
const output = new Writable({ highWaterMark: 1, write(chunk, encoding, callback) { setTimeout(() => callback(new Error("controlled EPIPE")), 20); } });
const transport = new OwnedStdioServerTransport(input, output);
let settled = false;
let internalId = 0;
transport.onmessage = message => { internalId = message.id; };
await transport.start();
input.write(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/call", params: {} }) + "\\n");
void transport.send({ jsonrpc: "2.0", id: internalId, result: {} }).then(() => { settled = true; }, () => { settled = true; });
input.end();
await Bun.sleep(60);
console.log(JSON.stringify({ errors, settled, errorListeners: output.listenerCount("error") }));
await transport.close(); input.destroy(); output.destroy();`;
	const child = Bun.spawn([process.execPath, "--eval", source], { stdout: "pipe", stderr: "pipe" });
	const guard = setTimeout(() => child.kill(), 2000);
	try {
		const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		expect(code, stderr).toBe(0);
		expect(JSON.parse(stdout)).toEqual({ errors: [], settled: true, errorListeners: 0 });
	} finally { clearTimeout(guard); child.kill(); await child.exited; }
});

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "aerotui-doctor-"));
	await mkdir(join(root, "empty-path"));
	// A working finder returning no match proves absence. An absent finder is
	// deliberately inconclusive and must not be asserted as a missing tool.
	if (process.platform !== "win32") await writeFile(join(root, "empty-path", "which"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
	environment = { ...process.env, PATH: join(root, "empty-path"),
		AEROTUI_HOME: join(root, "home"), AEROTUI_DB_DIR: join(root, "db"),
		AEROTUI_VAULT: join(root, "vault"), AEROTUI_MCP_LAZY: "false" };
});

afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function cli(args: string[], interrupt?: { marker: string; signal: "SIGINT" | "SIGTERM" }): Promise<{ code: number; stdout: string; stderr: string }> {
	const child = Bun.spawn([process.execPath, "run", cliPath, "doctor", ...args], {
		cwd: root, env: environment, stdout: "pipe", stderr: "pipe", detached: process.platform !== "win32",
	});
	const deadline = setTimeout(() => {
		try { if (process.platform === "win32") child.kill(); else process.kill(-child.pid, "SIGKILL"); } catch {}
	}, 15000);
	try {
		if (interrupt) {
			const startLimit = Date.now() + 3000;
			while (!await Bun.file(interrupt.marker).exists() && Date.now() < startLimit) await Bun.sleep(10);
			if (!await Bun.file(interrupt.marker).exists()) throw new Error("Doctor verification never started");
			child.kill(interrupt.signal);
		}
		const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		return { code, stdout, stderr };
	} finally { clearTimeout(deadline); child.kill(); await child.exited; }
}

function report(stdout: string): CollectedDependencyReport { return JSON.parse(stdout); }

async function managedInterpreter(hang = false): Promise<string> {
	const directory = join(environment.AEROTUI_HOME, "neuralfoil-venv", "bin");
	await mkdir(directory, { recursive: true });
	const marker = join(root, "model-started");
	const script = `await Bun.write(${JSON.stringify(marker)}, String(process.pid)); ${hang
		? 'setTimeout(() => process.exit(0), 8000);'
		: 'console.log(JSON.stringify({probe:"aerotui-neuralfoil-v1",version:"0.3.2",CL:0,CD:0.01,CM:0}));'}`;
	const quote = (value: string): string => "'" + value.replaceAll("'", "'\\''") + "'";
	await writeFile(join(directory, "python"), `#!/bin/sh\nexec ${quote(process.execPath)} --eval ${quote(script)}\n`, { mode: 0o700 });
	return marker;
}

function withoutTimestamps(value: CollectedDependencyReport): unknown {
	return { ...value, dependencies: Object.fromEntries(Object.entries(value.dependencies).map(([id, entry]) => {
		const { checkedAt: _checkedAt, ...rest } = entry;
		return [id, rest];
	})) };
}

test("default doctor includes the complete inventory and core works without optional engines", async () => {
	const result = await cli(["--json"]);
	expect(result.code, result.stderr).toBe(0);
	const value = report(result.stdout);
	expect(value.schemaVersion).toBe(1);
	expect(Object.keys(value.dependencies).sort()).toEqual(Object.keys(DEPENDENCY_CATALOG).sort());
	expect(value.dependencies.neuralfoil.state).toBe(process.platform === "win32" ? "not-checked" : "missing");
	expect(value.dependencies.xfoil.state).not.toBe("operational");
	expect(value.selectedFeatures).toEqual(["core"]);
	expect(value.ready).toBe(true);
	expect(value.collection.mode).toBe("detect");
}, 20000);

for (const lazy of [false, true]) {
	test.skipIf(process.platform === "win32")(`MCP cancellation stops its owned verification (${lazy ? "lazy" : "eager"})`, async () => {
		const marker = await managedInterpreter(true);
		const transport = new StdioClientTransport({ command: process.execPath, args: ["run", mcpPath], cwd: root,
			env: { ...environment, AEROTUI_MCP_LAZY: String(lazy) }, stderr: "pipe" });
		transport.stderr?.on("data", () => {});
		const client = new Client({ name: "doctor-cancellation", version: "1" }, { capabilities: {} });
		let pid: number | undefined;
		try {
			await client.connect(transport, { timeout: 5000 });
			const controller = new AbortController();
			const args = { features: ["neuralfoil"], verify: true };
			const pending = client.callTool(lazy
				? { name: "execute_tool", arguments: { tool_name: "env_doctor", arguments: args } }
				: { name: "env_doctor", arguments: args }, undefined, { timeout: 10000, signal: controller.signal })
				.then(() => "completed", () => "cancelled");
			const startLimit = Date.now() + 3000;
			while (!await Bun.file(marker).exists() && Date.now() < startLimit) await Bun.sleep(10);
			pid = Number(await readFile(marker, "utf8"));
			controller.abort();
			expect(await pending).toBe("cancelled");
			const stopLimit = Date.now() + 1500;
			let alive = true;
			while (alive && Date.now() < stopLimit) {
				try { process.kill(pid, 0); await Bun.sleep(10); } catch { alive = false; }
			}
			expect(alive, "Cancelled MCP verification left its interpreter running").toBe(false);
		} finally {
			if (pid) { try { process.kill(pid, "SIGKILL"); } catch {} }
			await client.close(); await transport.close();
		}
	}, 20000);
}

test.skipIf(process.platform === "win32")("feature detection avoids inference; explicit verification uses that interpreter and gates exit", async () => {
	const marker = await managedInterpreter();
	const detected = await cli(["--json", "--feature", "neuralfoil"]);
	expect(detected.code, detected.stderr).toBe(1);
	expect(report(detected.stdout).dependencies.neuralfoil.state).toBe("detected");
	expect(await Bun.file(marker).exists()).toBe(false);
	const verified = await cli(["--json", "--feature", "neuralfoil", "--verify"]);
	expect(verified.code, verified.stderr).toBe(0);
	const value = report(verified.stdout);
	expect(value.dependencies.neuralfoil.state).toBe("operational");
	expect(value.ready).toBe(true);
	expect(value.dependencies.openfoam.checks).toEqual([]);
	expect(await Bun.file(marker).exists()).toBe(true);
	const missing = await cli(["--json", "--feature", "git", "--verify"]);
	expect(missing.code, missing.stderr).toBe(1);
	expect(report(missing.stdout).features.git.ready).toBe(false);
}, 20000);

test("unknown feature and invalid deadline fail with an actionable error", async () => {
	const unknown = await cli(["--feature", "not-a-feature", "--json"]);
	expect(unknown.code).toBe(1);
	expect(unknown.stderr).toContain("Unknown feature");
	const deadline = await cli(["--check-timeout-ms", "NaN"]);
	expect(deadline.code).toBe(1);
	expect(deadline.stderr).toContain("timeoutMs");
}, 20000);

for (const lazy of [false, true]) {
	test.skipIf(process.platform === "win32")(`MCP and CLI publish matching feature evidence (${lazy ? "lazy" : "eager"})`, async () => {
		await managedInterpreter();
		const cliResult = await cli(["--json", "--feature", "neuralfoil", "--verify"]);
		expect(cliResult.code, cliResult.stderr).toBe(0);
		const transport = new StdioClientTransport({ command: process.execPath, args: ["run", mcpPath], cwd: root,
			env: { ...environment, AEROTUI_MCP_LAZY: String(lazy) }, stderr: "pipe" });
		transport.stderr?.on("data", () => {});
		const client = new Client({ name: "doctor-parity", version: "1" }, { capabilities: {} });
		try {
			await client.connect(transport, { timeout: 5000 });
			const args = { features: ["neuralfoil"], verify: true };
			const result = await client.callTool(lazy
				? { name: "execute_tool", arguments: { tool_name: "env_doctor", arguments: args } }
				: { name: "env_doctor", arguments: args }, undefined, { timeout: 10000 });
			expect(result.isError).not.toBe(true);
			const blocks = result.content as { type: string; text?: string }[];
			const json = blocks.find(block => block.type === "text" && block.text?.trimStart().startsWith("{"))?.text;
			expect(json).toBeDefined();
			expect(withoutTimestamps(report(json!))).toEqual(withoutTimestamps(report(cliResult.stdout)));
		} finally { await client.close(); await transport.close(); }
	}, 20000);
}

test.skipIf(process.platform === "win32")("a verification deadline stays inconclusive and fails the CLI gate", async () => {
	await managedInterpreter(true);
	const result = await cli(["--json", "--feature", "neuralfoil", "--verify", "--check-timeout-ms", "250"]);
	expect(result.code, result.stderr).toBe(1);
	const value = report(result.stdout);
	expect(value.ready).toBe(false);
	expect(value.collection.status).toBe("timed-out");
	expect(value.dependencies.neuralfoil.state).toBe("not-checked");
	const pid = Number(await readFile(join(root, "model-started"), "utf8"));
	expect(() => process.kill(pid, 0)).toThrow();
}, 20000);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	test.skipIf(process.platform === "win32")(`CLI ${signal} cancels the check, reaps Python and returns its conventional exit`, async () => {
		const marker = await managedInterpreter(true);
		const result = await cli(["--json", "--feature", "neuralfoil", "--verify"], { marker, signal });
		const pid = Number(await readFile(marker, "utf8"));
		try {
			expect(result.code, result.stderr).toBe(signal === "SIGINT" ? 130 : 143);
			expect(report(result.stdout).collection.status).toBe("cancelled");
			expect(() => process.kill(pid, 0)).toThrow();
		} finally { try { process.kill(pid, "SIGKILL"); } catch {} }
	}, 20000);
}

for (const lazy of [false, true]) {
	for (const scenario of ["cancel-zero", "cancel-empty", "stdin-eof"] as const) {
		test.skipIf(process.platform === "win32")(`raw MCP ${scenario} cleans verification (${lazy ? "lazy" : "eager"})`, async () => {
			const marker = await managedInterpreter(true);
			const child = Bun.spawn([process.execPath, "run", mcpPath], {
				cwd: root, env: { ...environment, AEROTUI_MCP_LAZY: String(lazy) }, stdin: "pipe", stdout: "pipe", stderr: "pipe",
			});
			const guard = setTimeout(() => child.kill(), 10000);
			const stderr = new Response(child.stderr).text();
			const reader = child.stdout.getReader();
			let buffer = "";
			const decoder = new TextDecoder();
			let pid: number | undefined;
			const send = async (value: unknown): Promise<void> => { child.stdin.write(`${JSON.stringify(value)}\n`); await child.stdin.flush(); };
			const response = async (id: number): Promise<Record<string, unknown>> => {
				while (true) {
					const newline = buffer.indexOf("\n");
					if (newline >= 0) {
						const value = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
						buffer = buffer.slice(newline + 1);
						if (value.id === id) return value;
					} else {
						const chunk = await reader.read();
						if (chunk.done) throw new Error("MCP stdout closed before response");
						buffer += decoder.decode(chunk.value, { stream: true });
					}
				}
			};
			try {
				await send({ jsonrpc: "2.0", id: 99, method: "initialize", params: {
					protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "raw-doctor-lifecycle", version: "1" },
				} });
				expect((await response(99)).error).toBeUndefined();
				await send({ jsonrpc: "2.0", method: "notifications/initialized" });
				const args = { features: ["neuralfoil"], verify: true };
				const id = scenario === "cancel-empty" ? "" : 0;
				await send({ jsonrpc: "2.0", id, method: "tools/call", params: lazy
					? { name: "execute_tool", arguments: { tool_name: "env_doctor", arguments: args } }
					: { name: "env_doctor", arguments: args } });
				const startLimit = Date.now() + 3000;
				while (!await Bun.file(marker).exists() && Date.now() < startLimit) await Bun.sleep(10);
				pid = Number(await readFile(marker, "utf8"));
				if (scenario === "stdin-eof") child.stdin.end();
				else await send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } });
				const stopLimit = Date.now() + 1500;
				let alive = true;
				while (alive && Date.now() < stopLimit) {
					try { process.kill(pid, 0); await Bun.sleep(10); } catch { alive = false; }
				}
				expect(alive, "Protocol cancellation/disconnect left verification running").toBe(false);
				if (scenario === "stdin-eof") expect(await child.exited).toBe(0);
				else {
					await send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: lazy
						? { name: "execute_tool", arguments: { tool_name: "generate_naca", arguments: { designation: "0012" } } }
						: { name: "generate_naca", arguments: { designation: "0012" } } });
					const following = await response(2);
					expect(following.error).toBeUndefined();
					expect(following.result).toMatchObject({ content: expect.any(Array) });
				}
			} finally {
				clearTimeout(guard);
				if (pid) { try { process.kill(pid, "SIGKILL"); } catch {} }
				child.kill(); await child.exited;
				reader.releaseLock(); await stderr;
			}
		}, 15000);
	}
}
