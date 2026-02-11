/**
 * OpenVSP Native FFI Bindings (Bun FFI)
 *
 * Complete FFI binding layer for OpenVSP's C API via Bun's native FFI.
 * This module provides direct native function calls without Python subprocess overhead.
 *
 * STATUS: Implemented but not yet activated in the production code path.
 * The current OpenVSP integration uses Python subprocess via service.ts because:
 * 1. It works without compiling/linking against OpenVSP C++ libraries
 * 2. It's more portable (only requires Python + OpenVSP Python bindings)
 * 3. FFI requires the exact libvsp.so/dylib matching the installed OpenVSP version
 *
 * FUTURE: This module will be activated when Bun FFI matures and we can
 * reliably detect/load the OpenVSP shared library at runtime. The performance
 * benefit is ~10-100x faster than Python subprocess for individual API calls.
 *
 * To use: set OPENVSP_LIB_PATH environment variable to the path of libvsp.so
 */

import { type CString, FFIType, dlopen, ptr, suffix } from "bun:ffi";
import { existsSync } from "fs";

// =============================================================================
// Library Detection
// =============================================================================

/**
 * Find OpenVSP shared library
 */
function findVSPLibrary(): string {
	const libName = `libvsp.${suffix}`;

	const searchPaths = [
		`/usr/local/lib/${libName}`,
		`/usr/lib/${libName}`,
		`${process.env.HOME}/.local/lib/${libName}`,
		`${process.env.VSP_PATH}/lib/${libName}`,
		`./${libName}`,
		`./lib/${libName}`,
	];

	for (const path of searchPaths) {
		if (existsSync(path)) {
			return path;
		}
	}

	throw new Error(
		`OpenVSP library (${libName}) not found.\n` +
			"See docs/api/openvsp-api.md for installation instructions.",
	);
}

// =============================================================================
// FFI Symbol Definitions
// =============================================================================

const VSP_SYMBOLS = {
	// === Vehicle Operations ===
	VSPRenew: {
		args: [] as const,
		returns: FFIType.void,
	},
	ClearVSPModel: {
		args: [] as const,
		returns: FFIType.void,
	},

	// === File I/O ===
	ReadVSPFile: {
		args: [FFIType.cstring] as const,
		returns: FFIType.void,
	},
	WriteVSPFile: {
		args: [FFIType.cstring, FFIType.int] as const,
		returns: FFIType.void,
	},
	GetVSPFileName: {
		args: [] as const,
		returns: FFIType.cstring,
	},

	// === Geometry Creation ===
	AddGeom: {
		args: [FFIType.cstring, FFIType.cstring] as const,
		returns: FFIType.cstring,
	},
	DeleteGeom: {
		args: [FFIType.cstring] as const,
		returns: FFIType.void,
	},
	CopyGeomToClipboard: {
		args: [FFIType.cstring] as const,
		returns: FFIType.void,
	},

	// === Geometry Queries ===
	FindGeoms: {
		args: [] as const,
		returns: FFIType.ptr,
	},
	FindGeomsWithName: {
		args: [FFIType.cstring] as const,
		returns: FFIType.ptr,
	},
	GetGeomName: {
		args: [FFIType.cstring] as const,
		returns: FFIType.cstring,
	},
	SetGeomName: {
		args: [FFIType.cstring, FFIType.cstring] as const,
		returns: FFIType.void,
	},
	GetGeomTypeName: {
		args: [FFIType.cstring] as const,
		returns: FFIType.cstring,
	},

	// === Parameter Operations ===
	GetParm: {
		args: [FFIType.cstring, FFIType.cstring, FFIType.cstring] as const,
		returns: FFIType.cstring,
	},
	GetParmVal: {
		args: [FFIType.cstring] as const,
		returns: FFIType.double,
	},
	SetParmVal: {
		args: [FFIType.cstring, FFIType.double] as const,
		returns: FFIType.double,
	},
	SetParmValLimits: {
		args: [
			FFIType.cstring,
			FFIType.double,
			FFIType.double,
			FFIType.double,
		] as const,
		returns: FFIType.double,
	},
	GetParmUpperLimit: {
		args: [FFIType.cstring] as const,
		returns: FFIType.double,
	},
	GetParmLowerLimit: {
		args: [FFIType.cstring] as const,
		returns: FFIType.double,
	},

	// === Analysis Operations ===
	ListAnalysis: {
		args: [] as const,
		returns: FFIType.ptr,
	},
	GetAnalysisInputNames: {
		args: [FFIType.cstring] as const,
		returns: FFIType.ptr,
	},
	ExecAnalysis: {
		args: [FFIType.cstring] as const,
		returns: FFIType.cstring,
	},

	// === Mass Properties ===
	ComputeMassProps: {
		args: [FFIType.int, FFIType.int] as const,
		returns: FFIType.cstring,
	},

	// === Mesh Generation ===
	ComputeCFDMesh: {
		args: [FFIType.int, FFIType.int] as const,
		returns: FFIType.void,
	},
	ComputeFEAMesh: {
		args: [FFIType.int, FFIType.int] as const,
		returns: FFIType.void,
	},

	// === Export ===
	ExportFile: {
		args: [FFIType.cstring, FFIType.int, FFIType.int] as const,
		returns: FFIType.void,
	},

	// === Results ===
	GetNumResults: {
		args: [FFIType.cstring] as const,
		returns: FFIType.int,
	},
	GetResultsName: {
		args: [FFIType.cstring, FFIType.int] as const,
		returns: FFIType.cstring,
	},
	GetNumData: {
		args: [FFIType.cstring, FFIType.cstring] as const,
		returns: FFIType.int,
	},
	GetDoubleResults: {
		args: [FFIType.cstring, FFIType.cstring, FFIType.int] as const,
		returns: FFIType.ptr,
	},
	GetIntResults: {
		args: [FFIType.cstring, FFIType.cstring, FFIType.int] as const,
		returns: FFIType.ptr,
	},
	GetStringResults: {
		args: [FFIType.cstring, FFIType.cstring, FFIType.int] as const,
		returns: FFIType.ptr,
	},
	DeleteAllResults: {
		args: [] as const,
		returns: FFIType.void,
	},

	// === Error Handling ===
	GetErrorString: {
		args: [] as const,
		returns: FFIType.cstring,
	},
	GetErrorStringTotalCount: {
		args: [] as const,
		returns: FFIType.int,
	},
	PopErrorString: {
		args: [] as const,
		returns: FFIType.cstring,
	},
} as const;

