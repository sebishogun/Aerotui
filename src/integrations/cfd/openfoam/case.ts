import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import { RUNTIME_ASSET_TEXT } from "../../../generated/runtime-assets";
import { CfdError } from "../errors";
import { resolveSteadyConvergencePolicy, type SteadyConvergencePolicy } from "../convergence";
import { cfdWindReferenceConvention } from "../reference";
import type { CfdReferenceConvention, CfdRequest } from "../types";
import type { CfdWallResolutionPolicy } from "../wall-resolution";
import {
	computeIsentropicFlowState,
	computeLangtryMenterFreestream,
	computeUnsteadyTimeControls,
	DEFAULT_TRANSITION_NCRIT,
	STANDARD_AIR_CP,
	STANDARD_AIR_MOL_WEIGHT,
	STANDARD_AIR_PRANDTL,
	type IsentropicFlowState,
	type LangtryMenterFreestream,
	type UnsteadyTimeControls,
} from "../physics/regimes";
import {
	OPENFOAM_LOW_SPEED_STEADY_PRESET,
	OPENFOAM_PRESETS_BY_ID,
	type OpenFOAM2DPresetId,
	type OpenFOAMFamilyPreset,
	type OpenFOAMLowSpeedFamilyPreset,
	type OpenFOAMRegimePreset,
	type SupportedOpenFOAMDistribution,
} from "./presets";

interface OpenFOAMTemplateFile {
	readonly path: string;
	readonly template: string;
}

export interface OpenFOAMLowSpeedCaseDefinition {
	readonly presetId: "low-speed-steady-v4";
	readonly referenceConvention: CfdReferenceConvention;
	readonly family: SupportedOpenFOAMDistribution;
	readonly familyPreset: OpenFOAMLowSpeedFamilyPreset;
	readonly physicalModel: "constant-density-incompressible-rans";
	readonly numericalModel: "steady-simplec-second-order-u-upwind-sa-exact-walldist-v1";
	readonly turbulenceModel: "SpalartAllmaras";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly flow: Readonly<{
		density: number;
		speed: number;
		velocity: readonly [number, number, number];
		kinematicViscosity: number;
		freestreamNuTilda: number;
	}>;
	readonly reference: Readonly<{
		chord: number;
		area: number;
		momentCenter: readonly [number, number, number];
	}>;
	readonly convergence: SteadyConvergencePolicy;
	readonly iterations: number;
	readonly outputFrequency: number;
}

export interface OpenFOAMCaseDefinition {
	readonly cfdPreset: OpenFOAM2DPresetId;
	readonly presetId: OpenFOAMRegimePreset["id"];
	readonly physicalContract: string;
	readonly referenceConvention: CfdReferenceConvention;
	readonly family: SupportedOpenFOAMDistribution;
	readonly familyPreset: OpenFOAMFamilyPreset;
	readonly physicalModel: string;
	readonly numericalModel: string;
	readonly turbulenceModel: "SpalartAllmaras" | "kOmegaSSTLM";
	readonly transitionModel?: "LangtryMenter-gamma-ReThetat";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly wallResolution: CfdWallResolutionPolicy;
	readonly spatialOrder: 2;
	readonly usePotentialInit: boolean;
	readonly expectedFinalFields: readonly string[];
	readonly flow: Readonly<{
		density: number;
		speed: number;
		velocity: readonly [number, number, number];
		kinematicViscosity: number;
		freestreamNuTilda: number;
	}>;
	readonly compressible?: IsentropicFlowState;
	readonly transition?: LangtryMenterFreestream;
	readonly unsteady?: UnsteadyTimeControls;
	readonly reference: Readonly<{
		chord: number;
		area: number;
		momentCenter: readonly [number, number, number];
	}>;
	readonly convergence: SteadyConvergencePolicy;
	readonly iterations: number;
	readonly outputFrequency: number;
}

export interface RenderedOpenFOAMFile {
	readonly path: string;
	readonly text: string;
	readonly digest: string;
}

export interface RenderedOpenFOAMLowSpeedCase {
	readonly family: SupportedOpenFOAMDistribution;
	readonly definition: OpenFOAMLowSpeedCaseDefinition;
	readonly files: readonly RenderedOpenFOAMFile[];
	readonly configDigest: string;
}

export interface RenderedOpenFOAMCase {
	readonly family: SupportedOpenFOAMDistribution;
	readonly definition: OpenFOAMCaseDefinition;
	readonly files: readonly RenderedOpenFOAMFile[];
	readonly configDigest: string;
}

