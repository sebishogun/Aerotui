import { describe, expect, test } from "bun:test";
import { Writable } from "node:stream";
import { restoreTerminalAfterShutdown } from "../../tui/terminalBackground";

describe("terminal restoration after shutdown", () => {
	test("restores background, attributes, screen and cursor in one write", async () => {
		const chunks: string[] = [];
		const output = new Writable({ write(chunk, _encoding, callback) { chunks.push(chunk.toString()); callback(); } });
		await restoreTerminalAfterShutdown(output);
		expect(chunks).toEqual(["\x1b]111\x07\x1b[0m\x1b[2J\x1b[3J\x1b[H\x1b[?25h"]);
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(output.listenerCount("error")).toBe(0);
		output.destroy();
	});
	test.each(["EIO", "EPIPE"])("absorbs an asynchronous %s from the terminal write", async (code) => {
		const output = new Writable({
			write(_chunk, _encoding, callback) {
				setTimeout(() => callback(Object.assign(new Error("closed terminal"), { code })), 5);
			},
		});
		await expect(restoreTerminalAfterShutdown(output)).resolves.toBeUndefined();
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(output.destroyed).toBe(true);
		expect(output.listenerCount("error")).toBe(0);
	});
	test("a synchronous write exception cannot prevent finalization", async () => {
		const output = new Writable({ write() { throw Object.assign(new Error("closed terminal"), { code: "EIO" }); } });
		await expect(restoreTerminalAfterShutdown(output)).resolves.toBeUndefined();
		await new Promise<void>((resolve) => setImmediate(resolve));
		output.destroy();
	});
	test("handles the write error when stream destruction emits it after a delay", async () => {
		const output = new Writable({
			write(_chunk, _encoding, callback) { callback(Object.assign(new Error("delayed terminal error"), { code: "EIO" })); },
			destroy(error, callback) { setTimeout(() => callback(error), 30); },
		});
		await restoreTerminalAfterShutdown(output);
		await Bun.sleep(60);
		expect(output.closed).toBe(true);
		expect(output.listenerCount("error")).toBe(0);
	});
	test("does not write to a terminal stream already destroyed", async () => {
		let writes = 0;
		const output = new Writable({ write(_chunk, _encoding, callback) { writes++; callback(); } });
		output.destroy();
		await restoreTerminalAfterShutdown(output);
		expect(writes).toBe(0);
	});
	test("a stalled write is bounded and its eventual error remains handled", async () => {
		let complete: ((error?: Error | null) => void) | undefined;
		const output = new Writable({ write(_chunk, _encoding, callback) { complete = callback; } });
		const started = Date.now();
		await restoreTerminalAfterShutdown(output);
		expect(Date.now() - started).toBeLessThan(1000);
		expect(complete).toBeDefined();
		complete?.(Object.assign(new Error("late closed terminal"), { code: "EIO" }));
		await new Promise<void>((resolve) => setImmediate(resolve));
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(output.destroyed).toBe(true);
		expect(output.listenerCount("error")).toBe(0);
	});
});
