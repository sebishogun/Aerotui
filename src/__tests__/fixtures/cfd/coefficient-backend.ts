/** Test-only preload: exercises the real CLI/MCP with controlled solver evidence. */
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CfdBackend, CfdCapabilityReport } from "../../../integrations/cfd/backend";
import { clearCfdBackendsForTests, registerCfdBackend } from "../../../integrations/cfd/registry";
import { createCfdResult } from "../../../integrations/cfd/types";
import { CfdError } from "../../../integrations/cfd/errors";
import { cfdFixture } from "../../mcp/cfd-fixture";

const home = process.env.AEROTUI_HOME ?? "";
if (!home || !home.includes("aerotui-cfd-coefficients-")) throw new Error("CFD fixture requires an isolated test home");
const controlPath = join(home, "control.json"), eventsPath = join(home, "events.jsonl");
async function control(): Promise<{ mode: "completed" | "unconverged" | "wait" | "unsupported" | "unsupported-later" | "verbose" | "partial" | "failure" }> {
	return JSON.parse(await readFile(controlPath, "utf8"));
}
function backend(id: "openfoam" | "su2"): CfdBackend {
	let probeMode = "completed";
	return {
		id, displayName: id,
		async probe() {
			const mode = (await control()).mode; probeMode = mode;
			return { backend: id, detected: true, available: true, support: mode === "unsupported" ? "diagnostic-only" : "qualified",
				unsupportedReasons: mode === "unsupported" ? ["No qualification for this fixture runtime"] : [],
				platform: "linux", architecture: "x64", distributionFamily: id === "su2" ? "su2" : "foundation", version: "test",
				executablePaths: {}, solverFamilies: [], turbulenceModels: [], transitionModels: [], meshUtilities: [], fieldConverters: [],
				testedVersionRange: "test", supportManifestRevision: "fixture" } satisfies CfdCapabilityReport;
		},
		validate(request) {
			const unsupported = probeMode === "unsupported-later" && request.reynolds > 1e6;
			return { supported: !unsupported, reasons: unsupported ? ["No qualification for later Reynolds number"] : [] };
		},
		async prepare(request) { return { backend: id, request, caseDir: home, preparedAt: new Date().toISOString() }; },
		async execute({ request }) {
			const { mode } = await control();
			await appendFile(eventsPath, JSON.stringify({ event: "started", backend: id, alpha: request.alpha }) + "\n");
			if (mode === "wait" && !request.signal.aborted) {
				await new Promise<void>(resolve => request.signal.addEventListener("abort", () => resolve(), { once: true }));
			}
			const base = cfdFixture();
			await appendFile(eventsPath, JSON.stringify({ event: "settled", backend: id, aborted: request.signal.aborted }) + "\n");
			if (mode === "failure") throw new CfdError("timeout", "測\t\\".repeat(10000), { backend: id, retryable: true });
			return createCfdResult({ ...base, backend: id, requestId: request.id, status: mode === "partial" && request.alpha === 1 ? "failed" : base.status, support: id === "su2" ? "qualified" : "diagnostic-only",
				convergence: mode === "verbose" ? { ...base.convergence, state: "unconverged", reasons: ["測\\\"".repeat(600), "\t".repeat(2000)] } : mode === "unconverged" ? { ...base.convergence, state: "unconverged", reasons: ["forces not settled"] } : base.convergence,
				provenance: { ...base.provenance, backend: id, geometryDigest: request.geometry.digest,
					conditions: { alpha: request.alpha, reynolds: request.reynolds, mach: request.mach } } });
		},
	};
}
clearCfdBackendsForTests();
registerCfdBackend(backend("openfoam"));
registerCfdBackend(backend("su2"));

if (process.argv.includes("--fixture-mcp")) {
	const { startMcpServer } = await import("../../../mcp/server");
	await startMcpServer();
}
