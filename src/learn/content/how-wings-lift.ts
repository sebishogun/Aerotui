/**
 * Module: How a Wing Makes Lift — three correct stories and one myth.
 *
 * Lift is notorious for bad explanations. This module unlearns the equal-transit
 * myth, then builds the two standard rigorous accounts — the Cambridge
 * streamline-curvature / circulation view and the NASA flow-turning / momentum
 * view — shows they are the same physics in different bookkeeping, and pins down
 * what the Coandă effect does and does not explain.
 */

import type { Module } from "../types";

export const HOW_WINGS_LIFT: Module = {
	id: "how-wings-lift",
	title: "How a Wing Makes Lift",
	subtitle: "Three correct stories, one myth, and why they all agree",
	level: "intro",
	minutes: 16,
	sections: [
		{
			id: "the-myth",
			title: "The myth to unlearn: equal transit time",
			summary: "Why 'the top is longer so the air goes faster' is wrong.",
			blocks: [
				{
					kind: "image",
					asset: "airfoil-nomenclature-cleynen-cc0.png",
					alt: "Labelled airfoil: chord line, mean camber line, leading and trailing edge, upper and lower surface, max thickness and camber, and the angle of attack between the chord and the relative wind.",
					caption: "The vocabulary used throughout this module — chord, camber line, leading/trailing edge, and the angle of attack α between the chord and the relative wind. Press d to view full-screen.",
					credit: "Olivier Cleynen — CC0 / public domain (Wikimedia Commons).",
				},
				{
					kind: "prose",
					text: "The popular story says: the upper surface is longer, so air over the top must travel faster to 'meet up' with the air underneath at the trailing edge; faster air → lower pressure (Bernoulli) → lift. Two of those clauses are simply false.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"There is no rule that the two halves must meet. Particles that split at the leading edge never have to rejoin — and they don't.",
						"Measured and computed flows show the top air arrives at the trailing edge MUCH sooner than the bottom air, not at the same time. The speed-up is real and large; the reason given is invented.",
						"Flat plates and symmetric airfoils — equal path lengths — make plenty of lift at angle of attack. Length has nothing to do with it.",
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Bernoulli is not the myth. Bernoulli is correct and useful. The myth is the made-up REASON for the speed difference (equal transit). Keep Bernoulli; throw out the story.",
				},
				{ kind: "citation", sources: ["babinsky", "nasa_lift"], note: "Both Cambridge (Babinsky) and NASA explicitly debunk equal-transit-time." },
			],
		},
		{
			id: "bernoulli-validity",
			title: "When you may use Bernoulli — and when you may not",
			summary:
				"Bernoulli holds ALONG a streamline; comparing ACROSS streamlines is only legal in irrotational flow.",
			blocks: [
				{
					kind: "prose",
					text: "The myth misuses Bernoulli, so before we rebuild the explanation we have to be precise about what Bernoulli actually licenses. For steady, inviscid, incompressible flow, Bernoulli's equation says a particular sum is constant — but only as you move ALONG a single streamline:",
				},
				{
					kind: "math",
					display: true,
					latex: "p + \\tfrac{1}{2}\\rho V^2 + \\rho g z = H \\quad\\text{(constant along one streamline)}",
					unicode: "p + ½ρV² + ρgz = H   (constant ALONG a streamline)",
				},
				{
					kind: "prose",
					text: "The subtlety that wrecks naïve lift arguments: the constant H can be DIFFERENT on different streamlines. To compare the pressure on a streamline over the top with one underneath — i.e. to use Bernoulli ACROSS streamlines — you need H to be the same everywhere. That is true only when the flow is irrotational, ∇×u = 0.",
				},
				{
					kind: "ascii",
					art: [
						"  along a streamline            across streamlines",
						"  ───────────────▶  H₁          ───────────────▶  H₁",
						"     (Bernoulli OK,            ───────────────▶  H₂",
						"      always)                  ───────────────▶  H₃",
						"                               H₁ = H₂ = H₃ ONLY if ∇×u = 0",
					].join("\n"),
					diagramId: "bernoulli",
					caption: "Bernoulli is always valid along a streamline; across streamlines only if irrotational.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is exactly why circulation theory is allowed to invoke Bernoulli. The OUTER flow that a panel method solves is modelled as irrotational (∇×u = 0), so one Bernoulli constant covers the whole field and surface speed ⇄ surface pressure everywhere. The catch is real but lives elsewhere — see below.",
				},
				{
					kind: "prose",
					text: "Where does it break? Inside the boundary layer the flow is strongly rotational (viscosity generates vorticity), so you may NOT carry one Bernoulli constant across it. Crocco's theorem makes the link explicit — gradients of total enthalpy and entropy are tied to vorticity:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\nabla H_0 = T\\,\\nabla s + \\mathbf{u}\\times\\boldsymbol{\\omega}",
					unicode: "∇H₀ = T ∇s + u × ω      (Crocco: vorticity ω drives changes in total enthalpy across streamlines)",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "So the honest statement is: Bernoulli is fine for the inviscid outer field (irrotational ⇒ one constant ⇒ surface pressures follow surface speeds), and you treat the thin rotational boundary layer separately — which is precisely Prandtl's split and what XFOIL's viscous coupling does.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "batchelor", "babinsky"], note: "Bernoulli's domain of validity; rotational vs irrotational flow; Crocco's theorem." },
			],
		},
		{
			id: "cambridge",
			title: "The Cambridge way: streamline curvature + circulation",
			summary: "Curved streamlines demand pressure gradients; circulation sets the strength.",
			blocks: [
				{
					kind: "prose",
					text: "Babinsky's framing (Cambridge) starts from a fact you can derive from Newton's law for a fluid: if a streamline is curved, there MUST be a pressure gradient across it, with pressure rising as you move away from the centre of curvature. The fluid needs a net force to turn, and pressure supplies it.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\partial p}{\\partial n} = \\rho \\frac{V^2}{R}",
					unicode: "∂p/∂n = ρ V² / R    (pressure rises moving outward across a streamline of radius R)",
					caption: "Streamline-curvature relation. n points away from the centre of curvature.",
				},
				{
					kind: "prose",
					text: "Over the top of a wing the streamlines bow upward (convex), curving around the surface. Move from the surface outward toward the far field, where pressure is atmospheric — pressure INCREASES outward, so at the surface it must be BELOW atmospheric: suction. Under the wing the curvature and gradient run the other way: higher pressure. Integrate the pressure difference over the area and you have lift. No path-length argument anywhere.",
				},
				{
					kind: "ascii",
					art: [
						"   TOP: streamlines bunch up  ->  flow SPEEDS UP  ->  pressure DROPS (suction)",
						"   ----------------------------------------------------------------->",
						"   -----------____                                  ____------------>",
						"   U_inf  __--    --__         _______         __--    --__      ^",
						"   ---->  /           --______/       \\______--           \\     | LIFT",
						"   .....o(           <    a i r f o i l    >           )....     |",
						"   ---->  \\           __------\\_______/------__           /     v",
						"   -----------____--                       --____------------>",
						"   ----------------------------------------------------------------->",
						"   BOTTOM: streamlines spread out  ->  flow SLOWS  ->  pressure RISES",
						"",
						"   o = stagnation point (flow splits)    net push (high below - low above) = LIFT ^",
					].join("\n"),
					diagramId: "streamlines",
					caption: "Curved streamlines ⇒ pressure gradients ⇒ suction on top, higher pressure below ⇒ lift. Tighter spacing over the top = faster flow = lower pressure (Bernoulli, used correctly because the outer flow is irrotational).",
				},
				{
					kind: "image",
					asset: "naca0012-streamlines-belisle-pd.png",
					alt: "Potential-flow streamlines around a NACA 0012 airfoil at 11 degrees angle of attack — the flow is turned and the streamlines crowd over the upper surface.",
					caption: "Potential-flow streamlines around a NACA 0012 at 11° AoA — the flow is turned, streamlines bunch over the top.",
					credit: "© Michael Belisle — public domain (Wikimedia Commons).",
				},
				{
					kind: "prose",
					text: "Where does the speed-up (and hence Bernoulli's low pressure) come from quantitatively? Circulation. Define the circulation Γ as the line integral of velocity around the airfoil; the Kutta–Joukowski theorem ties lift per span directly to it:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\Gamma = \\oint_C \\mathbf{u}\\cdot d\\mathbf{l}, \\qquad L' = \\rho_\\infty U_\\infty \\Gamma",
					unicode: "Γ = ∮ u·dl ,    L′ = ρ∞ U∞ Γ   (Kutta–Joukowski: lift per unit span)",
				},
				{
					kind: "prose",
					text: "The sharp trailing edge fixes how much circulation develops (the Kutta condition: the flow leaves the trailing edge smoothly, not whipping around it). That is precisely what a panel method like XFOIL imposes to compute lift.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "See it in AeroTUI: fetch the Cp distribution (press c) and look at the upper-surface suction peak — that negative Cp IS the streamline-curvature suction. CPmin and the critical Mach (:crit) come straight from it.",
				},
				{ kind: "citation", sources: ["babinsky", "anderson_fundamentals"], note: "Streamline curvature; circulation and the Kutta–Joukowski theorem." },
			],
		},
		{
			id: "nasa",
			title: "The NASA way: flow turning + Newton's third law",
			summary: "A wing pushes air down; the air pushes the wing up by equal reaction.",
			blocks: [
				{
					kind: "prose",
					text: "NASA's preferred framing is momentum bookkeeping. A lifting wing deflects a large mass of air downward (downwash). By Newton's third law, imparting downward momentum to the air produces an equal and opposite upward force on the wing. Lift equals the rate at which downward momentum is added to the flow:",
				},
				{
					kind: "ascii",
					diagramId: "downwash",
					caption: "Flow turning: the wing deflects the oncoming air downward (downwash). By Newton's third law, pushing air down pushes the wing up — that reaction is lift.",
					art: [
						"   flow in            ^ LIFT (reaction)",
						"   ----->   _____     |",
						"   ----->  /     ----<##airfoil##>___",
						"   ----->                            ----____",
						"   ----->                                    ----->  (air leaves",
						"                                                      angled DOWN)",
						"   push the air DOWN  ->  the air pushes the wing UP   (Newton's 3rd law)",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "L = \\frac{d}{dt}\\big(m\\, v_{\\text{down}}\\big) = \\dot{m}\\, \\Delta v_{\\text{down}}",
					unicode: "L = d/dt (m · v_down) = ṁ · Δv_down   (lift = rate of downward momentum added)",
				},
				{
					kind: "prose",
					text: "This view is exact and is the natural one for finite wings, propellers and rotors (it leads straight into momentum / actuator-disk theory). It also makes induced drag obvious: the energy you put into the downwash is a cost you pay for lift.",
				},
				{ kind: "citation", sources: ["nasa_lift", "drela_flight"], note: "Flow-turning / momentum view of lift and downwash." },
			],
		},
		{
			id: "reconcile",
			title: "They're the same physics (and where Coandă fits)",
			summary: "Pressure and momentum are two ledgers for one event; Coandă is a side actor.",
			blocks: [
				{
					kind: "prose",
					text: "Pressure-difference (Cambridge) and momentum-flux (NASA) are not competing theories — they are two consistent ways to total up the same force. The wing turns the flow; turning requires curved streamlines; curved streamlines require pressure gradients; the integrated pressure is the force; that force is exactly the reaction to the downward momentum imparted. Choose whichever ledger answers your question: surface pressures (Cp, panel methods) or far-field momentum (downwash, induced drag).",
				},
				{
					kind: "math",
					display: true,
					latex: "\\underbrace{\\oint p\\,\\hat{n}\\,dS}_{\\text{pressure ledger}} \\;=\\; L \\;=\\; \\underbrace{\\dot{m}\\,\\Delta v_{\\text{down}}}_{\\text{momentum ledger}}",
					unicode: "∮ p n̂ dS   =   L   =   ṁ Δv_down      (same L, two ledgers)",
				},
				{
					kind: "heading",
					text: "The Coandă effect — what it actually is",
					level: 3,
				},
				{
					kind: "prose",
					text: "The Coandă effect is the tendency of a jet to stay attached to and follow a nearby curved surface (a fluid jet bending around the back of a spoon). It is real and viscous in origin: the jet entrains surrounding fluid, a low-pressure region forms between jet and surface, and the jet is held to the wall as it curves.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Coandă is often over-claimed as THE explanation of lift. For an ordinary wing in free air it's the wrong tool: there is no wall-bounded jet — the air follows the surface because of the boundary layer and the pressure field, not Coandă. Coandă genuinely matters for blown flaps and circulation-control wings, where a real jet is blown over a curved surface.",
				},
				{
					kind: "prose",
					text: "So: a wing makes the air follow its curved upper surface (boundary layer staying attached), which curves the streamlines, which sets up suction, which both lowers the pressure (Bernoulli, correctly) and turns the flow downward (momentum). When the boundary layer can no longer stay attached against the adverse pressure gradient, the flow separates — that is stall, and AeroTUI's BL panel and e^N transition model are about predicting exactly that limit.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Circulation & Vorticity — the quantitative 'why the top is faster'", moduleId: "circulation", sectionId: "what-is-circulation" },
						{ label: "The Boundary Layer — separation & stall, the limit of all this", moduleId: "boundary-layer", sectionId: "separation" },
						{ label: "Steady Flight — turning lift into the L = W balance", moduleId: "steady-flight", sectionId: "four-forces" },
					],
				},
				{
					kind: "links",
					items: [
						{ label: "Babinsky — 'How do wings work?' (Cambridge, the classic paper)", url: "https://doi.org/10.1088/0031-9120/38/6/001" },
						{ label: "NASA Glenn — Beginner's Guide to Aeronautics (Lift)", url: "https://www.grc.nasa.gov/www/k-12/airplane/lift1.html" },
						{ label: "MIT OCW 16.100 — Aerodynamics", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/" },
					],
				},
				{ kind: "citation", sources: ["babinsky", "nasa_lift", "schlichting"], note: "Equivalence of the pressure and momentum accounts; correct scope of the Coandă effect." },
			],
		},
	],
};
