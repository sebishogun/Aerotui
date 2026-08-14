/**
 * Polar Vault - Persistent Storage System
 *
 * Provides file-based storage for:
 * - Airfoil geometries and versions
 * - Polar data with metadata
 * - Workspace configuration
 * - Analysis history
 */

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { atomicWrite } from "./atomic-write";
import { exportAirfoilDat, parseAirfoilDat } from "./airfoil";
import type { Airfoil, AnalysisSettings, Polar } from "./types";
import { DEFAULT_ANALYSIS_SETTINGS } from "./types";
import type {
	AirfoilHistory,
	AirfoilVersion,
	PolarComparison,
	StoredPolar,
	Workspace,
	WorkspaceConfig,
} from "./workspace";
import {
	computePolarCharacteristics,
	createAirfoilHistory,
	createStoredPolar,
	createWorkspace,
	generateId,
} from "./workspace";

// =============================================================================
// Constants
// =============================================================================

const VAULT_VERSION = "1.0.0";
const WORKSPACE_CONFIG_FILE = "aerotui.json";
const AIRFOILS_DIR = "airfoils";
const POLARS_DIR = "polars";
const HISTORY_DIR = "history";
const EXPORTS_DIR = "exports";

/**
 * One-time, non-destructive migration for the TUI vault-dir change (pass-9 #4 /
 * pass-10 #6). The TUI used to default the vault to process.cwd(); it now defaults
 * to the shared <data>/workspace (matching MCP/CLI). If the new default has no vault
 * yet but the current directory holds a legacy one, seed the new default by COPYING
 * it (cwd is left untouched), so a returning user's polars aren't orphaned into an
 * apparently-empty vault. No-op once the default vault exists.
 */
export function migrateLegacyCwdVault(targetDir: string): void {
	if (existsSync(join(targetDir, WORKSPACE_CONFIG_FILE))) return; // target already a vault
	const cwd = process.cwd();
	if (cwd === targetDir) return;
	if (!existsSync(join(cwd, WORKSPACE_CONFIG_FILE))) return; // no legacy vault here
	try {
		mkdirSync(targetDir, { recursive: true });
		for (const sub of [WORKSPACE_CONFIG_FILE, AIRFOILS_DIR, POLARS_DIR, HISTORY_DIR, EXPORTS_DIR]) {
			const src = join(cwd, sub);
			if (existsSync(src)) cpSync(src, join(targetDir, sub), { recursive: true });
		}
	} catch {
		/* best-effort — a fresh vault is created if the copy fails */
	}
}

/**
 * Identity key for de-duplicating stored polars: same geometry (airfoil version),
 * same flow conditions + engine + sweep type, and the same swept data (count +
 * first/last alpha & CL). Including CL distinguishes Re/Mach sweeps (which share a
 * fixed alpha but vary in CL) and means a re-run with identical results collapses
 * onto one entry while a genuinely different sweep stays separate.
 */
function polarDedupeKey(polar: Polar, airfoilVersionId: string): string {
	const pts = polar.points;
	// Signature of EVERY point's (alpha, CL) — not just count + endpoints. Two
	// distributions with the same length and edges but different interior points
	// (e.g. [0,3.5,7] vs [0,5,7]) must NOT collapse into one vault entry, else the
	// second silently overwrites the first's data.
	const shape = pts.map((p) => `${p.alpha.toFixed(2)},${p.CL.toFixed(3)}`).join(";");
	return [
		airfoilVersionId,
		polar.airfoil?.name ?? "",
		polar.Re,
		polar.Mach,
		polar.Ncrit,
		polar.source,
		(polar as { sweepVar?: string }).sweepVar ?? "alpha",
		pts.length,
		shape,
	].join("|");
}

// =============================================================================
// Vault Manager
// =============================================================================

export class VaultManager {
	private workspacePath: string;
	private workspace: Workspace | null = null;

	constructor(workspacePath: string) {
		this.workspacePath = workspacePath;
	}

	/**
	 * Initialize a new workspace at the given path
	 */
	async initializeWorkspace(
		name: string,
		settings?: Partial<AnalysisSettings>,
	): Promise<Workspace> {
		// Create directory structure
		const dirs = [
			this.workspacePath,
			join(this.workspacePath, AIRFOILS_DIR),
			join(this.workspacePath, POLARS_DIR),
			join(this.workspacePath, HISTORY_DIR),
			join(this.workspacePath, EXPORTS_DIR),
		];

		for (const dir of dirs) {
			if (!existsSync(dir)) {
				mkdirSync(dir, { recursive: true });
			}
		}

		// Create workspace
		const defaultSettings = {
			...DEFAULT_ANALYSIS_SETTINGS,
			...settings,
		};
		this.workspace = createWorkspace(name, this.workspacePath, defaultSettings);

		// Save config
		await this.saveWorkspaceConfig();

		return this.workspace;
	}

