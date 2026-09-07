/** Real native input/rendering probe, driven by smoke-terminal-protocol.py. */
import { createCliRenderer, InputRenderable, setRenderLibPath } from "@opentui/core";
import { TUI_RENDER_OPTIONS } from "../../../src/tui/renderer-options";

const [library, resultPath] = Bun.argv.slice(2);
if (!library || !resultPath) throw new Error("Expected native library and result paths");
setRenderLibPath(library);
// The probe owns shutdown ordering: read the input before freeing the renderer.
const renderer = await createCliRenderer({ ...TUI_RENDER_OPTIONS, exitSignals: [] });
const input = new InputRenderable(renderer, { id: "protocol-input", placeholder: "PROTOCOL_READY", width: 60 });
renderer.root.add(input);
input.focus();
const keys: { name: string; ctrl: boolean }[] = [];
let closing = false;
async function close(exitCode: number): Promise<void> {
	if (closing) return;
	closing = true;
	clearTimeout(deadline);
	const result = { value: input.value, keys, exitCode };
	renderer.destroy();
	await Bun.write(resultPath!, JSON.stringify(result));
	process.exit(exitCode);
}
const deadline = setTimeout(() => { void close(124); }, 15_000);
renderer.keyInput.on("keypress", key => {
	keys.push({ name: key.name, ctrl: key.ctrl });
	if (key.ctrl && key.name === "c") {
		key.preventDefault();
		void close(0);
	}
});
process.once("SIGTERM", () => { void close(143); });
process.once("SIGINT", () => { void close(130); });
process.once("SIGHUP", () => { void close(129); });
