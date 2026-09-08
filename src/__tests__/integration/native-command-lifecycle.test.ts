import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../../scripts/native-opentui";

const fixture = `import os,subprocess,json,time,sys
worker=subprocess.Popen([sys.executable,'-c','import signal,time; signal.signal(signal.SIGTERM,signal.SIG_IGN); print("ready",flush=True); time.sleep(30)'],stdout=subprocess.PIPE)
assert worker.stdout.readline().strip()==b'ready'
path=sys.argv[1]
with open(path+'.tmp','w') as stream: json.dump([os.getpid(),worker.pid],stream)
os.rename(path+'.tmp',path)
if sys.argv[2]=='wait': time.sleep(30)
else: sys.exit(int(sys.argv[2]))
`;

async function state(pid: number): Promise<string> {
	try { return (await readFile(`/proc/${pid}/stat`, "utf8")).split(") ")[1].split(" ")[0]; }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "gone"; throw error; }
}

async function stopOwnedGroup(owned: number[]): Promise<void> {
	if (owned[0]) { try { process.kill(-owned[0], "SIGKILL"); } catch {} }
	const deadline = Date.now() + 2000;
	for (const pid of owned) {
		while (!["gone", "Z"].includes(await state(pid)) && Date.now() < deadline) await Bun.sleep(10);
		if (!["gone", "Z"].includes(await state(pid))) throw new Error(`Owned fixture ${pid} remains live`);
	}
}

describe.skipIf(process.platform !== "linux")("native command process-group lifecycle", () => {
	for (const mode of ["success", "failure", "timeout", "cancel"] as const) {
		test(`${mode} settles its group and preserves an unrelated process`, async () => {
			const root = await mkdtemp(join(tmpdir(), "aerotui-native-lifecycle-"));
			const pids = join(root, "pids.json");
			const unrelated = Bun.spawn(["python3", "-c", "import time; time.sleep(30)"], { stdout: "ignore", stderr: "ignore" });
			const controller = new AbortController();
			const operation = run(["python3", "-c", fixture, pids, mode === "success" ? "0" : mode === "failure" ? "7" : "wait"],
				root, controller.signal, mode === "timeout" ? 500 : 5000);
			const outcome = operation.then(() => null, (error: Error) => error);
			let owned: number[] = [];
			try {
				const deadline = Date.now() + 3000;
				while (!await Bun.file(pids).exists() && Date.now() < deadline) await Bun.sleep(10);
				owned = JSON.parse(await readFile(pids, "utf8")) as number[];
				if (mode === "cancel") controller.abort();
				const error = await outcome;
				if (mode === "success") expect(error).toBeNull();
				else expect(error?.message).toContain(mode === "failure" ? "exited 7" : mode === "timeout" ? "timed out" : "cancelled");
				for (const pid of owned) expect(await state(pid)).toBe("gone");
				expect(() => process.kill(unrelated.pid, 0)).not.toThrow();
				expect(unrelated.exitCode).toBeNull();
			} finally {
				controller.abort();
				try {
					await outcome;
					await stopOwnedGroup(owned);
				} finally {
					unrelated.kill("SIGKILL");
					await unrelated.exited;
					await rm(root, { recursive: true, force: true });
				}
			}
		}, 10000);
	}

	test("spawn failure and an already-aborted operation settle without launching work", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-native-lifecycle-"));
		try {
			await expect(run([join(root, "does-not-exist")], root, undefined, 1000)).rejects.toThrow("ENOENT");
			const controller = new AbortController();
			controller.abort(new Error("cancelled before spawn"));
			await expect(run(["python3", "-c", "raise Exception('must not launch')"], root, controller.signal)).rejects.toThrow("cancelled before spawn");
		} finally { await rm(root, { recursive: true, force: true }); }
	});
});
