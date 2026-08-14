/**
 * Settings-overlay toggle options — pure toggle/cycle helpers (unit-tested).
 *
 * "timestamps"/"thinking" are chat display options; "vim" is the GLOBAL editor
 * vim mode (chat composer + note editors). All three share the overlay's
 * j/k-cycle + Space-toggle pattern, so they live in one option list.
 */

export type SettingOption = "timestamps" | "thinking" | "vim";

const SETTING_OPTIONS: SettingOption[] = ["timestamps", "thinking", "vim"];

export interface SettingToggles {
	timestamps: boolean;
	thinking: boolean;
	vim: boolean;
}

export function cycleSettingOption(
	current: SettingOption,
	direction: number,
): SettingOption {
	const index = SETTING_OPTIONS.indexOf(current);
	return SETTING_OPTIONS[
		(index + Math.sign(direction) + SETTING_OPTIONS.length) %
			SETTING_OPTIONS.length
	];
}

export function toggleSettingOption(
	option: SettingOption,
	current: SettingToggles,
): SettingToggles {
	switch (option) {
		case "vim":
			return { ...current, vim: !current.vim };
		case "timestamps":
			return { ...current, timestamps: !current.timestamps };
		default:
			return { ...current, thinking: !current.thinking };
	}
}
