/**
 * Tests for Self-Contained Engineering Report Export (`src/export/engineering-report.ts`).
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";
import { comparePolars } from "../../analysis/engine-validation";
import {
	buildEngineeringReportHtml,
	buildEngineeringReportMarkdown,
	escapeHtml,
	renderAirfoilSvg,
	writeEngineeringReport,
} from "../../export/engineering-report";

function samplePolar(): Polar {
	const airfoil = generateNACA4("2412");
	return {
		airfoil,
		Re: 1_000_000,
		Mach: 0.1,
		Ncrit: 9,
		source: "neuralfoil",
		timestamp: new Date("2026-12-19T10:00:00Z"),
		points: [
			{ alpha: -2, CL: 0.01, CD: 0.0058, CM: -0.052, Top_Xtr: 0.55, Bot_Xtr: 0.85, source: "neuralfoil", analysis_confidence: 0.96 },
			{ alpha: 2, CL: 0.44, CD: 0.0056, CM: -0.05, Top_Xtr: 0.48, Bot_Xtr: 0.92, source: "neuralfoil", analysis_confidence: 0.95 },
			{ alpha: 6, CL: 0.86, CD: 0.0081, CM: -0.047, Top_Xtr: 0.31, Bot_Xtr: 0.98, source: "neuralfoil", analysis_confidence: 0.93 },
			{ alpha: 10, CL: 1.24, CD: 0.0145, CM: -0.041, Top_Xtr: 0.12, Bot_Xtr: 1.0, source: "neuralfoil", analysis_confidence: 0.88 },
		],
	};
}

describe("Engineering report HTML & SVG export", () => {
	test("generates offline self-contained HTML with inline SVG airfoil + 4 polar charts", () => {
		const polar = samplePolar();
		const xfPolar: Polar = {
			...polar,
			source: "xfoil",
			points: polar.points.map((p) => ({
				...p,
				CL: p.CL - 0.01,
				CD: p.CD - 0.0002,
				source: "xfoil",
			})),
		};
		const validation = comparePolars(polar, xfPolar);

		const html = buildEngineeringReportHtml({
			airfoil: polar.airfoil,
			polar,
			validation,
			notes: "Baseline cruise check <script>alert(1)</script>",
			generatedAt: "2026-12-19T10:00:00Z",
		});

		expect(html).toContain("<!doctype html>");
		expect(html).toContain("NACA 2412");
		expect(html).toContain("<svg");
		expect(html).toContain("Aerodynamic Polar Curves");
		expect(html).toContain("NeuralFoil vs. XFOIL Cross-Validation");
		expect(html).toContain("@media print");
		// Zero external CDNs or remote scripts
		expect(html).not.toMatch(/https?:\/\/cdn|https?:\/\/unpkg|https?:\/\/fonts/i);
		// Strict XSS escaping of user notes
		expect(html).not.toContain("<script>alert(1)</script>");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});

	test("escapes malicious airfoil names cleanly in HTML & SVG", () => {
		const af = {
			...generateNACA4("0012"),
			name: 'Evil"><img src=x onerror=alert(1)>',
		};
		const svg = renderAirfoilSvg(af);
		expect(svg).not.toContain("<img");
		expect(svg).toContain("&lt;img");
		expect(escapeHtml(`a & <b "c" 'd'>`)).toBe("a &amp; &lt;b &quot;c&quot; &#39;d&#39;&gt;");
	});

	test("generates clean Markdown dossier and writes both files via writeEngineeringReport", async () => {
		const polar = samplePolar();
		const md = buildEngineeringReportMarkdown({
			airfoil: polar.airfoil,
			polar,
			generatedAt: "2026-12-19T10:00:00Z",
		});
		expect(md).toContain("# NACA 2412 — AeroTUI Engineering Report");
		expect(md).toContain("## Airfoil Geometry");
		expect(md).toContain("## Aerodynamic Summary");
		expect(md).toContain("## Polar Data");

		const dir = mkdtempSync(join(tmpdir(), "aerotui-report-test-"));
		try {
			const files = await writeEngineeringReport(
				{ airfoil: polar.airfoil, polar },
				dir,
				"both",
				"naca2412_test",
			);
			expect(files.length).toBe(2);
			expect(files[0]).toEndWith("naca2412_test_report.html");
			expect(files[1]).toEndWith("naca2412_test_report.md");
			expect(readFileSync(files[0]!, "utf-8")).toContain("<!doctype html>");
			expect(readFileSync(files[1]!, "utf-8")).toContain("# NACA 2412");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
