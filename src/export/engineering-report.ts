/**
 * Self-Contained Engineering Report Export (HTML with inline SVG + Markdown)
 *
 * Generates portable, offline-ready aerodynamic dossiers with zero external CDN
 * dependencies and strict HTML escaping for all user-supplied strings.
 *
 * Includes:
 * - Provenance header (AeroTUI version, timestamp, airfoil, Re, Mach, Ncrit, solver)
 * - Inline SVG airfoil cross-section plot + measured geometry summary
 * - Headline aerodynamic metrics (CL_max, L/D_max, CD_min, alpha_0, CL_alpha)
 * - 2x2 inline SVG polar charts (CL-alpha, Drag Polar, L/D-alpha, CM-alpha)
 * - Full tabular polar data
 * - Optional NeuralFoil vs. XFOIL cross-validation summary & point deltas
 * - Optional conceptual wing/mission sizing notes
 */

import { join } from "node:path";
import type { Airfoil, Polar } from "../core/types";
import { analyzePolar } from "../core/polar";
import { geometrySummary } from "../tui/design-compare-core";
import type { EngineValidationReport } from "../analysis/engine-validation";
import {
	defaultExportBaseName,
	polarFigureSpecs,
	renderPlotToSvg,
	sanitizeFilename,
} from "../visualization/figure-export";
import { AEROTUI_VERSION_LABEL } from "../version";

// =============================================================================
// Types
// =============================================================================

export type ReportFormat = "html" | "md" | "both";

export interface EngineeringReportInput {
	airfoil: Airfoil;
	polar?: Polar | null;
	comparisonPolars?: Polar[];
	validation?: EngineValidationReport | null;
	notes?: string;
	generatedAt?: string;
}

// =============================================================================
// Escaping & Formatting Helpers
// =============================================================================

export function escapeHtml(raw: string): string {
	return raw
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function escapeMarkdownCell(raw: string): string {
	return raw.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function fmtNum(v: number | undefined | null, digits = 3, suffix = ""): string {
	if (typeof v !== "number" || !Number.isFinite(v)) return "—";
	return `${v.toFixed(digits)}${suffix}`;
}

function fmtRe(re: number): string {
	if (!Number.isFinite(re)) return "—";
	if (re >= 1e6) return `${(re / 1e6).toFixed(2)}×10⁶`;
	if (re >= 1e3) return `${(re / 1e3).toFixed(0)}×10³`;
	return String(Math.round(re));
}

// =============================================================================
// Inline SVG Airfoil Cross-Section Renderer (Pure)
// =============================================================================

export function renderAirfoilSvg(airfoil: Airfoil, width = 760, height = 220): string {
	const coords = airfoil.coordinates;
	const padX = 36;
	const padY = 24;
	const innerW = width - 2 * padX;
	const innerH = height - 2 * padY;

	if (!coords || coords.x.length < 3) {
		return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Airfoil geometry unavailable"><rect width="${width}" height="${height}" fill="#f8fafc" rx="8"/><text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="#64748b" font-family="ui-monospace, monospace" font-size="13">No coordinate contour available</text></svg>`;
	}

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < coords.x.length; i++) {
		const x = coords.x[i]!;
		const y = coords.y[i]!;
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}
	const spanX = Math.max(1e-6, maxX - minX);
	const spanY = Math.max(0.24, (maxY - minY) * 1.45);
	const scale = Math.min(innerW / spanX, innerH / spanY);
	const cx = (minX + maxX) / 2;
	const cy = (minY + maxY) / 2;
	const toSvgX = (x: number) => width / 2 + (x - cx) * scale;
	const toSvgY = (y: number) => height / 2 - (y - cy) * scale;

	const pts: string[] = [];
	for (let i = 0; i < coords.x.length; i++) {
		const x = coords.x[i]!;
		const y = coords.y[i]!;
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
		pts.push(`${toSvgX(x).toFixed(2)},${toSvgY(y).toFixed(2)}`);
	}

	const chordY = toSvgY(0).toFixed(2);
	const x0 = toSvgX(minX).toFixed(2);
	const x1 = toSvgX(maxX).toFixed(2);
	const quarterX = toSvgX(minX + 0.25 * spanX).toFixed(2);

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeHtml(airfoil.name)} geometry">`,
		`<rect width="${width}" height="${height}" fill="#0f172a" rx="8"/>`,
		`<line x1="${x0}" y1="${chordY}" x2="${x1}" y2="${chordY}" stroke="#334155" stroke-width="1" stroke-dasharray="4 4"/>`,
		`<line x1="${quarterX}" y1="${padY}" x2="${quarterX}" y2="${height - padY}" stroke="#1e293b" stroke-width="1" stroke-dasharray="2 3"/>`,
		`<polygon points="${pts.join(" ")}" fill="#38bdf8" fill-opacity="0.18" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round"/>`,
		`<text x="${padX}" y="18" fill="#94a3b8" font-family="ui-monospace, SFMono-Regular, monospace" font-size="11">${escapeHtml(airfoil.name)} · ${coords.x.length} coords · c/4 marked</text>`,
		`</svg>`,
	].join("");
}

