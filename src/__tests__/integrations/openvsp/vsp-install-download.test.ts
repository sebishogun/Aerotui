/**
 * Remaining VSP installer findings:
 *
 * 1. installViaDownload must be fully async + abortable (bounded curl/unzip/cp
 *    through the shared tree-killing runner, streamed progress, exact exit
 *    checks, partial-state cleanup that never deletes a PRIOR valid install).
 * 2. Linux VSPTab target="all" must chain the official GUI install into the
 *    Python API install, not return after the GUI only.
 *
 * Fake curl/unzip/cp fixtures only — no network, no files outside temp.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VSPInstaller, type PlatformInfo, type InstallProgress } from "../../../integrations/openvsp/installer";

let root = "";
let restore: (() => void) | null = null;

function writeExec(name: string, body: string): void {
	const p = join(root, name);
	writeFileSync(p, body);
	chmodSync(p, 0o755);
}

function installFixture(files: Record<string, string>): void {
	for (const [name, body] of Object.entries(files)) writeExec(name, body);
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

const SLOW_CURL = `#!/bin/sh
sleep 0.3
touch "$3"
printf '25%% 50%% 100%%\\r\\n' >&2
exit 0
`;

const SLOW_UNZIP = `#!/bin/sh
sleep 0.2
mkdir -p "$4/OpenVSP-3.46.0-Linux"
touch "$4/OpenVSP-3.46.0-Linux/vsp" "$4/OpenVSP-3.46.0-Linux/vspaero"
exit 0
`;

const SLOW_CP = `#!/bin/sh
sleep 0.2
for arg in "$@"; do last=$arg; done
mkdir -p "$last"
touch "$last/vsp" "$last/vspaero"
exit 0
`;

const FAIL_CP = `#!/bin/sh
exit 1
`;

// Extracts the payload WITHOUT the vsp binary — the staged payload fails its
// pre-swap verification, so the prior install is never touched.
const UNZIP_NO_VSP = `#!/bin/sh
mkdir -p "$4/OpenVSP-3.46.0-Linux"
exit 0
`;

const FAST_UNZIP = `#!/bin/sh
mkdir -p "$4/OpenVSP-3.46.0-Linux"
touch "$4/OpenVSP-3.46.0-Linux/vsp" "$4/OpenVSP-3.46.0-Linux/vspaero"
exit 0
`;

const FAST_CP = `#!/bin/sh
for arg in "$@"; do last=$arg; done
mkdir -p "$last"
touch "$last/vsp" "$last/vspaero"
exit 0
`;

const FAST_CURL = `#!/bin/sh
touch "$3"
printf '100%%\\n' >&2
exit 0
`;

const FAKE_PLATFORM: PlatformInfo = {
	os: "linux",
	arch: "x64",
	distro: "debian",
	packageManager: "apt",
	aurHelper: "none",
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-download-"));
});

afterEach(() => {
	restore?.();
	restore = null;
	rmSync(root, { recursive: true, force: true });
});

function makeInstaller(extra: Record<string, unknown> = {}): VSPInstaller {
	return new VSPInstaller({
		platform: FAKE_PLATFORM,
		installDir: join(root, "install"),
		tempDir: join(root, "dl"),
		...extra,
	});
}

describe("installViaDownload (async, abortable, safe cleanup)", () => {
	test("event-loop progress during slow download/unzip/copy; complete install", async () => {
		installFixture({ curl: SLOW_CURL, unzip: SLOW_UNZIP, cp: SLOW_CP });
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (p: InstallProgress) => progress.push(p) });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const started = Date.now();
		const lines: string[] = [];
		const ok = await installer.installViaDownload((l) => lines.push(l));
		expect(timerFiredAt - started).toBeLessThan(150);
		expect(ok).toBe(true);
		expect(lines.some((l) => l.includes("Downloading from"))).toBe(true);
		const steps = progress.map((p) => p.step) as string[];
		for (const step of ["downloading", "extracting", "installing", "configuring", "verifying", "complete"]) {
			expect(steps, `step ${step}`).toContain(step);
		}
		expect(existsSync(join(root, "install", "vsp"))).toBe(true);
	}, 10000);

	test("abort kills the download tree (grandchildren) and stops later steps", async () => {
		const pidfile = join(root, "curl.pid");
		installFixture({
			curl: `#!/bin/sh\nsleep 30 & echo $! > "${pidfile}"\nwait\n`,
			unzip: FAST_UNZIP,
			cp: FAST_CP,
		});
		const installer = makeInstaller();
		const pending = installer.installViaDownload();
		await Bun.sleep(150);
		installer.abort();
		const ok = await pending;
		expect(ok).toBe(false);
		await Bun.sleep(100);
		const pid = Number(require("node:fs").readFileSync(pidfile, "utf-8").trim());
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		expect(alive).toBe(false); // grandchild killed with the tree
		// Later steps never ran: nothing was extracted or installed.
		expect(existsSync(join(root, "dl", "OpenVSP-3.46.0-Linux"))).toBe(false);
		expect(existsSync(join(root, "install", "vsp"))).toBe(false);
	}, 15000);

	test("failure cleans partial state but never deletes a prior valid install", async () => {
		// Staged payload fails verification (no vsp) -> the swap never happens.
		installFixture({ curl: FAST_CURL, unzip: UNZIP_NO_VSP, cp: FAIL_CP });
		const installDir = join(root, "install");
		mkdirSync(installDir, { recursive: true });
		writeFileSync(join(installDir, "sentinel.bin"), "prior install");
		const binDir = join(root, "bin");
		mkdirSync(binDir, { recursive: true });
		writeFileSync(join(binDir, "vsp"), "old-link-target");
		const installer = makeInstaller();
		const ok = await installer.installViaDownload();
		expect(ok).toBe(false);
		// Prior installation + pre-existing bin file preserved byte-for-byte.
		expect(require("node:fs").readFileSync(join(installDir, "sentinel.bin"), "utf-8")).toBe(
			"prior install",
		);
		expect(require("node:fs").readFileSync(join(binDir, "vsp"), "utf-8")).toBe("old-link-target");
		// Partial archive/stage/backup state cleaned.
		expect(existsSync(join(root, "dl", "OpenVSP-3.46.0-Linux.zip"))).toBe(false);
		const leftovers = require("node:fs").readdirSync(root);
		expect(leftovers.some((n: string) => n.startsWith(".aerotui-vsp-stage-"))).toBe(false);
		expect(leftovers.some((n: string) => n.startsWith(".aerotui-vsp-backup-"))).toBe(false);
	}, 10000);

	test("a post-swap failure rolls the whole swap back (byte-for-byte restore)", async () => {
		installFixture({ curl: FAST_CURL, unzip: FAST_UNZIP, cp: FAIL_CP });
		const installDir = join(root, "install");
		mkdirSync(installDir, { recursive: true });
		writeFileSync(join(installDir, "sentinel.bin"), "prior install");
		const binDir = join(root, "bin");
		mkdirSync(binDir, { recursive: true });
		writeFileSync(join(binDir, "vsp"), "old-link-target");
		// A FILE named bin in the INSTALL parent's sibling position is impossible
		// (binDir already exists) — instead make the LINK step fail by making
		// binDir's parent unwritable? Simpler deterministic failure: pre-create
		// the swapped-in "vsp" as a DIRECTORY in installDir so the post-swap link
		// symlink/copy still works... Use the final-verify failure instead: the
		// staged payload passes, but a FAKE unzip that DELETES installDir's vsp
		// after the swap is not possible with argv fakes. So: make the binDir
		// itself a FILE so the link creation throws.
		rmSync(binDir, { recursive: true, force: true });
		writeFileSync(binDir, "not a directory");
		const installer = makeInstaller();
		const ok = await installer.installViaDownload();
		expect(ok).toBe(false);
		// The prior install was restored byte-for-byte; the stray file survives.
		expect(require("node:fs").readFileSync(join(installDir, "sentinel.bin"), "utf-8")).toBe(
			"prior install",
		);
		expect(require("node:fs").readFileSync(binDir, "utf-8")).toBe("not a directory");
		const leftovers = require("node:fs").readdirSync(root);
		expect(leftovers.some((n: string) => n.startsWith(".aerotui-vsp-stage-"))).toBe(false);
		expect(leftovers.some((n: string) => n.startsWith(".aerotui-vsp-backup-"))).toBe(false);
	}, 10000);

	test("failure removes an install dir THIS run created (no prior install)", async () => {
		installFixture({ curl: FAST_CURL, unzip: UNZIP_NO_VSP, cp: FAIL_CP });
		const installer = makeInstaller();
		const ok = await installer.installViaDownload();
		expect(ok).toBe(false);
		expect(existsSync(join(root, "install"))).toBe(false);
	}, 10000);

	test("hostile install dir paths never reach a shell (argv form, no injection)", async () => {
		const pwnMarker = join(root, "pwned");
		process.env.MARKER_FILE = pwnMarker;
		try {
			installFixture({ curl: FAST_CURL, unzip: FAST_UNZIP, cp: FAIL_CP });
			const hostile = join(root, "ins $(touch $MARKER_FILE) `id`;tall 'quoted'");
			const installer = new VSPInstaller({
				platform: FAKE_PLATFORM,
				installDir: hostile,
				tempDir: join(root, "dl $(echo hi);x"),
			});
			const ok = await installer.installViaDownload();
			expect(ok).toBe(true); // hostile names are literals, install works
			expect(existsSync(join(hostile, "vsp"))).toBe(true);
			expect(existsSync(pwnMarker)).toBe(false); // nothing was shell-interpolated
		} finally {
			delete process.env.MARKER_FILE;
		}
	}, 10000);

	test("no spawnSync in any VSPTab-reachable installer method", () => {
		const source = require("node:fs").readFileSync(
			"src/integrations/openvsp/installer.ts",
			"utf-8",
		);
		const clsStart = source.indexOf("export class VSPInstaller");
		const clsEnd = source.indexOf("static checkInstallation", clsStart);
		const cls = source.slice(clsStart, clsEnd);
		expect(cls).not.toContain("spawnSync(");
	});
});

describe("VSPTab Linux target=all", () => {
	test("handleInstall chains GUI -> Python API for 'all' and preserves the other targets", () => {
		const source = require("node:fs").readFileSync("src/tui/tabs/VSPTab.tsx", "utf-8");
		const h = source.slice(source.indexOf("const handleInstall = async"));
		// GUI-only and python-only are isolated branches.
		expect(h).toContain('target !== "python"');
		// "all" on Linux awaits the official GUI install, then runs the Python flow.
		expect(h).toContain("await runOfficialInstall()");
		expect(h).toContain('target === "all"');
		expect(h).toContain("await installPythonTarget()");
		// runOfficialInstall reports its outcome so the chain can decide.
		const roi = source.slice(source.indexOf("const runOfficialInstall = "));
		expect(roi).toMatch(/Promise<boolean>/);
	});
});