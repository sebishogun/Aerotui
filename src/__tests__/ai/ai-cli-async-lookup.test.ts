/**
 * The remaining synchronous AI-CLI lookups must go async:
 *
 * - `whichCommand`/`checkTool` (provider detection + per-message
 *   `isInstalled`) and the installer's `isBunAvailable`/`isNpmAvailable`
 *   (prerequisites) currently call the spawnSync-based `resolveCommandPath` —
 *   a blocking `which`/`where` on the TUI's event loop.
 * - They must await `resolveCommandPathAsync` (same platform/runtime-PATH
 *   semantics, bounded Bun.spawn, killed+reaped on timeout).
 *
 * Regressions use a slow fake `which` ON PATH (sleeps 200ms): a sync lookup
 * holds the event loop until it finishes, so a 20ms timer can only fire right
 * at the end; an async lookup lets it fire early.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkTool } from "../../integrations/ai-cli/checker";
import { isBunAvailable, getPrerequisites } from "../../integrations/ai-cli/installer";
import { resolveCommandPathAsync } from "../../core/paths";

let root = "";
let restorePath: (() => void) | null = null;
let cleanup: (() => void) | null = null;

function installFixture(files: Record<string, string>): void {
	root = mkdtempSync(join(tmpdir(), "ai-async-lookup-"));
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
	restorePath = () => {
		process.env.PATH = oldPath;
	};
	cleanup = () => rmSync(root, { recursive: true, force: true });
}

const SLOW_WHICH = `#!/bin/sh
sleep 0.2
exec /usr/bin/which "$@"
`;

const FAKE_OPencode = `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "opencode v1.2.3"
  exit 0
fi
exit 0
`;

const FAKE_BUN = `#!/bin/sh
exit 0
`;

afterEach(() => {
	restorePath?.();
	restorePath = null;
	cleanup?.();
	cleanup = null;
});

describe("AI-CLI lookups are async (slow fake which)", () => {
	test("checkTool provider detection does not block the event loop", async () => {
		installFixture({ which: SLOW_WHICH, opencode: FAKE_OPencode });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const started = Date.now();
		const status = await checkTool("opencode");
		const resolvedAt = Date.now();
		expect(status.installed).toBe(true);
		expect(status.version).toBe("1.2.3");
		expect(timerFiredAt).toBeGreaterThan(0);
		// The 20ms timer fired LONG before the lookup finished (~200ms of slow
		// which) — a sync resolver would hold the loop until the very end.
		expect(resolvedAt - timerFiredAt).toBeGreaterThan(100);
		expect(resolvedAt - started).toBeGreaterThanOrEqual(150);
	}, 5000);

	test("isBunAvailable (installer prerequisites) does not block the event loop", async () => {
		installFixture({ which: SLOW_WHICH, bun: FAKE_BUN });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const started = Date.now();
		const ok = await isBunAvailable();
		const resolvedAt = Date.now();
		expect(ok).toBe(true);
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(resolvedAt - timerFiredAt).toBeGreaterThan(100);
		expect(resolvedAt - started).toBeGreaterThanOrEqual(150);
	}, 5000);

	test("getPrerequisites resolves nonblocking on the same path", async () => {
		installFixture({ which: SLOW_WHICH, bun: FAKE_BUN });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const started = Date.now();
		const prereqs = await getPrerequisites("opencode");
		const resolvedAt = Date.now();
		expect(prereqs).toEqual({ ready: true, missing: [] });
		expect(resolvedAt - timerFiredAt).toBeGreaterThan(100);
		expect(resolvedAt - started).toBeGreaterThanOrEqual(150);
	}, 5000);
});

describe("AI-CLI resolver timeout reaps", () => {
	test("a hung `which` is killed and reaped at the resolver bound", async () => {
		const pidfile = join(mkdtempSync(join(tmpdir(), "ai-hang-")), "which.pid");
		installFixture({
			which: `#!/bin/sh\necho $$ > ${pidfile}\nexec sleep 30\n`,
		});
		const started = Date.now();
		const found = await resolveCommandPathAsync("docker");
		// The hung which hit the 5s bound and was killed — nothing found.
		expect(found).toBeNull();
		expect(Date.now() - started).toBeGreaterThanOrEqual(4500);
		const pid = Number(require("node:fs").readFileSync(pidfile, "utf-8").trim());
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		expect(alive).toBe(false); // reaped, not a zombie
	}, 15000);
});

describe("no sync resolver on AI-CLI call paths", () => {
	const SYNC_IMPORT = 'import { resolveCommandPath } from "../../core/paths"';

	test("checker and installer use the async resolver, never the sync one", () => {
		const { readFileSync } = require("node:fs") as typeof import("node:fs");
		for (const file of [
			"src/integrations/ai-cli/checker.ts",
			"src/integrations/ai-cli/installer.ts",
		]) {
			const source = readFileSync(file, "utf-8");
			expect(source).toContain("resolveCommandPathAsync");
			expect(source).not.toContain(SYNC_IMPORT);
		}
	});

	test("no file under src/integrations/ai-cli imports the sync resolver", () => {
		const { readdirSync, readFileSync } = require("node:fs") as typeof import("node:fs");
		const { join: pjoin } = require("node:path") as typeof import("node:path");
		const walk = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
				e.isDirectory() ? walk(pjoin(dir, e.name)) : [pjoin(dir, e.name)],
			);
		for (const file of walk("src/integrations/ai-cli").filter((f) => f.endsWith(".ts"))) {
			expect(readFileSync(file, "utf-8"), file).not.toContain(SYNC_IMPORT);
		}
	});

	test("the sync resolver remains only for CLI/doctor consumers (deps package-manager)", () => {
		const source = require("node:fs").readFileSync(
			"src/integrations/deps/package-manager.ts",
			"utf-8",
		);
		expect(source).toContain("return resolveCommandPath(cmd) !== null;");
	});
});