import { createHash } from "node:crypto";
import { RUNTIME_ASSET_TEXT } from "../../../generated/runtime-assets";
import type { CfdGeometrySnapshot, CfdMeshPresetId } from "../types";
import { getCfdMeshParameters, type GmshRenderResult } from "./types";

const AIRFOIL_LOOP_ID = 1;
const OUTER_LOOP_ID = 2;
const DOMAIN_SURFACE_ID = 1;
const template = RUNTIME_ASSET_TEXT["src/integrations/cfd/assets/templates/gmsh/airfoil-2d.geo.tmpl"];

function formatNumber(value: number): string {
	if (!Number.isFinite(value)) throw new TypeError("Gmsh template values must be finite");
	const normalized = Object.is(value, -0) ? 0 : value;
	const fixed = normalized.toFixed(12).replace(/(?:\.0+|(?:(\.\d*?)0+))$/, "$1");
	return fixed === "-0" ? "0" : fixed;
}

function range(first: number, count: number): string {
	const values = new Array<string>(count);
	for (let i = 0; i < count; i++) values[i] = String(first + i);
	return values.join(", ");
}

function fillTemplate(values: Readonly<Record<string, string>>): string {
	let rendered = template;
	for (const key in values) rendered = rendered.replaceAll(`{{${key}}}`, values[key]);
	if (rendered.includes("{{")) throw new Error("Gmsh template contains an unresolved placeholder");
	return rendered.endsWith("\n") ? rendered : `${rendered}\n`;
}

export function renderGmshAirfoilGeo(
	geometry: CfdGeometrySnapshot,
	preset: CfdMeshPresetId,
	chord = 1,
): GmshRenderResult {
	const parameters = getCfdMeshParameters(preset, chord);
	// Preserve canonical unit-chord fixture bytes. Scientific notation for scaled
	// lengths avoids quantizing small positive dimensions to zero at 12 decimals.
	const formatLength = chord === 1 ? formatNumber : (value: number): string => {
		if (!Number.isFinite(value)) throw new TypeError("Gmsh template values must be finite");
		return String(Object.is(value, -0) ? 0 : value);
	};
	const pointCount = geometry.x.length - 1;
	if (pointCount < 3 || geometry.y.length !== geometry.x.length) {
		throw new TypeError("Canonical CFD geometry must contain an explicitly closed profile");
	}
	if (
		geometry.x[0] !== geometry.x[pointCount]
		|| geometry.y[0] !== geometry.y[pointCount]
	) {
		throw new TypeError("Canonical CFD geometry must end with its repeated first point");
	}

	const points = new Array<string>(pointCount);
	const lines = new Array<string>(pointCount);
	const fanPoints: number[] = [];
	for (let i = 0; i < pointCount; i++) {
		const id = i + 1;
		points[i] = `Point(${id}) = { ${formatLength(geometry.x[i] * chord)}, 0, ${formatLength(geometry.y[i] * chord)}, surfaceSize };`;
		lines[i] = `Line(${id}) = { ${id}, ${i + 1 === pointCount ? 1 : id + 1} };`;
		const previous = (i + pointCount - 1) % pointCount;
		const next = (i + 1) % pointCount;
		const incomingX = geometry.x[i] - geometry.x[previous];
		const incomingY = geometry.y[i] - geometry.y[previous];
		const outgoingX = geometry.x[next] - geometry.x[i];
		const outgoingY = geometry.y[next] - geometry.y[i];
		const turn = Math.atan2(
			incomingX * outgoingY - incomingY * outgoingX,
			incomingX * outgoingX + incomingY * outgoingY,
		);
		// Canonical profiles wind clockwise. Convex turns above 30 degrees
		// need a fan: extending a single wall normal through a sharp nose or
		// trailing edge otherwise creates extremely skewed boundary-layer cells.
		if (turn <= -Math.PI / 6) fanPoints.push(id);
	}

	// For geometric radial layers, radius / last-layer height is less than
	// r/(r-1). Resolve the outer fan arc at that scale. Gmsh's global option
	// is an angular density (elements per pi radians), not a corner count.
	// This improves fan exits; actual mesh quality must still pass inspection.
	const growth = parameters.boundaryLayerGrowth;
	if (!Number.isFinite(growth) || growth <= 1) {
		throw new TypeError("Boundary-layer growth must be finite and > 1");
	}
	const fanElementsPerPi = Math.ceil(Math.PI * growth / (growth - 1));
	if (!Number.isSafeInteger(fanElementsPerPi)) {
		throw new TypeError("Boundary-layer fan density must be a safe integer");
	}
	const outerPoint = pointCount + 1;
	const outerLine = pointCount + 1;
	const substitutions: Record<string, string> = {
		SURFACE_SIZE: formatLength(parameters.surfaceSize),
		FARFIELD_SIZE: formatLength(parameters.farfieldSize),
		FIRST_CELL_HEIGHT: formatLength(parameters.firstCellHeight),
		BOUNDARY_LAYER_THICKNESS: formatLength(parameters.boundaryLayerThickness),
		BOUNDARY_LAYER_GROWTH: formatNumber(parameters.boundaryLayerGrowth),
		SPAN: formatLength(parameters.span),
		SPANWISE_CELLS: String(parameters.spanwiseCells),
		AIRFOIL_POINTS: points.join("\n"),
		AIRFOIL_LINES: lines.join("\n"),
		AIRFOIL_LINE_IDS: range(1, pointCount),
		AIRFOIL_FAN_POINT_IDS: fanPoints.join(", "),
		FAN_ELEMENTS_PER_PI: String(fanElementsPerPi),
		AIRFOIL_LOOP_ID: String(AIRFOIL_LOOP_ID),
		OUTER_POINT_1: String(outerPoint),
		OUTER_POINT_2: String(outerPoint + 1),
		OUTER_POINT_3: String(outerPoint + 2),
		OUTER_POINT_4: String(outerPoint + 3),
		X_MIN: formatLength(-parameters.upstreamExtent),
		X_MAX: formatLength(parameters.downstreamExtent),
		Z_MIN: formatLength(-parameters.verticalExtent),
		Z_MAX: formatLength(parameters.verticalExtent),
		OUTER_LINE_1: String(outerLine),
		OUTER_LINE_2: String(outerLine + 1),
		OUTER_LINE_3: String(outerLine + 2),
		OUTER_LINE_4: String(outerLine + 3),
		OUTER_LINE_IDS: range(outerLine, 4),
		OUTER_LOOP_ID: String(OUTER_LOOP_ID),
		DOMAIN_SURFACE_ID: String(DOMAIN_SURFACE_ID),
		FARFIELD_SURFACES: range(2, 4)
			.split(", ")
			.map((index) => `extruded[${index}]`)
			.join(", "),
		AIRFOIL_SURFACES: range(6, pointCount)
			.split(", ")
			.map((index) => `extruded[${index}]`)
			.join(", "),
	};
	const text = fillTemplate(substitutions);
	return Object.freeze({
		text,
		digest: createHash("sha256").update(text, "utf8").digest("hex"),
		parameters,
	});
}
