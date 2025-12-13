/**
 * Settings Overlay Component
 * Allows users to configure analysis settings (Re, alpha range, engine, viscous mode)
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, createSignal } from "solid-js";
import type { EngineType } from "../../core/types";
import {
	closeSettings,
	setAlphaRange,
	setEngine,
	setMach,
	setNcrit,
	setPolarDisplaySetting,
	setReynolds,
	setViscousMode,
	state,
} from "../stores/appStore";

// =============================================================================
// Constants
// =============================================================================

const RE_PRESETS = [
	{ label: "50k (MAV/Small Drone)", value: 50000 },
	{ label: "100k (Drone/Model)", value: 100000 },
	{ label: "200k (UAS)", value: 200000 },
	{ label: "500k (Glider/UAV)", value: 500000 },
	{ label: "1M (GA)", value: 1000000 },
	{ label: "3M (Light Aircraft)", value: 3000000 },
	{ label: "6M (Transport)", value: 6000000 },
	{ label: "9M (Jet)", value: 9000000 },
];

const ENGINE_OPTIONS: { label: string; value: EngineType }[] = [
	{ label: "Auto (fastest for task)", value: "auto" },
	{ label: "NeuralFoil (ML, fast)", value: "neuralfoil" },
	{ label: "XFOIL (high-fidelity)", value: "xfoil" },
];

type SettingSection =
	| "reynolds"
	| "alpha"
	| "engine"
	| "viscous"
	| "mach"
	| "ncrit"
	| "display";

const SECTIONS: SettingSection[] = [
	"reynolds",
	"alpha",
	"engine",
	"viscous",
	"mach",
	"ncrit",
	"display",
];

// =============================================================================
// Settings Overlay Component
// =============================================================================

export function SettingsOverlay() {
	const settings = () => state.analysisSettings;
	const displaySettings = () => state.polarDisplaySettings;

	// Current section and item selection
	const [activeSection, setActiveSection] =
		createSignal<SettingSection>("reynolds");
	const [reIdx, setReIdx] = createSignal(
		RE_PRESETS.findIndex((p) => p.value === settings().Re) ?? 4,
	);
	const [engineIdx, setEngineIdx] = createSignal(
		ENGINE_OPTIONS.findIndex((e) => e.value === settings().engine) ?? 0,
	);

	// Local alpha values for editing
	const [alphaMin, setAlphaMin] = createSignal(settings().alphaMin);
	const [alphaMax, setAlphaMax] = createSignal(settings().alphaMax);
	const [alphaStep, setAlphaStep] = createSignal(settings().alphaStep);
	const [alphaField, setAlphaField] = createSignal<"min" | "max" | "step">(
		"min",
	);

	// Local mach and ncrit
	const [mach, setMachLocal] = createSignal(settings().Mach);
	const [ncrit, setNcritLocal] = createSignal(settings().Ncrit);

	// Display options selection
	const [displayOption, setDisplayOption] = createSignal<
		"confidence" | "transition" | "cdp"
	>("confidence");

	// Keyboard handling - returns true to consume the event when settings is open
	useKeyboard((key) => {
		// Only handle keys when settings overlay is open
		if (!state.settingsOpen) return false;

		const section = activeSection();
		const sectionIdx = SECTIONS.indexOf(section);

		switch (key.name) {
			case "escape":
				closeSettings();
				return true;

			case "return":
				// Apply and close
				applySettings();
				closeSettings();
				return true;

			case "tab":
				// Move to next section
				if (key.shift) {
					setActiveSection(SECTIONS[Math.max(sectionIdx - 1, 0)]);
				} else {
					setActiveSection(
						SECTIONS[Math.min(sectionIdx + 1, SECTIONS.length - 1)],
					);
				}
				return true;

			case "j":
			case "down":
				handleDown(section);
				return true;

			case "k":
			case "up":
				handleUp(section);
				return true;

			case "h":
			case "left":
				handleLeft(section);
				return true;

			case "l":
			case "right":
				handleRight(section);
				return true;

			case "q":
				closeSettings();
				return true;

			case "space":
				// Toggle for viscous and display sections
				if (section === "viscous") {
					toggleViscous();
				} else if (section === "display") {
					toggleDisplayOption();
				}
				return true;

			default:
				// Consume all other keys when overlay is open to prevent passthrough
				return true;
		}
	});

	function toggleDisplayOption() {
		const option = displayOption();
		switch (option) {
			case "confidence":
				setPolarDisplaySetting(
					"showConfidence",
					!displaySettings().showConfidence,
				);
				break;
			case "transition":
				setPolarDisplaySetting(
					"showTransition",
					!displaySettings().showTransition,
				);
				break;
			case "cdp":
				setPolarDisplaySetting("showCDp", !displaySettings().showCDp);
				break;
		}
	}

	function handleDown(section: SettingSection) {
		switch (section) {
			case "reynolds":
				setReIdx((prev) => Math.min(prev + 1, RE_PRESETS.length - 1));
				break;
			case "alpha": {
				// j/k adjusts the value of the selected field
				const field = alphaField();
				if (field === "min") setAlphaMin((prev) => prev - 1);
				else if (field === "max") setAlphaMax((prev) => prev - 1);
				else setAlphaStep((prev) => Math.max(0.1, prev - 0.5));
				break;
			}
			case "engine":
				setEngineIdx((prev) => Math.min(prev + 1, ENGINE_OPTIONS.length - 1));
				break;
			case "viscous":
				// Toggle
				break;
			case "mach":
				setMachLocal((prev) => Math.max(0, prev - 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.max(1, prev - 1));
				break;
			case "display":
				setDisplayOption((prev) =>
					prev === "confidence"
						? "transition"
						: prev === "transition"
							? "cdp"
							: "cdp",
				);
				break;
		}
	}

	function handleUp(section: SettingSection) {
		switch (section) {
			case "reynolds":
				setReIdx((prev) => Math.max(prev - 1, 0));
				break;
			case "alpha": {
				// j/k adjusts the value of the selected field
				const field = alphaField();
				if (field === "min") setAlphaMin((prev) => prev + 1);
				else if (field === "max") setAlphaMax((prev) => prev + 1);
				else setAlphaStep((prev) => Math.min(5, prev + 0.5));
				break;
			}
			case "engine":
				setEngineIdx((prev) => Math.max(prev - 1, 0));
				break;
			case "viscous":
				// Toggle
				break;
			case "mach":
				setMachLocal((prev) => Math.min(0.9, prev + 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.min(14, prev + 1));
				break;
			case "display":
				setDisplayOption((prev) =>
					prev === "cdp"
						? "transition"
						: prev === "transition"
							? "confidence"
							: "confidence",
				);
				break;
		}
	}

	function handleLeft(section: SettingSection) {
		switch (section) {
			case "alpha":
				// h/l switches between fields (min ← max ← step)
				setAlphaField((prev) =>
					prev === "step" ? "max" : prev === "max" ? "min" : "min",
				);
				break;
			case "mach":
				setMachLocal((prev) => Math.max(0, prev - 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.max(1, prev - 1));
				break;
		}
	}

	function handleRight(section: SettingSection) {
		switch (section) {
			case "alpha":
				// h/l switches between fields (min → max → step)
				setAlphaField((prev) =>
					prev === "min" ? "max" : prev === "max" ? "step" : "step",
				);
				break;
			case "mach":
				setMachLocal((prev) => Math.min(0.9, prev + 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.min(14, prev + 1));
				break;
		}
	}

	function applySettings() {
		setReynolds(RE_PRESETS[reIdx()].value);
		setEngine(ENGINE_OPTIONS[engineIdx()].value);
		setAlphaRange(alphaMin(), alphaMax(), alphaStep());
		setMach(mach());
		setNcrit(ncrit());
		// Viscous is applied immediately via toggle
	}

	function toggleViscous() {
		setViscousMode(!settings().viscous);
	}

	if (!state.settingsOpen) return null;

	// Note: activeSection() is called directly in JSX for reactivity
	return (
		<box
			position="absolute"
			top={3}
			left="15%"
			width="70%"
			height="80%"
			zIndex={200}
			border
			borderColor="#ffff00"
			backgroundColor="#0a0a1a"
			flexDirection="column"
		>
			{/* Header */}
			<box
				height={3}
				borderColor="#333333"
				border={["bottom"]}
				paddingLeft={2}
				paddingRight={2}
				flexDirection="row"
				alignItems="center"
			>
				<text fg="#ffff00" attributes={TextAttributes.BOLD}>
					Analysis Settings
				</text>
				<box flexGrow={1} />
				<text fg="#666666">
					Tab: switch section | Enter: apply | Esc: cancel
				</text>
			</box>

			{/* Content */}
			<box flexDirection="row" flexGrow={1} padding={1}>
				{/* Left: Section navigation */}
				<box
					width={22}
					borderColor="#333333"
					border={["right"]}
					flexDirection="column"
					paddingRight={1}
				>
					<For each={SECTIONS}>
						{(sec) => (
							<box height={2} paddingLeft={1}>
								<text
									fg={activeSection() === sec ? "#ffff00" : "#888888"}
									attributes={
										activeSection() === sec ? TextAttributes.BOLD : undefined
									}
								>
									{activeSection() === sec ? "> " : "  "}
									{sec === "reynolds" && "Reynolds Number"}
									{sec === "alpha" && "Alpha Range"}
									{sec === "engine" && "Analysis Engine"}
									{sec === "viscous" && "Viscous Mode"}
									{sec === "mach" && "Mach Number"}
									{sec === "ncrit" && "N-crit"}
									{sec === "display" && "Display Settings"}
								</text>
							</box>
						)}
					</For>
				</box>

				{/* Right: Section content */}
				<box flexGrow={1} paddingLeft={2} flexDirection="column">
					{/* Reynolds Number */}
					{activeSection() === "reynolds" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Reynolds Number Presets
							</text>
							<text fg="#666666" height={2}>
								Use j/k to select, Enter to apply
							</text>
							<For each={RE_PRESETS}>
								{(preset, idx) => (
									<box height={2}>
										<text fg={idx() === reIdx() ? "#00ff00" : "#cccccc"}>
											{idx() === reIdx() ? "[*] " : "[ ] "}
											{preset.label}
										</text>
									</box>
								)}
							</For>
						</box>
					)}

					{/* Alpha Range */}
					{activeSection() === "alpha" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Alpha Range for Polar Sweep
							</text>
							<text fg="#666666" height={2}>
								Use h/l to select field, j/k to adjust value
							</text>
							<box height={2}>
								<text fg={alphaField() === "min" ? "#00ff00" : "#cccccc"}>
									{alphaField() === "min" ? "> " : "  "}
									Min Alpha: {alphaMin().toFixed(1)}
								</text>
							</box>
							<box height={2}>
								<text fg={alphaField() === "max" ? "#00ff00" : "#cccccc"}>
									{alphaField() === "max" ? "> " : "  "}
									Max Alpha: {alphaMax().toFixed(1)}
								</text>
							</box>
							<box height={2}>
								<text fg={alphaField() === "step" ? "#00ff00" : "#cccccc"}>
									{alphaField() === "step" ? "> " : "  "}
									Step: {alphaStep().toFixed(1)}
								</text>
							</box>
						</box>
					)}

					{/* Engine Selection */}
					{activeSection() === "engine" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Analysis Engine
							</text>
							<text fg="#666666" height={2}>
								Use j/k to select engine
							</text>
							<For each={ENGINE_OPTIONS}>
								{(engine, idx) => (
									<box height={2}>
										<text fg={idx() === engineIdx() ? "#00ff00" : "#cccccc"}>
											{idx() === engineIdx() ? "[*] " : "[ ] "}
											{engine.label}
										</text>
									</box>
								)}
							</For>
						</box>
					)}

					{/* Viscous Mode */}
					{activeSection() === "viscous" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Viscous Analysis Mode
							</text>
							<text fg="#666666" height={2}>
								Press Enter or Space to toggle
							</text>
							<box height={2}>
								<text fg={settings().viscous ? "#00ff00" : "#ff6666"}>
									Viscous:{" "}
									{settings().viscous ? "ON (includes drag)" : "OFF (inviscid)"}
								</text>
							</box>
							<text fg="#666666" height={3}>
								Viscous mode includes boundary layer effects and drag
								prediction. Inviscid mode is faster but only computes lift.
							</text>
						</box>
					)}

					{/* Mach Number */}
					{activeSection() === "mach" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Mach Number
							</text>
							<text fg="#666666" height={2}>
								Use h/l or j/k to adjust (0.01 increments)
							</text>
							<box height={2}>
								<text fg="#00ff00">Mach: {mach().toFixed(2)}</text>
							</box>
							<text fg="#666666" height={3}>
								Compressibility correction (Prandtl-Glauert). Valid range: 0.0 -
								0.7 (subsonic)
							</text>
						</box>
					)}

					{/* N-crit */}
					{activeSection() === "ncrit" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Transition N-factor (Ncrit)
							</text>
							<text fg="#666666" height={2}>
								Use h/l or j/k to adjust
							</text>
							<box height={2}>
								<text fg="#00ff00">Ncrit: {ncrit()}</text>
							</box>
							<text fg="#666666" height={4}>
								Controls laminar-turbulent transition prediction. Lower values =
								earlier transition (more turbulent). Typical: 9 (clean tunnel),
								5-7 (free flight)
							</text>
						</box>
					)}

					{/* Display Settings */}
					{activeSection() === "display" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Polar Display Settings
							</text>
							<text fg="#666666" height={2}>
								Use j/k to select, Space to toggle
							</text>
							<box height={2}>
								<text
									fg={
										displayOption() === "confidence"
											? "#ffffff"
											: displaySettings().showConfidence
												? "#00ff00"
												: "#888888"
									}
								>
									{displayOption() === "confidence" ? "> " : "  "}[
									{displaySettings().showConfidence ? "x" : " "}] Show
									Confidence Intervals
								</text>
							</box>
							<box height={2}>
								<text
									fg={
										displayOption() === "transition"
											? "#ffffff"
											: displaySettings().showTransition
												? "#00ff00"
												: "#888888"
									}
								>
									{displayOption() === "transition" ? "> " : "  "}[
									{displaySettings().showTransition ? "x" : " "}] Show
									Transition Points
								</text>
							</box>
							<box height={2}>
								<text
									fg={
										displayOption() === "cdp"
											? "#ffffff"
											: displaySettings().showCDp
												? "#00ff00"
												: "#888888"
									}
								>
									{displayOption() === "cdp" ? "> " : "  "}[
									{displaySettings().showCDp ? "x" : " "}] Show Pressure Drag
									(CDp)
								</text>
							</box>
							<box height={1} />
							<text fg="#666666" height={3}>
								These settings control what additional data is shown on polar
								plots and analysis results.
							</text>
						</box>
					)}
				</box>
			</box>

			{/* Footer */}
			<box
				height={2}
				borderColor="#333333"
				border={["top"]}
				paddingLeft={2}
				flexDirection="row"
				alignItems="center"
			>
				<text fg="#888888">
					Current: Re={settings().Re.toExponential(0)} | Engine=
					{settings().engine} | Viscous={settings().viscous ? "on" : "off"}
				</text>
			</box>
		</box>
	);
}