	/**
	 * Load existing workspace from path
	 */
	async loadWorkspace(): Promise<Workspace | null> {
		const configPath = join(this.workspacePath, WORKSPACE_CONFIG_FILE);

		if (!existsSync(configPath)) {
			return null;
		}

		try {
			const configContent = await Bun.file(configPath).text();
			const config: WorkspaceConfig = JSON.parse(configContent);

			this.workspace = createWorkspace(
				config.name,
				this.workspacePath,
				config.defaultSettings,
			);
			this.workspace.gitEnabled = config.gitEnabled;
			this.workspace.description = config.description;

			// Load airfoils
			await this.loadAirfoils();

			// Load polars
			await this.loadPolars();

			return this.workspace;
		} catch (error) {
			console.error("Failed to load workspace:", error);
			return null;
		}
	}

	/**
	 * Get the current workspace
	 */
	getWorkspace(): Workspace | null {
		return this.workspace;
	}

	/**
	 * Save workspace configuration
	 */
	async saveWorkspaceConfig(): Promise<void> {
		if (!this.workspace) return;

		const config: WorkspaceConfig = {
			version: VAULT_VERSION,
			name: this.workspace.name,
			description: this.workspace.description,
			defaultSettings: this.workspace.defaultSettings,
			gitEnabled: this.workspace.gitEnabled,
		};

		const configPath = join(this.workspacePath, WORKSPACE_CONFIG_FILE);
		await atomicWrite(configPath, JSON.stringify(config, null, 2));
	}

	// ===========================================================================
	// Airfoil Management
	// ===========================================================================

	/**
	 * Import an airfoil into the workspace
	 */
	async importAirfoil(airfoil: Airfoil): Promise<AirfoilHistory> {
		if (!this.workspace) {
			throw new Error("No workspace loaded");
		}

		// Create history
		const history = createAirfoilHistory(airfoil);

		// Save to workspace
		this.workspace.airfoils.set(history.rootId, history);

		// Save to disk
		await this.saveAirfoilHistory(history);

		return history;
	}

	/**
	 * Import airfoil from .dat file
	 */
	async importAirfoilFromFile(filePath: string): Promise<AirfoilHistory> {
		const content = await Bun.file(filePath).text();
		const airfoil = parseAirfoilDat(content, basename(filePath, ".dat"));
		return this.importAirfoil(airfoil);
	}

	/**
	 * Save airfoil history to disk
	 */
	async saveAirfoilHistory(history: AirfoilHistory): Promise<void> {
		const historyDir = join(this.workspacePath, HISTORY_DIR, history.rootId);

		if (!existsSync(historyDir)) {
			mkdirSync(historyDir, { recursive: true });
		}

		// Save history metadata
		const metaPath = join(historyDir, "history.json");
		const meta = {
			rootId: history.rootId,
			name: history.name,
			currentBranch: history.currentBranch,
			branches: Object.fromEntries(history.branches),
			versionIds: Array.from(history.versions.keys()),
		};
		await atomicWrite(metaPath, JSON.stringify(meta, null, 2));

		// Save each version
		for (const [versionId, version] of history.versions) {
			const versionPath = join(historyDir, `${versionId}.json`);
			await atomicWrite(versionPath, JSON.stringify(version, null, 2));
		}

		// Save working airfoil as .dat
		if (history.workingAirfoil) {
			const datPath = join(
				this.workspacePath,
				AIRFOILS_DIR,
				`${history.rootId}.dat`,
			);
			await atomicWrite(datPath, exportAirfoilDat(history.workingAirfoil));
		}
	}

	/**
	 * Load airfoils from disk
	 */
	private async loadAirfoils(): Promise<void> {
		if (!this.workspace) return;

		const historyDir = join(this.workspacePath, HISTORY_DIR);
		if (!existsSync(historyDir)) return;

		const entries = readdirSync(historyDir);

		for (const entry of entries) {
			const entryPath = join(historyDir, entry);
			if (!statSync(entryPath).isDirectory()) continue;

			try {
				const history = await this.loadAirfoilHistory(entry);
				if (history) {
					this.workspace.airfoils.set(history.rootId, history);
				}
			} catch (error) {
				console.error(`Failed to load airfoil ${entry}:`, error);
			}
		}
	}

