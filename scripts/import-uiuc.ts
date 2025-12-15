/**
 * Import UIUC Airfoil Database
 * Parses all .dat files and imports them into SQLite
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	closeDatabase,
	dropSchema,
	getRepository,
	initializeDatabase,
} from "../src/data/sqlite";
import { parseDatFileToSeedAirfoil } from "../src/data/uiuc/parser";
import type { SeedAirfoil } from "../src/data/sqlite/seed";
import { seedAirfoilToInsertParams } from "../src/data/sqlite/seed";
import { withTransaction } from "../src/data/sqlite/connection";

const UIUC_DIR = join(import.meta.dir, "..", "data", "uiuc", "coord_seligFmt");

async function main() {
	console.log("UIUC Airfoil Database Importer");
	console.log("==============================\n");

	// Check if directory exists
	if (!existsSync(UIUC_DIR)) {
		console.error(`Error: UIUC directory not found: ${UIUC_DIR}`);
		console.error("Please download the UIUC database first.");
		process.exit(1);
	}

	// Initialize database (creates schema and seeds embedded airfoils)
	console.log("Initializing database...");
	await initializeDatabase();

	const repo = getRepository();
	const existingCount = repo.count();
	console.log(`Existing airfoils in database: ${existingCount}`);

	// Scan for .dat files
	const glob = new Bun.Glob("*.dat");
	const datFiles: string[] = [];
	for await (const file of glob.scan({ cwd: UIUC_DIR })) {
		datFiles.push(file);
	}
	console.log(`Found ${datFiles.length} .dat files in UIUC directory\n`);

	// Parse and import
	let imported = 0;
	let skipped = 0;
	let errors = 0;
	const errorDetails: Array<{ file: string; error: string }> = [];

	console.log("Importing airfoils...");
	const startTime = Date.now();

	// Process in batches for better performance
	const BATCH_SIZE = 100;
	const batches = Math.ceil(datFiles.length / BATCH_SIZE);

	for (let b = 0; b < batches; b++) {
		const batchStart = b * BATCH_SIZE;
		const batchEnd = Math.min((b + 1) * BATCH_SIZE, datFiles.length);
		const batchFiles = datFiles.slice(batchStart, batchEnd);

		const batchAirfoils: SeedAirfoil[] = [];

		for (const fileName of batchFiles) {
			try {
				const filePath = join(UIUC_DIR, fileName);
				const content = await Bun.file(filePath).text();

				// Check if already exists (skip if so)
				const id = `uiuc-${fileName.replace(/\.dat$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
				if (repo.getById(id)) {
					skipped++;
					continue;
				}

				const airfoil = parseDatFileToSeedAirfoil(content, fileName);
				batchAirfoils.push(airfoil);
			} catch (error) {
				errors++;
				errorDetails.push({
					file: fileName,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}

		// Bulk insert batch
		if (batchAirfoils.length > 0) {
			withTransaction(() => {
				for (const airfoil of batchAirfoils) {
					const params = seedAirfoilToInsertParams(airfoil);
					repo.insert(params, airfoil.coordinates ?? undefined, airfoil.kulfan ?? undefined);
					imported++;
				}
			});
		}

		// Progress
		const progress = Math.round(((batchEnd) / datFiles.length) * 100);
		process.stdout.write(`\r  Progress: ${progress}% (${batchEnd}/${datFiles.length})`);
	}

	const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
	console.log(`\n\nImport complete in ${elapsed}s`);
	console.log(`  Imported: ${imported}`);
	console.log(`  Skipped (already exist): ${skipped}`);
	console.log(`  Errors: ${errors}`);

	if (errorDetails.length > 0 && errorDetails.length <= 20) {
		console.log("\nError details:");
		for (const { file, error } of errorDetails) {
			console.log(`  ${file}: ${error}`);
		}
	} else if (errorDetails.length > 20) {
		console.log(`\nFirst 20 errors (${errorDetails.length} total):`);
		for (const { file, error } of errorDetails.slice(0, 20)) {
			console.log(`  ${file}: ${error}`);
		}
	}

	// Final stats
	const stats = repo.getStats();
	console.log("\nDatabase Statistics:");
	console.log(`  Total airfoils: ${stats.totalAirfoils}`);
	console.log(`  With coordinates: ${stats.withCoordinates}`);
	console.log(`  With Kulfan params: ${stats.withKulfan}`);
	console.log("\n  By source:");
	for (const [source, count] of Object.entries(stats.bySource).sort((a, b) => b[1] - a[1])) {
		console.log(`    ${source}: ${count}`);
	}
	console.log("\n  By category:");
	for (const [cat, count] of Object.entries(stats.byCategory).sort((a, b) => b[1] - a[1])) {
		console.log(`    ${cat}: ${count}`);
	}

	closeDatabase();
}

main().catch((error) => {
	console.error("Fatal error:", error);
	process.exit(1);
});
