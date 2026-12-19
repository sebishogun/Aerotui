/**
 * Guide overlay (`i`) — a per-panel educational overview: what this tab is, the
 * tool behind it, how to use it, and what's actually happening. The quick version;
 * each entry points at the full write-up in docs/guides/. Mirrors HelpOverlay.
 */
import { TextAttributes } from "@opentui/core";
import { For, Show } from "solid-js";
import type { TabId } from "../../core/types";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeGuide, state } from "../stores/appStore";
import { themedScrollbarOptions } from "./ui";

interface PanelGuide {
	title: string;
	/** what this panel is, in a sentence or two */
	what: string;
	/** the tool behind it (name + one line) */
	tool: string;
	/** how to use it — key actions */
	howTo: string[];
	/** what's actually happening underneath */
	science: string;
	/** optional: origin story — who built it, when, and why (e.g. the git guide) */
	history?: string;
	/** optional: external documentation links */
	links?: { label: string; url: string }[];
	/** the full write-up */
	doc: string;
}

const GUIDES: Record<TabId, PanelGuide> = {
	airfoils: {
		title: "Airfoils — browse & describe geometry",
		what: "The library and preview. Pick a shape to work on: a classic section from the database, or one generated from a formula (NACA, Kulfan/CST).",
		tool: "Built-in database + NACA/Kulfan generators (pure TypeScript).",
		howTo: ["/ search · j/k move · Enter select", "g full-resolution graphics preview (kitty/sixel)"],
		science:
			"An airfoil is a list of (x,y) surface coordinates. 'NACA 2412' is COMPUTED from the 1930s NACA equations (2% camber @ 40%, 12% thick), not looked up.",
		doc: "docs/guides/PANELS_GUIDE.md",
	},
	analysis: {
		title: "Analysis — predict the aerodynamics",
		what: "Given an airfoil + angle of attack + Reynolds number, predict Cl, Cd, Cm and sweep alpha to draw the polar.",
		tool: "NeuralFoil (Python-bridge ML with analytical TS fallback, ~1 ms) and XFOIL (Drela/MIT, Fortran, panel+viscous BL, ~0.1 s, the reference).",
		howTo: ["a quick analyze · p polar sweep", "n/x engine · v viscous", ":set re 2e6 · :set alpha -5 15 1"],
		science:
			"XFOIL chops the surface into ~160 panels → solves a linear system for the inviscid flow, then couples an integral boundary layer (transition + separation) and Newton-iterates. That coupling is why it's slower and sometimes won't converge near stall.",
		doc: "docs/guides/TOOLS.md",
	},
	design: {
		title: "Design — change the geometry",
		what: "GDES-style geometry edits (thickness, camber, flap, LE radius, TE gap) plus inverse design.",
		tool: "XFOIL GDES + MDES/QDES inverse design.",
		howTo: [
			"n/b/c/i/o select design mode · sliders for direct edits",
			"i inverse mode (m toggles MDES/QDES) · f fetch baseline Cp · Enter run",
			"Shift+V history → Enter detail · n edits the snapshot note",
		],
		science:
			"Inverse design flips the problem: instead of shape → pressure, you draw the pressure you WANT and solve for the shape that makes it — root-finding in shape space with the same panel method run in reverse.",
		doc: "docs/guides/PANELS_GUIDE.md",
	},
	vault: {
		title: "Vault — store & compare results",
		what: "A local SQLite database of polars you've computed, with notes and history. Engineering is comparison; the vault remembers.",
		tool: "SQLite-backed polar store.",
		howTo: [":vsave [notes] save · :cmp + add to comparison", ":vdelete <id> · aerotui vault list (CLI)", "n edits the selected polar's note (multiline, :w saves)"],
		science:
			"Polars are cheap to recompute but tedious to recompute CORRECTLY (same Re, alpha range, engine). The vault makes 'is the new section better than the old one?' answerable.",
		doc: "docs/guides/PANELS_GUIDE.md",
	},
	vsp: {
		title: "VSP — 3D aircraft geometry (OpenVSP)",
		what: "A bridge to OpenVSP, NASA's parametric aircraft-geometry tool. AeroTUI is 2D-airfoil-centric; this is the 3D wing the airfoil lives in.",
		tool: "OpenVSP (NASA, C++) + VSPAERO vortex-lattice solver.",
		howTo: ["focus centre, arrows rotate · s wireframe/solid (GPU)", ":vsp status/load/export"],
		science:
			"VSPAERO covers the wing in horseshoe vortices, solves for their strengths → the 3D lift distribution and INDUCED drag — the drag of making lift with a finite wing, which doesn't exist in 2D. The GUI binary is often absent (wheel ships API+solvers), hence the in-app view.",
		doc: "docs/guides/TOOLS.md",
	},
	git: {
		title: "Git — version control (Linus Torvalds, 2005)",
		what: "Track every change to your files so any past state is reproducible, work can branch and merge, and nothing is silently lost. Airfoil designs are files — 'final_v3_REAL_actually_final.dat' is not a versioning strategy; an airfoil you can't reproduce is an airfoil you don't have.",
		tool: "git — the distributed version-control system that underpins ~all modern software (+ optional hunk diff reviewer).",
		howTo: [
			"d native working-tree diff · g launch hunk (richer reviewer)",
			"i init repo · r refresh · p set hunk as this repo's git pager",
			"in a shell: git add (stage) → git commit (snapshot) → git push (share)",
		],
		science:
			"A commit is a SNAPSHOT of your whole tree plus a pointer to its parent(s); together the commits form a directed acyclic graph — the history. Every object is named by a cryptographic hash of its content (SHA-1, migrating to SHA-256), so changing one byte changes the name: history is tamper-evident, not edited in place. 'Distributed' means every clone is a COMPLETE repo with all history — you commit, branch and merge locally with no server, then sync with push/pull.",
		history:
			"Linus Torvalds wrote git in April 2005 — a usable version in about ten days — after the proprietary BitKeeper tool the Linux kernel had relied on (for free) withdrew its licence. He needed something fast enough for a kernel-sized tree, fully distributed, and that made corruption detectable by design. He handed maintenance to Junio Hamano within months, who still leads it today. ('git' is British slang for an unpleasant person — Linus joked he names every project after himself: first Linux, then git.)",
		links: [
			{ label: "Official site + downloads", url: "https://git-scm.com" },
			{ label: "Pro Git — free book", url: "https://git-scm.com/book" },
			{ label: "GitHub — getting started", url: "https://docs.github.com/get-started" },
		],
		doc: "docs/guides/PANELS_GUIDE.md",
	},
	chat: {
		title: "Chat — the AI assistant",
		what: "An LLM wired to the app's tools via MCP. Ask in natural language; it calls the same functions the rest of the app uses.",
		tool: "Model Context Protocol (MCP) server exposing analyze/generate/etc.",
		howTo: [
			"type a request · Enter sends (single-line; pasted line breaks fold to spaces)",
			"Esc / Ctrl+C / click Stop interrupts a run and keeps partial output",
			"Ctrl+V pastes the system clipboard in insert mode",
			"Alt+V toggles Vim app-wide (chat + note editors): motions · operators · u/Ctrl+R/.",
			"/ search the full history · :chatsearch <q> prefills it",
		],
		science:
			"MCP exposes AeroTUI's capabilities as tools a model can call. The model picks which tool + arguments; the app executes it. Not magic — the same analyze() you'd call, with an LLM choosing the args.",
		doc: "docs/guides/PANELS_GUIDE.md",
	},
	cfd: {
		title: "CFD (OpenFOAM)",
		what: "Diagnostic steady RANS for a low-Mach airfoil case. Inspect the computed mean-flow field and compare it with reference data. Release qualification is still open.",
		tool: "OpenFOAM (C++, finite-volume) steady RANS / kOmegaSST; ParaView for the desktop view.",
		howTo: [
			"r run one point (live solver log) · p alpha-sweep → Analysis plots",
			"f surface/volume field · Shift+F p/U/Ma · g glyphs · s streamlines",
			"v open in ParaView · :foam <path> load a compatible case",
		],
		science:
			"A mesh, turbulence model and iterative solver produce the mean-flow estimate. Check wall treatment, mesh refinement, residuals, force history and measured reference data. A completed steady run alone does not establish accuracy or reliable stall prediction.",
		doc: "docs/guides/TOOLS.md",
	},
};

