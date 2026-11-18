import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
const path = new URL("../../../scripts/native-supervisor.ts", import.meta.url);
const native = existsSync(path) ? await import("../../../scripts/native-supervisor") : null;
function builder() {
	expect(native, "native supervisor recipe/ELF validator is not implemented").not.toBeNull();
	if (!native) throw new Error("Missing native builder");
	return native;
}
function elf(machine = 62): Uint8Array {
	const bytes = new Uint8Array(120), view = new DataView(bytes.buffer);
	bytes.set([127, 69, 76, 70, 2, 1, 1]);
	view.setUint16(16, 2, true); view.setUint16(18, machine, true);
	view.setUint32(20, 1, true); view.setBigUint64(32, 64n, true);
	view.setUint16(52, 64, true); view.setUint16(54, 56, true); view.setUint16(56, 1, true);
	view.setUint32(64, 1, true);
	return bytes;
}
test("recipe pins ABI, source, compiler, limits and static musl target", () => {
	const module = builder();
	const recipe = module.supervisorRecipe("bun-linux-x64", "a".repeat(64));
	expect(recipe).toMatchObject({ abi: 1, sourceSha256: "a".repeat(64), target: "x86_64-linux-musl",
		compiler: { version: "0.16.0" }, limits: { commands: 1048576, output: 33554432, registry: 256 } });
	expect(recipe.flags).toContain("-static");
	expect(recipe.flags).toContain("-Werror");
	expect(module.supervisorRecipe("bun-linux-arm64", "b".repeat(64)).target).toBe("aarch64-linux-musl");
	expect(() => module.supervisorRecipe("bun-darwin-arm64", "a".repeat(64))).toThrow(/unsupported/i);
});
test("ELF validation checks machine, program-header bounds and absence of interpreter/dynamic deps", () => {
	const module = builder();
	expect(() => module.validateSupervisorElf(elf(), "bun-linux-x64")).not.toThrow();
	expect(() => module.validateSupervisorElf(elf(183), "bun-linux-arm64")).not.toThrow();
	for (const bytes of [elf(183), elf().subarray(0, 100), new Uint8Array(120)]) {
		expect(() => module.validateSupervisorElf(bytes, "bun-linux-x64")).toThrow();
	}
	const interpreted = elf(); new DataView(interpreted.buffer).setUint32(64, 3, true);
	expect(() => module.validateSupervisorElf(interpreted, "bun-linux-x64")).toThrow(/interpreter/i);
	const dynamic = elf(); new DataView(dynamic.buffer).setUint32(64, 2, true);
	expect(() => module.validateSupervisorElf(dynamic, "bun-linux-x64")).toThrow(/dynamic/i);
});
test("cancelled preparation rejects the exact reason before reading source or cache", async () => {
	const module = builder(), controller = new AbortController();
	const reason = new Error("cancelled native preparation");
	controller.abort(reason);
	await expect(module.prepareSupervisor("bun-linux-x64", controller.signal)).rejects.toBe(reason);
});

test("pre-exec fault recipes isolate source, shim and compile-time selector from production", () => {
	const module = builder();
	expect(module.supervisorPreexecRecipe, "missing test-only pre-exec recipe").toBeFunction();
	const source = "a".repeat(64), shim = "b".repeat(64);
	const recipe = module.supervisorPreexecRecipe("bun-linux-x64", source, shim, "stdin-dup2");
	expect(recipe).toMatchObject({ sourceSha256: source, shimSha256: shim,
		purpose: "test-only-preexec", fault: { name: "stdin-dup2", selector: 1 } });
	expect(recipe.flags).toContain("-static");
	expect(module.supervisorRecipe("bun-linux-x64", source)).not.toHaveProperty("fault");
	expect(module.supervisorRecipe("bun-linux-x64", source)).not.toHaveProperty("purpose");
	expect(module.supervisorPreexecRecipe("bun-linux-x64", source, shim, "report-readerless"))
		.toMatchObject({ fault: { name: "report-readerless", selector: 13 } });
	expect(JSON.stringify(module.supervisorPreexecRecipe("bun-linux-x64", source, shim, "stdout-dup2")))
		.not.toBe(JSON.stringify(recipe));
	expect(JSON.stringify(module.supervisorPreexecRecipe("bun-linux-x64", source, "c".repeat(64), "stdin-dup2")))
		.not.toBe(JSON.stringify(recipe));
	expect(JSON.stringify(module.supervisorPreexecRecipe("bun-linux-x64", "d".repeat(64), shim, "stdin-dup2")))
		.not.toBe(JSON.stringify(recipe));
});

