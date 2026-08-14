import { describe, expect, test } from "bun:test";
import {
	cycleSettingOption,
	toggleSettingOption,
} from "../../tui/settings-options";

describe("editor settings options", () => {
	test("cycles timestamps → thinking → vim and wraps both ways", () => {
		expect(cycleSettingOption("timestamps", 1)).toBe("thinking");
		expect(cycleSettingOption("thinking", 1)).toBe("vim");
		expect(cycleSettingOption("vim", 1)).toBe("timestamps");
		expect(cycleSettingOption("timestamps", -1)).toBe("vim");
		expect(cycleSettingOption("vim", -1)).toBe("thinking");
	});

	test("toggles only the selected option, including the global vim flag", () => {
		const current = { timestamps: true, thinking: false, vim: false };
		expect(toggleSettingOption("vim", current)).toEqual({
			timestamps: true,
			thinking: false,
			vim: true,
		});
		expect(toggleSettingOption("timestamps", current)).toEqual({
			timestamps: false,
			thinking: false,
			vim: false,
		});
		expect(toggleSettingOption("thinking", current)).toEqual({
			timestamps: true,
			thinking: true,
			vim: false,
		});
	});
});
