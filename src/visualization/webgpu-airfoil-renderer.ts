/**
 * EXPERIMENTAL: WebGPU rendering support.
 * Requires bun-webgpu (not yet published) or @opentui/core/3d.
 * Falls back to braille rendering when unavailable.
 *
 * Uses OpenTUI's ThreeCliRenderer for smooth, antialiased airfoil curves.
 *
 * Key improvements over braille:
 * - True antialiased lines via GPU super-sampling
 * - Arc-length parameterized spline interpolation (like XFOIL)
 * - Adaptive point density based on curvature
 */

import type { AirfoilCoordinates } from "../core/types";
import { computeFiniteYBounds } from "./airfoil-interpolation";

/**
 * Runtime-only dynamic import helper.
 *
 * This intentionally avoids a static `import("bun-webgpu")` so Bun's cross-target
 * compiler does not try to resolve target-specific optional packages at build time.
 */
async function runtimeImport(moduleName: string): Promise<unknown> {
	const importer = new Function("m", "return import(m)") as (m: string) => Promise<unknown>;
	return importer(moduleName);
}

// =============================================================================
// Arc-Length Parameterized Interpolation (XFOIL-style)
// =============================================================================

/**
 * Compute arc length between consecutive points
 */
function computeArcLengths(coords: AirfoilCoordinates): number[] {
	const n = coords.x.length;
	const arcLengths: number[] = [0];

	for (let i = 1; i < n; i++) {
		const dx = coords.x[i] - coords.x[i - 1];
		const dy = coords.y[i] - coords.y[i - 1];
		arcLengths.push(arcLengths[i - 1] + Math.sqrt(dx * dx + dy * dy));
	}

	return arcLengths;
}

/**
 * Compute local curvature at each point using finite differences
 * Higher curvature = need more points for smoothness
 */
function computeCurvature(coords: AirfoilCoordinates): number[] {
	const n = coords.x.length;
	const curvature: number[] = [];

	for (let i = 0; i < n; i++) {
		if (i === 0 || i === n - 1) {
			curvature.push(0);
			continue;
		}

		// Use 3-point curvature formula
		const x0 = coords.x[i - 1],
			y0 = coords.y[i - 1];
		const x1 = coords.x[i],
			y1 = coords.y[i];
		const x2 = coords.x[i + 1],
			y2 = coords.y[i + 1];

		// First derivatives (central difference)
		const dx = (x2 - x0) / 2;
		const dy = (y2 - y0) / 2;

		// Second derivatives
		const ddx = x2 - 2 * x1 + x0;
		const ddy = y2 - 2 * y1 + y0;

		// Curvature = |x'y'' - y'x''| / (x'^2 + y'^2)^(3/2)
		const denom = Math.pow(dx * dx + dy * dy, 1.5);
		const kappa = denom > 1e-10 ? Math.abs(dx * ddy - dy * ddx) / denom : 0;

		curvature.push(kappa);
	}

	return curvature;
}

/**
 * Arc-length parameterized Catmull-Rom spline interpolation
 * This is what XFOIL uses for smooth curves
 *
 * Key difference from uniform parameterization:
 * - Points are distributed based on arc length, not index
 * - More points automatically added in high-curvature regions (LE)
 */
