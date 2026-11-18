import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import type { Stats } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { supervisorExecCollisionRecipe, supervisorExecCollisionOwnerRecipe, supervisorExecCollisionStateRecipe } from "../../../scripts/native-supervisor";

const root = resolve(import.meta.dir, "../../..");
const wrapper = join(root, "src/__tests__/fixtures/native-supervisor-exec-collision.c");
const owner = join(root, "src/__tests__/fixtures/native-supervisor-exec-collision-owner.c");
const state = join(root, "src/__tests__/fixtures/native-supervisor-exec-collision-state.c");
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const cases = [["clean-exit7", 1], ["stop-enoent", 4], ["drain-expiry", 12], ["setup-mask-stop", 13],
	["oversized-first", 9], ["oversized-split", 10]] as const;

// Qualification is opt-in, never an implicit cache/build prerequisite of bun test.
// The request selects only this fixed test group, not commands or artifact paths.
function qualificationRequested(): "helper-self-test" | "owner-self-test" | "state-self-test" | null {
	const request = join(process.cwd(), "native-exec-collision-request.json");
	let entry: Stats;
	try {
		entry = lstatSync(request);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw new Error("Invalid collision qualification request", { cause: error });
	}
	let fd: number | undefined;
	try {
		const uid = process.getuid?.();
		const cwd = lstatSync(process.cwd());
		if (uid === undefined || !cwd.isDirectory() || cwd.uid !== uid || (cwd.mode & 0o7777) !== 0o700
			|| !entry.isFile() || entry.isSymbolicLink() || entry.uid !== uid
			|| (entry.mode & 0o7777) !== 0o600 || entry.nlink !== 1 || entry.size > 256) throw new Error("unsafe request");
		fd = openSync(request, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const opened = fstatSync(fd);
		if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino
			|| opened.uid !== uid || (opened.mode & 0o7777) !== 0o600
			|| opened.nlink !== 1 || opened.size > 256) throw new Error("changed request");
		const bytes = Buffer.alloc(257);
		const size = readSync(fd, bytes, 0, bytes.length, 0);
		if (size !== opened.size || size > 256) throw new Error("invalid request length");
		const value: unknown = JSON.parse(bytes.subarray(0, size).toString("utf8"));
		if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid request shape");
		const record = value as Record<string, unknown>;
		if (Object.keys(record).length !== 2 || !Object.hasOwn(record, "format") || !Object.hasOwn(record, "mode")
			|| record.format !== 1 || (record.mode !== "helper-self-test" && record.mode !== "owner-self-test"
				&& record.mode !== "state-self-test")) throw new Error("invalid request mode");
		return record.mode;
	} catch (error) {
		throw new Error("Invalid collision qualification request", { cause: error });
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
}
const qualification = qualificationRequested();

test("fixed helper source exists before any native preparation or invocation", () => {
	expect(existsSync(wrapper)).toBe(true);
});
test("fixed independent owner source exists before any native preparation or invocation", () => {
	expect(existsSync(owner)).toBe(true);
});
test("fixed state component source exists before any native preparation or invocation", () => {
	expect(existsSync(state)).toBe(true);
});

// Preparation is a separate bounded operation. Never compile or run normal jobs here.
describe.skipIf(process.platform !== "linux" || process.arch !== "x64" || !existsSync(wrapper) || qualification !== "helper-self-test")("qualification-only fixed helper no-fork controls (ordinary runs skip; not retirement evidence)", () => {
	for (const [name, selector] of cases) {
		function executable(): string {
			const recipe = {
				...supervisorExecCollisionRecipe("bun-linux-x64", hash(readFileSync(wrapper)),
					hash(readFileSync(join(root, "native/xfoil-supervisor/main.c"))), name),
				builderSha256: hash(readFileSync(join(root, "scripts/native-supervisor.ts"))),
				resolverSha256: hash(readFileSync(join(root, "scripts/native-opentui.ts"))),
				manifestSha256: hash(readFileSync(join(root, "scripts/native-supervisor-manifest.ts"))),
				fixture: false,
			};
			const key = hash(JSON.stringify(recipe));
			const directory = join(root, "node_modules/.cache/aerotui-native",
				`supervisor-exec-collision-test-bun-linux-x64-${key}`);
			const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
			expect(manifest.key).toBe(key);
			expect(manifest.recipe).toEqual(recipe);
			expect(hash(readFileSync(join(directory, "helper")))).toBe(manifest.sha256);
			return join(directory, "helper");
		}
		test(`${name}: shared LAUNCH/RELEASE validators accept controls and reject corruptions`, () => {
			const cwd = mkdtempSync(join(tmpdir(), "collision-selftest-"));
			const result = JSON.parse(execFileSync(executable(), ["exec-collision-self-test"], {
				cwd, timeout: 2000, maxBuffer: 65536, encoding: "utf8", env: {},
			}));
			expect(result.compiledCase).toBe(selector);
			expect(result.forked).toBe(false);
			expect(result.failed).toBe(0);
			expect(result.passed).toBeGreaterThanOrEqual(40);
			expect(readdirSync(cwd)).toEqual([]);
			console.log(JSON.stringify({ name, ...result, noFilesCreated: true, evidence: "synthetic-parser-only" }));
		});
		test(`${name}: invalid arguments reject without file creation`, () => {
			const cwd = mkdtempSync(join(tmpdir(), "collision-invalid-"));
			const binary = executable();
			for (const args of [
				[], ["--abi"], ["exec-collision-self-test", "extra"], ["unknown"],
				["--case", name], ["--abi", "1", "--timeout-ms", "86400000", "--inactivity-ms", "0", "--", "relative"],
				["--abi", "1", "--timeout-ms", "1", "--inactivity-ms", "0", "--", "/missing"],
				["--abi", "1", "--timeout-ms", "86400000", "--inactivity-ms", "0", "--", "/missing", "arbitrary"],
			]) {
				let status: number | null = null;
				try {
					execFileSync(binary, args, { cwd, timeout: 2000, maxBuffer: 65536, stdio: "pipe", env: {} });
				} catch (error) {
					const failure = error as { status: number | null; signal: string | null; stdout: Buffer; stderr: Buffer };
					status = failure.status;
					expect(failure.signal).toBeNull();
					expect(failure.stdout.length).toBe(0);
					expect(failure.stderr.length).toBe(0);
				}
				expect(status).toBe(70);
				expect(readdirSync(cwd)).toEqual([]);
			}
		});
	}
});

describe.skipIf(process.platform !== "linux" || process.arch !== "x64" || !existsSync(state) || qualification !== "state-self-test")("qualification-only state component (synthetic metadata, not retirement evidence)", () => {
	function executable(): string {
		const recipe = {
			...supervisorExecCollisionStateRecipe("bun-linux-x64", hash(readFileSync(state)),
				hash(readFileSync(join(root, "native/xfoil-supervisor/main.c")))),
			builderSha256: hash(readFileSync(join(root, "scripts/native-supervisor.ts"))),
			resolverSha256: hash(readFileSync(join(root, "scripts/native-opentui.ts"))),
			manifestSha256: hash(readFileSync(join(root, "scripts/native-supervisor-manifest.ts"))),
			fixture: false,
		};
		const key = hash(JSON.stringify(recipe));
		const directory = join(root, "node_modules/.cache/aerotui-native",
			`supervisor-exec-collision-state-test-bun-linux-x64-${key}`);
		const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
		expect(manifest.key).toBe(key);
		expect(manifest.recipe).toEqual(recipe);
		expect(hash(readFileSync(join(directory, "helper")))).toBe(manifest.sha256);
		return join(directory, "helper");
	}
	test("state exec-report and terminal controls require no invalid settlement", () => {
		const cwd = mkdtempSync(join(tmpdir(), "collision-state-selftest-"));
		const binary = executable();
		let stdout: string;
		try {
			stdout = execFileSync(binary, ["exec-collision-state-self-test"], {
				cwd, timeout: 2000, maxBuffer: 65536, encoding: "utf8", env: {},
			});
		} catch (error) {
			const failure = error as { status: number | null; signal: string | null; stdout: string; stderr: string };
			// Preserve the actual component RED, not merely the surrounding Bun stack.
			console.log(JSON.stringify({ evidence: "state-component-child", status: failure.status,
				signal: failure.signal, stdout: failure.stdout, stderr: failure.stderr }));
			expect(readdirSync(cwd)).toEqual([]);
			throw error;
		}
		const result = JSON.parse(stdout);
		expect(result.forked).toBe(false);
		expect(result.componentOnly).toBe(true);
		expect(result.failed).toBe(0);
		expect(result.passed).toBeGreaterThanOrEqual(25);
		expect(readdirSync(cwd)).toEqual([]);
		console.log(JSON.stringify({ ...result, noFilesCreated: true, evidence: "synthetic-state-only" }));
	});
	test("state invalid arguments reject silently before clock or pipe effects", () => {
		const binary = executable();
		for (const args of [
			[], ["unknown"], ["exec-collision-state-self-test", "extra"], ["exec-collision-self-test"],
			["--abi"], ["--case", "state-self-test"],
			["--abi", "1", "--timeout-ms", "1", "--inactivity-ms", "0", "--", "/missing"],
			["state-self-test"],
		]) {
			const cwd = mkdtempSync(join(tmpdir(), "collision-state-invalid-"));
			let status: number | null = null;
			try {
				execFileSync(binary, args, { cwd, timeout: 2000, maxBuffer: 65536, stdio: "pipe", env: {} });
			} catch (error) {
				const failure = error as { status: number | null; signal: string | null; stdout: Buffer; stderr: Buffer };
				status = failure.status;
				expect(failure.signal).toBeNull();
				expect(failure.stdout.length).toBe(0);
				expect(failure.stderr.length).toBe(0);
			}
			expect(status).toBe(70);
			expect(readdirSync(cwd)).toEqual([]);
		}
	});
});

describe.skipIf(process.platform !== "linux" || process.arch !== "x64" || !existsSync(owner) || qualification !== "owner-self-test")("qualification-only independent owner no-fork controls (not containment evidence)", () => {
	function executable(): string {
		const recipe = {
			...supervisorExecCollisionOwnerRecipe("bun-linux-x64", hash(readFileSync(owner)),
				hash(readFileSync(join(root, "native/xfoil-supervisor/fixture.c")))),
			builderSha256: hash(readFileSync(join(root, "scripts/native-supervisor.ts"))),
			resolverSha256: hash(readFileSync(join(root, "scripts/native-opentui.ts"))),
			manifestSha256: hash(readFileSync(join(root, "scripts/native-supervisor-manifest.ts"))),
			fixture: false,
		};
		const key = hash(JSON.stringify(recipe));
		const directory = join(root, "node_modules/.cache/aerotui-native",
			`supervisor-exec-collision-owner-test-bun-linux-x64-${key}`);
		const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
		expect(manifest.key).toBe(key);
		expect(manifest.recipe).toEqual(recipe);
		expect(hash(readFileSync(join(directory, "helper")))).toBe(manifest.sha256);
		return join(directory, "helper");
	}
	test("independent witness parser and ownership decision synthetic controls", () => {
		const cwd = mkdtempSync(join(tmpdir(), "collision-owner-selftest-"));
		const result = JSON.parse(execFileSync(executable(), ["exec-collision-self-test"], {
			cwd, timeout: 2000, maxBuffer: 65536, encoding: "utf8", env: {},
		}));
		expect(result.passed).toBeGreaterThanOrEqual(100);
		expect(result.failed).toBe(0);
		expect(result.forked).toBe(false);
		expect(readdirSync(cwd)).toEqual([]);
		console.log(JSON.stringify({ ...result, noFilesCreated: true, evidence: "synthetic-owner-only" }));
	});
	test("owner invalid arguments reject before filesystem or process effects", () => {
		const cwd = mkdtempSync(join(tmpdir(), "collision-owner-invalid-"));
		const binary = executable();
		for (const args of [
			[], ["unknown"], ["exec-collision-self-test", "extra"], ["exec-collision"],
			["exec-collision", "unknown", "/missing-helper", "/missing-fixture"],
			["exec-collision", "clean-exit7", "relative", "/missing-fixture"],
			["exec-collision", "clean-exit7", "/missing-helper", "relative"],
			["exec-collision", "clean-exit7", "/missing-helper", "/missing-fixture", "extra"],
		]) {
			let status: number | null = null;
			try {
				execFileSync(binary, args, { cwd, timeout: 2000, maxBuffer: 65536, stdio: "pipe", env: {} });
			} catch (error) {
				const failure = error as { status: number | null; signal: string | null; stdout: Buffer; stderr: Buffer };
				status = failure.status;
				expect(failure.signal).toBeNull();
				expect(failure.stdout.length).toBe(0);
				expect(failure.stderr.length).toBe(0);
			}
			expect(status).toBe(70);
			expect(readdirSync(cwd)).toEqual([]);
		}
	});
});
