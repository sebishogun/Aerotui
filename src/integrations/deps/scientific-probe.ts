import { constants } from "node:fs";
import { mkdtemp, open, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { CommandPathEvidence } from "../../core/paths";
import { hasExplicitViscousFailure } from "../../analysis/xfoil/parsers";
import { findScientificExecutable, type ScientificExecutableId } from "../scientific-executable";
import { runCommandTreeArgv, type RunCommandTreeArgvOptions, type RunCommandTreeResult } from "../process-runner";
import { createDependencyObservation, type DependencyCheck, type DependencyState } from "./report";
import type { DependencyProbe } from "./collector";

export interface ScientificDependencyProbeOptions {
	readonly select?: (id: ScientificExecutableId, signal: AbortSignal) => Promise<CommandPathEvidence>;
	readonly run?: (options: RunCommandTreeArgvOptions) => Promise<RunCommandTreeResult>;
}

const XFOIL_INPUT = ["PLOP", "G", "", "NACA 0012", "PANE", "OPER", "VISC 1000000", "MACH 0", "ITER 100", "PACC", "probe.pol", "", "ALFA 2", "PACC", "", "QUIT", ""].join("\n");

// Unit cube: E=1000, nu=0.3, axial force=1 over area=1. Expected axial
// displacement is 0.001, with Poisson contractions of 0.0003 at y/z=1.
// C3D8 numbering and *NODE PRINT follow the CalculiX solver manual.
const CALCULIX_INPUT = `*HEADING
AeroTUI unit cube setup check
*NODE
1,0,0,0
2,1,0,0
3,1,1,0
4,0,1,0
5,0,0,1
6,1,0,1
7,1,1,1
8,0,1,1
*ELEMENT,TYPE=C3D8,ELSET=BLOCK
1,1,2,3,4,5,6,7,8
*MATERIAL,NAME=ELASTIC
*ELASTIC
1000,0.3
*SOLID SECTION,ELSET=BLOCK,MATERIAL=ELASTIC
*NSET,NSET=TIP
2,3,6,7
*BOUNDARY
1,1,3
2,2,3
3,3,3
4,1,1
4,3,3
5,1,2
6,2,2
8,1,1
*STEP
*STATIC
*CLOAD
2,1,0.25
3,1,0.25
6,1,0.25
7,1,0.25
*NODE PRINT,NSET=TIP
U
*NODE FILE
U
*EL FILE
S
*END STEP
`;

function environmentKey(): string {
	return createHash("sha256").update(JSON.stringify([process.cwd(), Object.entries(process.env).sort(([a], [b]) => a.localeCompare(b))])).digest("hex");
}
async function fileIdentity(path: string): Promise<string | null> {
	try { const info = await stat(path, { bigint: true }); return info.isFile() ? [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(":") : null; }
	catch { return null; }
}
async function readOutput(path: string): Promise<string> {
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
	try {
		const info = await file.stat();
		if (!info.isFile() || info.size > 64 * 1024) throw new Error("Invalid owned output file");
		const buffer = Buffer.alloc(64 * 1024 + 1);
		const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
		if (bytesRead > 64 * 1024) throw new Error("Owned output exceeded limit");
		return buffer.subarray(0, bytesRead).toString("utf8");
	} finally { await file.close(); }
}

function validXfoil(text: string, output: string): boolean {
	if (hasExplicitViscousFailure(output)) return false;
	// The general sweep parser deduplicates alpha values for plotting. This
	// owned one-point check must reject duplicates and malformed numeric tokens.
	const headers = [...text.matchAll(/^\s*alpha\s+CL\s+CD\s+CDp\s+CM\s+Top_Xtr\s+Bot_Xtr(?:\s+Top_Itr\s+Bot_Itr)?\s*$/gim)];
	if (headers.length !== 1) return false;
	const rows = text.slice(headers[0].index! + headers[0][0].length).split(/\r?\n/)
		.map(line => line.trim()).filter(line => line && !/^[-\s]+$/.test(line));
	if (rows.length !== 1) return false;
	const values = rows[0].split(/\s+/).map(Number);
	return values.length === headers[0][0].trim().split(/\s+/).length && values.every(Number.isFinite) && Math.abs(values[0] - 2) < 1e-6
		&& values[2] > 0 && values[5] >= 0 && values[5] <= 1 && values[6] >= 0 && values[6] <= 1;
}

function validCalculix(text: string): boolean {
	const headers = [...text.matchAll(/displacements\s+\(vx,vy,vz\)\s+for set TIP and time\s+([^\s]+)/g)];
	if (headers.length !== 1 || Number(headers[0][1]) !== 1) return false;
	const expected = new Map([[2, [0.001, 0, 0]], [3, [0.001, -0.0003, 0]], [6, [0.001, 0, -0.0003]], [7, [0.001, -0.0003, -0.0003]]]);
	const rows = text.slice(headers[0].index! + headers[0][0].length).trim().split(/\r?\n/).filter(line => line.trim());
	if (rows.length !== expected.size) return false;
	const seen = new Set<number>();
	for (const row of rows) {
		const values = row.trim().split(/\s+/).map(Number);
		const match = expected.get(values[0]);
		if (values.length !== 4 || !match || seen.has(values[0]) || !values.every(Number.isFinite)) return false;
		if (match.some((value, i) => Math.abs(value - values[i + 1]) > 1e-8)) return false;
		seen.add(values[0]);
	}
	return true;
}

export function createScientificDependencyProbe(options: ScientificDependencyProbeOptions = {}): DependencyProbe {
	const select = options.select ?? findScientificExecutable;
	const run = options.run ?? runCommandTreeArgv;
	return async (id, context) => {
		if (id !== "xfoil" && id !== "calculix") throw new TypeError("Not a scientific executable dependency");
		if (context.mode !== "detect" && context.mode !== "verify") throw new TypeError("Unknown dependency probe mode");
		const checks: DependencyCheck[] = [];
		let path: string | undefined;
		const observed = (state: DependencyState, reason: string, version?: string) => createDependencyObservation({ id, state, reason, path, version, checks, checkedAt: new Date().toISOString() });
		if (context.signal.aborted) return observed("not-checked", "Scientific setup check cancelled");
		const environment = environmentKey();
		const found = await select(id, context.signal);
		if (context.signal.aborted || environment !== environmentKey()) return observed("not-checked", "Scientific setup changed or check was cancelled");
		if (found.state !== "found") return observed(found.state, found.reason);
		path = found.path;
		checks.push({ name: "analysis executable", level: "detection", outcome: "passed", detail: "Executable selected using the analysis integration's search order" });
		if (context.mode === "detect") return observed("detected", "Executable found; numerical verification has not run");
		const identity = await fileIdentity(path);
		if (!identity) return observed("not-checked", "Selected executable identity could not be inspected");
		const current = async (): Promise<boolean> => {
			const selected = await select(id, context.signal);
			return selected.state === "found" && selected.path === path && identity === await fileIdentity(path!)
				&& environment === environmentKey() && !context.signal.aborted;
		};
		const directory = await mkdtemp(join(tmpdir(), `aerotui-${id}-check-`));
		try {
			if (id === "calculix") await writeFile(join(directory, "probe.inp"), CALCULIX_INPUT, { mode: 0o600, flag: "wx" });
			const result = await run({ args: id === "xfoil" ? [path] : [path, "-i", "probe"], cwd: directory,
				signal: context.signal, timeout: 15_000, maxOutputBytes: 256 * 1024, killGraceMs: 150, stdin: "ignore",
				...(id === "xfoil" ? { input: XFOIL_INPUT, env: { ...process.env, DISPLAY: undefined, WAYLAND_DISPLAY: undefined, GFORTRAN_UNBUFFERED_ALL: "1" } } : {}),
			});
			if (result.cancelled || result.timedOut || result.spawnFailed || result.outputLimitExceeded || result.inputFailed || !await current()) return observed("not-checked", "Scientific verification was interrupted or the selected setup changed");
			let valid = false;
			if (result.success) {
				try {
					const contents = await readOutput(join(directory, id === "xfoil" ? "probe.pol" : "probe.dat"));
					valid = id === "xfoil" ? validXfoil(contents, result.stdout + result.stderr) : validCalculix(contents);
				} catch { /* Missing, unsafe or malformed output cannot prove operation. */ }
			}
			if (!await current()) return observed("not-checked", "Scientific setup changed during output validation");
			checks.push({ name: id === "xfoil" ? "owned viscous airfoil point" : "owned elastic cube", level: "operation", outcome: valid ? "passed" : "failed", detail: valid ? "Requested numerical output passed the owned check" : "Owned numerical output was missing, invalid or did not match the request" });
			const version = result.stdout.match(id === "xfoil" ? /XFOIL\s+Version\s+(\d+\.\d+(?:\.\d+)?)/i : /CalculiX\s+Version\s+(\d+\.\d+(?:\.\d+)?)/i)?.[1];
			return observed(valid ? "operational" : "broken", valid ? "Owned calculation passed; validation of student models remains separate" : "Selected executable failed the owned numerical check; inspect setup or calculation diagnostics", version);
		} finally { await rm(directory, { recursive: true, force: true }); }
	};
}
