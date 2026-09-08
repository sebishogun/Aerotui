import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { XfoilProcessPool } from "../../analysis/xfoil/pool";
import { PersistentXfoilSession } from "../../analysis/xfoil/persistent-wrapper";
import { createAirfoil } from "../../core/airfoil";
import { findScientificExecutable } from "../../integrations/scientific-executable";

(process.platform === "win32" ? test.skip : test)("the default batch wrapper honors XFOIL_PATH", async () => {
	const previous = process.env.XFOIL_PATH;
	const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-selection-"));
	const path = join(directory, "selected-xfoil");
	await writeFile(path, "#!/bin/sh\nwhile IFS= read -r line; do\n case \"$line\" in QUIT*) printf 'alpha = 2.0 CL = 0.1234 CD = 0.005 CM = -0.002\\n'; exit 0;; esac\ndone\n", { mode: 0o700 });
	try {
		process.env.XFOIL_PATH = path;
		const result = await new XfoilWrapper({ timeout: 2000 }).analyze("NACA0012", { alpha: 2, Re: 1e6 });
		expect(result.CL).toBe(0.1234);
	} finally {
		if (previous === undefined) delete process.env.XFOIL_PATH;
		else process.env.XFOIL_PATH = previous;
		await rm(directory, { recursive: true, force: true });
	}
});

for (const kind of ["batch", "pool", "persistent", "persistent replacement"] as const) {
	(process.platform === "win32" ? test.skip : test)(`${kind} refreshes its default executable after setup changes`, async () => {
		const previous = process.env.XFOIL_PATH;
		const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-refresh-"));
		const first = join(directory, "first");
		const second = join(directory, "second");
		const source = (await readFile("src/__tests__/fixtures/xfoil/slow-banner-xfoil.sh", "utf8")).replaceAll("sleep 0.1", "sleep 0.005");
		await writeFile(first, source, { mode: 0o700 });
		await writeFile(second, source.replaceAll("0.1234", "0.2345"), { mode: 0o700 });
		let pool: XfoilProcessPool | undefined;
		let session: PersistentXfoilSession | undefined;
		try {
			process.env.XFOIL_PATH = first;
			const foil = createAirfoil("NACA 0012");
			let run: () => Promise<{ CL: number }>;
			if (kind === "batch") {
				const wrapper = new XfoilWrapper({ timeout: 3000 });
				run = () => wrapper.analyze(foil, { alpha: 5, Re: 1e6 });
			} else if (kind === "pool") {
				pool = new XfoilProcessPool({ workers: 1 });
				run = () => pool!.analyze(foil, { alpha: 5, Re: 1e6 });
			} else {
				session = new PersistentXfoilSession({ timeout: 3000 });
				run = () => session!.analyzePoint(foil, { alpha: 5, Re: 1e6 });
			}
			expect((await run()).CL).toBe(0.1234);
			if (kind === "persistent replacement") await writeFile(first, source.replaceAll("0.1234", "0.3456"), { mode: 0o700 });
			else process.env.XFOIL_PATH = second;
			expect((await run()).CL).toBe(kind === "persistent replacement" ? 0.3456 : 0.2345);
		} finally {
			await pool?.shutdown();
			await session?.stop();
			if (previous === undefined) delete process.env.XFOIL_PATH;
			else process.env.XFOIL_PATH = previous;
			await rm(directory, { recursive: true, force: true });
		}
	}, 15_000);
}

for (const duringStartup of [false, true]) {
	(process.platform === "win32" ? test.skip : test)(`shutdown cancels a pending persistent start (${duringStartup ? "after spawn" : "during selection"})`, async () => {
		const session = new PersistentXfoilSession({ xfoilPath: "src/__tests__/fixtures/xfoil/slow-banner-xfoil.sh", timeout: 1000 });
		const starting = session.start().then(() => null, (error: unknown) => error);
		try {
			if (duringStartup) {
				const deadline = Date.now() + 1000;
				while (!session.isActive() && Date.now() < deadline) await Bun.sleep(0);
				expect(session.isActive()).toBe(true);
			}
			await session.stop();
			expect(String(await starting)).toContain("cancelled");
			expect(session.isActive()).toBe(false);
		} finally { await session.stop(); }
	}, 3000);
}

(process.platform === "win32" ? test.skip : test)("standard XFOIL locations remain usable when the PATH finder is unavailable", async () => {
	const priorPath = process.env.PATH;
	const priorOverride = process.env.XFOIL_PATH;
	const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-no-finder-"));
	const { mkdir } = await import("node:fs/promises");
	await mkdir(join(directory, ".local", "bin"), { recursive: true });
	const executable = join(directory, ".local", "bin", "xfoil");
	await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
	const realStat = fs.stat;
	const home = spyOn(os, "homedir").mockReturnValue(directory);
	// A real system installation must not satisfy this private fallback fixture.
	const inspect = spyOn(fs, "stat").mockImplementation(new Proxy(realStat, {
		apply(target, receiver, args) {
			if (args[0] !== executable) return Promise.reject(Object.assign(new Error("Absent fixture candidate"), { code: "ENOENT" }));
			return Reflect.apply(target, receiver, args);
		},
	}));
	try {
		process.env.PATH = "/nonexistent-aerotui-path";
		delete process.env.XFOIL_PATH;
		expect(await findScientificExecutable("xfoil")).toEqual({ state: "found", path: executable });
	} finally {
		inspect.mockRestore();
		home.mockRestore();
		for (const [name, value] of [["PATH", priorPath], ["XFOIL_PATH", priorOverride]]) {
			if (value === undefined) delete process.env[name!]; else process.env[name!] = value;
		}
		await rm(directory, { recursive: true, force: true });
	}
});