// =============================================================================
// Self-Contained HTML Engineering Report
// =============================================================================

function safeAnalyzePolar(polar: Polar | null | undefined) {
	if (!polar || polar.points.length < 3) return null;
	try {
		return analyzePolar(polar);
	} catch {
		return null;
	}
}

export function buildEngineeringReportHtml(input: EngineeringReportInput): string {
	const { airfoil, polar, validation, notes } = input;
	const generatedAt = input.generatedAt ?? new Date().toISOString();
	const metrics = airfoil.coordinates ? geometrySummary(airfoil.coordinates) : null;
	const chars = safeAnalyzePolar(polar);
	const airfoilSvg = renderAirfoilSvg(airfoil);

	const chartSvgs: Array<{ title: string; svg: string }> = [];
	if (polar && polar.points.length > 0) {
		const specs = polarFigureSpecs(polar).slice(0, 4);
		for (const spec of specs) {
			const svg = renderPlotToSvg(spec.series, {
				...spec.opts,
				width: 560,
				height: 360,
				backgroundColor: "#0f172a",
			});
			chartSvgs.push({ title: spec.title, svg });
		}
	}

	const conditionChips = polar
		? [
				`Re = ${fmtRe(polar.Re)}`,
				`Mach = ${polar.Mach.toFixed(2)}`,
				`Ncrit = ${polar.Ncrit}`,
				`Solver = ${polar.source}`,
				`Points = ${polar.points.length}`,
			]
		: ["Geometry-only dossier (no polar supplied)"];

	const kpiHtml = chars
		? `<div class="kpi-grid">
			<div class="kpi"><span class="kpi-label">CL_max</span><span class="kpi-val">${fmtNum(chars.CL_max, 3)}</span><span class="kpi-sub">at α = ${fmtNum(chars.alpha_CLmax, 1, "°")}</span></div>
			<div class="kpi"><span class="kpi-label">L/D_max</span><span class="kpi-val">${fmtNum(chars.LD_max, 1)}</span><span class="kpi-sub">at α = ${fmtNum(chars.alpha_LDmax, 1, "°")}</span></div>
			<div class="kpi"><span class="kpi-label">CD_min</span><span class="kpi-val">${fmtNum(chars.CD_min, 5)}</span><span class="kpi-sub">${fmtNum(chars.CD_min * 10_000, 1, " cts")}</span></div>
			<div class="kpi"><span class="kpi-label">α₀ (Zero-Lift)</span><span class="kpi-val">${fmtNum(chars.alpha_0, 2, "°")}</span><span class="kpi-sub">CL_α = ${fmtNum(chars.CL_alpha * (180 / Math.PI), 2, " /rad")}</span></div>
		</div>`
		: "";

	const geomHtml = metrics
		? `<div class="meta-grid">
			<div><strong>Max Thickness (t/c)</strong><span>${metrics.thicknessPct.toFixed(2)}% at x/c = ${metrics.thicknessAt.toFixed(2)}</span></div>
			<div><strong>Max Camber</strong><span>${metrics.camberPct.toFixed(2)}% at x/c = ${metrics.camberAt.toFixed(2)}</span></div>
			<div><strong>Trailing-Edge Gap</strong><span>${metrics.teGapPct.toFixed(3)}% c</span></div>
			<div><strong>Coordinate Points</strong><span>${airfoil.coordinates?.x.length ?? 0}</span></div>
		</div>`
		: "";

	const chartsSection =
		chartSvgs.length > 0
			? `<section>
				<h2>Aerodynamic Polar Curves</h2>
				<div class="chart-grid">
					${chartSvgs
						.map(
							(c) =>
								`<figure class="chart-card"><figcaption>${escapeHtml(c.title)}</figcaption>${c.svg}</figure>`,
						)
						.join("\n")}
				</div>
			</section>`
			: "";

	const polarTableSection =
		polar && polar.points.length > 0
			? `<section>
				<h2>Polar Data Table</h2>
				<div class="table-wrap">
					<table>
						<thead>
							<tr><th>α (°)</th><th>CL</th><th>CD</th><th>CM</th><th>L/D</th><th>Top Xtr</th><th>Bot Xtr</th><th>Conf</th></tr>
						</thead>
						<tbody>
							${polar.points
								.map((pt) => {
									const ld = pt.CD > 1e-7 ? pt.CL / pt.CD : 0;
									return `<tr><td>${pt.alpha.toFixed(2)}</td><td>${pt.CL.toFixed(4)}</td><td>${pt.CD.toFixed(5)}</td><td>${pt.CM.toFixed(4)}</td><td>${ld.toFixed(1)}</td><td>${fmtNum(pt.Top_Xtr, 3)}</td><td>${fmtNum(pt.Bot_Xtr, 3)}</td><td>${pt.analysis_confidence !== undefined ? `${(pt.analysis_confidence * 100).toFixed(0)}%` : "—"}</td></tr>`;
								})
								.join("\n")}
						</tbody>
					</table>
				</div>
			</section>`
			: "";

	const validationSection = validation
		? `<section>
			<h2>NeuralFoil vs. XFOIL Cross-Validation</h2>
			<p class="verdict verdict-${escapeHtml(validation.verdict)}">
				Verdict: <strong>${escapeHtml(validation.verdict.toUpperCase())}</strong> ·
				Matched ${validation.matchedPoints}/${validation.nfPoints} α points ·
				RMSE CL = ${fmtNum(validation.rmseCL, 4)} ·
				Mean |ΔCD| = ${fmtNum(validation.meanAbsDragCounts, 1, " drag counts")} ·
				RMSE CM = ${fmtNum(validation.rmseCM, 4)}
			</p>
			<div class="table-wrap">
				<table>
					<thead>
						<tr><th>α (°)</th><th>CL (NF)</th><th>CL (XFOIL)</th><th>ΔCL</th><th>CD (NF)</th><th>CD (XFOIL)</th><th>ΔCD (cts)</th><th>NF Conf</th></tr>
					</thead>
					<tbody>
						${validation.points
							.map(
								(p) =>
									`<tr><td>${p.alpha.toFixed(2)}</td><td>${p.nfCL.toFixed(4)}</td><td>${p.xfCL.toFixed(4)}</td><td>${p.deltaCL >= 0 ? "+" : ""}${p.deltaCL.toFixed(4)}</td><td>${p.nfCD.toFixed(5)}</td><td>${p.xfCD.toFixed(5)}</td><td>${p.deltaDragCounts >= 0 ? "+" : ""}${p.deltaDragCounts.toFixed(1)}</td><td>${p.confidence !== undefined ? `${(p.confidence * 100).toFixed(0)}%` : "—"}</td></tr>`,
							)
							.join("\n")}
					</tbody>
				</table>
			</div>
		</section>`
		: "";

	const notesSection =
		notes && notes.trim().length > 0
			? `<section><h2>Engineering Notes</h2><pre class="notes">${escapeHtml(notes.trim())}</pre></section>`
			: "";

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(airfoil.name)} — AeroTUI Engineering Report</title>
<style>
  :root {
    --bg: #0b1120; --card: #111827; --border: #1f2937;
    --text: #e2e8f0; --muted: #94a3b8; --accent: #38bdf8; --ok: #34d399; --warn: #fbbf24; --err: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 2rem; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg); color: var(--text); line-height: 1.5;
  }
  main { max-width: 1120px; margin: 0 auto; }
  header { border-bottom: 1px solid var(--border); padding-bottom: 1rem; margin-bottom: 1.5rem; }
  h1 { margin: 0 0 0.4rem 0; font-size: 1.75rem; color: #f8fafc; }
  h2 { margin: 2rem 0 0.75rem 0; font-size: 1.15rem; color: var(--accent); border-bottom: 1px solid var(--border); padding-bottom: 0.35rem; }
  .chips { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.5rem; }
  .chip { background: var(--card); border: 1px solid var(--border); border-radius: 999px; padding: 0.2rem 0.7rem; font-size: 0.85rem; color: var(--muted); font-family: ui-monospace, monospace; }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0.85rem; margin: 1.25rem 0; }
  .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 0.9rem 1rem; display: flex; flex-direction: column; }
  .kpi-label { font-size: 0.8rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
  .kpi-val { font-size: 1.5rem; font-weight: 700; color: var(--ok); font-family: ui-monospace, monospace; }
  .kpi-sub { font-size: 0.82rem; color: var(--muted); }
  .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.65rem; margin-top: 0.85rem; }
  .meta-grid > div { background: var(--card); border: 1px solid var(--border); border-radius: 6px; padding: 0.6rem 0.85rem; display: flex; flex-direction: column; font-size: 0.88rem; }
  .meta-grid strong { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; }
  .chart-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 1rem; }
  .chart-card { margin: 0; background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 0.75rem; }
  .chart-card figcaption { font-size: 0.85rem; color: var(--muted); margin-bottom: 0.4rem; font-weight: 600; }
  .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.84rem; }
  th, td { padding: 0.45rem 0.7rem; text-align: right; border-bottom: 1px solid var(--border); }
  th { background: var(--card); color: var(--accent); font-weight: 600; }
  tbody tr:nth-child(even) { background: rgba(255,255,255,0.02); }
  .verdict { padding: 0.65rem 0.9rem; border-radius: 6px; background: var(--card); border-left: 4px solid var(--accent); font-size: 0.92rem; }
  .verdict-excellent, .verdict-good { border-left-color: var(--ok); }
  .verdict-caution { border-left-color: var(--warn); }
  .verdict-divergent { border-left-color: var(--err); }
  pre.notes { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 0.9rem; white-space: pre-wrap; font-family: ui-monospace, monospace; font-size: 0.88rem; }
  footer { margin-top: 2.5rem; padding-top: 0.85rem; border-top: 1px solid var(--border); color: var(--muted); font-size: 0.8rem; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem; }
  @media print {
    :root { --bg: #ffffff; --card: #f8fafc; --border: #cbd5e1; --text: #0f172a; --muted: #475569; --accent: #0369a1; --ok: #047857; }
    body { padding: 0.5rem; }
    h1 { color: #0f172a; }
    .chart-grid { grid-template-columns: 1fr 1fr; }
  }
</style>
</head>
<body>
<main>
  <header>
    <h1>${escapeHtml(airfoil.name)} — Aerodynamic Engineering Report</h1>
    <div class="chips">${conditionChips.map((c) => `<span class="chip">${escapeHtml(c)}</span>`).join("")}</div>
  </header>
  ${kpiHtml}
  <section>
    <h2>Airfoil Geometry</h2>
    ${airfoilSvg}
    ${geomHtml}
  </section>
  ${chartsSection}
  ${validationSection}
  ${polarTableSection}
  ${notesSection}
  <footer>
    <span>Generated by AeroTUI ${escapeHtml(AEROTUI_VERSION_LABEL)} (offline self-contained HTML + inline SVG)</span>
    <span>${escapeHtml(generatedAt)}</span>
  </footer>
</main>
</body>
</html>
`;
}

// =============================================================================
// Markdown Engineering Report
// =============================================================================

export function buildEngineeringReportMarkdown(input: EngineeringReportInput): string {
	const { airfoil, polar, validation, notes } = input;
	const generatedAt = input.generatedAt ?? new Date().toISOString();
	const metrics = airfoil.coordinates ? geometrySummary(airfoil.coordinates) : null;
	const chars = safeAnalyzePolar(polar);

	const lines: string[] = [
		`# ${airfoil.name} — AeroTUI Engineering Report`,
		"",
		`> Generated by AeroTUI ${AEROTUI_VERSION_LABEL} on ${generatedAt}`,
		"",
	];

	if (polar) {
		lines.push(
			"## Flow Conditions",
			"",
			`- **Reynolds number ($Re$):** ${polar.Re.toExponential(2)}`,
			`- **Mach number ($M$):** ${polar.Mach.toFixed(2)}`,
			`- **Transition ($N_{\\text{crit}}$):** ${polar.Ncrit}`,
			`- **Solver / Source:** \`${polar.source}\``,
			`- **Converged Points:** ${polar.points.length}`,
			"",
		);
	}

	if (metrics) {
		lines.push(
			"## Airfoil Geometry",
			"",
			"| Metric | Value |",
			"|---|---|",
			`| Max Thickness ($t/c$) | ${metrics.thicknessPct.toFixed(2)}% at $x/c = ${metrics.thicknessAt.toFixed(2)}$ |`,
			`| Max Camber | ${metrics.camberPct.toFixed(2)}% at $x/c = ${metrics.camberAt.toFixed(2)}$ |`,
			`| Trailing-Edge Gap | ${metrics.teGapPct.toFixed(3)}% $c$ |`,
			`| Coordinate Points | ${airfoil.coordinates?.x.length ?? 0} |`,
			"",
		);
	}

	if (chars) {
		lines.push(
			"## Aerodynamic Summary",
			"",
			"| Metric | Value | Detail |",
			"|---|---|---|",
			`| $C_{L,\\max}$ | ${fmtNum(chars.CL_max, 3)} | at $\\alpha = ${fmtNum(chars.alpha_CLmax, 1, "°")}$ |`,
			`| $(L/D)_{\\max}$ | ${fmtNum(chars.LD_max, 1)} | at $\\alpha = ${fmtNum(chars.alpha_LDmax, 1, "°")}$ |`,
			`| $C_{D,\\min}$ | ${fmtNum(chars.CD_min, 5)} | ${fmtNum(chars.CD_min * 10_000, 1, " drag counts")} |`,
			`| $\\alpha_0$ | ${fmtNum(chars.alpha_0, 2, "°")} | $C_{L,\\alpha} = ${fmtNum(chars.CL_alpha * (180 / Math.PI), 2, " /rad")}$ |`,
			"",
		);
	}

	if (validation) {
		lines.push(
			"## NeuralFoil vs. XFOIL Validation",
			"",
			`- **Verdict:** **${validation.verdict.toUpperCase()}**`,
			`- **Matched Points:** ${validation.matchedPoints}/${validation.nfPoints} (${validation.xfoilCoveragePct.toFixed(0)}%)`,
			`- **RMSE $C_L$:** ${fmtNum(validation.rmseCL, 4)} (max $|\\Delta C_L|$ = ${fmtNum(validation.maxAbsDeltaCL, 4)})`,
			`- **Mean $|\\Delta C_D|$:** ${fmtNum(validation.meanAbsDragCounts, 1, " drag counts")}`,
			`- **RMSE $C_M$:** ${fmtNum(validation.rmseCM, 4)}`,
			"",
			"| α (°) | CL (NF) | CL (XFOIL) | ΔCL | CD (NF) | CD (XFOIL) | ΔCD (cts) | NF Conf |",
			"|---:|---:|---:|---:|---:|---:|---:|---:|",
		);
		for (const pt of validation.points) {
			lines.push(
				`| ${pt.alpha.toFixed(2)} | ${pt.nfCL.toFixed(4)} | ${pt.xfCL.toFixed(4)} | ${pt.deltaCL >= 0 ? "+" : ""}${pt.deltaCL.toFixed(4)} | ${pt.nfCD.toFixed(5)} | ${pt.xfCD.toFixed(5)} | ${pt.deltaDragCounts >= 0 ? "+" : ""}${pt.deltaDragCounts.toFixed(1)} | ${pt.confidence !== undefined ? `${(pt.confidence * 100).toFixed(0)}%` : "—"} |`,
			);
		}
		lines.push("");
	}

	if (polar && polar.points.length > 0) {
		lines.push(
			"## Polar Data",
			"",
			"| α (°) | CL | CD | CM | L/D | Top Xtr | Bot Xtr |",
			"|---:|---:|---:|---:|---:|---:|---:|",
		);
		for (const pt of polar.points) {
			const ld = pt.CD > 1e-7 ? pt.CL / pt.CD : 0;
			lines.push(
				`| ${pt.alpha.toFixed(2)} | ${pt.CL.toFixed(4)} | ${pt.CD.toFixed(5)} | ${pt.CM.toFixed(4)} | ${ld.toFixed(1)} | ${fmtNum(pt.Top_Xtr, 3)} | ${fmtNum(pt.Bot_Xtr, 3)} |`,
			);
		}
		lines.push("");
	}

	if (notes && notes.trim().length > 0) {
		lines.push("## Engineering Notes", "", escapeMarkdownCell(notes.trim()), "");
	}

	return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

// =============================================================================
// Disk Writer Helper
// =============================================================================

export async function writeEngineeringReport(
	input: EngineeringReportInput,
	dir: string,
	format: ReportFormat = "html",
	baseName?: string,
): Promise<string[]> {
	const stem = sanitizeFilename(
		baseName ??
			defaultExportBaseName(
				input.airfoil.name,
				input.polar?.Re ?? 1_000_000,
			),
	);
	const written: string[] = [];
	if (format === "html" || format === "both") {
		const htmlPath = join(dir, `${stem}_report.html`);
		await Bun.write(htmlPath, buildEngineeringReportHtml(input));
		written.push(htmlPath);
	}
	if (format === "md" || format === "both") {
		const mdPath = join(dir, `${stem}_report.md`);
		await Bun.write(mdPath, buildEngineeringReportMarkdown(input));
		written.push(mdPath);
	}
	return written;
}
