/**
 * System-clipboard copy from the TUI — the "copy button" for code/command blocks.
 *
 * Primary path is the OSC-52 terminal escape: the terminal itself puts the text
 * on the system clipboard, so it works locally AND over SSH with no external
 * process. We also expose a best-effort native fallback (wl-copy / xclip / pbcopy)
 * for terminals with OSC-52 disabled. The escape builder is pure + unit-tested.
 */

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
