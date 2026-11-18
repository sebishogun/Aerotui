import { expect, test } from "bun:test";
import * as native from "../../../scripts/native-supervisor";

const target = "bun-linux-x64", source = "a".repeat(64), included = "b".repeat(64);

test("caller ready-only recipe pins only its standalone source and fixed purpose with standard flags", () => {
	expect(native.supervisorCallerReadyOnlyRecipe, "missing caller ready-only recipe API").toBeFunction();
	const recipe = native.supervisorCallerReadyOnlyRecipe(target, source);
	expect(recipe).toEqual({ ...native.supervisorRecipe(target, source), purpose: "test-only-caller-ready-only" });
	for (const key of ["includedMainSha256", "includedFixtureSha256", "collisionCase", "selector"]) {
		expect(recipe).not.toHaveProperty(key);
	}
	expect(recipe.flags).toEqual(native.supervisorRecipe(target, source).flags);
});

test("caller ready-only identity isolates source, production, state, collision helper and owner", () => {
	expect(native.supervisorCallerReadyOnlyRecipe, "missing caller ready-only recipe API").toBeFunction();
	const recipe = native.supervisorCallerReadyOnlyRecipe(target, source);
	for (const changed of [
		native.supervisorCallerReadyOnlyRecipe(target, included),
		native.supervisorRecipe(target, source),
		native.supervisorExecCollisionStateRecipe(target, source, included),
		native.supervisorExecCollisionRecipe(target, source, included, "clean-exit7"),
		native.supervisorExecCollisionOwnerRecipe(target, source, included),
	]) expect(JSON.stringify(changed)).not.toBe(JSON.stringify(recipe));
});

test("caller ready-only recipe rejects malformed source hashes including trailing newline", () => {
	expect(native.supervisorCallerReadyOnlyRecipe, "missing caller ready-only recipe API").toBeFunction();
	for (const invalid of ["", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), `${source}\n`]) {
		expect(() => native.supervisorCallerReadyOnlyRecipe(target, invalid)).toThrow(/identity/i);
	}
});

test("caller ready-only recipe supports Linux ARM64 without compilation and rejects unsupported inherited targets", () => {
	expect(native.supervisorCallerReadyOnlyRecipe, "missing caller ready-only recipe API").toBeFunction();
	expect(native.supervisorCallerReadyOnlyRecipe("bun-linux-arm64", source).target).toBe("aarch64-linux-musl");
	for (const invalid of ["bun-darwin-arm64", "bun-windows-x64", "", "toString", "__proto__", "constructor"]) {
		expect(() => native.supervisorCallerReadyOnlyRecipe(invalid, source)).toThrow(/unsupported.*target/i);
	}
});

test("caller ready-only preparation rejects invalid targets before source or cache I/O", async () => {
	expect(native.prepareSupervisorCallerReadyOnlyTest, "missing caller ready-only preparation API").toBeFunction();
	for (const invalid of ["bun-darwin-arm64", "", "toString", "__proto__", "constructor"]) {
		await expect(native.prepareSupervisorCallerReadyOnlyTest(invalid)).rejects.toThrow(/unsupported.*target/i);
	}
});

for (const [name, reason] of [
	["Error", new Error("no caller build")],
	["null-prototype", Object.freeze(Object.create(null))],
	["opaque", Object.freeze({ toString() { throw new Error("opaque reason must not be formatted"); } })],
] as const) {
	test(`caller ready-only pre-abort preserves exact ${name} reason before validation or I/O`, async () => {
		expect(native.prepareSupervisorCallerReadyOnlyTest, "missing caller ready-only preparation API").toBeFunction();
		await expect(native.prepareSupervisorCallerReadyOnlyTest("unsupported", AbortSignal.abort(reason))).rejects.toBe(reason);
	});
}
