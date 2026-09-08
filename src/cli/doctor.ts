/** CLI presentation of the shared asynchronous dependency report. */
import { DEPENDENCY_CATALOG, FEATURE_CATALOG, type DependencyId } from "../integrations/deps/catalog";
import { getEnvironmentDependencyReport, type EnvironmentReportOptions } from "../integrations/deps/host-probe";

export async function runDoctor(json = false, options: EnvironmentReportOptions = {}): Promise<boolean> {
	const report = await getEnvironmentDependencyReport(options);
	if (json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(`AeroTUI environment — ${report.platform.os}/${report.platform.architecture}`);
		console.log(`Check: ${report.collection.mode}; collection: ${report.collection.status}`);
		console.log(`Selected features: ${report.selectedFeatures.map(id => FEATURE_CATALOG[id].displayName).join(", ")}`);
		console.log("");
		const focused = options.features?.length ? new Set(report.selectedFeatures.flatMap(id => FEATURE_CATALOG[id].requirements.flat())) : null;
		for (const [id, descriptor] of Object.entries(DEPENDENCY_CATALOG)) {
			if (focused ? !focused.has(id as DependencyId) : descriptor.scope === "route") continue;
			const dependency = report.dependencies[id as DependencyId];
			console.log(`${descriptor.displayName}: ${dependency.state.replaceAll("-", " ")}${dependency.version ? ` (${dependency.version})` : ""}`);
			if (dependency.reason) console.log(`  ${dependency.reason}`);
			if (dependency.qualification) console.log(`  Scientific support: ${dependency.qualification.status}`);
		}
		console.log("");
		console.log(report.ready ? "Selected features are ready." : "Selected features are not yet verified as ready; see the checks above.");
		if (report.collection.status !== "completed") console.log("Collection did not finish; retry the check before relying on missing evidence.");
		if (!options.verify) console.log("For functional verification: aerotui doctor --feature <feature> --verify (for example: neuralfoil, xfoil, openfoam).");
		if (report.selectedFeatures.includes("core")) console.log("Core readiness covers browsing, design and analytical estimates; optional engines have separate checks.");
	}
	return report.ready && report.collection.status === "completed";
}
