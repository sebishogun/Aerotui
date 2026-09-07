import { describe, expect, test } from "bun:test";
import { parseCfdRuntimeAuditTrace } from "../../../integrations/cfd/qualification/runtime-audit";

const encoder = new TextEncoder();
function validTrace(): string {
	const records = ["EXEC", "NOTIFY\tVERSION\t2", "NOTIFY\tOPEN\t100\t0\t200\t0\t",
		`NOTIFY\tOPEN\t300\t1000\t1100\t0\t${Buffer.from("/tmp/学生 home/lib.so").toString("hex")}`,
		"NOTIFY\tPREINIT\t100", "NOTIFY\tCLOSE\t300", "NOTIFY\tCLOSE\t100", "NOTIFY\tEND", "EXIT\t0", "COMPLETE"];
	return `AEROTUI-AUDIT-NOTIFICATIONS\t1\t1234\n${records.map((line, index) => `${index + 1}\t1234\t${line}`).join("\n")}\n`;
}

describe("CFD diagnostic notification trace parser", () => {
	test("parses loader callbacks while keeping execution verification false", () => {
		const result = parseCfdRuntimeAuditTrace(encoder.encode(validTrace()));
		expect(result.executionVerified).toBe(false);
		expect(result.notifications).toHaveLength(7);
		expect(result.notifications[2]).toMatchObject({ kind: "OPEN", path: "/tmp/学生 home/lib.so", loadAddress: "1000" });
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.notifications[2])).toBe(true);
	});

	test.each([
		["truncated", (trace: string) => trace.slice(0, -1)],
		["missing completion", (trace: string) => trace.replace("10\t1234\tCOMPLETE\n", "")],
		["missing observer end", (trace: string) => trace.replace("NOTIFY\tEND", "SIGNAL\t10")],
		["sequence gap", (trace: string) => trace.replace("6\t1234", "99\t1234")],
		["unknown process", (trace: string) => trace.replace("6\t1234", "6\t2345")],
		["missing exec", (trace: string) => trace.replace("1\t1234\tEXEC", "1\t1234\tCOMPLETE")],
		["duplicate exec", (trace: string) => trace.replace("NOTIFY\tPREINIT\t100", "EXEC")],
		["failed process", (trace: string) => trace.replace("EXIT\t0", "EXIT\t7")],
		["premature completion", (trace: string) => trace.replace("EXIT\t0", "COMPLETE")],
		["missing handshake", (trace: string) => trace.replace("NOTIFY\tVERSION\t2", "SIGNAL\t10")],
		["duplicate handshake", (trace: string) => trace.replace("NOTIFY\tPREINIT\t100", "NOTIFY\tVERSION\t2")],
		["unsupported handshake", (trace: string) => trace.replace("VERSION\t2", "VERSION\t3")],
		["wrong preinit object", (trace: string) => trace.replace("PREINIT\t100", "PREINIT\t300")],
		["unknown closed object", (trace: string) => trace.replace("CLOSE\t300", "CLOSE\t999")],
		["overflow address", (trace: string) => trace.replace("\t1100\t", "\t18446744073709551616\t")],
		["duplicate object", (trace: string) => trace.replace("OPEN\t300", "OPEN\t100")],
		["NUL path", (trace: string) => trace.replace(Buffer.from("/tmp/学生 home/lib.so").toString("hex"), "00")],
		["collector error", (trace: string) => trace.replace("NOTIFY\tCLOSE\t300", "ERROR\t6661696c6564")],
		["data after end", (trace: string) => trace.replace("EXIT\t0", "NOTIFY\tCLOSE\t300")],
		["data after completion", (trace: string) => `${trace}11\t1234\tSIGNAL\t10\n`],
	] as const)("rejects %s", (_name, mutate) => {
		expect(() => parseCfdRuntimeAuditTrace(encoder.encode(mutate(validTrace())))).toThrow();
	});
});
