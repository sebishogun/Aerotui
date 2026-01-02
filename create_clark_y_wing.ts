#!/usr/bin/env bun

/**
 * Script to create Clark Y wing model using OpenVSP
 * Equivalent to calling MCP tools: vsp_create_model, vsp_add_wing, vsp_set_wing_airfoil, vsp_save_model, vsp_open_gui
 */

import { createModel, addWing, saveModel, importAirfoilToWing, checkVSPAvailability } from "./src/integrations/openvsp/service";
import { exportAirfoilDat } from "./src/core/airfoil";
import { searchAirfoilsAsync, getAirfoilByIdAsync } from "./src/data/airfoil-database";
import { join } from "node:path";
import { homedir } from "node:os";
import { existsSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";

async function main() {
  console.log("Creating Clark Y Wing model...");

  // Check VSP availability
  const status = await checkVSPAvailability();
  if (!status.available) {
    console.error("OpenVSP not available. Please install OpenVSP first.");
    process.exit(1);
  }

  try {
    // 1. Create new model (equivalent to vsp_create_model)
    console.log("1. Creating new OpenVSP model 'Clark Y Wing'...");
    const modelResult = await createModel("Clark Y Wing");
    if (!modelResult.success) {
      throw new Error(`Failed to create model: ${modelResult.error}`);
    }
    console.log(`✓ Created model: ${modelResult.data?.name}`);

    // 2. Add wing (equivalent to vsp_add_wing)
    console.log("2. Adding wing with span=8m, root chord=1.5m, tip chord=0.8m, sweep=10°...");
    const wingResult = await addWing({
      name: "Main Wing",
      span: 8.0,
      rootChord: 1.5,
      tipChord: 0.8,
      sweep: 10,
      dihedral: 0,
      twist: 0,
    });
    if (!wingResult.success) {
      throw new Error(`Failed to add wing: ${wingResult.error}`);
    }
    const wingData = wingResult.data;
    if (!wingData) {
      throw new Error("Wing data is null");
    }
    console.log(`✓ Added wing: ${wingData.name} (ID: ${wingData.id})`);

    // 3. Set Clark Y airfoil (equivalent to vsp_set_wing_airfoil)
    console.log("3. Applying Clark Y airfoil profile...");
    const clarkYResults = await searchAirfoilsAsync("clarky");
    if (clarkYResults.length === 0) {
      throw new Error("Clark Y airfoil not found in database");
    }
    const clarkYEntry = clarkYResults[0];
    const clarkY = await getAirfoilByIdAsync(clarkYEntry.id);
    if (!clarkY) {
      throw new Error("Failed to load Clark Y airfoil");
    }
    const datContent = exportAirfoilDat(clarkY);

    // Create temp directory for airfoil file
    const tempDir = join(homedir(), ".aerotui", "temp");
    if (!existsSync(tempDir)) {
      mkdirSync(tempDir, { recursive: true });
    }
    const datPath = join(tempDir, "clark_y.dat");

    // Write the .dat file
    await Bun.write(datPath, datContent);

    // Import to wing
    const airfoilResult = await importAirfoilToWing(wingData.id, datPath, 0);
    if (!airfoilResult.success) {
      console.warn(`Warning: Failed to set airfoil: ${airfoilResult.error}`);
    } else {
      console.log("✓ Applied Clark Y airfoil to wing");
    }

    // 4. Save model (equivalent to vsp_save_model)
    const outputPath = join(homedir(), "clark-y-wing.vsp3");
    console.log(`4. Saving model to ${outputPath}...`);
    const saveResult = await saveModel(outputPath);
    if (!saveResult.success) {
      throw new Error(`Failed to save model: ${saveResult.error}`);
    }
    console.log(`✓ Saved model to ${outputPath}`);

    // 5. Open GUI (equivalent to vsp_open_gui)
    console.log("5. Opening OpenVSP GUI...");
    const vspPaths = [
      status.executablePath,
      join(homedir(), ".local/bin/vsp"),
      "/usr/bin/vsp",
      "/usr/local/bin/vsp",
      "/opt/openvsp/vsp",
      "/opt/OpenVSP/vsp",
    ].filter(Boolean) as string[];

    let vspExe: string | null = null;
    for (const p of vspPaths) {
      if (existsSync(p)) {
        vspExe = p;
        break;
      }
    }

    if (!vspExe) {
      console.error("Could not find OpenVSP executable for GUI");
      process.exit(1);
    }

    console.log(`Launching OpenVSP GUI with ${outputPath}...`);

    // Set up environment for OpenVSP
    const localLib = join(homedir(), ".local", "lib");
    const ldPath = process.env.LD_LIBRARY_PATH
      ? `${localLib}:${process.env.LD_LIBRARY_PATH}`
      : localLib;

    // Launch GUI (detached)
    const proc = spawn(vspExe, [outputPath], {
      cwd: homedir(),
      stdio: "ignore",
      detached: true,
      env: {
        ...process.env,
        LD_LIBRARY_PATH: ldPath,
        FLTK_BACKEND: "x11",
        XDG_SESSION_TYPE: "x11",
      },
    });

    proc.unref();

    console.log("✓ OpenVSP GUI launched successfully!");
    console.log(`Model saved at: ${outputPath}`);

  } catch (error) {
    console.error("Error:", error);
    process.exit(1);
  }
}

main();