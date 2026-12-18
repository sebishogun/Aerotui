/**
 * Core Module Exports
 *
 * Public API for programmatic access to AeroTUI functionality.
 */

// Types
export type {
	// Airfoil types
	Airfoil,
	KulfanParameters,
	AirfoilCoordinates,
	// Flow conditions
	FlowConditions,
	// Analysis results
	AeroResult,
	Polar,
	PolarCharacteristics,
	// Configuration
	AnalysisConfig,
	EngineType,
	NeuralFoilModelSize,
	// OpenVSP types
	Vec3d,
	WingParams,
	FuselageParams,
	VSPComponent,
	VSPModel,
	MassProperties,
	VSPAeroResult,
	// UI types
	TabId,
	PanelId,
	AppState,
} from "./types";

// Airfoil operations
export {
	// Generation
	generateNACA4,
	generateNACA5,
	createAirfoil,
	// CST/Kulfan
	kulfanToCoordinates,
	coordinatesToKulfan,
	// Modifications
	deflectFlap,
	setTrailingEdgeGap,
	repanel,
	// I/O
	parseAirfoilDat,
	exportAirfoilDat,
	// Utilities
	getAirfoilSummary,
} from "./airfoil";

// Polar analysis (pure math — engine-aware analyze/generatePolar live in
// src/analysis/router.ts)
export {
	analyzePolar,
	tryAnalyzePolar,
	POLAR_CHARACTERISTICS_NOTE,
	findAlphaForCL,
	interpolatePolar,
} from "./polar";

// Polar comparison utilities
export {
	comparePolars,
	formatComparisonTable,
	getBestFor,
	type ComparisonRow,
	type ComparisonSummary,
	type PolarComparison,
} from "./comparison";

// ISO 2533 Standard Atmosphere & Flight Conditions
export {
	standardAtmosphere,
	computeFlightConditions,
	ISA_MIN_ALTITUDE_M,
	ISA_MAX_ALTITUDE_M,
	type AtmosphereState,
	type FlightConditionInput,
	type FlightConditions,
} from "./atmosphere";
