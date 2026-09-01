/**
 * F7 — the model palette must see mid-session auth changes: each explicit
 * palette open refreshes the agent's model list, and a stale earlier refresh
 * (a previous open's slow fetch) must not overwrite a newer one.
 *
 * Uses a controllable fake `opencode` binary (mode + model-list files) — the
 * models API's spawn is real.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { clearModelCache, listAgentModels } from "../../integrations/ai-cli/models";

let root = "";
let restoreEnv: (() => void) | null = null;

const V1 = "anthropic/claude-sonnet-4\n";
const V2 = "anthropic/claude-sonnet-4\ngoogle/gemini-2.5-pro\n";

function installFakeOpenCode(): void {
	root = mkdtempSync(join(tmpdir(), "fake-opencode-models-"));
	const bin = join(root, "opencode");
	writeFileSync(
		bin,
		`#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "opencode v9.9.9"
  exit 0
fi
# Snapshot the invocation's state AT START (mode + list), then act on it — a
# slow invocation must report the list it saw when it began, not the list that
# a later invocation may have overwritten.
mode=$(cat "$FAKE_OP_MODE" 2>/dev/null)
list=$(cat "$FAKE_OP_MODELS")
if [ "$mode" = "slow" ]; then
  sleep 0.5
fi
printf '%s\\n' "$list"
exit 0
`,
	);
	chmodSync(bin, 0o755);
	writeFileSync(join(root, "mode"), "fast");
	writeFileSync(join(root, "models"), V1);
	const oldPath = process.env.PATH;
	const oldHome = process.env.HOME;
	process.env.PATH = `${root}:${oldPath ?? ""}`;
	process.env.HOME = root;
	process.env.FAKE_OP_MODE = join(root, "mode");
	process.env.FAKE_OP_MODELS = join(root, "models");
	restoreEnv = () => {
		process.env.PATH = oldPath;
		process.env.HOME = oldHome;
		if (process.env.FAKE_OP_MODE) delete process.env.FAKE_OP_MODE;
		if (process.env.FAKE_OP_MODELS) delete process.env.FAKE_OP_MODELS;
		rmSync(root, { recursive: true, force: true });
	};
	clearModelCache();
}

afterEach(() => {
	restoreEnv?.();
	restoreEnv = null;
	clearModelCache();
});

describe("model palette refresh semantics", () => {
	test("an explicit refresh sees models added mid-session (e.g. after auth)", async () => {
		installFakeOpenCode();
		const before = await listAgentModels("opencode");
		expect(before.map((m) => m.id)).toEqual(["anthropic/claude-sonnet-4"]);

		// The user authenticated a new provider mid-session.
		writeFileSync(join(root, "models"), V2);
		const after = await listAgentModels("opencode", { refresh: true });
		expect(after.map((m) => m.id)).toEqual([
			"anthropic/claude-sonnet-4",
			"google/gemini-2.5-pro",
		]);
	});

	test("a plain (non-refresh) call serves the cached list", async () => {
		installFakeOpenCode();
		await listAgentModels("opencode");
		writeFileSync(join(root, "models"), V2);
		// No refresh flag → still the cached snapshot.
		const cached = await listAgentModels("opencode");
		expect(cached.map((m) => m.id)).toEqual(["anthropic/claude-sonnet-4"]);
	});

	test("a stale in-flight refresh cannot overwrite a newer refresh (open/close race)", async () => {
		installFakeOpenCode();
		// Palette open #1: slow fetch of the OLD list.
		writeFileSync(join(root, "mode"), "slow");
		writeFileSync(join(root, "models"), V1);
		const first = listAgentModels("opencode", { refresh: true });

		// Palette closes and reopens while #1 is still running: a FAST refresh
		// of the NEW list.
		await Bun.sleep(80);
		writeFileSync(join(root, "mode"), "fast");
		writeFileSync(join(root, "models"), V2);
		const second = await listAgentModels("opencode", { refresh: true });
		expect(second.map((m) => m.id)).toContain("google/gemini-2.5-pro");

		// The stale #1 lands late — it must NOT clobber the cache.
		const stale = await first;
		expect(stale.map((m) => m.id)).toEqual(["anthropic/claude-sonnet-4"]);
		const now = await listAgentModels("opencode");
		expect(now.map((m) => m.id)).toEqual([
			"anthropic/claude-sonnet-4",
			"google/gemini-2.5-pro",
		]);
	}, 10000);

	test("the palette requests a refresh on every open", () => {
		const source = require("node:fs").readFileSync("src/tui/components/ModelPalette.tsx", "utf-8");
		expect(source).toContain("listAgentModels(props.tool, { refresh: true })");
	});
});