import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	RunCommandTreeArgvOptions,
	RunCommandTreeResult,
} from "../../../integrations/process-runner";
import {
	clearSu2DiscoveryCacheForTests,
	probeSu2Capabilities,
	type Su2DiscoveryHooks,
} from "../../../integrations/cfd/su2/discovery";

function commandResult(stdout: string, overrides: Partial<RunCommandTreeResult> = {}): RunCommandTreeResult {
	return {
		success: true,
		output: stdout,
		stdout,
		stderr: "",
		code: 0,
		signal: null,
		timedOut: false,
		cancelled: false,
		outputLimitExceeded: false,
		spawnFailed: false,
		...overrides,
	};
}

function hooks(overrides: Partial<Su2DiscoveryHooks> = {}): Su2DiscoveryHooks {
	return {
		findExecutable: (name) => (name === "SU2_CFD" ? "/opt/su2/bin/SU2_CFD" : null),
		canonicalizePath: (path) => `/real${path}`,
		run: async () => commandResult('SU2 v8.5.0 "Harrier", The Open-Source CFD Code\nUsage: SU2_CFD [OPTIONS] [configfile]\n'),
		platform: "linux",
		architecture: "x64",
		...overrides,
	};
}

beforeEach(() => clearSu2DiscoveryCacheForTests());

