/**
 * System-clipboard copy from the TUI — the "copy button" for code/command blocks.
 *
 * Primary path is the OSC-52 terminal escape: the terminal itself puts the text
 * on the system clipboard, so it works locally AND over SSH with no external
 * process. We also expose a best-effort native fallback (wl-copy / xclip / pbcopy)
 * for terminals with OSC-52 disabled. The escape builder is pure + unit-tested.
 */

import type { Subprocess } from "bun";

/**
 * Build the OSC-52 "set clipboard" escape sequence for `text`. The payload is
 * base64-encoded per the xterm spec: `ESC ] 52 ; c ; <base64> BEL`.
 * `c` selects the clipboard ("c") vs primary selection ("p").
 */
export function osc52(text: string, selection: "c" | "p" = "c"): string {
	const b64 = Buffer.from(text, "utf8").toString("base64");
	return `\x1b]52;${selection};${b64}\x07`;
}

/**
 * Copy `text` to the system clipboard. Writes the OSC-52 escape via the provided
 * raw writer (the TUI's terminal write), and also fires a native helper as a
 * belt-and-braces fallback. Returns the method(s) attempted for status display.
 */
export async function copyToClipboard(
	text: string,
	writeRaw: (data: string) => void,
): Promise<"osc52" | "native" | "both"> {
	let osc = false;
	try {
		writeRaw(osc52(text));
		osc = true;
	} catch {
		/* terminal raw-write unavailable — fall through to native */
	}

	const native = await nativeCopy(text).catch(() => false);
	if (osc && native) return "both";
	return native ? "native" : "osc52";
}

/** Best-effort native clipboard via the platform helper; resolves false on failure. */
async function nativeCopy(text: string): Promise<boolean> {
	const candidates: string[][] =
		process.platform === "darwin"
			? [["pbcopy"]]
			: process.platform === "win32"
				? [["clip"]]
				: [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "-ib"]];
	for (const cmd of candidates) {
		try {
			const proc = Bun.spawn(cmd, { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
			proc.stdin.write(text);
			await proc.stdin.end();
			const code = await proc.exited;
			if (code === 0) return true;
		} catch {
			/* try the next helper */
		}
	}
	return false;
}

// =============================================================================
// System-clipboard READ — the Ctrl+V path for VimInput.
// =============================================================================

/** Upper bound on bytes read from a clipboard helper (kills the process above it). */
export const MAX_CLIPBOARD_BYTES = 1_048_576;

/** A clipboard helper that hangs (wl-paste waiting on a wayland proxy) is killed after this. */
export const CLIPBOARD_READ_TIMEOUT_MS = 1_000;

/**
 * Runs one clipboard helper command and resolves its trimmed-limit stdout.
 * Resolves the decoded text on success — INCLUDING an empty string when the
 * clipboard is empty — and null on any failure (missing command, nonzero
 * exit, output beyond `maxBytes`, timeout, or a thrown error). The argv is
 * passed to Bun.spawn directly: clipboard data is never shell-interpolated.
 */
export type ClipboardRunner = (
	cmd: string[],
	options: { maxBytes: number; timeoutMs: number },
) => Promise<string | null>;

/**
 * Platform-ordered read candidates. Linux prefers Wayland (wl-paste) before
 * the X11 fallbacks (xclip, then xsel); macOS and Windows each have a single
 * helper. Every argv is a fixed literal — no data flows into it.
 *
 * The Windows command pins `[Console]::OutputEncoding` to a BOM-less UTF-8
 * encoding BEFORE `Get-Clipboard -Raw`: PowerShell 5 writes UTF-16LE to a
 * redirected stdout, which the UTF-8 TextDecoder would garble. With the
 * output encoding forced, the piped bytes decode correctly.
 */
export function clipboardReadCandidates(
	platform: NodeJS.Platform = process.platform,
): string[][] {
	switch (platform) {
		case "darwin":
			return [["pbpaste"]];
		case "win32":
			return [
				[
					"powershell.exe",
					"-NoProfile",
					"-Command",
					"[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Get-Clipboard -Raw",
				],
			];
		default:
			return [
				["wl-paste"],
				["xclip", "-selection", "clipboard", "-o"],
				["xsel", "-ob"],
			];
	}
}

/**
 * Read the system clipboard, trying each platform candidate in order and
 * falling through on failure. Resolves the first successful candidate's text
 * (an empty string when the clipboard is empty) or null when every candidate
 * fails. The runner is injectable for unit tests; the default is
 * {@link runClipboardCommand}.
 */
export async function readSystemClipboard(options?: {
	runner?: ClipboardRunner;
	platform?: NodeJS.Platform;
	maxBytes?: number;
	timeoutMs?: number;
}): Promise<string | null> {
	const run = options?.runner ?? runClipboardCommand;
	const maxBytes = options?.maxBytes ?? MAX_CLIPBOARD_BYTES;
	const timeoutMs = options?.timeoutMs ?? CLIPBOARD_READ_TIMEOUT_MS;
	for (const cmd of clipboardReadCandidates(options?.platform)) {
		let text: string | null;
		try {
			text = await run(cmd, { maxBytes, timeoutMs });
		} catch {
			text = null; // a throwing helper falls through like any other failure
		}
		if (text !== null) return text;
	}
	return null;
}

/**
 * Spawn one clipboard helper with stdout piped and stderr ignored, read up to
 * `maxBytes`, and kill it on timeout. Never throws: every failure mode
 * resolves null so callers can simply fall through to the next candidate.
 */
export async function runClipboardCommand(
	cmd: string[],
	options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<string | null> {
	const maxBytes = options.maxBytes ?? MAX_CLIPBOARD_BYTES;
	const timeoutMs = options.timeoutMs ?? CLIPBOARD_READ_TIMEOUT_MS;
	let proc: Subprocess<"ignore", "pipe", "ignore"> | undefined;
	try {
		proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
	} catch {
		return null; // missing command / spawn failure
	}
	let resolveDeadline: ((result: "timeout") => void) | undefined;
	const deadline = new Promise<"timeout">((resolve) => {
		resolveDeadline = resolve;
	});
	// On timeout: resolve the race (bounded latency even if the helper ignores
	// SIGTERM) AND kill the process so the abandoned read settles.
	const timer = setTimeout(() => {
		resolveDeadline?.("timeout");
		try {
			proc?.kill();
		} catch {
			/* already gone */
		}
	}, timeoutMs);
	try {
		const settled = await Promise.race([
			Promise.all([proc.exited, collectStdout(proc.stdout, maxBytes)]).then(
				([code, text]) => ({ code, text }),
			),
			deadline,
		]);
		if (settled === "timeout") return null;
		if (settled.code !== 0 || settled.text === null) return null;
		return new TextDecoder().decode(settled.text);
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
		try {
			proc?.kill();
		} catch {
			/* already gone */
		}
	}
}

/**
 * Read a subprocess stdout stream up to `maxBytes`. Resolves null when the
 * output exceeds the bound (the caller kills the process); the bounded read
 * also keeps a runaway helper from buffering the whole pipe into memory.
 */
async function collectStdout(
	stream: ReadableStream<Uint8Array<ArrayBuffer>>,
	maxBytes: number,
): Promise<Uint8Array | null> {
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return Buffer.concat(chunks, total);
			if (value.length === 0) continue;
			if (total + value.length > maxBytes) return null;
			chunks.push(value);
			total += value.length;
		}
	} catch {
		return null;
	} finally {
		reader.releaseLock();
	}
}
