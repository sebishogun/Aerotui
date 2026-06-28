/**
 * TUI error log — appends diagnostics to a file (OpenTUI swallows console.*).
 */

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { logError, logFilePath } from "../../tui/logger";

describe("logFilePath", () => {
	test("points at the aerotui log file", () => {
		expect(logFilePath()).toContain("aerotui");
		expect(logFilePath().endsWith("aerotui.log")).toBe(true);
	});
});

describe("logError", () => {
	test("appends a timestamped, context-tagged line for an Error", () => {
		const tag = `unit-test-${process.pid}-${process.hrtime.bigint()}`;
		logError(tag, new Error("boom"));
		expect(existsSync(logFilePath())).toBe(true);
		const contents = readFileSync(logFilePath(), "utf-8");
		expect(contents).toContain(tag);
		expect(contents).toContain("boom");
	});

	test("handles non-Error values without throwing", () => {
		const tag = `unit-test-str-${process.pid}-${process.hrtime.bigint()}`;
		expect(() => logError(tag, "plain string reason")).not.toThrow();
		expect(readFileSync(logFilePath(), "utf-8")).toContain("plain string reason");
	});
});
