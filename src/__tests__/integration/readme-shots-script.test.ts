import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const SCRIPT_PATH = join(ROOT, "scripts", "e2e", "readme-shots.sh");

function scriptSource(): string {
	return readFileSync(SCRIPT_PATH, "utf8");
}

/** Unique screenshot basenames referenced by the README, sorted. */
function readmeScreenshots(): string[] {
	const readme = readFileSync(join(ROOT, "README.md"), "utf8");
	const names = [...readme.matchAll(
		/docs\/assets\/screenshots\/([A-Za-z0-9._-]+\.png)/g,
	)].map((match) => match[1]);
	return [...new Set(names)].sort();
}

function runPlan(): { code: number | null; stdout: string; stderr: string } {
	const result = Bun.spawnSync(["bash", SCRIPT_PATH, "--plan"], {
		cwd: ROOT,
		stdout: "pipe",
		stderr: "pipe",
		timeout: 5_000,
	});
	return {
		code: result.exitCode,
		stdout: result.stdout.toString(),
		stderr: result.stderr.toString(),
	};
}

function bodyOf(fn: string, script: string): string {
	return script.match(new RegExp(`${fn}\\(\\)\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
}

describe("README screenshot harness contract", () => {
	test("--plan lists every README screenshot exactly once and nothing else", () => {
		const expected = readmeScreenshots();
		expect(expected.length).toBeGreaterThan(0);

		const { code, stdout, stderr } = runPlan();
		expect(stderr).toBe("");
		expect(code).toBe(0);
		const planned = stdout.trim().split("\n").filter(Boolean).sort();
		expect(planned).toEqual(expected);
	});

	test("--plan is a pure branch that runs before any side-effecting code", () => {
		const script = scriptSource();
		const planBranch = script.match(/--plan\)\s*([\s\S]*?);;/)?.[1] ?? "";
		expect(planBranch).toContain("printf");
		expect(planBranch).not.toMatch(/mktemp|mkdir|hyprctl|grim|kitty|kitten|mkdtemp/);

		// The dispatch that owns --plan sits above every mkdir/mktemp/hyprctl/grim
		// statement in the file, so --plan can never reach one before exiting.
		expect(script.indexOf("--plan")).toBeGreaterThanOrEqual(0);
		expect(script.indexOf("--plan")).toBeLessThan(script.indexOf("mktemp"));
		expect(script.indexOf("--plan")).toBeLessThan(script.indexOf("mkdir"));
		expect(script.indexOf("--plan")).toBeLessThan(script.indexOf("hyprctl"));
		expect(script.indexOf("--plan")).toBeLessThan(script.indexOf("grim -g"));
	});

	test("--check is non-mutating and covers every dependency the capture needs", () => {
		const script = scriptSource();
		expect(script).toContain("--check");

		const checkFn = bodyOf("check_prereqs", script);
		expect(checkFn).not.toBe("");
		expect(checkFn).toContain("command -v");
		// Probes only: no captures, no directories, no repo writes.
		expect(checkFn).not.toMatch(/grim -g|grim -o|mktemp|mkdir/);
		// The capture's own prerequisites, each probed.
		for (const tool of ["hyprctl", "kitty", "kitten", "grim", "jq", "xfoil", "bun"]) {
			expect(checkFn, `missing probe for ${tool}`).toContain(tool);
		}
		expect(checkFn).toMatch(/foamRun/); // OpenFOAM solver used by the CFD scenario
	});

	test("isolates all app state under one unique capture root", () => {
		const script = scriptSource();
		for (const varName of [
			"CAPTURE_ROOT",
			"STAGE",
			"AEROTUI_HOME",
			"AEROTUI_VAULT",
			"AEROTUI_OUTPUT_DIR",
			"XDG_CONFIG_HOME",
			"TMPDIR",
		]) {
			expect(script, `missing ${varName}`).toContain(varName);
		}
		// The dedicated child env is passed to the app/CLI children, not read.
		expect(script).toContain("HOME=${CAPTURE_ROOT}/home");
		expect(script).toContain('STAGE="$CAPTURE_ROOT/stage"');
		expect(script).toContain("bun run dev");
		expect(script).toContain("exec env");
	});

	test("captures only the target window geometry and stages PNGs before publishing", () => {
		const script = scriptSource();
		expect(script).toContain("grim -g");
		expect(script).not.toContain("grim -o");

		// Validation happens before publication inside the capture flow.
		const cap = bodyOf("run_capture", script);
		expect(cap).not.toBe("");
		expect(cap.indexOf("validate_stage")).toBeGreaterThanOrEqual(0);
		expect(cap.indexOf("validate_stage")).toBeLessThan(cap.indexOf("publish"));

		// Publication is failure-safe: backup, rollback, success only at the end.
		expect(script).toMatch(/backup_destinations\(\)/);
		expect(script).toMatch(/rollback_publish\(\)/);
		expect(script).toContain("PUBLISHED");
	});

	test("drives the current tab keys: Airfoils 1, Analysis 2, Design 3, VSP 4, CFD 5", () => {
		const script = scriptSource();
		for (const key of ["2", "3", "4", "5"]) {
			expect(script, `missing send "${key}"`).toContain(`send "${key}"`);
		}
		// Scenario markers for the full README set (palette, help, VPLO window).
		expect(script).toContain("command-mode-palette");
		expect(script).toContain("help-overlay-navigation");
		expect(script).toContain("analysis-vplo-overlay");
	});

	test("never touches the real user session state", () => {
		const script = scriptSource();
		expect(script).not.toContain("$HOME/.aerotui");
		expect(script).not.toContain("$HOME/.local/share/aerotui");
		expect(script).not.toContain("~/.aerotui");
		expect(script).not.toContain("aerotui-vsp-session.vsp3");
		expect(script).not.toContain("unix:/tmp/");
		expect(script).not.toContain("/tmp/shots-");
		// No stale scenario remnants: no fixed-case load, no retired CFD key.
		expect(script).not.toContain(":foam");
		expect(script).not.toContain('send "8"');
	});
});