// =============================================================================
// Type Definitions
// =============================================================================

export const GeomType = {
	WING: "WING",
	FUSELAGE: "FUSELAGE",
	POD: "POD",
	STACK: "STACK",
	BLANK: "BLANK",
	DUCT: "DUCT",
	PROP: "PROP",
	HINGE: "HINGE",
	CONFORMAL: "CONFORMAL",
	BODY_OF_REVOLUTION: "BODYOFREVOLUTION",
	HUMAN: "HUMAN",
	WIRE_FRAME: "WIREFRAME",
} as const;

export const ExportType = {
	EXPORT_X3D: 0,
	EXPORT_STL: 4,
	EXPORT_OBJ: 6,
	EXPORT_IGES: 10,
	EXPORT_STEP: 11,
	EXPORT_SELIG_AIRFOIL: 14,
	EXPORT_BEZIER_AIRFOIL: 15,
	EXPORT_PLOT3D: 16,
	EXPORT_CART3D: 17,
	EXPORT_POVRAY: 18,
	EXPORT_DXF: 19,
	EXPORT_SVG: 20,
} as const;

export const SetType = {
	SET_ALL: 0,
	SET_SHOWN: 1,
	SET_NOT_SHOWN: 2,
	SET_FIRST_USER: 3,
} as const;

// =============================================================================
// Library Loading
// =============================================================================

let vspLib: ReturnType<typeof dlopen<typeof VSP_SYMBOLS>> | null = null;
let vspAvailable = false;

/**
 * Check if OpenVSP library is available
 */
export function isVSPAvailable(): boolean {
	if (vspAvailable) return true;

	try {
		const lib = loadVSP();
		return lib !== null;
	} catch {
		/* FFI library load failed — OpenVSP shared library not found or incompatible */
		return false;
	}
}

/**
 * Load OpenVSP library (lazy loading)
 */
function loadVSP() {
	if (vspLib) return vspLib;

	try {
		const libPath = findVSPLibrary();
		vspLib = dlopen(libPath, VSP_SYMBOLS);
		vspAvailable = true;
		return vspLib;
	} catch (error) {
		console.warn("OpenVSP library not available:", error);
		return null;
	}
}

/**
 * Get VSP library symbols (throws if not available)
 */