	/**
	 * Load a single airfoil history
	 */
	private async loadAirfoilHistory(
		rootId: string,
	): Promise<AirfoilHistory | null> {
		const historyDir = join(this.workspacePath, HISTORY_DIR, rootId);
		const metaPath = join(historyDir, "history.json");

		if (!existsSync(metaPath)) return null;

		const metaContent = await Bun.file(metaPath).text();
		const meta = JSON.parse(metaContent);

		const versions = new Map<string, AirfoilVersion>();

		for (const versionId of meta.versionIds) {
			const versionPath = join(historyDir, `${versionId}.json`);
			if (existsSync(versionPath)) {
				const versionContent = await Bun.file(versionPath).text();
				const version = JSON.parse(versionContent);
				version.timestamp = new Date(version.timestamp);
				if (version.modification) {
					version.modification.timestamp = new Date(
						version.modification.timestamp,
					);
				}
				versions.set(versionId, version);
			}
		}

		const branches = new Map<string, (typeof meta.branches)[string]>();
		for (const [name, branch] of Object.entries(meta.branches)) {
			const b = branch as (typeof meta.branches)[string];
			b.createdAt = new Date(b.createdAt);
			branches.set(name, b);
		}

		// Load working airfoil from .dat
		let workingAirfoil: Airfoil | null = null;
		const datPath = join(this.workspacePath, AIRFOILS_DIR, `${rootId}.dat`);
		if (existsSync(datPath)) {
			const datContent = await Bun.file(datPath).text();
			workingAirfoil = parseAirfoilDat(datContent, meta.name);
		}

		return {
			rootId: meta.rootId,
			name: meta.name,
			versions,
			branches,
			currentBranch: meta.currentBranch,
			workingAirfoil,
			pendingModifications: [],
		};
	}

	/**
	 * Get airfoil at a specific version
	 */
	getAirfoilVersion(rootId: string, versionId: string): AirfoilVersion | null {
		const history = this.workspace?.airfoils.get(rootId);
		if (!history) return null;
		return history.versions.get(versionId) ?? null;
	}

	/**
	 * List all airfoils in workspace
	 */
	listAirfoils(): Array<{ id: string; name: string; versionCount: number }> {
		if (!this.workspace) return [];

		return Array.from(this.workspace.airfoils.values()).map((h) => ({
			id: h.rootId,
			name: h.name,
			versionCount: h.versions.size,
		}));
	}

	// ===========================================================================
	// Polar Management
	// ===========================================================================

	/**
	 * Store a polar in the vault
	 */
	async storePolar(
		polar: Polar,
		airfoilVersionId: string,
		notes = "",
	): Promise<StoredPolar> {
		if (!this.workspace) {
			throw new Error("No workspace loaded");
		}

		// Dedup: re-running the SAME analysis (same airfoil version + Re/Mach/Ncrit +
		// engine + sweep extent) updates the existing entry in place instead of piling
		// up identical copies — autoSavePolars would otherwise bloat the vault (this is
		// how it grew to hundreds of duplicate "NACA 2412 Re=1e6" polars). The entry's
		// id / notes / tags / pinned are preserved; its data + timestamp refresh.
		const key = polarDedupeKey(polar, airfoilVersionId);
		for (const existing of this.workspace.polars.values()) {
			if (polarDedupeKey(existing.polar, existing.airfoilVersionId) === key) {
				// Keep the user's note. A non-empty incoming note wins (the auto-save
				// that landed first has notes=""); an empty incoming note preserves an
				// existing note (a later auto-save must not wipe it). Pass-9 #6.
				const mergedNotes = notes.trim() ? notes : existing.notes;
				const refreshed = createStoredPolar(polar, airfoilVersionId, mergedNotes);
				refreshed.id = existing.id;
				refreshed.tags = existing.tags;
				refreshed.pinned = existing.pinned;
				this.workspace.polars.set(existing.id, refreshed);
				await this.savePolar(refreshed);
				return refreshed;
			}
		}

		const stored = createStoredPolar(polar, airfoilVersionId, notes);
		this.workspace.polars.set(stored.id, stored);

		// Save to disk
		await this.savePolar(stored);

		return stored;
	}

	/**
	 * Save the JSON record without rewriting the derived CSV export.
	 */
	private async savePolarMetadata(stored: StoredPolar): Promise<void> {
		const polarPath = join(this.workspacePath, POLARS_DIR, `${stored.id}.json`);
		await atomicWrite(polarPath, JSON.stringify(stored, null, 2));
	}

