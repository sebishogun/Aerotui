/**
 * Vault CLI Commands
 *
 * Commands for managing stored polars and airfoils in the vault.
 */

import { join } from "path";
import { homedir } from "os";
import { VaultManager } from "../../core/vault";

export interface VaultCommandOptions {
	json?: boolean;
	output?: string;
	polars?: boolean;
}

/**
 * Get default workspace path
 */
function getDefaultWorkspacePath(): string {
	return join(homedir(), ".aerotui", "workspace");
}

/**
 * Get initialized vault manager
 */
async function getVault(): Promise<VaultManager> {
	const workspacePath = getDefaultWorkspacePath();
	const vault = new VaultManager(workspacePath);
	try {
		await vault.loadWorkspace();
	} catch {
		/* workspace doesn't exist yet — initialize with default name */
		await vault.initializeWorkspace("default");
	}
	return vault;
}

/**
 * List all items in the vault
 */
export async function listVault(options: VaultCommandOptions): Promise<void> {
	const vault = await getVault();

	if (options.polars) {
		const polars = vault.listPolars();

		if (options.json) {
			console.log(JSON.stringify(polars, null, 2));
			return;
		}

		console.log("\nStored Polars:");
		console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

		if (polars.length === 0) {
			console.log("  No polars stored yet.");
			console.log("  Generate a polar with: aerotui polar <airfoil> -r 1e6");
		} else {
			for (const stored of polars) {
				const date = new Date(stored.createdAt).toLocaleDateString();
				const pinned = stored.pinned ? " [pinned]" : "";
				const airfoilName = stored.polar.airfoil.name;
				const re = stored.polar.Re;
				console.log(`  ${stored.id.slice(0, 8)}  ${airfoilName.padEnd(20)}  Re=${re.toExponential(0)}  ${date}${pinned}`);
			}
		}
		console.log("");
	} else {
		const airfoils = vault.listAirfoils();

		if (options.json) {
			console.log(JSON.stringify(airfoils, null, 2));
			return;
		}

		console.log("\nStored Airfoils:");
		console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

		if (airfoils.length === 0) {
			console.log("  No airfoils stored yet.");
		} else {
			for (const airfoil of airfoils) {
				const versions = airfoil.versionCount;
				console.log(`  ${airfoil.id.slice(0, 8)}  ${airfoil.name.padEnd(20)}  ${versions} version${versions !== 1 ? "s" : ""}`);
			}
		}
		console.log("");
	}
}

/**
 * Export a polar from the vault
 */
export async function exportPolar(
	polarId: string,
	options: VaultCommandOptions
): Promise<void> {
	const vault = await getVault();

	let polar = vault.getPolar(polarId);

	if (!polar) {
		// Try partial match
		const polars = vault.listPolars();
		const match = polars.find(p => p.id.startsWith(polarId));
		if (!match) {
			console.error(`Error: Polar '${polarId}' not found`);
			console.log("Use 'aerotui vault list --polars' to see available polars");
			process.exit(1);
		}
		polar = vault.getPolar(match.id);
		if (!polar) {
			console.error(`Error: Could not load polar '${match.id}'`);
			process.exit(1);
		}
	}

	if (options.json) {
		console.log(JSON.stringify(polar, null, 2));
	} else if (options.output) {
		const { writeFileSync } = await import("fs");

		// CSV format
		let csv = "alpha,CL,CD,CM,Top_Xtr,Bot_Xtr\n";
		for (const point of polar.polar.points || []) {
			csv += `${point.alpha},${point.CL},${point.CD},${point.CM || ""},${point.Top_Xtr || ""},${point.Bot_Xtr || ""}\n`;
		}

		writeFileSync(options.output, csv);
		console.log(`Exported to ${options.output}`);
	} else {
		console.log(`\nPolar: ${polar.polar.airfoil?.name || "Unknown"}`);
		console.log(`Re = ${polar.polar.Re?.toExponential(2) || "?"}`);
		console.log(`Points: ${polar.polar.points?.length || 0}`);
		console.log("\nUse --json for full data or -o <file>.csv to export");
	}
}

/**
 * Delete a polar from the vault
 */
export async function deletePolar(
	polarId: string,
	_options: VaultCommandOptions
): Promise<void> {
	const vault = await getVault();

	// Try partial match
	const polars = vault.listPolars();
	const match = polars.find(p => p.id.startsWith(polarId));

	if (!match) {
		console.error(`Error: Polar '${polarId}' not found`);
		process.exit(1);
	}

	const deleted = await vault.deletePolar(match.id);
	if (deleted) {
		console.log(`Deleted polar: ${match.id}`);
	} else {
		console.error(`Error: Failed to delete polar '${match.id}'`);
		process.exit(1);
	}
}

/**
 * Show vault statistics
 */
export async function showVaultStats(options: VaultCommandOptions): Promise<void> {
	const vault = await getVault();

	const airfoils = vault.listAirfoils();
	const polars = vault.listPolars();

	if (options.json) {
		console.log(JSON.stringify({
			airfoilCount: airfoils.length,
			polarCount: polars.length,
			pinnedCount: polars.filter(p => p.pinned).length,
		}, null, 2));
		return;
	}

	console.log("\nVault Statistics:");
	console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
	console.log(`  Airfoils: ${airfoils.length}`);
	console.log(`  Polars: ${polars.length}`);
	console.log(`  Pinned: ${polars.filter(p => p.pinned).length}`);
	console.log("");
}
