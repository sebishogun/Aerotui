/**
 * SQLite Database Module
 * Public API for the airfoil database
 */

// Connection management
export {
	closeDatabase,
	CURRENT_SCHEMA_VERSION,
	getDatabase,
	getDatabaseDir,
	getDatabaseInfo,
	getDatabasePath,
	getSchemaVersion,
	isDatabaseInitialized,
	withTransaction,
} from "./connection";

// Schema management
export {
	dropSchema,
	getTableCounts,
	initializeDatabase,
	optimizeFtsIndex,
	rebuildFtsIndex,
	resolveUIUCDataDir,
} from "./schema";

// Repository
export { AirfoilRepository, getRepository } from "./repository";

// Seeding
export {
	type AirfoilCategory,
	getAllEmbeddedAirfoils,
	generateNACAFamily,
	getClassicAirfoils,
	type SeedAirfoil,
	seedAirfoilToInsertParams,
} from "./seed";

// Types
export type {
	AirfoilFilter,
	AirfoilRow,
	CoordinatesRow,
	DatabaseStats,
	InsertAirfoilParams,
	InsertCoordinatesParams,
	InsertKulfanParams,
	KulfanRow,
	SearchOptions,
	TagRow,
} from "./types";

export {
	arrayToBuffer,
	bufferToArray,
	buffersToCoordinates,
	buffersToKulfan,
	coordinatesToBuffers,
	kulfanToBuffers,
} from "./types";
