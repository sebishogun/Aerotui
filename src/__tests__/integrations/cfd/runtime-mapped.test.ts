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
