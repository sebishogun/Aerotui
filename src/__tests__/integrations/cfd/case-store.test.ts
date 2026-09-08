import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
	CASE_MARKER_FILE,
	createCfdCaseStore,
	getCfdCaseRoot,
} from "../../../integrations/cfd/case-store";
import { CfdError } from "../../../integrations/cfd/errors";

let home = "";

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "aerotui-case-store-"));
	process.env.AEROTUI_HOME = home;
});

afterEach(() => {
	delete process.env.AEROTUI_HOME;
	if (home) rmSync(home, { recursive: true, force: true });
});

describe("CFD case-store creation", () => {
	test("defaults each backend to its explicit-preset root and honors the case prefix", () => {
		const store = createCfdCaseStore({ backend: "su2", casePrefix: "su2-run-" });
		const caseDir = store.createCase();

		expect(store.root).toBe(getCfdCaseRoot("su2"));
		expect(store.root).toBe(resolve(home, "cfd", "runs", "su2"));
		expect(dirname(caseDir)).toBe(store.root);
		expect(caseDir.split(/[\\/]/).at(-1)?.startsWith("su2-run-")).toBe(true);
	});

	test("creates collision-safe owner-private directories", () => {
		const store = createCfdCaseStore({ backend: "openfoam", casePrefix: "owned-" });
		const directories = Array.from({ length: 32 }, () => store.createCase());

		expect(new Set(directories).size).toBe(directories.length);
		for (const caseDir of directories) {
			expect(lstatSync(caseDir).isDirectory()).toBe(true);
			if (process.platform !== "win32") {
				expect(lstatSync(caseDir).mode & 0o077).toBe(0);
			}
		}
		if (process.platform !== "win32") {
			expect(lstatSync(store.root).mode & 0o077).toBe(0);
		}
	});

	test("publishes a complete activity marker by atomic rename", () => {
		const createdAt = 1_725_000_000_000;
		const store = createCfdCaseStore({
			backend: "su2",
			casePrefix: "case-",
			now: () => createdAt,
		});
		const caseDir = store.createCase();
		const markerPath = join(caseDir, CASE_MARKER_FILE);
		const marker = JSON.parse(readFileSync(markerPath, "utf8")) as Record<string, unknown>;

		expect(marker).toMatchObject({ backend: "su2", pid: process.pid, createdAt });
		expect(typeof marker.token).toBe("string");
		expect((marker.token as string).length).toBeGreaterThan(0);
		expect(readdirSync(caseDir).filter((name) => name.includes(".tmp"))).toEqual([]);
		if (process.platform !== "win32") {
			expect(lstatSync(markerPath).mode & 0o077).toBe(0);
		}
	});

	test("rejects a prefix that can escape or alias the owned namespace", () => {
		expect(() => createCfdCaseStore({ backend: "su2", casePrefix: "../case-" })).toThrow(
			/invalid case prefix/i,
		);
		expect(() => createCfdCaseStore({ backend: "su2", casePrefix: "" })).toThrow(
			/invalid case prefix/i,
		);
	});
});

