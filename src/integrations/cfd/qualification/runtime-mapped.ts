import { parseCfdRuntimeAuditTrace, type CfdRuntimeAuditTrace } from "./runtime-audit";
import { CFD_RUNTIME_TRACE_BYTE_LIMIT } from "./runtime-identity";

export interface CfdMappedRuntimeFile {
	readonly id: number;
	readonly device: string;
	readonly inode: string;
	readonly size: number;
	readonly mtimeNs: string;
	readonly ctimeNs: string;
	readonly mode: number;
	readonly links: string;
	readonly sha256: string;
	readonly pathHint: string;
}
export interface CfdRuntimeFileAssociation {
	readonly mapId: string;
	readonly fileId: number;
	readonly loadSequence: number;
}
export interface CfdHeldRuntimeLaunch {
	readonly method: "pt-interp-fd198-cloexec-v1";
	readonly sourceFileId: number;
	readonly executableFileId: number;
	readonly loaderFileId: number;
	readonly interpOffset: number;
	readonly beforeHex: string;
	readonly afterHex: string;
	readonly executableBase: string;
	readonly loaderBase: string;
}
export interface CfdInitialRuntimeObject {
	readonly mapId: string;
	readonly fileId: number;
	readonly role: "executable" | "loader";
}
export interface CfdMappedRuntimeTrace {
	readonly schemaVersion: 1;
	readonly executionVerified: false;
	readonly notifications: CfdRuntimeAuditTrace;
	readonly files: readonly CfdMappedRuntimeFile[];
	readonly associations: readonly CfdRuntimeFileAssociation[];
	readonly unverifiedObjects: readonly Readonly<{ mapId: string; reason: "executable" | "loader" }>[];
	readonly initialObjects: readonly CfdInitialRuntimeObject[];
	readonly launch?: CfdHeldRuntimeLaunch;
}
const U64_MAX = 0xffffffffffffffffn;
function invalid(reason: string): never { throw new TypeError(`Invalid CFD mapped-file trace: ${reason}`); }
function uint(value: string): bigint {
	if (!/^(0|[1-9][0-9]{0,19})$/.test(value) || BigInt(value) > U64_MAX) return invalid("invalid unsigned integer");
	return BigInt(value);
}
function id(value: string, zero = false): number {
	const parsed = uint(value);
	if (parsed > 512n || (!zero && parsed === 0n)) return invalid("invalid file ID");
	return Number(parsed);
}
function timestamp(value: string): string {
	if (!/^(0|-?[1-9][0-9]{0,18})$/.test(value) || BigInt(value) < -(1n << 63n) || BigInt(value) >= 1n << 63n) return invalid("invalid timestamp");
	return value;
}
interface Region { start: bigint; end: bigint; fileId: number }

