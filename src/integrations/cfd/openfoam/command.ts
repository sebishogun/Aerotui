import { lstat, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { CfdArgvRunner } from "../mesh/types";
import { CfdError } from "../errors";

const OPENFOAM_COMMAND_SCRIPT = `source "$1" >/dev/null 2>&1 || exit 127
shift
exec "$@"`;

export function createActivatedOpenFOAMCommand(
	activationScript: string,
	args: readonly string[],
	label = "aerotui-openfoam-command",
): string[] {
	return ["bash", "-c", OPENFOAM_COMMAND_SCRIPT, label, activationScript, ...args];
}
const compatiblePath = (path: string): boolean => /^[A-Za-z0-9_./+-]+$/.test(path);
interface OpenFOAMCasePath {
	readonly casePath: string;
	readonly cwd: string;
	readonly realCase: string;
	readonly aliased: boolean;
}
/** OpenFOAM rejects spaces before reading the case, even when argv is quoted.
 * Keep its actual cwd in the private safe parent and pass the linked case explicitly;
 * getcwd() resolves symlinks, so merely setting cwd to the link is insufficient. */
export async function withOpenFOAMCasePath<T>(
	caseDir: string,
	operation: (path: OpenFOAMCasePath) => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	if (signal?.aborted) throw new CfdError("cancellation", "OpenFOAM command was cancelled");
	const realCase = await realpath(caseDir);
	if (compatiblePath(resolve(caseDir)) && compatiblePath(realCase))
		return operation({ casePath: resolve(caseDir), cwd: resolve(caseDir), realCase, aliased: false });
	let parent: string | undefined;
	for (const candidate of [tmpdir(), ...(process.platform === "win32" ? [] : ["/tmp"])]) {
		try {
			const path = await realpath(candidate);
			let safe = compatiblePath(path);
			for (let ancestor = path; safe; ancestor = dirname(ancestor)) {
				const info = await lstat(ancestor);
				safe = info.isDirectory() && ((info.mode & 0o022) === 0 || (info.mode & 0o1000) !== 0);
				if (dirname(ancestor) === ancestor) break;
			}
			if (safe) {
				parent = path;
				break;
			}
		} catch {}
	}
	if (!parent) throw new CfdError("launch-failure", "No OpenFOAM-compatible temporary directory is available");
	const temporary = await mkdtemp(join(parent, "aerotui-openfoam-command-"));
	try {
		const alias = join(temporary, "case");
		await symlink(realCase, alias, "dir");
		if (signal?.aborted) throw new CfdError("cancellation", "OpenFOAM command was cancelled");
		return await operation({ casePath: alias, cwd: temporary, realCase, aliased: true });
	} finally {
		await rm(temporary, { recursive: true, force: true });
	}
}
export async function runOpenFOAMCommand(run: CfdArgvRunner, options: Parameters<CfdArgvRunner>[0]) {
	if (!options.cwd) return run(options);
	const caseDir = options.cwd;
	return withOpenFOAMCasePath(caseDir, async ({ casePath: alias, cwd, realCase, aliased }) => {
		if (!aliased) return run(options);
		const prefixes = [resolve(caseDir), realCase];
		const args = options.args.map((arg) => {
			for (const prefix of prefixes) {
				if (arg === prefix || arg === caseDir) return alias;
				if (arg.startsWith(`${prefix}${sep}`)) return join(alias, arg.slice(prefix.length + 1));
			}
			return arg;
		});
		if (!args.includes("-case")) args.push("-case", alias);
		if (options.signal?.aborted) throw new CfdError("cancellation", "OpenFOAM command was cancelled");
		return run({ ...options, args, cwd });
	}, options.signal);
}
export function createActivatedOpenFOAMRunner(run: CfdArgvRunner, activationScript: string): CfdArgvRunner {
	return (options) =>
		runOpenFOAMCommand(run, { ...options, args: createActivatedOpenFOAMCommand(activationScript, options.args) });
}
