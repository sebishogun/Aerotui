/**
 * Incremental tool-call extraction from a streaming Claude Code reply.
 *
 * The old per-chunk `extractToolCalls(wholeBuffer)` re-scanned and re-copied
 * the entire accumulated reply on every chunk. A later single-buffer design
 * scanned linearly but still touched the WHOLE growing open candidate on every
 * push (rope append + indexed scan flattens it) and counted braces inside JSON
 * strings. This extractor:
 *
 * - is a per-chunk structural scan with carried state (depth, in-string,
 *   escape) — `{`/`}`/quotes/backslashes INSIDE strings never alter depth;
 * - retains an open candidate as SEGMENTS (chunk references — no copy per
 *   push) and JOINS AT MOST ONCE when a complete candidate closes
 *   (`bytesCopied` is O(total input), asserted by test);
 * - keeps a bounded marker-length tail when idle (≤ MARKER_LEN bytes) and a
 *   bounded lookahead-pending slice (≤ 64 bytes);
 * - preserves calls split across chunk boundaries, including mid-marker,
 *   mid-string and mid-escape;
 * - emits each call exactly once (dedupe by id / name+parameters);
 * - drops a candidate that exceeds `maxCandidateBytes` (corrupted stream) so a
 *   later valid call is still found;
 * - `flush()` drains any final partial data once at stream end.
 */

import type { AICliToolCall } from "./types";

/** The marker that opens a tool-use object: `{"tool_use":`. */
const MARKER = `{"tool_use":`;
const MARKER_LEN = MARKER.length;

/** Lookahead (marker → `{`) may span a chunk boundary; cap the retained run. */
const MAX_LOOKAHEAD = 64;

function isWhitespace(c: string): boolean {
	return c === " " || c === "\t" || c === "\n" || c === "\r";
}

function callKey(call: AICliToolCall): string {
	return call.id ?? `${call.name}:${JSON.stringify(call.parameters ?? {})}`;
}

function parseCandidate(candidate: string): AICliToolCall | null {
	try {
		const parsed = JSON.parse(candidate) as { tool_use?: { id?: string; name?: string; input?: unknown; parameters?: unknown } };
		if (parsed.tool_use?.name) {
			return {
				id: parsed.tool_use.id || `tool_${Date.now()}`,
				name: parsed.tool_use.name,
				parameters: (parsed.tool_use.input ?? parsed.tool_use.parameters ?? {}) as Record<string, unknown>,
			};
		}
	} catch {
		/* malformed JSON fragment — skip this match */
	}
	return null;
}

export interface ToolCallExtractorOptions {
	/**
	 * A candidate larger than this is treated as a corrupted (never-closing)
	 * stream fragment: it is dropped and scanning resumes, so a later valid
	 * call is still extracted. Default 1_000_000 bytes.
	 */
	maxCandidateBytes?: number;
}

export class ToolCallExtractor {
	/** Bounded idle tail: the last MARKER_LEN bytes of the last idle-scanned region. */
	private tail = "";
	/** A complete marker whose `{`-lookahead is still pending (≤ MAX_LOOKAHEAD bytes). */
	private pending: string | null = null;
	/** The open candidate's segments (chunk references — never copied per push). */
	private segments: string[] = [];
	private candidateLen = 0;
	/** Structural brace depth inside the open candidate. */
	private depth = 0;
	/** Inside a JSON string: braces/quotes are inert. */
	private inString = false;
	/** The previous byte was a backslash: the next byte is escaped (carries across chunks). */
	private escaped = false;
	private found = new Set<string>();
	private _bytesScanned = 0;
	private _bytesCopied = 0;
	private readonly maxCandidateBytes: number;

	constructor(opts: ToolCallExtractorOptions = {}) {
		this.maxCandidateBytes = opts.maxCandidateBytes ?? 1_000_000;
	}

	/** Bytes walked by the state machine (instrumentation: linear-cost assertion). */
	get bytesScanned(): number {
		return this._bytesScanned;
	}

	/**
	 * Bytes of candidate/region materialization produced by the extractor
	 * (concats, slices, joins — segment appends are free). O(total input),
	 * asserted by test; a per-push re-touch of the growing candidate would be
	 * quadratic.
	 */
	get bytesCopied(): number {
		return this._bytesCopied;
	}

	/** Process a new chunk; returns the tool calls completed by it (each at most once per run). */
	push(chunk: string): AICliToolCall[] {
		const out: AICliToolCall[] = [];
		if (chunk === "") return out;
		if (this.segments.length > 0) {
			this.continueCandidate(chunk, out);
			return out;
		}
		let region = chunk;
		if (this.pending !== null) {
			region = this.pending + chunk;
			this._bytesCopied += region.length;
			this.pending = null;
		} else if (this.tail !== "") {
			region = this.tail + chunk;
			this._bytesCopied += region.length;
			this.tail = "";
		}
		this.scanRegion(region, out);
		return out;
	}

	/** Drain any final partial data once (a completed call is never re-emitted). */
	flush(): AICliToolCall[] {
		const out: AICliToolCall[] = [];
		if (this.segments.length > 0) {
			const candidate = this.segments.join("");
			this._bytesCopied += this.candidateLen;
			this.resetCandidate();
			const call = parseCandidate(candidate);
			if (call && !this.found.has(callKey(call))) {
				this.found.add(callKey(call));
				out.push(call);
			}
		}
		this.tail = "";
		this.pending = null;
		return out;
	}

	// ---------------------------------------------------------------------------
	// Idle scanning: look for the marker in a region; open candidates as found.
	// ---------------------------------------------------------------------------

