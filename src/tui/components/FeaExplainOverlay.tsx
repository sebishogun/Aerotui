/**
 * FEA explain overlay (`i` in the Structures view) — a plain-language guide to
 * everything in the workbench: what a rib/spar/skin/mesh is, what load factor and
 * lift distribution mean, how von Mises stress, safety factor and tip deflection
 * tell you whether the wing holds, and what every key does. Written for someone
 * who's never touched FEA — the Learn-course voice (warm, precise, zero assumed
 * knowledge). Off by default; toggle with i, scroll with j/k, Esc closes.
 *
 * Registered in BLOCKING_OVERLAYS (the store single-source-of-truth rule).
 */
import { TextAttributes } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { For, Show } from "solid-js";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeFeaExplain, state } from "../stores/appStore";
import { themedScrollbarOptions } from "./ui";

interface Concept {
	term: string;
	body: string;
}

const CONCEPTS: Concept[] = [
	{
		term: "What this is",
		body:
			"You're building the skeleton inside a wing and checking it won't break. Real wings aren't solid — they're a thin skin over an internal frame of ribs and spars. Here you add that frame, turn it into a finite-element mesh, and solve for the stress when lift loads the wing. If the stress stays safely below what the material can take, the design holds.",
	},
	{
		term: "Rib",
		body:
			"A rib runs chordwise (nose-to-tail) — a slice across the wing. It holds the airfoil's shape and stops the skin buckling inward. More ribs = a stiffer, better-supported skin. Add one with b; h/l slide it along the span.",
	},
	{
		term: "Spar",
		body:
			"A spar runs spanwise (root-to-tip): the wing's main beam. It carries the bending from lift trying to fold the wings up over the fuselage — the single biggest structural job. Almost every wing has at least one. Add with p. (Kept forward of ~45% chord; an aft spar sits on the thin trailing edge and crashes the mesher.)",
	},
	{
		term: "Skin",
		body:
			"The outer surface. It carries shear and gives the wing its resistance to twisting. A bare skin with no ribs or spars is under-braced — the solver can't hold it steady and the run fails loudly. That's why you add a rib or spar before meshing or solving.",
	},
	{
		term: "Mesh",
		body:
			"The solver can't work on a smooth shape, so it chops the structure into thousands of small connected elements — the mesh — and solves the physics element by element. More elements = a finer, more accurate answer, but a slower solve. The node/element count reported after m tells you how fine it is. Press m to mesh.",
	},
	{
		term: "Load factor (n)",
		body:
			"How many times its own weight the wing must carry. Straight, level flight is n = 1. A hard turn or a gust might be n = 2.5 — the structure feels 2.5× the aircraft's weight as lift. You size the wing to survive a chosen limit n. Set it with the , and . keys.",
	},
	{
		term: "Design load",
		body:
			"The total lift the structure is sized for: weight × g × n. 120 kg at 2.5 g is about 2.9 kN. That's the force the solve spreads across the wing. Set the weight with [ and ].",
	},
	{
		term: "Lift distribution",
		body:
			"Lift isn't uniform across the span. ELLIPTICAL is the real, efficient shape — most lift near the root, tapering to nothing at the tip — and gives the correct, lower root bending moment. UNIFORM spreads it evenly (simpler, mildly conservative). TIP dumps it all at the tip (very conservative, worst-case bending). Elliptical is the honest default; cycle with v.",
	},
	{
		term: "Material",
		body:
			"What the frame is made of. Each has a YIELD STRENGTH — the stress at which it starts to bend permanently. Aluminium (light, the classic), Steel (strong but heavy), Titanium (strong and light, expensive), CFRP (carbon fibre, very stiff for its weight). Cycle with c; the solve re-runs so you see the effect immediately.",
	},
	{
		term: "von Mises stress",
		body:
			"Stress at a point is complicated — the material is pulled and sheared in several directions at once. The von Mises stress boils all of that into ONE number you can compare directly against the yield strength. The coloured render maps it: cool = low, warm = high. The PEAK is what matters — that's where the wing is closest to failing.",
	},
	{
		term: "Safety factor (SF)",
		body:
			"Yield strength ÷ peak von Mises stress. SF = 1 means the wing is right at the edge of yielding; below 1 it fails; above 1 it has margin. Aircraft typically want about 1.5 — a 50% cushion for the unknown. The wizard (w) sizes to a target SF and reports PASS or FAIL.",
	},
	{
		term: "Tip deflection",
		body:
			"How far the wingtip bends under load, in mm. A wing can be strong enough never to yield yet still too floppy — big deflections change the aerodynamics and feel alarming to fly. It's reported next to the stress after every solve.",
	},
	{
		term: "The wizard (w)",
		body:
			"One press sizes the current structure for the chosen flight load (weight × n) with the selected lift distribution and material, then tells you PASS/FAIL against your target safety factor. The fast way to answer 'does this frame hold?' without meshing and solving by hand.",
	},
	{
		term: "The 3D view",
		body:
			"The faint grid is a ground reference so you can judge size — each cell is a fixed number of metres, shown in the status line. The three coloured ticks are the axes: red = span, green = up, blue = chord. Drag or use the arrows to rotate, -/= to zoom, 0 to reset. t switches the colour between stress and displacement; d exaggerates the bent shape so you can see how it deflects; G toggles the grid.",
	},
	{
		term: "History & export",
		body:
			"Every mesh, solve and wizard run is saved. H opens the run history — browse past runs, re-view their render, recreate a structure to iterate, or export it. e exports the current view: a PNG of exactly what's on screen, plus the per-node results as CSV and a summary as JSON, into your data folder.",
	},
];