function safeRelativePath(path: string): boolean {
	const normalized = normalize(path);
	return (
		!isAbsolute(normalized)
		&& normalized !== ".."
		&& !normalized.startsWith(`..${sep}`)
		&& !normalized.includes("\0")
	);
}

async function atomicWrite(path: string, text: string): Promise<void> {
	const temporaryPath = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporaryPath, text, { encoding: "utf8", flag: "wx", mode: 0o600 });
		await rename(temporaryPath, path);
	} catch (error) {
		await rm(temporaryPath, { force: true });
		throw error;
	}
}

function templateSet(
	family: SupportedOpenFOAMDistribution,
	folder: string,
	relativePaths: readonly string[],
): readonly OpenFOAMTemplateFile[] {
	return Object.freeze(
		relativePaths.map((path) => {
			const assetKey = `src/integrations/cfd/assets/templates/openfoam/${family}/${folder}/${path}.tmpl`;
			const template = RUNTIME_ASSET_TEXT[assetKey];
			if (template === undefined) {
				throw new Error(`Missing embedded OpenFOAM template: ${assetKey}`);
			}
			return Object.freeze({ path, template });
		}),
	);
}

const TEMPLATES: Readonly<
	Record<OpenFOAM2DPresetId, Readonly<Record<SupportedOpenFOAMDistribution, readonly OpenFOAMTemplateFile[]>>>
