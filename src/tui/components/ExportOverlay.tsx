/**
 * Export Overlay
 *
 * A polished, keyboard-driven export dialog for the Analysis/polar screen. It
 * exports the current polar's DATA (CSV/JSON, via the existing serializers) and
 * its FIGURES (the four headline plots — CL-α, drag polar, CM-α, L/D — as PNG or
 * SVG), into an OS-correct, editable folder with an editable base filename, and
 * can ALSO persist the polar to the vault, confirming the vault id + path.
 *
 * Navigation: Tab / Shift+Tab and ↑/↓ move between fields; j/k also move (except
 * while a text field is focused, where they type). h/l or Space change the
 * focused selector/toggle. Enter exports, Esc closes. Reuses the shared
 * `state.exportOpen` flag, so no new overlay guard is needed elsewhere.
 */

import { TextAttributes } from "@opentui/core";
import { basename, join } from "node:path";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { homedir } from "node:os";
import { For, Show, createSignal } from "solid-js";
import { ensureDir, getExportDir } from "../../core/paths";
import { getPalette } from "../../config/theme";
import {
	POLAR_FIGURE_IDS,
	defaultExportBaseName,
	sanitizeFilename,
	writePolarFigures,
} from "../../visualization/figure-export";
import { polarToMatplotlibScript, polarToXlsx } from "../../visualization/dataset-export";
import {
	writeEngineeringReport,
	type ReportFormat,
} from "../../export/engineering-report";
import {
	closeExport,
	exportAirfoil,
	exportPolar,
	getVaultDir,
	savePolarToVault,
	setStatusMessage,
	state,
	validationReport,
} from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

/** What gets written. "both" = polar data + figures; "report" = self-contained HTML/MD dossier; "airfoil" = .dat coords. */
type Content = "both" | "data" | "figures" | "report" | "airfoil";
type DataFormat = "csv" | "json" | "xlsx" | "py";
type FigFormat = "png" | "svg";
type Field = "content" | "dataFormat" | "figFormat" | "reportFormat" | "name" | "folder" | "vault";

const FIELDS: Field[] = [
	"content",
	"dataFormat",
	"figFormat",
	"reportFormat",
	"name",
	"folder",
	"vault",
];

/** Friendly one-liner for each content mode (right-hand hint column). */
const CONTENT_HINT: Record<Content, string> = {
	both: "polar data + 4 figures",
	data: "polar data only",
	figures: "4 polar figures only",
	report: "self-contained engineering dossier (HTML+SVG / MD)",
	airfoil: "airfoil coordinates (.dat)",
};

/** Friendly names for the four exported figures, in id order. */
const FIGURE_NAMES = "CL-α, drag, CM-α, L/D";

// =============================================================================
// Helpers
// =============================================================================

/** Expand a leading ~ to the home dir (Bun.write does not do this itself). */
function expandHome(p: string): string {
	if (p === "~") return homedir();
	if (p.startsWith("~/") || p.startsWith("~\\")) return join(homedir(), p.slice(2));
	return p;
}

// =============================================================================
// Component
// =============================================================================

