import { planSu2Setup, activateSu2Setup } from "../integrations/cfd/su2/setup";
import { planOpenFOAMSetup, activateOpenFOAMSetup } from "../integrations/cfd/openfoam/setup";

export interface SetupCliOptions {
	readonly bashrc?: string;
	readonly executable?: string;
	readonly gmsh?: string;
	readonly apply?: string;
	readonly json?: boolean;
	readonly signal?: AbortSignal;
}
/** Preview is the default. Applying requires the digest printed by that preview. */
export async function runSetup(command: string | undefined, options: SetupCliOptions): Promise<{ applied: boolean }> {
	if (command === "openfoam") {
		if (!options.bashrc) throw new Error("Usage: aerotui setup openfoam --bashrc /path/to/OpenFOAM-13/etc/bashrc [--executable /path/to/foamRun] [--gmsh /path/to/gmsh] [--apply <reviewed-digest>] [--json]");
		const plan = await planOpenFOAMSetup({ activationScript: options.bashrc, executable: options.executable, gmshExecutable: options.gmsh, signal: options.signal });
		if (!options.apply) {
			if (options.json) console.log(JSON.stringify(plan, null, 2));
			else {
				console.log(`Use an existing Foundation 13 installation\n\nActivation: ${plan.activation.realPath}\nSHA-256: ${plan.activation.sha256}`);
				for (const [name, tool] of Object.entries(plan.tools)) console.log(`${name}: ${tool.realPath}\nSHA-256: ${tool.sha256}`);
				console.log(`\nThis will source the selected activation script, check Foundation 13 and Gmsh 4.15.2, mesh an airfoil, solve one step and verify pressure/velocity export. Deadline: two minutes.\nSelection: ${plan.destination}`);
				console.log("Downloads: none. Privileges: current user. Shell profiles are preserved. A failed or cancelled check preserves the previous selection. Scientific qualification requires separate evidence.");
				console.log(`\nTo approve this exact plan, repeat the command with:\n  --apply ${plan.digest}`);
			}
			return { applied: false };
		}
		const active = await activateOpenFOAMSetup(plan, { approvedDigest: options.apply, signal: options.signal, onProgress: options.json ? undefined : message => console.error(message) });
		if (options.json) console.log(JSON.stringify({ applied: true, ...active }, null, 2));
		else console.log(`Selected OpenFOAM: ${active.activation.realPath}\nSelected Gmsh: ${active.tools.gmsh.realPath}\nModel and field-export checks passed. CFD scientific qualification remains incomplete.`);
		return { applied: true };
	}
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
