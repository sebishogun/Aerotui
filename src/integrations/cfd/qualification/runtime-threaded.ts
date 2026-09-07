import type { CfdRuntimeNotification } from "./runtime-audit";
import { CFD_RUNTIME_TRACE_BYTE_LIMIT } from "./runtime-identity";
import { parseCfdMappedRuntimeTrace, type CfdMappedRuntimeTrace } from "./runtime-mapped";

export interface CfdCapturedThread {
	readonly threadId: number;
	readonly parentThreadId: number | null;
	readonly cloneFlags: string | null;
	readonly startSequence: number;
	readonly exitSequence: number;
}
export interface CfdThreadedRuntimeTrace {
	readonly schemaVersion: 1;
	readonly executionVerified: false;
	readonly processId: number;
	readonly mapped: CfdMappedRuntimeTrace;
	readonly threads: readonly CfdCapturedThread[];
	readonly notifications: readonly (CfdRuntimeNotification & Readonly<{ threadId: number }>)[];
}
function invalid(reason: string): never { throw new TypeError(`Invalid CFD threaded trace: ${reason}`); }
function integer(value: string, maximum: number): number {
	if (!/^[1-9][0-9]{0,9}$/.test(value) || Number(value) > maximum) return invalid("invalid sequence or thread ID");
	return Number(value);
}
interface ThreadState {
	threadId: number;
	parentThreadId: number | null;
	cloneFlags: string | null;
	startSequence: number;
	exitSequence?: number;
	exiting: boolean;
}

/** Validate diagnostic thread ownership and project its shared mapping ledger. */
export function parseCfdThreadedRuntimeTrace(bytes: Uint8Array): CfdThreadedRuntimeTrace {
	if (!bytes.byteLength || bytes.byteLength > CFD_RUNTIME_TRACE_BYTE_LIMIT) return invalid("byte limit");
	const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	if (!text.endsWith("\n")) return invalid("truncated record");
	const lines = text.slice(0, -1).split("\n");
	if (lines.length > 100_001 || lines.some((line) => line.length >= 17_408)) return invalid("record limit");
	const header = lines.shift()!.split("\t");
	if (header.length !== 3 || header[0] !== "AEROTUI-AUDIT-THREADED" || header[1] !== "1") return invalid("unsupported header");
	const processId = integer(header[2], 0x7fffffff);
	const threads = new Map<number, ThreadState>([[processId, { threadId: processId, parentThreadId: null, cloneFlags: null, startSequence: 1, exiting: false }]]);
	const projected = [`AEROTUI-AUDIT-MAPPED\t2\t${processId}`];
	const notificationOwners: Array<{ threadId: number; sequence: number }> = [];
	let active = 1;
	let complete = false;
	let exited = false;
	let openOwner: number | undefined;
	for (const [index, line] of lines.entries()) {
		const fields = line.split("\t"), kind = fields[2];
		const sequence = integer(fields[0], 100_000), threadId = integer(fields[1], 0x7fffffff);
		if (complete || sequence !== index + 1 || kind === "ERROR") return invalid("invalid or failed record stream");
		if (index === 0 && (kind !== "EXEC" || threadId !== processId || fields.length !== 3)) return invalid("missing initial group exec");
		if (openOwner !== undefined) {
			if (threadId !== openOwner || !["INITIAL_OBJECT", "OBJECT_FILE", "VDSO_OBJECT"].includes(kind)) return invalid("object association changed owner or was interrupted");
			openOwner = undefined;
		}
		if (kind === "NOTIFY" && fields[3] === "OPEN") openOwner = threadId;
		const thread = threads.get(threadId);
		if (!thread) return invalid("unobserved thread");
		if (kind === "THREAD_START") {
			if (fields.length !== 5 || thread.exiting || thread.exitSequence || exited || threads.size >= 4096 || active >= 256) return invalid("invalid thread birth");
			const child = integer(fields[3], 0x7fffffff);
			if (threads.has(child) || !/^[1-9][0-9]{0,19}$/.test(fields[4])) return invalid("duplicate thread or invalid clone flags");
			const flags = BigInt(fields[4]), required = 0x10d00n, allowed = required | 0x200n | 0x40000n | 0x80000n | 0x100000n | 0x200000n | 0x1000000n;
			if ((flags & required) !== required || (flags & ~allowed) !== 0n) return invalid("unsupported thread-sharing flags");
			threads.set(child, { threadId: child, parentThreadId: threadId, cloneFlags: fields[4], startSequence: sequence, exiting: false });
			active++;
		} else if (kind === "THREAD_EXIT_STOP") {
			if (fields.length !== 4 || fields[3] !== "0" || thread.exiting || thread.exitSequence || exited) return invalid("unsuccessful or duplicate exit stop");
			thread.exiting = true;
		} else if (kind === "THREAD_EXIT") {
			if (fields.length !== 4 || fields[3] !== "0" || !thread.exiting || thread.exitSequence || exited) return invalid("unsuccessful or incomplete thread exit");
			thread.exitSequence = sequence;
			active--;
		} else {
			const terminal = ["EXIT", "FILE_CHECK", "COMPLETE"].includes(kind);
			if (terminal) {
				if (active || threadId !== processId) return invalid("completion before all threads exited");
			} else if (thread.exiting || thread.exitSequence || exited) return invalid("activity after thread exit");
			if (kind === "EXIT") exited = true;
			if (kind === "COMPLETE") complete = true;
			if (kind === "NOTIFY") notificationOwners.push({ threadId, sequence });
			projected.push([projected.length, processId, ...fields.slice(2)].join("\t"));
		}
	}
	if (!complete || !exited || active || openOwner !== undefined) return invalid("incomplete thread group");
	const mapped = parseCfdMappedRuntimeTrace(Buffer.from(`${projected.join("\n")}\n`));
	if (mapped.notifications.notifications.length !== notificationOwners.length) return invalid("notification ownership mismatch");
	return Object.freeze({ schemaVersion: 1, executionVerified: false, processId, mapped,
		threads: Object.freeze([...threads.values()].map((thread) => Object.freeze({ threadId: thread.threadId,
			parentThreadId: thread.parentThreadId, cloneFlags: thread.cloneFlags, startSequence: thread.startSequence, exitSequence: thread.exitSequence! }))),
		notifications: Object.freeze(mapped.notifications.notifications.map((notification, index) => Object.freeze({ ...notification, ...notificationOwners[index] }))),
	});
}
