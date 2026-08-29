import { afterEach, describe, expect, test } from "bun:test";
import { savePlotWithStatus } from "../../tui/save-plot";
import { setStatusMessage, state } from "../../tui/stores/appStore";

const BUFFER = {
	data: new Uint8Array([0, 0, 0, 255]),
	width: 1,
	height: 1,
};

afterEach(() => setStatusMessage(null));

describe("savePlotWithStatus", () => {
	test("reports a successful save", async () => {
		await savePlotWithStatus(BUFFER, "plot", async () => "/tmp/plot.png");
		expect(state.statusMessage).toBe("Saved graph → /tmp/plot.png");
	});

	test("handles and reports a rejected save", async () => {
		await savePlotWithStatus(BUFFER, "plot", async () => {
			throw new Error("read-only filesystem");
		});
		expect(state.statusMessage).toBe("Graph save failed: read-only filesystem");
	});
});
