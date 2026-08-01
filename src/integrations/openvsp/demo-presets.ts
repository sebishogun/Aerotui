/**
 * Ready-to-use demo aircraft for students — distinct, recognisable airframes they
 * can create, view and analyse without knowing OpenVSP. Each is a full parametric
 * model (main wing + horizontal & vertical tails + fuselage) so the silhouettes
 * are genuinely different (a Cessna doesn't look like a UAV). One shared source of
 * truth for the TUI, the CLI and the MCP tools — the geometry the wireframe draws
 * IS the geometry that gets built in the .vsp3 model.
 *
 * Tail surfaces are placed aft via `xLoc` (≈0.55 × fuselage length, near the tail
 * cone). Vertical stabilisers use `vertical: true`.
 */

import type { AircraftPreset } from "./param-geometry";

export type DemoType = "glider" | "cessna" | "uav" | "airliner" | "flyingwing";

export interface DemoModelDef {
	type: DemoType;
	name: string;
	description: string;
	preset: AircraftPreset;
}

export const DEMO_MODELS: DemoModelDef[] = [
	{
		type: "glider",
		name: "Sailplane",
		description: "High-aspect-ratio glider — long slender wings, T-tail",
		preset: {
			wing: { name: "Wing", span: 15, rootChord: 0.9, tipChord: 0.4, sweep: 1, dihedral: 4 },
			hTail: { name: "HTail", span: 2.5, rootChord: 0.5, tipChord: 0.35, sweep: 2, xLoc: 3.3, zLoc: 0.1 },
			vTail: { name: "VTail", span: 1.0, rootChord: 0.6, tipChord: 0.35, sweep: 15, vertical: true, xLoc: 3.3 },
			fuselage: { name: "Fuselage", length: 6, diameter: 0.5 },
		},
	},
	{
		type: "cessna",
		name: "GA Aircraft",
		description: "Cessna-style single-engine — straight high wing, big fuselage",
		preset: {
			wing: { name: "Wing", span: 11, rootChord: 1.6, tipChord: 1.1, sweep: 0, dihedral: 1.7, zLoc: 0.6 },
			hTail: { name: "HTail", span: 3.4, rootChord: 1.0, tipChord: 0.7, sweep: 5, xLoc: 4.1 },
			vTail: { name: "VTail", span: 1.4, rootChord: 1.1, tipChord: 0.6, sweep: 30, vertical: true, xLoc: 4.1 },
			fuselage: { name: "Fuselage", length: 7.5, diameter: 1.2 },
		},
	},
	{
		type: "uav",
		name: "Small UAV",
		description: "Compact swept-wing UAV — small, slender fuselage",
		preset: {
			wing: { name: "Wing", span: 3.5, rootChord: 0.5, tipChord: 0.3, sweep: 12, dihedral: 1 },
			hTail: { name: "HTail", span: 1.1, rootChord: 0.28, tipChord: 0.18, sweep: 8, xLoc: 1.0 },
			vTail: { name: "VTail", span: 0.5, rootChord: 0.3, tipChord: 0.18, sweep: 20, vertical: true, xLoc: 1.0 },
			fuselage: { name: "Fuselage", length: 1.8, diameter: 0.3 },
		},
	},
	{
		type: "airliner",
		name: "Airliner",
		description: "Swept-wing transport — large, high-sweep wing + swept tail",
		preset: {
			wing: { name: "Wing", span: 34, rootChord: 6.5, tipChord: 1.6, sweep: 25, dihedral: 5 },
			hTail: { name: "HTail", span: 12, rootChord: 3.5, tipChord: 1.5, sweep: 30, xLoc: 21 },
			vTail: { name: "VTail", span: 6, rootChord: 4, tipChord: 1.8, sweep: 40, vertical: true, xLoc: 21 },
			fuselage: { name: "Fuselage", length: 38, diameter: 4 },
		},
	},
	{
		type: "flyingwing",
		name: "Flying Wing",
		description: "Tailless swept flying wing — no fuselage, no tail",
		preset: {
			wing: { name: "Wing", span: 12, rootChord: 3.5, tipChord: 0.7, sweep: 30, dihedral: 1 },
		},
	},
];

const BY_TYPE: Record<string, DemoModelDef> = Object.fromEntries(
	DEMO_MODELS.map((d) => [d.type, d]),
);

/** Look up a demo by type (case-insensitive); undefined if unknown. */
export function getDemoModel(type: string): DemoModelDef | undefined {
	return BY_TYPE[type.toLowerCase()];
}

/** All surfaces of a preset as a labelled list (for building the real VSP model). */
export function presetSurfaces(preset: AircraftPreset) {
	const out = [preset.wing];
	if (preset.hTail) out.push(preset.hTail);
	if (preset.vTail) out.push(preset.vTail);
	return out;
}
