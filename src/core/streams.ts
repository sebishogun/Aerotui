/**
 * Safe, bounded reading of a probe stream.
 *
 * Async probes (dependency checker, docker, MCP validation) read subprocess
 * stdout/stderr. A stream can REJECT when the child is killed mid-read (or the
 * fd is closed abruptly); an unhandled rejection from a race-losing read would
 * crash the process. This helper never rejects, never throws, and stops at a
 * byte bound so a held-open/slow fd cannot grow memory without limit.
 */

const DEFAULT_MAX_BYTES = 64 * 1024;

/**
 * Read a stream to completion (or up to `maxBytes`), returning its text.
 * Resolves "" only for a null stream or an immediate rejection; partial text
 * decoded before a mid-read rejection is KEPT (a race-losing read must not
 * discard diagnostics). The bound counts BYTES (multibyte text would
 * otherwise under-count memory by up to 3×); on reaching it the reader is
 * cancelled so an endless stream stops producing. The decoder tail is always
 * flushed: a multibyte sequence split at the end/bound surfaces as U+FFFD
 * instead of silently vanishing. Never rejects, never throws.
 */
export async function readStreamTextSafe(
	stream: ReadableStream<Uint8Array> | null | undefined,
	maxBytes = DEFAULT_MAX_BYTES,
): Promise<string> {
	if (!stream) return "";
	// Per-call decoder: a shared instance would leak a partial multibyte tail
	// from one read into the next, corrupting interleaved/concurrent reads.
	const decoder = new TextDecoder();
	const reader = stream.getReader();
	const chunks: string[] = [];
	let total = 0;
	let boundReached = false;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			const piece = decoder.decode(value, { stream: true });
			chunks.push(piece);
			total += value.byteLength;
			if (total >= maxBytes) {
				boundReached = true;
				break;
			}
		}
	} catch {
		/* Stream rejected mid-read (child killed, fd closed): keep the chunks
		 * decoded so far — diagnostics must not vanish with the pipe. */
	}
	if (boundReached) {
		// Stop the source and release the reader. cancel() can reject (source
		// teardown errors) — never surface that as an unhandled rejection.
		void reader.cancel().catch(() => {});
	}
	chunks.push(decoder.decode());
	return chunks.join("");
}

export interface BoundedSpawnResult {
	status: number | null;
	stdout: string;
	stderr: string;
	/** The terminating signal if the child died by signal (e.g. timeout kill). */
	signalCode?: NodeJS.Signals | null;
}

/**
 * Spawn a command with captured stdout/stderr, bounded by `timeoutMs`: on
 * timeout the child is killed AND reaped (killed-but-unwaited processes linger
 * as zombies). Never rejects, never throws, reads via `readStreamTextSafe` so
 * a stream rejection during the kill cannot surface as an unhandled promise.
 * env is passed explicitly so runtime PATH changes are honored. The result
 * carries `signalCode` so callers can distinguish a timeout kill from a crash.
 */
export async function spawnBoundedText(
	cmd: string,
	args: string[],
	opts: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<BoundedSpawnResult | null> {
	try {
		const proc = Bun.spawn([cmd, ...args], {
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, ...(opts.env ?? {}) },
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<null>((resolve) => {
			timer = setTimeout(() => {
				try {
					proc.kill();
				} catch {
					/* already gone */
				}
				void proc.exited.catch(() => {}).then(() => resolve(null));
			}, opts.timeoutMs ?? 15000);
		});
		try {
			const out = await Promise.race([
				(async () => {
					const [stdout, stderr] = await Promise.all([
						readStreamTextSafe(proc.stdout),
						readStreamTextSafe(proc.stderr),
					]);
					const status = await proc.exited;
					return { status, stdout, stderr, signalCode: proc.signalCode };
				})(),
				deadline,
			]);
			return out;
		} finally {
			clearTimeout(timer);
		}
	} catch {
		return null;
	}
}

export default { readStreamTextSafe, spawnBoundedText };