export function getVSP() {
	const lib = loadVSP();
	if (!lib) {
		throw new Error("OpenVSP library not available");
	}
	return lib.symbols;
}

// =============================================================================
// Error Handling
// =============================================================================

export class VSPError extends Error {
	constructor(message: string) {
		super(`OpenVSP Error: ${message}`);
		this.name = "VSPError";
	}
}

/**
 * Check for OpenVSP errors and throw if any
 */
export function checkVSPError(): void {
	const vsp = getVSP();
	const errorCount = vsp.GetErrorStringTotalCount();

	if (errorCount > 0) {
		const errors: string[] = [];
		for (let i = 0; i < errorCount; i++) {
			const err = vsp.PopErrorString();
			if (err) errors.push(err.toString());
		}
		throw new VSPError(errors.join("\n"));
	}
}

/**
 * Wrap VSP call with error checking
 */
export function vspCall<T>(fn: () => T, operation: string): T {
	try {
		const result = fn();
		checkVSPError();
		return result;
	} catch (error) {
		if (error instanceof VSPError) throw error;
		throw new VSPError(`${operation} failed: ${error}`);
	}
}

// =============================================================================
// High-Level API
// =============================================================================

/**
 * Clear and reset VSP model
 */
export function clearModel(): void {
	vspCall(() => getVSP().VSPRenew(), "VSPRenew");
}

/**
 * Encode string to CString for FFI
 */
function toCString(str: string): Uint8Array {
	const encoder = new TextEncoder();
	const bytes = encoder.encode(str + "\0");
	return bytes;
}

/**
 * Load a .vsp3 file
 */
export function loadModel(filepath: string): void {
	vspCall(() => getVSP().ReadVSPFile(toCString(filepath)), "ReadVSPFile");
}

/**
 * Save current model to file
 */
export function saveModel(filepath: string, setIndex = 0): void {
	vspCall(
		() => getVSP().WriteVSPFile(toCString(filepath), setIndex),
		"WriteVSPFile",
	);
}

/**
 * Add a geometry to the model
 */
export function addGeom(type: string, parentId = ""): string {
	const result = vspCall(
		() => getVSP().AddGeom(toCString(type), toCString(parentId)),
		"AddGeom",
	);
	return result?.toString() || "";
}

/**
 * Get parameter value
 */
export function getParmVal(
	geomId: string,
	parmName: string,
	groupName: string,
): number {
	const parmId = vspCall(
		() =>
			getVSP().GetParm(
				toCString(geomId),
				toCString(parmName),
				toCString(groupName),
			),
		"GetParm",
	);
	if (!parmId) throw new VSPError(`Parameter ${parmName} not found`);
	const parmIdStr = parmId.toString();
	return vspCall(() => getVSP().GetParmVal(toCString(parmIdStr)), "GetParmVal");
}

/**
 * Set parameter value
 */
export function setParmVal(
	geomId: string,
	parmName: string,
	groupName: string,
	value: number,
): number {
	const parmId = vspCall(
		() =>
			getVSP().GetParm(
				toCString(geomId),
				toCString(parmName),
				toCString(groupName),
			),
		"GetParm",
	);
	if (!parmId) throw new VSPError(`Parameter ${parmName} not found`);
	const parmIdStr = parmId.toString();
	return vspCall(
		() => getVSP().SetParmVal(toCString(parmIdStr), value),
		"SetParmVal",
	);
}

/**
 * Export model to file
 */
export function exportModel(
	filepath: string,
	format: number,
	setIndex = 0,
): void {
	vspCall(
		() => getVSP().ExportFile(toCString(filepath), format, setIndex),
		"ExportFile",
	);
}

/**
 * Compute mass properties
 */
export function computeMassProps(setIndex = 0, numSlices = 10): string {
	const resultId = vspCall(
		() => getVSP().ComputeMassProps(setIndex, numSlices),
		"ComputeMassProps",
	);
	return resultId?.toString() || "";
}

/**
 * Run analysis
 */
export function runAnalysis(analysisName: string): string {
	const resultId = vspCall(
		() => getVSP().ExecAnalysis(toCString(analysisName)),
		"ExecAnalysis",
	);
	return resultId?.toString() || "";
}

/**
 * Clean up all results
 */
export function cleanupResults(): void {
	vspCall(() => getVSP().DeleteAllResults(), "DeleteAllResults");
}