export function ExportOverlay() {
	// Defaults derived from the current selection at open time.
	const polar = () => state.currentPolar;
	const initialRe = () => polar()?.Re ?? state.analysisSettings.Re;
	const initialName = defaultExportBaseName(
		state.selectedAirfoil?.name ?? "airfoil",
		initialRe(),
	);

	const [content, setContent] = createSignal<Content>(
		polar() ? "both" : "airfoil",
	);
	const [dataFormat, setDataFormat] = createSignal<DataFormat>("csv");
	const [figFormat, setFigFormat] = createSignal<FigFormat>("png");
	const [reportFormat, setReportFormat] = createSignal<ReportFormat>("html");
	const [name, setName] = createSignal(initialName);
	const [folder, setFolder] = createSignal(getExportDir());
	const [saveVault, setSaveVault] = createSignal(false);
	const [field, setField] = createSignal<Field>(polar() ? "content" : "name");
	const [busy, setBusy] = createSignal(false);

	const hasPolar = () => !!polar();
	const contentOptions = (): Content[] =>
		hasPolar()
			? ["both", "report", "data", "figures", "airfoil"]
			: ["report", "airfoil"];
	const includesData = () => content() === "both" || content() === "data";
	const includesFigures = () => content() === "both" || content() === "figures";
	const includesReport = () => content() === "report";
	const includesAirfoil = () => content() === "airfoil";
	const isTextField = (f: Field) => f === "name" || f === "folder";

	// A field is reachable only when it can affect the export.
	const enabled = (f: Field): boolean => {
		switch (f) {
			case "dataFormat":
				return includesData();
			case "figFormat":
				return includesFigures();
			case "reportFormat":
				return includesReport();
			case "vault":
				return hasPolar();
			default:
				return true;
		}
	};

	/** Move focus to the next/prev ENABLED field, wrapping. */
	const move = (dir: number): void => {
		const n = FIELDS.length;
		let i = FIELDS.indexOf(field());
		for (let step = 0; step < n; step++) {
			i = (i + dir + n) % n;
			if (enabled(FIELDS[i])) {
				setField(FIELDS[i]);
				return;
			}
		}
	};

	/** Change the focused selector/toggle by `dir` (±1). */
	const cycle = (f: Field, dir: number): void => {
		if (f === "content") {
			const opts = contentOptions();
			const i = opts.indexOf(content());
			setContent(opts[(i + dir + opts.length) % opts.length]);
		} else if (f === "dataFormat") {
			setDataFormat((p) =>
				p === "csv" ? "json" : p === "json" ? "xlsx" : p === "xlsx" ? "py" : "csv",
			);
		} else if (f === "figFormat") {
			setFigFormat((p) => (p === "png" ? "svg" : "png"));
		} else if (f === "reportFormat") {
			setReportFormat((p) => (p === "html" ? "md" : p === "md" ? "both" : "html"));
		} else if (f === "vault" && hasPolar()) {
			setSaveVault((p) => !p);
		}
	};

	/** Filenames that the current selection will produce (live preview). */
	const plannedFiles = (): string[] => {
		const base = sanitizeFilename(name());
		const out: string[] = [];
		if (includesData() && hasPolar()) out.push(
				dataFormat() === "py" ? `${base}_figures.py` : `${base}_polar.${dataFormat()}`,
			);
		if (includesFigures() && hasPolar()) {
			for (const id of POLAR_FIGURE_IDS) out.push(`${base}_${id}.${figFormat()}`);
		}
		if (includesReport() && state.selectedAirfoil) {
			if (reportFormat() === "html" || reportFormat() === "both") out.push(`${base}_report.html`);
			if (reportFormat() === "md" || reportFormat() === "both") out.push(`${base}_report.md`);
		}
		if (includesAirfoil() && state.selectedAirfoil) out.push(`${base}.dat`);
		return out;
	};

	/** Render + write everything the user selected, then report what landed where. */
	const doExport = async (): Promise<void> => {
		setBusy(true);
		const written: string[] = [];
		try {
			const dir = expandHome(folder().trim() || getExportDir());
			ensureDir(dir);
			const base = sanitizeFilename(name());
			const p = polar();

			if (includesData() && p) {
				const fmtName = dataFormat();
				if (fmtName === "xlsx") {
					const path = join(dir, `${base}_polar.xlsx`);
					await Bun.write(path, polarToXlsx(p));
					written.push(path);
				} else if (fmtName === "py") {
					const path = join(dir, `${base}_figures.py`);
					await Bun.write(path, polarToMatplotlibScript(p));
					written.push(path);
				} else {
					const data = exportPolar(fmtName);
					if (data) {
						const path = join(dir, `${base}_polar.${fmtName}`);
						await Bun.write(path, data);
						written.push(path);
					}
				}
			}
			if (includesFigures() && p) {
				written.push(...(await writePolarFigures(p, base, dir, figFormat())));
			}
			if (includesReport() && state.selectedAirfoil) {
				written.push(
					...(await writeEngineeringReport(
						{
							airfoil: state.selectedAirfoil,
							polar: p,
							comparisonPolars: state.comparisonPolars,
							validation: validationReport(),
						},
						dir,
						reportFormat(),
						base,
					)),
				);
			}
			if (includesAirfoil() && state.selectedAirfoil) {
				const dat = exportAirfoil("dat");
				if (dat) {
					const path = join(dir, `${base}.dat`);
					await Bun.write(path, dat);
					written.push(path);
				}
			}

			// Optional vault save — surfaced with the id + vault path so it's clear
			// the polar was persisted (not just written as loose files).
			let vaultMsg = "";
			if (saveVault() && p) {
				const stored = await savePolarToVault("");
				vaultMsg = stored
					? ` · Saved to vault as ${stored.id} (${join(getVaultDir(), "polars")})`
					: " · Vault save failed";
			}

			if (written.length === 0 && !vaultMsg) {
				setStatusMessage("Nothing to export — generate a polar (p) first");
			} else {
				const list = written.map((w) => basename(w)).join(", ");
				const count = written.length;
				setStatusMessage(
					`Exported ${count} file${count === 1 ? "" : "s"} → ${dir}${
						list ? ` (${list})` : ""
					}${vaultMsg}`,
				);
			}
		} catch (err) {
			setStatusMessage(
				`Export failed: ${err instanceof Error ? err.message : "Unknown error"}`,
			);
		} finally {
			setBusy(false);
			closeExport();
		}
	};

	// Guarded: runs only while this is the TOP open overlay (raw handlers keep
	// eating keys when another overlay stacks above).
	useGuardedKeyboard("export", (key) => {
		if (busy()) return;

		const f = field();

		// Always-available controls (work in every field, including text fields).
		if (key.name === "escape") {
			closeExport();
			return;
		}
		if (key.name === "return") {
			void doExport();
			return;
		}
		if (key.name === "tab") {
			move(key.shift ? -1 : 1);
			return;
		}
		if (key.name === "up") {
			move(-1);
			return;
		}
		if (key.name === "down") {
			move(1);
			return;
		}

		// Text fields: type to edit the filename / folder.
		if (isTextField(f)) {
			const setter = f === "name" ? setName : setFolder;
			if (key.name === "backspace") {
				setter((p) => p.slice(0, -1));
				return;
			}
			if (
				key.sequence &&
				key.sequence.length === 1 &&
				key.sequence >= " " &&
				!key.ctrl &&
				!key.meta
			) {
				setter((p) => p + key.sequence);
			}
			return;
		}

		// Selector / toggle fields: j/k move, h/l/Space change the value.
		switch (key.name) {
			case "k":
				move(-1);
				break;
			case "j":
				move(1);
				break;
			case "h":
			case "left":
				cycle(f, -1);
				break;
			case "l":
			case "right":
			case "space":
				cycle(f, 1);
				break;
		}
	});

	if (!state.exportOpen) return null;

	// ---------------------------------------------------------------------------
	// View helpers
	// ---------------------------------------------------------------------------

	const palette = () => getPalette();
	const marker = (f: Field) => (field() === f ? "> " : "  ");
	const labelFg = (f: Field) =>
		field() === f ? palette().text : enabled(f) ? palette().muted : palette().dim;
	const valueFg = (f: Field) => (enabled(f) ? palette().primary : palette().dim);

	return (
		<box
			position="absolute"
			top={3}
			left="20%"
			width="60%"
			height="80%"
			zIndex={200}
			border
			borderColor={palette().borderFocused}
			backgroundColor={palette().bg ?? palette().surface}
			flexDirection="column"
			padding={1}
		>
			{/* Header */}
			<box flexDirection="row" alignItems="center">
				<text fg={palette().secondary} attributes={TextAttributes.BOLD}>
					Export
				</text>
				<box flexGrow={1} />
				<text fg={palette().dim}>
					{state.selectedAirfoil?.name ?? "—"}
					{hasPolar()
						? ` · polar ${polar()?.points.length} pts`
						: " · no polar (press p)"}
				</text>
			</box>
			<box height={1} />

			{/* Content */}
			<box flexDirection="row">
				<text fg={labelFg("content")}>{marker("content")}What </text>
				<text fg={valueFg("content")} attributes={TextAttributes.BOLD}>
					[ {content()} ]
				</text>
				<text fg="#777777"> {CONTENT_HINT[content()]}</text>
			</box>

			{/* Data format */}
			<box flexDirection="row">
				<text fg={labelFg("dataFormat")}>{marker("dataFormat")}Data fmt </text>
				<text fg={valueFg("dataFormat")}>[ {dataFormat().toUpperCase()} ]</text>
				<text fg="#777777"> .csv / .json / .xlsx (Excel) / .py (matplotlib script)</text>
			</box>

			{/* Figure format */}
			<box flexDirection="row">
				<text fg={labelFg("figFormat")}>{marker("figFormat")}Figure fmt </text>
				<text fg={valueFg("figFormat")}>[ {figFormat().toUpperCase()} ]</text>
				<text fg="#777777"> {FIGURE_NAMES} (.png / .svg)</text>
			</box>

			{/* Report format */}
			<box flexDirection="row">
				<text fg={labelFg("reportFormat")}>{marker("reportFormat")}Report fmt </text>
				<text fg={valueFg("reportFormat")}>[ {reportFormat().toUpperCase()} ]</text>
				<text fg="#777777"> HTML (inline SVG + print CSS) / Markdown / Both</text>
			</box>
			<box height={1} />

			{/* Filename */}
			<box flexDirection="row">
				<text fg={labelFg("name")}>{marker("name")}Filename </text>
				<text fg={field() === "name" ? "#ffff88" : "#cccccc"}>
					{name()}
					{field() === "name" ? "_" : ""}
				</text>
			</box>

			{/* Folder */}
			<box flexDirection="row">
				<text fg={labelFg("folder")}>{marker("folder")}Folder </text>
				<text fg={field() === "folder" ? "#ffff88" : "#00aaff"}>
					{folder()}
					{field() === "folder" ? "_" : ""}
				</text>
			</box>
			<box height={1} />

			{/* Vault toggle */}
			<box flexDirection="row">
				<text fg={labelFg("vault")}>{marker("vault")}Save to vault </text>
				<text fg={saveVault() && hasPolar() ? "#00ff88" : "#777777"}>
					[{saveVault() && hasPolar() ? "x" : " "}]
				</text>
				<text fg="#777777">
					{hasPolar() ? " also persist the polar" : " (needs a polar)"}
				</text>
			</box>

			<box flexGrow={1} />

			{/* Live "will write" preview */}
			<text fg="#888888">
				Will write {plannedFiles().length} file
				{plannedFiles().length === 1 ? "" : "s"} to:
			</text>
			<text fg="#666666">{expandHome(folder().trim() || getExportDir())}</text>
			<box height={1} />
			<box flexDirection="column">
				<For each={plannedFiles()}>
					{(fname) => <text fg="#557755">  {fname}</text>}
				</For>
			</box>

			<box flexGrow={1} />

			{/* Footer */}
			<Show
				when={!busy()}
				fallback={<text fg="#ffff00">Exporting…</text>}
			>
				<text fg="#555555">
					Tab/↑↓ move · h/l change · type to edit name/folder · Enter export ·
					Esc cancel
				</text>
			</Show>
		</box>
	);
}