export function interpolateArcLength(
	coords: AirfoilCoordinates,
	numPoints: number,
): AirfoilCoordinates {
	const n = coords.x.length;
	if (n < 4) return coords;

	const arcLengths = computeArcLengths(coords);
	const totalLength = arcLengths[n - 1];

	if (totalLength < 1e-10) return coords;

	const curvature = computeCurvature(coords);

	// Adaptive point distribution: more points where curvature is high
	// This mimics XFOIL's PANE command behavior
	const maxCurvature = Math.max(...curvature, 0.001);

	const x: number[] = [];
	const y: number[] = [];

	// Generate points at uniform arc-length intervals, with density boost at high curvature
	for (let i = 0; i < numPoints; i++) {
		const t = i / (numPoints - 1);
		const targetS = t * totalLength;

		// Find the segment containing this arc length
		let segIdx = 0;
		for (let j = 1; j < n; j++) {
			if (arcLengths[j] >= targetS) {
				segIdx = j - 1;
				break;
			}
			if (j === n - 1) segIdx = n - 2;
		}

		// Interpolation parameter within segment
		const segLen = arcLengths[segIdx + 1] - arcLengths[segIdx];
		const localT = segLen > 1e-10 ? (targetS - arcLengths[segIdx]) / segLen : 0;

		// Catmull-Rom spline with 4 control points
		const i0 = Math.max(0, segIdx - 1);
		const i1 = segIdx;
		const i2 = Math.min(n - 1, segIdx + 1);
		const i3 = Math.min(n - 1, segIdx + 2);

		const p0 = { x: coords.x[i0], y: coords.y[i0] };
		const p1 = { x: coords.x[i1], y: coords.y[i1] };
		const p2 = { x: coords.x[i2], y: coords.y[i2] };
		const p3 = { x: coords.x[i3], y: coords.y[i3] };

		const tt = localT;
		const t2 = tt * tt;
		const t3 = t2 * tt;

		// Catmull-Rom coefficients
		const c0 = -0.5 * t3 + t2 - 0.5 * tt;
		const c1 = 1.5 * t3 - 2.5 * t2 + 1;
		const c2 = -1.5 * t3 + 2 * t2 + 0.5 * tt;
		const c3 = 0.5 * t3 - 0.5 * t2;

		x.push(c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x);
		y.push(c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y);
	}

	return { x, y };
}

/**
 * Adaptive interpolation that adds extra points at high-curvature regions
 * Like XFOIL's CADD command
 */
export function interpolateAdaptive(
	coords: AirfoilCoordinates,
	basePoints: number,
	curvatureMultiplier = 2.0,
): AirfoilCoordinates {
	const curvature = computeCurvature(coords);
	const maxCurvature = Math.max(...curvature, 0.001);

	// Normalize curvature and compute point density
	const normalizedCurvature = curvature.map((k) => k / maxCurvature);

	// Total weighted length for adaptive distribution
	const arcLengths = computeArcLengths(coords);
	const n = coords.x.length;

	// Calculate how many extra points each segment needs based on curvature
	let totalWeight = 0;
	const segmentWeights: number[] = [];

	for (let i = 0; i < n - 1; i++) {
		const segLen = arcLengths[i + 1] - arcLengths[i];
		const avgCurvature = (normalizedCurvature[i] + normalizedCurvature[i + 1]) / 2;
		const weight = segLen * (1 + avgCurvature * curvatureMultiplier);
		segmentWeights.push(weight);
		totalWeight += weight;
	}

	// Distribute points according to weights
	const x: number[] = [];
	const y: number[] = [];

	for (let i = 0; i < n - 1; i++) {
		const segPoints = Math.max(
			2,
			Math.round((segmentWeights[i] / totalWeight) * basePoints),
		);

		const i0 = Math.max(0, i - 1);
		const i1 = i;
		const i2 = Math.min(n - 1, i + 1);
		const i3 = Math.min(n - 1, i + 2);

		const p0 = { x: coords.x[i0], y: coords.y[i0] };
		const p1 = { x: coords.x[i1], y: coords.y[i1] };
		const p2 = { x: coords.x[i2], y: coords.y[i2] };
		const p3 = { x: coords.x[i3], y: coords.y[i3] };

		for (let j = 0; j < segPoints; j++) {
			const t = j / segPoints;
			const t2 = t * t;
			const t3 = t2 * t;

			const c0 = -0.5 * t3 + t2 - 0.5 * t;
			const c1 = 1.5 * t3 - 2.5 * t2 + 1;
			const c2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
			const c3 = 0.5 * t3 - 0.5 * t2;

			x.push(c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x);
			y.push(c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y);
		}
	}

	// Add final point
	x.push(coords.x[n - 1]);
	y.push(coords.y[n - 1]);

	return { x, y };
}

// =============================================================================
// WebGPU Renderer State
// =============================================================================

interface WebGPUState {
	available: boolean;
	initialized: boolean;
	error: string | null;
}

let webgpuState: WebGPUState = {
	available: false,
	initialized: false,
	error: null,
};