	/**
	 * Save polar to disk
	 */
	private async savePolar(stored: StoredPolar): Promise<void> {
		await this.savePolarMetadata(stored);

		// Also save as CSV for easy viewing
		const csvPath = join(this.workspacePath, POLARS_DIR, `${stored.id}.csv`);
		// A Re/Mach sweep varies the swept variable per point (alpha fixed); emit it
		// as its own column so the CSV isn't just a column of identical alphas.
		const sv = stored.polar.sweepVar;
		const sweptHead = sv === "re" ? "Re" : sv === "mach" ? "Mach" : null;
		const sweptOf = (p: (typeof stored.polar.points)[number]): string | null =>
			sv === "re"
				? (p.Re ?? stored.polar.Re).toExponential(4)
				: sv === "mach"
					? (p.Mach ?? stored.polar.Mach).toFixed(4)
					: null;
		const csvLines = [
			`# Polar for ${stored.polar.airfoil.name}`,
			`# Re = ${stored.polar.Re.toExponential(2)}, Mach = ${stored.polar.Mach}, Ncrit = ${stored.polar.Ncrit}`,
			`# Source: ${stored.polar.source}, Created: ${stored.createdAt.toISOString()}`,
			`alpha,${sweptHead ? `${sweptHead},` : ""}CL,CD,CM,Top_Xtr,Bot_Xtr,L/D`,
		];

		for (const p of stored.polar.points) {
			const swept = sweptOf(p);
			csvLines.push(
				[
					p.alpha.toFixed(2),
					...(swept !== null ? [swept] : []),
					p.CL.toFixed(6),
					p.CD.toFixed(6),
					p.CM.toFixed(6),
					p.Top_Xtr.toFixed(4),
					p.Bot_Xtr.toFixed(4),
					(p.CD > 1e-9 ? p.CL / p.CD : 0).toFixed(2),
				].join(","),
			);
		}

		await atomicWrite(csvPath, csvLines.join("\n"));
	}

	/**
	 * Load polars from disk
	 */
	private async loadPolars(): Promise<void> {
		if (!this.workspace) return;

		const polarsDir = join(this.workspacePath, POLARS_DIR);
		if (!existsSync(polarsDir)) return;

		const entries = readdirSync(polarsDir);

		for (const entry of entries) {
			if (!entry.endsWith(".json")) continue;

			try {
				const polarPath = join(polarsDir, entry);
				const content = await Bun.file(polarPath).text();
				const stored: StoredPolar = JSON.parse(content);

				// Convert dates
				stored.createdAt = new Date(stored.createdAt);
				stored.polar.timestamp = new Date(stored.polar.timestamp);

				// Recompute characteristics if missing
				if (!stored.characteristics) {
					stored.characteristics = computePolarCharacteristics(stored.polar);
				}

				this.workspace.polars.set(stored.id, stored);
			} catch (error) {
				console.error(`Failed to load polar ${entry}:`, error);
			}
		}
	}

	/**
	 * Get a stored polar by ID
	 */
	getPolar(id: string): StoredPolar | null {
		return this.workspace?.polars.get(id) ?? null;
	}

