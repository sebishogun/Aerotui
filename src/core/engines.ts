/**
 * Analysis-engine registry — the SINGLE source of truth for the engine list.
 *
 * Every surface that shows or sets an engine derives from ENGINES:
 *   - the Analysis-tab settings panel (App.tsx)
 *   - the Ctrl+s Settings overlay (SettingsOverlay.tsx)
 *   - the `:` command palette (CommandMode.tsx — one command per engine)
 *   - the CLI `-e`/`AEROTUI_ENGINE` validation
 * so they can never drift (they were three hand-maintained lists).
 *
 * Pure data + lookups; unit-tested.
 */

import type { AutoEngineType, CfdEngineType, EngineType } from "./types";

export interface EngineDef {
	value: EngineType;
	/** Short display name, e.g. "XFOIL". */
	label: string;
	/** One-line description shown in the settings overlay / palette. */
	blurb: string;
	/** Shortcut shown in the analysis panel brackets — a single key ("n"/"x")
	 *  handled by the panel, or a ":command" for engines without a quick key. */
	keyHint: string;
	/** Command-mode name (no leading colon). */
	command: string;
	/** Command-mode aliases (must stay globally unique — see the palette test). */
	aliases: readonly string[];
	/** External tool this engine needs; absent = always available. */
	requires?: "python-bridge" | "xfoil" | "openfoam" | "su2";
	/** Whether it's selectable from the standard analysis UI (all are today). */
	selectable: boolean;
	/** Eligible as an automatic target. New/expensive engines must opt in. */
	automatic?: boolean;
}

export const ENGINES: readonly EngineDef[] = [
	{
		value: "auto",
		label: "Auto",
		blurb: "uses your preferred fast engine (:set autoengine)",
		keyHint: ":auto",
		command: "auto",
		aliases: [],
		selectable: true,
	},
	{
		value: "neuralfoil",
		automatic: true,
		label: "NeuralFoil",
		blurb: "ML surrogate — needs the Python bridge",
		keyHint: "n",
		command: "neuralfoil",
		aliases: ["nf"],
		requires: "python-bridge",
		selectable: true,
	},
	{
		value: "xfoil",
		automatic: true,
		label: "XFOIL",
		blurb: "panel method + viscous boundary layer",
		keyHint: "x",
		command: "xfoil",
		aliases: ["xf"],
		requires: "xfoil",
		selectable: true,
	},
	{
		value: "analytical",
		automatic: true,
		label: "Analytical",
		blurb: "thin-airfoil estimate, instant",
		keyHint: ":an",
		command: "analytical",
		aliases: ["an"],
		selectable: true,
	},
	{
		value: "openfoam",
		label: "CFD (OpenFOAM)",
		blurb: "tutorial RANS diagnostic — minutes/point, qualification pending",
		// command is ":openfoam" (":cfd" already navigates to the CFD tab).
		keyHint: ":openfoam",
		command: "openfoam",
		aliases: [],
		requires: "openfoam",
		selectable: true,
	},
	{
		value: "su2",
		label: "CFD (SU2)",
		blurb: "steady RANS — requires a qualified setup and 0 < Mach ≤ 0.3",
		keyHint: ":su2",
		command: "su2",
		aliases: [],
		requires: "su2",
		selectable: true,
	},
] as const;

const BY_VALUE = new Map<EngineType, EngineDef>(ENGINES.map((e) => [e.value, e]));

/** Validate persisted or external values against the shared registry. */
export function isEngineType(value: unknown): value is EngineType {
	return ENGINES.some((engine) => engine.value === value);
}

export function isAutoEngine(value: unknown): value is AutoEngineType {
	return ENGINES.some((engine) => engine.value === value && engine.automatic === true);
}

export function isCfdEngine(value: unknown): value is CfdEngineType {
	return value === "openfoam" || value === "su2";
}

/** Old sessions/config files may contain CFD targets; never run them implicitly. */
export function resolveAutoEngine(value: unknown): AutoEngineType {
	return isAutoEngine(value) ? value : "neuralfoil";
}

export const AUTO_ENGINE_VALUES: readonly AutoEngineType[] = ENGINES
	.map((engine) => engine.value)
	.filter(isAutoEngine);

/** The engine's definition (throws for an unknown value — a programming error). */
export function engineDef(value: EngineType): EngineDef {
	const d = BY_VALUE.get(value);
	if (!d) throw new Error(`Unknown engine: ${value}`);
	return d;
}

/** Short display label for an engine value. */
export function engineLabel(value: EngineType): string {
	return BY_VALUE.get(value)?.label ?? value;
}

/** Find an engine by its command name or any alias (case-insensitive). */
export function engineByCommand(name: string): EngineDef | undefined {
	const n = name.toLowerCase();
	return ENGINES.find((e) => e.command === n || e.aliases.includes(n));
}

/** The engines selectable from the standard analysis UI, in display order. */
export const SELECTABLE_ENGINES: readonly EngineDef[] = ENGINES.filter(
	(e) => e.selectable,
);