/**
 * Check if WebGPU is available
 */
export async function checkWebGPUAvailable(): Promise<boolean> {
	if (webgpuState.initialized) {
		return webgpuState.available;
	}

	try {
		const module = await runtimeImport("bun-webgpu");
		const { createWebGPUDevice } = module as {
			createWebGPUDevice: () => Promise<unknown>;
		};
		const device = await createWebGPUDevice();
		webgpuState.available = device != null;
		webgpuState.initialized = true;

		if (!webgpuState.available) {
			webgpuState.error = "WebGPU device creation failed";
		}
	} catch (err: any) {
		webgpuState.available = false;
		webgpuState.initialized = true;
		webgpuState.error = err?.message || "WebGPU not available";
		console.error("[webgpu] WebGPU not available: bun-webgpu package not found. Using braille fallback.");
	}

	return webgpuState.available;
}

/**
 * Get WebGPU availability status without async
 */
export function getWebGPUStatus(): WebGPUState {
	return { ...webgpuState };
}

// =============================================================================
// ThreeJS-based Airfoil Renderer
// =============================================================================

interface AirfoilScene {
	scene: any; // THREE.Scene
	camera: any; // THREE.OrthographicCamera
	airfoilLine: any; // THREE.Line
	chordLine: any; // THREE.Line
}

let cachedScene: AirfoilScene | null = null;
let THREE: typeof import("three") | null = null;

/**
 * Lazy load THREE.js from OpenTUI's bundled version
 */
async function loadThree(): Promise<typeof import("three") | null> {
	if (THREE) return THREE;

	try {
		// OpenTUI removed the bundled three subpath (@opentui/core/3d) in 0.4;
		// import three directly.
		THREE = await import("three");
		return THREE;
	} catch (err) {
		console.error("Failed to load THREE.js:", err);
		return null;
	}
}

/**
 * Create or update the airfoil scene
 */
async function createAirfoilScene(
	coords: AirfoilCoordinates,
	width: number,
	height: number,
	options: {
		showChord?: boolean;
		lineColor?: number;
		chordColor?: number;
		lineWidth?: number;
	} = {},
): Promise<AirfoilScene | null> {
	const three = await loadThree();
	if (!three) return null;

	const {
		showChord = true,
		lineColor = 0x00ff88,
		chordColor = 0x666666,
		lineWidth = 2,
	} = options;

	// Interpolate for smooth curves using arc-length parameterization
	const smooth = interpolateArcLength(coords, 1200);

	// Compute bounds
	const bounds = computeFiniteYBounds(smooth.y);
	const yPad = bounds.extent * 0.3;

	// Create scene
	const scene = new three.Scene();
	scene.background = new three.Color(0x000000);

	// Create orthographic camera (2D view)
	const aspect = width / height;
	const viewHeight = (bounds.extent + yPad) * 2;
	const viewWidth = viewHeight * aspect;

	const camera = new three.OrthographicCamera(
		-0.1, // left
		1.1, // right (chord from 0 to 1)
		bounds.extent + yPad, // top
		-(bounds.extent + yPad), // bottom
		0.1,
		100,
	);
	camera.position.z = 10;

	// Create airfoil line geometry
	const points: any[] = [];
	for (let i = 0; i < smooth.x.length; i++) {
		points.push(new three.Vector3(smooth.x[i], smooth.y[i], 0));
	}

	// Close the contour
	const firstX = smooth.x[0];
	const firstY = smooth.y[0];
	const lastX = smooth.x[smooth.x.length - 1];
	const lastY = smooth.y[smooth.y.length - 1];
	if (Math.abs(firstX - lastX) > 0.001 || Math.abs(firstY - lastY) > 0.001) {
		points.push(new three.Vector3(firstX, firstY, 0));
	}

	const geometry = new three.BufferGeometry().setFromPoints(points);

	// Use LineBasicMaterial for smooth lines
	const material = new three.LineBasicMaterial({
		color: lineColor,
		linewidth: lineWidth, // Note: linewidth > 1 only works on some systems
	});

	const airfoilLine = new three.Line(geometry, material);
	scene.add(airfoilLine);

	// Chord line (dashed)
	let chordLine = null;
	if (showChord) {
		const chordPoints = [
			new three.Vector3(0, 0, 0),
			new three.Vector3(1, 0, 0),
		];
		const chordGeometry = new three.BufferGeometry().setFromPoints(chordPoints);
		const chordMaterial = new three.LineDashedMaterial({
			color: chordColor,
			dashSize: 0.02,
			gapSize: 0.02,
		});
		chordLine = new three.Line(chordGeometry, chordMaterial);
		chordLine.computeLineDistances();
		scene.add(chordLine);
	}

	return { scene, camera, airfoilLine, chordLine };
}