export function GuideOverlay() {
	// Guarded: runs only while this is the TOP open overlay — a raw handler
	// kept eating keys when another overlay stacked above the guide.
	useGuardedKeyboard("guide", (key) => {
		if (key.name === "escape" || key.name === "i" || key.name === "q" || key.sequence === "i") {
			closeGuide();
		}
	});

	if (!state.guideOpen) return null;
	const guide = (): PanelGuide => GUIDES[state.activeTab] ?? GUIDES.airfoils;

	return (
		<box
			position="absolute"
			top={2}
			left="8%"
			width="84%"
			height="92%"
			zIndex={200}
			border
			borderColor="#00aaff"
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
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					Guide · {guide().title}
				</text>
				<box flexGrow={1} />
				<text fg="#666666">i or Esc to close · ? for keys</text>
			</box>

			{/* Content */}
			<scrollbox flexGrow={1} minHeight={0} scrollX={false} focusable={false} paddingLeft={2} paddingRight={2} paddingTop={1} verticalScrollbarOptions={themedScrollbarOptions()}>
				<box flexDirection="column">
					<text fg="#888888" attributes={TextAttributes.BOLD}>
						WHAT IT IS
					</text>
					<text fg="#cccccc">{guide().what}</text>
					<box height={1} />

					<text fg="#888888" attributes={TextAttributes.BOLD}>
						THE TOOL
					</text>
					<text fg="#cccccc">{guide().tool}</text>
					<box height={1} />

					<text fg="#888888" attributes={TextAttributes.BOLD}>
						HOW TO USE IT
					</text>
					<For each={guide().howTo}>
						{(line) => <text fg="#00ff88">· {line}</text>}
					</For>
					<box height={1} />

					<text fg="#888888" attributes={TextAttributes.BOLD}>
						WHAT'S ACTUALLY HAPPENING
					</text>
					<text fg="#cccccc">{guide().science}</text>
					<box height={1} />

					<Show when={guide().history}>
						<text fg="#888888" attributes={TextAttributes.BOLD}>
							HISTORY
						</text>
						<text fg="#cccccc">{guide().history}</text>
						<box height={1} />
					</Show>

					<Show when={guide().links}>
						<text fg="#888888" attributes={TextAttributes.BOLD}>
							LEARN MORE
						</text>
						<For each={guide().links}>
							{(l) => (
								<text fg="#00aaff">
									· {l.label} — {l.url}
								</text>
							)}
						</For>
						<box height={1} />
					</Show>

					<box border={["top"]} borderColor="#333333" paddingTop={1} flexDirection="column">
						<text fg="#ffaa00">Full guide → {guide().doc}</text>
						<text fg="#666666">
							Also: docs/guides/LANGUAGES_AND_PERFORMANCE.md — why the solvers are
							C++/Fortran and this is TypeScript, and what that actually costs.
						</text>
					</box>
				</box>
			</scrollbox>
		</box>
	);
}