> = Object.freeze({
	"low-speed-steady": Object.freeze({
		foundation: templateSet("foundation", "low-speed-steady-v1", [
			"0/U",
			"0/p",
			"0/nuTilda",
			"0/nut",
			"constant/physicalProperties",
			"constant/momentumTransport",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
		opencfd: templateSet("opencfd", "low-speed-steady-v1", [
			"0/U",
			"0/p",
			"0/nuTilda",
			"0/nut",
			"constant/transportProperties",
			"constant/turbulenceProperties",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
	}),
	"compressible-steady": Object.freeze({
		foundation: templateSet("foundation", "compressible-steady-v1", [
			"0/U",
			"0/p",
			"0/T",
			"0/alphat",
			"0/nuTilda",
			"0/nut",
			"constant/physicalProperties",
			"constant/momentumTransport",
			"system/controlDict",
			"system/fvConstraints",
			"system/fvSchemes",
			"system/fvSolution",
		]),
		opencfd: templateSet("opencfd", "compressible-steady-v1", [
			"0/U",
			"0/p",
			"0/T",
			"0/alphat",
			"0/nuTilda",
			"0/nut",
			"constant/thermophysicalProperties",
			"constant/turbulenceProperties",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
	}),
	"low-re-transition": Object.freeze({
		foundation: templateSet("foundation", "low-re-transition-v1", [
			"0/U",
			"0/p",
			"0/k",
			"0/omega",
			"0/gammaInt",
			"0/ReThetat",
			"0/nut",
			"constant/physicalProperties",
			"constant/momentumTransport",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
		opencfd: templateSet("opencfd", "low-re-transition-v1", [
			"0/U",
			"0/p",
			"0/k",
			"0/omega",
			"0/gammaInt",
			"0/ReThetat",
			"0/nut",
			"constant/transportProperties",
			"constant/turbulenceProperties",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
	}),
	"unsteady-separated": Object.freeze({
		foundation: templateSet("foundation", "unsteady-separated-v1", [
			"0/U",
			"0/p",
			"0/nuTilda",
			"0/nut",
			"constant/physicalProperties",
			"constant/momentumTransport",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
		opencfd: templateSet("opencfd", "unsteady-separated-v1", [
			"0/U",
			"0/p",
			"0/nuTilda",
			"0/nut",
			"constant/transportProperties",
			"constant/turbulenceProperties",
			"system/controlDict",
			"system/fvSchemes",
			"system/fvSolution",
		]),
	}),
});

function unsupported(message: string): never {
	throw new CfdError("unsupported-request", message, { backend: "openfoam", retryable: false });
}

function requirePositive(value: number, name: string): void {
	if (!Number.isFinite(value) || value <= 0) unsupported(`${name} must be finite and > 0`);
}

function formatNumber(value: number): string {
	if (!Number.isFinite(value)) unsupported("OpenFOAM case contains a non-finite number");
	const rounded = Number(value.toPrecision(12));
	return Object.is(rounded, -0) ? "0" : String(rounded);
}

function formatVector(vector: readonly number[]): string {
	return `(${vector.map(formatNumber).join(" ")})`;
}

function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
	let rendered = template;
	for (const key in values) rendered = rendered.replaceAll(`{{${key}}}`, values[key]);
	if (/\{\{[A-Z0-9_]+\}\}/.test(rendered)) {
		throw new Error("OpenFOAM template contains an unresolved placeholder");
	}
	return rendered.endsWith("\n") ? rendered : `${rendered}\n`;
}

export function createOpenFOAMLowSpeedCaseDefinition(
	request: CfdRequest,
	family: SupportedOpenFOAMDistribution,
): OpenFOAMLowSpeedCaseDefinition {
	const preset = OPENFOAM_LOW_SPEED_STEADY_PRESET;
	if (request.backend !== "auto" && request.backend !== "openfoam") {
		unsupported(`OpenFOAM case cannot render a ${request.backend} request`);
	}
	if (request.preset !== preset.cfdPreset) unsupported(`OpenFOAM preset does not support ${request.preset}`);
	if (request.physicalTimeSeconds !== undefined) {
		unsupported("low-speed-steady does not accept physicalTimeSeconds");
	}
	if (
		request.transition.ncrit !== undefined
		|| request.transition.top !== undefined
		|| request.transition.bottom !== undefined
	) {
		unsupported("low-speed-steady does not accept transition controls");
	}
	if (!Number.isFinite(request.alpha)) unsupported("alpha must be finite");
	if (!Number.isFinite(request.mach) || request.mach <= 0 || request.mach > preset.maximumMach) {
		unsupported(`low-speed-steady Mach must be finite, > 0, and <= ${preset.maximumMach}`);
	}
	requirePositive(request.reynolds, "reynolds");
	requirePositive(request.reference.chord, "reference.chord");
	requirePositive(request.reference.area, "reference.area");
	if (!Number.isSafeInteger(request.iterations) || request.iterations! <= 0) {
		unsupported("iterations must be a positive safe integer");
	}
	if (request.iterations! > preset.maximumIterations) {
		unsupported(`iterations must be <= ${preset.maximumIterations}`);
	}
	const familyPreset = preset.families[family];
	if (!familyPreset) unsupported(`OpenFOAM distribution ${family} is unsupported`);

	const speed = request.mach * preset.referenceSpeedOfSound;
	const referenceConvention = cfdWindReferenceConvention(request.alpha);
	const velocity = Object.freeze(referenceConvention.dragDirection.map((value) => speed * value)) as readonly [number, number, number];
	const kinematicViscosity = (speed * request.reference.chord) / request.reynolds;
	requirePositive(kinematicViscosity, "derived kinematic viscosity");
	return Object.freeze({
		presetId: preset.id,
		referenceConvention,
		family,
		familyPreset,
		physicalModel: preset.physicalModel,
		numericalModel: preset.numericalModel,
		turbulenceModel: preset.turbulenceModel,
		wallTreatment: preset.wallTreatment,
		flow: Object.freeze({
			density: preset.referenceDensity,
			speed,
			velocity,
			kinematicViscosity,
			freestreamNuTilda: preset.freestreamNuFactor * kinematicViscosity,
		}),
		reference: Object.freeze({
			chord: request.reference.chord,
			area: request.reference.area,
			momentCenter: request.reference.momentCenter,
		}),
		convergence: resolveSteadyConvergencePolicy(request.convergence, preset.convergence, "openfoam"),
		iterations: request.iterations!,
		outputFrequency: request.output.sampleEvery,
	});
}

export function createOpenFOAMCaseDefinition(
	request: CfdRequest,
	family: SupportedOpenFOAMDistribution,
): OpenFOAMCaseDefinition {
	if (request.backend !== "auto" && request.backend !== "openfoam") {
		unsupported(`OpenFOAM case cannot render a ${request.backend} request`);
	}
	if (request.preset === "scale-resolving-3d") {
		unsupported("OpenFOAM preset does not support scale-resolving-3d");
	}
	const preset = OPENFOAM_PRESETS_BY_ID[request.preset];
	if (!preset) unsupported(`OpenFOAM preset does not support ${request.preset}`);

	if (request.preset === "low-speed-steady") {
		const lowSpeed = createOpenFOAMLowSpeedCaseDefinition(request, family);
		return Object.freeze({
			...lowSpeed,
			cfdPreset: "low-speed-steady" as const,
			physicalContract: preset.physicalContract,
			wallResolution: preset.wallResolution,
			spatialOrder: preset.spatialOrder,
			usePotentialInit: preset.usePotentialInit,
			expectedFinalFields: preset.expectedFinalFields,
		});
	}

	if (request.preset !== "unsteady-separated" && request.physicalTimeSeconds !== undefined) {
		unsupported(`${request.preset} does not accept physicalTimeSeconds`);
	}
	if (request.preset === "low-re-transition") {
		if (request.transition.top !== undefined || request.transition.bottom !== undefined) {
			unsupported("low-re-transition predicts natural transition from ncrit/Tu and does not support fixed top/bottom trip overrides");
		}
	} else if (
		request.transition.ncrit !== undefined
		|| request.transition.top !== undefined
		|| request.transition.bottom !== undefined
	) {
		unsupported(`${request.preset} does not accept transition controls`);
	}

	if (!Number.isFinite(request.alpha)) unsupported("alpha must be finite");
	const minMach = preset.minimumMach;
	if (
		!Number.isFinite(request.mach)
		|| (minMach === 0 ? request.mach <= 0 : request.mach < minMach)
		|| request.mach > preset.maximumMach
	) {
		const bound = minMach === 0 ? `> 0, and <= ${preset.maximumMach}` : `between ${minMach} and ${preset.maximumMach}`;
		unsupported(`${request.preset} Mach must be finite, ${bound}`);
	}
	requirePositive(request.reynolds, "reynolds");
	requirePositive(request.reference.chord, "reference.chord");
	requirePositive(request.reference.area, "reference.area");
	if (!Number.isSafeInteger(request.iterations) || request.iterations! <= 0) {
		unsupported("iterations must be a positive safe integer");
	}
	if (request.iterations! > preset.maximumIterations) {
		unsupported(`iterations must be <= ${preset.maximumIterations}`);
	}
	const familyPreset = preset.families[family];
	if (!familyPreset) unsupported(`OpenFOAM distribution ${family} is unsupported`);

	const referenceConvention = cfdWindReferenceConvention(request.alpha);

	let density = preset.referenceDensity;
	let speed = request.mach * preset.referenceSpeedOfSound;
	let kinematicViscosity = (speed * request.reference.chord) / request.reynolds;
	let compressible: IsentropicFlowState | undefined;
	let transition: LangtryMenterFreestream | undefined;
	let unsteady: UnsteadyTimeControls | undefined;

	if (request.preset === "compressible-steady") {
		compressible = computeIsentropicFlowState(request.mach, request.reynolds, request.reference.chord);
		density = compressible.density;
		speed = compressible.speed;
		kinematicViscosity = compressible.kinematicViscosity;
	}

	requirePositive(kinematicViscosity, "derived kinematic viscosity");

	if (request.preset === "low-re-transition") {
		const ncrit = request.transition.ncrit ?? DEFAULT_TRANSITION_NCRIT;
		transition = computeLangtryMenterFreestream(speed, kinematicViscosity, ncrit);
	}
	if (request.preset === "unsteady-separated") {
		unsteady = computeUnsteadyTimeControls(
			speed,
			request.reference.chord,
			request.iterations!,
			request.physicalTimeSeconds,
		);
	}

	const velocity = Object.freeze(
		referenceConvention.dragDirection.map((value) => speed * value),
	) as readonly [number, number, number];

	return Object.freeze({
		cfdPreset: request.preset,
		presetId: preset.id,
		physicalContract: preset.physicalContract,
		referenceConvention,
		family,
		familyPreset,
		physicalModel: preset.physicalModel,
		numericalModel: preset.numericalModel,
		turbulenceModel: preset.turbulenceModel,
		...(preset.transitionModel ? { transitionModel: preset.transitionModel } : {}),
		wallTreatment: preset.wallTreatment,
		wallResolution: preset.wallResolution,
		spatialOrder: preset.spatialOrder,
		usePotentialInit: preset.usePotentialInit,
		expectedFinalFields: preset.expectedFinalFields,
		flow: Object.freeze({
			density,
			speed,
			velocity,
			kinematicViscosity,
			freestreamNuTilda: preset.freestreamNuFactor * kinematicViscosity,
		}),
		...(compressible ? { compressible } : {}),
		...(transition ? { transition } : {}),
		...(unsteady ? { unsteady } : {}),
		reference: Object.freeze({
			chord: request.reference.chord,
			area: request.reference.area,
			momentCenter: request.reference.momentCenter,
		}),
		convergence: resolveSteadyConvergencePolicy(request.convergence, preset.convergence, "openfoam"),
		iterations: request.iterations!,
		outputFrequency: request.output.sampleEvery,
	});
}

function buildTemplateValues(
	definition: OpenFOAMLowSpeedCaseDefinition | OpenFOAMCaseDefinition,
): Readonly<Record<string, string>> {
	const values: Record<string, string> = {
		VELOCITY: formatVector(definition.flow.velocity),
		DENSITY: formatNumber(definition.flow.density),
		KINEMATIC_VISCOSITY: formatNumber(definition.flow.kinematicViscosity),
		FREESTREAM_NU_TILDA: formatNumber(definition.flow.freestreamNuTilda),
		ITERATIONS: String(definition.iterations),
		OUTPUT_FREQUENCY: String(definition.outputFrequency),
		DRAG_DIRECTION: formatVector(definition.referenceConvention.dragDirection),
		LIFT_DIRECTION: formatVector(definition.referenceConvention.liftDirection),
		PITCH_AXIS: formatVector(definition.referenceConvention.pitchAxis),
		MOMENT_CENTER: formatVector(definition.reference.momentCenter),
		FREESTREAM_SPEED: formatNumber(definition.flow.speed),
		REFERENCE_CHORD: formatNumber(definition.reference.chord),
		REFERENCE_AREA: formatNumber(definition.reference.area),
	};
	if ("compressible" in definition && definition.compressible) {
		values.FREESTREAM_PRESSURE = formatNumber(definition.compressible.pressure);
		values.FREESTREAM_TEMPERATURE = formatNumber(definition.compressible.temperature);
		values.DYNAMIC_VISCOSITY = formatNumber(definition.compressible.dynamicViscosity);
		values.MOL_WEIGHT = formatNumber(STANDARD_AIR_MOL_WEIGHT);
		values.CP = formatNumber(STANDARD_AIR_CP);
		values.PRANDTL = formatNumber(STANDARD_AIR_PRANDTL);
	}
	if ("transition" in definition && definition.transition) {
		values.FREESTREAM_K = formatNumber(definition.transition.k);
		values.FREESTREAM_OMEGA = formatNumber(definition.transition.omega);
		values.FREESTREAM_RE_THETAT = formatNumber(definition.transition.reThetat);
	}
	if ("unsteady" in definition && definition.unsteady) {
		values.PHYSICAL_TIME = formatNumber(definition.unsteady.physicalTimeSeconds);
		values.DELTA_T = formatNumber(definition.unsteady.deltaT);
	}
	return Object.freeze(values);
}

function renderTemplateList(
	templates: readonly OpenFOAMTemplateFile[],
	values: Readonly<Record<string, string>>,
): { readonly files: readonly RenderedOpenFOAMFile[]; readonly configDigest: string } {
	const digest = createHash("sha256");
	const files = new Array<RenderedOpenFOAMFile>(templates.length);
	for (let index = 0; index < templates.length; index++) {
		const source = templates[index];
		const text = fillTemplate(source.template, values);
		const fileDigest = createHash("sha256").update(text, "utf8").digest("hex");
		files[index] = Object.freeze({ path: source.path, text, digest: fileDigest });
		digest.update(source.path, "utf8").update("\0").update(text, "utf8");
	}
	return { files: Object.freeze(files), configDigest: digest.digest("hex") };
}

export function renderOpenFOAMLowSpeedCase(
	definition: OpenFOAMLowSpeedCaseDefinition,
): RenderedOpenFOAMLowSpeedCase {
	const templates = TEMPLATES["low-speed-steady"][definition.family];
	const { files, configDigest } = renderTemplateList(templates, buildTemplateValues(definition));
	return Object.freeze({
		family: definition.family,
		definition,
		files,
		configDigest,
	});
}

export function renderOpenFOAMCase(definition: OpenFOAMCaseDefinition): RenderedOpenFOAMCase {
	const templates = TEMPLATES[definition.cfdPreset][definition.family];
	const { files, configDigest } = renderTemplateList(templates, buildTemplateValues(definition));
	return Object.freeze({
		family: definition.family,
		definition,
		files,
		configDigest,
	});
}

export async function writeOpenFOAMCase(
	caseDir: string,
	rendered: Pick<RenderedOpenFOAMCase, "files">,
): Promise<void> {
	for (const file of rendered.files) {
		if (!safeRelativePath(file.path)) {
			throw new CfdError("unsupported-request", "OpenFOAM template path is not relative", {
				backend: "openfoam",
				retryable: false,
			});
		}
		const path = join(caseDir, file.path);
		await mkdir(dirname(path), { recursive: true, mode: 0o700 });
		await atomicWrite(path, file.text);
	}
}

export const writeOpenFOAMLowSpeedCase: (
	caseDir: string,
	rendered: RenderedOpenFOAMLowSpeedCase,
) => Promise<void> = writeOpenFOAMCase;
