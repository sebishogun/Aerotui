/**
 * F1: MCP VSP handlers that share the session model (currentModel + session
 * .vsp3) must serialize. Deterministic regression with a DELAYED fake python:
 * vsp_create_model (slow bridge call) and vsp_list_components are dispatched
 * back-to-back; without the session chain the list reads the in-memory model
 * before createModel's bridge call returns ("No model loaded") — with the
 * chain it waits and sees the created model. No real VSP anywhere.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PROJECT_ROOT = resolve(import.meta.dir, "../../..");
let client: Client;
let testHome: string;
let fixtureDir: string;
let serverStderr: string[] = [];

function firstTextContent(content: unknown): string {
	if (!Array.isArray(content) || content.length === 0) return "";
	const first = content[0];
	if (typeof first !== "object" || first === null) return "";
	const record = first as Record<string, unknown>;
	return record.type === "text" && typeof record.text === "string" ? record.text : "";
}

// Same fixture family as vsp-async-pipeline.test.ts: a fake python that answers
// the availability probes and runs bridge scripts — mode "slow" delays each
// script run so overlapping handlers actually overlap.
const FAKE_PYTHON = `#!/bin/sh
mode=$(cat "$FAKE_PY_MODE" 2>/dev/null)
# The current runtime inspector executes an owned check.py and reads result.json.
# Answer that protocol with the fake interpreter's real file identity; the slow
# bridge branch below still owns the session-race exercise.
case "$1" in
  */aerotui-openvsp-check-*/check.py)
    /usr/bin/python3 - "$1" "$0" <<'PY'
import json, os, sys
s = os.stat(sys.argv[2])
identity = ':'.join(str(v) for v in [s.st_dev,s.st_ino,s.st_mode,s.st_size,s.st_mtime_ns,s.st_ctime_ns])
with open(os.path.join(os.path.dirname(sys.argv[1]), 'result.json'), 'w') as f:
    json.dump({'version':'3.46.0-fake','solverDirectory':'/fake','files':{sys.argv[2]:identity}}, f)
PY
    exit $? ;;
esac
case "$*" in
  *sys.prefix*) echo "/fake/prefix"; exit 0 ;;
  *sysconfig*) echo "/fake/include"; exit 0 ;;
  *"import sys"*) echo "3.11"; exit 0 ;;
esac
case "$mode" in
  *installed*)
    if echo "$*" | grep -q "import openvsp"; then
      echo "3.46.0-fake"
      echo "/fake/vspaero"
      exit 0
    fi
    script="$1"
    token=$(echo "$script" | sed 's/.*vsp_script_\\(.*\\)\\.py/\\1/')
    if [ "$mode" = "installed slow" ]; then sleep 0.5; fi
    # Return a VSPModel-shaped payload (create_model's data shape) so the
    # TS service can set its in-memory currentModel from it. The model name
    # lives in the SCRIPT (createModel embeds it, passing no args).
    name=$(sed -n 's/.*"name": *"\\([^"]*\\)".*/\\1/p' "$script" | head -1)
    echo "{\\"success\\": true, \\"data\\": {\\"name\\": \\"$name\\", \\"geometries\\": [], \\"modified\\": false, \\"version\\": \\"fake\\"}}" > "$(dirname "$script")/vsp_result_$token.json"
    exit 0
    ;;
  *) exit 1 ;;
