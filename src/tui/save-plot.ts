import {
	type RenderedBuffer,
	savePlotToProject,
} from "../visualization/plot-window";
import { setStatusMessage } from "./stores/appStore";

type PlotSaver = (buffer: RenderedBuffer, label: string) => Promise<string>;

export async function savePlotWithStatus(
	buffer: RenderedBuffer,
	label: string,
	save: PlotSaver = savePlotToProject,
): Promise<void> {
	try {
		const path = await save(buffer, label);
		setStatusMessage(`Saved graph → ${path}`);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		setStatusMessage(`Graph save failed: ${message}`);
	}
}