describe("CFD case-store retention", () => {
	test("applies age first and then keeps only the newest completed cases", () => {
		const now = 1_725_000_000_000;
		const store = createCfdCaseStore({
			backend: "su2",
			casePrefix: "case-",
			root: join(home, "retention"),
			retainedCaseCount: 2,
			retainedCaseMaxAgeMs: 1_000,
			now: () => now,
		});
		const completed = (ageMs: number): string => {
			const caseDir = store.createCase();
			expect(store.completeCase(caseDir)).toBe(true);
			const seconds = (now - ageMs) / 1_000;
			utimesSync(caseDir, seconds, seconds);
			return caseDir;
		};
		const newest = completed(100);
		const secondNewest = completed(200);
		const countExcess = completed(300);
		const agedOut = completed(1_001);

		expect(store.pruneCases()).toBe(2);
		expect(existsSync(newest)).toBe(true);
		expect(existsSync(secondNewest)).toBe(true);
		expect(existsSync(countExcess)).toBe(false);
		expect(existsSync(agedOut)).toBe(false);
	});

	test("protects live owners and removes stale or malformed markers", () => {
		const livePid = 101;
		const store = createCfdCaseStore({
			backend: "openfoam",
			casePrefix: "case-",
			root: join(home, "liveness"),
			ownerPid: livePid,
			isPidAlive: (pid) => pid === livePid,
		});
		const live = store.createCase();
		const stale = store.createCase();
		writeFileSync(
			join(stale, CASE_MARKER_FILE),
			JSON.stringify({ backend: "openfoam", pid: 202, token: "stale", createdAt: Date.now() }),
		);
		const malformed = store.createCase();
		writeFileSync(join(malformed, CASE_MARKER_FILE), "{ not json");

		expect(store.pruneCases()).toBe(2);
		expect(existsSync(live)).toBe(true);
		expect(existsSync(stale)).toBe(false);
		expect(existsSync(malformed)).toBe(false);
	});

	test("never follows case or marker symlinks outside the store", () => {
		if (process.platform === "win32") return;
		const store = createCfdCaseStore({
			backend: "su2",
			casePrefix: "case-",
			root: join(home, "symlink-root"),
		});
		const completed = store.createCase();
		expect(store.completeCase(completed)).toBe(true);
		const outside = join(home, "outside");
		mkdirSync(outside);
		const precious = join(outside, "precious.txt");
		writeFileSync(precious, "keep");
		const caseLink = join(store.root, "case-link");
		symlinkSync(outside, caseLink, "dir");

		const markerLinkCase = store.createCase();
		rmSync(join(markerLinkCase, CASE_MARKER_FILE));
		const outsideMarker = join(outside, "marker.json");
		writeFileSync(
			outsideMarker,
			JSON.stringify({ backend: "su2", pid: process.pid, token: "outside", createdAt: Date.now() }),
		);
		symlinkSync(outsideMarker, join(markerLinkCase, CASE_MARKER_FILE));

		expect(store.pruneCases()).toBe(1);
		expect(lstatSync(caseLink).isSymbolicLink()).toBe(true);
		expect(readFileSync(precious, "utf8")).toBe("keep");
		expect(readFileSync(outsideMarker, "utf8")).toContain("outside");
	});

	test("refuses a symlink planted at the store root", () => {
		if (process.platform === "win32") return;
		const outside = join(home, "outside-root");
		mkdirSync(outside);
		const linkedRoot = join(home, "linked-root");
		symlinkSync(outside, linkedRoot, "dir");
		const store = createCfdCaseStore({ backend: "su2", casePrefix: "case-", root: linkedRoot });

		expect(() => store.createCase()).toThrow(/symbolic link/i);
		expect(readdirSync(outside)).toEqual([]);
	});
});

describe("CFD case-store ownership boundaries", () => {
	test("completes only direct owned cases", () => {
		const store = createCfdCaseStore({ backend: "su2", casePrefix: "case-" });
		const owned = store.createCase();
		const outside = join(home, "caller-case");
		mkdirSync(outside);
		writeFileSync(join(outside, CASE_MARKER_FILE), "caller data");

		expect(store.completeCase(owned)).toBe(true);
		expect(existsSync(join(owned, CASE_MARKER_FILE))).toBe(false);
		expect(store.completeCase(outside)).toBe(false);
		expect(readFileSync(join(outside, CASE_MARKER_FILE), "utf8")).toBe("caller data");
	});

	test("keeps caller-owned paths outside pruning and refuses managed or symlink paths", () => {
		const store = createCfdCaseStore({ backend: "openfoam", casePrefix: "case-" });
		const managed = store.createCase();
		const caller = join(home, "caller");
		mkdirSync(caller);

		expect(store.assertCallerOwnedCaseDir(caller)).toBe(resolve(caller));
		expect(() => store.assertCallerOwnedCaseDir(managed)).toThrow(CfdError);
		expect(() => store.assertCallerOwnedCaseDir(join(store.root, "future-case"))).toThrow(
			/outside the managed root/i,
		);

		if (process.platform !== "win32") {
			const callerLink = join(home, "caller-link");
			symlinkSync(caller, callerLink, "dir");
			expect(() => store.assertCallerOwnedCaseDir(callerLink)).toThrow(/symbolic link/i);
		}
	});
});