describe("SU2 discovery", () => {
	test("activation changes during support resolution invalidate the available report", async () => {
		let revision = "before";
		const report = await probeSu2Capabilities({
			selectTools: async () => ({ revision, solver: { state: "found", path: "/selected/SU2_CFD" }, gmsh: { state: "found", path: "/selected/gmsh" } }),
			run: async () => commandResult("SU2 v8.5.0\n"),
			resolveSupport: async () => { revision = "after"; return { support: "diagnostic-only", testedVersionRange: null, manifestRevision: "fixture", reasons: [] }; },
		});
		expect(report.available).toBe(false);
		expect(report.unsupportedReasons.join(" ")).toMatch(/changed/);
	});
	test("reports a missing SU2_CFD without launching a process", async () => {
		let runCalls = 0;
		const report = await probeSu2Capabilities(
			hooks({
				findExecutable: () => null,
				run: async () => {
					runCalls++;
					return commandResult("");
				},
			}),
		);

		expect(runCalls).toBe(0);
		expect(report).toMatchObject({
			backend: "su2",
			detected: false,
			available: false,
			distributionFamily: "su2",
			version: null,
			support: "unsupported",
		});
		expect(report.unsupportedReasons).toEqual(["SU2_CFD executable was not found"]);
	});

	test("uses bounded argv discovery and rejects malformed version output", async () => {
		let received: RunCommandTreeArgvOptions | undefined;
		let supportCalls = 0;
		const report = await probeSu2Capabilities(
			hooks({
				run: async (options) => {
					received = options;
					return commandResult("SU2 development build\n");
				},
				resolveSupport: async () => {
					supportCalls++;
					return {
						support: "qualified",
						testedVersionRange: "8.5.0",
						manifestRevision: "manifest",
						reasons: [],
					};
				},
			}),
		);

		expect(received).toMatchObject({
			args: ["/real/opt/su2/bin/SU2_CFD", "--help"],
			timeout: 10_000,
			maxOutputBytes: 64 * 1024,
			stdin: "ignore",
			stdio: "pipe",
		});
		expect("command" in (received ?? {})).toBe(false);
		expect(supportCalls).toBe(0);
		expect(report.detected).toBe(true);
		expect(report.available).toBe(false);
		expect(report.support).toBe("unsupported");
		expect(report.unsupportedReasons).toEqual(["SU2_CFD returned a malformed version"]);
	});

	test("reports SU2 8.5.0 as installed but diagnostic-only without evidence", async () => {
		const report = await probeSu2Capabilities(hooks());

		expect(report.detected).toBe(true);
		expect(report.available).toBe(true);
		expect(report.version).toBe("8.5.0");
		expect(report.executablePaths).toEqual({ SU2_CFD: "/real/opt/su2/bin/SU2_CFD" });
		expect(report.solverFamilies).toEqual([]);
		expect(report.turbulenceModels).toEqual([]);
		expect(report.support).toBe("diagnostic-only");
		expect(report.support).not.toBe("qualified");
		expect(report.supportManifestRevision).toMatch(/^[a-f0-9]{64}$/);
		expect(report.unsupportedReasons).toContain(
			"The current solver runtime identity has not been verified",
		);
		expect(Object.isFrozen(report)).toBe(true);
	});

	test("takes qualification only from the injected manifest resolver", async () => {
		let query: unknown;
		const report = await probeSu2Capabilities(
			hooks({
				resolveSupport: async (candidate) => {
					query = candidate;
					return {
						support: "qualified",
						testedVersionRange: "8.5.0",
						manifestRevision: "reviewed-manifest",
						reasons: [],
					};
				},
			}),
		);

		expect(query).toEqual({
			backend: "su2",
			distributionFamily: "su2",
			backendVersion: "8.5.0",
			platform: "linux",
			architecture: "x64",
			preset: "low-speed-steady",
		});
		expect(report.support).toBe("qualified");
		expect(report.testedVersionRange).toBe("8.5.0");
		expect(report.supportManifestRevision).toBe("reviewed-manifest");
	});

	test("reuses reports only for the same canonical path and parsed version", async () => {
		let executable = "/opt/su2/bin/SU2_CFD";
		let version = "8.5.0";
		let runCalls = 0;
		let supportCalls = 0;
		const probeHooks = hooks({
			findExecutable: () => executable,
			run: async () => {
				runCalls++;
				return commandResult(`SU2 version ${version}\n`);
			},
			resolveSupport: async () => {
				supportCalls++;
				return {
					support: "diagnostic-only",
					testedVersionRange: null,
					manifestRevision: "manifest",
					reasons: ["not qualified"],
				};
			},
		});

		const first = await probeSu2Capabilities(probeHooks);
		const second = await probeSu2Capabilities(probeHooks);
		expect(second).toBe(first);
		expect(runCalls).toBe(2);
		expect(supportCalls).toBe(2);

		version = "8.6.0";
		const nextVersion = await probeSu2Capabilities(probeHooks);
		expect(nextVersion).not.toBe(first);
		expect(supportCalls).toBe(3);

		executable = "/opt/su2-next/bin/SU2_CFD";
		const nextPath = await probeSu2Capabilities(probeHooks);
		expect(nextPath).not.toBe(nextVersion);
		expect(supportCalls).toBe(4);
	});

	test("honors pre-abort without lookup, launch, or support resolution", async () => {
		const controller = new AbortController();
		controller.abort();
		let calls = 0;
		const report = await probeSu2Capabilities(
			hooks({
				findExecutable: () => {
					calls++;
					return "/bin/SU2_CFD";
				},
				run: async () => {
					calls++;
					return commandResult("");
				},
				resolveSupport: async () => {
					calls++;
					return {
						support: "qualified",
						testedVersionRange: "8.5.0",
						manifestRevision: "manifest",
						reasons: [],
					};
				},
			}),
			controller.signal,
		);

		expect(calls).toBe(0);
		expect(report.detected).toBe(false);
		expect(report.available).toBe(false);
		expect(report.support).toBe("unsupported");
		expect(report.unsupportedReasons).toEqual(["SU2 discovery was cancelled"]);
	});

	test("cached support does not cross operating system or architecture boundaries", async () => {
		const first = await probeSu2Capabilities(hooks());
		const second = await probeSu2Capabilities(hooks({ platform: "darwin", architecture: "arm64" }));
		expect(second.platform).toBe("darwin");
		expect(second.architecture).toBe("arm64");
		expect(second).not.toBe(first);
	});

	test("support changes at the same executable version invalidate cached qualification", async () => {
		let qualified = true;
		const probeHooks = hooks({ resolveSupport: async () => ({ support: qualified ? "qualified" : "unsupported", testedVersionRange: null, manifestRevision: qualified ? "old" : "current", reasons: [] }) });
		expect((await probeSu2Capabilities(probeHooks)).support).toBe("qualified");
		qualified = false;
		const report = await probeSu2Capabilities(probeHooks);
		expect(report.support).toBe("unsupported");
		expect(report.supportManifestRevision).toBe("current");
	});

	test("replacing a same-version SU2_CFD file in place invalidates the cached report", async () => {
		const dir = await mkdtemp(join(tmpdir(), "aerotui-su2-disc-"));
		try {
			const binary = join(dir, "SU2_CFD");
			await writeFile(binary, "#!/bin/sh\necho 'SU2 v8.5.0'\n", { mode: 0o755 });
			const probeHooks: Su2DiscoveryHooks = {
				findExecutable: () => binary,
				run: async () => commandResult("SU2 v8.5.0\n"),
				resolveSupport: async () => ({
					support: "diagnostic-only",
					testedVersionRange: null,
					manifestRevision: "manifest",
					reasons: [],
				}),
				platform: "linux",
				architecture: "x64",
			};

			const first = await probeSu2Capabilities(probeHooks);
			const second = await probeSu2Capabilities(probeHooks);
			expect(second).toBe(first);

			// Replace the binary at the same path while reporting the same version string.
			await writeFile(binary, "#!/bin/sh\necho 'SU2 v8.5.0 rebuilt artifact with extra bytes'\n", { mode: 0o755 });
			const third = await probeSu2Capabilities(probeHooks);
			expect(third.available).toBe(true);
			expect(third.version).toBe("8.5.0");
			expect(third).not.toBe(first);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	test("rejects in-place SU2_CFD or gmsh replacement during discovery", async () => {
		const dir = await mkdtemp(join(tmpdir(), "aerotui-su2-race-"));
		try {
			const solver = join(dir, "SU2_CFD");
			const gmsh = join(dir, "gmsh");
			await writeFile(solver, "su2-original", { mode: 0o755 });
			await writeFile(gmsh, "gmsh-original", { mode: 0o755 });

			const solverRace = await probeSu2Capabilities({
				selectTools: async () => ({
					revision: "absent",
					solver: { state: "found", path: solver },
					gmsh: { state: "found", path: gmsh },
				}),
				run: async () => {
					await writeFile(solver, "su2-mutated-during-probe", { mode: 0o755 });
					return commandResult("SU2 v8.5.0\n");
				},
				platform: "linux",
				architecture: "x64",
			});
			expect(solverRace.available).toBe(false);
			expect(solverRace.unsupportedReasons.join(" ")).toMatch(/changed during discovery/i);

			const gmshRace = await probeSu2Capabilities({
				selectTools: async () => ({
					revision: "absent",
					solver: { state: "found", path: solver },
					gmsh: { state: "found", path: gmsh },
				}),
				run: async () => commandResult("SU2 v8.5.0\n"),
				resolveSupport: async () => {
					await writeFile(gmsh, "gmsh-mutated-during-support-check", { mode: 0o755 });
					return { support: "diagnostic-only", testedVersionRange: null, manifestRevision: "fixture", reasons: [] };
				},
				platform: "linux",
				architecture: "x64",
			});
			expect(gmshRace.available).toBe(false);
			expect(gmshRace.unsupportedReasons.join(" ")).toMatch(/changed during discovery/i);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
