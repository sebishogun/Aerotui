import { createHash } from "node:crypto";
import template from "../assets/templates/gmsh/airfoil-2d.geo.tmpl" with { type: "text" };
import type { CfdGeometrySnapshot, CfdMeshPresetId } from "../types";
import { CFD_MESH_PARAMETERS, type GmshRenderResult } from "./types";

const AIRFOIL_LOOP_ID = 1;
const OUTER_LOOP_ID = 2;
const DOMAIN_SURFACE_ID = 1;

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
): GmshRenderResult {
	const parameters = CFD_MESH_PARAMETERS[preset];
	if (!parameters) throw new TypeError(`Unknown CFD mesh preset: ${preset}`);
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
		points[i] = `Point(${id}) = { ${formatNumber(geometry.x[i])}, 0, ${formatNumber(geometry.y[i])}, surfaceSize };`;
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

	const outerPoint = pointCount + 1;
	const outerLine = pointCount + 1;
	const substitutions: Record<string, string> = {
		SURFACE_SIZE: formatNumber(parameters.surfaceSize),
		FARFIELD_SIZE: formatNumber(parameters.farfieldSize),
		FIRST_CELL_HEIGHT: formatNumber(parameters.firstCellHeight),
		BOUNDARY_LAYER_THICKNESS: formatNumber(parameters.boundaryLayerThickness),
		BOUNDARY_LAYER_GROWTH: formatNumber(parameters.boundaryLayerGrowth),
		SPAN: formatNumber(parameters.span),
		SPANWISE_CELLS: String(parameters.spanwiseCells),
		AIRFOIL_POINTS: points.join("\n"),
		AIRFOIL_LINES: lines.join("\n"),
		AIRFOIL_LINE_IDS: range(1, pointCount),
		AIRFOIL_FAN_POINT_IDS: fanPoints.join(", "),
		AIRFOIL_LOOP_ID: String(AIRFOIL_LOOP_ID),
		OUTER_POINT_1: String(outerPoint),
		OUTER_POINT_2: String(outerPoint + 1),
		OUTER_POINT_3: String(outerPoint + 2),
		OUTER_POINT_4: String(outerPoint + 3),
		X_MIN: formatNumber(-parameters.upstreamExtent),
		X_MAX: formatNumber(parameters.downstreamExtent),
		Z_MIN: formatNumber(-parameters.verticalExtent),
		Z_MAX: formatNumber(parameters.verticalExtent),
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
