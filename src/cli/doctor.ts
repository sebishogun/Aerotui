/** CLI presentation of the shared asynchronous dependency report. */
import { DEPENDENCY_CATALOG, FEATURE_CATALOG, type DependencyId } from "../integrations/deps/catalog";
import type { DependencyObservation } from "../integrations/deps/report";
import { getEnvironmentDependencyReport, type EnvironmentReportOptions } from "../integrations/deps/host-probe";

const CORE_SUMMARY_IDS: readonly DependencyId[] = ["python", "neuralfoil", "xfoil", "git"];

function statusGlyph(state: DependencyObservation["state"]): string {
	switch (state) {
		case "operational":
		case "detected":
			return "✓";
		case "missing":
		case "broken":
			return "✗";
		case "not-checked":
			return "·";
		default:
			return "!";
	}
}

function formatDependencyLines(id: DependencyId, dependency: DependencyObservation): string[] {
	const descriptor = DEPENDENCY_CATALOG[id];
	const lines = [
		`  ${statusGlyph(dependency.state)} ${descriptor.displayName}: ${dependency.state.replaceAll("-", " ")}${dependency.version ? ` (${dependency.version})` : ""}`,
	];
	if (dependency.reason) lines.push(`      ${dependency.reason}`);
	if (dependency.qualification) lines.push(`      Scientific support: ${dependency.qualification.status}`);
	return lines;
}

export interface DoctorDisplayOptions {
	readonly all?: boolean;
}

export async function runDoctor(
	json = false,
	options: EnvironmentReportOptions = {},
	display: DoctorDisplayOptions = {},
): Promise<boolean> {
	const report = await getEnvironmentDependencyReport(options);
	if (json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(`AeroTUI environment — ${report.platform.os}/${report.platform.architecture}`);
		console.log(`Check: ${report.collection.mode}; collection: ${report.collection.status}`);
		console.log(`Selected features: ${report.selectedFeatures.map(id => FEATURE_CATALOG[id].displayName).join(", ")}`);
		console.log("");
		const focused = options.features?.length ? new Set(report.selectedFeatures.flatMap(id => FEATURE_CATALOG[id].requirements.flat())) : null;
		if (focused) {
			for (const id of Object.keys(DEPENDENCY_CATALOG) as DependencyId[]) {
				if (!focused.has(id)) continue;
				for (const line of formatDependencyLines(id, report.dependencies[id])) console.log(line);
			}
		} else {
			console.log("Core & 2D Analysis:");
			const shown = new Set<DependencyId>();
			for (const id of CORE_SUMMARY_IDS) {
				shown.add(id);
				for (const line of formatDependencyLines(id, report.dependencies[id])) console.log(line);
			}
			const optionalIds = (Object.keys(DEPENDENCY_CATALOG) as DependencyId[]).filter(
				id => !shown.has(id) && DEPENDENCY_CATALOG[id].scope !== "route",
			);
			const visibleOptional = display.all
				? optionalIds
				: optionalIds.filter(id => report.dependencies[id].state !== "not-checked");
			const hiddenCount = optionalIds.length - visibleOptional.length;
			if (visibleOptional.length > 0 || hiddenCount > 0) {
				console.log("");
				console.log("Optional Solvers & Tools:");
				for (const id of visibleOptional) {
					for (const line of formatDependencyLines(id, report.dependencies[id])) console.log(line);
				}
				if (hiddenCount > 0) {
					console.log(`  · +${hiddenCount} unchecked optional providers/tools (run 'aerotui doctor --all' to list all)`);
				}
			}
		}
		console.log("");
		if (report.dependencies.neuralfoil.state === "missing") {
			console.log("Tip: run 'aerotui neuralfoil install' to enable the fast ML engine (~1 ms/point).");
		}
		if (report.dependencies.xfoil.state === "missing") {
			console.log("Tip: install XFOIL for viscous Cp and boundary-layer reference solves.");
		}
		console.log(report.ready ? "Selected features are ready." : "Selected features are not yet verified as ready; see the checks above.");
		if (report.collection.status !== "completed") console.log("Collection did not finish; retry the check before relying on missing evidence.");
		if (!options.verify) console.log("For functional verification: aerotui doctor --feature <feature> --verify (for example: neuralfoil, xfoil, openfoam).");
		if (report.selectedFeatures.includes("core")) console.log("Core readiness covers browsing, design and analytical estimates; optional engines have separate checks.");
	}
	return report.ready && report.collection.status === "completed";
}
