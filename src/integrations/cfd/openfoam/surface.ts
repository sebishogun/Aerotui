/**
 * Bounded, low-allocation parser for OpenFOAM `surfaces` (`surfaceFormat raw`)
 * wall exports (`p` scalar or `wallShearStress` vector on `airfoil-wall`).
 *
 *Note: AeroTUI's structured C-grid places the airfoil in the x-z plane
 * (y = spanwise, z = vertical up, matching cfdWindReferenceConvention).
 */
import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
import { join, sep } from "node:path";

const MAXIMUM_SURFACE_BYTES = 32 * 1024 * 1024;

export interface ParsedOpenFoamRawSurface {
	readonly count: number;
	readonly x: Float64Array;
	readonly y: Float64Array;
	readonly z: Float64Array;
	/** Primary scalar value (or x-component when vector). */
	readonly v0: Float64Array;
	/** Optional vector y/z components (length 0 for scalar fields). */
	readonly v1: Float64Array;
	readonly v2: Float64Array;
	readonly isVector: boolean;
}

export function parseOpenFoamRawSurface(text: string): ParsedOpenFoamRawSurface {
	const lines = text.split("\n");
	let capacity = Math.max(16, lines.length);
	const x = new Float64Array(capacity);
	const y = new Float64Array(capacity);
	const z = new Float64Array(capacity);
	const v0 = new Float64Array(capacity);
	const v1 = new Float64Array(capacity);
	const v2 = new Float64Array(capacity);
	let count = 0;
	let isVector = false;

	for (let i = 0; i < lines.length; i++) {
		const trimmed = lines[i].trim();
		if (!trimmed || trimmed.charCodeAt(0) === 35 /* '#' */) continue;
		const cleaned = trimmed.replace(/[()]/g, " ").trim();
		const parts = cleaned.split(/\s+/);
		if (parts.length !== 4 && parts.length !== 6) continue;
		const px = Number(parts[0]);
		const py = Number(parts[1]);
		const pz = Number(parts[2]);
		const pv0 = Number(parts[3]);
		if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) || !Number.isFinite(pv0)) {
			continue;
		}
		let pv1 = 0;
		let pv2 = 0;
		if (parts.length === 6) {
			pv1 = Number(parts[4]);
			pv2 = Number(parts[5]);
			if (!Number.isFinite(pv1) || !Number.isFinite(pv2)) continue;
			isVector = true;
		}
		x[count] = px;
		y[count] = py;
		z[count] = pz;
		v0[count] = pv0;
		if (parts.length === 6) {
			v1[count] = pv1;
			v2[count] = pv2;
		}
		count++;
	}

	return Object.freeze({
		count,
		x: x.subarray(0, count),
		y: y.subarray(0, count),
		z: z.subarray(0, count),
		v0: v0.subarray(0, count),
		v1: isVector ? v1.subarray(0, count) : new Float64Array(0),
		v2: isVector ? v2.subarray(0, count) : new Float64Array(0),
		isVector,
	});
}

/**
 * Locate and safely read the latest raw airfoil-wall surface file written by
 * an OpenFOAM `surfaces` functionObject (returns null when absent).
 */
export async function readLatestOpenFoamRawSurface(
	caseDir: string,
	functionObjectName: string,
): Promise<{ readonly path: string; readonly parsed: ParsedOpenFoamRawSurface } | null> {
	const baseDir = join(caseDir, "postProcessing", functionObjectName);
	let timeDirs: string[];
	try {
		timeDirs = (await readdir(baseDir, { withFileTypes: true }))
			.filter((entry) => entry.isDirectory() && Number.isFinite(Number(entry.name)))
			.map((entry) => entry.name)
			.sort((a, b) => Number(b) - Number(a));
	} catch {
		return null;
	}
	if (timeDirs.length === 0) return null;
	const latestDir = join(baseDir, timeDirs[0]);
	let files: string[];
	try {
		files = (await readdir(latestDir, { withFileTypes: true }))
			.filter((entry) => entry.isFile() && /\.(?:raw|xy)$/i.test(entry.name))
			.map((entry) => entry.name)
			.sort();
	} catch {
		return null;
	}
	if (files.length === 0) return null;
	const candidate = join(latestDir, files[0]);
	try {
		const canonicalCase = await realpath(caseDir);
		const canonicalFile = await realpath(candidate);
		if (!canonicalFile.startsWith(`${canonicalCase}${sep}`)) return null;
		const handle = await open(
			candidate,
			constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
		);
		try {
			const info = await handle.stat();
			if (!info.isFile() || info.size <= 0 || info.size > MAXIMUM_SURFACE_BYTES) return null;
			const buf = Buffer.alloc(info.size);
			let offset = 0;
			while (offset < info.size) {
				const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
				if (bytesRead === 0) break;
				offset += bytesRead;
			}
			const parsed = parseOpenFoamRawSurface(buf.subarray(0, offset).toString("utf8"));
			if (parsed.count === 0) return null;
			return Object.freeze({ path: candidate, parsed });
		} finally {
			await handle.close();
		}
	} catch {
		return null;
	}
}
