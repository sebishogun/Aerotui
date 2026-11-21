import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { PassThrough } from "node:stream";
import type { TerminalReceipt } from "../../integrations/native-supervisor-protocol";

const path = `${import.meta.dir}/../../integrations/native-supervisor-output.ts`;
const module = existsSync(path) ? await import("../../integrations/native-supervisor-output") : null;
const LIMIT = 32 * 1024 * 1024;

function fixture(autoDestroy = true) {
	expect(module, "bounded supervisor output capture is not implemented").not.toBeNull();
	if (!module) throw new Error("Missing bounded output capture");
	const stdout = new PassThrough({ autoDestroy }), stderr = new PassThrough({ autoDestroy });
	const failures: Error[] = [];
	const capture = new module.SupervisorOutputCapture(stdout, stderr, error => failures.push(error));
	return { stdout, stderr, failures, capture };
}

function receipt(stdoutBytes: number, stderrBytes = 0): TerminalReceipt {
	return { abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null,
		reaped: 1, stdoutBytes, stderrBytes, quiescent: true, drained: true };
}

function proof(stdoutBytes: number, stderrBytes = 0) {
	return { exit: Promise.resolve({ code: 0, signal: null }),
		receipt: Promise.resolve(receipt(stdoutBytes, stderrBytes)) };
}

