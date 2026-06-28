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
	setClRange,
	setEngine,
	setMach,
	setNcrit,
	setPolarDisplaySetting,
	setReynolds,
	setSweepMode,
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
	{ label: "NeuralFoil (ML — needs Python bridge)", value: "neuralfoil" },
	{ label: "Analytical (thin-airfoil, instant)", value: "analytical" },
	{ label: "XFOIL (high-fidelity)", value: "xfoil" },
];

type SettingSection =
	| "reynolds"
	| "sweep"
	| "engine"
	| "viscous"
	| "mach"
	| "ncrit"
	| "display";

const SECTIONS: SettingSection[] = [
	"reynolds",
	"sweep",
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
	// Local CL values for editing
	const [clMin, setClMin] = createSignal(settings().clMin);
	const [clMax, setClMax] = createSignal(settings().clMax);
	const [clStep, setClStep] = createSignal(settings().clStep);
	// Sweep mode and field selection
	const [sweepMode, setSweepModeLocal] = createSignal(settings().sweepMode);
	const [sweepField, setSweepField] = createSignal<"mode" | "min" | "max" | "step">(
		"mode",
	);

	// Local mach and ncrit
	const [mach, setMachLocal] = createSignal(settings().Mach);
	const [ncrit, setNcritLocal] = createSignal(settings().Ncrit);

	// Display options selection
	const [displayOption, setDisplayOption] = createSignal<
		"confidence" | "transition" | "cdp"
	>("confidence");

	// Text input mode state
	const [isEditing, setIsEditing] = createSignal(false);
	const [editValue, setEditValue] = createSignal("");
	const [customRe, setCustomRe] = createSignal<number | null>(null);

	// Start edit mode for current section
	function startEdit() {
		const section = activeSection();
		let initialValue = "";
		switch (section) {
			case "reynolds":
				initialValue = customRe() !== null ? String(customRe()) : String(RE_PRESETS[reIdx()].value);
				break;
			case "sweep": {
				const field = sweepField();
				const mode = sweepMode();
				if (field === "min") initialValue = mode === "alpha" ? String(alphaMin()) : String(clMin());
				else if (field === "max") initialValue = mode === "alpha" ? String(alphaMax()) : String(clMax());
				else if (field === "step") initialValue = mode === "alpha" ? String(alphaStep()) : String(clStep());
				break;
			}
			case "mach":
				initialValue = String(mach());
				break;
			case "ncrit":
				initialValue = String(ncrit());
				break;
		}
		setEditValue(initialValue);
		setIsEditing(true);
	}

	// Apply edit value
	function applyEdit() {
		const section = activeSection();
		const value = parseFloat(editValue());
		if (isNaN(value)) {
			setIsEditing(false);
			return;
		}

		switch (section) {
			case "reynolds":
				// Clamp to valid range
				const re = Math.max(10000, Math.min(20000000, value));
				setCustomRe(re);
				// Set reIdx to -1 to indicate custom value
				setReIdx(-1);
				break;
			case "sweep": {
				const field = sweepField();
				const mode = sweepMode();
				if (field === "min") {
					if (mode === "alpha") setAlphaMin(Math.max(-30, Math.min(30, value)));
					else setClMin(Math.max(-2, Math.min(3, value)));
				} else if (field === "max") {
					if (mode === "alpha") setAlphaMax(Math.max(-30, Math.min(30, value)));
					else setClMax(Math.max(-2, Math.min(3, value)));
				} else if (field === "step") {
					if (mode === "alpha") setAlphaStep(Math.max(0.1, Math.min(10, value)));
					else setClStep(Math.max(0.01, Math.min(1, value)));
				}
				break;
			}
			case "mach":
				setMachLocal(Math.max(0, Math.min(0.99, value)));
				break;
			case "ncrit":
				setNcritLocal(Math.max(1, Math.min(14, Math.round(value))));
				break;
		}
		setIsEditing(false);
	}

	// Keyboard handling - returns true to consume the event when settings is open
	useKeyboard((key) => {
		// Only handle keys when settings overlay is open
		if (!state.settingsOpen) return false;

		// Handle text input mode
		if (isEditing()) {
			if (key.name === "escape") {
				setIsEditing(false);
				return true;
			}
			if (key.name === "return") {
				applyEdit();
				return true;
			}
			if (key.name === "backspace") {
				setEditValue((prev) => prev.slice(0, -1));
				return true;
			}
			// Accept digits, decimal point, minus sign, 'e' for scientific notation
			if (key.sequence && /^[\d.eE\-+]$/.test(key.sequence)) {
				setEditValue((prev) => prev + key.sequence);
				return true;
			}
			return true; // Consume all other keys in edit mode
		}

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

			case "i":
				// Enter text input mode for numeric fields
				if (section === "reynolds" || section === "sweep" || section === "mach" || section === "ncrit") {
					startEdit();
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
			case "sweep": {
				// j/k adjusts the value of the selected field (down = increase)
				const field = sweepField();
				const mode = sweepMode();
				if (field === "mode") {
					// Toggle sweep mode
					setSweepModeLocal(mode === "alpha" ? "cl" : "alpha");
				} else if (mode === "alpha") {
					if (field === "min") setAlphaMin((prev) => prev + 1);
					else if (field === "max") setAlphaMax((prev) => prev + 1);
					else setAlphaStep((prev) => Math.min(5, prev + 0.5));
				} else {
					// CL mode
					if (field === "min") setClMin((prev) => Math.round((prev + 0.1) * 10) / 10);
					else if (field === "max") setClMax((prev) => Math.round((prev + 0.1) * 10) / 10);
					else setClStep((prev) => Math.min(0.5, Math.round((prev + 0.05) * 100) / 100));
				}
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
							: "confidence",
				);
				break;
		}
	}

	function handleUp(section: SettingSection) {
		switch (section) {
			case "reynolds":
				setReIdx((prev) => Math.max(prev - 1, 0));
				break;
			case "sweep": {
				// j/k adjusts the value of the selected field (up = decrease)
				const field = sweepField();
				const mode = sweepMode();
				if (field === "mode") {
					// Toggle sweep mode
					setSweepModeLocal(mode === "alpha" ? "cl" : "alpha");
				} else if (mode === "alpha") {
					if (field === "min") setAlphaMin((prev) => prev - 1);
					else if (field === "max") setAlphaMax((prev) => prev - 1);
					else setAlphaStep((prev) => Math.max(0.1, prev - 0.5));
				} else {
					// CL mode
					if (field === "min") setClMin((prev) => Math.round((prev - 0.1) * 10) / 10);
					else if (field === "max") setClMax((prev) => Math.round((prev - 0.1) * 10) / 10);
					else setClStep((prev) => Math.max(0.05, Math.round((prev - 0.05) * 100) / 100));
				}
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
							: "cdp",  // Cycle back from confidence to cdp
				);
				break;
		}
	}

	function handleLeft(section: SettingSection) {
		switch (section) {
			case "sweep":
				// h/l switches between fields (mode ← min ← max ← step ← mode)
				setSweepField((prev) =>
					prev === "mode" ? "step" : prev === "step" ? "max" : prev === "max" ? "min" : "mode",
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
			case "sweep":
				// h/l switches between fields (mode → min → max → step → mode)
				setSweepField((prev) =>
					prev === "mode" ? "min" : prev === "min" ? "max" : prev === "max" ? "step" : "mode",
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
		// Use custom Re if set, otherwise use preset
		const reValue = customRe() !== null ? customRe()! : RE_PRESETS[reIdx()]?.value ?? 1000000;
		setReynolds(reValue);
		setEngine(ENGINE_OPTIONS[engineIdx()].value);
		setAlphaRange(alphaMin(), alphaMax(), alphaStep());
		setClRange(clMin(), clMax(), clStep());
		setSweepMode(sweepMode());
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
					Tab: section | i: input | Enter: apply | Esc: cancel
				</text>
			</box>

			{/* Text Input Overlay */}
			{isEditing() && (
				<box
					position="absolute"
					top="40%"
					left="30%"
					width="40%"
					height={5}
					border
					borderColor="#00ff88"
					backgroundColor="#0a0a2a"
					flexDirection="column"
					padding={1}
					zIndex={300}
				>
					<text fg="#00ff88">Enter value (Enter to confirm, Esc to cancel):</text>
					<box height={1} />
					<text fg="#ffffff" attributes={TextAttributes.BOLD}>
						{editValue()}
						<text fg="#00ff88">_</text>
					</text>
				</box>
			)}

			{/* Content */}
			<box flexDirection="row" flexGrow={1} padding={1} overflow="hidden">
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
									{sec === "sweep" && "Sweep Settings"}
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

				{/* Right: Section content - scrollable for long content */}
				<scrollbox flexGrow={1} paddingLeft={2} flexDirection="column">
					{/* Reynolds Number */}
					{activeSection() === "reynolds" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Reynolds Number Presets
							</text>
							<text fg="#666666" height={2}>
								j/k: select preset | i: enter custom value
							</text>
							{/* Show custom value if set */}
							{customRe() !== null && (
								<box height={2}>
									<text fg={reIdx() === -1 ? "#00ff00" : "#ff8800"}>
										{reIdx() === -1 ? "[*] " : "[ ] "}
										Custom: {customRe()!.toExponential(2)}
									</text>
								</box>
							)}
							<For each={RE_PRESETS}>
								{(preset, idx) => (
									<box height={2}>
										<text fg={idx() === reIdx() && customRe() === null ? "#00ff00" : "#cccccc"}>
											{idx() === reIdx() && customRe() === null ? "[*] " : "[ ] "}
											{preset.label}
										</text>
									</box>
								)}
							</For>
						</box>
					)}

					{/* Sweep Settings */}
					{activeSection() === "sweep" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Polar Sweep Settings
							</text>
							<text fg="#666666" height={2}>
								Use h/l to select field, j/k to adjust value
							</text>

							{/* Sweep mode toggle */}
							<box height={2}>
								<text fg={sweepField() === "mode" ? "#00ff00" : "#cccccc"}>
									{sweepField() === "mode" ? "> " : "  "}
									Mode: {sweepMode() === "alpha" ? "Alpha Sweep (°)" : "CL Sweep"}
								</text>
							</box>

							{/* Show alpha or CL fields based on mode */}
							{sweepMode() === "alpha" ? (
								<>
									<box height={2}>
										<text fg={sweepField() === "min" ? "#00ff00" : "#cccccc"}>
											{sweepField() === "min" ? "> " : "  "}
											α Min: {alphaMin().toFixed(1)}°
										</text>
									</box>
									<box height={2}>
										<text fg={sweepField() === "max" ? "#00ff00" : "#cccccc"}>
											{sweepField() === "max" ? "> " : "  "}
											α Max: {alphaMax().toFixed(1)}°
										</text>
									</box>
									<box height={2}>
										<text fg={sweepField() === "step" ? "#00ff00" : "#cccccc"}>
											{sweepField() === "step" ? "> " : "  "}
											α Step: {alphaStep().toFixed(1)}°
										</text>
									</box>
								</>
							) : (
								<>
									<box height={2}>
										<text fg={sweepField() === "min" ? "#00ff00" : "#cccccc"}>
											{sweepField() === "min" ? "> " : "  "}
											CL Min: {clMin().toFixed(2)}
										</text>
									</box>
									<box height={2}>
										<text fg={sweepField() === "max" ? "#00ff00" : "#cccccc"}>
											{sweepField() === "max" ? "> " : "  "}
											CL Max: {clMax().toFixed(2)}
										</text>
									</box>
									<box height={2}>
										<text fg={sweepField() === "step" ? "#00ff00" : "#cccccc"}>
											{sweepField() === "step" ? "> " : "  "}
											CL Step: {clStep().toFixed(2)}
										</text>
									</box>
								</>
							)}

							<box height={1} />
							<text fg="#666666" height={3}>
								{sweepMode() === "alpha"
									? "Alpha sweep: Standard polar generation over angle range."
									: "CL sweep: Target specific lift coefficients (XFOIL CSEQ mode)."}
							</text>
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
							<box height={2}>
								<text fg="#00d0ff">
									{`Forced trip  top: ${(settings().xtrTop ?? 1) >= 1 ? "free" : (settings().xtrTop ?? 1).toFixed(2)}   bot: ${(settings().xtrBot ?? 1) >= 1 ? "free" : (settings().xtrBot ?? 1).toFixed(2)}`}
								</text>
							</box>
							<text fg="#555555" height={2}>
								{"Set forced transition via  :set xtr <top> [bot]   (1 = free)"}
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
				</scrollbox>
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
					Re={settings().Re.toExponential(0)} | {settings().engine} | {settings().viscous ? "viscous" : "inviscid"} | {sweepMode() === "alpha" ? "α sweep" : "CL sweep"}
				</text>
			</box>
		</box>
	);
}
