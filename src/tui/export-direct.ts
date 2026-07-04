/**
 * One-shot command-mode exports: `:export <format> [dir]` writes immediately
 * to the export directory (or the given path) with sensible auto-names — no
 * dialog. Formats: data (csv/json/xlsx/plr), figures (png/svg — the four
 * headline plots), py (matplotlib script), dat (airfoil geometry), or `all`
 * (dat + csv + xlsx + py + png figures). Returns the written paths.
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { ensureDir, getExportDir } from "../core/paths";
import { defaultExportBaseName, writePolarFigures } from "../visualization/figure-export";
import { polarToMatplotlibScript, polarToXlsx } from "../visualization/dataset-export";
import { exportAirfoil, exportPolar, state } from "./stores/appStore";

const DATA_FORMATS = ["csv", "json", "xlsx", "py", "plr", "dat", "png", "svg", "all"] as const;
export type DirectFormat = (typeof DATA_FORMATS)[number];

function expandHome(p: string): string {
	return p.startsWith("~") ? join(homedir(), p.slice(1)) : p;
}

export async function exportDirect(format: string, dirArg?: string): Promise<string[]> {
	if (!(DATA_FORMATS as readonly string[]).includes(format))
		throw new Error(`Unknown format '${format}' — use ${DATA_FORMATS.join("|")}`);
	const fmt = format as DirectFormat;
	const dir = expandHome(dirArg?.trim() || getExportDir());
	ensureDir(dir);

	const polar = state.currentPolar;
	const airfoil = state.selectedAirfoil;
	const base = defaultExportBaseName(airfoil?.name ?? polar?.airfoil.name ?? "export", polar?.Re ?? state.analysisSettings.Re);
	const written: string[] = [];

	const writeDat = async () => {
		const dat = exportAirfoil("dat");
		if (dat) {
			const p = join(dir, `${base}.dat`);
			await Bun.write(p, dat);
			written.push(p);
		}
	};
	const writeData = async (kind: "csv" | "json") => {
		if (!polar) return;
		const data = exportPolar(kind);
		if (data) {
			const p = join(dir, `${base}_polar.${kind}`);
			await Bun.write(p, data);
			written.push(p);
		}
	};
	const writeXlsx = async () => {
		if (!polar) return;
		const p = join(dir, `${base}_polar.xlsx`);
		await Bun.write(p, polarToXlsx(polar));
		written.push(p);
	};
	const writePy = async () => {
		if (!polar) return;
		const p = join(dir, `${base}_figures.py`);
		await Bun.write(p, polarToMatplotlibScript(polar));
		written.push(p);
	};
	const writePlr = async () => {
		if (!polar) return;
		const { formatPolarFile } = await import("../core/polar-file");
		const p = join(dir, `${base}.plr`);
		await Bun.write(p, formatPolarFile(polar));
		written.push(p);
	};
	const writeFigs = async (kind: "png" | "svg") => {
		if (!polar) return;
		written.push(...(await writePolarFigures(polar, base, dir, kind)));
	};

	switch (fmt) {
		case "dat":
			await writeDat();
			break;
		case "csv":
		case "json":
			await writeData(fmt);
			break;
		case "xlsx":
			await writeXlsx();
			break;
		case "py":
			await writePy();
			break;
		case "plr":
			await writePlr();
			break;
		case "png":
		case "svg":
			await writeFigs(fmt);
			break;
		case "all":
			await writeDat();
			await writeData("csv");
			await writeXlsx();
			await writePy();
			await writeFigs("png");
			break;
	}
	return written;
}
