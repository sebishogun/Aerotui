/**
 * VSPScript Bridge
 *
 * Provides VSP functionality via vspscript when Python API is unavailable.
 * This is a fallback that generates and executes AngelScript files.
 */

import { constants } from "node:fs";
import { access, stat, open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { getVSPTempDir } from "./service";
import { runCommandTreeArgv, type RunCommandTreeResult } from "../process-runner";
import { scientificExecutableIdentity } from "../scientific-executable";
import { resolveCommandPathEvidenceAsync, type CommandPathEvidence } from "../../core/paths";
import type {
	FuselageGeomParams,
	VSPGeomInfo,
	VSPGeomType,
	VSPModel,
	WingGeomParams,
} from "./types";

// =============================================================================
// Script Templates
// =============================================================================

const SCRIPT_HEADER = `//==== AeroTUI Generated Script ====//

//==== Helper: Set wing section parameters using correct API ====//
void SetWingSectionParams( string wid, double span, double rootChord, double tipChord, double sweep, double dihedral )
{
    SetDriverGroup( wid, 1, SPAN_WSECT_DRIVER, ROOTC_WSECT_DRIVER, TIPC_WSECT_DRIVER );
    SetParmVal( wid, "Span", "XSec_1", span );
    SetParmVal( wid, "Root_Chord", "XSec_1", rootChord );
    SetParmVal( wid, "Tip_Chord", "XSec_1", tipChord );
    SetParmVal( wid, "Sweep", "XSec_1", sweep );
    SetParmVal( wid, "Dihedral", "XSec_1", dihedral );
}

int main()
{
`;

const SCRIPT_FOOTER = `
    Update();

    //==== Check For API Errors ====//
    int apiErrors = GetNumTotalErrors();
    while ( GetNumTotalErrors() > 0 )
    {
        ErrorObj err = PopLastError();
        Print( "VSP Error: " + err.GetErrorString() );
    }
    Print( "AEROTUI_SCRIPT_RESULT:{\\\"apiErrors\\\":" + apiErrors + "}" );
    return apiErrors == 0 ? 0 : 1;
}
`;

export const VSPScriptMetaMarker = "AEROTUI_META:";
export const VSPScriptResultMarker = "AEROTUI_SCRIPT_RESULT:";

export interface VSPScriptResult {
	success: boolean;
	output: string;
	error?: string;
	execution?: RunCommandTreeResult;
	stale?: boolean;
}

/** OpenVSP Print adds surrounding spaces. Repeated or malformed records fail. */
export function parseVspscriptResult(output: string): number | null {
	const records = output.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith(VSPScriptResultMarker));
	if (records.length !== 1) return null;
	try {
		const data: unknown = JSON.parse(records[0].slice(VSPScriptResultMarker.length));
		if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
		const errors = (data as Record<string, unknown>).apiErrors;
		return Object.keys(data).length === 1 && typeof errors === "number" && Number.isSafeInteger(errors) && errors >= 0 ? errors : null;
	} catch { return null; }
}