	private scanRegion(region: string, out: AICliToolCall[], start = 0): void {
		let pos = start;
		while (pos < region.length) {
			const idx = region.indexOf(MARKER, pos);
			if (idx === -1) break;
			// The marker must be followed by `{` (a real object).
			let k = idx + MARKER_LEN;
			while (k < region.length && isWhitespace(region[k])) k++;
			if (k >= region.length) {
				// Lookahead spans the chunk boundary — park the marker (bounded).
				if (region.length - idx > MAX_LOOKAHEAD) {
					pos = idx + MARKER_LEN;
					continue;
				}
				this.pending = region.slice(idx);
				this._bytesCopied += this.pending.length;
				return;
			}
			if (region[k] !== "{") {
				// False marker — keep scanning past it.
				pos = idx + MARKER_LEN;
				continue;
			}
			// OPEN a candidate; its first segment is the rest of this region.
			const first = idx === 0 ? region : region.slice(idx);
			if (idx !== 0) this._bytesCopied += first.length;
			this.segments = [first];
			this.candidateLen = first.length;
			this.depth = 2; // marker `{` + tool_use value `{`
			this.inString = false;
			this.escaped = false;
			if (this.candidateLen > this.maxCandidateBytes) {
				// Corrupted stream — drop and keep scanning this region.
				this.resetCandidate();
				pos = idx + MARKER_LEN;
				continue;
			}
			const closed = this.scanSegment(first, k - idx + 1);
			if (closed === -1) return; // candidate continues in a future push
			const candidate = first.slice(0, closed + 1);
			this._bytesCopied += candidate.length;
			this.segments = [candidate];
			this.finishCandidate(out);
			pos = idx + closed + 1;
		}
		// Idle at the end of the region: keep a bounded marker-prefix tail so a
		// marker split across the boundary is found on the next push.
		this.tail = region.slice(Math.max(0, region.length - MARKER_LEN));
		this._bytesCopied += this.tail.length;
	}

	// ---------------------------------------------------------------------------
	// Open-candidate scanning: the chunk continues the candidate.
	// ---------------------------------------------------------------------------

	private continueCandidate(chunk: string, out: AICliToolCall[]): void {
		const closed = this.scanSegment(chunk, 0);
		if (closed === -1) {
			this.segments.push(chunk);
			this.candidateLen += chunk.length;
			if (this.candidateLen > this.maxCandidateBytes) {
				// Corrupted (never-closing) candidate — drop it and rescan this
				// chunk so a valid call that follows is still extracted.
				this.resetCandidate();
				this.scanRegion(chunk, out);
			}
			return;
		}
		const last = closed + 1 === chunk.length ? chunk : chunk.slice(0, closed + 1);
		if (closed + 1 !== chunk.length) this._bytesCopied += last.length;
		this.segments.push(last);
		this.candidateLen += last.length;
		this.finishCandidate(out);
		// The rest of the chunk is idle-scanned for further markers.
		this.scanRegion(chunk, out, closed + 1);
	}

	// ---------------------------------------------------------------------------
	// The structural scan over one string (a candidate segment or first segment).
	//
	// Carries depth/inString/escaped across segments and chunks. Uses indexOf
	// jumps (bulk), never per-character substrings. Returns the index of the
	// closing `}` or -1 if the candidate is still open.
	// ---------------------------------------------------------------------------

	private scanSegment(seg: string, start: number): number {
		let i = start;
		const len = seg.length;
		if (this.escaped) {
			// Previous segment ended with a backslash: the first byte is escaped.
			this.escaped = false;
			i += 1;
		}
		while (i < len) {
			if (this.inString) {
				const q = seg.indexOf('"', i);
				const b = seg.indexOf("\\", i);
				if (b !== -1 && (q === -1 || b < q)) {
					if (b === len - 1) {
						// Trailing backslash — its target arrives next chunk.
						this.escaped = true;
						this._bytesScanned += len - start;
						return -1;
					}
					i = b + 2; // the escaped byte is consumed with the backslash
					continue;
				}
				if (q === -1) {
					this._bytesScanned += len - start;
					return -1; // string continues into the next chunk
				}
				this.inString = false;
				i = q + 1;
				continue;
			}
			// Out of a string: only quotes and braces matter.
			let next = -1;
			let ch = "";
			const o = seg.indexOf("{", i);
			if (o !== -1 && (next === -1 || o < next)) {
				next = o;
				ch = "{";
			}
			const c = seg.indexOf("}", i);
			if (c !== -1 && (next === -1 || c < next)) {
				next = c;
				ch = "}";
			}
			const d = seg.indexOf('"', i);
			if (d !== -1 && (next === -1 || d < next)) {
				next = d;
				ch = '"';
			}
			if (next === -1) {
				this._bytesScanned += len - start;
				return -1;
			}
			if (ch === '"') {
				this.inString = true;
			} else if (ch === "{") {
				this.depth++;
			} else {
				this.depth--;
				if (this.depth === 0) {
					this._bytesScanned += next - start + 1;
					return next;
				}
			}
			i = next + 1;
		}
		this._bytesScanned += len - start;
		return -1;
	}

	private finishCandidate(out: AICliToolCall[]): void {
		const candidate = this.segments.join("");
		this._bytesCopied += this.candidateLen;
		this.resetCandidate();
		const call = parseCandidate(candidate);
		if (call && !this.found.has(callKey(call))) {
			this.found.add(callKey(call));
			out.push(call);
		}
	}

	private resetCandidate(): void {
		this.segments = [];
		this.candidateLen = 0;
		this.depth = 0;
		this.inString = false;
		this.escaped = false;
	}
}

export default ToolCallExtractor;