/**
 * `aerotui doctor` — dependency / environment status report.
 *
 * Invoked from the single CLI entry point (src/cli/index.ts — also the
 * compiled-binary entry since the standalone duplicate was retired).
 */
import { detectAiBackends } from "../ai/providers/detect";
import { getDependencyReport } from "../integrations/deps/checker";

// Returns true iff all REQUIRED dependencies are present — the caller exits
// non-zero otherwise, so `aerotui doctor && <deploy>` gates on a healthy machine.
export async function runDoctor(json = false): Promise<boolean> {
	const report = getDependencyReport();
	const aiBackends = await detectAiBackends();

	if (json) {
		console.log(JSON.stringify({ ...report, aiBackends }, null, 2));
		return report.allRequiredInstalled;
	}

	const G = "\x1b[32m";
	const R = "\x1b[31m";
	const Y = "\x1b[33m";
	const D = "\x1b[2m";
	const X = "\x1b[0m";

	const rows = Object.values(report.dependencies);
	const mark = (d: (typeof rows)[number]) =>
		d.installed ? `${G}✓${X}` : d.required ? `${R}✗${X}` : `${Y}–${X}`;
	const line = (d: (typeof rows)[number]) => {
		const ver = d.installed && d.version ? ` ${D}(${d.version})${X}` : "";
		const tag = d.required ? "required" : "optional";
		console.log(
			`  ${mark(d)} ${d.displayName.padEnd(20)} ${D}${tag.padEnd(8)}${X} ${d.description}${ver}`,
		);
	};

	console.log(
		`\nAeroTUI environment — ${report.platform.os}/${report.platform.arch}${report.platform.distro ? ` · ${report.platform.distro}` : ""}\n`,
	);
	console.log("Runtime:");
	rows.filter((d) => d.category === "runtime").forEach(line);

	const optional = rows.filter((d) => d.category === "optional");
	if (optional.length) {
		console.log("\nOptional:");
		optional.forEach(line);
	}

	const build = rows.filter((d) => d.category === "build");
	if (build.length) {
		console.log("\nBuild (to compile OpenVSP / its Python API):");
		build.forEach(line);
	}

	console.log("\nAI backends (local, for the Chat tab / agent):");
	for (const b of aiBackends) {
		const m = b.available ? `${G}✓${X}` : `${Y}–${X}`;
		const note = b.available
			? `${D}running at ${b.url}${X}`
			: `${D}not running${X}`;
		console.log(`  ${m} ${b.name.padEnd(20)} ${note}`);
	}
	if (!aiBackends.some((b) => b.available)) {
		console.log(
			`  ${D}Start one to use the local agent — e.g. \`ollama serve\` or a llama.cpp server.${X}`,
		);
	}

	console.log("");
	if (report.allRequiredInstalled) {
		console.log(`${G}✓ All required dependencies present.${X}`);
	} else {
		console.log(
			`${R}✗ Missing required: ${report.missingRequired.map((d) => d.displayName).join(", ")}${X}`,
		);
	}

	if (report.missing.length) {
		const hints: Record<string, string> = {
			xfoil: "XFOIL       — AUR `xfoil`  /  `apt install xfoil`",
			openvsp: "OpenVSP     — https://openvsp.org/download.php",
			openvspPythonApi:
				"OpenVSP API — `pip install openvsp` (must match the OpenVSP version)",
			python: "Python 3    — install via your package manager or mise",
		};
		console.log(`\n${D}Install hints:${X}`);
		for (const d of report.missing) {
			if (hints[d.name]) console.log(`  ${hints[d.name]}`);
		}
	}

	// NeuralFoil ML engine — one-command install into a managed venv.
	const { neuralFoilPython, verifyNeuralFoilImport } = await import(
		"../integrations/neuralfoil/installer"
	);
	const nfPy = neuralFoilPython();
	console.log(`\n${D}NeuralFoil ML engine:${X}`);
	if (nfPy && verifyNeuralFoilImport()) {
		console.log(`  ${G}✓${X} installed (${nfPy})`);
	} else if (nfPy) {
		console.log(`  ${R}✗${X} venv present but \`import neuralfoil\` fails — reinstall:`);
		console.log("    `aerotui neuralfoil install`");
	} else {
		console.log(`  ${Y}–${X} not installed — analysis uses the analytical thin-airfoil estimate`);
		console.log("    Install for high-fidelity results: `aerotui neuralfoil install`");
	}
	return report.allRequiredInstalled;
}
