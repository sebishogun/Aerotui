/**
 * Finding 5 — VSPScriptBridge must never sync-probe at import/construction:
 * vspscript is resolved LAZILY via bounded resolveCommandPathAsync (shared
 * in-flight probe); constructing the bridge (VSPTab render path) spawns zero
 * commands. Importing VSPTab spawns zero commands.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VSPScriptBridge } from "../../../integrations/openvsp/script-bridge";

let root = "";
let restore: (() => void) | null = null;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-bridge-"));
});

afterEach(() => {
	restore?.();
	restore = null;
	rmSync(root, { recursive: true, force: true });
});

function installFixture(files: Record<string, string>): void {
	for (const [name, body] of Object.entries(files)) {
		const p = join(root, name);
		writeFileSync(p, body);
		chmodSync(p, 0o755);
	}
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();
	const oldPath = process.env.PATH;
	process.env.PATH = `${root}:${whichDir}`;
	restore = () => {
		process.env.PATH = oldPath;
	};
}

const SLOW_WHICH = `#!/bin/sh
sleep 0.2
echo "probe" >> "$FAKE_WHICH_COUNT"
exec /usr/bin/which "$@"
`;

describe("VSPScriptBridge lazy resolution", () => {
	test("construction spawns nothing even with a slow `which` on PATH", () => {
		installFixture({ which: SLOW_WHICH });
		const started = Date.now();
		new VSPScriptBridge();
		expect(Date.now() - started).toBeLessThan(50);
	}, 5000);

	test("resolveVspscript is async (event loop free) and finds a fake vspscript", async () => {
		installFixture({ which: SLOW_WHICH, vspscript: "#!/bin/sh\nexit 0\n" });
		const bridge = new VSPScriptBridge();
		expect(bridge.isAvailable()).toBe(false); // unresolved yet — no probe at construction
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const path = await bridge.resolveVspscript();
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(path).toBe(join(root, "vspscript"));
		expect(bridge.isAvailable()).toBe(true);
	}, 5000);

	test("concurrent resolvers share ONE in-flight probe", async () => {
		const counter = join(root, "count");
		installFixture({ which: SLOW_WHICH, vspscript: "#!/bin/sh\nexit 0\n" });
		process.env.FAKE_WHICH_COUNT = counter;
		const bridge = new VSPScriptBridge();
		const [a, b] = await Promise.all([bridge.resolveVspscript(), bridge.resolveVspscript()]);
		expect(a).toBe(join(root, "vspscript"));
		expect(b).toBe(join(root, "vspscript"));
		const lines = require("node:fs").readFileSync(counter, "utf-8").trim().split("\n").filter(Boolean);
		expect(lines).toHaveLength(1); // one probe for both callers
		delete process.env.FAKE_WHICH_COUNT;
	}, 5000);

	test("executeScript runs the resolved binary with the success heuristic", async () => {
		installFixture({
			vspscript: `#!/bin/sh\necho "Wing created successfully"\nexit 1\n`,
		});
		const bridge = new VSPScriptBridge({ vspscriptPath: join(root, "vspscript") });
		const result = await bridge.executeScript("void main() { Print(\"x\"); }");
		expect(result.success).toBe(true); // vspscript exit-code variance handled by output scan
		expect(result.output).toContain("created");
	}, 5000);

	test("a missing vspscript reports not found without throwing", async () => {
		const bridge = new VSPScriptBridge();
		const result = await bridge.executeScript("void main() {}");
		expect(result.success).toBe(false);
		expect(result.error).toContain("not found");
	}, 5000);

	test("no sync spawn machinery in the bridge; VSPTab imports it safely", () => {
		const bridgeSource = require("node:fs").readFileSync(
			"src/integrations/openvsp/script-bridge.ts",
			"utf-8",
		);
		expect(bridgeSource).not.toContain("spawnSync");
		expect(bridgeSource).not.toContain('from "node:child_process"');
		expect(bridgeSource).toContain("resolveCommandPathAsync");
		const tabSource = require("node:fs").readFileSync("src/tui/tabs/VSPTab.tsx", "utf-8");
		const ctor = bridgeSource.slice(
			bridgeSource.indexOf("constructor(opts"),
			bridgeSource.indexOf("Resolve vspscript lazily"),
		);
		expect(ctor).not.toContain("spawn(");
		expect(tabSource).toContain("checkVspscriptForSetup()");
		expect(tabSource).toContain("await bridge.resolveVspscript()");
	});
});
