/**
 * Remaining VSP installer findings:
 *
 * 1. installViaDownload must be fully async + abortable (bounded curl/ar/bsdtar
 *    through the shared tree-killing runner, streamed progress, exact exit
 *    checks, partial-state cleanup that never deletes a PRIOR valid install).
 * 2. Downloaded payloads must pass a pinned SHA-256 check and every outer/inner
 *    archive member must pass path preflight before extraction.
 * 3. Linux VSPTab target="all" must chain the official GUI install into the
 *    Python API install, not return after the GUI only.
 *
 * Fake curl/ar/bsdtar fixtures only — no network, no files outside temp.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
	VSPInstaller,
	type DownloadInfo,
	type PlatformInfo,
	type InstallProgress,
} from "../../../integrations/openvsp/installer";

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

const DEB_BYTES = "!<arch>\nfixture\n";
const DEB_SHA256 = createHash("sha256").update(DEB_BYTES).digest("hex");
const TEST_DOWNLOAD_INFO: DownloadInfo = {
	url: "https://example.invalid/OpenVSP-test.deb",
	filename: "OpenVSP-test.deb",
	sha256: DEB_SHA256,
};

function curlFixture(delay = "", payload = "!<arch>\\nfixture\\n"): string {
	return `#!/bin/sh
out=
fail=0
location=0
proto=0
tls=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --fail) fail=1 ;;
    --location) location=1 ;;
    --proto)
      shift
      [ "\${1:-}" = "=https" ] || exit 65
      proto=1
      ;;
    --tlsv1.2) tls=1 ;;
    --output|-o)
      shift
      out="$1"
      ;;
  esac
  shift
done
[ -n "$out" ] && [ "$fail" = 1 ] && [ "$location" = 1 ] && [ "$proto" = 1 ] && [ "$tls" = 1 ] || exit 64
${delay}
printf '%b' '${payload}' > "$out"
printf '25%% 50%% 100%%\\r\\n' >&2
exit 0
`;
}

function arFixture(listCommand = "printf '%s\\n' debian-binary control.tar.gz data.tar.gz", marker = ""): string {
	return `#!/bin/sh
case "$1" in
  t)
    ${listCommand}
    ;;
  x)
    ${marker ? `touch "${marker}"` : ":"}
    printf '%s' 'tar fixture' > "$3"
    ;;
  *) exit 2 ;;
esac
`;
}

function bsdtarFixture(
	listCommand = "printf '%s\\n' ./opt/OpenVSP/vsp ./opt/OpenVSP/vspaero",
	options: {
		delay?: string;
		marker?: string;
		includeVsp?: boolean;
		verboseListCommand?: string;
		vspExitCode?: number;
		vspOutputBytes?: number;
	} = {},
): string {
	const {
		delay = "",
		marker = "",
		includeVsp = true,
		verboseListCommand = "printf '%s\\n' '-rwxr-xr-x 0 root root 1 Jan 1 00:00 ./opt/OpenVSP/vsp'",
		vspExitCode = 0,
		vspOutputBytes = 0,
	} = options;
	return `#!/bin/sh
case "$1" in
  -tf)
    ${delay}
    ${listCommand}
    ;;
  -tvf)
    ${verboseListCommand}
    ;;
  -xf)
    ${delay}
    ${marker ? `touch "${marker}"` : ":"}
    dest=
    while [ "$#" -gt 0 ]; do
      if [ "$1" = "-C" ]; then
        shift
        dest="$1"
      fi
      shift
    done
    [ -n "$dest" ] || exit 3
    mkdir -p "$dest/opt/OpenVSP"
    ${
				includeVsp
					? `printf '%s\\n' '#!/bin/sh' '${vspOutputBytes > 0 ? `dd if=/dev/zero bs=${vspOutputBytes} count=1 2>/dev/null` : ":"}' 'exit ${vspExitCode}' > "$dest/opt/OpenVSP/vsp"
    chmod +x "$dest/opt/OpenVSP/vsp"
    touch "$dest/opt/OpenVSP/vspaero"`
					: ":"
			}
    ;;
  *) exit 2 ;;
esac
`;
}

const SLOW_CURL = curlFixture("sleep 0.3");
const FAST_CURL = curlFixture();
const VALID_AR = arFixture();
const SLOW_BSDTAR = bsdtarFixture(undefined, { delay: "sleep 0.2" });
const FAST_BSDTAR = bsdtarFixture();
const BSDTAR_NO_VSP = bsdtarFixture(undefined, { includeVsp: false });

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
	const options = {
		platform: FAKE_PLATFORM,
		installDir: join(root, "install"),
		tempDir: join(root, "dl"),
		downloadInfo: TEST_DOWNLOAD_INFO,
		...extra,
	};
	return new VSPInstaller(options);
}

function seedPriorInstall(): void {
	const installDir = join(root, "install");
	mkdirSync(installDir, { recursive: true });
	writeFileSync(join(installDir, "sentinel.bin"), "prior install");
	const binDir = join(root, "bin");
	mkdirSync(binDir, { recursive: true });
	writeFileSync(join(binDir, "vsp"), "old-link-target");
}

function expectPriorInstallAndCleanWorkspace(): void {
	expect(require("node:fs").readFileSync(join(root, "install", "sentinel.bin"), "utf-8")).toBe(
		"prior install",
	);
	expect(require("node:fs").readFileSync(join(root, "bin", "vsp"), "utf-8")).toBe("old-link-target");
	const downloadParent = join(root, "dl");
	expect(existsSync(join(downloadParent, TEST_DOWNLOAD_INFO.filename))).toBe(false);
	const downloadLeftovers = existsSync(downloadParent) ? require("node:fs").readdirSync(downloadParent) : [];
	expect(downloadLeftovers.some((name: string) => name.startsWith(".aerotui-vsp-download-"))).toBe(false);
	const leftovers = require("node:fs").readdirSync(root);
	expect(leftovers.some((name: string) => name.startsWith(".aerotui-vsp-stage-"))).toBe(false);
	expect(leftovers.some((name: string) => name.startsWith(".aerotui-vsp-backup-"))).toBe(false);
}

describe("installViaDownload (async, abortable, safe cleanup)", () => {
	test("event-loop progress during slow download and extraction; complete install", async () => {
		installFixture({ curl: SLOW_CURL, ar: VALID_AR, bsdtar: SLOW_BSDTAR });
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (p: InstallProgress) => progress.push(p) });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const lines: string[] = [];
		const ok = await installer.installViaDownload((l) => lines.push(l));
		const resolvedAt = Date.now();
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(resolvedAt - timerFiredAt).toBeGreaterThan(100);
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
		expect(existsSync(join(root, "dl", TEST_DOWNLOAD_INFO.filename))).toBe(false);
		expect(existsSync(join(root, "install", "vsp"))).toBe(false);
	}, 15000);

	test("uses a unique download workspace instead of following a preplanted archive symlink", async () => {
		installFixture({ curl: FAST_CURL, ar: VALID_AR, bsdtar: FAST_BSDTAR });
		const tempDir = join(root, "dl");
		mkdirSync(tempDir, { recursive: true });
		const victim = join(root, "victim.txt");
		writeFileSync(victim, "keep me");
		const plantedArchive = join(tempDir, TEST_DOWNLOAD_INFO.filename);
		symlinkSync(victim, plantedArchive);

		const installer = makeInstaller();
		expect(await installer.installViaDownload()).toBe(true);
		expect(readFileSync(victim, "utf-8")).toBe("keep me");
		expect(existsSync(plantedArchive)).toBe(true);
	}, 10000);

	test("rejects a wrong SHA-256 before inspecting or extracting the DEB", async () => {
		const arMarker = join(root, "ar-ran");
		installFixture({ curl: FAST_CURL, ar: arFixture(undefined, arMarker), bsdtar: FAST_BSDTAR });
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({
			downloadInfo: { ...TEST_DOWNLOAD_INFO, sha256: "0".repeat(64) },
			onProgress: (entry: InstallProgress) => progress.push(entry),
		});

		expect(await installer.installViaDownload()).toBe(false);
		expect(progress[progress.length - 1]?.error).toMatch(/sha-?256|checksum/i);
		expect(existsSync(arMarker)).toBe(false);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	test("rejects a checksum-valid payload with invalid Debian magic", async () => {
		const payload = "not-a-debian-package";
		const arMarker = join(root, "ar-ran");
		installFixture({ curl: curlFixture("", payload), ar: arFixture(undefined, arMarker), bsdtar: FAST_BSDTAR });
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({
			downloadInfo: {
				...TEST_DOWNLOAD_INFO,
				sha256: createHash("sha256").update(payload).digest("hex"),
			},
			onProgress: (entry: InstallProgress) => progress.push(entry),
		});

		expect(await installer.installViaDownload()).toBe(false);
		expect(progress[progress.length - 1]?.error).toMatch(/not a Debian package/i);
		expect(existsSync(arMarker)).toBe(false);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	async function rejectTarMembers(listCommand: string): Promise<InstallProgress[]> {
		const extractionMarker = join(root, "tar-extracted");
		installFixture({
			curl: FAST_CURL,
			ar: VALID_AR,
			bsdtar: bsdtarFixture(listCommand, { marker: extractionMarker }),
		});
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (entry: InstallProgress) => progress.push(entry) });
		expect(await installer.installViaDownload()).toBe(false);
		expect(existsSync(extractionMarker)).toBe(false);
		expectPriorInstallAndCleanWorkspace();
		return progress;
	}

	test("rejects an absolute data-archive member before extraction", async () => {
		const progress = await rejectTarMembers("printf '%s\\n' /tmp/escape");
		expect(progress[progress.length - 1]?.error).toMatch(/unsafe archive member/i);
	}, 10000);

	test("rejects a traversal data-archive member before extraction", async () => {
		const progress = await rejectTarMembers("printf '%s\\n' ./opt/OpenVSP/../../../escape");
		expect(progress[progress.length - 1]?.error).toMatch(/unsafe archive member/i);
	}, 10000);

	test("rejects a drive-prefixed data-archive member before extraction", async () => {
		const progress = await rejectTarMembers("printf '%s\\n' C:/escape");
		expect(progress[progress.length - 1]?.error).toMatch(/unsafe archive member/i);
	}, 10000);

	test("rejects a NUL-containing data-archive member before extraction", async () => {
		const progress = await rejectTarMembers("printf 'opt/OpenVSP/vsp\\000escape\\n'");
		expect(progress[progress.length - 1]?.error).toMatch(/unsafe archive member/i);
	}, 10000);

	test("caps archive-list output before extraction", async () => {
		const progress = await rejectTarMembers("dd if=/dev/zero bs=262145 count=1 2>/dev/null");
		expect(progress[progress.length - 1]?.error).toMatch(/output exceeded/i);
	}, 10000);

	test("caps verbose archive-list output before extraction", async () => {
		const progress = await rejectArchiveLink("dd if=/dev/zero bs=262145 count=1 2>/dev/null");
		expect(progress[progress.length - 1]?.error).toMatch(/output exceeded/i);
	}, 10000);

	test("rejects an unsafe outer DEB member before ar extraction", async () => {
		const extractionMarker = join(root, "ar-extracted");
		installFixture({
			curl: FAST_CURL,
			ar: arFixture("printf '%s\\n' debian-binary ../data.tar.gz", extractionMarker),
			bsdtar: FAST_BSDTAR,
		});
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (entry: InstallProgress) => progress.push(entry) });

		expect(await installer.installViaDownload()).toBe(false);
		expect(progress[progress.length - 1]?.error).toMatch(/unsafe archive member/i);
		expect(existsSync(extractionMarker)).toBe(false);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	test("rejects a DEB with multiple data archives", async () => {
		const extractionMarker = join(root, "ar-extracted");
		installFixture({
			curl: FAST_CURL,
			ar: arFixture("printf '%s\\n' debian-binary data.tar.gz data.tar.xz", extractionMarker),
			bsdtar: FAST_BSDTAR,
		});
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (entry: InstallProgress) => progress.push(entry) });

		expect(await installer.installViaDownload()).toBe(false);
		expect(progress[progress.length - 1]?.error).toMatch(/exactly one data archive/i);
		expect(existsSync(extractionMarker)).toBe(false);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	async function rejectArchiveLink(verboseListCommand: string): Promise<InstallProgress[]> {
		const extractionMarker = join(root, "linked-archive-extracted");
		installFixture({
			curl: FAST_CURL,
			ar: VALID_AR,
			bsdtar: bsdtarFixture(undefined, { marker: extractionMarker, verboseListCommand }),
		});
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (entry: InstallProgress) => progress.push(entry) });
		expect(await installer.installViaDownload()).toBe(false);
		expect(existsSync(extractionMarker)).toBe(false);
		expectPriorInstallAndCleanWorkspace();
		return progress;
	}

	test("rejects symbolic-link entries before data-archive extraction", async () => {
		const progress = await rejectArchiveLink(
			"printf '%s\\n' 'lrwxrwxrwx 0 root root 0 Jan 1 00:00 ./opt/OpenVSP -> /tmp/escape'",
		);
		expect(progress[progress.length - 1]?.error).toMatch(/unsupported archive entry/i);
	}, 10000);

	test("rejects hard-link entries before data-archive extraction", async () => {
		const progress = await rejectArchiveLink(
			"printf '%s\\n' 'hrw-r--r-- 0 root root 0 Jan 1 00:00 ./opt/OpenVSP/vsp link to /tmp/escape'",
		);
		expect(progress[progress.length - 1]?.error).toMatch(/unsupported archive entry/i);
	}, 10000);

	test("rejects special-file entries before data-archive extraction", async () => {
		const progress = await rejectArchiveLink(
			"printf '%s\\n' 'crw-rw-rw- 0 root root 1,3 Jan 1 00:00 ./opt/OpenVSP/device'",
		);
		expect(progress[progress.length - 1]?.error).toMatch(/unsupported archive entry/i);
	}, 10000);

	test("rejects a staged OpenVSP binary that cannot launch before replacing a prior install", async () => {
		installFixture({
			curl: FAST_CURL,
			ar: VALID_AR,
			bsdtar: bsdtarFixture(undefined, { vspExitCode: 127 }),
		});
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (entry: InstallProgress) => progress.push(entry) });

		expect(await installer.installViaDownload()).toBe(false);
		expect(progress[progress.length - 1]?.error).toMatch(/could not start/i);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	test("caps staged OpenVSP smoke-test output before replacing a prior install", async () => {
		installFixture({
			curl: FAST_CURL,
			ar: VALID_AR,
			bsdtar: bsdtarFixture(undefined, { vspOutputBytes: 65537 }),
		});
		seedPriorInstall();
		const progress: InstallProgress[] = [];
		const installer = makeInstaller({ onProgress: (entry: InstallProgress) => progress.push(entry) });

		expect(await installer.installViaDownload()).toBe(false);
		expect(progress[progress.length - 1]?.error).toMatch(/output exceeded 65536 bytes/i);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	test("failure cleans partial state but never deletes a prior valid install", async () => {
		// Staged payload fails verification (no vsp) -> the swap never happens.
		installFixture({ curl: FAST_CURL, ar: VALID_AR, bsdtar: BSDTAR_NO_VSP });
		seedPriorInstall();
		const installer = makeInstaller();
		const ok = await installer.installViaDownload();
		expect(ok).toBe(false);
		expectPriorInstallAndCleanWorkspace();
	}, 10000);

	test("a post-swap failure rolls the whole swap back (byte-for-byte restore)", async () => {
		installFixture({ curl: FAST_CURL, ar: VALID_AR, bsdtar: FAST_BSDTAR });
		const installDir = join(root, "install");
		seedPriorInstall();
		const binDir = join(root, "bin");
		// A FILE named bin in the INSTALL parent's sibling position is impossible
		// (binDir already exists) — instead make the LINK step fail by making
		// binDir's parent unwritable? Simpler deterministic failure: pre-create
		// the swapped-in "vsp" as a DIRECTORY in installDir so the post-swap link
		// symlink/copy still works... Use the final-verify failure instead: the
		// staged payload passes, but a fake extractor that DELETES installDir's vsp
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
		installFixture({ curl: FAST_CURL, ar: VALID_AR, bsdtar: BSDTAR_NO_VSP });
		const installer = makeInstaller();
		const ok = await installer.installViaDownload();
		expect(ok).toBe(false);
		expect(existsSync(join(root, "install"))).toBe(false);
	}, 10000);

	test("hostile install dir paths never reach a shell (argv form, no injection)", async () => {
		const pwnMarker = join(root, "pwned");
		process.env.MARKER_FILE = pwnMarker;
		try {
			installFixture({ curl: FAST_CURL, ar: VALID_AR, bsdtar: FAST_BSDTAR });
			const hostile = join(root, "ins $(touch $MARKER_FILE) `id`;tall 'quoted'");
			const installer = makeInstaller({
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

describe("OpenVSP installation method selection", () => {
	test("only recommends the Ubuntu DEB path on Debian-family Linux", () => {
		expect(makeInstaller().getRecommendedMethod()).toBe("download");
		expect(
			makeInstaller({ platform: { ...FAKE_PLATFORM, distro: "fedora", packageManager: "dnf" } }).getRecommendedMethod(),
		).toBe("manual");
		expect(
			makeInstaller({ platform: { ...FAKE_PLATFORM, distro: "arch", packageManager: "pacman" } }).getRecommendedMethod(),
		).toBe("manual");
		expect(
			makeInstaller({
				platform: { ...FAKE_PLATFORM, distro: "arch", packageManager: "pacman", aurHelper: "yay" },
			}).getRecommendedMethod(),
		).toBe("aur");
	});
});

describe("official Linux shell installer", () => {
	const source = require("node:fs").readFileSync("scripts/install-openvsp-linux.sh", "utf-8");

	test("pins the immutable official 3.50.5 DEB and its verified SHA-256", () => {
		expect(source).toContain("zips/old/linux/OpenVSP-${VERSION}-Ubuntu-24.04_amd64.deb");
		expect(source).not.toContain("zips/current/linux");
		expect(source).toContain("2e18e58d329ccb3c5c3c07da899112964a48f022a78934438f9feb24a73fbd53");
	});

	test("restricts curl to HTTPS and preflights members before extraction", () => {
		expect(source).toContain("--proto '=https'");
		expect(source).toContain("--proto-redir '=https'");
		expect(source).toContain("--tlsv1.2");
		expect(source).toContain("validate_archive_listing");
		expect(source).toContain("validate_archive_entry_types");
		const debPreflight = source.indexOf('validate_archive_listing "$deb_members"');
		const linkPreflight = source.indexOf('validate_archive_entry_types "$data_entry_types"');
		const debExtraction = source.indexOf("ar x openvsp.deb");
		const tarExtraction = source.indexOf('bsdtar -xf "$TMP/$data_member"');
		expect(debPreflight).toBeGreaterThan(0);
		expect(debExtraction).toBeGreaterThan(debPreflight);
		expect(linkPreflight).toBeGreaterThan(debExtraction);
		expect(tarExtraction).toBeGreaterThan(linkPreflight);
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