describe("bounded continuous supervisor output", () => {
	test("capture drains before consumption and transfers its only accumulator once", async () => {
		const { capture, stdout, stderr, failures } = fixture();
		stdout.end("fixture\n"); stderr.end("tail\n");
		await capture.drained;
		expect(capture.stats()).toMatchObject({ state: "ready", stdoutBytes: 8, stderrBytes: 5,
			retainedStdoutCodeUnits: 8, retainedStderrCodeUnits: 5 });
		expect(await capture.consume(proof(8, 5))).toEqual({ stdout: "fixture\n", stderr: "tail\n", polarPoints: 0 });
		expect(capture.stats()).toMatchObject({ state: "consumed", retainedStdoutCodeUnits: 0, retainedStderrCodeUnits: 0 });
		await expect(capture.consume(proof(8, 5))).rejects.toThrow("already");
		expect(failures).toHaveLength(0);
	});

	test("late stream errors after transfer cannot mutate consumed state or request STOP", async () => {
		const { capture, stdout, stderr, failures } = fixture(false);
		try {
			stdout.end("fixture\n"); stderr.end(); await capture.drained;
			expect((await capture.consume(proof(8))).stdout).toBe("fixture\n");
			stdout.emit("error", new Error("late stdout error"));
			stderr.emit("error", new Error("late stderr error"));
			expect(capture.stats().state).toBe("consumed");
			expect(failures).toHaveLength(0);
		} finally { stdout.destroy(); stderr.destroy(); }
	});

	for (const phase of ["pending", "consumed"] as const) {
		test(`rejected duplicate permission cannot poison a ${phase} legitimate consumption`, async () => {
			const { capture, stdout, stderr, failures } = fixture();
			const ready = Promise.withResolvers<void>();
			stdout.end("fixture\n"); stderr.end(); await capture.drained;
			const first = capture.consume(proof(8), ready.promise);
			void first.catch(() => {});
			if (phase === "consumed") { ready.resolve(); await first; }
			await expect(capture.consume(proof(8), Promise.reject(new Error("duplicate permission failed"))))
				.rejects.toThrow("already");
			ready.resolve();
			expect((await first).stdout).toBe("fixture\n");
			expect(capture.stats().state).toBe("consumed");
			expect(failures).toHaveLength(0);
		});
	}

	for (const fragmented of [false, true]) {
		test(`initial BOM is preserved on both streams, fragmented=${fragmented}`, async () => {
			const { capture, stdout, stderr } = fixture();
			const bytes = Buffer.from("\uFEFFα\n");
			if (fragmented) {
				for (const byte of bytes) { stdout.write(Buffer.from([byte])); stderr.write(Buffer.from([byte])); }
				stdout.end(); stderr.end();
			} else { stdout.end(bytes); stderr.end(bytes); }
			expect(await capture.consume(proof(bytes.length, bytes.length))).toEqual({
				stdout: "\uFEFFα\n", stderr: "\uFEFFα\n", polarPoints: 0,
			});
		});
	}

	test("UTF-8 fragments and final decoder flush precede one CR/CRLF normalization", async () => {
		const { capture, stdout, stderr } = fixture();
		const text = "α\r\n翼\r🙂\n";
		const bytes = Buffer.from(text);
		for (const byte of bytes) stdout.write(Buffer.from([byte]));
		stdout.end(Buffer.from([0xe2, 0x82]));
		stderr.write(Buffer.from([0xce])); stderr.end(Buffer.from([0xb2, 0x0d]));
		expect(await capture.consume(proof(bytes.length + 2, 3))).toEqual({
			stdout: "α\n翼\n🙂\n�", stderr: "β\n", polarPoints: 0,
		});
	});

	test("polar marker counting spans chunks without rescanning the transcript", async () => {
		const { capture, stdout, stderr } = fixture();
		const marker = "Point added to stored polar";
		const text = `${marker}xx${marker}${marker}`;
		for (let i = 0; i < text.length; i += 7) stdout.write(text.slice(i, i + 7));
		stdout.end(); stderr.end();
		expect((await capture.consume(proof(Buffer.byteLength(text)))).polarPoints).toBe(3);
	});

	test("stderr retains only its bounded tail while all raw bytes are counted", async () => {
		const { capture, stdout, stderr } = fixture();
		stdout.end();
		stderr.write("a".repeat(65536)); stderr.end("tail");
		await capture.drained;
		expect(capture.stats()).toMatchObject({ stderrBytes: 65540, retainedStderrCodeUnits: 65536 });
		const result = await capture.consume(proof(0, 65540));
		expect(result.stderr).toBe(`${"a".repeat(65532)}tail`);
	});

	test("stderr ring wraps over uneven chunks and split multibyte characters", async () => {
		const { capture, stdout, stderr } = fixture();
		const text = `${"α🙂翼\r\n".repeat(24000)}last-β`;
		const bytes = Buffer.from(text);
		for (let offset = 0, turn = 0; offset < bytes.length; turn++) {
			const end = Math.min(bytes.length, offset + [13, 65501, 4093, 17][turn % 4]);
			stderr.write(bytes.subarray(offset, end)); offset = end;
		}
		stdout.end(); stderr.end();
		expect((await capture.consume(proof(0, bytes.length))).stderr).toBe(text.slice(-65536).replace(/\r\n?/g, "\n"));
	});

	test("combined cap accepts exactly 32MiB across stdout and stderr", async () => {
		const { capture, stdout, stderr, failures } = fixture();
		const block = Buffer.allocUnsafe(65536);
		for (let i = 0; i < block.length; i++) block[i] = 97 + i % 26;
		const expected = new Bun.CryptoHasher("sha256");
		for (let i = 0; i < 496; i++) stdout.write(block);
		for (let i = 0; i < 496; i++) expected.update(block);
		for (let i = 0; i < 16; i++) stderr.write(block);
		stdout.end(); stderr.end();
		const result = await capture.consume(proof(31 * 1024 * 1024, 1024 * 1024));
		expect(result.stdout.length).toBe(31 * 1024 * 1024);
		expect(new Bun.CryptoHasher("sha256").update(result.stdout).digest("hex")).toBe(expected.digest("hex"));
		expect(result.stderr).toBe(block.toString());
		expect(failures).toHaveLength(0);
	});

	test("one byte over the combined cap stops once then drains and discards", async () => {
		const { capture, stdout, stderr, failures } = fixture();
		const block = Buffer.alloc(65536, 97);
		for (let i = 0; i < 512; i++) stdout.write(block);
		stderr.write("!"); stdout.write("more"); stderr.write("discard");
		stdout.end(); stderr.end();
		await capture.drained;
		expect(failures).toHaveLength(1);
		expect(failures[0]).toMatchObject({ kind: "output-limit" });
		expect(capture.stats()).toMatchObject({ state: "failed", stdoutBytes: LIMIT + 4,
			stderrBytes: 8, retainedStdoutCodeUnits: 0, retainedStderrCodeUnits: 0 });
		await expect(capture.consume(proof(LIMIT + 4, 8))).rejects.toBe(failures[0]);
	});

	test("receipt and helper exit cannot replace delayed actual data EOF", async () => {
		const { capture, stdout, stderr } = fixture();
		let complete = false;
		const pending = capture.consume(proof(8)).then(value => { complete = true; return value; });
		stdout.write("fixture\n"); stderr.end();
		await new Promise<void>(resolve => setImmediate(resolve));
		expect(complete).toBe(false);
		expect(capture.stats().retainedStdoutCodeUnits).toBe(8);
		stdout.end();
		expect((await pending).stdout).toBe("fixture\n");
	});

	test("data EOF and receipt cannot replace helper exit", async () => {
		const { capture, stdout, stderr } = fixture();
		const exit = Promise.withResolvers<{ code: number | null; signal: string | null }>();
		stdout.end("fixture\n"); stderr.end(); await capture.drained;
		let complete = false;
		const pending = capture.consume({ ...proof(8), exit: exit.promise }).then(value => { complete = true; return value; });
		await new Promise<void>(resolve => setImmediate(resolve));
		expect(complete).toBe(false);
		exit.resolve({ code: 0, signal: null });
		expect((await pending).stdout).toBe("fixture\n");
	});

	test("data EOF and helper exit cannot replace receipt EOF/decoder completion", async () => {
		const { capture, stdout, stderr } = fixture();
		const terminal = Promise.withResolvers<TerminalReceipt>();
		stdout.end("fixture\n"); stderr.end(); await capture.drained;
		let complete = false;
		const pending = capture.consume({ ...proof(8), receipt: terminal.promise }).then(value => { complete = true; return value; });
		await new Promise<void>(resolve => setImmediate(resolve));
		expect(complete).toBe(false);
		terminal.resolve(receipt(8));
		expect((await pending).stdout).toBe("fixture\n");
	});

	for (const counts of [[9, 0], [8, 1]] as const) {
		test(`raw byte identity rejects receipt counts ${counts.join("/")} despite clean exit/EOF`, async () => {
			const { capture, stdout, stderr, failures } = fixture();
			stdout.end("fixture\n"); stderr.end();
			await expect(capture.consume(proof(counts[0], counts[1]))).rejects.toMatchObject({ kind: "transport" });
			expect(failures).toHaveLength(1);
			expect(capture.stats().retainedStdoutCodeUnits).toBe(0);
		});
	}

	for (const source of ["stdout", "stderr"] as const) {
		test(`${source} close without actual EOF rejects instead of publishing`, async () => {
			const f = fixture();
			const pending = f.capture.consume(proof(0));
			void pending.catch(() => {});
			f[source].destroy(); f[source === "stdout" ? "stderr" : "stdout"].end();
			await expect(pending).rejects.toMatchObject({ kind: "transport" });
			expect(f.failures).toHaveLength(1);
		});
	}

	test("raw reader error preserves the first failure and still drains the other reader", async () => {
		const { capture, stdout, stderr, failures } = fixture();
		const reason = new Error("raw reader failed");
		const pending = capture.consume(proof(0));
		void pending.catch(() => {});
		stdout.destroy(reason); stderr.end("discard");
		await expect(pending).rejects.toMatchObject({ kind: "transport", cause: reason });
		expect(failures).toHaveLength(1);
		expect(capture.stats().retainedStderrCodeUnits).toBe(0);
	});

	for (const failed of ["helper", "terminal", "timeout", "drain", "receipt"] as const) {
		test(`${failed} failure cannot authorize output publication`, async () => {
			const { capture, stdout, stderr } = fixture();
			stdout.end(); stderr.end();
			const completion = proof(0);
			if (failed === "helper") completion.exit = Promise.resolve({ code: 70, signal: null });
			if (failed === "terminal") completion.receipt = Promise.resolve({ ...receipt(0), exitCode: 7 });
			if (failed === "timeout") completion.receipt = Promise.resolve({
				...receipt(0), reason: "timeout", exitCode: null, signal: 15,
			});
			if (failed === "drain") completion.receipt = Promise.resolve({ ...receipt(0), drained: false });
			if (failed === "receipt") completion.receipt = Promise.reject(new Error("missing receipt EOF"));
			await expect(capture.consume(completion)).rejects.toBeInstanceOf(Error);
		});
	}

	test("deferred consumer retains capture until one bounded transfer", async () => {
		const { capture, stdout, stderr } = fixture();
		const ready = Promise.withResolvers<void>();
		stdout.end("fixture\n"); stderr.end(); await capture.drained;
		let complete = false;
		const pending = capture.consume(proof(8), ready.promise, 1000).then(value => { complete = true; return value; });
		await new Promise<void>(resolve => setImmediate(resolve));
		expect(complete).toBe(false);
		expect(capture.stats()).toMatchObject({ state: "ready", retainedStdoutCodeUnits: 8 });
		ready.resolve();
		expect((await pending).stdout).toBe("fixture\n");
		expect(capture.stats()).toMatchObject({ state: "consumed", retainedStdoutCodeUnits: 0 });
	});

	test("never-ready consumer has a bounded failed disposition and drops retained text", async () => {
		const { capture, stdout, stderr, failures } = fixture();
		stdout.end("fixture\n"); stderr.end();
		await expect(capture.consume(proof(8), new Promise<void>(() => {}), 20))
			.rejects.toMatchObject({ kind: "consumer" });
		expect(capture.stats()).toMatchObject({ state: "failed", retainedStdoutCodeUnits: 0 });
		expect(failures).toHaveLength(1);
	}, 1000);

	test("consumer rejection is observed even if it arrives before proof gates", async () => {
		const { capture, stdout, stderr } = fixture();
		const reason = new Error("consumer rejected");
		const pending = capture.consume(proof(0), Promise.reject(reason));
		void pending.catch(() => {});
		stdout.end(); stderr.end();
		await expect(pending).rejects.toMatchObject({ kind: "consumer", cause: reason });
	});

	for (const timeout of [0, -1, 5001, Number.NaN]) {
		test(`invalid consumer deadline ${timeout} cannot expand the five-second bound`, async () => {
			const { capture, stdout, stderr } = fixture();
			stdout.end(); stderr.end();
			await expect(capture.consume(proof(0), Promise.resolve(), timeout)).rejects.toThrow();
		});
	}
});
