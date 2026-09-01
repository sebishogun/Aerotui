/**
 * F1 — cross-platform command-existence helper.
 *
 * AI CLI detection (`checkTool`, bun/npm prerequisites) used `Bun.spawn(["which",
 * command])` directly, which has no `which` on Windows. One injectable helper must
 * serve all callers: a PATH lookup first (Bun.which, which resolves .exe/PATHEXT on
 * Windows), then a platform-correct shell fallback (`where` on win32, `which`
 * elsewhere). The platform/lookup/runner are injectable so win32 semantics are
 * tested without Windows.
 */
import { describe, expect, test } from "bun:test";
import { resolveCommandPath } from "../../core/paths";

function fakeRun(recorder: { cmd: string; args: string[] }[]) {
	return (cmd: string, args: string[]): { status: number | null; stdout: string } => {
		recorder.push({ cmd, args });
		return { status: 0, stdout: `/usr/bin/${args[0] ?? cmd}\n` };
	};
}

describe("resolveCommandPath (cross-platform command existence)", () => {
	test("an injected PATH lookup wins and no shell fallback runs", () => {
		const ran: { cmd: string; args: string[] }[] = [];
		const found = resolveCommandPath("claude", {
			lookup: (cmd) => (cmd === "claude" ? "C:\\Program Files\\claude.exe" : null),
			run: fakeRun(ran),
		});
		expect(found).toBe("C:\\Program Files\\claude.exe");
		expect(ran).toEqual([]);
	});

	test("win32 shell fallback uses `where`, posix uses `which`", () => {
		const winRuns: { cmd: string; args: string[] }[] = [];
		const posixRuns: { cmd: string; args: string[] }[] = [];
		expect(
			resolveCommandPath("opencode", { platform: "win32", lookup: () => null, run: fakeRun(winRuns) }),
		).toBe("/usr/bin/opencode");
		expect(
			resolveCommandPath("opencode", { platform: "linux", lookup: () => null, run: fakeRun(posixRuns) }),
		).toBe("/usr/bin/opencode");
		expect(winRuns).toEqual([{ cmd: "where", args: ["opencode"] }]);
		expect(posixRuns).toEqual([{ cmd: "which", args: ["opencode"] }]);
	});

	test("fallback failure yields null even when the lookup found nothing", () => {
		const found = resolveCommandPath("nope", {
			lookup: () => null,
			run: () => ({ status: 1, stdout: "" }),
		});
		expect(found).toBeNull();
	});

	test("a whitespace-padded fallback path is trimmed", () => {
		const found = resolveCommandPath("bun", {
			lookup: () => null,
			run: () => ({ status: 0, stdout: "  /opt/bun/bin/bun\n\n" }),
		});
		expect(found).toBe("/opt/bun/bin/bun");
	});

	test("a throwing PATH lookup falls back to the shell finder instead of failing", () => {
		const ran: { cmd: string; args: string[] }[] = [];
		const found = resolveCommandPath("git", {
			lookup: () => {
				throw new Error("Bun.which unavailable");
			},
			run: fakeRun(ran),
		});
		expect(found).toBe("/usr/bin/git");
		expect(ran).toEqual([{ cmd: "which", args: ["git"] }]);
	});

	test("default lookup resolves a real PATH binary", () => {
		if (process.platform === "win32") return;
		expect(resolveCommandPath("sh")).toBeTruthy();
		expect(resolveCommandPath("definitely-not-a-real-command-xyz")).toBeNull();
	});
});