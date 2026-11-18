import { expect, test } from "bun:test";
import * as native from "../../../scripts/native-supervisor";

const target = "bun-linux-x64";
const source = "a".repeat(64), included = "b".repeat(64);
const caseSelectors = [
	["clean-exit7", 1], ["exec-enoent", 2], ["exec-eacces", 3], ["stop-enoent", 4], ["stop-eacces", 5],
	["timeout-enoent", 6], ["timeout-eacces", 7], ["partial-report", 8], ["oversized-first", 9], ["oversized-split", 10],
	["late-cleanup", 11], ["drain-expiry", 12], ["setup-mask-stop", 13], ["setup-mask-timeout", 14],
	["setup-mask-normal", 15], ["report-zero", 16],
] as const;
const invalidNames = ["", "unknown", "toString", "__proto__", "constructor",
	"exec-enoent -include /tmp/source", "exec-enoent\n-DFOO=1"];

test("state recipe pins its source and included main under a fixed separate purpose", () => {
	expect(native.supervisorExecCollisionStateRecipe, "missing collision state recipe API").toBeFunction();
	const recipe = native.supervisorExecCollisionStateRecipe(target, source, included);
	expect(recipe).toEqual({
		...native.supervisorRecipe(target, source), purpose: "test-only-exec-collision-state",
		includedMainSha256: included,
	});
	expect(recipe).not.toHaveProperty("collisionCase");
	expect(recipe.flags).toEqual(native.supervisorRecipe(target, source).flags);
});

test("state recipe identities isolate source, included main, production, helper and owner", () => {
	expect(native.supervisorExecCollisionStateRecipe, "missing collision state recipe API").toBeFunction();
	const recipe = native.supervisorExecCollisionStateRecipe(target, source, included);
	for (const changed of [
		native.supervisorRecipe(target, source),
		native.supervisorExecCollisionRecipe(target, source, included, "clean-exit7"),
		native.supervisorExecCollisionOwnerRecipe(target, source, included),
		native.supervisorExecCollisionStateRecipe(target, "c".repeat(64), included),
		native.supervisorExecCollisionStateRecipe(target, source, "c".repeat(64)),
	]) expect(JSON.stringify(changed)).not.toBe(JSON.stringify(recipe));
});

test("state recipe rejects malformed source and included main identities including newline", () => {
	expect(native.supervisorExecCollisionStateRecipe, "missing collision state recipe API").toBeFunction();
	for (const invalid of ["", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), `${source}\n`]) {
		expect(() => native.supervisorExecCollisionStateRecipe(target, invalid, included)).toThrow(/identity/i);
		expect(() => native.supervisorExecCollisionStateRecipe(target, source, invalid)).toThrow(/identity/i);
	}
});

test("state recipe supports ARM64 without compilation and rejects unsupported or inherited targets", () => {
	expect(native.supervisorExecCollisionStateRecipe, "missing collision state recipe API").toBeFunction();
	expect(native.supervisorExecCollisionStateRecipe("bun-linux-arm64", source, included).target)
		.toBe("aarch64-linux-musl");
	for (const unsupported of ["bun-darwin-arm64", "bun-windows-x64", "toString", "__proto__", "constructor"]) {
		expect(() => native.supervisorExecCollisionStateRecipe(unsupported, source, included)).toThrow(/unsupported.*target/i);
	}
});

test("state preparation rejects invalid targets before native inputs or cache I/O", async () => {
	expect(native.prepareSupervisorExecCollisionStateTest, "missing collision state preparation API").toBeFunction();
	for (const unsupported of ["bun-darwin-arm64", "toString", "__proto__", "constructor"]) {
		await expect(native.prepareSupervisorExecCollisionStateTest(unsupported)).rejects.toThrow(/unsupported.*target/i);
	}
});

for (const reason of [new Error("no state build"), Object.freeze(Object.create(null))]) {
	test(`state pre-abort preserves exact ${reason instanceof Error ? "Error" : "null-prototype"} reason before I/O and validation`, async () => {
		expect(native.prepareSupervisorExecCollisionStateTest, "missing collision state preparation API").toBeFunction();
		await expect(native.prepareSupervisorExecCollisionStateTest("unsupported", AbortSignal.abort(reason))).rejects.toBe(reason);
	});
}

for (const [name, selector] of caseSelectors) {
	test(`collision recipe fixes ${name} to selector ${selector}`, () => {
		expect(native.supervisorExecCollisionRecipe, "missing collision recipe API").toBeFunction();
		expect(native.supervisorExecCollisionRecipe(target, source, included, name)).toEqual({
			...native.supervisorRecipe(target, source), purpose: "test-only-exec-collision",
			includedMainSha256: included, collisionCase: { name, selector },
		});
	});
}

test("collision owner pins its source and included fixture under a separate purpose", () => {
	expect(native.supervisorExecCollisionOwnerRecipe, "missing collision owner recipe API").toBeFunction();
	expect(native.supervisorExecCollisionOwnerRecipe(target, source, included)).toEqual({
		...native.supervisorRecipe(target, source), purpose: "test-only-exec-collision-owner",
		includedFixtureSha256: included,
	});
});