/** Validate diagnostic file/notification records. This never creates qualification identity. */
export function parseCfdMappedRuntimeTrace(bytes: Uint8Array): CfdMappedRuntimeTrace {
	if (!bytes.byteLength || bytes.byteLength > CFD_RUNTIME_TRACE_BYTE_LIMIT) return invalid("byte limit");
	const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	if (!text.endsWith("\n")) return invalid("truncated record");
	const lines = text.slice(0, -1).split("\n");
	// LAUNCH retains two independently bounded 4,096-byte interpreter fields
	// encoded as hex. Other records keep the smaller existing line bound.
	if (lines.length > 100_001 || lines.some((line) => line.length >= 17_408
		|| (line.length >= 12_288 && !/^[0-9]+\t[0-9]+\tLAUNCH\t/.test(line)))) return invalid("record limit");
	const header = lines.shift()!.split("\t");
	if (header.length !== 3 || header[0] !== "AEROTUI-AUDIT-MAPPED" || !["1", "2"].includes(header[1])
		|| uint(header[2]) === 0n || uint(header[2]) > 0x7fffffffn) return invalid("unsupported header");
	const files: CfdMappedRuntimeFile[] = [];
	const associations: CfdRuntimeFileAssociation[] = [];
	const initialObjects: CfdInitialRuntimeObject[] = [];
	let launch: CfdHeldRuntimeLaunch | undefined;
	let notified = false;
	const unverifiedObjects: Array<Readonly<{ mapId: string; reason: "executable" | "loader" }>> = [];
	const checked = new Set<number>();
	const fileKeys = new Set<string>();
	const projected = [`AEROTUI-AUDIT-NOTIFICATIONS\t1\t${header[2]}`];
	let regions: Region[] = [];
	let totalBytes = 0;
	let open: { mapId: string; base: bigint; dynamic: bigint; sequence: number; main: boolean } | undefined;
	let processExited = false;
	let complete = false;
	let initialExecutable = false;
	let initialLoader = false;
	let vdso = false;
	let programBreak: bigint | undefined;
	const range = (start: string, length: string): [bigint, bigint] => {
		const address = uint(start), count = uint(length);
		if (!count || address + count > U64_MAX) return invalid("mapping range overflow");
		return [address, address + count];
	};
	const erase = (start: bigint, end: bigint): void => {
		regions = regions.flatMap((region) => region.end <= start || region.start >= end ? [region] : [
			...(region.start < start ? [{ ...region, end: start }] : []),
			...(region.end > end ? [{ ...region, start: end }] : []),
		]);
	};
	for (const [index, line] of lines.entries()) {
		const fields = line.split("\t"), kind = fields[2];
		if (uint(fields[0]) !== BigInt(index + 1) || complete) return invalid("non-contiguous sequence or data after completion");
		if (index === 0 && (kind !== "EXEC" || fields.length !== 3)) return invalid("missing initial exec");
		if (kind === "ERROR") return invalid("collector reported an error");
		if (fields[1] !== header[2]) return invalid("unknown process/thread");
		if (open && !["OBJECT_FILE", "INITIAL_OBJECT", "UNVERIFIED_OBJECT", "VDSO_OBJECT"].includes(kind)) return invalid("missing object association");
		if (processExited && kind !== "FILE_CHECK" && kind !== "COMPLETE") return invalid("record after process exit");
		if (kind === "FILE") {
			if (fields.length !== 13 || id(fields[3]) !== files.length + 1) return invalid("duplicate or invalid file record");
			const size = uint(fields[6]);
			if (!size || size > 512n * 1024n * 1024n) return invalid("file size limit");
			totalBytes += Number(size);
			if (totalBytes > 2 * 1024 * 1024 * 1024) return invalid("total file size limit");
			if (!/^[a-f0-9]{64}$/.test(fields[11]) || !/^(?:[a-f0-9]{2}){1,4095}$/.test(fields[12])) return invalid("invalid hash or path");
			const pathHint = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(fields[12], "hex"));
			if (pathHint.includes("\0")) return invalid("NUL in path");
			const mode = uint(fields[9]);
			if (mode > 0xffffffffn || (mode & 0o170000n) !== 0o100000n) return invalid("non-regular file");
			const device = uint(fields[4]).toString(), inode = uint(fields[5]).toString();
			const key = `${device}:${inode}`;
			if (fileKeys.has(key)) return invalid("duplicate held file identity");
			fileKeys.add(key);
			files.push(Object.freeze({ id: files.length + 1, device, inode,
				size: Number(size), mtimeNs: timestamp(fields[7]), ctimeNs: timestamp(fields[8]), mode: Number(mode),
				links: uint(fields[10]).toString(), sha256: fields[11], pathHint }));
		} else if (kind === "LAUNCH") {
			if (header[1] !== "2" || launch || notified || regions.length || files.length !== 3 || fields.length !== 12
				|| fields[3] !== "pt-interp-fd198-cloexec-v1" || fields.slice(4, 7).join(",") !== "1,2,3") return invalid("invalid held launch declaration");
			const offset = uint(fields[7]), beforeHex = fields[8], afterHex = fields[9];
			if (!/^(?:[a-f0-9]{2}){17,4096}$/.test(beforeHex) || !/^(?:[a-f0-9]{2}){17,4096}$/.test(afterHex)) return invalid("invalid interpreter transformation");
			const before = Buffer.from(beforeHex, "hex"), after = Buffer.from(afterHex, "hex");
			const expected = Buffer.alloc(before.length);
			expected.set(Buffer.from("/proc/self/fd/198\0"));
			const originalPath = new TextDecoder("utf-8", { fatal: true }).decode(before);
			if (before.length !== after.length || !after.equals(expected) || before.equals(after) || !originalPath.startsWith("/")
				|| before.indexOf(0) !== before.length - 1 || offset < 64n || offset + BigInt(before.length) > BigInt(files[0].size)
				|| files[0].size !== files[1].size || files[0].sha256 === files[1].sha256) return invalid("invalid interpreter transformation");
			const executableBase = uint(fields[10]), loaderBase = uint(fields[11]);
			if (executableBase % 4096n || !loaderBase || loaderBase % 4096n) return invalid("invalid initial load bias");
			launch = Object.freeze({ method: fields[3], sourceFileId: 1, executableFileId: 2, loaderFileId: 3,
				interpOffset: Number(offset), beforeHex, afterHex, executableBase: executableBase.toString(), loaderBase: loaderBase.toString() });
		} else if (kind === "MMAP") {
			if (fields.length !== 7) return invalid("invalid mmap record");
			const [start, end] = range(fields[3], fields[4]);
			const fileId = id(fields[5], true);
			if (fileId && !files[fileId - 1]) return invalid("mapping references unknown file");
			uint(fields[6]);
			erase(start, end);
			if (fileId) regions.push({ start, end, fileId });
			if (regions.length > 4096) return invalid("mapping region limit");
		} else if (kind === "MUNMAP" || kind === "MREMAP") {
			if (fields.length !== (kind === "MUNMAP" ? 5 : 7)) return invalid("invalid mapping removal");
			erase(...range(fields[3], fields[4]));
			if (kind === "MREMAP") erase(...range(fields[5], fields[6]));
		} else if (kind === "BRK") {
			if (fields.length !== 5) return invalid("invalid program break record");
			const before = uint(fields[3]), after = uint(fields[4]);
			if (!before || !after || (programBreak !== undefined && programBreak !== before)) return invalid("inconsistent program break");
			programBreak = after;
			const start = ((before < after ? before : after) + 4095n) / 4096n * 4096n;
			const end = ((before > after ? before : after) + 4095n) / 4096n * 4096n;
			if (end > U64_MAX) return invalid("program break range overflow");
			if (end > start) erase(start, end);
		} else if (kind === "OBJECT_FILE" || kind === "INITIAL_OBJECT" || kind === "UNVERIFIED_OBJECT" || kind === "VDSO_OBJECT") {
			if (!open || fields[3] !== open.mapId) return invalid("unexpected object association");
			if (kind === "OBJECT_FILE") {
				if (fields.length !== 5 || open.main) return invalid("invalid mapped object association");
				const fileId = id(fields[4]);
				if (!files[fileId - 1] || !regions.some((region) => region.fileId === fileId && region.start <= open!.dynamic && open!.dynamic < region.end)) return invalid("object has no current backing mapping");
				associations.push(Object.freeze({ mapId: open.mapId, fileId, loadSequence: open.sequence }));
			} else if (kind === "INITIAL_OBJECT") {
				if (!launch || fields.length !== 6) return invalid("initial object without held launch");
				const role = fields[5], fileId = id(fields[4]);
				if (role === "executable") {
					if (!open.main || initialExecutable || fileId !== launch.executableFileId || open.base !== BigInt(launch.executableBase)) return invalid("invalid initial executable association");
					initialExecutable = true;
				} else if (role === "loader") {
					if (open.main || initialLoader || fileId !== launch.loaderFileId || open.base !== BigInt(launch.loaderBase)) return invalid("invalid initial loader association");
					initialLoader = true;
				} else return invalid("invalid initial object role");
				if (!regions.some((region) => region.fileId === fileId && region.start <= open!.dynamic && open!.dynamic < region.end)) return invalid("initial object has no current mapping");
				initialObjects.push(Object.freeze({ mapId: open.mapId, fileId, role }));
			} else if (kind === "UNVERIFIED_OBJECT") {
				const reason = fields[4];
				if (header[1] !== "1" || fields.length !== 5 || (reason !== "executable" && reason !== "loader")) return invalid("invalid unverified object");
				if (reason === "executable") {
					if (!open.main || initialExecutable) return invalid("invalid initial executable");
					initialExecutable = true;
				} else {
					if (open.main || initialLoader) return invalid("invalid initial loader");
					initialLoader = true;
				}
				unverifiedObjects.push(Object.freeze({ mapId: open.mapId, reason }));
			} else {
				if (fields.length !== 4 || open.main || vdso) return invalid("invalid vDSO object");
				vdso = true;
			}
			open = undefined;
		} else if (kind === "FILE_CHECK") {
			if (fields.length !== 5 || !processExited || fields[4] !== "1") return invalid("backing file changed or missing terminal check");
			const fileId = id(fields[3]);
			if (!files[fileId - 1] || checked.has(fileId)) return invalid("unknown or duplicate file check");
			checked.add(fileId);
		} else {
			if (kind === "NOTIFY") notified = true;
			if (kind === "NOTIFY" && fields[3] === "OPEN") {
				if (fields.length !== 9) return invalid("invalid open notification");
				open = { mapId: uint(fields[4]).toString(), base: uint(fields[5]), dynamic: uint(fields[6]), sequence: index + 1, main: fields[8] === "" };
			}
			if (kind === "EXIT") processExited = true;
			if (kind === "COMPLETE") {
				if (fields.length !== 3 || !files.length || checked.size !== files.length || !initialExecutable || !initialLoader || !vdso || !associations.length) return invalid("incomplete mapped-file observation");
				if (header[1] === "2" && (!launch || initialObjects.length !== 2)) return invalid("incomplete held launch");
				complete = true;
			}
			projected.push([projected.length, ...fields.slice(1)].join("\t"));
		}
	}
	if (!complete || open) return invalid("incomplete capture");
	const notifications = parseCfdRuntimeAuditTrace(new TextEncoder().encode(`${projected.join("\n")}\n`));
	return Object.freeze({ schemaVersion: 1, executionVerified: false, notifications,
		files: Object.freeze(files), associations: Object.freeze(associations), unverifiedObjects: Object.freeze(unverifiedObjects),
		initialObjects: Object.freeze(initialObjects), ...(launch ? { launch } : {}) });
}
