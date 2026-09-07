/** Shared engine registry — single source of truth for all engine surfaces. */
import { describe, expect, test } from "bun:test";
import {
	ENGINES,
	AUTO_ENGINE_VALUES,
	isAutoEngine,
	isEngineType,
	SELECTABLE_ENGINES,
	engineByCommand,
	engineDef,
	engineLabel,
} from "../../core/engines";
import type { EngineType } from "../../core/types";

describe("engine registry", () => {
	test("covers every EngineType value exactly once", () => {
		const values = ENGINES.map((e) => e.value).sort();
		expect(values).toEqual(["analytical", "auto", "neuralfoil", "openfoam", "su2", "xfoil"]);
		expect(new Set(values).size).toBe(values.length);
	});
	test("XFOIL is present and selectable (the reported gap)", () => {
		const x = engineDef("xfoil");
		expect(x.label).toBe("XFOIL");
		expect(x.selectable).toBe(true);
		expect(SELECTABLE_ENGINES.some((e) => e.value === "xfoil")).toBe(true);
	});
	test("CFD/OpenFOAM is a selectable engine", () => {
		const cfd = engineDef("openfoam");
		expect(cfd.label).toContain("CFD");
		expect(cfd.requires).toBe("openfoam");
		expect(SELECTABLE_ENGINES.some((e) => e.value === "openfoam")).toBe(true);
	});
	test("command names + aliases are globally unique", () => {
		const toks = ENGINES.flatMap((e) => [e.command, ...e.aliases]);
		expect(new Set(toks).size).toBe(toks.length);
	});
	test("engineByCommand resolves names and aliases", () => {
		expect(engineByCommand("xf")?.value).toBe("xfoil");
		expect(engineByCommand("XFOIL")?.value).toBe("xfoil");
		expect(engineByCommand("nf")?.value).toBe("neuralfoil");
		expect(engineByCommand("openfoam")?.value).toBe("openfoam");
		expect(engineByCommand("nonsense")).toBeUndefined();
	});
	test("engineLabel falls back to the raw value for unknowns", () => {
		expect(engineLabel("xfoil")).toBe("XFOIL");
		expect(engineLabel("weird" as EngineType)).toBe("weird");
	});
});


test("automatic targets are only the three ordinary analysis engines", () => {
	expect(AUTO_ENGINE_VALUES).toEqual(["neuralfoil", "xfoil", "analytical"]);
	for (const engine of ENGINES) {
		expect(isEngineType(engine.value)).toBe(true);
		expect(isAutoEngine(engine.value)).toBe(["neuralfoil", "xfoil", "analytical"].includes(engine.value));
	}
	for (const value of [null, undefined, 5, "unknown", {}]) {
		expect(isEngineType(value)).toBe(false);
		expect(isAutoEngine(value)).toBe(false);
	}
});


test("SU2 is explicit and does not enter automatic targets", () => {
	expect(engineDef("su2").requires).toBe("su2");
	expect(engineByCommand("su2")?.value).toBe("su2");
	expect(isAutoEngine("su2")).toBe(false);
});
