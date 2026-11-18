import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import type { TerminalReceipt } from "../../integrations/native-supervisor-protocol";

const path = new URL("../fixtures/native-supervisor-case-injection.ts", import.meta.url);
const guard = existsSync(path) ? await import("../fixtures/native-supervisor-case-injection") : null;
const cleanup: TerminalReceipt = { abi: 1, event: "cleanup-failed", reason: "resource",
	reaped: 1, remainingDirect: null, quiescent: false };

test("budget injection guard accepts only the pre-terminal positive", () => {
	expect(guard, "missing synchronous injection barrier guard").not.toBeNull();
	if (!guard) throw new Error("Missing fixed injection guard");
	expect(() => guard.requirePreTerminalCaseInjection({ terminalDelivered: undefined })).not.toThrow();
	expect(() => guard.requirePreTerminalCaseInjection({ terminalDelivered: cleanup })).toThrow();
});

test("delayed arm rejects cleanup-failed delivered while its consumer was held", async () => {
	expect(guard, "missing synchronous injection barrier guard").not.toBeNull();
	if (!guard) throw new Error("Missing fixed injection guard");
	const heldArm = Promise.withResolvers<void>();
	let terminal: TerminalReceipt | undefined;
	const liveDelivery = { get terminalDelivered() { return terminal; } };
	const injection = heldArm.promise.then(() => guard.requirePreTerminalCaseInjection(liveDelivery));
	void injection.catch(() => {});
	terminal = cleanup; // Independent raw delivery precedes consumer continuation.
	heldArm.resolve();
	await expect(injection).rejects.toMatchObject({ kind: "late-case-injection" });
});
