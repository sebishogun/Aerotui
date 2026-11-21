import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CliXfoilShutdownEvent } from "../fixtures/xfoil/cli-xfoil-prelaunch";

const root = resolve(import.meta.dir, "../../..");

describe.skipIf(process.platform === "win32")("owned XFOIL CLI shutdown", () => {
	for (const { signal, exit, release } of [
		{ signal: "SIGINT", exit: 130, release: true },
		{ signal: "SIGTERM", exit: 143, release: false },
	] as const) {
		test.concurrent(`${signal} waits for one shutdown deadline with ${release ? "late" : "stalled"} persistence`, async () => {
			const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-cli-shutdown-"));
			try {
				const home = join(directory, "home"), tmp = join(directory, "tmp");
				await Promise.all([mkdir(home), mkdir(tmp)]);
				const output = join(directory, "result.json");
				const original = "caller destination\n";
				await writeFile(output, original);
				const pending = Promise.withResolvers<Extract<CliXfoilShutdownEvent, { event: "persistence-pending" }>>();
				const stop = Promise.withResolvers<Extract<CliXfoilShutdownEvent, { event: "stop" }>>();
				const child = Bun.spawn([
					process.execPath, "--config=/dev/null", "run", "--preload",
					join(root, "src/__tests__/fixtures/xfoil/cli-xfoil-prelaunch.ts"),
					join(root, "src/cli/index.ts"), "analyze", "NACA 0012", "--engine", "xfoil",
					"--fallback", "--alpha", "5", "--json", "-o", output,
				], {
					cwd: directory, env: { HOME: home, TMPDIR: tmp, AEROTUI_HOME: home, NODE_ENV: "test" },
					stdin: "ignore", stdout: "pipe", stderr: "pipe",
					ipc(message: CliXfoilShutdownEvent) {
						if (message.event === "persistence-pending") pending.resolve(message);
						if (message.event === "stop") stop.resolve(message);
					},
				});
				const stdout = new Response(child.stdout).text(), stderr = new Response(child.stderr).text();
				const backstop = setTimeout(() => child.kill("SIGKILL"), 8500);
				async function beforeExit<T>(event: Promise<T>, label: string): Promise<T> {
					let deadline: ReturnType<typeof setTimeout> | undefined;
					try {
						return await Promise.race([
							event,
							child.exited.then(async code => { throw new Error(`CLI exited ${code} before ${label}: ${await stderr}`); }),
							new Promise<never>((_, reject) => {
								deadline = setTimeout(() => reject(new Error(`CLI fixture deadline: ${label}`)), 2200);
							}),
						]);
					} finally { clearTimeout(deadline); }
				}
				try {
					const { workspace, commandInput, localInput } = await beforeExit(pending.promise, "identity persistence");
					const recordPath = join(workspace, "job.json");
					const record = await readFile(recordPath, "utf8");
					const input = await readFile(commandInput);
					expect(JSON.parse(record)).toEqual({ jobId: "cli-prelaunch", workspace });
					expect(input.length).toBeGreaterThan(0);
					child.kill(signal);
					const stopped = await beforeExit(stop.promise, "STOP request on terminal signal");
					expect(stopped.aborted).toBe(true);
					expect(child.exitCode).toBeNull();
					if (release) {
						child.kill("SIGTERM"); // The first signal still owns the exit.
						child.send("complete-identity");
					}
					expect(await child.exited).toBe(exit);
					expect(child.signalCode).toBeNull();
					const events: CliXfoilShutdownEvent[] = (await readFile(join(directory, "shutdown-events.jsonl"), "utf8"))
						.trim().split("\n").map(line => JSON.parse(line));
					expect(events.map(event => event.event)).toEqual(
						release ? ["persistence-pending", "stop", "persistence-returned", "handoff"] : ["persistence-pending", "stop", "handoff"],
					);
					const handoff = events.at(-1);
					if (handoff?.event !== "handoff") throw new Error("Missing handoff event");
					expect(handoff.at - stopped.at).toBeGreaterThanOrEqual(4900);
					expect(handoff.at - stopped.at).toBeLessThan(7500);
					expect(await stdout).toBe("");
					const diagnostic = await stderr;
					expect(diagnostic).toContain(`XFOIL workspace retained without completion proof: ${workspace}`);
					expect(diagnostic).toContain("XFOIL shutdown deadline elapsed without ownership proof");
					expect(diagnostic).not.toContain("Interrupted");
					expect(await readFile(output, "utf8")).toBe(original);
					expect(await readFile(recordPath, "utf8")).toBe(record);
					expect(await readFile(join(workspace, "staged.txt"), "utf8")).toBe("fixture staging\n");
					expect(await readFile(commandInput)).toEqual(input);
					expect(await readFile(localInput)).toEqual(input);
					expect((await readdir(tmp)).filter(name => name.startsWith("xfoil-run-"))).toEqual([workspace.slice(tmp.length + 1)]);
				} finally {
					clearTimeout(backstop);
					if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
					await child.exited;
					await Promise.all([stdout, stderr]);
				}
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		}, 10_000);
	}
});
