/** Compile the CLI/TUI with the same Solid renderer transform used in development. */
import solidPlugin from "@opentui/solid/bun-plugin";
import { parseArgs } from "node:util";
import { resolve } from "node:path";

const targets = ["bun-linux-x64", "bun-linux-arm64", "bun-windows-x64", "bun-darwin-x64", "bun-darwin-arm64"] as const;
const { values } = parseArgs({
	args: Bun.argv.slice(2),
	options: { target: { type: "string" }, outfile: { type: "string", default: "aerotui" } },
	strict: true,
	allowPositionals: false,
});
if (values.target !== undefined && !targets.some(target => target === values.target)) {
	throw new Error(`Unsupported release target: ${values.target}. Expected ${targets.join(", ")}`);
}
if (!values.outfile?.trim()) throw new Error("--outfile must name an executable");
const root = resolve(import.meta.dir, "..");
const result = await Bun.build({
	root,
	entrypoints: [resolve(root, "src/cli/index.ts")],
	target: "bun",
	plugins: [solidPlugin],
	minify: true,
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
	console.log(`Built ${resolve(values.outfile)} (${values.target ?? `${process.platform}/${process.arch}`})`);
}
