import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import foundationU from "../assets/templates/openfoam/foundation/low-speed-steady-v1/0/U.tmpl" with { type: "text" };
import foundationNuTilda from "../assets/templates/openfoam/foundation/low-speed-steady-v1/0/nuTilda.tmpl" with { type: "text" };
import foundationNut from "../assets/templates/openfoam/foundation/low-speed-steady-v1/0/nut.tmpl" with { type: "text" };
import foundationP from "../assets/templates/openfoam/foundation/low-speed-steady-v1/0/p.tmpl" with { type: "text" };
import foundationMomentumTransport from "../assets/templates/openfoam/foundation/low-speed-steady-v1/constant/momentumTransport.tmpl" with { type: "text" };
import foundationPhysicalProperties from "../assets/templates/openfoam/foundation/low-speed-steady-v1/constant/physicalProperties.tmpl" with { type: "text" };
import foundationControlDict from "../assets/templates/openfoam/foundation/low-speed-steady-v1/system/controlDict.tmpl" with { type: "text" };
import foundationFvSchemes from "../assets/templates/openfoam/foundation/low-speed-steady-v1/system/fvSchemes.tmpl" with { type: "text" };
import foundationFvSolution from "../assets/templates/openfoam/foundation/low-speed-steady-v1/system/fvSolution.tmpl" with { type: "text" };
import opencfdU from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/0/U.tmpl" with { type: "text" };
import opencfdNuTilda from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/0/nuTilda.tmpl" with { type: "text" };
import opencfdNut from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/0/nut.tmpl" with { type: "text" };
import opencfdP from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/0/p.tmpl" with { type: "text" };
import opencfdTransportProperties from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/constant/transportProperties.tmpl" with { type: "text" };
import opencfdTurbulenceProperties from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/constant/turbulenceProperties.tmpl" with { type: "text" };
import opencfdControlDict from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/system/controlDict.tmpl" with { type: "text" };
import opencfdFvSchemes from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/system/fvSchemes.tmpl" with { type: "text" };
import opencfdFvSolution from "../assets/templates/openfoam/opencfd/low-speed-steady-v1/system/fvSolution.tmpl" with { type: "text" };
import { CfdError } from "../errors";
import { cfdWindReferenceConvention } from "../reference";
import type { CfdReferenceConvention, CfdRequest } from "../types";
import {
	OPENFOAM_LOW_SPEED_STEADY_PRESET,
	type OpenFOAMLowSpeedFamilyPreset,
	type SupportedOpenFOAMDistribution,
} from "./presets";

interface OpenFOAMTemplateFile {
	readonly path: string;
	readonly template: string;
}

export interface OpenFOAMLowSpeedCaseDefinition {
	readonly presetId: "low-speed-steady-v2";
	readonly referenceConvention: CfdReferenceConvention;
	readonly family: SupportedOpenFOAMDistribution;
	readonly familyPreset: OpenFOAMLowSpeedFamilyPreset;
	readonly physicalModel: "constant-density-incompressible-rans";
	readonly numericalModel: "steady-simple-second-order";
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

const foundationTemplates: readonly OpenFOAMTemplateFile[] = Object.freeze([
	Object.freeze({ path: "0/U", template: foundationU }),
	Object.freeze({ path: "0/p", template: foundationP }),
	Object.freeze({ path: "0/nuTilda", template: foundationNuTilda }),
	Object.freeze({ path: "0/nut", template: foundationNut }),
	Object.freeze({ path: "constant/physicalProperties", template: foundationPhysicalProperties }),
	Object.freeze({ path: "constant/momentumTransport", template: foundationMomentumTransport }),
	Object.freeze({ path: "system/controlDict", template: foundationControlDict }),
	Object.freeze({ path: "system/fvSchemes", template: foundationFvSchemes }),
	Object.freeze({ path: "system/fvSolution", template: foundationFvSolution }),
]);

const opencfdTemplates: readonly OpenFOAMTemplateFile[] = Object.freeze([
	Object.freeze({ path: "0/U", template: opencfdU }),
	Object.freeze({ path: "0/p", template: opencfdP }),
	Object.freeze({ path: "0/nuTilda", template: opencfdNuTilda }),
	Object.freeze({ path: "0/nut", template: opencfdNut }),
	Object.freeze({ path: "constant/transportProperties", template: opencfdTransportProperties }),
	Object.freeze({ path: "constant/turbulenceProperties", template: opencfdTurbulenceProperties }),
	Object.freeze({ path: "system/controlDict", template: opencfdControlDict }),
	Object.freeze({ path: "system/fvSchemes", template: opencfdFvSchemes }),
	Object.freeze({ path: "system/fvSolution", template: opencfdFvSolution }),
]);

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
		iterations: request.iterations!,
		outputFrequency: request.output.sampleEvery,
	});
}

export function renderOpenFOAMLowSpeedCase(
	definition: OpenFOAMLowSpeedCaseDefinition,
): RenderedOpenFOAMLowSpeedCase {
	const preset = OPENFOAM_LOW_SPEED_STEADY_PRESET;
	const values: Readonly<Record<string, string>> = Object.freeze({
		VELOCITY: formatVector(definition.flow.velocity),
		DENSITY: formatNumber(definition.flow.density),
		KINEMATIC_VISCOSITY: formatNumber(definition.flow.kinematicViscosity),
		FREESTREAM_NU_TILDA: formatNumber(definition.flow.freestreamNuTilda),
		ITERATIONS: String(definition.iterations),
		OUTPUT_FREQUENCY: String(definition.outputFrequency),
		RESIDUAL_P: formatNumber(preset.convergence.residualLimits.p),
		RESIDUAL_U: formatNumber(preset.convergence.residualLimits.U),
		RESIDUAL_NU_TILDA: formatNumber(preset.convergence.residualLimits.nuTilda),
		DRAG_DIRECTION: formatVector(definition.referenceConvention.dragDirection),
		LIFT_DIRECTION: formatVector(definition.referenceConvention.liftDirection),
		PITCH_AXIS: formatVector(definition.referenceConvention.pitchAxis),
		MOMENT_CENTER: formatVector(definition.reference.momentCenter),
		FREESTREAM_SPEED: formatNumber(definition.flow.speed),
		REFERENCE_CHORD: formatNumber(definition.reference.chord),
		REFERENCE_AREA: formatNumber(definition.reference.area),
	});
	const templates = definition.family === "foundation" ? foundationTemplates : opencfdTemplates;
	const digest = createHash("sha256");
	const files = new Array<RenderedOpenFOAMFile>(templates.length);
	for (let index = 0; index < templates.length; index++) {
		const source = templates[index];
		const text = fillTemplate(source.template, values);
		const fileDigest = createHash("sha256").update(text, "utf8").digest("hex");
		files[index] = Object.freeze({ path: source.path, text, digest: fileDigest });
		digest.update(source.path, "utf8").update("\0").update(text, "utf8");
	}
	return Object.freeze({
		family: definition.family,
		definition,
		files: Object.freeze(files),
		configDigest: digest.digest("hex"),
	});
}

export async function writeOpenFOAMLowSpeedCase(
	caseDir: string,
	rendered: RenderedOpenFOAMLowSpeedCase,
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
