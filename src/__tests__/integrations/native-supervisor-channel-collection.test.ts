import { expect, test } from "bun:test";
import * as childProcess from "node:child_process";
import * as fsPromises from "node:fs/promises";

const childProcessBefore = {
	spawn: childProcess.spawn, spawnSync: childProcess.spawnSync,
	exec: childProcess.exec, execSync: childProcess.execSync,
	execFile: childProcess.execFile, execFileSync: childProcess.execFileSync,
	fork: childProcess.fork,
};
const rmBefore = fsPromises.rm;

test.skipIf(process.env.CHANNEL_PREPARATION_OWNER_TEST === "1")(
	"standalone channel cohorts are inert during ordinary suite collection",
	async () => {
		const failures: unknown[] = [];
		for (const load of [
			() => import("./native-supervisor-preparation-owner.test"),
			() => import("./native-supervisor-channel-retirement.test"),
			() => import("./native-supervisor-channel-late-accept.test"),
		]) {
			try { await load(); } catch (error) { failures.push(error); }
		}
		// A normal collection must neither demand qualification directories nor
		// install process-global mocks, import builders, or create any channels.
		expect(failures.length).toBe(0);
		const after = await import("node:child_process");
		for (const name of Object.keys(childProcessBefore) as (keyof typeof childProcessBefore)[]) {
			expect(after[name]).toBe(childProcessBefore[name]);
		}
		expect((await import("node:fs/promises")).rm).toBe(rmBefore);
	},
	5000,
);
