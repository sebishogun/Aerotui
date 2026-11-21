import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const cases = [
	{ signal: "SIGINT", exit: 130, failure: "none" },
	{ signal: "SIGTERM", exit: 143, failure: "none" },
	{ signal: "SIGTERM", exit: 143, failure: "transport" },
] as const;
const routes = [
	{
		name: "analyze", command: "ALFA 5", extension: "json",
		flags: ["--engine", "xfoil", "--fallback", "--alpha", "5"],
	},
	{
		name: "clpolar", command: "CSEQ 0.2 0.4 0.2", extension: "json",
		flags: ["--cl-start", "0.2", "--cl-end", "0.4", "--cl-step", "0.2"],
	},
	{
		name: "polar", command: "ALFA 5", extension: "plr",
		flags: ["--engine", "xfoil", "--fallback", "--alpha-start", "5", "--alpha-end", "6", "--alpha-step", "1"],
	},
	{
		name: "resweep", command: "ALFA 5", extension: "json",
		flags: ["--engine", "xfoil", "--fallback", "--alpha", "5", "--re-min", "1000000", "--re-max", "2000000", "--re-points", "2"],
	},
	{
		name: "machsweep", command: "ALFA 5", extension: "json",
		flags: ["--engine", "xfoil", "--fallback", "--alpha", "5", "--mach-min", "0", "--mach-max", "0.1", "--mach-step", "0.1"],
	},
] as const;
const scenarios = routes.flatMap(route => {
	const standard = cases.map(scenario => ({ route, ...scenario }));
	if (route.name !== "analyze" && route.name !== "polar") return standard;
	const interrupted = route.name === "analyze"
		? { signal: "SIGINT", exit: 130 } as const
		: { signal: "SIGTERM", exit: 143 } as const;
	return [
		...standard,
		{ route, signal: null, exit: 1, failure: "channel-preparation" },
		{ route, ...interrupted, failure: "channel-preparation" },
	] as const;
});

describe.skipIf(process.platform === "win32")("XFOIL CLI terminal cancellation", () => {
	for (const { route, signal, exit, failure } of scenarios) {
		test(`${route.name}: ${signal ?? "no signal"} reports ${failure === "none" ? "interruption" : `${failure} failure`} only after settlement`, async () => {
			const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-cli-signal-"));
			try {
				const home = join(directory, "home"), tmp = join(directory, "tmp");
				await Promise.all([mkdir(home), mkdir(tmp)]);
				const retained = join(directory, "retained-channels");
				if (failure === "channel-preparation") await mkdir(retained);
				const eventsPath = join(directory, "transport-events.jsonl");
				const readEvents = async () => (await readFile(eventsPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
				const output = join(directory, `result.${route.extension}`);
				// Cover stdout JSON as well as file output for the point and parametric routes.
				const stdoutOnly = signal === "SIGINT" && (route.name === "analyze" || route.name === "machsweep");
				const outputFlags = stdoutOnly ? [] : ["-o", output];
				const entered = Promise.withResolvers<unknown>(), observed = Promise.withResolvers<unknown>();
				const child = Bun.spawn([
					process.execPath, "--config=/dev/null", "run", "--preload",
					join(root, "src/__tests__/fixtures/xfoil/cli-xfoil-transport.ts"),
					join(root, "src/cli/index.ts"), route.name, "NACA 0012", ...route.flags, "--json", ...outputFlags,
				], {
					cwd: directory,
					env: {
						HOME: home, TMPDIR: tmp, AEROTUI_HOME: home, NODE_ENV: "test",
						XFOIL_FIXTURE_TRANSPORT_FAILURE: failure,
					},
					stdin: "ignore", stdout: "pipe", stderr: "pipe",
					ipc(message: unknown) {
						if (!message || typeof message !== "object" || !("event" in message)) return;
						if (message.event === "started") entered.resolve(message);
						if (message.event === "signal") observed.resolve(message);
					},
				});
				const stdout = new Response(child.stdout).text(), stderr = new Response(child.stderr).text();
				const deadline = setTimeout(() => child.kill("SIGKILL"), 4000);
				async function beforeExit<T>(pending: Promise<T>, label: string): Promise<T> {
					return Promise.race([pending, child.exited.then(async code => {
						throw new Error(`${route.name} exited ${code} before ${label}: ${await stderr}`);
					})]);
				}
				try {
					expect(await beforeExit(entered.promise, "transport entry")).toEqual({
						event: "started", command: route.command,
					});
					let observation: unknown = null;
					if (signal) {
						child.kill(signal);
						observation = await beforeExit(observed.promise, "signal observation");
					}
					if (failure === "channel-preparation") {
						expect(await readEvents()).toEqual([{ event: "attempt", command: route.command }]);
						expect(child.exitCode).toBeNull();
					}
					child.send("release");
					const status = await child.exited;
					const diagnostic = await stderr;
					const events = await readEvents();
					expect({ status, observation, events, published: await Bun.file(output).exists(), stdoutLength: (await stdout).length }).toEqual({
						status: exit,
						observation: signal ? { event: "signal", aborted: true, workspacePresent: true } : null,
						events: [
							{ event: "attempt", command: route.command },
							{ event: "settled" },
							{ event: "reported", workspacePresent: false },
						],
						published: false,
						stdoutLength: 0,
					});
					if (failure === "channel-preparation") {
						expect(diagnostic).toContain("Supervisor channel preparation retained resources");
						expect(diagnostic).toContain("fixture channel setup failed");
						expect(diagnostic).toContain("fixture channel retirement timed out");
						expect(diagnostic).toContain(retained);
						expect(diagnostic).not.toContain("Interrupted");
						expect((await stat(retained)).isDirectory()).toBe(true);
					} else if (failure === "transport") {
						expect(diagnostic).toContain(`fixture XFOIL transport failure in ${join(tmp, "xfoil-run-")}`);
						expect(diagnostic).not.toContain("Interrupted");
					} else {
						expect(diagnostic).toBe(`Interrupted (${signal})\n`);
					}
				} finally {
					clearTimeout(deadline);
					if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
					await child.exited;
					await Promise.all([stdout, stderr]);
				}
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		}, 6500);
	}
});
