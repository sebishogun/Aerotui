// Headless acceptance entrypoint, compiled with the production worker. No TUI.
import { MeshPreviewLoader } from "../../../integrations/cfd/mesh/preview-loader";

const loader = new MeshPreviewLoader();
try {
	const request = { path: process.argv[2], contextKey: "compiled-preview-fixture" };
	const cold = await loader.load(request);
	const warm = await loader.load({ ...request, expectedDigest: cold.mesh.inspection.digest });
	console.log(JSON.stringify({ cold: cold.cacheHit, warm: warm.cacheHit,
		digest: warm.mesh.inspection.digest, cells: warm.mesh.inspection.cellCount,
		edges: Array.from(warm.mesh.edges), positions: Array.from(warm.mesh.positions) }));
} finally { await loader.dispose(); }
