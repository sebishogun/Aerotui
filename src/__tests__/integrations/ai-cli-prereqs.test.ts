/**
 * F1 reuse — AI CLI prerequisite + detection checks go through the shared
 * cross-platform command-existence helper (`resolveCommandPath`), so detection
 * honors the RUNTIME PATH (a fake binary added to PATH at runtime is found,
 * unlike Bun.which which only sees Bun's startup PATH) and never hard-codes
 * `which` shell logic.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isBunAvailable, isNpmAvailable, getPrerequisites } from "../../integrations/ai-cli/installer";
import { checkTool } from "../../integrations/ai-cli/checker";
import { commandExists } from "../../integrations/deps/package-manager";

let restorePath: (() => void) | null = null;

/**
 * Prepend a fake-bin dir to a PATH that contains ONLY the platform finder
 * (`which`, symlinked into a fresh empty dir) plus the fakes. Deterministic on
 * any host: the real bun/npm/opencode are NOT visible — only the fakes we drop
 * in are — because the empty dir holds exactly one entry.
 */
function restrictPathTo(files: Record<string, string>): string {
	const binDir = mkdtempSync(join(tmpdir(), "fake-bin-"));
	for (const [name, body] of Object.entries(files)) {
		const p = join(binDir, name);
		writeFileSync(p, body);
		chmodSync(p, 0o755);
	}
	const finderDir = mkdtempSync(join(tmpdir(), "finder-only-"));
	try {
		const whichPath = execSync("which which", { encoding: "utf-8" }).trim();
		if (process.platform !== "win32") symlinkSync(whichPath, join(finderDir, "which"));
	} catch {
		/* no symlink — PATH falls back to the fake dir alone */
	}
	const oldPath = process.env.PATH;
	process.env.PATH = `${binDir}:${finderDir}`;
	restorePath = () => {
		process.env.PATH = oldPath;
		rmSync(binDir, { recursive: true, force: true });
		rmSync(finderDir, { recursive: true, force: true });
	};
	return binDir;
}

afterEach(() => {
	restorePath?.();
	restorePath = null;
});

describe("AI CLI prerequisites via the shared command-existence helper", () => {
	test("isBunAvailable follows a restricted runtime PATH (fake bun present, npm absent)", async () => {
		restrictPathTo({ bun: "#!/bin/sh\nexit 0\n" });
		expect(await isBunAvailable()).toBe(true);
		expect(await isNpmAvailable()).toBe(false);
	});

	test("isNpmAvailable finds a fake npm on a restricted runtime PATH", async () => {
		restrictPathTo({ npm: "#!/bin/sh\nexit 0\n" });
		expect(await isNpmAvailable()).toBe(true);
		expect(await isBunAvailable()).toBe(false);
	});

	test("getPrerequisites reports exactly the missing prereq", async () => {
		restrictPathTo({ bun: "#!/bin/sh\nexit 0\n" });
		const opencode = await getPrerequisites("opencode");
		expect(opencode).toEqual({ ready: true, missing: [] });
		const claude = await getPrerequisites("claude-code");
		expect(claude.ready).toBe(false);
		expect(claude.missing).toEqual(["npm"]);
	});

	test("checkTool detection goes through the shared helper (fake agent on runtime PATH)", async () => {
		restrictPathTo({
			opencode: `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "opencode v1.2.3"; exit 0; fi\nexit 0\n`,
		});
		const status = await checkTool("opencode");
		expect(status.installed).toBe(true);
		expect(status.version).toBe("1.2.3");
		expect(status.path).toBe(join(process.env.PATH!.split(":")[0]!, "opencode"));
	});

	test("commandExists (deps) shares the helper: runtime PATH decides, not startup PATH", () => {
		restrictPathTo({ bun: "#!/bin/sh\nexit 0\n" });
		expect(commandExists("bun")).toBe(true);
		expect(commandExists("definitely-not-a-real-command-xyz")).toBe(false);
	});
});