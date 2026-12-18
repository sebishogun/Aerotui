/** Compile the CLI/TUI with the same Solid renderer transform used in development. */
import solidPlugin from "@opentui/solid/bun-plugin";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { nativeBuildPlugin, prepareNative, recordEmbeddedLibraries, releaseTarget } from "./native-opentui";
import { collectBuildInputs } from "./release/build-inputs";
import { prepareWindowsVspaeroSupervisor } from "./windows/build-vspaero-supervisor";

const targets = ["bun-linux-x64", "bun-linux-arm64", "bun-windows-x64", "bun-darwin-x64", "bun-darwin-arm64"] as const;
const { values } = parseArgs({
	args: Bun.argv.slice(2),
	options: { target: { type: "string" }, outfile: { type: "string", default: "aerotui" }, "build-inputs": { type: "string" } },
	strict: true,
	allowPositionals: false,
});
if (values.target !== undefined && !targets.some(target => target === values.target)) {
	throw new Error(`Unsupported release target: ${values.target}. Expected ${targets.join(", ")}`);
}
if (!values.outfile?.trim()) throw new Error("--outfile must name an executable");
if (values["build-inputs"] !== undefined && (!values["build-inputs"].trim() || resolve(values["build-inputs"]) === resolve(values.outfile))) throw new Error("--build-inputs must name a separate inventory file");
const root = resolve(import.meta.dir, "..");
const preparation = new AbortController();
const stopPreparation = () => preparation.abort(new Error("Build cancelled"));
process.once("SIGINT", stopPreparation);
process.once("SIGTERM", stopPreparation);
process.once("SIGHUP", stopPreparation);
const resolvedTarget = releaseTarget(values.target);
const [nativeArtifacts, winVspaeroSupervisor] = await Promise.all([
	prepareNative(resolvedTarget, preparation.signal),
	resolvedTarget === "bun-windows-x64"
		? prepareWindowsVspaeroSupervisor(preparation.signal)
		: Promise.resolve(null),
]).finally(() => {
	process.removeListener("SIGINT", stopPreparation);
	process.removeListener("SIGTERM", stopPreparation);
	process.removeListener("SIGHUP", stopPreparation);
});
const native = nativeBuildPlugin(nativeArtifacts);
// Refuse stale hashes/imports instead of silently shipping an incomplete catalog.
const assetCheck = Bun.spawn([process.execPath, "run", resolve(root, "scripts/generate-runtime-assets.ts"), "--check"], { stdout: "inherit", stderr: "inherit" });
if (await assetCheck.exited !== 0) throw new Error("Runtime asset catalog is stale; run bun run assets:generate");
const result = await Bun.build({
	root,
	// Bun does not discover Worker entrypoints automatically. Keep this path in
	// sync with the compiled URL in MeshPreviewLoader.
	entrypoints: [resolve(root, "src/cli/index.ts"), resolve(root, "src/integrations/cfd/mesh/preview-worker.ts")],
	naming: { entry: "[name].[ext]" },
	target: "bun",
	plugins: [native.plugin, solidPlugin],
	define: {
		__AEROTUI_COMPILED__: "true",
		__AEROTUI_WIN32_VSPAERO_SUPERVISOR_B64__: winVspaeroSupervisor
			? JSON.stringify(winVspaeroSupervisor.bytes.toString("base64"))
			: "null",
		__AEROTUI_WIN32_VSPAERO_SUPERVISOR_SHA256__: winVspaeroSupervisor
			? JSON.stringify(winVspaeroSupervisor.sha256)
			: "null",
	},
	minify: true,
	metafile: !!values["build-inputs"],
	compile: {
		...(values.target ? { target: values.target as typeof targets[number] } : {}),
		outfile: resolve(values.outfile),
		// Preserve the existing distribution contract: caller bunfig preloads
		// must not make the executable depend on a source checkout at runtime.
		autoloadBunfig: false,
	},
});
if (!result.success) {
	for (const log of result.logs) console.error(log);
	process.exitCode = 1;
} else {
	native.verify();
	await recordEmbeddedLibraries(resolve(values.outfile), nativeArtifacts);
	if (values["build-inputs"]) {
		if (!result.metafile) throw new Error("Bun omitted the requested compiled input graph");
		// Diagnostic graph may contain local paths; only the normalized inventory
		// is suitable for release metadata. Preserve diagnostics on collection failure.
		await writeFile(`${resolve(values["build-inputs"])}.metafile.json`, JSON.stringify(result.metafile, null, 2), { flag: "wx", mode: 0o600 });
		const inventory = await collectBuildInputs({ root, metadataBase: process.cwd(), metafile: result.metafile,
			binary: await readFile(resolve(values.outfile)), target: releaseTarget(values.target), nativeLibraries: nativeArtifacts });
		await writeFile(resolve(values["build-inputs"]), `${JSON.stringify(inventory, null, 2)}\n`, { flag: "wx", mode: 0o600 });
	}
	console.log(`Built ${resolve(values.outfile)} (${values.target ?? `${process.platform}/${process.arch}`})`);
}