	/**
	 * List all polars in workspace
	 */
	listPolars(): StoredPolar[] {
		if (!this.workspace) return [];
		return Array.from(this.workspace.polars.values()).sort(
			(a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
		);
	}

	/**
	 * List polars for a specific airfoil
	 */
	listPolarsForAirfoil(airfoilId: string): StoredPolar[] {
		return this.listPolars().filter(
			(p) =>
				p.polar.airfoil.id === airfoilId ||
				p.airfoilVersionId.startsWith(airfoilId),
		);
	}

	/**
	 * Delete a polar
	 */
	async deletePolar(id: string): Promise<boolean> {
		if (!this.workspace) return false;

		const deleted = this.workspace.polars.delete(id);
		if (deleted) {
			const jsonPath = join(this.workspacePath, POLARS_DIR, `${id}.json`);
			const csvPath = join(this.workspacePath, POLARS_DIR, `${id}.csv`);

			try {
				if (existsSync(jsonPath)) unlinkSync(jsonPath);
				if (existsSync(csvPath)) unlinkSync(csvPath);
			} catch (err) {
				/* polar file cleanup failed (permissions, already deleted) — metadata already removed */
				console.error(`Failed to delete polar files for ${id}:`, err);
			}
		}

		return deleted;
	}

	/**
	 * Update polar metadata (notes, tags, pinned)
	 */
	async updatePolarMeta(
		id: string,
		updates: { notes?: string; tags?: string[]; pinned?: boolean },
	): Promise<StoredPolar | null> {
		const polar = this.workspace?.polars.get(id);
		if (!polar) return null;

		const updated: StoredPolar = {
			...polar,
			...(updates.notes !== undefined ? { notes: updates.notes } : {}),
			...(updates.tags !== undefined ? { tags: [...updates.tags] } : {}),
			...(updates.pinned !== undefined ? { pinned: updates.pinned } : {}),
		};

		// Publish the new in-memory value only after the atomic metadata write
		// succeeds. CSV contains analysis data only, so metadata edits need not
		// rewrite it.
		await this.savePolarMetadata(updated);
		this.workspace!.polars.set(id, updated);
		return updated;
	}

	// ===========================================================================
	// Polar Comparisons
	// ===========================================================================

	/**
	 * Create a polar comparison set
	 */
	async createComparison(
		name: string,
		polarIds: string[],
		notes = "",
	): Promise<PolarComparison> {
		if (!this.workspace) {
			throw new Error("No workspace loaded");
		}

		const comparison: PolarComparison = {
			name,
			polarIds,
			notes,
			createdAt: new Date(),
		};

		const id = generateId();
		this.workspace.comparisons.set(id, comparison);

		// Save to disk
		const compPath = join(
			this.workspacePath,
			POLARS_DIR,
			`comparison_${id}.json`,
		);
		await atomicWrite(compPath, JSON.stringify(comparison, null, 2));

		return comparison;
	}

	/**
	 * List all comparisons
	 */
	listComparisons(): PolarComparison[] {
		if (!this.workspace) return [];
		return Array.from(this.workspace.comparisons.values());
	}

	// ===========================================================================
	// Export Functions
	// ===========================================================================

	/**
	 * Export airfoil to file
	 */
	async exportAirfoil(
		airfoil: Airfoil,
		filename: string,
		format: "dat" | "csv" | "json" = "dat",
	): Promise<string> {
		const exportDir = join(this.workspacePath, EXPORTS_DIR);
		if (!existsSync(exportDir)) {
			mkdirSync(exportDir, { recursive: true });
		}

		const filePath = join(exportDir, filename);
		let content: string;

		switch (format) {
			case "dat":
				content = exportAirfoilDat(airfoil);
				break;
			case "json":
				content = JSON.stringify(airfoil, null, 2);
				break;
			case "csv": {
				if (!airfoil.coordinates) {
					throw new Error("Airfoil has no coordinates");
				}
				const lines = ["x,y"];
				for (let i = 0; i < airfoil.coordinates.x.length; i++) {
					lines.push(
						`${airfoil.coordinates.x[i].toFixed(6)},${airfoil.coordinates.y[i].toFixed(6)}`,
					);
				}
				content = lines.join("\n");
				break;
			}
			default:
				content = exportAirfoilDat(airfoil);
		}

		await atomicWrite(filePath, content);
		return filePath;
	}

	/**
	 * Export polar to file
	 */
	async exportPolar(
		polar: Polar,
		filename: string,
		format: "csv" | "json" | "xfoil" = "csv",
	): Promise<string> {
		const exportDir = join(this.workspacePath, EXPORTS_DIR);
		if (!existsSync(exportDir)) {
			mkdirSync(exportDir, { recursive: true });
		}

		const filePath = join(exportDir, filename);
		let content: string;

		switch (format) {
			case "json":
				content = JSON.stringify(polar, null, 2);
				break;
			case "xfoil": {
				// XFOIL native .plr format (shared, round-trip-tested writer).
				const { formatPolarFile } = await import("./polar-file");
				content = formatPolarFile(polar);
				break;
			}
			default: {
				const csvLines = [
					`# Polar for ${polar.airfoil.name}`,
					`# Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit}`,
					`# Source: ${polar.source}`,
					"alpha,CL,CD,CM,Top_Xtr,Bot_Xtr",
				];
				for (const p of polar.points) {
					csvLines.push(
						[
							p.alpha.toFixed(2),
							p.CL.toFixed(6),
							p.CD.toFixed(6),
							p.CM.toFixed(6),
							p.Top_Xtr.toFixed(4),
							p.Bot_Xtr.toFixed(4),
						].join(","),
					);
				}
				content = csvLines.join("\n");
			}
		}

		await atomicWrite(filePath, content);
		return filePath;
	}
}

// =============================================================================
// Singleton Instance
// =============================================================================

let defaultVault: VaultManager | null = null;

/**
 * Get or create the default vault manager
 */
export function getVaultManager(workspacePath?: string): VaultManager {
	if (!defaultVault && workspacePath) {
		defaultVault = new VaultManager(workspacePath);
	}
	if (!defaultVault) {
		throw new Error("Vault not initialized - provide workspace path");
	}
	return defaultVault;
}

/**
 * Initialize vault with a workspace path
 */
export function initVault(workspacePath: string): VaultManager {
	defaultVault = new VaultManager(workspacePath);
	return defaultVault;
}
