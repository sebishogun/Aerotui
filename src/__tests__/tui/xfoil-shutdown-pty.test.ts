import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const python = Bun.which("python3");

test.skipIf(process.platform !== "linux" || !python).each([
	["pending persistence promise", "promise"],
	["blocked persistence I/O", "io"],
] as const)("TUI restores its PTY after XFOIL shutdown with %s", async (_label, mode) => {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-tui-shutdown-"));
	try {
		const home = join(directory, "home"), tmp = join(directory, "tmp");
		await Promise.all([mkdir(home), mkdir(tmp)]);
		await writeFile(join(home, "session.json"), JSON.stringify({
			activeTab: "airfoils", airfoilName: "NACA 0012", exerciseChooserDismissed: true,
			analysisSettings: { engine: "xfoil", viscous: true },
		}));
		const probe = Bun.spawn([
			python!, "-B", join(root, "src/__tests__/fixtures/xfoil/tui-xfoil-pty.py"),
			process.execPath, root, directory, mode,
		], {
			cwd: directory,
			env: {
				HOME: home, TMPDIR: tmp, AEROTUI_HOME: home, XDG_CONFIG_HOME: home,
				NODE_ENV: "test", OTUI_USE_CONSOLE: "false",
			},
			stdin: "ignore", stdout: "pipe", stderr: "pipe",
		});
		const stdout = new Response(probe.stdout).text(), stderr = new Response(probe.stderr).text();
		const guard = setTimeout(() => probe.kill("SIGTERM"), 28_000);
		try {
			const code = await probe.exited;
			if (code !== 0) {
				const hint = await readFile(join(directory, "tui-pty.log"), "utf8").catch(() => "");
				const events = await readFile(join(directory, "tui-owner-events.json"), "utf8").catch(() => "");
				throw new Error(`PTY probe exited ${code}: ${await stderr}\n${events}${JSON.stringify(hint.slice(-1600))}`);
			}
			const result = JSON.parse(await stdout);
			expect(result).toMatchObject({
				exit: 143, rawBeforeSignal: true, rawOnStop: true, termiosRestored: true,
				enteredAlternate: true, leftAlternate: true, terminalReset: true, recordPreserved: true,
			});
			expect(result.events.map((entry: { event: string }) => entry.event)).toEqual([
				"persistence-pending", "stop", ...(mode === "io" ? ["persistence-detached"] : []), "handoff", "exit",
			]);
			if (mode === "io") expect(result.events[0]).toMatchObject({ io: "fifo-open" });
			expect(result.events.at(-2)).toMatchObject({ event: "handoff", raw: true });
			expect(result.events.at(-1)).toMatchObject({ event: "exit", code: 143, published: false });
			expect(result.elapsedMs).toBeGreaterThanOrEqual(4900);
			expect(result.elapsedMs).toBeLessThan(7300);
			const { workspace, commandInput, localInput } = result.events[0];
			expect(JSON.parse(await readFile(join(workspace, "job.json"), "utf8"))).toEqual({
				jobId: "tui-prelaunch", workspace,
			});
			expect(await readFile(join(workspace, "staged.txt"), "utf8")).toBe("fixture staging\n");
			const input = await readFile(commandInput);
			expect(input.length).toBeGreaterThan(0);
			expect(await readFile(localInput)).toEqual(input);
			expect((await readdir(tmp)).filter(name => name.startsWith("xfoil-run-"))).toEqual([
				workspace.slice(tmp.length + 1),
			]);
		} finally {
			clearTimeout(guard);
			if (probe.exitCode === null && probe.signalCode === null) probe.kill("SIGTERM");
			await probe.exited;
			await Promise.all([stdout, stderr]);
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}, 31_000);
