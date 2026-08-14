import { describe, expect, test } from "bun:test";
import {
	CLIPBOARD_READ_TIMEOUT_MS,
	MAX_CLIPBOARD_BYTES,
	clipboardReadCandidates,
	readSystemClipboard,
	runClipboardCommand,
	type ClipboardRunner,
} from "../../learn/clipboard";

describe("clipboardReadCandidates", () => {
	test("Linux candidates run wl-paste → xclip → xsel in that order", () => {
		expect(clipboardReadCandidates("linux")).toEqual([
			["wl-paste"],
			["xclip", "-selection", "clipboard", "-o"],
			["xsel", "-ob"],
		]);
	});

	test("macOS uses pbpaste", () => {
		expect(clipboardReadCandidates("darwin")).toEqual([["pbpaste"]]);
	});

	test("Windows uses a fixed-argv PowerShell command forcing UTF-8 no-BOM stdout", () => {
		// PowerShell 5 writes UTF-16LE to a redirected stdout. The fixed command
		// sets [Console]::OutputEncoding to a BOM-less UTF-8 encoding BEFORE
		// Get-Clipboard -Raw, so the piped bytes decode correctly as UTF-8 by
		// the (UTF-8) TextDecoder. The argv is a single literal string — no
		// clipboard data is ever shell-interpolated into it.
		expect(clipboardReadCandidates("win32")).toEqual([
			[
				"powershell.exe",
				"-NoProfile",
				"-Command",
				"[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Get-Clipboard -Raw",
			],
		]);
	});
});

describe("readSystemClipboard candidate sequencing", () => {
	test("the first successful candidate wins and later ones are never tried", async () => {
		const calls: string[][] = [];
		const runner: ClipboardRunner = async (cmd) => {
			calls.push(cmd);
			return cmd[0] === "wl-paste" ? "hello" : null;
		};

		const text = await readSystemClipboard({ runner, platform: "linux" });

		expect(text).toBe("hello");
		expect(calls).toEqual([["wl-paste"]]);
	});

	test("an empty clipboard resolves to an empty string, not null", async () => {
		const runner: ClipboardRunner = async () => "";

		expect(await readSystemClipboard({ runner, platform: "linux" })).toBe("");
	});

	test("a null (nonzero/missing/timeout) result falls through to the next candidate", async () => {
		const calls: string[][] = [];
		const runner: ClipboardRunner = async (cmd) => {
			calls.push(cmd);
			return cmd[0] === "xclip" ? "fallback" : null;
		};

		const text = await readSystemClipboard({ runner, platform: "linux" });

		expect(text).toBe("fallback");
		expect(calls).toEqual([
			["wl-paste"],
			["xclip", "-selection", "clipboard", "-o"],
		]);
	});

	test("a throwing runner falls through to the next candidate", async () => {
		const runner: ClipboardRunner = async (cmd) => {
			if (cmd[0] === "wl-paste") throw new Error("spawn failed");
			return "survived";
		};

		expect(await readSystemClipboard({ runner, platform: "linux" })).toBe("survived");
	});

	test("null from every candidate resolves null", async () => {
		const runner: ClipboardRunner = async () => null;

		expect(await readSystemClipboard({ runner, platform: "linux" })).toBeNull();
	});

	test("the runner receives the bounded-output and timeout options", async () => {
		let received: unknown;
		const runner: ClipboardRunner = async (_cmd, opts) => {
			received = opts;
			return null;
		};

		await readSystemClipboard({ runner, platform: "linux", maxBytes: 42, timeoutMs: 7 });

		expect(received).toEqual({ maxBytes: 42, timeoutMs: 7 });
	});

	test("a fake runner's UTF-8 non-ASCII payload passes through undamaged", async () => {
		// The reader contract is raw text: whatever the helper's UTF-8 stdout
		// decodes to (the win32 command forces UTF-8 no-BOM so this holds there
		// too) must surface byte-for-byte identical. Multibyte payloads prove
		// no ASCII-only assumption anywhere in the chain.
		const payload = "héllo wörld → 世界 ✓";
		const runner: ClipboardRunner = async () => payload;

		expect(await readSystemClipboard({ runner, platform: "win32" })).toBe(payload);
	});
});

describe.skipIf(process.platform === "win32")("runClipboardCommand (real subprocess)", () => {
	test("a missing command resolves null instead of throwing", async () => {
		const text = await runClipboardCommand(["aerotui-no-such-clipboard-binary"], {
			timeoutMs: 500,
		});

		expect(text).toBeNull();
	});

	test("a nonzero exit resolves null", async () => {
		const text = await runClipboardCommand(["false"], { timeoutMs: 500 });

		expect(text).toBeNull();
	});

	test("exit 0 with output resolves the text", async () => {
		const text = await runClipboardCommand(["sh", "-c", "printf hello"], { timeoutMs: 500 });

		expect(text).toBe("hello");
	});

	test("exit 0 with empty output resolves an empty string", async () => {
		const text = await runClipboardCommand(["true"], { timeoutMs: 500 });

		expect(text).toBe("");
	});

	test("UTF-8 multibyte stdout decodes without corruption", async () => {
		// The decode step is UTF-8: same as the BOM-less UTF-8 the Windows
		// command is forced to emit, so a multibyte payload must survive
		// byte-for-byte through the real spawn/read/decode path.
		const text = await runClipboardCommand(["sh", "-c", "printf 'héllo → 世界'"], {
			timeoutMs: 500,
		});

		expect(text).toBe("héllo → 世界");
	});

	test("a hanging process is killed after the timeout and resolves null", async () => {
		const started = Date.now();
		const text = await runClipboardCommand(["sleep", "5"], { timeoutMs: 150 });
		const elapsed = Date.now() - started;

		expect(text).toBeNull();
		expect(elapsed).toBeLessThan(3000);
	}, 10_000);

	test("output beyond the byte bound resolves null", async () => {
		const text = await runClipboardCommand(["sh", "-c", "yes x | head -c 2000"], {
			maxBytes: 100,
			timeoutMs: 2000,
		});

		expect(text).toBeNull();
	});
});

describe("clipboard defaults", () => {
	test("the exported constants bound the read", () => {
		expect(MAX_CLIPBOARD_BYTES).toBeGreaterThan(0);
		expect(CLIPBOARD_READ_TIMEOUT_MS).toBeGreaterThan(0);
	});
});
