/**
 * F2: env_doctor must produce its report asynchronously and neuralfoil_status
 * must verify the venv import with a bounded, reaped async spawn — a slow or
 * hung fake python must never block a concurrent MCP request or the event
 * loop. The sync verifier stays for CLI-only callers (cli/doctor.ts,
 * `aerotui neuralfoil status`).
 *
 * The import-verifier unit tests use the EXPLICIT-path variant
 * (verifyNeuralFoilImportAt) so they stay hermetic: the module-level venv
 * lookup is captured at import time and bun reuses worker processes across
 * files, which would otherwise leak a host venv into the test.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { verifyNeuralFoilImportAt } from "../../integrations/neuralfoil/installer";

const PROJECT_ROOT = resolve(import.meta.dir, "../../..");
let client: Client;
let testHome: string;
let fixtureDir: string;

function firstTextContent(content: unknown): string {
	if (!Array.isArray(content) || content.length === 0) return "";
	const first = content[0];
	if (typeof first !== "object" || first === null) return "";
	const record = first as Record<string, unknown>;
	return record.type === "text" && typeof record.text === "string" ? record.text : "";
}

/** The JSON content block (the handler emits a sentence + a JSON block). */
function jsonTextContent(content: unknown): string {
	if (!Array.isArray(content)) return "";
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		const record = block as Record<string, unknown>;
		const text = record.type === "text" && typeof record.text === "string" ? record.text : "";
		if (text.trimStart().startsWith("{")) return text;
	}
	return "";
}

// Venv python: exits 0 after a delay when mode says "ok" (a REAL import would
// take ~1.5s to compile the heavy casadi/aerosandbox bytecode), or hangs when
// mode says "hung" (writes its pid first so tests can assert the kill+reap).
const FAKE_VENV_PYTHON = `#!/bin/sh
mode=$(cat "$FAKE_VENV_MODE")
if [ "$mode" = "hung" ]; then
  echo $$ > "$FAKE_VENV_PID"
  exec sleep 30
fi
if [ "$mode" = "ok" ]; then
  sleep 1.5
  exit 0
fi
exit 1
`;

// Slow fake probe python for env_doctor: answers every probe after 0.5s with
// "not installed" (absent) — enough delay to prove the report runs off-loop.
const FAKE_PROBE_PYTHON = `#!/bin/sh
sleep 0.5
exit 1
`;

function writeVenvPython(): string {
	const venvDir = join(testHome, "neuralfoil-venv", "bin");
	mkdirSync(venvDir, { recursive: true });
	const venvPy = join(venvDir, "python");
	writeFileSync(venvPy, FAKE_VENV_PYTHON);
	chmodSync(venvPy, 0o755);
	return venvPy;
}

beforeAll(async () => {
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-env-"));
	fixtureDir = mkdtempSync(join(tmpdir(), "aerotui-env-bin-"));
	writeFileSync(join(fixtureDir, "python3"), FAKE_PROBE_PYTHON);
	chmodSync(join(fixtureDir, "python3"), 0o755);
	writeFileSync(join(fixtureDir, "which"), "#!/bin/sh\nexec /usr/bin/which \"$@\"\n");
	chmodSync(join(fixtureDir, "which"), 0o755);
	writeFileSync(join(fixtureDir, "venv-mode"), "ok");
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();

	const transport = new StdioClientTransport({
		command: process.execPath,
		args: ["run", resolve(PROJECT_ROOT, "src/mcp/server.ts")],
		cwd: PROJECT_ROOT,
		env: {
			...process.env,
			AEROTUI_HOME: testHome,
			AEROTUI_VAULT: "",
			AEROTUI_MCP_LAZY: "true",
			AEROTUI_PYTHON: join(fixtureDir, "python3"),
			PATH: `${fixtureDir}:${whichDir}`,
			FAKE_VENV_MODE: join(fixtureDir, "venv-mode"),
		},
		stderr: "pipe",
	});
	client = new Client({ name: "env-doctor-async-regression", version: "1.0.0" }, { capabilities: {} });
	await client.connect(transport);
});

