import { describe, expect, test } from "bun:test";
import { parseCfdMappedRuntimeTrace } from "../../../integrations/cfd/qualification/runtime-mapped";

const encoded = (path: string) => Buffer.from(path).toString("hex");
function records(): string[] {
	return ["EXEC", `FILE\t1\t31\t100\t8192\t1000000000\t2000000000\t33261\t1\t${"a".repeat(64)}\t${encoded("/tmp/学生/lib.so")}`,
		"MMAP\t4096\t8192\t1\t0", "NOTIFY\tVERSION\t2",
		"NOTIFY\tOPEN\t100\t0\t256\t0\t", "UNVERIFIED_OBJECT\t100\texecutable",
		`NOTIFY\tOPEN\t200\t60000\t60100\t0\t${encoded("/lib/ld.so")}`, "UNVERIFIED_OBJECT\t200\tloader",
		`NOTIFY\tOPEN\t300\t90000\t90100\t0\t${encoded("linux-vdso.so.1")}`, "VDSO_OBJECT\t300",
		`NOTIFY\tOPEN\t400\t4096\t5000\t0\t${encoded("lib.so")}`, "OBJECT_FILE\t400\t1",
		"NOTIFY\tPREINIT\t100", "NOTIFY\tCLOSE\t400", "NOTIFY\tCLOSE\t100", "NOTIFY\tEND",
		"EXIT\t0", "FILE_CHECK\t1\t1", "COMPLETE"];
}
function trace(lines = records()): Uint8Array {
	return new TextEncoder().encode(`AEROTUI-AUDIT-MAPPED\t1\t1234\n${lines.map((line, i) => `${i + 1}\t1234\t${line}`).join("\n")}\n`);
}

function heldRecords(interpreter = "/lib64/ld-linux-x86-64.so.2"): string[] {
	const before = Buffer.from(`${interpreter}\0`), after = Buffer.alloc(before.length);
	after.set(Buffer.from("/proc/self/fd/198\0"));
	const file = (id: number, hash: string) => `FILE\t${id}\t31\t${100 + id}\t8192\t1000000000\t2000000000\t33261\t1\t${hash.repeat(64)}\t${encoded(`/tmp/file${id}`)}`;
	return ["EXEC", file(1, "a"), file(2, "b"), file(3, "c"),
		`LAUNCH\tpt-interp-fd198-cloexec-v1\t1\t2\t3\t512\t${before.toString("hex")}\t${after.toString("hex")}\t4096\t32768`,
		"MMAP\t4096\t8192\t2\t0", "MMAP\t32768\t8192\t3\t0", file(4, "d"), "MMAP\t65536\t8192\t4\t0",
		"NOTIFY\tVERSION\t2", "NOTIFY\tOPEN\t100\t4096\t5000\t0\t", "INITIAL_OBJECT\t100\t2\texecutable",
		`NOTIFY\tOPEN\t200\t32768\t33000\t0\t${encoded(interpreter)}`, "INITIAL_OBJECT\t200\t3\tloader",
		`NOTIFY\tOPEN\t300\t90000\t90100\t0\t${encoded("linux-vdso.so.1")}`, "VDSO_OBJECT\t300",
		`NOTIFY\tOPEN\t400\t65536\t66000\t0\t${encoded("lib.so")}`, "OBJECT_FILE\t400\t4",
		"NOTIFY\tPREINIT\t100", "NOTIFY\tCLOSE\t400", "NOTIFY\tCLOSE\t100", "NOTIFY\tEND", "EXIT\t0",
		...Array.from({ length: 4 }, (_, index) => `FILE_CHECK\t${index + 1}\t1`), "COMPLETE"];
}
function heldTrace(lines = heldRecords()): Uint8Array {
	return Buffer.from(Buffer.from(trace(lines)).toString().replace("AEROTUI-AUDIT-MAPPED\t1", "AEROTUI-AUDIT-MAPPED\t2"));
}

describe("CFD held initial ELF diagnostic trace", () => {
	test("preserves the exact managed transformation and initial associations", () => {
		const parsed = parseCfdMappedRuntimeTrace(heldTrace());
		expect(parsed.executionVerified).toBe(false);
		expect(parsed.unverifiedObjects).toEqual([]);
		expect(parsed.initialObjects).toEqual([{ mapId: "100", fileId: 2, role: "executable" }, { mapId: "200", fileId: 3, role: "loader" }]);
		expect(parsed.launch).toMatchObject({ sourceFileId: 1, executableFileId: 2, loaderFileId: 3, interpOffset: 512 });
		expect(Object.isFrozen(parsed.launch)).toBe(true);
	});

	test("accepts the full bounded interpreter transformation", () => {
		const parsed = parseCfdMappedRuntimeTrace(heldTrace(heldRecords(`/${"a".repeat(4094)}`)));
		expect(parsed.launch?.beforeHex).toHaveLength(8192);
		expect(parsed.launch?.afterHex).toHaveLength(8192);
	});

	test.each([
		["missing declaration", (lines: string[]) => lines.filter((line) => !line.startsWith("LAUNCH"))],
		["unknown method", (lines: string[]) => lines.map((line) => line.replace("pt-interp-fd198-cloexec-v1", "unknown"))],
		["duplicate declaration", (lines: string[]) => lines.toSpliced(5, 0, lines[4])],
		["late declaration", (lines: string[]) => lines.toSpliced(4, 1).toSpliced(9, 0, lines[4])],
		["unknown initial file", (lines: string[]) => lines.map((line) => line.replace("INITIAL_OBJECT\t100\t2", "INITIAL_OBJECT\t100\t4"))],
		["wrong executable bias", (lines: string[]) => lines.map((line) => line.replace("OPEN\t100\t4096", "OPEN\t100\t8192"))],
		["removed executable mapping", (lines: string[]) => lines.toSpliced(10, 0, "MUNMAP\t4096\t8192")],
		["removed loader mapping", (lines: string[]) => lines.toSpliced(10, 0, "MUNMAP\t32768\t8192")],
		["initial downgrade", (lines: string[]) => lines.map((line) => line.replace("INITIAL_OBJECT\t100\t2\texecutable", "UNVERIFIED_OBJECT\t100\texecutable"))],
		["source file changed", (lines: string[]) => lines.map((line) => line.replace("FILE_CHECK\t1\t1", "FILE_CHECK\t1\t0"))],
		["missing loader check", (lines: string[]) => lines.filter((line) => line !== "FILE_CHECK\t3\t1")],
		["missing source transformation", (lines: string[]) => lines.map((line) => line.replace("b".repeat(64), "a".repeat(64)))],
		["out-of-bounds interpreter", (lines: string[]) => lines.map((line) => line.startsWith("LAUNCH") ? line.replace("\t512\t", "\t8192\t") : line)],
		["wrong held interpreter descriptor", (lines: string[]) => lines.map((line) => line.startsWith("LAUNCH") ? line.replace(encoded("/proc/self/fd/198"), encoded("/proc/self/fd/199")) : line)],
	] as const)("rejects %s", (_name, mutate) => {
		expect(() => parseCfdMappedRuntimeTrace(heldTrace(mutate(heldRecords())))).toThrow();
	});
});

