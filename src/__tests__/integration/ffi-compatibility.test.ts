import { describe, expect, test } from "bun:test";
import { RGBA, ResourceContext, StyledText, TextBuffer } from "@opentui/core";
import { defineEnum, defineStruct } from "bun-ffi-structs";

// Keep the inferred input/output types checked when changing compilers. This
// dependency declares a compiler peer, and OpenTUI bundles its struct encoder.
const Kind = defineEnum({ ready: 1, failed: 2 } as const, "u8");
const RecordLayout = defineStruct([
	["kind", Kind],
	["count", "u32"],
	["value", "f64"],
]);

function rejectedInputs(): void {
	// @ts-expect-error unknown enum members must be rejected
	RecordLayout.pack({ kind: "missing", count: 1, value: 1.5 });
	// @ts-expect-error numeric fields must reject strings
	RecordLayout.pack({ kind: "ready", count: "1", value: 1.5 });
	// @ts-expect-error required fields must not become optional
	RecordLayout.pack({ kind: "ready", count: 1 });
}
void rejectedInputs;

describe("compiler and native FFI compatibility", () => {
	test("inferred enum and numeric fields preserve the C ABI layout", () => {
		const bytes = RecordLayout.pack({ kind: "ready", count: 0x12345678, value: 1.5 });
		// Independent little-endian C layout: u8 at 0, u32 at 4, f64 at 8.
		expect([...new Uint8Array(bytes)]).toEqual([
			1, 0, 0, 0, 0x78, 0x56, 0x34, 0x12, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f,
		]);
		const parsed = RecordLayout.unpack(bytes);
		const kind: "ready" | "failed" = parsed.kind;
		const value: number = parsed.value;
		expect(kind).toBe("ready");
		expect(value).toBe(1.5);
		expect(parsed.count).toBe(0x12345678);
	});

	test("native text buffers accept styled chunks and preserve highlight structs", () => {
		// Exercise the real native library without creating a terminal renderer.
		const owner = new ResourceContext({ objectCapacity: 64, renderCellsMax: 4096 });
		const buffer = TextBuffer.create("unicode", owner);
		try {
			buffer.setStyledText(new StyledText([
				{ __isChunk: true, text: "CFD α\n", fg: RGBA.fromHex("#00aaff"), attributes: 1 },
				{ __isChunk: true, text: "Ready", link: { url: "https://example.com/help" } },
			]));
			expect(buffer.getPlainText()).toBe("CFD α\nReady");
			expect(buffer.getLineCount()).toBe(2);
			buffer.clearAllHighlights();
			const highlight = { start: 0, end: 3, styleId: 0x1234, priority: 7, hlRef: 0x1234 };
			buffer.addHighlight(0, highlight);
			expect(buffer.getLineHighlights(0)).toEqual([highlight]);
			expect(buffer.getHighlightCount()).toBe(1);
			buffer.removeHighlightsByRef(highlight.hlRef);
			expect(buffer.getHighlightCount()).toBe(0);
			buffer.append("!");
			expect(buffer.getPlainText()).toBe("CFD α\nReady!");
		} finally {
			buffer.destroy();
			owner.destroy();
		}
	});
});
