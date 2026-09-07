import { planSu2Setup, activateSu2Setup } from "../integrations/cfd/su2/setup";

export interface SetupCliOptions {
	readonly executable?: string;
	readonly gmsh?: string;
	readonly apply?: string;
	readonly json?: boolean;
	readonly signal?: AbortSignal;
}
/** Preview is the default. Applying requires the digest printed by that preview. */
export async function runSetup(command: string | undefined, options: SetupCliOptions): Promise<{ applied: boolean }> {
	if (command !== "su2" || !options.executable) throw new Error("Usage: aerotui setup su2 --executable /path/to/SU2_CFD [--gmsh /path/to/gmsh] [--apply <reviewed-digest>] [--json]");
	const plan = await planSu2Setup({ executable: options.executable, gmshExecutable: options.gmsh, signal: options.signal });
	if (!options.apply) {
		if (options.json) { console.log(JSON.stringify(plan, null, 2)); return { applied: false }; }
		console.log(`Use an existing SU2 installation\n\nSU2: ${plan.solver.realPath}\nSHA-256: ${plan.solver.sha256}\nGmsh: ${plan.gmsh.realPath}\nSHA-256: ${plan.gmsh.sha256}`);
		console.log(`\nThis will run a private NACA 0012 setup check using SU2 ${plan.operation.solverVersion} and Gmsh ${plan.operation.gmshVersion}: one solver iteration, two threads, a two-minute deadline.`);
		console.log(`Activation: ${plan.destination}\nVerification diagnostics: ${plan.destination.replace(/active\.json$/, "check-*")}`);
		console.log("Downloads: none. Privileges: current user. Shell configuration: unchanged. The previous selection is retained if verification fails.");
		console.log("This checks that the programs work together. CFD accuracy and convergence require separate qualification.");
		console.log(`\nTo approve this exact plan, repeat the command with:\n  --apply ${plan.digest}`);
		return { applied: false };
	}
	const result = await activateSu2Setup(plan, { approvedDigest: options.apply, signal: options.signal,
		onProgress: options.json ? undefined : message => console.error(message) });
	if (options.json) console.log(JSON.stringify({ applied: true, ...result }, null, 2));
	else console.log(`Selected SU2: ${result.solver.realPath}\nSelected Gmsh: ${result.gmsh.realPath}\nSetup operation passed. CFD scientific qualification remains incomplete.`);
	return { applied: true };
}
