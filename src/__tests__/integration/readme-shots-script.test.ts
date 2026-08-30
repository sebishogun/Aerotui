import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const SCRIPT_PATH = join(ROOT, "scripts", "e2e", "readme-shots.sh");
const SCREENSHOT_DIR = join(ROOT, "docs", "assets", "screenshots");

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

/** Body of a function definition, up to its first line-starting closing brace. */
function bodyOf(fn: string, script: string): string {
	return script.match(new RegExp(`${fn}\\(\\)\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
}

/** Screenshot dir state (name:size:mtime) — detects any repo image change. */
function screenshotDirState(): string {
	return readdirSync(SCREENSHOT_DIR)
		.sort()
		.map((f) => {
			const st = statSync(join(SCREENSHOT_DIR, f));
			return `${f}:${st.size}:${st.mtimeMs}`;
		})
		.join("\n");
}

/** Capture roots currently present under the default shots base. */
function captureRoots(): string[] {
	return readdirSync(tmpdir())
		.filter((n) => n.startsWith("aerotui-shots-"))
		.sort();
}

/** Read-only snapshot of open window classes; null when Hyprland is unavailable. */
function windowClasses(): string | null {
	const hyprctl = Bun.which("hyprctl");
	if (!hyprctl) return null;
	const result = Bun.spawnSync([hyprctl, "clients", "-j"], {
		timeout: 5_000,
		stdout: "pipe",
		stderr: "pipe",
	});
	if (result.exitCode !== 0) return null;
	try {
		const clients = JSON.parse(result.stdout.toString()) as Array<{ class?: string }>;
		return clients
			.map((c) => c.class ?? "")
			.sort()
			.join("\n");
	} catch {
		return null;
	}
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
		// Anchor on the REAL dispatch branch (an executable `--plan)` branch, not
		// the word "--plan" in the header comment).
		const dispatch = script.match(/--plan\)\s*([\s\S]*?);;/);
		expect(dispatch).not.toBeNull();
		const planBranch = dispatch?.[1] ?? "";
		const dispatchIdx = dispatch?.index ?? -1;

		expect(planBranch).toContain("printf");
		expect(planBranch).not.toMatch(/mktemp|mkdir|hyprctl|grim|kitty|kitten|mkdtemp/);

		// The dispatch that owns --plan sits above every mkdir/mktemp/hyprctl/grim
		// statement in the file, so --plan can never reach one before exiting.
		expect(dispatchIdx).toBeGreaterThanOrEqual(0);
		expect(dispatchIdx).toBeLessThan(script.indexOf("mktemp"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("mkdir"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("hyprctl"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("grim -g"));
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
		for (const tool of ["hyprctl", "kitty", "kitten", "grim", "jq", "xfoil", "bun", "xprop"]) {
			expect(checkFn, `missing probe for ${tool}`).toContain(tool);
		}
		expect(checkFn).toMatch(/foamRun/); // OpenFOAM solver used by the CFD scenario
		// The XFOIL VPLO path needs an interrogatable X11/XWayland display.
		expect(checkFn).toContain("DISPLAY");
		expect(checkFn).toMatch(/xprop -root/);
	});

	test("--check aggregates missing prerequisites with zero side effects", () => {
		const bash = Bun.which("bash");
		expect(bash).toBeTruthy();

		const iso = mkdtempSync(join(tmpdir(), "readme-shots-check-"));
		try {
			const repoBefore = screenshotDirState();
			const rootsBefore = captureRoots();
			const classesBefore = windowClasses();

			const result = Bun.spawnSync([bash!, SCRIPT_PATH, "--check"], {
				cwd: ROOT,
				// Sanitized environment: nothing on PATH, isolated HOME, no DISPLAY.
				env: {
					PATH: "/nonexistent/bin",
					HOME: iso,
					XDG_CONFIG_HOME: join(iso, "config"),
					AEROTUI_HOME: join(iso, "data"),
					AEROTUI_SHOTS_ROOT: join(iso, "shots"),
				},
				stdout: "pipe",
				stderr: "pipe",
				timeout: 10_000,
			});

			// Every prerequisite is missing under the sanitized PATH → aggregated
			// nonzero failure with all of them reported (summary on stderr).
			expect(result.exitCode).not.toBe(0);
			const combined = `${result.stdout.toString()}\n${result.stderr.toString()}`;
			expect(combined).toContain("MISSING");
			expect(combined).toContain("missing prerequisites");
			expect(combined).toContain("X11 display");

			// No repo image, capture root, or window was created by --check.
			expect(screenshotDirState()).toEqual(repoBefore);
			expect(captureRoots()).toEqual(rootsBefore);
			expect(existsSync(join(iso, "shots"))).toBe(false);
			const classesAfter = windowClasses();
			if (classesBefore !== null) {
				expect(classesAfter).toEqual(classesBefore);
			}
		} finally {
			rmSync(iso, { recursive: true, force: true });
		}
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

	test("stage validation enforces uniform TUI framing before publication", () => {
		const script = scriptSource();
		const vp = bodyOf("validate_png", script);
		expect(vp).toContain("png_dimensions");

		const vs = bodyOf("validate_stage", script);
		expect(vs).not.toBe("");
		expect(vs).toContain("framing");
		expect(vs).toContain("analysis-vplo-overlay"); // standalone XFOIL window exempt
		expect(vs).toContain("png_dimensions");
		// Framing is a hard gate, not a warning.
		expect(vs).toMatch(/framing mismatch[\s\S]*return 1/);
	});

	test("scenario drives the current UI in the planned order", () => {
		const scn = bodyOf("scenario", scriptSource());
		expect(scn).not.toBe("");

		// Airfoils first: search-select NACA 2412, capture BEFORE any tab switch.
		expect(scn).toContain('send "/"');
		expect(scn).toContain("naca 2412");
		expect(scn.indexOf('send "/"')).toBeLessThan(scn.indexOf("shoot airfoils-browser-kitty"));
		expect(scn.indexOf("shoot airfoils-browser-kitty")).toBeLessThan(scn.indexOf('send "3"'));

		// Command palette (Ctrl+P) and Help ('?') — the current controls.
		expect(scn).toContain("$'\\x10'");
		expect(scn).toContain('send "?"');
		expect(scn).toContain("shoot command-mode-palette");
		expect(scn).toContain("shoot help-overlay-navigation");

		// Current tab keys: Analysis 2, Design 3, VSP 4, CFD 5.
		for (const key of ["2", "3", "4", "5"]) {
			expect(scn, `missing send "${key}"`).toContain(`send "${key}"`);
		}

		// Polar → VPLO: XFOIL polar generated, in-TUI panels on Analysis (key 2),
		// then the Shift+P graphics window.
		expect(scn).toContain('send "p"');
		expect(scn).toContain("Polar complete");
		expect(scn).toContain('send "P"');
		expect(scn).toContain("wait_xfoil_window");
		expect(scn).toContain("shoot_xfoil analysis-vplo-overlay");
		expect(scn.indexOf('send "3"')).toBeLessThan(scn.indexOf('send "p"'));
		expect(scn.indexOf('send "p"')).toBeLessThan(scn.indexOf('send "P"'));

		// VSP: create view → focus main → create demo → 3D solid capture.
		expect(scn).toContain('send "c"');
		expect(scn).toContain('send "l"');
		expect(scn.indexOf('send "4"')).toBeLessThan(scn.indexOf('send "c"'));
		expect(scn.indexOf('send "c"')).toBeLessThan(scn.indexOf("shoot vsp-3d-solid"));

		// CFD: solve → flow view → streamlines → glyphs → capture.
		expect(scn).toContain('send "r"');
		expect(scn).toContain("CFD done");
		expect(scn).toContain('send "f"');
		expect(scn).toContain('send "s"');
		expect(scn).toContain('send "g"');
		expect(scn.indexOf('send "5"')).toBeLessThan(scn.indexOf('send "r"'));
		expect(scn.indexOf('send "r"')).toBeLessThan(scn.indexOf("shoot cfd-field-streamlines-glyphs"));
	});

	test("cleanup closes only windows and processes owned by this invocation", () => {
		const script = scriptSource();
		// The previous blanket "close everything created after boot" behavior is gone.
		expect(script).not.toContain("SNAPSHOT_PIDS");
		expect(script).not.toMatch(/pgrep -f/);

		// The dedicated kitty is identified by this run's unique class + socket.
		expect(script).toContain('CLASS="aerotui-shots"');
		expect(script).toMatch(/close-window/);

		// The XFOIL window is closed by its exact recorded pid, proven to descend
		// from this run's TUI process.
		expect(script).toMatch(/XFOIL_PID/);
		expect(script).toMatch(/is_descendant\(/);
		expect(script).toMatch(/closewindow "pid:\$XFOIL_PID"/);

		// The app tree (bun dev + bridges + solve shell) dies by descent, not by name.
		expect(script).toMatch(/kill_tree/);
		expect(script).toMatch(/closewindow "pid:\$BUN_PID"/);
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