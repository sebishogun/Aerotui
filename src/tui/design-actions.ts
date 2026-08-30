import { distributeAlphas } from "../core/alpha-distribution";
import type {
	AeroResult,
	Airfoil,
	AnalysisConfig,
	AnalysisSettings,
	Polar,
} from "../core/types";
import {
	type SnapshotSaveOutcome,
	listSnapshots,
	saveSnapshot,
} from "./design-snapshots";
import {
	buildAnalysisConfig,
	designLineageHead,
	setDesignLineageHead,
} from "./stores/appStore";

export interface DesignAnalysisRunner {
	analyze(
		airfoil: Airfoil,
		alpha: number,
		Re: number,
		config: AnalysisConfig,
	): Promise<AeroResult>;
	generatePolar(
		airfoil: Airfoil,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		Mach: number,
		config: AnalysisConfig,
	): Promise<Polar>;
}

export type DesignPairAnalysis =
	| { type: "quick"; resultA: AeroResult; resultB: AeroResult }
	| { type: "polar"; polarA: Polar; polarB: Polar };

export async function analyzeDesignPair(
	runner: DesignAnalysisRunner,
	airfoilA: Airfoil,
	airfoilB: Airfoil,
	type: "quick" | "polar",
	settings: AnalysisSettings,
): Promise<DesignPairAnalysis> {
	const config = buildAnalysisConfig(settings);
	if (type === "quick") {
		const [resultA, resultB] = await Promise.all([
			runner.analyze(airfoilA, 5, settings.Re, config),
			runner.analyze(airfoilB, 5, settings.Re, config),
		]);
		return { type, resultA, resultB };
	}

	const alphaRange = {
		start: settings.alphaMin,
		end: settings.alphaMax,
		step: settings.alphaStep,
	};
	const distributedAlphas =
		settings.alphaSegments.length > 0
			? distributeAlphas(settings.alphaSegments)
			: undefined;
	const polarConfig = { ...config, alphas: distributedAlphas };
	const [polarA, polarB] = await Promise.all([
		runner.generatePolar(airfoilA, alphaRange, settings.Re, settings.Mach, polarConfig),
		runner.generatePolar(airfoilB, alphaRange, settings.Re, settings.Mach, polarConfig),
	]);
	return { type, polarA, polarB };
}

function normalizedName(name: string): string {
	return name.trim().toLowerCase();
}

export async function saveDesignVersion(
	airfoil: Airfoil,
	opts: {
		result?: AeroResult;
		note?: string;
		now?: number;
		parentId?: string;
	} = {},
): Promise<SnapshotSaveOutcome> {
	const name = normalizedName(airfoil.name);
	const parentId =
		opts.parentId ??
		designLineageHead(airfoil.name) ??
		(await listSnapshots()).find((snapshot) => normalizedName(snapshot.name) === name)?.id;
	const outcome = await saveSnapshot(airfoil, { ...opts, parentId });
	if (outcome.ok) setDesignLineageHead(airfoil.name, outcome.snapshot.id);
	return outcome;
}