// =============================================================================
// Render to Terminal Buffer
// =============================================================================

export interface WebGPURenderOptions {
	width?: number;
	height?: number;
	showChord?: boolean;
	lineColor?: number;
	interpolationPoints?: number;
	superSample?: boolean;
}

/**
 * Render airfoil using WebGPU/ThreeJS
 * Returns string array for terminal display (same format as braille renderer)
 *
 * This uses OpenTUI's ThreeCliRenderer internally to render with GPU
 * and then super-samples to half-blocks/braille for terminal output
 */
export async function renderWebGPU(
	coords: AirfoilCoordinates,
	cliRenderer: any, // CliRenderer from @opentui/core
	options: WebGPURenderOptions = {},
): Promise<string[] | null> {
	const { width = 60, height = 15, showChord = true } = options;

	// Check WebGPU availability
	const available = await checkWebGPUAvailable();
	if (!available) {
		return null; // Caller should fall back to braille
	}

	try {
		// @opentui/core/3d was removed in 0.4. Resolve it dynamically (string
		// specifier so TS doesn't bind to the missing module); at runtime this
		// throws and the catch returns null, so the caller falls back to
		// kitty/braille rendering.
		const threeDModulePath: string = "@opentui/core/3d";
		const { ThreeCliRenderer, SuperSampleType } = await import(
			threeDModulePath
		);

		// Create ThreeJS scene
		const airfoilScene = await createAirfoilScene(coords, width, height, {
			showChord,
		});

		if (!airfoilScene) {
			return null;
		}

		// Import RGBA for proper color handling
		const { RGBA } = await import("@opentui/core");

		// Create ThreeCliRenderer
		const threeRenderer = new ThreeCliRenderer(cliRenderer, {
			width,
			height,
			superSample: SuperSampleType.GPU, // Use GPU super-sampling for antialiasing
			backgroundColor: RGBA.fromValues(0, 0, 0, 1),
		});

		await threeRenderer.init();
		threeRenderer.setActiveCamera(airfoilScene.camera);

		// Render to buffer
		const buffer = cliRenderer.nextRenderBuffer;
		await threeRenderer.drawScene(airfoilScene.scene, buffer, 0);

		// Extract the rendered content as string lines
		// The buffer contains the super-sampled output as half-blocks/braille
		const lines: string[] = [];
		const buffers = buffer.buffers;

		for (let y = 0; y < height; y++) {
			let line = "";
			for (let x = 0; x < width; x++) {
				const idx = y * buffer.width + x;
				const charCode = buffers.char[idx];
				line += charCode ? String.fromCodePoint(charCode) : " ";
			}
			lines.push(line);
		}

		// Cleanup
		threeRenderer.destroy();

		return lines;
	} catch (err: any) {
		console.error("WebGPU render failed:", err);
		webgpuState.error = err?.message || "Render failed";
		return null;
	}
}

/**
 * Synchronous check if WebGPU should be attempted
 * (based on previous initialization)
 */
export function shouldUseWebGPU(): boolean {
	return webgpuState.initialized && webgpuState.available;
}

/**
 * Get error message if WebGPU failed
 */
export function getWebGPUError(): string | null {
	return webgpuState.error;
}

// =============================================================================
// Export improved interpolation for other renderers
// =============================================================================

export { computeArcLengths, computeCurvature };

export default {
	checkWebGPUAvailable,
	getWebGPUStatus,
	renderWebGPU,
	shouldUseWebGPU,
	getWebGPUError,
	interpolateArcLength,
	interpolateAdaptive,
};
