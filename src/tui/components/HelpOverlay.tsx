/**
 * Help overlay component showing keybindings and documentation
 */

import { TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { For, createSignal } from "solid-js";
import type { TabId } from "../../core/types";
import { closeHelp, state } from "../stores/appStore";

// =============================================================================
// Keybinding Data
// =============================================================================

interface KeybindingGroup {
	title: string;
	/** Tabs this group documents. Untagged groups are global (Navigation, Tabs,
	 *  Commands, Command Mode). Pressing `?` lands on the first group whose `tabs`
	 *  includes the active tab (see helpSectionForTab). */
	tabs?: TabId[];
	bindings: Array<{
		key: string;
		description: string;
	}>;
}

const KEYBINDINGS: KeybindingGroup[] = [
	{
		title: "Navigation",
		bindings: [
			{ key: "j / down", description: "Move down" },
			{ key: "k / up", description: "Move up" },
			{ key: "h / left", description: "Focus left panel" },
			{ key: "l / right", description: "Focus right panel" },
			{ key: "g", description: "Go to top" },
			{ key: "G", description: "Go to bottom" },
			{ key: "i", description: "Panel guide — what this tab is + how to use it" },
			{ key: "?", description: "This help (keybindings)" },
		],
	},
	{
		title: "Mouse",
		bindings: [
			{
				key: "Click + drag",
				description: "Rotate the 3D views (CFD field, VSP model)",
			},
			{
				key: "Shift + drag",
				description: "Select / copy text — the app captures the mouse",
			},
		],
	},
	{
		title: "Tabs",
		bindings: [
			{ key: "1", description: "Airfoils — browse + preview" },
			{ key: "2", description: "Analysis — polars + plots" },
			{ key: "3", description: "Design — geometry + inverse design" },
			{ key: "4", description: "VSP — OpenVSP 3D / VSPAERO" },
			{ key: "5", description: "CFD — OpenFOAM simulation + in-terminal viewer" },
			{ key: "6", description: "Vault — saved polars" },
			{ key: "7", description: "Chat — local AI agent + OpenCode / Claude Code" },
			{ key: "8", description: "Git — version your designs (in-terminal diff)" },
			{ key: "Tab / Shift+Tab", description: "Next / previous tab" },
		],
	},
	{
		title: "Commands",
		bindings: [
			{ key: ":", description: "Open command mode" },
			{ key: "Ctrl+s", description: "Open settings" },
			{ key: "/", description: "Search/filter" },
			{ key: "?", description: "Toggle help" },
			{ key: "t", description: "Open tutorials" },
			{ key: "Ctrl+t", description: "Toggle theme (dark/light)" },
			{ key: "Esc", description: "Close overlay/cancel" },
			{ key: "q", description: "Quit application" },
			{ key: "Ctrl+c", description: "Force quit" },
		],
	},
	{
		title: "Airfoil Browser",
		tabs: ["airfoils"],
		bindings: [
			{ key: "Enter", description: "Select airfoil" },
			{ key: "/", description: "Search airfoils" },
			{ key: "c", description: "Cycle category filter forward" },
			{ key: "C (Shift+c)", description: "Cycle category filter backward" },
			{ key: "g / G", description: "Go to first / last" },
		],
	},
	{
		title: "Batch Mode (press 'b')",
		tabs: ["airfoils"],
		bindings: [
			{ key: "b", description: "Toggle batch mode" },
			{ key: "Space", description: "Toggle selection" },
			{ key: "a", description: "Select all" },
			{ key: "x", description: "Clear selection" },
			{ key: "Shift+P", description: "Run batch analysis" },
			{ key: "Escape", description: "Exit batch mode" },
		],
	},
	{
		title: "Analysis (Analysis tab)",
		tabs: ["analysis"],
		bindings: [
			{ key: "a", description: "Quick single-point analysis" },
			{ key: "p", description: "Generate full polar (in-TUI plots)" },
			{ key: "c", description: "Toggle the comparison view" },
			{ key: "+ / =", description: "Add current polar to comparison" },
			{ key: "- / Backspace", description: "Remove selected comparison polar" },
			{ key: "Shift+X", description: "Clear all comparisons" },
			{ key: "t", description: "Show all polar points (toggle truncation)" },
		],
	},
	{
		title: "Preview & Plot Views (Airfoils + Analysis)",
		tabs: ["airfoils", "analysis"],
		bindings: [
			{ key: ". / ,", description: "Cycle the centre view forward / back (any panel)" },
			{ key: "w", description: "Open the current view in its own OS window" },
			{ key: "Shift+S", description: "Save the current graph as a PNG in the project vault" },
			{ key: "p", description: "Polar → CL-α, drag polar, CM-α, L/D views" },
			{ key: "c", description: "Fetch Cp (Airfoils tab) → Cp curve + CpV vectors" },
			{ key: "Shift+B", description: "Fetch BL → Cf, H, H*, Ue, δ*/θ, Ctau, N, Re-θ" },
			{ key: "g", description: "Fullscreen graphics preview (Kitty / Sixel)" },
			{ key: "Esc", description: "Clear the Cp distribution" },
		],
	},
	{
		title: "Analysis Settings (Ctrl+s)",
		bindings: [
			{ key: "v", description: "Toggle viscous mode" },
			{ key: "n", description: "Set engine: NeuralFoil" },
			{ key: "x", description: "Set engine: XFOIL" },
			{ key: "Tab", description: "Switch settings section" },
			{ key: "h/l", description: "Select field in section" },
			{ key: "j/k", description: "Adjust value / toggle mode" },
			{ key: "Sweep", description: "Alpha sweep (°) or CL sweep (XFOIL CSEQ)" },
		],
	},
	{
		title: "XFOIL Graphics",
		tabs: ["analysis"],
		bindings: [
			{ key: "Shift+O", description: "Open geometry window (new session)" },
			{ key: "Shift+C", description: "Open Cp plot (new session)" },
			{ key: "Shift+P", description: "Open polar plot (new session, runs sweep)" },
			{ key: "Shift+B", description: "Boundary layer analysis" },
			{ key: ":xfoil cp [a]", description: "Switch to Cp vs x (optional alpha)" },
			{ key: ":xfoil polar", description: "Switch to multi-panel polar (PPLO)" },
			{ key: ":xfoil bl", description: "Switch to BL velocity profiles" },
			{ key: ":xfoil h", description: "Switch to shape parameter H vs x" },
			{ key: ":xfoil ue", description: "Switch to edge velocity Ue vs x" },
			{ key: ":xfoil cf", description: "Switch to skin friction Cf vs x" },
			{ key: ":xfoil n", description: "Switch to amplification ratio N vs x" },
			{ key: ":xfoil cd", description: "Switch to dissipation coeff CD' vs x" },
			{ key: ":xfoil dt / db", description: "Switch to Dstar/Theta (top/bottom)" },
			{ key: ":xfoil cpv", description: "Switch to pressure vector view" },
			{ key: ":xfoil close", description: "Close all XFOIL windows" },
		],
	},
	{
		title: "Design Tab (geometry + inverse)",
		tabs: ["design"],
		bindings: [
			{ key: "m", description: "Toggle MDES / QDES (in inverse-design mode)" },
			{ key: "i", description: "Inverse design mode (MDES / QDES)" },
			{ key: "h/l", description: "Adjust slider / Cp scale" },
			{ key: "j/k", description: "Select slider / adjust design alpha" },
			{ key: "f", description: "Fetch baseline Cp (inverse mode)" },
			{ key: "Enter", description: "Apply changes / run inverse design" },
			{ key: "d", description: "Discard changes" },
		],
	},
	{
		title: "Vault Tab",
		tabs: ["vault"],
		bindings: [
			{ key: "p / f / m", description: "View polars / airfoils / comparisons" },
			{ key: "j / k", description: "Navigate the list" },
			{ key: "Enter", description: "Load the selected polar" },
			{ key: "e", description: "Export data + figures (+ vault)" },
			{ key: "d", description: "Delete from vault" },
			{ key: "c", description: "Add to comparison" },
			{ key: "r", description: "Refresh" },
		],
	},
	{
		title: "Git Tab",
		tabs: ["git"],
		bindings: [
			{ key: "d", description: "View the working-tree diff in-terminal (Esc to close)" },
			{ key: "g", description: "Launch hunk diff reviewer (if installed)" },
			{ key: "p", description: "Set hunk as this repo's git pager" },
			{ key: "i", description: "Initialise a git repo" },
			{ key: "r", description: "Refresh git status" },
		],
	},
	{
		title: "VSP Tab (OpenVSP)",
		tabs: ["vsp"],
		bindings: [
			{ key: "j / k", description: "Navigate components / actions" },
			{ key: "Enter", description: "Select / run" },
			{ key: "w", description: "3D wireframe view (arrows rotate, in-terminal)" },
			{ key: "o", description: "Open the OpenVSP GUI (full interactive 3D)" },
			{ key: "r", description: "Refresh" },
			{ key: ":vsp …", description: "OpenVSP commands (status / load / export)" },
		],
	},
	{
		title: "CFD Tab (OpenFOAM)",
		tabs: ["cfd"],
		bindings: [
			{ key: "r", description: "Run one steady-RANS point (streams solver log → Cl/Cd/Cm + y⁺)" },
			{ key: "p", description: "Alpha-sweep polar (overlays on the Analysis plots)" },
			{ key: "f", description: "Cycle the field view: none → surface → volume → none" },
			{ key: "Shift+F", description: "Cycle the coloured scalar (p, U, Ma, T, k, …)" },
			{ key: "g", description: "Toggle vector glyphs over the flow view" },
			{ key: "s", description: "Toggle streamlines over the flow view" },
			{ key: "v", description: "Open the case in ParaView" },
			{ key: "Enter", description: "Engage a panel (browser: j/k picks a condition, h/l adjusts)" },
			{ key: ":foam <path>", description: "Load an external OpenFOAM case into the viewer" },
		],
	},
	{
		title: "Command Mode (:)",
		bindings: [
			{ key: ":analyze [α]", description: "Quick analysis at alpha" },
			{ key: ":polar", description: "Generate polar sweep" },
			{ key: ":batch", description: "Toggle batch mode" },
			{ key: ":set re <n>", description: "Set Reynolds number" },
			{ key: ":set alpha <min> <max> [step]", description: "Set alpha range" },
			{ key: ":set cl <min> <max> [step]", description: "Set CL range (CSEQ)" },
			{ key: ":set xtr <top> [bot]", description: "Force transition x/c (1=free, 'free'=reset)" },
			{ key: ":set preset <name>", description: "Panel preset (quick/default/high_fidelity)" },
			{ key: ":set timestamps on|off", description: "Show HH:MM time on chat messages" },
			{ key: ":set thinking on|off", description: "Show the agent's thinking/status lines while it works" },
			{ key: ":chatsearch <q>", description: "Search the full chat history (also / in the chat tab)" },
			{ key: ":xfoil <cmd> [alpha]", description: "XFOIL graphics (see XFOIL section)" },
			{ key: ":compare add|clear", description: "Manage comparison" },
			{ key: ":vsave [name]", description: "Save polar to vault" },
			{ key: ":vdelete <id>", description: "Delete from vault" },
			{ key: ":tfac <f>", description: "Scale thickness" },
			{ key: ":cfac <f>", description: "Scale camber" },
			{ key: ":tset <n%>", description: "Set thickness %" },
			{ key: ":flap <deg> [hinge]", description: "Deflect flap" },
			{ key: ":hmom [hinge] [α]", description: "Flap hinge moment Ch (viscous XFOIL FMOM)" },
			{ key: ":crit [α]", description: "CPmin (suction peak) + critical Mach" },
			{ key: ":export, :w", description: "Export data + figures + vault" },
			{ key: ":help, :q", description: "Help / Quit" },
		],
	},
];

/**
 * The KEYBINDINGS index to open Help at for a given tab — the first group tagged
 * with that tab, or 0 (Navigation) for untagged tabs (e.g. chat). Pure, so it's
 * unit-tested against the real KEYBINDINGS.
 */
export function helpSectionForTab(tab: TabId, groups: KeybindingGroup[]): number {
	const idx = groups.findIndex((g) => g.tabs?.includes(tab));
	return idx >= 0 ? idx : 0;
}

// Exported so the store test can assert every tab lands somewhere sensible.
export const HELP_KEYBINDINGS = KEYBINDINGS;

// =============================================================================
// Help Overlay Component
// =============================================================================

export function HelpOverlay() {
	// Land on the section for the tab that was active when `?` was pressed. The
	// overlay is mounted fresh on each open (App.tsx renders it conditionally), so
	// this initializer runs per-open.
	const [activeSection, setActiveSection] = createSignal(
		helpSectionForTab(state.activeTab, KEYBINDINGS),
	);

	// Keyboard handling
	useGuardedKeyboard("help", (key) => {

		// Handle '?' to close (shifted character - check sequence)
		if (key.name === "escape" || key.sequence === "?") {
			closeHelp();
			return;
		}

		switch (key.name) {

			case "j":
			case "down":
				setActiveSection((prev) => Math.min(prev + 1, KEYBINDINGS.length - 1));
				break;

			case "k":
			case "up":
				setActiveSection((prev) => Math.max(prev - 1, 0));
				break;

			case "q":
				closeHelp();
				break;
		}
	});

	if (!state.helpOpen) return null;

	return (
		<box
			position="absolute"
			top={2}
			left="10%"
			width="80%"
			height="90%"
			zIndex={200}
			border
			borderColor="#00ff00"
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
				<text fg="#00ff00" attributes={TextAttributes.BOLD}>
					AeroTUI Help
				</text>
				<box flexGrow={1} />
				<text fg="#666666">Press ? or Esc to close</text>
			</box>

			{/* Content */}
			<box flexDirection="row" flexGrow={1}>
				{/* Section navigation */}
				<box
					width={20}
					borderColor="#333333"
					border={["right"]}
					flexDirection="column"
					paddingTop={1}
				>
					<For each={KEYBINDINGS}>
						{(group, index) => (
							<box
								height={2}
								paddingLeft={1}
								backgroundColor={
									index() === activeSection() ? "#003300" : "transparent"
								}
							>
								<text
									fg={index() === activeSection() ? "#00ff00" : "#888888"}
									attributes={
										index() === activeSection()
											? TextAttributes.BOLD
											: TextAttributes.NONE
									}
								>
									{index() === activeSection() ? "> " : "  "}
									{group.title}
								</text>
							</box>
						)}
					</For>
				</box>

				{/* Keybindings list */}
				<scrollbox flexGrow={1} paddingLeft={2} paddingRight={2} paddingTop={1}>
					<box flexDirection="column">
						<text fg="#00ff00" attributes={TextAttributes.BOLD}>
							{KEYBINDINGS[activeSection()].title} Keybindings
						</text>
						<box height={1} />

						<For each={KEYBINDINGS[activeSection()].bindings}>
							{(binding) => (
								<box height={1} flexDirection="row" paddingLeft={1}>
									<box width={15}>
										<text fg="#ffff00">{binding.key}</text>
									</box>
									<text fg="#aaaaaa">{binding.description}</text>
								</box>
							)}
						</For>

						<box height={2} />

						{/* Additional help text */}
						<text fg="#666666">──────────────────────────────────────</text>
						<box height={1} />
						<text fg="#888888">
							AeroTUI - Aerodynamic Analysis in Your Terminal
						</text>
						<box height={1} />
						<text fg="#666666">
							Powered by NeuralFoil (~0.9ms), XFOIL, and OpenVSP
						</text>
					</box>
				</scrollbox>
			</box>

			{/* Footer */}
			<box height={1} borderColor="#333333" border={["top"]} paddingLeft={2}>
				<text fg="#555555">j/k navigate sections | q or ? or Esc to close</text>
			</box>
		</box>
	);
}