const KEYS: { k: string; d: string }[] = [
	{ k: "n", d: "add a structure (needs a wing from Create · c)" },
	{ k: "b / p", d: "add a rib / spar" },
	{ k: "h / l", d: "move the selected part along the span/chord" },
	{ k: "x", d: "delete the selected part" },
	{ k: "m / s / w", d: "mesh · solve (CalculiX) · aero-structural wizard" },
	{ k: "c / v", d: "cycle material · cycle lift distribution" },
	{ k: "[ ] · , .", d: "weight ∓10 kg · load factor ∓0.5 g" },
	{ k: "-/= · 0", d: "zoom out/in · reset the view" },
	{ k: "G · t · d", d: "toggle grid · field (stress/disp) · deformed shape" },
	{ k: "drag / arrows", d: "rotate the model" },
	{ k: "H · e", d: "run history · export render + data" },
	{ k: "i · Esc", d: "this guide · close" },
];

export function FeaExplainOverlay() {
	const renderer = useRenderer();
	// The scrollbox isn't a focusable widget here, so drive its scroll directly by
	// nudging scrollTop on the element (the setter clamps to content) — the pattern
	// LearnOverlay uses. j/k line, d/u or PageUp/Dn page, g/G ends.
	const scrollBy = (delta: number): void => {
		const sb = renderer.root.findDescendantById("fea-explain-scroll") as unknown as {
			scrollTop: number;
		} | null;
		if (sb) sb.scrollTop = Math.max(0, sb.scrollTop + delta);
	};
	const scrollEnd = (toBottom: boolean): void => {
		const sb = renderer.root.findDescendantById("fea-explain-scroll") as unknown as {
			scrollTop: number;
		} | null;
		if (sb) sb.scrollTop = toBottom ? 1_000_000 : 0; // setter clamps to max/0
	};

	useGuardedKeyboard("fea-explain", (key) => {
		if (key.name === "escape" || key.name === "q" || key.name === "i") return closeFeaExplain();
		if (key.name === "j" || key.name === "down") return scrollBy(3);
		if (key.name === "k" || key.name === "up") return scrollBy(-3);
		if (key.name === "d" || key.name === "pagedown" || key.name === "space") return scrollBy(18);
		if (key.name === "u" || key.name === "pageup") return scrollBy(-18);
		if (key.name === "g") return scrollEnd(key.shift);
	});

	return (
		<Show when={state.feaExplainOpen}>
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
				<box
					height={3}
					border={["bottom"]}
					borderColor="#333333"
					paddingLeft={2}
					paddingRight={2}
					flexDirection="row"
					alignItems="center"
				>
					<text fg="#00aaff" attributes={TextAttributes.BOLD}>
						FEA Structures — how it works
					</text>
					<box flexGrow={1} />
					<text fg="#666666">j/k scroll · i or Esc to close</text>
				</box>

				<scrollbox id="fea-explain-scroll" flexGrow={1} minHeight={0} scrollX={false} focusable={false} paddingLeft={2} paddingRight={2} paddingTop={1} verticalScrollbarOptions={themedScrollbarOptions()}>
					<box flexDirection="column">
						<text fg="#8a94a4">
							New to this? Read top to bottom — it assumes nothing. Everything on the
							screen is defined here, plus what every key does.
						</text>
						<box height={1} />
						<For each={CONCEPTS}>
							{(c) => (
								<box flexDirection="column" marginBottom={1}>
									<text fg="#00ff88" attributes={TextAttributes.BOLD}>
										{c.term}
									</text>
									<text fg="#cccccc">{c.body}</text>
								</box>
							)}
						</For>

						<box border={["top"]} borderColor="#333333" paddingTop={1} flexDirection="column">
							<text fg="#888888" attributes={TextAttributes.BOLD}>
								KEYS
							</text>
							<For each={KEYS}>
								{(row) => (
									<box flexDirection="row">
										<text fg="#00d0ff">{row.k.padEnd(16)}</text>
										<text fg="#aaaaaa">{row.d}</text>
									</box>
								)}
							</For>
						</box>
					</box>
				</scrollbox>
			</box>
		</Show>
	);
}
