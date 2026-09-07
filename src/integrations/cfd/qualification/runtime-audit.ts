import { CFD_RUNTIME_TRACE_BYTE_LIMIT } from "./runtime-identity";

export type CfdRuntimeNotification = Readonly<
	| { kind: "VERSION"; sequence: number; version: 2 }
	| { kind: "OPEN"; sequence: number; mapId: string; loadAddress: string; dynamicAddress: string; namespaceId: string; path: string }
	| { kind: "PREINIT" | "CLOSE"; sequence: number; mapId: string }
	| { kind: "END"; sequence: number }
>;

export interface CfdRuntimeAuditTrace {
	readonly schemaVersion: 1;
	readonly processId: number;
	readonly executionVerified: false;
	readonly notifications: readonly CfdRuntimeNotification[];
}

function invalid(reason: string): never {
	throw new TypeError(`Invalid CFD runtime notification trace: ${reason}`);
}

function integer(value: string, maximum: number, allowZero = false): number {
	if (!/^(0|[1-9][0-9]{0,19})$/.test(value)) return invalid("malformed integer");
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed) || parsed > maximum || parsed < (allowZero ? 0 : 1)) return invalid("integer outside bounds");
	return parsed;
}

function uint64(value: string, allowZero = true): string {
	if (!/^(0|[1-9][0-9]{0,19})$/.test(value) || BigInt(value) > 0xffffffffffffffffn
		|| (!allowZero && value === "0")) return invalid("invalid address or namespace");
	return value;
}

/** Diagnostic loader notifications only. No backing-file or execution identity. */
export function parseCfdRuntimeAuditTrace(bytes: Uint8Array): CfdRuntimeAuditTrace {
	if (bytes.byteLength === 0 || bytes.byteLength > CFD_RUNTIME_TRACE_BYTE_LIMIT) return invalid("byte limit");
	const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	if (!text.endsWith("\n")) return invalid("truncated record");
	const lines = text.slice(0, -1).split("\n");
	if (lines.length > 100_001 || lines.some((line) => line.length > 8500)) return invalid("record limit");
	const header = lines.shift()!.split("\t");
	if (header.length !== 3 || header[0] !== "AEROTUI-AUDIT-NOTIFICATIONS" || header[1] !== "1") return invalid("missing supported header");
	const processId = integer(header[2], 0x7fffffff);
	const notifications: CfdRuntimeNotification[] = [];
	const active = new Set<string>();
	let version = false;
	let preinit = false;
	let ended = false;
	let exited = false;
	let complete = false;
	let mainId: string | undefined;
	let objects = 0;
	for (const [index, line] of lines.entries()) {
		if (complete) return invalid("records after completion");
		const fields = line.split("\t");
		const sequence = integer(fields[0], 100_000);
		if (sequence !== index + 1) return invalid("non-contiguous sequence");
		const kind = fields[2];
		if (kind === "ERROR") return invalid("collector reported an error");
		if (integer(fields[1], 0x7fffffff) !== processId) return invalid("unobserved process/thread");
		if (index === 0) {
			if (kind !== "EXEC" || fields.length !== 3) return invalid("missing initial exec");
			continue;
		}
		if (kind === "COMPLETE") {
			if (fields.length !== 3 || !exited || !ended) return invalid("incomplete observation");
			complete = true;
			continue;
		}
		if (exited) return invalid("records after process exit");
		if (kind === "EXIT") {
			if (fields.length !== 4 || fields[3] !== "0" || !ended) return invalid("unsuccessful or incomplete process");
			exited = true;
			continue;
		}
		if (kind === "SIGNAL") {
			if (fields.length !== 4) return invalid("invalid signal record");
			integer(fields[3], 64);
			continue;
		}
		if (kind !== "NOTIFY" || ended) return invalid("unexpected record");
		const notification = fields[3];
		if (notification === "VERSION") {
			if (version || fields.length !== 5 || fields[4] !== "2") return invalid("unsupported observer handshake");
			version = true;
			notifications.push(Object.freeze({ kind: notification, sequence, version: 2 }));
			continue;
		}
		if (!version) return invalid("missing observer handshake");
		if (notification === "OPEN") {
			if (fields.length !== 9 || ++objects > 512) return invalid("invalid object record");
			const mapId = uint64(fields[4], false);
			if (active.has(mapId)) return invalid("duplicate active object");
			active.add(mapId);
			if (!/^(?:[a-f0-9]{2}){0,4095}$/.test(fields[8])) return invalid("invalid encoded path");
			const path = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(fields[8], "hex"));
			if (path.includes("\0")) return invalid("NUL in file path");
			if (path === "") {
				if (mainId) return invalid("duplicate main object");
				mainId = mapId;
			}
			notifications.push(Object.freeze({ kind: notification, sequence, mapId, path,
				loadAddress: uint64(fields[5]), dynamicAddress: uint64(fields[6], false), namespaceId: uint64(fields[7]) }));
		} else if (notification === "PREINIT" || notification === "CLOSE") {
			if (fields.length !== 5) return invalid("invalid object lifecycle record");
			const mapId = uint64(fields[4], false);
			if (!active.has(mapId)) return invalid("unknown object");
			if (notification === "PREINIT") {
				if (preinit || mapId !== mainId) return invalid("invalid preinit");
				preinit = true;
			} else active.delete(mapId);
			notifications.push(Object.freeze({ kind: notification, sequence, mapId }));
		} else if (notification === "END") {
			if (fields.length !== 4 || !preinit) return invalid("incomplete observer finalization");
			ended = true;
			notifications.push(Object.freeze({ kind: notification, sequence }));
		} else return invalid("unknown observer notification");
	}
	if (!complete) return invalid("incomplete native observation");
	return Object.freeze({ schemaVersion: 1, processId, executionVerified: false, notifications: Object.freeze(notifications) });
}