esac
`;

beforeAll(async () => {
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-vsp-race-"));
	fixtureDir = mkdtempSync(join(tmpdir(), "aerotui-vsp-fake-bin-"));
	writeFileSync(join(fixtureDir, "python3"), FAKE_PYTHON);
	chmodSync(join(fixtureDir, "python3"), 0o755);
	writeFileSync(join(fixtureDir, "which"), "#!/bin/sh\nexec /usr/bin/which \"$@\"\n");
	chmodSync(join(fixtureDir, "which"), 0o755);
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();
	const modePath = join(fixtureDir, "mode");
	writeFileSync(modePath, "installed slow");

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
			FAKE_PY_MODE: modePath,
		},
		stderr: "pipe",
	});
	(transport as unknown as { stderr?: { on: (ev: string, cb: (d: Buffer) => void) => void } }).stderr?.on("data", (d: Buffer) => {
		serverStderr.push(d.toString());
	});
	client = new Client({ name: "vsp-session-race-regression", version: "1.0.0" }, { capabilities: {} });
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

describe("VSP lock scope (F1)", () => {
	// Every handler that reads/writes the shared session model must chain
	// through withVSPLock; pure probes must NOT (they never touch session state).
	const LOCKED = [
		"vsp_create_model", "vsp_create_demo", "vsp_build_wing", "vsp_build_aircraft",
		"vsp_add_wing", "vsp_add_fuselage", "vsp_save_model", "vsp_set_wing_airfoil",
		"vsp_export_model", "vsp_open_gui", "vsp_load_model", "vsp_list_components",
		"vsp_extract_airfoil", "vsp_run_vspaero", "vsp_fea_list_structures",
		"vsp_fea_add_structure", "vsp_fea_add_part", "vsp_fea_delete_part",
		"vsp_fea_mesh", "vsp_fea_solve", "vsp_fea_aerostructural",
	];
	const NOT_LOCKED = ["vsp_check_status", "vsp_fea_list_materials"];

	test("every session-touching VSP handler runs inside withVSPLock", () => {
		const source = require("node:fs").readFileSync("src/mcp/server.ts", "utf-8");
		for (const name of LOCKED) {
			const start = source.indexOf(`"${name}"`);
			const block = source.slice(start, start + 3000);
			expect(block, name).toContain("withVSPLock");
		}
	});

	test("pure VSP probes never take the session lock", () => {
		const source = require("node:fs").readFileSync("src/mcp/server.ts", "utf-8");
		for (const name of NOT_LOCKED) {
			const start = source.indexOf(`"${name}"`);
			const end = source.indexOf("\n);", start);
			const block = source.slice(start, end);
			expect(block, name).not.toContain("withVSPLock");
		}
	});

	test("cfd_run holds the lock only around the session extraction, never the CFD solve", () => {
		const source = require("node:fs").readFileSync("src/mcp/server.ts", "utf-8");
		const cfd = source.slice(source.indexOf("const cfdHandlers ="), source.indexOf('"vsp_add_wing"'));
		const extraction = cfd.indexOf("withVSPLock(() => extractAirfoilFromWing");
		const solve = cfd.indexOf("cfdHandlers.run(args, context)");
		expect(extraction).toBeGreaterThan(-1);
		expect(solve).toBeGreaterThan(extraction);
		expect(cfd).toContain("extractAirfoilFromWing(componentId, station, undefined, signal), signal)");
	});
	test("a cancelled public extraction never inspects or launches OpenVSP", async () => {
		const { extractAirfoilFromWing } = await import("../../integrations/openvsp/service");
		const controller = new AbortController(); controller.abort(new Error("cancelled extraction"));
		await expect(extractAirfoilFromWing("wing", 0.4, undefined, controller.signal)).rejects.toThrow("cancelled extraction");
	});
});

describe("overlapping VSP session handlers (F1)", () => {
	test("vsp_list_components dispatched during a slow vsp_create_model sees the created model", async () => {
		// Fire the create (its bridge call sleeps 500ms) and immediately follow
		// with a list — overlapping handlers on the same session state.
		const createP = client.callTool({
			name: "execute_tool",
			arguments: { tool_name: "vsp_create_model", arguments: { name: "Race Wing" } },
		});
		await Bun.sleep(30); // let the create enter its slow bridge call
		const listP = client.callTool({
			name: "execute_tool",
			arguments: { tool_name: "vsp_list_components", arguments: {} },
		});
		const [create, list] = await Promise.all([createP, listP]);

		if (create.isError || list.isError) {
			console.error("SERVER STDERR:\n", serverStderr.join(""));
			console.error("CREATE:", JSON.stringify(create));
			console.error("LIST:", JSON.stringify(list));
		}
		expect(create.isError).not.toBe(true);
		expect(firstTextContent(create.content)).toContain("Race Wing");

		// The list must have waited for the create: the in-memory model was set
		// before the list's handler ran (without the session chain this reads
		// null and answers "No model loaded").
		expect(list.isError).not.toBe(true);
		expect(firstTextContent(list.content)).toContain("Race Wing");
	}, 20000);
});
