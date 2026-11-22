/**
 * F3: the lazy tool catalogue must derive its parameter metadata from the
 * registered Zod schemas — no second hand-written list that can drift.
 *
 * TOOL_CATALOG (mcp/catalog.ts) is the single canonical registration
 * descriptor: schemas + prose. The lazy TOOL_REGISTRY (server.ts), the
 * agent-facing MCP_TOOLS (tools-registry.ts) and get_tool_schema all derive
 * from it. These tests fail if any tool name, top-level schema parameter, or
 * default changes without the catalogue reflecting it.
 */
import { describe, expect, test } from "bun:test";
import { z, type ZodType } from "zod";
import { TOOL_CATALOG, deriveParameters, type ToolCatalogEntry } from "../../mcp/catalog";
import { ENGINES } from "../../core/engines";
import { MCP_TOOLS } from "../../mcp/tools-registry";
import { TOOL_REGISTRY } from "../../mcp/server";

const catalogOf = TOOL_CATALOG as Record<string, ToolCatalogEntry>;

describe("deriveParameters (zod schema → catalogue metadata)", () => {
	test("VSPAERO exposes and validates moment reference, wake and CPU inputs", () => {
		const schema = z.object(TOOL_CATALOG.vsp_run_vspaero.schema);
		const args = { alpha: [0, 4], analysisType: "panel", cgLocation: [.4, .1, -.2], numWakeIterations: 9, numCpuThreads: 2 };
		expect(schema.parse(args)).toMatchObject(args);
		for (const invalid of [{ cgLocation: [0, 1] }, { numWakeIterations: 2 }, { numCpuThreads: 1.5 }]) {
			expect(schema.safeParse({ ...args, ...invalid }).success).toBe(false);
		}
	});
	test("derives names, required, default, enum, type and description from the schema", () => {
		const params = deriveParameters({
			airfoil: z.string().describe("NACA designation"),
			alpha: z.number().describe("Angle of attack"),
			engine: z.enum(["auto", "xfoil"]).default("auto").describe("Engine"),
			fallback: z.boolean().optional().describe("Fallback flag"),
			alphas: z.array(z.number()).optional().describe("Custom alphas"),
			wing: z.object({ span: z.number() }).optional().describe("Wing spec"),
			output: z.enum(["text", "json"]).optional().describe("Output format"),
		});
		expect(params).toEqual([
			{ name: "airfoil", type: "string", description: "NACA designation", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack", required: true },
			{
				name: "engine",
				type: "string",
				description: "Engine",
				required: false,
				default: "auto",
				enum: ["auto", "xfoil"],
			},
			{ name: "fallback", type: "boolean", description: "Fallback flag", required: false },
			{ name: "alphas", type: "array", description: "Custom alphas", required: false },
			{ name: "wing", type: "object", description: "Wing spec", required: false },
			{ name: "output", type: "string", description: "Output format", required: false, enum: ["text", "json"] },
		]);
	});

	test("every derived parameter has a non-empty description (agents rely on them)", () => {
		for (const [name, entry] of Object.entries(catalogOf)) {
			for (const p of deriveParameters(entry.schema)) {
				expect(p.description.length, `${name}.${p.name}`).toBeGreaterThan(0);
			}
		}
	});
});

describe("catalogue ↔ registered-schema parity (no drift possible)", () => {
	test("generic coefficient engine schemas derive all six choices from the shared registry", () => {
		for (const name of ["analyze_airfoil", "generate_polar", "batch_analyze"] as const) {
			expect(deriveParameters(TOOL_CATALOG[name].schema).find(parameter => parameter.name === "engine")?.enum).toEqual(ENGINES.map(engine => engine.value));
		}
	});
	test("registered tools and catalogue tools are the same set", () => {
		const registered = new Set(Object.values(TOOL_REGISTRY).flat().map((t) => t.name));
		const catalogued = new Set(Object.keys(TOOL_CATALOG));
		const agentFacing = new Set(MCP_TOOLS.map((t) => t.name));
		expect(registered.size).toBeGreaterThan(0);
		expect([...catalogued].filter((n) => !registered.has(n))).toEqual([]);
		expect([...registered].filter((n) => !catalogued.has(n))).toEqual([]);
		expect([...agentFacing].filter((n) => !catalogued.has(n))).toEqual([]);
		expect([...catalogued].filter((n) => !agentFacing.has(n))).toEqual([]);
	});

	test("MCP_TOOLS parameters are EXACTLY the schema-derived ones for every tool", () => {
		for (const tool of MCP_TOOLS) {
			expect(tool.parameters, tool.name).toEqual(deriveParameters(catalogOf[tool.name].schema));
		}
	});

	test("lazy catalogue parameters are schema-derived arrays, not hand-written strings", () => {
		for (const [category, tools] of Object.entries(TOOL_REGISTRY)) {
			for (const t of tools) {
				expect(Array.isArray(t.parameters), `${category}.${t.name}`).toBe(true);
				expect(t.parameters, `${category}.${t.name}`).toEqual(deriveParameters(catalogOf[t.name].schema));
			}
		}
	});

	test("the advanced category is exposed in the lazy catalogue", () => {
		expect(Object.keys(TOOL_REGISTRY)).toContain("advanced");
		const advanced = TOOL_REGISTRY["advanced"];
		expect(advanced.some((t) => t.name === "optimize_airfoil")).toBe(true);
		expect(advanced.some((t) => t.name === "env_doctor")).toBe(true);
		expect(advanced.some((t) => t.name === "neuralfoil_status")).toBe(true);
	});

	test("parameters previously omitted from the lazy catalogue are present", () => {
		const analyze = TOOL_REGISTRY["analysis"].find((t) => t.name === "analyze_airfoil")!;
		const names = analyze.parameters.map((p) => p.name);
		for (const previouslyOmitted of [
			"Ncrit",
			"xtr_top",
			"xtr_bot",
			"fallback",
			"validate",
			"panels",
			"bunching",
			"te_le_ratio",
			"output_format",
		]) {
			expect(names, `analyze_airfoil.${previouslyOmitted}`).toContain(previouslyOmitted);
		}
	});
});

describe("deriveParameters wrapper hardening (finding 8)", () => {
	test("transparent wrappers derive their inner type (refine, brand, catch, readonly, pipeline)", () => {
		const params = deriveParameters({
			refined: z.string().describe("refined string").refine((s) => s.length > 1),
			branded: z.number().describe("branded number").brand<"positive">(),
			caught: z.number().describe("caught number").catch(0),
			readonlyArr: z.array(z.number()).readonly().describe("readonly array"),
			piped: z.string().transform(Number).pipe(z.number()).describe("piped string→number"),
		});
		expect(params).toEqual([
			{ name: "refined", type: "string", description: "refined string", required: true },
			{ name: "branded", type: "number", description: "branded number", required: true },
			{ name: "caught", type: "number", description: "caught number", required: true },
			{ name: "readonlyArr", type: "array", description: "readonly array", required: true },
			{ name: "piped", type: "string", description: "piped string→number", required: true },
		]);
	});

	test("wrappers preserve required/default/enum/description (default wrapped in effects)", () => {
		const params = deriveParameters({
			pick: z
				.enum(["a", "b"])
				.describe("the pick")
				.default("a")
				.refine(() => true),
		});
		expect(params).toEqual([
			{
				name: "pick",
				type: "string",
				description: "the pick",
				required: false,
				default: "a",
				enum: ["a", "b"],
			},
		]);
	});

	test("unsupported types fail loudly with tool/parameter/type context (no silent any)", () => {
		expect(() =>
			deriveParameters({ weird: z.tuple([z.string()]) }, "some_tool"),
		).toThrow(/some_tool.*weird/s);
		expect(() =>
			deriveParameters({ weird: z.tuple([z.string()]) }, "some_tool"),
		).toThrow(/ZodTuple|unsupported/i);
	});

	test("a side-effect default thunk runs ONCE across consumers of the same canonical schema", () => {
		let calls = 0;
		const schema = {
			n: z.number().default(() => {
				calls += 1;
				return 7;
			}),
		};
		// Two consumers (lazy TOOL_REGISTRY + agent-facing MCP_TOOLS both derive).
		const a = deriveParameters(schema, "tool_a");
		const b = deriveParameters(schema, "tool_b");
		expect(calls).toBe(1);
		expect(a).toEqual(b);
		expect(a[0].default).toBe(7);
	});

	test("memoization is per canonical schema object (distinct schemas derive independently)", () => {
		let calls = 0;
		const mk = () => ({
			n: z.number().default(() => {
				calls += 1;
				return 1;
			}),
		});
		deriveParameters(mk(), "a");
		deriveParameters(mk(), "b");
		expect(calls).toBe(2);
	});
});
