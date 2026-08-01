/**
 * VSP session cleanup — a clean quit drops the working session model so unsaved
 * work resets on restart (a model you want to keep must be saved/exported).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { VSP_TEMP_MODEL_PATH, clearVspSessionModel } from "../../integrations/openvsp/service";

describe("clearVspSessionModel", () => {
	test("removes the working session model when present", () => {
		mkdirSync(dirname(VSP_TEMP_MODEL_PATH), { recursive: true });
		writeFileSync(VSP_TEMP_MODEL_PATH, "<vsp/>");
		expect(existsSync(VSP_TEMP_MODEL_PATH)).toBe(true);
		clearVspSessionModel();
		expect(existsSync(VSP_TEMP_MODEL_PATH)).toBe(false);
	});

	test("is a no-op (never throws) when there's nothing to clear", () => {
		clearVspSessionModel();
		expect(() => clearVspSessionModel()).not.toThrow();
		expect(existsSync(VSP_TEMP_MODEL_PATH)).toBe(false);
	});
});
