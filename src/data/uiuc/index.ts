/**
 * UIUC Airfoil Database Module
 * Parsing and categorization utilities for UIUC .dat files
 */

export {
	parseDatFile,
	parseDatFileToSeedAirfoil,
	parseMultipleDatFiles,
	readDatFile,
	readDatFilesFromDirectory,
	type ParsedDatFile,
	type ParseError,
	type ParseResult,
} from "./parser";

export {
	categorizeAirfoil,
	estimateDesignRe,
	extractSeries,
	suggestTags,
} from "./categorizer";
