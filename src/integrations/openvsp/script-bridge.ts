/**
 * VSPScript Bridge
 *
 * Provides VSP functionality via vspscript when Python API is unavailable.
 * This is a fallback that generates and executes AngelScript files.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
import type { VSPModel, VSPGeomInfo, WingGeomParams, FuselageGeomParams } from "./types";

// =============================================================================
// Script Templates
// =============================================================================

const SCRIPT_HEADER = `//==== AeroTUI Generated Script ====//

//==== Helper: Set wing section parameters using correct API ====//
void SetWingSectionParams( string wid, double span, double rootChord, double tipChord, double sweep, double dihedral )
{
    string xss = GetXSecSurf( wid, 0 );
    string xs = GetXSec( xss, 1 );  // Section 1 is the main wing section

    SetParmVal( GetXSecParm( xs, "Span" ), span );
    SetParmVal( GetXSecParm( xs, "Root_Chord" ), rootChord );
    SetParmVal( GetXSecParm( xs, "Tip_Chord" ), tipChord );
    SetParmVal( GetXSecParm( xs, "Sweep" ), sweep );
    SetParmVal( GetXSecParm( xs, "Dihedral" ), dihedral );
}

void main()
{
`;

const SCRIPT_FOOTER = `
    Update();

    //==== Check For API Errors ====//
    while ( GetNumTotalErrors() > 0 )
    {
        ErrorObj err = PopLastError();
        Print( "VSP Error: " + err.GetErrorString() );
    }
}
`;

// =============================================================================
// Script Generator
// =============================================================================

export class VSPScriptBridge {
	private vspscriptPath: string;
	private tempDir: string;

	constructor() {
		// Find vspscript
		const which = spawnSync("which", ["vspscript"], { encoding: "utf-8" });
		this.vspscriptPath = which.status === 0 ? which.stdout.trim() : "";
		this.tempDir = join(tmpdir(), "aerotui-vsp-scripts");

		if (!existsSync(this.tempDir)) {
			mkdirSync(this.tempDir, { recursive: true });
		}
	}

	/**
	 * Check if vspscript is available
	 */
	isAvailable(): boolean {
		return this.vspscriptPath !== "" && existsSync(this.vspscriptPath);
	}

	/**
	 * Execute a script and return output
	 */
	private async executeScript(script: string, timeout = 60000): Promise<{ success: boolean; output: string; error?: string }> {
		if (!this.isAvailable()) {
			return { success: false, output: "", error: "vspscript not found" };
		}

		const scriptPath = join(this.tempDir, `script_${Date.now()}.vspscript`);
		writeFileSync(scriptPath, script);

		return new Promise((resolve) => {
			// vspscript links libvsp/libcminpack at runtime — keep ~/.local/lib on
			// the loader path (matches the Python bridge's LD_LIBRARY_PATH).
			const localLib = `${process.env.HOME}/.local/lib`;
			const proc = spawn(this.vspscriptPath, ["-script", scriptPath], {
				timeout,
				stdio: ["pipe", "pipe", "pipe"],
				env: {
					...process.env,
					LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH
						? `${localLib}:${process.env.LD_LIBRARY_PATH}`
						: localLib,
				},
			});

			let stdout = "";
			let stderr = "";

			proc.stdout?.on("data", (data) => {
				stdout += data.toString();
			});

			proc.stderr?.on("data", (data) => {
				stderr += data.toString();
			});

			proc.on("close", (code) => {
				// Clean up script file
			try {
					unlinkSync(scriptPath);
				} catch {
					/* temp script cleanup is best-effort — won't affect results */
				}

				// vspscript returns various exit codes even on success
				// Check output for success indicators rather than just exit code
				const outputLower = stdout.toLowerCase();
				const hasSuccess = outputLower.includes("created") ||
				                   outputLower.includes("saved") ||
				                   outputLower.includes("exported") ||
				                   outputLower.includes("successfully");
				const hasError = outputLower.includes("error:") ||
				                 outputLower.includes("failed") ||
				                 stderr.toLowerCase().includes("error");

				if (code === 0 || (hasSuccess && !hasError)) {
					resolve({ success: true, output: stdout });
				} else {
					resolve({ success: false, output: stdout, error: stderr || `Exit code: ${code}` });
				}
			});

			proc.on("error", (err) => {
				resolve({ success: false, output: "", error: err.message });
			});
		});
	}

	/**
	 * Generate script to create a wing
	 */
	generateWingScript(params: WingGeomParams, outputPath?: string): string {
		const name = params.name || "Wing";
		const saveCmd = outputPath ? `WriteVSPFile( "${outputPath}", SET_ALL );` : "";

		return `${SCRIPT_HEADER}
    //==== Add Wing ====//
    string wid = AddGeom( "WING", "" );
    SetGeomName( wid, "${name}" );

    //==== Set Wing Parameters ====//
    SetWingSectionParams( wid, ${params.span / 2}, ${params.rootChord}, ${params.tipChord}, ${params.sweep || 0}, ${params.dihedral || 0} );

    ${saveCmd}

    Print( "Wing created: ${name} (span=${params.span}m)" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a fuselage
	 */
	generateFuselageScript(params: FuselageGeomParams, outputPath?: string): string {
		const name = params.name || "Fuselage";
		const saveCmd = outputPath ? `WriteVSPFile( "${outputPath}", SET_ALL );` : "";

		return `${SCRIPT_HEADER}
    //==== Add Fuselage ====//
    string fid = AddGeom( "FUSELAGE", "" );
    SetGeomName( fid, "${name}" );

    //==== Set Fuselage Parameters ====//
    SetParmVal( fid, "Length", "Design", ${params.length} );

    ${saveCmd}

    Print( "Fuselage created: ${name} (length=${params.length}m)" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a simple glider
	 */
	generateGliderScript(outputPath?: string): string {
		const saveCmd = outputPath ? `WriteVSPFile( "${outputPath}", SET_ALL );` : "";

		return `${SCRIPT_HEADER}
    //==== Create Simple Glider ====//
    Print( "Creating Simple Glider..." );

    //==== Add Fuselage ====//
    string fid = AddGeom( "FUSELAGE", "" );
    SetGeomName( fid, "Fuselage" );
    SetParmVal( fid, "Length", "Design", 8.0 );

    //==== Add Main Wing (high aspect ratio) ====//
    string wid = AddGeom( "WING", "" );
    SetGeomName( wid, "MainWing" );
    SetWingSectionParams( wid, 7.5, 1.5, 0.8, 0.0, 3.0 );
    SetParmVal( wid, "X_Rel_Location", "XForm", 2.5 );
    SetParmVal( wid, "Z_Rel_Location", "XForm", 0.3 );

    //==== Add Horizontal Tail ====//
    string htid = AddGeom( "WING", "" );
    SetGeomName( htid, "HorizontalTail" );
    SetWingSectionParams( htid, 1.5, 0.8, 0.5, 0.0, 0.0 );
    SetParmVal( htid, "X_Rel_Location", "XForm", 7.0 );
    SetParmVal( htid, "Z_Rel_Location", "XForm", 0.5 );

    //==== Add Vertical Tail ====//
    string vtid = AddGeom( "WING", "" );
    SetGeomName( vtid, "VerticalTail" );
    SetParmVal( vtid, "Sym_Planar_Flag", "Sym", 0 );  // Disable symmetry for vertical tail
    SetWingSectionParams( vtid, 1.5, 0.8, 0.4, 0.0, 0.0 );
    SetParmVal( vtid, "X_Rel_Rotation", "XForm", 90.0 );  // Rotate to vertical
    SetParmVal( vtid, "X_Rel_Location", "XForm", 7.0 );
    SetParmVal( vtid, "Z_Rel_Location", "XForm", 0.5 );

    ${saveCmd}

    Print( "Simple Glider created successfully!" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a GA aircraft (Cessna-style)
	 */
	generateGAScript(outputPath?: string): string {
		const saveCmd = outputPath ? `WriteVSPFile( "${outputPath}", SET_ALL );` : "";

		return `${SCRIPT_HEADER}
    //==== Create GA Aircraft (Cessna-style) ====//
    Print( "Creating GA Aircraft..." );

    //==== Add Fuselage ====//
    string fid = AddGeom( "FUSELAGE", "" );
    SetGeomName( fid, "Fuselage" );
    SetParmVal( fid, "Length", "Design", 8.5 );

    //==== Add Main Wing (High Wing) ====//
    string wid = AddGeom( "WING", "" );
    SetGeomName( wid, "MainWing" );
    SetWingSectionParams( wid, 5.5, 1.6, 1.2, 2.0, 1.5 );
    SetParmVal( wid, "X_Rel_Location", "XForm", 2.0 );
    SetParmVal( wid, "Z_Rel_Location", "XForm", 1.0 );

    //==== Add Horizontal Stabilizer ====//
    string htid = AddGeom( "WING", "" );
    SetGeomName( htid, "HorizontalStab" );
    SetWingSectionParams( htid, 1.75, 1.0, 0.6, 0.0, 0.0 );
    SetParmVal( htid, "X_Rel_Location", "XForm", 7.2 );
    SetParmVal( htid, "Z_Rel_Location", "XForm", 0.3 );

    //==== Add Vertical Stabilizer ====//
    string vtid = AddGeom( "WING", "" );
    SetGeomName( vtid, "VerticalStab" );
    SetParmVal( vtid, "Sym_Planar_Flag", "Sym", 0 );  // Disable symmetry
    SetWingSectionParams( vtid, 1.8, 1.2, 0.5, 0.0, 0.0 );
    SetParmVal( vtid, "X_Rel_Rotation", "XForm", 90.0 );
    SetParmVal( vtid, "X_Rel_Location", "XForm", 7.0 );
    SetParmVal( vtid, "Z_Rel_Location", "XForm", 0.3 );

    ${saveCmd}

    Print( "GA Aircraft created successfully!" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a UAV
	 */
	generateUAVScript(outputPath?: string): string {
		const saveCmd = outputPath ? `WriteVSPFile( "${outputPath}", SET_ALL );` : "";

		return `${SCRIPT_HEADER}
    //==== Create UAV ====//
    Print( "Creating UAV..." );

    //==== Add Fuselage ====//
    string fid = AddGeom( "FUSELAGE", "" );
    SetGeomName( fid, "Fuselage" );
    SetParmVal( fid, "Length", "Design", 2.0 );

    //==== Add Main Wing ====//
    string wid = AddGeom( "WING", "" );
    SetGeomName( wid, "MainWing" );
    SetWingSectionParams( wid, 1.5, 0.4, 0.25, 0.0, 5.0 );
    SetParmVal( wid, "X_Rel_Location", "XForm", 0.6 );
    SetParmVal( wid, "Z_Rel_Location", "XForm", 0.1 );

    //==== Add V-Tail Left ====//
    string vt1 = AddGeom( "WING", "" );
    SetGeomName( vt1, "VTail_Left" );
    SetParmVal( vt1, "Sym_Planar_Flag", "Sym", 0 );  // Disable symmetry for V-tail
    SetWingSectionParams( vt1, 0.5, 0.3, 0.15, 0.0, 0.0 );
    SetParmVal( vt1, "X_Rel_Rotation", "XForm", 45.0 );  // Angled up-left
    SetParmVal( vt1, "X_Rel_Location", "XForm", 1.7 );
    SetParmVal( vt1, "Z_Rel_Location", "XForm", 0.1 );

    //==== Add V-Tail Right ====//
    string vt2 = AddGeom( "WING", "" );
    SetGeomName( vt2, "VTail_Right" );
    SetParmVal( vt2, "Sym_Planar_Flag", "Sym", 0 );  // Disable symmetry
    SetWingSectionParams( vt2, 0.5, 0.3, 0.15, 0.0, 0.0 );
    SetParmVal( vt2, "X_Rel_Rotation", "XForm", -45.0 );  // Angled up-right
    SetParmVal( vt2, "X_Rel_Location", "XForm", 1.7 );
    SetParmVal( vt2, "Z_Rel_Location", "XForm", 0.1 );

    ${saveCmd}

    Print( "UAV created successfully!" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to export model
	 */
	generateExportScript(inputPath: string, outputPath: string, format: string): string {
		let exportCmd = "";
		switch (format.toLowerCase()) {
			case "stl":
				exportCmd = `ExportFile( "${outputPath}", SET_ALL, EXPORT_STL );`;
				break;
			case "obj":
				exportCmd = `ExportFile( "${outputPath}", SET_ALL, EXPORT_OBJ );`;
				break;
			case "step":
				exportCmd = `ExportFile( "${outputPath}", SET_ALL, EXPORT_STEP );`;
				break;
			case "iges":
				exportCmd = `ExportFile( "${outputPath}", SET_ALL, EXPORT_IGES );`;
				break;
			default:
				exportCmd = `ExportFile( "${outputPath}", SET_ALL, EXPORT_STL );`;
		}

		return `${SCRIPT_HEADER}
    //==== Load Model ====//
    ReadVSPFile( "${inputPath}" );

    //==== Export ====//
    ${exportCmd}

    Print( "Exported to: ${outputPath}" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Create a wing using vspscript
	 */
	async createWing(params: WingGeomParams, outputPath?: string): Promise<{ success: boolean; output: string; error?: string }> {
		const script = this.generateWingScript(params, outputPath);
		return this.executeScript(script);
	}

	/**
	 * Create a fuselage using vspscript
	 */
	async createFuselage(params: FuselageGeomParams, outputPath?: string): Promise<{ success: boolean; output: string; error?: string }> {
		const script = this.generateFuselageScript(params, outputPath);
		return this.executeScript(script);
	}

	/**
	 * Create a demo model
	 */
	async createDemoModel(type: "glider" | "cessna" | "uav", outputPath?: string): Promise<{ success: boolean; output: string; error?: string }> {
		let script: string;
		switch (type) {
			case "glider":
				script = this.generateGliderScript(outputPath);
				break;
			case "cessna":
				script = this.generateGAScript(outputPath);
				break;
			case "uav":
				script = this.generateUAVScript(outputPath);
				break;
			default:
				return { success: false, output: "", error: `Unknown demo type: ${type}` };
		}
		return this.executeScript(script);
	}

	/**
	 * Export a model to different format
	 */
	async exportModel(inputPath: string, outputPath: string, format: string): Promise<{ success: boolean; output: string; error?: string }> {
		const script = this.generateExportScript(inputPath, outputPath, format);
		return this.executeScript(script);
	}
}

export default VSPScriptBridge;
