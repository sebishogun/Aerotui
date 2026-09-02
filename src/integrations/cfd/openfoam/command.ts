import type { CfdArgvRunner } from "../mesh/types";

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

export function createActivatedOpenFOAMRunner(
	run: CfdArgvRunner,
	activationScript: string,
): CfdArgvRunner {
	return (options) =>
		run({
			...options,
			args: createActivatedOpenFOAMCommand(activationScript, options.args),
		});
}
