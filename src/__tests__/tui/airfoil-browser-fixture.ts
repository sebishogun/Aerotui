import { afterAll, beforeAll } from "bun:test";
import { rm } from "node:fs/promises";
import { resetAirfoilDatabase } from "../../../tests/golden/renderFrame";
import { resetDatabaseInitState } from "../../data/airfoil-database";
import { closeDatabase } from "../../data/sqlite/connection";
import { resetRepositoryForTests } from "../../data/sqlite/repository";

/** Browser interactions read the same catalogue; seeding is suite setup, not a key action. */
export function useAirfoilBrowserDatabase(): void {
	let previousDirectory: string | undefined;
	let ownedDirectory: string | undefined;
	let initialization: Promise<void> | undefined;
	beforeAll(async () => {
		previousDirectory = process.env.AEROTUI_DB_DIR;
		initialization = resetAirfoilDatabase();
		// resetAirfoilDatabase allocates its private directory before its first await.
		if (process.env.AEROTUI_DB_DIR !== previousDirectory) ownedDirectory = process.env.AEROTUI_DB_DIR;
		await initialization;
	}, 60_000);
	afterAll(async () => {
		if (!initialization) return;
		// A setup failure must settle before its connection and files are removed.
		await initialization?.catch(() => {});
		try {
			closeDatabase();
			resetRepositoryForTests();
			resetDatabaseInitState();
		} finally {
			if (previousDirectory === undefined) delete process.env.AEROTUI_DB_DIR;
			else process.env.AEROTUI_DB_DIR = previousDirectory;
			if (ownedDirectory) await rm(ownedDirectory, { recursive: true, force: true });
		}
	}, 60_000);
}
