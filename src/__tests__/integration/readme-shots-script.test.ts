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

function run3dPlan(): { code: number | null; stdout: string; stderr: string } {
	const result = Bun.spawnSync(["bash", SCRIPT_PATH, "--plan-3d"], {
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
	// Word-boundary anchor so `publish()` does not match inside
	// `rollback_publish()`.
	return script.match(new RegExp(`(?<![A-Za-z0-9_])${fn}\\(\\)\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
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
		.filter((n) => n.startsWith("a-"))
		.sort();
}

describe("README screenshot harness contract", () => {
	test("--plan-layout lists the real-terminal size and interaction matrix without side effects", () => {
		const before = screenshotDirState();
		const result = Bun.spawnSync(["bash", SCRIPT_PATH, "--plan-layout"], {
			cwd: ROOT,
			stdout: "pipe",
			stderr: "pipe",
			timeout: 5_000,
		});
		expect(result.exitCode).toBe(0);
		expect(result.stderr.toString()).toBe("");
		const shots = result.stdout.toString().trim().split("\n");
		expect(new Set(shots).size).toBe(84);
		for (const size of ["160x50", "120x40", "100x30", "80x24"]) {
			for (const view of ["airfoils", "analysis", "design", "vsp", "vsp-details", "cfd", "vault", "chat", "chat-main-page", "chat-details", "chat-providers", "git", "cfd-edit", "cfd-last", "help", "help-page", "guide", "commands", "learn-reader", "learn-image", "learn-equation"]) {
				expect(shots).toContain(`${size}-${view}.png`);
			}
		}
		expect(screenshotDirState()).toBe(before);
	});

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
		expect(dispatchIdx).toBeLessThan(script.indexOf("hl.dsp.exec_cmd"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("grim -g"));
	});

	test("--plan-3d lists exactly the VSP and CFD screenshots", () => {
		const { code, stdout, stderr } = run3dPlan();
		expect(stderr).toBe("");
		expect(code).toBe(0);
		expect(stdout.trim().split("\n").filter(Boolean).sort()).toEqual([
			"cfd-field-streamlines-glyphs.png",
			"vsp-3d-solid.png",
		]);
	});

	test("--plan-3d is a pure branch that runs before any side-effecting code", () => {
		const script = scriptSource();
		// Anchor on the REAL dispatch branch (an executable `--plan-3d)` branch,
		// not the word "--plan-3d" in the header comment).
		const dispatch = script.match(/--plan-3d\)\s*([\s\S]*?);;/);
		expect(dispatch).not.toBeNull();
		const planBranch = dispatch?.[1] ?? "";
		const dispatchIdx = dispatch?.index ?? -1;

		expect(planBranch).toContain("printf");
		expect(planBranch).toContain("exit 0");
		expect(planBranch).not.toMatch(/mktemp|mkdir|hyprctl|grim|kitty|kitten|mkdtemp/);

		// The dispatch that owns --plan-3d sits above every mkdir/mktemp/
		// hyprctl/grim statement, so --plan-3d can never reach one before
		// exiting.
		expect(dispatchIdx).toBeGreaterThanOrEqual(0);
		expect(dispatchIdx).toBeLessThan(script.indexOf("mktemp"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("mkdir"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("hl.dsp.exec_cmd"));
		expect(dispatchIdx).toBeLessThan(script.indexOf("grim -g"));
	});

	test("--3d selects the VSP+CFD subset without exiting", () => {
		const script = scriptSource();
		const branch = script.match(/--3d\)\s*([\s\S]*?);;/)?.[1] ?? "";
		expect(branch).toContain("THREE_D_SCREENSHOTS");
		expect(branch).toContain("CAPTURE_MODE=3d");
		expect(branch).not.toContain("exit");
		// The selection branch also sits above every side-effecting statement.
		const idx = script.indexOf("--3d)");
		expect(idx).toBeGreaterThanOrEqual(0);
		expect(idx).toBeLessThan(script.indexOf("mktemp"));
		expect(idx).toBeLessThan(script.indexOf("mkdir"));
		expect(idx).toBeLessThan(script.indexOf("hyprctl"));
	});

	test("--check is non-mutating and covers every dependency the capture needs", () => {
		const script = scriptSource();
		expect(script).toContain("--check");

		const checkFn = bodyOf("check_prereqs", script);
		expect(checkFn).not.toBe("");
		expect(checkFn).toContain("command -v");
		// Probes only: no captures, no directories, no repo writes, and no
		// launching/controlling dispatches — the lone dispatch call is the
		// non-mutating no_op API probe.
		expect(checkFn).not.toMatch(
			/grim -g|grim -o|mktemp|mkdir|kitten @|hl\.dsp\.exec_cmd|hl\.dsp\.focus|hl\.dsp\.window/,
		);
		// The capture's own prerequisites, each probed.
		for (const tool of ["hyprctl", "kitty", "kitten", "grim", "jq", "xfoil", "bun", "xprop"]) {
			expect(checkFn, `missing probe for ${tool}`).toContain(tool);
		}
		expect(checkFn).toMatch(/foamRun/); // OpenFOAM solver used by the CFD scenario
		// The XFOIL VPLO path needs an interrogatable X11/XWayland display.
		expect(checkFn).toContain("DISPLAY");
		expect(checkFn).toMatch(/xprop -root/);
		// The capture needs the Hyprland Lua dispatch API (string dispatchers
		// are gone since 0.54) — probed with the non-mutating no_op dispatcher.
		expect(checkFn).toMatch(/hl\.dsp\.no_op\(\)/);
		// The OpenVSP import preflight is write-resistant: no bytecode cache,
		// no user HOME/cache writes, nothing created by --check.
		expect(checkFn).toMatch(/PYTHONDONTWRITEBYTECODE=1/);
		expect(checkFn).toMatch(/-B -c "import openvsp"/);
		expect(checkFn).toMatch(/HOME=\/nonexistent/);
	});

	test("probes the OpenVSP module the bridge imports (openvsp), not the retired vsp import", () => {
		const checkFn = bodyOf("check_prereqs", scriptSource());
		// The active bridge (src/integrations/openvsp/service.ts) imports
		// `openvsp as vsp`; the probe must target that module.
		expect(checkFn).toContain("import openvsp");
		expect(checkFn).not.toContain("import vsp");
	});

	test("OpenVSP GUI absence is optional — the capture renders through the Python API", () => {
		const checkFn = bodyOf("check_prereqs", scriptSource());
		// The scripted VSP screenshot never launches the standalone GUI: it
		// drives TUI demo creation through the Python API + the in-TUI solid
		// renderer. A missing `vsp` binary is reported optional, never counted
		// as a missing prerequisite.
		expect(checkFn).toContain("vsp");
		expect(checkFn).toContain("optional");
		expect(checkFn).not.toMatch(/MISSING: OpenVSP GUI/);
	});

	test("OpenVSP probe resolves the bridge's interpreter and library path, write-resistant", () => {
		const script = scriptSource();
		const checkFn = bodyOf("check_prereqs", script);
		const rp = bodyOf("resolve_python", script);
		const rl = bodyOf("resolve_library_path", script);
		// libcminpack lives under the ORIGINAL home's ~/.local/lib — resolved
		// before any HOME isolation, with inherited LD_LIBRARY_PATH preserved.
		expect(rl).not.toBe("");
		expect(rl).toMatch(/\.local\/lib/);
		expect(rl).toMatch(/LD_LIBRARY_PATH/);
		// Compatible-interpreter semantics: AEROTUI_PYTHON override, else the
		// python3 the app's system branch would resolve.
		expect(rp).not.toBe("");
		expect(rp).toMatch(/AEROTUI_PYTHON/);
		expect(rp).toMatch(/command -v python3/);
		// The probe passes the resolved path to the interpreter.
		expect(checkFn).toMatch(/LD_LIBRARY_PATH="\$\(resolve_library_path\)"/);
		// Still write-resistant: no bytecode cache, no user HOME/cache writes.
		expect(checkFn).toMatch(/PYTHONDONTWRITEBYTECODE=1/);
		expect(checkFn).toMatch(/HOME=\/nonexistent/);
		expect(checkFn).toMatch(/-B -c "import openvsp"/);
	});

	test("--check aggregates missing prerequisites with zero side effects", () => {
		const bash = Bun.which("bash");
		expect(bash).toBeTruthy();

		const iso = mkdtempSync(join(tmpdir(), "readme-shots-check-"));
		try {
			const repoBefore = screenshotDirState();
			const rootsBefore = captureRoots();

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

			// No repo image or capture root was created by --check (window creation
			// is pinned statically: check-mode never dispatches or RC-controls).
			expect(screenshotDirState()).toEqual(repoBefore);
			expect(captureRoots()).toEqual(rootsBefore);
			expect(existsSync(join(iso, "shots"))).toBe(false);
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

	test("app child inherits the resolved dependency library path while state stays isolated", () => {
		const boot = bodyOf("boot_app", scriptSource());
		expect(boot).not.toBe("");
		// The OpenVSP bridge needs libcminpack from the ORIGINAL home's
		// ~/.local/lib — resolved before isolation and carried into the child
		// via LD_LIBRARY_PATH (inherited path preserved).
		expect(boot).toMatch(/\.local\/lib/);
		expect(boot).toContain("LD_LIBRARY_PATH");
		// Every AeroTUI data path stays under the isolated CAPTURE_ROOT.
		expect(boot).toContain("HOME=${CAPTURE_ROOT}/home");
		expect(boot).toContain("XDG_CONFIG_HOME=${CAPTURE_ROOT}/config");
		expect(boot).toContain("AEROTUI_HOME=${CAPTURE_ROOT}/data");
		expect(boot).toContain("AEROTUI_VAULT=${CAPTURE_ROOT}/vault");
		expect(boot).toContain("AEROTUI_OUTPUT_DIR=${CAPTURE_ROOT}/output");
		expect(boot).toContain("TMPDIR=${CAPTURE_ROOT}/t");
		// The one-character subdir must not be the legacy longer "tmp" (the
		// substring check alone can't tell "/t" from "/tmp").
		expect(boot).not.toContain("TMPDIR=${CAPTURE_ROOT}/tmp");
	});

	test("capture window is forced fully opaque in kitty and Hyprland", () => {
		const script = scriptSource();
		const boot = bodyOf("boot_app", script);
		expect(boot).not.toBe("");
		// The kitty invocation is the single dsp_exec line of boot_app — the
		// comment block above it must never satisfy the override requirement.
		const kittyLine = boot.split("\n").find((l) => l.includes(" kitty ")) ?? "";
		expect(kittyLine).toContain(" kitty ");
		expect(kittyLine).toContain("--class");
		// Screenshots must not inherit the user's translucent background: the
		// capture-owned kitty is pinned opaque with an explicit CLI override
		// on the invocation itself (comments alone don't count).
		expect(kittyLine).toContain("-o background_opacity=1.0");

		// Omarchy applies compositor opacity after kitty renders. Hyprland applies
		// invocation-scoped exec rules after ordinary rules, so override active,
		// inactive, and fullscreen alpha on this capture-owned process only.
		expect(kittyLine).toMatch(
			/\[[^\]]*opacity 1 override 1 override 1 override[^\]]*\] kitty /,
		);
	});

	test("capture root template + temp subdir keep XFOIL LOAD paths inside the command budget", () => {
		const script = scriptSource();
		// Short root template + one-character temp subdir: stock XFOIL's LOAD
		// reads the filename into a fixed CHARACTER*64 buffer (XFOIL.INC), so
		// the wrapper's generated `LOAD <tmpdir>/xfoil_airfoil_<pid>_<epoch>_<seq>.dat`
		// command must stay short — with the legacy long root the path
		// truncated, the load failed, and the polar came back empty ("No
		// converged polar points"). mktemp's minimum is three X's: six random
		// characters would overflow the 64-char filename budget once pids reach
		// six digits (measured: a-XXXXXX → 65 chars, load fails).
		expect(script).toContain('mktemp -d "$ROOT_BASE/a-XXX"');
		expect(script).not.toContain("aerotui-shots-XXXXXX");
		expect(script).toMatch(/mkdir -p [\s\S]*"\$CAPTURE_ROOT\/t"/);
		expect(script).not.toContain('${CAPTURE_ROOT}/tmp');
		expect(bodyOf("boot_app", script)).toContain("TMPDIR=${CAPTURE_ROOT}/t");
		expect(bodyOf("boot_app", script)).not.toContain("TMPDIR=${CAPTURE_ROOT}/tmp");

		// Pure worst-case calculation (no runtime magic): the approved parent,
		// the template result, the one-char temp subdir, and the uniqueTmp()
		// filename with 7-digit pid_max, 13-digit ms epoch, and the capture's
		// single-run 1-digit sequence.
		const fileName = (root: string) =>
			`/tmp/opencode/${root}/t/xfoil_airfoil_${"9".repeat(7)}_${"9".repeat(13)}_0.dat`;
		const short = fileName("a-XXX");
		const legacy = fileName("aerotui-shots-XXXXXX");
		// The whole LOAD line stays within the 80-byte line budget...
		expect(`LOAD ${short}`.length).toBeLessThanOrEqual(80);
		// ...and the filename itself fits XFOIL's 64-char FNAME buffer.
		expect(short.length).toBeLessThanOrEqual(64);
		// The prescribed longer template would already overflow the buffer.
		expect(fileName("a-XXXXXX").length).toBeGreaterThan(64);
		// The legacy layout overflows both budgets — the reason for the change.
		expect(`LOAD ${legacy}`.length).toBeGreaterThan(80);
		expect(legacy.length).toBeGreaterThan(64);
	});

	test("captures only the target window geometry and stages PNGs before publishing", () => {
		const script = scriptSource();
		expect(script).toContain("grim -g");
		expect(script).not.toContain("grim -o");

		// Validation happens before publication inside the capture flow.
		const cap = bodyOf("run_capture", script);
		expect(cap).not.toBe("");
		expect(cap.indexOf("validate_stage")).toBeGreaterThanOrEqual(0);
		expect(cap.indexOf("validate_stage")).toBeLessThan(cap.indexOf("acquire_publish_lock"));
		expect(cap.indexOf("acquire_publish_lock")).toBeLessThan(cap.indexOf("publish"));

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

		// Current tab keys in the full scenario: Analysis 2, Design 3 (the VSP 4
		// and CFD 5 flows live in their extracted helpers, pinned by their own
		// tests below).
		for (const key of ["2", "3"]) {
			expect(scn, `missing send "${key}"`).toContain(`send "${key}"`);
		}

		// Polar → VPLO: XFOIL polar generated, in-TUI panels on Analysis (key 2),
		// then the Shift+P graphics window. Completion is polled on BOTH the
		// transient status and a durable UI marker.
		expect(scn).toContain('send "p"');
		expect(scn).toContain("Polar complete");
		expect(scn).toContain("CL_max:"); // durable: Analysis tab polar info panel
		expect(scn).toContain('send "P"');
		expect(scn).toContain("wait_xfoil_window");
		expect(scn).toContain("shoot_xfoil analysis-vplo-overlay");
		expect(scn.indexOf('send "3"')).toBeLessThan(scn.indexOf('send "p"'));
		expect(scn.indexOf('send "p"')).toBeLessThan(scn.indexOf('send "P"'));

		// The owned XFOIL window is closed right after its shot, then the VSP and
		// CFD helpers run in order — the full scenario's tail.
		expect(scn.indexOf("shoot_xfoil analysis-vplo-overlay")).toBeLessThan(
			scn.indexOf("close_owned_xfoil"),
		);
		expect(scn.indexOf("close_owned_xfoil")).toBeLessThan(scn.indexOf("capture_vsp"));
		expect(scn.indexOf("capture_vsp")).toBeLessThan(scn.indexOf("capture_cfd"));
	});

	test("capture_vsp drives demo creation then the 3D solid view", () => {
		const vsp = bodyOf("capture_vsp", scriptSource());
		expect(vsp).not.toBe("");
		// VSP (key 4): create view → focus main panel → create the default demo,
		// then the 3D solid view. Durable completion marker: the wireframe view
		// header ("model geometry").
		expect(vsp).toContain('send "4"');
		expect(vsp).toContain('send "c"');
		expect(vsp).toContain('send "l"');
		expect(vsp).toContain("model geometry");
		expect(vsp.indexOf('send "4"')).toBeLessThan(vsp.indexOf('send "c"'));
		expect(vsp.indexOf('send "c"')).toBeLessThan(vsp.indexOf("shoot vsp-3d-solid"));
		// No CFD steps leak into the VSP helper.
		expect(vsp).not.toContain('send "5"');
		expect(vsp).not.toContain('send "r"');
	});

	test("capture_cfd solves then cycles flow, streamlines, and glyphs", () => {
		const cfd = bodyOf("capture_cfd", scriptSource());
		expect(cfd).not.toBe("");
		// CFD (key 5): solve the isolated case, then flow (volume) view →
		// streamlines → glyphs. Durable completion marker: "L/D = ".
		expect(cfd).toContain('send "5"');
		expect(cfd).toContain('send "r"');
		expect(cfd).toContain("CFD done");
		expect(cfd).toContain("L/D = "); // durable: results panel
		expect(cfd).toContain('send "f"');
		expect(cfd).toContain('send "s"');
		expect(cfd).toContain('send "g"');
		expect(cfd.indexOf('send "5"')).toBeLessThan(cfd.indexOf('send "r"'));
		expect(cfd.indexOf('send "r"')).toBeLessThan(
			cfd.indexOf("shoot cfd-field-streamlines-glyphs"),
		);
		// The CFD wait stays well below Task 7's 900s outer timeout.
		expect(cfd).toMatch(/AEROTUI_CFD_DEADLINE:-480/);
		// No VSP steps leak into the CFD helper.
		expect(cfd).not.toContain('send "4"');
		expect(cfd).not.toContain('send "c"');
	});

	test("selective scenario drives only the VSP and CFD views", () => {
		const scn = bodyOf("scenario_3d", scriptSource());
		expect(scn).not.toBe("");
		// The selective path first gates the documented first-run session
		// restore (src/tui/session.ts FIRST_RUN_SESSION → App.tsx restores
		// NACA 2412) on the durable rendered marker, BEFORE any VSP work.
		const waitIdx = scn.indexOf('wait_for_text "NACA 2412"');
		expect(waitIdx).toBeGreaterThanOrEqual(0);
		expect(waitIdx).toBeLessThan(scn.indexOf("capture_vsp"));
		// The readiness gate is bounded and fails the run with a named error.
		expect(scn).toMatch(
			/wait_for_text "NACA 2412" \d+ \|\| \{ echo "default airfoil did not restore" >&2; return 1; \}/,
		);
		// Then exactly the two extracted helpers, in order — no keys, search,
		// analysis, or shots of its own.
		expect(scn.indexOf("capture_vsp")).toBeLessThan(scn.indexOf("capture_cfd"));
		expect(scn).not.toMatch(/send |shoot /);
		// No Airfoils, Design, polar, native XFOIL, or other screenshot
		// basename — the full scenario's steps stay out of the selective path.
		for (const forbidden of [
			"airfoils-browser-kitty",
			"command-mode-palette",
			"help-overlay-navigation",
			"design-gdes-preview",
			"analysis-polar-panels",
			"analysis-vplo-overlay",
			"Search airfoils...",
			"naca 2412",
			'send "3"',
			'send "p"',
			'send "P"',
			"wait_xfoil_window",
			"close_owned_xfoil",
		]) {
			expect(scn, `scenario_3d must not contain ${forbidden}`).not.toContain(forbidden);
		}
	});

	test("scenario synchronizes selection and polar setup on rendered markers", () => {
		const scn = bodyOf("scenario", scriptSource());
		expect(scn).not.toBe("");

		// The airfoil-search flow, scoped to the region between the search key
		// and the first shot, so every order assertion is executable within the
		// actual sequence — not mere substring presence somewhere in the file.
		const start = scn.indexOf('send "/"');
		const end =
			scn.indexOf("shoot airfoils-browser-kitty") +
			"shoot airfoils-browser-kitty".length;
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const flow = scn.slice(start, end);

		// Search entry: '/' opens the search, a targeted bounded delay lets the
		// input mount, and a Backspace (DEL 0x7f) clears the '/' that the
		// mounting input can retain as its value — only then does the rendered
		// placeholder ("Search airfoils...") prove the input is both mounted AND
		// empty before the query is typed. Chars sent before the input mounts
		// fall through to category/tab keys instead of the query.
		expect(flow.indexOf('send "/"')).toBeLessThan(flow.indexOf("sleep 0.5"));
		expect(flow.indexOf("sleep 0.5")).toBeLessThan(
			flow.indexOf("send $'\\x7f'"),
		);
		expect(flow.indexOf("send $'\\x7f'")).toBeLessThan(
			flow.indexOf('wait_for_text "Search airfoils..."'),
		);
		expect(flow.indexOf('wait_for_text "Search airfoils..."')).toBeLessThan(
			flow.indexOf('send "naca 2412"'),
		);
		// The readiness failure message names the combined mount+clear gate.
		expect(scn).toContain('echo "search input did not become ready" >&2');
		expect(scn).not.toContain('search input did not open');

		// The full query must land in the input (lower-case echo — the raw typed
		// bytes), and the exact upper-case result must render before Enter/select:
		// the lower-case echo alone can never satisfy the upper-case marker.
		expect(flow.indexOf('send "naca 2412"')).toBeLessThan(
			flow.indexOf('wait_for_text "naca 2412"'),
		);
		expect(flow.indexOf('wait_for_text "naca 2412"')).toBeLessThan(
			flow.indexOf('wait_for_text "NACA 2412"'),
		);
		expect(flow.indexOf('wait_for_text "NACA 2412"')).toBeLessThan(
			flow.indexOf("send $'\\r'"),
		);

		// After Enter: the committed selection stays visible (locked browser row
		// with its exact source badge) and the search is cleared — both durable,
		// both verified before the first shot.
		expect(flow.indexOf("send $'\\r'")).toBeLessThan(
			flow.indexOf('wait_for_text "◆ NACA 2412 [naca]"'),
		);
		expect(flow.indexOf('wait_for_text "◆ NACA 2412 [naca]"')).toBeLessThan(
			flow.indexOf('wait_for_text "/ to search..."'),
		);
		expect(flow.indexOf('wait_for_text "/ to search..."')).toBeLessThan(
			flow.indexOf("shoot airfoils-browser-kitty"),
		);

		// Bounded reliable alpha range + XFOIL engine, each confirmed by its
		// exact status text before the polar key is sent.
		expect(scn).toContain('send ":set alpha -2 12 1"');
		expect(scn).toContain('wait_for_text "Alpha: -2 to 12 (step 1)"');
		expect(scn).toContain('send ":xfoil"');
		expect(scn).toContain('wait_for_text "Engine = xfoil"');
		expect(scn.indexOf('send ":set alpha -2 12 1"')).toBeLessThan(
			scn.indexOf('wait_for_text "Alpha: -2 to 12 (step 1)"'),
		);
		expect(scn.indexOf('wait_for_text "Alpha: -2 to 12 (step 1)"')).toBeLessThan(
			scn.indexOf('send ":xfoil"'),
		);
		expect(scn.indexOf('send ":xfoil"')).toBeLessThan(
			scn.indexOf('wait_for_text "Engine = xfoil"'),
		);
		expect(scn.indexOf('wait_for_text "Engine = xfoil"')).toBeLessThan(
			scn.indexOf('send "p"'),
		);
	});

	test("scenario failure dumps isolated TUI text and app stderr before cleanup", () => {
		const script = scriptSource();
		const ds = bodyOf("dump_screen", script);
		expect(ds).not.toBe("");
		// Bounded read-only dump of the ISOLATED capture state: the app window's
		// current text over the capture's own kitty socket, then the app stderr.
		expect(ds).toMatch(/timeout \d+s kitten @ --to "unix:\$\{SOCK/);
		expect(ds).toMatch(/get-text/);
		expect(ds).toMatch(/tail_app_log/);
		// Only isolated capture state — no desktop or repo commands.
		expect(ds).not.toMatch(/hyprctl|grim|mkdir|mktemp/);
		// The failure path calls it exactly once, before returning; cleanup (the
		// EXIT trap) runs after, so the dump survives. Anchored on the exact
		// dispatch name so the substring inside `run_scenario` can never satisfy
		// it.
		const rc = bodyOf("run_capture", script);
		expect(rc).toMatch(/(?<![A-Za-z0-9_])run_scenario \|\| \{[^\n]*layout_shot failure; dump_screen; return 1; \}/);
		expect(script.match(/dump_screen/g)?.length).toBe(2);
	});

	test("capture avoids fullscreen and drives Hyprland through the Lua dispatch API", () => {
		const script = scriptSource();
		// No fullscreen dispatch: the VPLO window would be occluded under a
		// fullscreen Kitty. Framing comes from the fixed float geometry +
		// the uniform-dimension stage gate.
		expect(script).not.toMatch(/dispatch fullscreen/);
		expect(script).not.toMatch(/window\.fullscreen/);

		// Hyprland ≥0.54 dispatches through Lua; the old string forms are gone.
		expect(script).toMatch(/hl\.dsp\.exec_cmd\(/);
		expect(script).toMatch(/hl\.dsp\.focus\(\{ workspace = /);
		expect(script).toMatch(/hl\.dsp\.focus\(\{ window = w \}\)/);
		expect(script).toMatch(/hl\.dsp\.window\.close\(\{ window = w \}\)/);
		expect(script).not.toMatch(/dispatch workspace "/);
		expect(script).not.toMatch(/dispatch exec /);
		expect(script).not.toMatch(/dispatch focuswindow/);
		expect(script).not.toMatch(/dispatch closewindow/);
	});

	test("scopes the XFOIL window to this capture workspace, run, and process identity", () => {
		const script = scriptSource();
		// Discovery: xfoil-class window on THIS workspace whose pid descends
		// from our TUI process — rejected otherwise.
		const xw = bodyOf("xfoil_window_pid", script);
		expect(xw).not.toBe("");
		expect(xw).toMatch(/\.workspace\.id == \$w/);
		expect(xw).toMatch(/ascii_downcase\) == "xfoil"/);
		expect(xw).toMatch(/is_descendant/);

		// Recorded identity: exact pid + process start time.
		expect(script).toMatch(/XFOIL_START="\$\(proc_starttime/);
		expect(script).toMatch(/proc_starttime\(\)/);

		// Capture revalidates ownership + identity immediately before
		// focus/geometry — unrelated or recycled XFOIL windows are refused.
		const sx = bodyOf("shoot_xfoil", script);
		expect(sx).not.toBe("");
		expect(sx).toMatch(/proc_starttime "\$pid"\)" = "\$start"/);
		expect(sx).toMatch(/is_descendant "\$pid"/);
		expect(sx).toMatch(/window_address "\$pid"/);
		expect(sx).toMatch(/hl\.dsp\.focus\(\{ window = w \}\)/);
		expect(sx).toMatch(/grim -g/);

		// The owned window is closed by its revalidated identity, by address.
		const cx = bodyOf("close_owned_xfoil", script);
		expect(cx).not.toBe("");
		expect(cx).toMatch(/proc_starttime "\$XFOIL_PID"\)" = "\$XFOIL_START"/);
		expect(cx).toMatch(/hl\.dsp\.window\.close\(\{ window = w \}\)/);
		expect(cx).toMatch(/window_address "\$XFOIL_PID"/);
	});

	test("cleanup closes only windows and processes owned by this invocation", () => {
		const script = scriptSource();
		// No blanket "close everything created after boot" behavior.
		expect(script).not.toContain("SNAPSHOT_PIDS");
		expect(script).not.toMatch(/pgrep -f/);

		// The dedicated kitty identity is invocation-unique (class + socket).
		expect(script).toContain('CLASS="aerotui-shots-$$"');
		expect(script).toMatch(/close-window/);
		expect(script).toMatch(/window_address\(\)/);

		// The app root pid is captured WITH its start time; cleanup verifies the
		// pid still has this run's identity before any pid-based signal or close.
		expect(script).toMatch(/BUN_START="\$\(proc_starttime/);
		const cl = bodyOf("cleanup", script);
		expect(cl).not.toBe("");
		expect(cl.indexOf("proc_starttime \"\$BUN_PID\"")).toBeLessThan(cl.indexOf("kill_tree"));
		expect(cl).toMatch(/close_owned_xfoil/);

		// The app tree (bun dev + bridges + solve shell) dies by descent, not name.
		expect(script).toMatch(/kill_tree/);
	});

	test("publication uses an atomic lock token, symlink-safe backup, and exact temps", () => {
		const script = scriptSource();
		expect(script).toMatch(/acquire_publish_lock\(\)/);
		expect(script).toMatch(/release_publish_lock\(\)/);
		expect(script).toContain("LOCK_PATH");
		expect(script).toContain("LOCK_TOKEN");
		// No mkdir+pid-file lock: it left an unowned pid-less window between
		// mkdir and the pid write that a SIGKILL could strand forever.
		expect(script).not.toContain("LOCK_PID");

		// The lock is per-destination-directory and taken only after validation
		// (pinned above in the run_capture ordering test).
		const ap = bodyOf("acquire_publish_lock", script);
		expect(ap).not.toBe("");
		expect(ap).not.toContain("mkdir");
		// Atomic symlink token: the lock appears with its full owner payload in
		// one ln -s step — no intermediate unowned state.
		expect(ap).toMatch(/ln -s/);
		expect(ap).toMatch(/lock_owner_alive/); // live same-identity owner check
		// Stale ownership is reclaimed only after the token is rechecked
		// immediately before removing the symlink (never delete a replaced lock).
		expect(ap).toMatch(/readlink "\$LOCK_PATH"/);
		expect(ap).toMatch(/rm -f -- "\$LOCK_PATH"/);
		// Regular-file/directory collisions fail safely; nothing is ever
		// recursively deleted.
		expect(ap).toMatch(/not a symlink/);
		expect(ap).toMatch(/refusing to remove/);
		expect(ap).not.toMatch(/rm -rf/);

		// Exact-owner release: removed only when the current token is exactly
		// this invocation's token.
		const rl = bodyOf("release_publish_lock", script);
		expect(rl).not.toBe("");
		expect(rl).toMatch(/readlink "\$LOCK_PATH"/);
		expect(rl).toMatch(/= "\$LOCK_TOKEN"/);
		expect(rl).toMatch(/rm -f -- "\$LOCK_PATH"/);

		// Owner liveness is proven by process identity (start time), not just
		// kill -0 — a reused pid must not block or reclaim.
		const oa = bodyOf("lock_owner_alive", script);
		expect(oa).not.toBe("");
		expect(oa).toMatch(/proc_starttime "\$pid"/);
		// The token embeds the pid and this run's recorded process start time.
		expect(script).toMatch(/LOCK_TOKEN="\$\$:\$\(proc_starttime \$\$\)"/);

		// Invocation-unique temp paths, tracked exactly — no shared glob cleanup.
		const pub = bodyOf("publish", script);
		expect(pub).toMatch(/\.readme-shots-\$\$-/);
		expect(pub).toMatch(/TMP_FILES\+=/);

		// Symlink originals are preserved with cp -a; restore removes the
		// destination first, then re-copies from backup.
		const bk = bodyOf("backup_destinations", script);
		expect(bk).toMatch(/cp -a/);
		const rb = bodyOf("rollback_publish", script);
		expect(rb).toMatch(/rm -f -- "\$DEST_DIR\/\$shot"/);
		expect(rb).toMatch(/cp -a/);
		expect(rb).toMatch(/TMP_FILES/);
		expect(rb).not.toMatch(/readme-shots-\*\.tmp/); // no shared glob removal
	});

	test("validation, backup, and publish all operate on the active SCREENSHOTS manifest", () => {
		const script = scriptSource();

		// The full README set is declared ONCE as FULL_SCREENSHOTS and matches
		// the README; the VSP+CFD subset lives in THREE_D_SCREENSHOTS.
		const fullMatch = script.match(/FULL_SCREENSHOTS=\(\s*([\s\S]*?)\n\)/);
		expect(fullMatch).not.toBeNull();
		const fullNames = (fullMatch?.[1] ?? "")
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean)
			.sort();
		expect(fullNames).toEqual(readmeScreenshots());

		const threeDMatch = script.match(/THREE_D_SCREENSHOTS=\(\s*([\s\S]*?)\n\)/);
		expect(threeDMatch).not.toBeNull();
		const threeDNames = (threeDMatch?.[1] ?? "")
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean)
			.sort();
		expect(threeDNames).toEqual(["cfd-field-streamlines-glyphs.png", "vsp-3d-solid.png"]);
		for (const name of threeDNames) {
			expect(fullNames).toContain(name);
		}

		// The active manifest defaults to the full set; --3d swaps in the subset.
		expect(script).toContain('SCREENSHOTS=("${FULL_SCREENSHOTS[@]}")');
		expect(script).toContain("CAPTURE_MODE=full");

		// Every stage that touches the destination iterates the ACTIVE manifest
		// — never a hardcoded copy of the full set — so a selective run backs
		// up, publishes, and rolls back only its own shots and leaves every
		// unselected destination file untouched.
		for (const fn of ["validate_stage", "backup_destinations", "publish", "rollback_publish"]) {
			const body = bodyOf(fn, script);
			expect(body, `${fn} must iterate the active manifest`).toMatch(/\$\{SCREENSHOTS\[@\]\}/);
			expect(body, `${fn} must not hardcode the full set`).not.toContain(
				"airfoils-browser-kitty",
			);
		}
	});

	test("usage documents --3d and --plan-3d", () => {
		const usage = bodyOf("usage", scriptSource());
		expect(usage).not.toBe("");
		expect(usage).toContain("--plan-3d");
		expect(usage).toContain("--3d");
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