describe("CFD original-mmap-file diagnostic trace", () => {
	test("retains file observations and exposes the unverified initial objects", () => {
		const parsed = parseCfdMappedRuntimeTrace(trace());
		expect(parsed.executionVerified).toBe(false);
		expect(parsed.notifications.executionVerified).toBe(false);
		expect(parsed.files).toHaveLength(1);
		expect(parsed.files[0]).toMatchObject({ pathHint: "/tmp/学生/lib.so", sha256: "a".repeat(64), device: "31", inode: "100" });
		expect(parsed.associations).toEqual([{ mapId: "400", fileId: 1, loadSequence: 11 }]);
		expect(parsed.unverifiedObjects).toEqual([{ mapId: "100", reason: "executable" }, { mapId: "200", reason: "loader" }]);
		expect(Object.isFrozen(parsed.files[0])).toBe(true);
		expect(Object.isFrozen(parsed.associations)).toBe(true);
	});

	test.each([
		["mapping removed", (lines: string[]) => lines.toSpliced(10, 0, "MUNMAP\t4096\t8192")],
		["address reused anonymously", (lines: string[]) => lines.toSpliced(10, 0, "MMAP\t4096\t8192\t0\t0")],
		["anonymous remap overwrites address", (lines: string[]) => lines.toSpliced(10, 0, "MREMAP\t20000\t8192\t4096\t8192")],
		["heap shrink removed mapping", (lines: string[]) => lines.toSpliced(10, 0, "BRK\t12288\t4096")],
		["unknown file", (lines: string[]) => lines.map((line) => line.replace("OBJECT_FILE\t400\t1", "OBJECT_FILE\t400\t2"))],
		["wrong object", (lines: string[]) => lines.map((line) => line.replace("OBJECT_FILE\t400", "OBJECT_FILE\t999"))],
		["missing association", (lines: string[]) => lines.filter((line) => !line.startsWith("OBJECT_FILE"))],
		["missing initial uncertainty", (lines: string[]) => lines.filter((line) => !line.startsWith("UNVERIFIED_OBJECT\t100"))],
		["changed file", (lines: string[]) => lines.map((line) => line.replace("FILE_CHECK\t1\t1", "FILE_CHECK\t1\t0"))],
		["missing file check", (lines: string[]) => lines.filter((line) => !line.startsWith("FILE_CHECK"))],
		["duplicate file check", (lines: string[]) => lines.toSpliced(-1, 0, "FILE_CHECK\t1\t1")],
		["check before exit", (lines: string[]) => lines.toSpliced(16, 2, "FILE_CHECK\t1\t1", "EXIT\t0")],
		["missing completion", (lines: string[]) => lines.slice(0, -1)],
		["record after completion", (lines: string[]) => [...lines, "FILE_CHECK\t1\t1"]],
		["file before exec", (lines: string[]) => [lines[1], lines[0], ...lines.slice(2)]],
		["oversized file", (lines: string[]) => lines.map((line) => line.replace("\t8192\t1000000000", "\t536870913\t1000000000"))],
		["mapping overflow", (lines: string[]) => lines.map((line) => line.replace("MMAP\t4096\t8192", "MMAP\t18446744073709551615\t8192"))],
		["non-regular file", (lines: string[]) => lines.map((line) => line.replace("\t33261\t", "\t16877\t"))],
		["malformed hash", (lines: string[]) => lines.map((line) => line.replace("a".repeat(64), "g".repeat(64)))],
		["duplicate held inode", (lines: string[]) => lines.toSpliced(2, 0, lines[1].replace("FILE\t1\t", "FILE\t2\t"))],
	] as const)("rejects %s", (_name, mutate) => {
		expect(() => parseCfdMappedRuntimeTrace(trace(mutate(records())))).toThrow();
	});

	test("partial unmapping preserves the unaffected current range", () => {
		const lines = records().toSpliced(10, 0, "MUNMAP\t8192\t4096");
		expect(parseCfdMappedRuntimeTrace(trace(lines)).associations).toHaveLength(1);
	});
});