export interface VspscriptMetaRecord {
	geomId: string;
	name: string;
	type: VSPGeomType;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters must not reach an AngelScript literal
const AS_ESCAPE_RE = /[\\"\n\r\t\x00-\x1f\x7f]/g;

export function escapeAngelScriptString(value: string): string {
	return value.replace(AS_ESCAPE_RE, (character) => {
		switch (character) {
			case "\\":
				return "\\\\";
			case '"':
				return '\\"';
			case "\n":
				return "\\n";
			case "\r":
				return "\\r";
			case "\t":
				return "\\t";
			default:
				return "";
		}
	});
}

export function parseVspscriptMetaRecord(output: string): VspscriptMetaRecord | null {
	let payload: string | null = null;
	for (const raw of output.split("\n")) {
		const line = raw.trim();
		if (line.startsWith(VSPScriptMetaMarker)) {
			if (payload !== null) return null;
			payload = line.slice(VSPScriptMetaMarker.length);
		}
	}
	if (payload === null) return null;

	try {
		const parsed = JSON.parse(payload) as Record<string, unknown>;
		if (
			typeof parsed.geomId === "string" &&
			parsed.geomId.length > 0 &&
			typeof parsed.name === "string" &&
			parsed.name.length > 0 &&
			typeof parsed.type === "string" &&
			parsed.type === "WING"
		) {
			return {
				geomId: parsed.geomId,
				name: parsed.name,
				type: parsed.type as VSPGeomType,
			};
		}
	} catch {
		return null;
	}
	return null;
}

export function vspscriptWingModel(
	record: VspscriptMetaRecord,
	outputPath: string,
): VSPModel {
	const geometry: VSPGeomInfo = {
		id: record.geomId,
		name: record.name,
		type: record.type,
		children: [],
	};
	return {
		name: basename(outputPath).replace(/\.vsp3$/i, ""),
		filePath: outputPath,
		geometries: [geometry],
		modified: false,
	};
}

// =============================================================================
// Script Generator
// =============================================================================

export class VSPScriptBridge {
	/** Render-only snapshot; explicit refresh/execution always reselects. */
	private vspscriptPath: string | null = null;
	private explicitPath: string | undefined;
	private resolving: { key: string; shareable: boolean; promise: Promise<CommandPathEvidence> } | null = null;
	private selectionKey = "";
	private tempDir: string;

	constructor(opts: { vspscriptPath?: string } = {}) {
		// NEVER sync-probe here: constructing the bridge (VSPTab render path)
		// must spawn zero commands. An explicit path is a test seam and wins.
		this.explicitPath = opts.vspscriptPath;
		// Owner-private workspace (not /tmp/aerotui-vsp-scripts): a predictable
		// world-writable name let a pre-planted symlink redirect our script write
		// (CWE-59/CWE-377, round-1 finding).
		this.tempDir = getVSPTempDir();
	}

	/**
	 * Resolve vspscript lazily. Share concurrent uncancelled lookups, but never
	 * cache completed presence/absence across a setup refresh or execution.
	 */
	async resolveVspscript(signal?: AbortSignal): Promise<string | null> {
		const found = await this.resolveVspscriptEvidence(signal);
		return found.state === "found" ? found.path : null;
	}

	private environmentKey(): string {
		return JSON.stringify([process.cwd(), process.env.PATH, process.env.PATHEXT, this.explicitPath]);
	}

	async resolveVspscriptEvidence(signal?: AbortSignal): Promise<CommandPathEvidence> {
		const key = this.environmentKey();
		if (!signal && this.resolving?.shareable && this.resolving.key === key) return this.resolving.promise;
		const pending = { key, shareable: !signal, promise: Promise.resolve<CommandPathEvidence>({ state: "not-checked", reason: "Inspection pending" }) };
		pending.promise = (async () => {
			try {
				const found = await this.selectExecutable(signal);
				if (signal?.aborted || key !== this.environmentKey()) return { state: "not-checked", reason: "VSPScript setup changed or inspection was cancelled" } as const;
				if (this.resolving === pending) {
					this.vspscriptPath = found.state === "found" ? found.path : null;
					this.selectionKey = key;
				}
				return found;
			} finally { if (this.resolving === pending) this.resolving = null; }
		})();
		this.resolving = pending;
		return pending.promise;
	}

	private async selectExecutable(signal?: AbortSignal): Promise<CommandPathEvidence> {
		if (signal?.aborted) return { state: "not-checked", reason: "VSPScript inspection cancelled" };
		const found: CommandPathEvidence = this.explicitPath
			? { state: "found", path: resolve(this.explicitPath) }
			: await resolveCommandPathEvidenceAsync("vspscript", { signal });
		if (found.state !== "found") return found;
		try {
			if (!(await stat(found.path)).isFile()) return { state: "not-checked", reason: "VSPScript path is not a regular file" };
			await access(found.path, process.platform === "win32" ? constants.F_OK : constants.X_OK);
			return signal?.aborted ? { state: "not-checked", reason: "VSPScript inspection cancelled" } : found;
		} catch (error) {
			const missing = ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
			return { state: missing ? "missing" : "not-checked", reason: missing ? "vspscript not found" : "VSPScript executable could not be inspected" };
		}
	}

	/**
	 * Check if vspscript is available (resolved state). Sync by design — the
	 * TUI renders this; resolution itself happens async via resolveVspscript.
	 */
	isAvailable(): boolean {
		return this.vspscriptPath !== null && this.selectionKey === this.environmentKey();
	}

	/**
	 * Execute a generated script. Normal zero exit AND one explicit API result
	 * are required. Cancellation/timeout includes process-group cleanup.
	 */
	async executeScript(script: string, timeout = 60000, options: { signal?: AbortSignal; cwd?: string } = {}): Promise<VSPScriptResult> {
		if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 600_000) return { success: false, output: "", error: "Invalid VSPScript deadline" };
		const found = await this.resolveVspscriptEvidence(options.signal);
		if (found.state !== "found") return { success: false, output: "", error: found.reason };
		const vspscriptPath = found.path;
		const identity = await scientificExecutableIdentity(vspscriptPath);
		if (!identity || options.signal?.aborted) return { success: false, output: "", error: "VSPScript setup changed or execution was cancelled" };
		const scriptPath = join(this.tempDir, `script_${randomUUID()}.vspscript`);
		let ownsScript = false;
		try {
			const file = await open(scriptPath, "wx", 0o600);
			ownsScript = true;
			try { await file.writeFile(script); } finally { await file.close(); }
			// vspscript links libvsp/libcminpack at runtime — keep ~/.local/lib on
			// the loader path (matches the Python bridge's LD_LIBRARY_PATH).
			const localLib = join(homedir(), ".local", "lib");
			const execution = await runCommandTreeArgv({
				args: [vspscriptPath, "-script", scriptPath], timeout, signal: options.signal, cwd: options.cwd,
				stdin: "ignore", killGraceMs: 150, maxOutputBytes: 1024 * 1024,
				env: {
					...process.env,
					LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH
						? `${localLib}:${process.env.LD_LIBRARY_PATH}`
						: localLib,
				},
			});

			const output = execution.stdout;
			if (execution.cancelled || execution.timedOut || execution.outputLimitExceeded || execution.spawnFailed) return { success: false, output, execution, error: execution.error };
			const selected = await this.resolveVspscript(options.signal);
			if (selected !== vspscriptPath || identity !== await scientificExecutableIdentity(vspscriptPath) || options.signal?.aborted) {
				return { success: false, output, execution, stale: true, error: "VSPScript setup changed during execution; check setup again" };
			}
			const apiErrors = parseVspscriptResult(output);
			if (!execution.success) return { success: false, output, execution, error: apiErrors !== null && apiErrors > 0
				? `VSPScript reported ${apiErrors} API error(s); inspect the script output` : execution.error };
			if (apiErrors !== 0) return { success: false, output, execution, error: apiErrors === null
				? "VSPScript completion record was missing or malformed"
				: `VSPScript reported ${apiErrors} API error(s); inspect the script output` };
			return { success: true, output, execution };
		} catch (error) {
			return { success: false, output: "", error: `VSPScript execution failed: ${error instanceof Error ? error.message : String(error)}` };
		} finally {
			// Clean up the script file on EVERY path.
			try {
				if (ownsScript) await unlink(scriptPath);
			} catch {
				/* temp script cleanup is best-effort — won't affect results */
			}
		}
	}

	/**
	 * Generate script to create a wing
	 */
	generateWingScript(params: WingGeomParams, outputPath?: string): string {
		if (![params.span, params.rootChord, params.tipChord ?? params.rootChord].every(value => Number.isFinite(value) && value > 0)
			|| ![params.sweep ?? 0, params.dihedral ?? 0].every(Number.isFinite)) throw new TypeError("Wing dimensions must be positive and angles finite");
		const name = params.name || "Wing";
		const safeName = escapeAngelScriptString(name);
		const saveCmd = outputPath
			? `WriteVSPFile( "${escapeAngelScriptString(outputPath)}", SET_ALL );`
			: "";
		const metaPrefix = `${VSPScriptMetaMarker}{"geomId":"`;
		const metaSuffix = `","name":"${escapeAngelScriptString(name)}","type":"WING"}`;
		const metaCmd = outputPath
			? `    Print( "${escapeAngelScriptString(metaPrefix)}" + wid + "${escapeAngelScriptString(metaSuffix)}" );`
			: "";

		return `${SCRIPT_HEADER}
    //==== Add Wing ====//
    string wid = AddGeom( "WING", "" );
    SetGeomName( wid, "${safeName}" );

    //==== Set Wing Parameters ====//
    SetWingSectionParams( wid, ${params.span / 2}, ${params.rootChord}, ${params.tipChord ?? params.rootChord}, ${params.sweep ?? 0}, ${params.dihedral ?? 0} );

    Update();
    ${saveCmd}

    ${metaCmd}

    Print( "Wing created: ${safeName} (span=${params.span}m)" );
${SCRIPT_FOOTER}`;
	}

	/** Private doctor model: verify actual dimensions after saving and reloading. */
	generateSetupCheckScript(outputPath: string): string {
		const path = escapeAngelScriptString(outputPath);
		return `${SCRIPT_HEADER}
    string wid = AddGeom( "WING", "" );
    SetWingSectionParams( wid, 3.625, 1.5, 0.75, 2, 0 );
    Update();
    WriteVSPFile( "${path}", SET_ALL );
    ClearVSPModel();
    array<string>@ cleared = FindGeoms();
    if ( cleared.length() != 0 ) return 2;
    ReadVSPFile( "${path}" );
    array<string>@ geoms = FindGeoms();
    if ( geoms.length() != 1 ) return 2;
    if ( GetGeomTypeName(geoms[0]) != "Wing" ) return 2;
    if ( abs(GetParmVal(geoms[0], "TotalSpan", "WingGeom") - 7.25) > 0.000001 ) return 2;
    if ( abs(GetParmVal(geoms[0], "Root_Chord", "XSec_1") - 1.5) > 0.000001 ) return 2;
    if ( abs(GetParmVal(geoms[0], "Tip_Chord", "XSec_1") - 0.75) > 0.000001 ) return 2;
    Print( "AEROTUI_SCRIPT_GEOMETRY:save-reload-v1" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a fuselage
	 */
	generateFuselageScript(params: FuselageGeomParams, outputPath?: string): string {
		if (!Number.isFinite(params.length) || params.length <= 0) throw new TypeError("Fuselage length must be positive and finite");
		const name = params.name || "Fuselage";
		const saveCmd = outputPath ? `WriteVSPFile( "${escapeAngelScriptString(outputPath)}", SET_ALL );` : "";

		return `${SCRIPT_HEADER}
    //==== Add Fuselage ====//
    string fid = AddGeom( "FUSELAGE", "" );
    SetGeomName( fid, "${escapeAngelScriptString(name)}" );

    //==== Set Fuselage Parameters ====//
    SetParmVal( fid, "Length", "Design", ${params.length} );

    Update();
    ${saveCmd}

    Print( "Fuselage created: ${escapeAngelScriptString(name)} (length=${params.length}m)" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a simple glider
	 */
	generateGliderScript(outputPath?: string): string {
		const saveCmd = outputPath ? `WriteVSPFile( "${escapeAngelScriptString(outputPath)}", SET_ALL );` : "";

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

    Update();
    ${saveCmd}

    Print( "Simple Glider created successfully!" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a GA aircraft (Cessna-style)
	 */
	generateGAScript(outputPath?: string): string {
		const saveCmd = outputPath ? `WriteVSPFile( "${escapeAngelScriptString(outputPath)}", SET_ALL );` : "";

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

    Update();
    ${saveCmd}

    Print( "GA Aircraft created successfully!" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Generate script to create a UAV
	 */
	generateUAVScript(outputPath?: string): string {
		const saveCmd = outputPath ? `WriteVSPFile( "${escapeAngelScriptString(outputPath)}", SET_ALL );` : "";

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

    Update();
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
				exportCmd = `ExportFile( "${escapeAngelScriptString(outputPath)}", SET_ALL, EXPORT_STL );`;
				break;
			case "obj":
				exportCmd = `ExportFile( "${escapeAngelScriptString(outputPath)}", SET_ALL, EXPORT_OBJ );`;
				break;
			case "step":
				exportCmd = `ExportFile( "${escapeAngelScriptString(outputPath)}", SET_ALL, EXPORT_STEP );`;
				break;
			case "iges":
				exportCmd = `ExportFile( "${escapeAngelScriptString(outputPath)}", SET_ALL, EXPORT_IGES );`;
				break;
			default:
				throw new TypeError(`Unsupported VSPScript export format: ${format}`);
		}

		return `${SCRIPT_HEADER}
    //==== Load Model ====//
    ReadVSPFile( "${escapeAngelScriptString(inputPath)}" );

    //==== Export ====//
    ${exportCmd}

    Print( "Exported to: ${escapeAngelScriptString(outputPath)}" );
${SCRIPT_FOOTER}`;
	}

	/**
	 * Create a wing using vspscript
	 */
	async createWing(params: WingGeomParams, outputPath?: string): Promise<{ success: boolean; output: string; error?: string }> {
		const script = this.generateWingScript(params, outputPath);
		return this.executeScript(script);
	}

	async createWingWithModel(
		params: WingGeomParams,
		outputPath: string,
	): Promise<{
		success: boolean;
		output: string;
		error?: string;
		model?: VSPModel;
	}> {
		const result = await this.createWing(params, outputPath);
		if (!result.success) return result;

		const record = parseVspscriptMetaRecord(result.output);
		if (!record) {
			return {
				success: false,
				output: result.output,
				error: "vspscript created the wing but the metadata record was missing or malformed",
			};
		}
		return { ...result, model: vspscriptWingModel(record, outputPath) };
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