afterAll(async () => {
	try {
		await client?.close();
	} finally {
		if (testHome) rmSync(testHome, { recursive: true, force: true });
		if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
	}
});

describe("verifyNeuralFoilImportAt (F2)", () => {
	test("is bounded: a hung venv python is killed and reaped, returning false", async () => {
		const venvPy = writeVenvPython();
		process.env.FAKE_VENV_MODE = join(fixtureDir, "venv-mode");
		process.env.FAKE_VENV_PID = join(fixtureDir, "venv.pid");
		writeFileSync(join(fixtureDir, "venv-mode"), "hung");
		const pidPath = join(fixtureDir, "venv.pid");
		const started = Date.now();
		const ok = await verifyNeuralFoilImportAt(venvPy, 800);
		expect(ok).toBe(false);
		expect(Date.now() - started).toBeLessThan(5000); // killed at ~800ms, not 30s
		// The child was reaped — the pid is no longer alive.
		const pid = Number(require("node:fs").readFileSync(pidPath, "utf-8").trim());
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		expect(alive).toBe(false);
	}, 10000);

	test("returns true when the venv import succeeds", async () => {
		process.env.FAKE_VENV_MODE = join(fixtureDir, "venv-mode");
		writeFileSync(join(fixtureDir, "venv-mode"), "ok");
		const venvPy = writeVenvPython();
		const ok = await verifyNeuralFoilImportAt(venvPy, 8000);
		expect(ok).toBe(true);
	}, 10000);
});

describe("neuralfoil_status does not block a concurrent request (F2)", () => {
	test("a slow real venv import does not stall an unrelated tool call", async () => {
		// Install the slow venv python under the server's AEROTUI_HOME (the
		// server subprocess is fresh, so its module captures the right venv).
		writeVenvPython();
		writeFileSync(join(fixtureDir, "venv-mode"), "ok");

		const completionOrder: string[] = [];
		const statusP = client.callTool({
			name: "execute_tool",
			arguments: { tool_name: "neuralfoil_status", arguments: {} },
		}).then((r) => {
			completionOrder.push("status");
			return r;
		});
		const nacaP = client.callTool({
			name: "execute_tool",
			arguments: { tool_name: "generate_naca", arguments: { designation: "2412" } },
		}).then((r) => {
			completionOrder.push("naca");
			return r;
		});
		const [status, naca] = await Promise.all([statusP, nacaP]);

		// generate_naca is pure TS — it must finish BEFORE the slow status
		// probe (a spawnSync verifier would block the server loop and invert
		// this order).
		expect(completionOrder[0]).toBe("naca");
		expect(naca.isError).not.toBe(true);

		expect(status.isError).not.toBe(true);
		expect(JSON.parse(jsonTextContent(status.content))).toMatchObject({ available: true });
	}, 30000);
});

describe("env_doctor does not block a concurrent request (F2)", () => {
	test("a slow dependency probe does not stall an unrelated tool call", async () => {
		const completionOrder: string[] = [];
		const doctorP = client.callTool({
			name: "execute_tool",
			arguments: { tool_name: "env_doctor", arguments: {} },
		}).then((r) => {
			completionOrder.push("doctor");
			return r;
		});
		const nacaP = client.callTool({
			name: "execute_tool",
			arguments: { tool_name: "generate_naca", arguments: { designation: "0012" } },
		}).then((r) => {
			completionOrder.push("naca");
			return r;
		});
		const [doctor, naca] = await Promise.all([doctorP, nacaP]);

		expect(completionOrder[0]).toBe("naca");
		expect(naca.isError).not.toBe(true);
		expect(doctor.isError).not.toBe(true);
		expect(firstTextContent(doctor.content)).toContain("dependencies");
	}, 30000);
});