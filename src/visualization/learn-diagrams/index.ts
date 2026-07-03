/**
 * Learn-tab diagrams — real anti-aliased line drawings (kitty/sixel), with the
 * ASCII art in the content as the always-available fallback.
 *
 * Each diagram is a pure function (width, height) → RGBA buffer; the drawing
 * functions live in topic files (math/flow/flight/tools) behind this single
 * registry. GOTCHA unchanged: a new diagram must be added BOTH here and to the
 * sorted id array in learn-diagrams.test.ts.
 */

import { gradient, divergence, curl, rk4, unitCircle, curvature, saddle, vectors, calculus, matrices } from "./math";
import { streamlines, boundaryLayer, transonic, mesh, reynolds, separation, downwash, machCone, blThickness, stagnation, circulation, bernoulli, actuatorDisc } from "./flow";
import { forces, bem, flightForces, glide, dragPolar, liftCurve, approxLadder } from "./flight";
import { ga, gitFlow, cadPipeline } from "./tools";

import type { DiagramBuffer } from "./helpers";
export type { DiagramBuffer } from "./helpers";

export const DIAGRAMS: Record<string, (w: number, h: number) => DiagramBuffer> = {
	streamlines,
	gradient,
	divergence,
	curl,
	forces,
	boundaryLayer,
	rk4,
	transonic,
	mesh,
	bem,
	ga,
	unitCircle,
	curvature,
	saddle,
	flightForces,
	glide,
	gitFlow,
	reynolds,
	separation,
	dragPolar,
	downwash,
	machCone,
	blThickness,
	stagnation,
	circulation,
	vectors,
	liftCurve,
	bernoulli,
	actuatorDisc,
	cadPipeline,
	approxLadder,
	calculus,
	matrices,
};

export type DiagramId = keyof typeof DIAGRAMS;
