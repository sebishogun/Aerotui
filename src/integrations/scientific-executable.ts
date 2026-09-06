import { existsSync } from "node:fs";
import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, resolve as absolutePath } from "node:path";
import { findExecutable, resolveCommandPathEvidenceAsync, type CommandPathEvidence } from "../core/paths";

export type ScientificExecutableId = "xfoil" | "calculix";

function candidates(id: ScientificExecutableId): string[] {
	if (id === "calculix") return process.platform === "win32" ? [] : ["/usr/bin/ccx", "/usr/local/bin/ccx"];
	return process.platform === "win32"
		? ["C:\\Program Files\\XFOIL\\xfoil.exe", "C:\\Program Files (x86)\\XFOIL\\xfoil.exe", "C:\\xfoil\\xfoil.exe", join(homedir(), "xfoil", "xfoil.exe"), join(homedir(), "Desktop", "xfoil.exe")]
		: ["/usr/bin/xfoil", "/usr/local/bin/xfoil", "/opt/xfoil/bin/xfoil", join(homedir(), ".local", "bin", "xfoil")];
}

/** Same preference order as the analysis integrations; construction-only sync twin. */
export function findScientificExecutableSync(id: ScientificExecutableId): string | null {
	if (id === "xfoil" && process.env.XFOIL_PATH) return process.env.XFOIL_PATH;
	if (id === "calculix") {
		for (const path of candidates(id)) if (existsSync(path)) return path;
		return null;
	}
	return findExecutable("xfoil", { posix: candidates(id), win32: candidates(id) });
}

async function inspect(path: string, signal?: AbortSignal): Promise<CommandPathEvidence> {
	if (signal?.aborted) return { state: "not-checked", reason: "Executable inspection cancelled" };
	try {
		const info = await stat(path);
		if (!info.isFile()) return { state: "not-checked", reason: "Selected executable path is not a regular file" };
		await access(path, process.platform === "win32" ? constants.F_OK : constants.X_OK);
		return signal?.aborted ? { state: "not-checked", reason: "Executable inspection cancelled" } : { state: "found", path };
	} catch (error) {
		const missing = error !== null && typeof error === "object" && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
		return { state: missing ? "missing" : "not-checked", reason: missing ? "Executable not found" : "Executable could not be inspected or executed" };
	}
}

/** No target executable runs during selection. An explicit XFOIL_PATH never falls back. */
export async function findScientificExecutable(id: ScientificExecutableId, signal?: AbortSignal, explicitPath?: string): Promise<CommandPathEvidence> {
	const override = explicitPath || (id === "xfoil" ? process.env.XFOIL_PATH : undefined);
	if (override) {
		if (isAbsolute(override) || override.includes("/") || (process.platform === "win32" && override.includes("\\"))) return inspect(absolutePath(override), signal);
		return resolveCommandPathEvidenceAsync(override, { signal });
	}
	let inconclusive: CommandPathEvidence | undefined;
	if (id === "xfoil") {
		const onPath = await resolveCommandPathEvidenceAsync("xfoil", { signal });
		if (onPath.state === "found" || signal?.aborted) return onPath;
		if (onPath.state === "not-checked") inconclusive = onPath;
	}
	for (const path of candidates(id)) {
		const found = await inspect(path, signal);
		if (found.state === "found" || signal?.aborted) return found;
		if (found.state === "not-checked") inconclusive ??= found;
	}
	if (id === "calculix") {
		const onPath = await resolveCommandPathEvidenceAsync("ccx", { signal });
		return onPath.state === "missing" ? inconclusive ?? onPath : onPath;
	}
	return inconclusive ?? { state: "missing", reason: "XFOIL not found on PATH or in standard installation locations" };
}

/** Identity for deciding whether a persistent process still matches its setup. */
export async function scientificExecutableIdentity(path: string): Promise<string | null> {
	const environment = (): string => JSON.stringify([process.cwd(), Object.entries(process.env).sort(([a], [b]) => a.localeCompare(b))]);
	const before = environment();
	try {
		const info = await stat(path, { bigint: true });
		if (!info.isFile() || before !== environment()) return null;
		return createHash("sha256").update(JSON.stringify([path, before, [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].map(String)])).digest("hex");
	} catch { return null; }
}