test("collision recipe identities isolate cases, wrapper, included main and owner fixture", () => {
	expect(native.supervisorExecCollisionRecipe, "missing collision recipe API").toBeFunction();
	expect(native.supervisorExecCollisionOwnerRecipe, "missing collision owner recipe API").toBeFunction();
	const recipe = native.supervisorExecCollisionRecipe(target, source, included, caseSelectors[0][0]);
	const owner = native.supervisorExecCollisionOwnerRecipe(target, source, included);
	for (const changed of [
		native.supervisorRecipe(target, source), owner,
		native.supervisorExecCollisionRecipe(target, source, included, caseSelectors[1][0]),
		native.supervisorExecCollisionRecipe(target, "c".repeat(64), included, caseSelectors[0][0]),
		native.supervisorExecCollisionRecipe(target, source, "c".repeat(64), caseSelectors[0][0]),
	]) expect(JSON.stringify(changed)).not.toBe(JSON.stringify(recipe));
	for (const changed of [
		native.supervisorExecCollisionOwnerRecipe(target, "c".repeat(64), included),
		native.supervisorExecCollisionOwnerRecipe(target, source, "c".repeat(64)),
	]) expect(JSON.stringify(changed)).not.toBe(JSON.stringify(owner));
});

test("production recipe acquires no collision purpose, selector or included identity", () => {
	const recipe = native.supervisorRecipe(target, source);
	for (const key of ["purpose", "collisionCase", "includedMainSha256", "includedFixtureSha256"]) {
		expect(recipe).not.toHaveProperty(key);
	}
});

test("collision recipes reject every malformed source and included hash identity", () => {
	expect(native.supervisorExecCollisionRecipe, "missing collision recipe API").toBeFunction();
	expect(native.supervisorExecCollisionOwnerRecipe, "missing collision owner recipe API").toBeFunction();
	for (const invalid of ["", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), `${source}\n`]) {
		expect(() => native.supervisorExecCollisionRecipe(target, invalid, included, caseSelectors[0][0])).toThrow();
		expect(() => native.supervisorExecCollisionRecipe(target, source, invalid, caseSelectors[0][0])).toThrow();
		expect(() => native.supervisorExecCollisionOwnerRecipe(target, invalid, included)).toThrow();
		expect(() => native.supervisorExecCollisionOwnerRecipe(target, source, invalid)).toThrow();
	}
});

test("collision recipes reject unknown, inherited and injected case names", () => {
	expect(native.supervisorExecCollisionRecipe, "missing collision recipe API").toBeFunction();
	for (const name of invalidNames) {
		expect(() => native.supervisorExecCollisionRecipe(target, source, included, name)).toThrow(/unsupported.*case/i);
	}
});

test("collision recipes support Linux ARM64 but reject unsupported and inherited targets", () => {
	expect(native.supervisorExecCollisionRecipe, "missing collision recipe API").toBeFunction();
	expect(native.supervisorExecCollisionOwnerRecipe, "missing collision owner recipe API").toBeFunction();
	expect(native.supervisorExecCollisionRecipe("bun-linux-arm64", source, included, caseSelectors[0][0]).target)
		.toBe("aarch64-linux-musl");
	expect(native.supervisorExecCollisionOwnerRecipe("bun-linux-arm64", source, included).target)
		.toBe("aarch64-linux-musl");
	for (const unsupported of ["bun-darwin-arm64", "bun-windows-x64", "toString", "__proto__"]) {
		expect(() => native.supervisorExecCollisionRecipe(unsupported, source, included, caseSelectors[0][0])).toThrow(/unsupported/i);
		expect(() => native.supervisorExecCollisionOwnerRecipe(unsupported, source, included)).toThrow(/unsupported/i);
	}
});

test("collision preparation rejects invalid target or case before absent native inputs and cache work", async () => {
	expect(native.prepareSupervisorExecCollisionTest, "missing collision preparation API").toBeFunction();
	expect(native.prepareSupervisorExecCollisionOwnerTest, "missing collision owner preparation API").toBeFunction();
	for (const name of invalidNames) {
		await expect(native.prepareSupervisorExecCollisionTest(target, name)).rejects.toThrow(/unsupported.*case/i);
	}
	for (const unsupported of ["bun-darwin-arm64", "__proto__"]) {
		await expect(native.prepareSupervisorExecCollisionTest(unsupported, caseSelectors[0][0])).rejects.toThrow(/unsupported.*target/i);
		await expect(native.prepareSupervisorExecCollisionOwnerTest(unsupported)).rejects.toThrow(/unsupported.*target/i);
	}
});

for (const reason of [new Error("no collision build"), Object.freeze(Object.create(null))]) {
	test(`collision pre-abort preserves exact ${reason instanceof Error ? "Error" : "null-prototype"} reason before validation`, async () => {
		expect(native.prepareSupervisorExecCollisionTest, "missing collision preparation API").toBeFunction();
		expect(native.prepareSupervisorExecCollisionOwnerTest, "missing collision owner preparation API").toBeFunction();
		const signal = AbortSignal.abort(reason);
		await expect(native.prepareSupervisorExecCollisionTest("unsupported", "invalid", signal)).rejects.toBe(reason);
		await expect(native.prepareSupervisorExecCollisionOwnerTest("unsupported", signal)).rejects.toBe(reason);
	});
}