test("pre-exec fault recipes reject unknown selectors, hashes and non-Linux targets", () => {
	const module = builder();
	expect(module.supervisorPreexecRecipe, "missing test-only pre-exec recipe").toBeFunction();
	for (const fault of ["", "not-a-fault", "-include /tmp/source", "toString", "__proto__"]) {
		expect(() => module.supervisorPreexecRecipe("bun-linux-x64", "a".repeat(64), "b".repeat(64), fault)).toThrow();
	}
	expect(() => module.supervisorPreexecRecipe("bun-linux-x64", "a".repeat(64), "invalid", "stdin-dup2")).toThrow();
	expect(() => module.supervisorPreexecRecipe("bun-darwin-arm64", "a".repeat(64), "b".repeat(64), "stdin-dup2")).toThrow();
});

test("pre-exec fault preparation preserves pre-abort reason without a build", async () => {
	const module = builder();
	expect(module.prepareSupervisorPreexecFault, "missing test-only pre-exec preparation").toBeFunction();
	const reason = new Error("cancelled test-only native preparation");
	await expect(module.prepareSupervisorPreexecFault("bun-linux-x64", "stdin-dup2", AbortSignal.abort(reason)))
		.rejects.toBe(reason);
});

test("ownership primitive fault recipes pin a separate shim, selector and purpose", () => {
	const module = builder();
	expect(module.supervisorOwnershipFaultRecipe, "missing fixed ownership primitive recipe").toBeFunction();
	const source = "a".repeat(64), shim = "b".repeat(64);
	const recipe = module.supervisorOwnershipFaultRecipe("bun-linux-x64", source, shim, "proc-open-denied");
	expect(recipe).toMatchObject({ sourceSha256: source, purpose: "test-only-ownership-primitive",
		ownershipShimSha256: shim, ownershipFault: { name: "proc-open-denied", selector: 1 } });
	expect(recipe.flags).toContain("-static");
	expect(recipe.flags).toContain("-Werror");
	expect(module.supervisorRecipe("bun-linux-x64", source)).not.toHaveProperty("ownershipFault");
	expect(module.supervisorOwnershipFaultRecipe("bun-linux-x64", source, shim, "signal-term-denied"))
		.toMatchObject({ ownershipFault: { name: "signal-term-denied", selector: 6 } });
	expect(JSON.stringify(module.supervisorOwnershipFaultRecipe("bun-linux-x64", source, "c".repeat(64), "proc-open-denied")))
		.not.toBe(JSON.stringify(recipe));
});

test("ownership primitive recipes reject unknown selectors and invalid identities", () => {
	const module = builder();
	expect(module.supervisorOwnershipFaultRecipe, "missing fixed ownership primitive recipe").toBeFunction();
	for (const name of ["", "__proto__", "toString", "not-a-fault", "-include /tmp/source"]) {
		expect(() => module.supervisorOwnershipFaultRecipe("bun-linux-x64", "a".repeat(64), "b".repeat(64), name)).toThrow();
	}
	expect(() => module.supervisorOwnershipFaultRecipe("bun-linux-x64", "a".repeat(64), "bad", "proc-open-denied")).toThrow();
	expect(() => module.supervisorOwnershipFaultRecipe("bun-darwin-arm64", "a".repeat(64), "b".repeat(64), "proc-open-denied")).toThrow();
});

test("ownership primitive fault preparation preserves pre-abort before cache or compiler", async () => {
	const module = builder();
	expect(module.prepareSupervisorOwnershipFaultTest, "missing fixed ownership primitive preparation").toBeFunction();
	const reason = Object.freeze({ kind: "no ownership fault build" });
	await expect(module.prepareSupervisorOwnershipFaultTest("bun-linux-x64", "proc-open-denied", AbortSignal.abort(reason)))
		.rejects.toBe(reason);
});

test("fixture-process outer owner preparation preserves pre-abort before allocation", async () => {
	const module = builder();
	expect(module.prepareSupervisorCaseOwnerTest, "missing fixed fixture-process owner preparation").toBeFunction();
	const reason = Object.freeze({ kind: "no fixture-process owner build" });
	await expect(module.prepareSupervisorCaseOwnerTest("bun-linux-x64", AbortSignal.abort(reason))).rejects.toBe(reason);
});
