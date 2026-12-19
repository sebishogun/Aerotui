/**
 * Help overlay component showing keybindings and documentation
 */

import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { createEffect, createSignal, For, onCleanup } from "solid-js";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import type { TabId } from "../../core/types";
import { closeHelp, state } from "../stores/appStore";
import { getPalette } from "../../config/theme";
import { themedScrollbarOptions } from "./ui";

// =============================================================================
// Keybinding Data
// =============================================================================

interface KeybindingGroup {
	title: string;
	/** Tabs this group documents. Tagged groups are the LANDING sections: pressing
	 *  `?` opens the FIRST group whose `tabs` includes the active tab (see
	 *  helpSectionForTab), so the primary section must come first per tab.
	 *  Untagged groups (Mouse, Analysis Settings, Shared Note Editor, Command
	 *  Mode, …) are reachable by scrolling the nav rail but never a tab's
	 *  landing section. */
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
			{ key: "PgUp / PgDn", description: "Scroll keybindings while help is open (j/k changes sections)" },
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
			{ key: "5", description: "CFD — shared backends, polars and field viewer" },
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
			{ key: ":start", description: "Choose an exercise; read first or set up its tools" },
			{ key: "Ctrl+t", description: "Cycle color theme (Aero Dark, Terminal Native, Catppuccin, Tokyo Night, Gruvbox, Light)" },
			{ key: "z", description: "Toggle Zen maximize mode (expand center Main panel full width)" },
			{ key: "Esc", description: "Close overlay/cancel" },
			{ key: "q", description: "Quit application" },
			{ key: "Ctrl+c", description: "Interrupt Chat → cancel CFD or XFOIL point/sweep → focused Vim editor insert/visual → normal → else quit (overlay blocks quit)" },
		],
	},
	{
		title: "Chat",
		tabs: ["chat"],
		bindings: [
			{ key: "Enter", description: "Send the prompt (single-line composer)" },
			{ key: "Esc/Ctrl+C/Stop", description: "Stop a running response and keep partial output" },
			{ key: "Ctrl+L", description: "Clear chat session" },
			{ key: "Alt+V", description: "Toggle Vim editing — app-wide (chat + every note editor)" },
			{ key: "Ctrl+V", description: "Paste the system clipboard (insert mode)" },
			{ key: "/", description: "Search the full chat history from free navigation" },
			{ key: "PgUp/PgDn", description: "Page setup with Main focused, or agent/provider details with Browser engaged" },
		],
	},
	{
		title: "Chat Editor (Vim)",
		tabs: ["chat"],
		bindings: [
			{ key: "Esc / Ctrl+C", description: "Return to normal mode when idle" },
			{ key: "i a I A", description: "Insert at cursor / after / wrapped-row start / end" },
			{ key: "v / V", description: "Visual select characters / wrapped rows" },
			{ key: "h l j k", description: "Move by grapheme / wrapped row" },
			{ key: "0 / $", description: "Start / end of the wrapped row" },
			{ key: "gg / G", description: "First / last rendered row; counts target a one-based rendered row; works in visual mode and with d/c/y" },
			{ key: "w W b B e E ge", description: "Word and WORD motions" },
			{ key: "f F t T ; ,", description: "Find in row; repeat / reverse the find" },
			{ key: "d c y + move", description: "Delete / change / yank; dd cc yy act on rows" },
			{ key: "diw ci( ya\"", description: "Text objects: i/a + w W ( ) [ ] { } < > \" ' ` · b=() B={} · nested pairs, escaped quotes" },
			{ key: "Ctrl+V", description: "Paste system clipboard — insert mode only (safe no-op in normal/visual)" },
			{ key: "x X s S D C", description: "Delete, substitute, or edit to row end" },
			{ key: "p / P", description: "Put unnamed register after / before; explicit counted puts above 4 MiB of UTF-16 text are rejected atomically; uncounted puts stay unrestricted" },
			{ key: "r / ~", description: "Replace graphemes / toggle case" },
			{ key: "u Ctrl+R .", description: "Undo / redo / repeat the last edit" },
			{ key: "1-9", description: "Count prefix, e.g. 3w, d2w, and 2x; saturates at 2_147_483_647" },
		],
	},
	{
		title: "Shared Note Editor",
		bindings: [
			{ key: "n", description: "Open a note — Learn (anchored), Vault polar, Design History detail, Compare A/B" },
			{ key: "Enter", description: "Insert a newline (multiline — chat's Enter sends instead)" },
			{ key: "Alt+V", description: "Global Vim toggle — chat composer + every note editor" },
			{ key: "Ctrl+V", description: "Paste the system clipboard in insert mode (bracketed paste too)" },
			{ key: "Ctrl+S / :w", description: "Save and stay open" },
			{ key: ":q", description: "Close — only when clean" },
			{ key: ":q!", description: "Discard changes and close" },
			{ key: ":wq", description: "Save, then close" },
			{ key: "empty save", description: "Clears / deletes the note (per-store)" },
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
			{ key: ":screen", description: "Open Mission-Constrained Airfoil Screener overlay" },
			{ key: ":wing", description: "Open 3D Prandtl Lifting-Line & ISA Loads overlay" },
			{ key: ":mission", description: "Open Mission Performance & Breguet Range/Endurance overlay" },
			{ key: ":stability", description: "Open Longitudinal Static Stability & Trim overlay" },
		],
	},
	{
		title: "Preview & Plot Views (Airfoils + Analysis)",
		tabs: ["airfoils", "analysis"],
		bindings: [
			{ key: "v", description: "Cycle display mode (braille / line / halfblock / graphics / points)" },
			{ key: "y", description: "ASCII text rendering mode (braille / line / halfblock / block)" },
			{ key: "k", description: "Kitty high-resolution antialiased graphics overlay" },
			{ key: "g", description: "Fullscreen graphics preview (Kitty / Sixel)" },
			{ key: ". / ,", description: "Cycle the centre view forward / back (any panel)" },
			{ key: "w", description: "Open the current view in its own OS window" },
			{ key: "Shift+S", description: "Save the current graph as a PNG in the project vault" },
			{ key: "p", description: "Polar → CL-α, drag polar, CM-α, L/D views" },
			{ key: "c", description: "Fetch Cp (Airfoils tab) → Cp curve + CpV vectors" },
			{ key: "Shift+B", description: "Fetch BL → Cf, H, H*, Ue, δ*/θ, Ctau, N, Re-θ" },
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
			{ key: "n", description: "NACA generator mode (modify)" },
			{ key: "h/l", description: "Adjust slider / Cp scale" },
			{ key: "j/k", description: "Select slider / adjust design alpha" },
			{ key: "f", description: "Fetch baseline Cp (inverse mode)" },
			{ key: "Enter", description: "Apply changes / run inverse design" },
			{ key: "d", description: "Discard changes" },
		],
	},
	{
		title: "Design History (Shift+V)",
		tabs: ["design"],
		bindings: [
			{ key: "h / l / j / k", description: "Move through snapshots / walk the tree" },
			{ key: "t", description: "Toggle the genealogy tree view" },
			{ key: "Enter", description: "Detail view; again restores that state" },
			{ key: "n", description: "Edit the snapshot's note — detail view only" },
			{ key: "c", description: "Open Design Compare on the selection" },
			{ key: "d", description: "Delete (two-press, git-recoverable)" },
		],
	},
	{
		title: "Design Compare (Shift+C)",
		tabs: ["design"],
		bindings: [
			{ key: "h / l", description: "Move the active timeline marker" },
			{ key: "Tab", description: "Flip which state (A/B) the marker controls" },
			{ key: "n", description: "Edit the note of the ACTIVE state (A or B)" },
			{ key: "s", description: "Swap A ↔ B" },
			{ key: "Enter", description: "Restore B as the working state" },
		],
	},
	{
		title: "Vault Tab",
		tabs: ["vault"],
		bindings: [
			{ key: "p / f / m", description: "View polars / airfoils / comparisons" },
			{ key: "j / k", description: "Navigate the list" },
			{ key: "Enter", description: "Load the selected polar" },
			{ key: "n", description: "Edit the selected polar's note (multiline)" },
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
			{ key: "o", description: "Launch the OpenVSP GUI when detected" },
			{ key: "i", description: "Open installer choices for missing VSP components" },
			{ key: "PgUp / PgDn", description: "Scroll the focused VSP status, analysis or results panel" },
			{ key: "r", description: "Refresh" },
			{ key: ":vsp …", description: "OpenVSP commands (status / load / export)" },
		],
	},
	{
		title: "CFD Tab",
		tabs: ["cfd"],
		bindings: [
			{ key: "r", description: "Run one CFD point; inspect support, convergence and retained evidence" },
			{ key: "p", description: "Alpha-sweep polar (overlays on the Analysis plots)" },
			{ key: "b / Shift+B", description: "Cycle backend / compare both sequentially (disabled while editing or running)" },
			{ key: "Esc", description: "Cancel CFD / meshing and wait for cleanup; otherwise leave the engaged panel" },
			{ key: "m / Shift+M", description: "Preview selected airfoil mesh / regenerate it (low-speed fidelity preset)" },
			{ key: "Arrows / hjkl", description: "Mesh: pan while Main is engaged" },
			{ key: "+ / -", description: "Mesh: zoom in / out" },
			{ key: "Home / End", description: "Mesh: fit the model / whole domain" },
			{ key: "PgUp / PgDn", description: "Mesh: inspect the leading / trailing edge" },
			{ key: "c / g", description: "Mesh: colour by neighbouring cell volume ratio / inspect largest grading jump" },
			{ key: "i / u", description: "Inspect setup / refresh cached setup and support" },
			{ key: "Shift+D", description: "Edit alpha point distribution for the polar" },
			{ key: "Shift+S", description: "Save current CFD evidence to the Vault" },
			{ key: "x", description: "Leave an external case and return to the current CFD run" },
			{ key: "f", description: "Cycle the field view: none → surface → volume → none" },
			{ key: "Shift+F", description: "Cycle the coloured scalar (p, U, Ma, T, k, …)" },
			{ key: "g", description: "Toggle vector glyphs over the flow view" },
			{ key: "s", description: "Toggle streamlines over the flow view" },
			{ key: "v", description: "Open the selected case or SU2 field artifact in ParaView" },
			{ key: "[ / ]", description: "Select the comparison result for field viewing or saving" },
			{ key: "Enter", description: "Engage a panel (browser: j/k picks a condition, h/l adjusts)" },
			{ key: ":foam <path>", description: "Load an external OpenFOAM case into the viewer" },
			{ key: ":setup [feature]", description: "Inspect setup; v verifies, u selects existing CFD paths" },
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
			{ key: ":set preset <name>", description: "Panel preset (quick/default/high_fidelity/le_focus/te_focus/transition/separation)" },
			{ key: ":set timestamps on|off", description: "Show HH:MM time on chat messages" },
			{ key: ":set thinking on|off", description: "Show the agent's thinking/status lines while it works" },
			{ key: ":chatsearch <q>", description: "Search the full chat history (also / in the chat tab)" },
			{ key: ":mcp-setup", description: "Register AeroTUI MCP with supported AI agents" },
			{ key: ":setup [feature]", description: "Feature setup: f choose, v verify; CFD u paths, Enter review, a apply" },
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
			{ key: ":export [fmt] [dir]", description: "Export dialog or direct (csv/json/xlsx/py/plr/dat/png/svg/all)" },
			{ key: ":write", description: "Export current data (:w)" },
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
	const renderer = useRenderer();
	const dimensions = useTerminalDimensions();
	let contentScroll: ScrollBoxRenderable | undefined;
	// Land on the section for the tab that was active when `?` was pressed. The
	// overlay is mounted fresh on each open (App.tsx renders it conditionally), so
	// this initializer runs per-open.
	const [activeSection, setActiveSection] = createSignal(
		helpSectionForTab(state.activeTab, KEYBINDINGS),
	);

	// The nav rail is a real scrollbox (the section titles do not fit short
	// viewports). Keep the ACTIVE item visible whenever the section changes —
	// including the initial landing — by nudging scrollTop directly, deferred a
	// frame so the item's laid-out y/height exist. The timer is tracked so a
	// fast j/k or an overlay close never scrolls stale state; the rail never
	// takes keyboard focus (Help's guarded j/k owns navigation).
	let navScrollTimer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => {
		if (navScrollTimer) clearTimeout(navScrollTimer);
	});
	createEffect(() => {
		const section = activeSection();
		dimensions();
		if (contentScroll) contentScroll.scrollTo(0);
		if (navScrollTimer) clearTimeout(navScrollTimer);
		navScrollTimer = setTimeout(() => {
			const sb = renderer.root.findDescendantById("help-nav-scroll") as ScrollBoxRenderable | null;
			if (!sb) return;
			sb.scrollChildIntoView(`help-nav-item-${section}`, { align: "nearest" });
		}, 0);
	});

	// Keyboard handling
	useGuardedKeyboard("help", (key) => {

		// Handle '?' to close (shifted character - check sequence)
		if (key.name === "escape" || key.sequence === "?") {
			closeHelp();
			return;
		}

		switch (key.name) {
			case "pageup":
			case "pagedown":
				if (contentScroll) {
					const page = Math.max(1, contentScroll.viewport.height - 1);
					contentScroll.scrollBy(key.name === "pagedown" ? page : -page);
				}
				break;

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
			borderColor={getPalette().primary}
			backgroundColor={getPalette().bg ?? getPalette().surface}
			flexDirection="column"
		>
			{/* Header */}
			<box
				height={3}
				flexShrink={0}
				borderColor={getPalette().border}
				border={["bottom"]}
				paddingLeft={2}
				paddingRight={2}
				flexDirection="row"
				alignItems="center"
			>
				<text fg={getPalette().primary} attributes={TextAttributes.BOLD}>
					AeroTUI Help
				</text>
				<box flexGrow={1} />
				<text fg={getPalette().dim}>Press ? or Esc to close</text>
			</box>

			{/* Content */}
			<box flexDirection="row" flexGrow={1} minHeight={0}>
			{/* Section navigation — a scrollbox rail (fixed 20-col outer box keeps
			    the right border). Titles wrap to their measured height, with a
			    two-row minimum; the viewport absorbs overflow. */}
			<box
				width={20}
				flexShrink={0}
				borderColor="#333333"
				border={["right"]}
				flexDirection="column"
			>
				<scrollbox id="help-nav-scroll" flexGrow={1} minHeight={0} scrollX={false} focusable={false} paddingTop={1} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					<For each={KEYBINDINGS}>
						{(group, index) => (
							<box
								id={`help-nav-item-${index()}`}
								minHeight={2}
								flexShrink={0}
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
				</scrollbox>
			</box>

				{/* Keybindings list */}
				<scrollbox ref={(value: ScrollBoxRenderable) => { contentScroll = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false} paddingLeft={2} paddingRight={2} paddingTop={1} verticalScrollbarOptions={themedScrollbarOptions()}>
					<box flexDirection="column">
						<text fg="#00ff00" attributes={TextAttributes.BOLD}>
							{KEYBINDINGS[activeSection()].title} Keybindings
						</text>
						<box height={1} />

					{/* Binding rows: NO fixed height — descriptions wrap naturally and
					    the scrollbox clips the overflow. The key column is fixed-width
					    (padEnd) and flexShrink={0}, so key text can never bleed over the
					    description; rows themselves flexShrink={0} so the column never
					    squeezes them. */}
					<For each={KEYBINDINGS[activeSection()].bindings}>
						{(binding) => (
							<box flexDirection="row" flexShrink={0} paddingLeft={1}>
								<box flexShrink={0}>
									<text fg="#ffff00">{binding.key.padEnd(16)}</text>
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
			<box height={2} flexShrink={0} borderColor={getPalette().border} border={["top"]} paddingLeft={2}>
				<text fg={getPalette().muted}>j/k sections | PgUp/PgDn scroll | Esc close</text>
			</box>
		</box>
	);
}
