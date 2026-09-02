import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { CfdError } from "../../../integrations/cfd/errors";
import {
	parseSu2History,
	SU2_HISTORY_RESIDUAL_IDS,
} from "../../../integrations/cfd/su2/history-parser";

const fixtureUrl = new URL("../../fixtures/cfd/su2/history.csv", import.meta.url);
const encoder = new TextEncoder();

const displayHeader = [
	"Inner_Iter",
	"rms[P]",
	"rms[U]",
	"rms[V]",
	"rms[W]",
	"rms[nu]",
	"CL",
	"CD",
	"CMy",
] as const;

function encodeCsv(header: readonly string[], rows: readonly (readonly string[])[], separator = "\n"): Uint8Array {
	return encoder.encode([header.join(","), ...rows.map((row) => row.join(","))].join(separator));
}

function validRow(iteration = "1"): string[] {
	return [iteration, "-5", "-5.1", "-5.2", "-5.3", "-5.4", "0.2", "0.01", "-0.02"];
}

function expectMalformed(run: () => unknown): CfdError {
	let caught: unknown;
	try {
		run();
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(CfdError);
	expect(caught).toMatchObject({ code: "malformed-output", backend: "su2", retryable: false });
	return caught as CfdError;
}

describe("SU2 history parser", () => {
	test("parses the quoted SU2 8.5 fixture into exact live typed columns", async () => {
		const history = parseSu2History(await readFile(fixtureUrl));

		expect(history.count).toBe(2);
		expect(Array.from(history.iteration)).toEqual([0, 20]);
		expect(Array.from(history.CL)).toEqual([0.1, 0.2]);
		expect(Array.from(history.CD)).toEqual([0.02, 0.01]);
		expect(Array.from(history.CM)).toEqual([-0.01, -0.02]);
		expect(SU2_HISTORY_RESIDUAL_IDS).toEqual(["p", "U", "V", "W", "nuTilda"]);
		expect(Object.keys(history.residuals)).toEqual([...SU2_HISTORY_RESIDUAL_IDS]);
		expect(Array.from(history.residuals.p)).toEqual([-2, -6]);
		expect(Array.from(history.residuals.nuTilda)).toEqual([-2.4, -6.4]);
		for (const column of [
			history.iteration,
			history.CL,
			history.CD,
			history.CM,
			...Object.values(history.residuals),
		]) {
			expect(column).toBeInstanceOf(Float64Array);
			expect(column.length).toBe(history.count);
		}
		expect(history.final).toEqual({ iteration: 20, CL: 0.2, CD: 0.01, CM: -0.02 });
	});

	test("accepts unquoted public and internal aliases with CRLF and exponent syntax", () => {
		const cases = [
			{
				header: [
					"Outer_Iter",
					"RMS_PRESSURE",
					"RMS_VELOCITY-X",
					"RMS_VELOCITY-Y",
					"RMS_VELOCITY-Z",
					"RMS_NU_TILDE",
					"LIFT",
					"DRAG",
					"MOMENT_Y",
					"Ignored",
				],
				iteration: "2e1",
			},
			{ header: ["Time_Iter", ...displayHeader.slice(1)], iteration: "+2.1e1" },
			{ header: ["Iteration", ...displayHeader.slice(1)], iteration: "22" },
		] as const;

		for (const candidate of cases) {
			const row = [...validRow(candidate.iteration), "not-a-number"];
			const history = parseSu2History(encodeCsv(candidate.header, [row], "\r\n"));
			expect(history.count).toBe(1);
			expect(history.final).toEqual({
				iteration: Number(candidate.iteration),
				CL: 0.2,
				CD: 0.01,
				CM: -0.02,
			});
		}
	});

	test("ignores a truncated final row without mixing final coefficients", () => {
		const completeRows = [validRow("10"), ["20", "-6", "-6.1", "-6.2", "-6.3", "-6.4", "0.3", "0.02", "-0.03"]];
		const complete = new TextDecoder().decode(encodeCsv(displayHeader, completeRows));
		const history = parseSu2History(encoder.encode(`${complete}\n30,-7,-7.1,9.9`));

		expect(history.count).toBe(2);
		expect(history.final).toEqual({ iteration: 20, CL: 0.3, CD: 0.02, CM: -0.03 });
	});

	test("rejects every missing required column", () => {
		for (let column = 0; column < displayHeader.length; column++) {
			const header = displayHeader.filter((_, index) => index !== column);
			const error = expectMalformed(() => parseSu2History(encodeCsv(header, [])));
			expect(error.message).toContain("missing required column");
		}
	});

	test("rejects a header with no complete data rows", () => {
		for (const suffix of ["", "\n", "\n\r\n"] as const) {
			const error = expectMalformed(() =>
				parseSu2History(encoder.encode(`${displayHeader.join(",")}${suffix}`)),
			);
			expect(error.message).toContain("no complete data rows");
		}
	});

	test("rejects NaN, Infinity, and overflowing required cells", () => {
		for (const value of ["NaN", "Infinity", "-Infinity", "1e309"] as const) {
			const row = validRow();
			row[6] = value;
			const error = expectMalformed(() => parseSu2History(encodeCsv(displayHeader, [row])));
			expect(error.message).toContain("non-finite");
		}
	});

	test("rejects malformed required numeric cells", () => {
		for (const value of ["", "--1", "1.2x", "1e", "."] as const) {
			const row = validRow();
			row[7] = value;
			const error = expectMalformed(() => parseSu2History(encodeCsv(displayHeader, [row])));
			expect(error.message).toContain("malformed numeric cell");
		}
	});

	test("enforces configured byte and row limits", () => {
		const bytes = encodeCsv(displayHeader, [validRow("1"), validRow("2")]);
		expectMalformed(() => parseSu2History(bytes, { maximumBytes: bytes.byteLength - 1 }));
		expectMalformed(() => parseSu2History(bytes, { maximumRows: 1 }));
	});
});
