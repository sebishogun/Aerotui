/**
 * Module: How a Wing Makes Lift — three correct stories and one myth.
 *
 * Lift is notorious for bad explanations. This module unlearns the equal-transit
 * myth, is precise about exactly what Bernoulli does and does not license, then
 * builds the two standard rigorous accounts — the Cambridge streamline-curvature
 * / circulation view and the NASA flow-turning / momentum view — shows they are
 * the same physics in different bookkeeping, and pins down what the Coandă effect
 * does and does not explain.
 *
 * Along the way it derives the streamline-curvature relation from Newton's second
 * law, states the Kutta–Joukowski theorem L' = ρ V Γ and shows how a sharp
 * trailing edge plus a whisper of viscosity SELECT the circulation (the Kutta
 * condition, the starting vortex, Kelvin's theorem), and connects the angle of
 * attack, camber and stagnation points to the numbers you actually read off in
 * AeroTUI (the Cp curve, c_l). Worked problems compute Γ from a target lift,
 * estimate the downwash from momentum, and get c_l from thin-airfoil theory.
 */

import type { Module } from "../types";

export const HOW_WINGS_LIFT: Module = {
	id: "how-wings-lift",
	title: "How a Wing Makes Lift",
	subtitle: "Three correct stories, one myth, and why they all agree",
	level: "intro",
	minutes: 40,
	sections: [
		{
			id: "airfoil-geometry",
			title: "Airfoil geometry: reading the name",
			summary: "Chord, camber, thickness — and how to decode 'NACA 2412' at a glance.",
			blocks: [
				{
					kind: "prose",
					text: "Before any theory of lift, learn to read an airfoil the way an engineer does. An airfoil section is described by a handful of geometric quantities, and for the classic NACA families those quantities are encoded directly in the name — so 'NACA 2412' is not a serial number, it is a complete specification you can decode at a glance.",
				},
				{
					kind: "image",
					asset: "airfoil-nomenclature-cleynen-cc0.png",
					alt: "Labelled airfoil: chord line, mean camber line, leading and trailing edge, upper and lower surface, max thickness and camber, and the angle of attack between the chord and the relative wind.",
					caption: "The vocabulary used throughout the course — chord (the straight line nose to tail), mean camber line (the midline between the surfaces), thickness (measured perpendicular to the chord), leading/trailing edge, and the angle of attack α between the chord and the relative wind. Press d to view full-screen.",
					credit: "Olivier Cleynen — CC0 / public domain (Wikimedia Commons).",
				},
				{ kind: "heading", text: "The NACA 4-digit code", level: 3 },
				{
					kind: "math",
					display: true,
					latex: "\\text{NACA } \\underbrace{2}_{m}\\,\\underbrace{4}_{p}\\,\\underbrace{12}_{tt}:\\quad m=2\\%\\ \\text{camber},\\;\\; p=40\\%\\ \\text{chord},\\;\\; t/c=12\\%",
					unicode: "NACA 2 4 12  →  max camber m = 2% of chord, located at p = 40% chord, thickness t/c = 12%",
					caption: "First digit: maximum camber in percent of chord. Second: its chordwise position in tenths of chord. Last two: maximum thickness in percent. This is exactly how AeroTUI's generator parses the name.",
				},
				{
					kind: "list",
					items: [
						"NACA 0012 — zero camber (the leading '00'): a symmetric section, 12% thick. No lift at α = 0 by symmetry; the standard test-case airfoil.",
						"NACA 2412 — 2% camber at 40% chord, 12% thick: the gentle general-aviation classic used throughout this course.",
						"NACA 4415 — 4% camber at 40%, 15% thick: more camber and depth, a high-lift workhorse for slow aircraft and small wind turbines.",
					],
				},
				{
					kind: "prose",
					text: "What the two knobs do, ahead of the theory that explains why. CAMBER (curving the midline) makes the section lift at zero angle of attack — it shifts the whole lift curve left, setting a negative zero-lift angle α_L0, at the price of a stronger nose-down pitching moment. THICKNESS mostly serves the structure (spar depth grows with t/c) and softens the stall by rounding the leading edge; the price appears at speed, where a thicker section has a deeper suction peak and therefore a lower critical Mach number. Neither digit is aesthetic — each one moves the polar in a direction you can now predict and then verify with one analysis run.",
				},
				{ kind: "heading", text: "Beyond four digits", level: 3 },
				{
					kind: "prose",
					text: "The NACA 5-digit series (e.g. 23012) packs in a design lift coefficient: the first digit times 0.15 gives the design c_l (2 → 0.3), the next two are twice the camber position in percent (30 → 15% chord), and the last two are thickness again (12%). The later 6-series (e.g. 63-412) was shaped for laminar flow — you met its 63(4)-xxx members among the wind-turbine sections. Modern practice often skips named families entirely and parameterizes the shape directly: the Kulfan/CST scheme writes the surface as a class function √x·(1−x) times a small set of Bernstein-polynomial weights, so a dozen numbers describe any realistic airfoil smoothly. AeroTUI implements CST natively — it can fit Kulfan weights to any loaded airfoil and regenerate coordinates from them, and the genetic optimizer's research-grade upgrade path is exactly 'more CST weights as genes'.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "In AeroTUI: type any 4-digit name and the section is generated on the fly (`aerotui analyze \"NACA 2412\" …`, or the browser's search); the library also carries the UIUC coordinate database, and any .dat file loads directly. Decode the name first and you already know roughly what polar to expect before the solver runs.",
				},
				{
					kind: "problem",
					prompt: "Decode NACA 4415 and NACA 0012: camber, camber position, thickness. Which one lifts at α = 0, in which direction is its α_L0 shifted, and which of the two would you expect to stall more gently?",
					given: ["4-digit code: m (%) · p (tenths of chord) · tt (%)"],
					hint: "Symmetry means no lift at zero angle. Thickness rounds the leading edge.",
					working: [
						"4415: m = 4% camber, at p = 40% chord, t/c = 15%",
						"0012: m = 0 (symmetric), t/c = 12%",
						"Camber → lift at α = 0 → α_L0 < 0 for the 4415; the 0012 has α_L0 = 0 by symmetry",
					],
					answer: "The 4415 lifts at zero angle (α_L0 is a few degrees negative) and, being both thicker and blunter-nosed, stalls more gently; the 0012 is symmetric — no lift until you tilt it. Verify with `aerotui compare \"NACA 0012\" \"NACA 4415\" -a 0`: the 0012 returns c_l ≈ 0, the 4415 does not.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — camber's α_L0 on the lift curve", moduleId: "steady-flight", sectionId: "lift-curve" },
						{ label: "Compressibility — why thickness lowers the critical Mach", moduleId: "compressibility", sectionId: "critical-mach" },
						{ label: "Genetic Optimization — CST weights as a research-grade genome", moduleId: "genetic-optimization", sectionId: "encoding-fitness" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "kulfan_cst", "nasa_lift"], note: "NACA nomenclature (Anderson ch. 4); Kulfan's CST parameterization." },
			],
		},
		{
			id: "the-myth",
			title: "The myth to unlearn: equal transit time",
			summary: "Why 'the top is longer so the air goes faster' is wrong.",
			blocks: [
				{
					kind: "prose",
					text: "The popular story says: the upper surface is longer, so air over the top must travel faster to 'meet up' with the air underneath at the trailing edge; faster air → lower pressure (Bernoulli) → lift. That story fails on three counts.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"There is no rule that the two halves must meet. Particles that split at the leading edge never have to rejoin — and they don't.",
						"Measured and computed flows show the top air arrives at the trailing edge much sooner than the bottom air, not at the same time. The speed-up is real and large; the reason given is invented.",
						"Flat plates and symmetric airfoils — equal path lengths — make plenty of lift at angle of attack. Length has nothing to do with it.",
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Bernoulli is not the myth. Bernoulli is correct and useful. The myth is the made-up REASON for the speed difference (equal transit). Keep Bernoulli; throw out the story.",
				},
				{
					kind: "prose",
					text: "Why does this story survive? It is short, it name-drops a real principle (Bernoulli), and it lands on the right answer — the top of the airfoil really is lower pressure. Being right about the destination hides the fact that the route is nonsense. Textbooks copy it from one another, and it feels satisfying because it seems to hand you a MECHANISM for the speed-up. But a made-up mechanism that happens to point the right way is still a misconception, and it makes wrong predictions the moment you lean on it.",
				},
				{
					kind: "prose",
					text: "You can even show the myth predicts the wrong number, not merely the wrong reason. A typical airfoil's upper surface is only a few percent longer than its lower surface. If the two flows really had to cover those unequal paths in equal time, the top would be only a few percent faster — and Bernoulli would then give a suction far too small to hold an aircraft up, short by a large factor. The measured and computed speed-up over the top is far larger than the length ratio, precisely because nothing forces equal transit: the upper-surface air reaches the trailing edge well ahead of the lower-surface air.",
				},
				{
					kind: "callout",
					tone: "history",
					text: "Even Einstein got lift wrong. In 1916 he proposed a humped 'cat's-back' airfoil reasoned from a naive thickness-and-Bernoulli argument; built and flight-tested, it was a poor wing, and he later called the episode a folly. Getting lift right needed circulation theory (Lanchester, Kutta, Joukowski) and the boundary layer (Prandtl) — not a path-length story.",
				},
				{ kind: "citation", sources: ["anderson_history"], note: "Einstein's 1916 airfoil episode and the pre-circulation confusion over lift (Anderson, A History of Aerodynamics)." },
				{
					kind: "callout",
					tone: "insight",
					text: "See it in AeroTUI: a flat plate and a symmetric NACA 0012 have IDENTICAL upper and lower path lengths, yet `aerotui analyze 'NACA 0012' -a 6` returns a healthy positive CL. Equal path length, plenty of lift — the length argument is dead on arrival. What made the lift was the tilt (angle of attack), not any difference in distance.",
				},
				{
					kind: "prose",
					text: "So keep the observation — top faster, lower pressure — and throw out the invented reason for it. The rest of this module supplies the real reasons, three of them, all mutually consistent: pressure gradients across curved streamlines, a net circulation the wing carries, and the downward turning of the air. First, though, we pin down exactly when Bernoulli is even allowed to be used.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Circulation & Vorticity — the honest, quantitative 'why the top is faster'", moduleId: "circulation", sectionId: "what-is-circulation" },
						{ label: "Steady Flight — the lift curve c_l(α): lift comes from tilt, not path length", moduleId: "steady-flight", sectionId: "lift-curve" },
					],
				},
				{ kind: "citation", sources: ["babinsky", "nasa_lift", "nasa_wrong1"], note: "Both Cambridge (Babinsky) and NASA explicitly debunk equal-transit-time; NASA's Incorrect Lift Theory page is the canonical takedown." },
			],
		},
		{
			id: "bernoulli-validity",
			title: "When you may use Bernoulli — and when you may not",
			summary:
				"Bernoulli holds along a streamline; comparing across streamlines is only legal in irrotational flow.",
			blocks: [
				{
					kind: "prose",
					text: "The myth misuses Bernoulli, so before we rebuild the explanation we have to be precise about what Bernoulli actually licenses — and where it comes from, because it is not an axiom but a two-line consequence of Newton's law. Take the steady, inviscid momentum equation (Euler's equation) and follow a fluid parcel along its streamline, with s the arc length: the parcel's acceleration is u·du/ds, and the forces per volume along the path are the pressure gradient and gravity's component:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\rho u\\frac{du}{ds} = -\\frac{dp}{ds} - \\rho g\\frac{dz}{ds}\\;\\;\\Longrightarrow\\;\\;\\frac{d}{ds}\\Big(p + \\tfrac12\\rho u^2 + \\rho g z\\Big) = 0",
					unicode: "ρu·du/ds = −dp/ds − ρg·dz/ds     ⇒     d/ds ( p + ½ρu² + ρgz ) = 0",
					caption: "Euler's equation along a streamline, integrated once (ρ constant). The bracketed sum cannot change as you move downstream — that sum is Bernoulli's constant H.",
				},
				{
					kind: "prose",
					text: "So for steady, inviscid, incompressible flow, Bernoulli's equation is that first integral — a particular sum is constant, but only as you move along a single streamline:",
				},
				{
					kind: "prose",
					text: "A vocabulary check, because every statement here hinges on it. A STREAMLINE is a curve that is everywhere tangent to the velocity — the path you would trace by drifting with the flow, or the line a thin streak of smoke draws in steady conditions. 'Along a streamline' means moving downstream with the fluid; 'across streamlines' means stepping sideways to the neighbouring streak. Bernoulli's constant H is bolted to a single streamline; whether you may carry it sideways is the whole question.",
				},
				{
					kind: "math",
					display: true,
					latex: "p + \\tfrac{1}{2}\\rho V^2 + \\rho g z = H \\quad\\text{(constant along one streamline)}",
					unicode: "p + ½ρV² + ρgz = H   (constant ALONG a streamline)",
				},
				{
					kind: "prose",
					text: "The subtlety that wrecks naïve lift arguments: the constant H can be different on different streamlines. To compare the pressure on a streamline over the top with one underneath — i.e. to use Bernoulli across streamlines — you need H to be the same everywhere. That is true only when the flow is irrotational, ∇×u = 0.",
				},
				{
					kind: "prose",
					text: "'Irrotational' (∇×u = 0) has a hands-on meaning too: drop an imaginary tiny paddle-wheel into the flow and it is carried along and stretched, but it does not spin about its own center. A flow can be curved, fast and accelerating and still be irrotational — curvature is not spin. Vorticity ω = ∇×u is that local spin, and in aerodynamics it is manufactured almost entirely at solid walls by viscosity and then trapped in the thin boundary layer and the wake. Everywhere else the flow is, to excellent approximation, irrotational — which is exactly the license Bernoulli needs to tie surface speed to surface pressure across the whole outer field at once.",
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
					text: "This is exactly why circulation theory is allowed to invoke Bernoulli. The outer flow that a panel method solves is modeled as irrotational (∇×u = 0), so one Bernoulli constant covers the whole field and surface speed ⇄ surface pressure everywhere. The catch is real but lives elsewhere — see below.",
				},
				{
					kind: "prose",
					text: "Where does it break? Inside the boundary layer the flow is strongly rotational (viscosity generates vorticity), so you may not carry one Bernoulli constant across it. Crocco's theorem makes the link explicit — gradients of total enthalpy and entropy are tied to vorticity:",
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
				{
					kind: "prose",
					text: "In that irrotational outer flow, Bernoulli is most useful written as the pressure COEFFICIENT. Applying p + ½ρV² = p∞ + ½ρU∞² along a streamline that arrives from far upstream, and rearranging, gives a clean, dimensionless link between local speed and local pressure:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_p \\equiv \\frac{p-p_\\infty}{\\tfrac12\\rho U_\\infty^2} = 1-\\left(\\frac{V}{U_\\infty}\\right)^2",
					unicode: "C_p ≡ (p − p∞) / (½ρU∞²) = 1 − (V/U∞)²      (incompressible, irrotational)",
					caption: "The pressure coefficient. V is the local speed; U∞ is the freestream speed; p∞ the freestream (static) pressure.",
				},
				{
					kind: "prose",
					text: "Read it straight off: anywhere the flow is faster than the freestream (V > U∞) the pressure coefficient is NEGATIVE — suction; at a stagnation point where the flow is brought to rest (V = 0) it takes its maximum, Cp = +1. If the flow over the top of a wing runs at 1.4 U∞, then Cp = 1 − 1.4² = −0.96: almost a full dynamic pressure of suction. That single formula is what converts a computed velocity field into the Cp curve AeroTUI draws.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "In AeroTUI: the Cp curve you fetch with c is literally this equation applied point-by-point around the surface. The deep negative dip near the nose on the upper surface is the suction peak; :crit reports its minimum value (CPmin) and the freestream Mach number at which that peak first reaches sonic conditions (the critical Mach number).",
				},
				{
					kind: "xref",
					items: [
						{ label: "Governing Equations — the ∇ operator and vorticity ∇×u", moduleId: "governing-equations", sectionId: "del-operator" },
						{ label: "Circulation & Vorticity — ω = ∇×u, where all the rotation lives", moduleId: "circulation", sectionId: "vorticity" },
					],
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
					text: "Babinsky's framing (Cambridge) starts from a fact you can derive from Newton's law for a fluid: if a streamline is curved, there must be a pressure gradient across it, with pressure rising as you move away from the center of curvature. The fluid needs a net force to turn, and pressure supplies it.",
				},
				{
					kind: "prose",
					text: "Where does that relation come from? Newton's second law, applied to a fluid parcel riding a curved streamline. A parcel moving at speed V on a path of radius of curvature R has a centripetal acceleration V²/R directed toward the center of the curve; something must supply the inward force that bends its path. In an inviscid flow the only candidate is a pressure difference across the parcel. Balance the net pressure force on a thin parcel (thickness dn measured across the streamlines, face area dA) against its mass times that acceleration:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\partial p}{\\partial n}\\,(dn\\,dA) \\;=\\; (\\rho\\,dn\\,dA)\\,\\frac{V^2}{R}",
					unicode: "(∂p/∂n)·(dn dA)  =  (ρ dn dA)·V²/R      (net pressure force = mass × centripetal accel)",
					caption: "Force balance across a fluid parcel on a curved streamline; n points away from the center of curvature.",
				},
				{
					kind: "prose",
					text: "The common volume dn·dA cancels, the parcel's own size drops out, and what is left is purely local — the streamline-curvature relation below. Read it as cause and effect: a tight turn (small R) demands a strong cross-stream pressure gradient; and conversely, wherever you see curved streamlines you know a pressure gradient is present, pointing away from the center of the turn.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\partial p}{\\partial n} = \\rho \\frac{V^2}{R}",
					unicode: "∂p/∂n = ρ V² / R    (pressure rises moving outward across a streamline of radius R)",
					caption: "Streamline-curvature relation. n points away from the center of curvature.",
				},
				{
					kind: "prose",
					text: "Over the top of a wing the streamlines bow upward (convex), curving around the surface. Move from the surface outward toward the far field, where pressure is atmospheric — pressure INCREASES outward, so at the surface it must be below atmospheric: suction. Under the wing the curvature and gradient run the other way: higher pressure. Integrate the pressure difference over the area and you have lift. No path-length argument anywhere.",
				},
				{
					kind: "ascii",
					art: [
						"  TOP: streamlines bunch -> flow speeds up -> pressure drops",
						"  --------------------------------------------------------->",
						"  --------____                             ____------------>",
						"  U_inf  /    --____    _________    ____--    \\        ^",
						"  ....o(      <   a i r f o i l  >              )....   |LIFT",
						"  ---->  \\     --____ \\_________/ ____--        /       v",
						"  --------____                             ____------------>",
						"  --------------------------------------------------------->",
						"  BOTTOM: streamlines spread -> flow slows -> pressure rises",
						"",
						"  o = stagnation point    net push (high below - low above)",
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
					text: "See it in AeroTUI: fetch the Cp distribution (press c) and look at the upper-surface suction peak — that negative Cp is the streamline-curvature suction. CPmin and the critical Mach (:crit) come straight from it.",
				},
				{
					kind: "prose",
					text: "Read the Kutta–Joukowski result L' = ρ∞ U∞ Γ as an exact exchange rate between swirl and lift: every unit of circulation the wing carries is worth ρ∞U∞ newtons of lift per meter of span. Γ is a signed quantity — a clockwise bound circulation (faster over the top, slower underneath) gives upward lift — with units of m²/s (a velocity times a length: speed around the loop times the loop's size). And it is remarkably indifferent to detail: L' depends only on the TOTAL Γ, not on how the airfoil produced it, which is why a thin cambered plate and a fat modern section carrying the same Γ make the same lift.",
				},
				{
					kind: "problem",
					prompt: "A wing section flies at U∞ = 50 m/s through air of density ρ = 1.2 kg/m³. Its chord is c = 1.5 m and it is operating at a section lift coefficient c_l = 0.5. Find (a) the lift per unit span L' and (b) the circulation Γ the section must be carrying.",
					given: [
						"ρ = 1.2 kg/m³,  U∞ = 50 m/s",
						"chord c = 1.5 m,  c_l = 0.5",
						"coefficient definition: L' = ½ρU∞² · c · c_l",
						"Kutta–Joukowski: L' = ρ U∞ Γ",
					],
					hint: "Get L' from the coefficient definition first, then invert Kutta–Joukowski for Γ. The ρU∞ cancels, collapsing the answer to Γ = ½ U∞ c c_l.",
					working: [
						"Dynamic pressure q = ½ρU∞² = ½·1.2·50² = 1500 Pa.",
						"(a) L' = q·c·c_l = 1500·1.5·0.5 = 1125 N/m  (about 115 kgf per meter of span).",
						"(b) Γ = L' / (ρU∞) = 1125 / (1.2·50) = 1125 / 60 = 18.75 m²/s.",
						"Cross-check via the collapsed form: Γ = ½ U∞ c c_l = ½·50·1.5·0.5 = 18.75 m²/s. ✓",
					],
					answer: "L' ≈ 1125 N/m and Γ ≈ 18.75 m²/s. Lift and circulation are locked together by L' = ρU∞Γ; fixing either fixes the other.",
				},
				{
					kind: "prose",
					text: "Notice what the theory pointedly does not tell us: frictionless mathematics permits any value of Γ for the same airfoil at the same angle of attack — including Γ = 0, i.e. no lift at all. Something in the real world must select one particular value. That tie-breaker — the sharp trailing edge and a whisper of viscosity — is the subject of the next section.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "In AeroTUI: XFOIL is a panel method — it lays a sheet of little vortices along the surface, and solving the flow is solving for the distribution of circulation that satisfies the wall and the trailing-edge condition. Sum that vortex strength and you have Γ; multiply by ρU∞ and you have the lift — and the c_l — it reports. The Cp curve (c) and the CL are two faces of one computed circulation.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Circulation & Vorticity — Γ, Kutta–Joukowski derived, and vorticity", moduleId: "circulation", sectionId: "what-is-circulation" },
						{ label: "Math Foundations — the complex potential & Joukowsky map behind Γ", moduleId: "math-foundations", sectionId: "complex-numbers" },
					],
				},
				{ kind: "citation", sources: ["babinsky", "anderson_fundamentals"], note: "Streamline curvature; circulation and the Kutta–Joukowski theorem." },
			],
		},
		{
			id: "kutta-selection",
			title: "Which circulation? Viscosity and the Kutta condition pick it",
			summary:
				"Inviscid theory allows any Γ; the sharp trailing edge plus a whisper of viscosity select the one that makes the flow leave smoothly.",
			blocks: [
				{
					kind: "prose",
					text: "We have hit a genuine gap in the ideal-flow story. For one airfoil at one angle of attack, frictionless theory does not return a single answer — it returns a whole family, each member with a different circulation Γ and therefore a different lift, ranging from strong lift, through zero lift, to negative lift. The equations are equally content with all of them. Real wings are not: place a given airfoil at a given angle in a wind tunnel and you measure one repeatable lift. So the rule that selects Γ is simply missing from the inviscid equations, and we must supply it.",
				},
				{
					kind: "prose",
					text: "The missing rule announces itself at the sharp TRAILING EDGE. In almost every member of the allowed inviscid family, the flow is forced to swing from the lower surface up and around the trailing edge onto the upper surface (or the reverse). But turning a sharp corner means an infinitely tight radius, R → 0, and the curvature relation ∂p/∂n = ρV²/R then demands an infinite velocity and infinitely low pressure right at that edge. That is physically impossible — the slightest viscosity forbids it.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "The KUTTA CONDITION is the rule that removes the impossibility: the flow must leave the sharp trailing edge smoothly, upper and lower streams merging and departing together, with no fluid whipping around the corner. Of the entire inviscid family, exactly one member satisfies it — and that member fixes Γ, and therefore the lift. Viscosity is what enforces the condition physically; but once it is enforced you may go back to the clean inviscid mathematics to compute the number.",
				},
				{
					kind: "ascii",
					art: [
						"   Zoom in on the sharp TRAILING EDGE:",
						"",
						"     WRONG (inviscid, any Γ)         RIGHT (Kutta condition)",
						"     flow whips around the corner    flow leaves smoothly",
						"",
						"     upper ==============\\           upper ==============\\",
						"                          )  TE                          \\===>",
						"     lower ==============/            lower ==============/",
						"",
						"     V -> infinity at the corner     upper + lower merge;",
						"     (physically impossible)         finite V, and the rear",
						"                          rear stagnation point sits at the TE",
					].join("\n"),
					caption: "The Kutta condition: only one circulation puts the rear stagnation point exactly at the sharp trailing edge, letting the flow leave smoothly. That single condition selects Γ, and hence the lift.",
				},
				{
					kind: "prose",
					text: "That still leaves a physical question: when a wing accelerates from rest, how does it ACQUIRE its circulation? For an instant the flow really does attempt the impossible whip-around — and it immediately sheds that tendency as a STARTING VORTEX, a swirl of the opposite sign that rolls off the trailing edge and is left behind in the fluid. Because the total circulation of an initially still fluid must stay zero (Kelvin's circulation theorem), the vortex abandoned in the wake is matched by an equal and opposite BOUND circulation locked onto the wing. The bound vortex is the lift; the starting vortex is its receipt, drifting away downstream.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{D\\Gamma}{Dt}=0 \\;\\;\\Rightarrow\\;\\; \\Gamma_{\\text{bound}}+\\Gamma_{\\text{starting}}=0",
					unicode: "DΓ/Dt = 0  (Kelvin)   ⇒   Γ_bound + Γ_starting = 0",
					caption: "Kelvin's theorem: total circulation is conserved (zero to begin with), so bound and starting vortices are equal and opposite.",
				},
				{
					kind: "callout",
					tone: "history",
					text: "You can watch it happen. Draw a spoon or a small airfoil through still water with a fleck of dye at its tail: a little vortex spins off and lingers, marking the exact circulation the wing just took on. Prandtl filmed this a century ago — the circulation theory made visible.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "In AeroTUI: every c_l that XFOIL reports (its output labels it CL) is the result of enforcing this trailing-edge condition numerically — the solver tunes the surface vorticity until the flow leaves the TE cleanly. Change the angle of attack and you change which single Γ satisfies the condition, which is precisely why a c_l–α polar exists to be swept.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Circulation & Vorticity — the Kutta condition, starting vortex & Kelvin in full", moduleId: "circulation", sectionId: "kutta-condition" },
						{ label: "The Boundary Layer — the viscosity that enforces the condition", moduleId: "boundary-layer", sectionId: "prandtls-split" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "wiki_kutta_joukowski", "wiki_kelvin", "wiki_starting_vortex"], note: "The Kutta condition selects the unique circulation; Kelvin's theorem and the starting vortex supply it." },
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
						"                                        angled down)",
						"   push air down -> air pushes wing up  (Newton's 3rd law)",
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
				{
					kind: "prose",
					text: "The momentum view has one honest subtlety — the mirror image of Bernoulli's. You must be careful about which air, and how much. Lift is not the wing flinging a thin ribbon of air straight down at high speed; it is a large mass of air deflected gently. Draw a big control volume (a box) around the wing: air enters roughly horizontally across the front face and leaves with a small downward tilt across the back. The lift equals the net rate at which downward momentum flows out of that box plus the net pressure force on its faces. Shrink or grow the box and the split between 'momentum flux' and 'pressure on the faces' shifts, but their sum — the lift — does not.",
				},
				{
					kind: "prose",
					text: "How much air, then? For a 3-D wing a good rule of thumb is that it noticeably deflects a tube of air roughly as wide as its span. That is a LOT of mass, so only a gentle downward velocity — a few percent of the flight speed — is needed to carry the aircraft's weight. This is exactly why efficient aircraft have long, high-aspect-ratio wings: more air, moved more gently, for the same lift and less wasted energy.",
				},
				{
					kind: "problem",
					prompt: "Estimate the downwash a light aircraft leaves behind. It has mass m = 1000 kg, wingspan b = 11 m, and cruises at U∞ = 55 m/s through air of density ρ = 1.2 kg/m³. Model the affected air as a circular tube whose diameter equals the span. On average, how fast is that air moving downward behind the wing?",
					given: [
						"Weight to support: W = mg = 1000 · 9.81 = 9810 N",
						"span b = 11 m,  U∞ = 55 m/s,  ρ = 1.2 kg/m³",
						"affected air ≈ a circular tube of diameter b",
						"momentum: L = ṁ · w, with mass flow ṁ = ρ · A · U∞",
					],
					hint: "Find the tube's cross-sectional area A, then the mass flow ṁ through it, then solve L = ṁ · w for the downwash w. Set L = W for level flight.",
					working: [
						"Tube area A = π(b/2)² = π · 5.5² = π · 30.25 ≈ 95.0 m².",
						"Mass flow ṁ = ρ·A·U∞ = 1.2 · 95.0 · 55 ≈ 6270 kg/s  (over six tonnes of air per second).",
						"Level flight L = W: w = W / ṁ = 9810 / 6270 ≈ 1.56 m/s.",
						"That tilt is small: w/U∞ ≈ 1.56/55 ≈ 0.028, i.e. the flow leaves angled down only ~1.6°.",
					],
					answer: "w ≈ 1.6 m/s. The wing deflects ~6300 kg of air per second downward at only ~1.6 m/s — a huge mass moved gently, whose reaction is the 9810 N of lift.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "The momentum ledger also prices the bill. Leaving that air moving downward means leaving kinetic energy in the wake, ~½ṁw² per second, and that energy is paid for by the engine as INDUCED DRAG. It is the unavoidable cost of making lift with a finite wing; it falls as you fly faster (bigger ṁ, smaller w); and it is the very same downwash a wind turbine's actuator-disc theory bookkeeps to extract power. AeroTUI's CFD tab (OpenFOAM) resolves this deflected wake directly, and VSPAERO estimates the induced drag from the trailing vortices.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — induced drag and the drag polar", moduleId: "steady-flight", sectionId: "drag-polar" },
						{ label: "Circulation & Vorticity — the trailing tip vortices behind the downwash", moduleId: "circulation", sectionId: "trailing-vortices" },
						{ label: "Wind Turbines — the same momentum theory as an actuator disc", moduleId: "wind-turbine", sectionId: "momentum-betz" },
					],
				},
				{ kind: "citation", sources: ["nasa_lift", "drela_flight"], note: "Flow-turning / momentum view of lift and downwash." },
			],
		},
		{
			id: "angle-of-attack-camber",
			title: "Angle of attack, camber & stagnation points",
			summary: "The two knobs that set the circulation — tilt and curvature — and how the stagnation points move.",
			blocks: [
				{
					kind: "prose",
					text: "All three stories agree that a wing must turn the flow / carry circulation / set up a pressure difference. So how does a designer actually dial in the amount? There are two geometric knobs, and both work by changing how much the wing turns the oncoming air: the ANGLE of ATTACK (how much the whole airfoil is tilted into the wind) and the CAMBER (how much the airfoil's mean line is curved). Everything on the lift curve comes from these two.",
				},
				{
					kind: "prose",
					text: "Angle of attack α is the angle between the chord line and the relative wind (see the labelled figure at the top of the module). As you tilt the nose up, two special points move. The front stagnation point is where the oncoming flow splits — the one streamline that runs straight into the surface and halts (V = 0, so Cp = +1). At zero lift it sits essentially at the leading edge; as α increases it migrates down and slightly aft onto the lower surface, forcing more air to accelerate up and over the sharp leading edge. That fast turn over the nose is the suction peak. The rear stagnation point, meanwhile, stays pinned at the sharp trailing edge by the Kutta condition. So tilting the airfoil lengthens and strengthens the upper-surface acceleration — more circulation, more lift.",
				},
				{
					kind: "ascii",
					art: [
						"   alpha = 0 (symmetric):            alpha > 0 (nose up):",
						"   front stag at the nose      front stag slides under the LE",
						"",
						"        ________________                    ________________",
						"   ==> O<   airfoil    >====>        ==>  __--<  airfoil  >====>",
						"        ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾            ==> O--   (tilted up)   ‾‾>",
						"",
						"   O = front stagnation point (V = 0, Cp = +1)",
						"   rear stagnation point pinned at the TE (Kutta condition)",
					].join("\n"),
					caption: "Raise the angle of attack and the front stagnation point slides under the leading edge; the flow must whip harder over the nose (bigger suction peak, more circulation, more lift). The rear stagnation point stays at the trailing edge.",
				},
				{
					kind: "prose",
					text: "Camber is built-in curvature: bending the mean line upward makes the airfoil turn the flow even at α = 0, so a cambered airfoil already carries circulation and already lifts when its chord is dead level with the wind. In lift-curve language, camber shifts the whole line to the LEFT: the airfoil reaches zero lift only at a NEGATIVE angle, the zero-lift angle α_L0. A symmetric airfoil has α_L0 = 0 (no lift when level, by up-down symmetry); a typical cambered section has α_L0 around −2° to −5°.",
				},
				{
					kind: "math",
					display: true,
					latex: "c_l = 2\\pi\\,(\\alpha - \\alpha_{L=0}), \\qquad \\frac{dc_l}{d\\alpha} \\approx 2\\pi\\ \\text{per rad} \\approx 0.11\\ \\text{per degree}",
					unicode: "c_l = 2π (α − α_L=0)      dc_l/dα ≈ 2π per rad ≈ 0.11 per degree   (thin-airfoil)",
					caption: "Thin-airfoil theory: lift is linear in angle of attack; the slope is 2π per radian, and camber only sets where the line crosses zero (α_L0).",
				},
				{ kind: "heading", text: "Where the 2π actually comes from", level: 3 },
				{
					kind: "prose",
					text: "That slope is derived, not fitted, and the derivation is worth seeing once. Model a thin airfoil at small α as a VORTEX SHEET of strength γ(x) laid along the chord — the mathematical version of the bound circulation. Two conditions determine γ: the flow must be tangent to the (nearly flat) surface everywhere, which for a flat plate reads an integral equation; and the Kutta condition requires γ(TE) = 0. With Glauert's substitution x = (c/2)(1 − cos θ), the flat-plate solution comes out in closed form:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\gamma(\\theta) = 2\\alpha U_\\infty\\,\\frac{1+\\cos\\theta}{\\sin\\theta}\\;\\Longrightarrow\\;\\Gamma=\\int_0^c \\gamma\\,dx = \\pi\\,\\alpha\\,c\\,U_\\infty",
					unicode: "γ(θ) = 2αU∞ (1+cos θ)/sin θ      ⇒      Γ = ∫₀ᶜ γ dx = π α c U∞",
					caption: "The flat-plate vortex-sheet solution (Glauert's variable x = ½c(1−cos θ) makes the integral elementary). Note γ → 0 at the trailing edge (θ = π): the Kutta condition, built in.",
				},
				{
					kind: "math",
					display: true,
					latex: "c_l = \\frac{L'}{\\tfrac12\\rho U_\\infty^2 c} = \\frac{\\rho U_\\infty \\Gamma}{\\tfrac12\\rho U_\\infty^2 c} = \\frac{2\\Gamma}{U_\\infty c} = 2\\pi\\alpha",
					unicode: "c_l = L′/(½ρU∞²c) = ρU∞Γ/(½ρU∞²c) = 2Γ/(U∞c) = 2πα",
					caption: "Kutta–Joukowski converts the integrated sheet strength into lift, and the 2π falls out. Adding camber adds a known extra term to γ that shifts the zero crossing (α_L0) without touching the slope — exactly the behavior the lift curve shows.",
				},
				{
					kind: "problem",
					prompt: "A thin cambered airfoil has a zero-lift angle α_L0 = −4°. Using thin-airfoil theory (slope 2π per radian), estimate its section lift coefficient c_l at an angle of attack α = 5°. What would a SYMMETRIC airfoil (α_L0 = 0) give at the same 5°?",
					given: [
						"thin-airfoil slope a0 = 2π per radian",
						"cambered: α_L0 = −4°;  operating angle α = 5°",
						"1° = π/180 rad ≈ 0.017453 rad",
					],
					hint: "Convert the effective angle (α − α_L0) to radians, then multiply by 2π.",
					working: [
						"Cambered: effective angle α − α_L0 = 5 − (−4) = 9° = 9 · 0.017453 = 0.1571 rad.",
						"c_l = 2π · 0.1571 = 6.283 · 0.1571 ≈ 0.99.",
						"Symmetric: effective angle = 5° = 0.08727 rad;  c_l = 2π · 0.08727 ≈ 0.55.",
					],
					answer: "Cambered: c_l ≈ 0.99. Symmetric: c_l ≈ 0.55. Same tilt, but camber's negative α_L0 adds a fixed lift increment — here the 4° of extra effective angle is worth ≈ 0.44 in c_l.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Try it in AeroTUI: sweep the angle in the Analysis tab (or `aerotui polar`) and watch c_l climb almost linearly, slope near 2π — until the boundary layer separates and it stalls. In the Design tab the camber control (`:cfac`) shifts the whole curve: more camber → more negative α_L0 → more lift at every angle, at the cost of a more nose-down pitching moment.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Reality check: 2π per radian and c_l = 2π(α − α_L0) are the thin-airfoil IDEAL. Real, thick, viscous airfoils run a few percent below 2π, and the clean straight line eventually bends over and collapses at stall — exactly the c_l,max the boundary-layer chapter is about. Thin-airfoil theory nails the SLOPE and the zero-lift angle; it says nothing about the stall.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — the full lift curve, the finite wing, and stall", moduleId: "steady-flight", sectionId: "lift-curve" },
						{ label: "The Boundary Layer — why the lift curve bends over (separation/stall)", moduleId: "boundary-layer", sectionId: "separation" },
						{ label: "Math Foundations — the angles and radians used here", moduleId: "math-foundations", sectionId: "trigonometry" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "nasa_lift_eq", "mit_16100"], note: "Angle of attack, camber, the zero-lift angle, and the thin-airfoil lift slope 2π." },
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
					text: "Near-field pressures, far-field momentum — one force",
					level: 3,
				},
				{
					kind: "prose",
					text: "It is worth seeing why the two ledgers must agree, because it is just accounting. Wrap a control volume around the wing. By Newton, the force the air exerts on the wing equals minus the force the wing exerts on the air, which — by the momentum theorem, exact for any volume — equals the net momentum flowing out of the volume plus the pressure acting on its faces. Now shrink the volume down onto the skin: the momentum-flux term vanishes (no air crosses the solid surface), leaving only ∮ p n̂ dS, the pressure ledger. Blow the volume up to the far field instead: the surface-pressure term fades while the wake's downward momentum flux grows — the momentum ledger. Same force, read on two different surfaces. Neither is 'more fundamental'; they are one equation evaluated at two radii.",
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
					text: "Coandă is often over-claimed as the explanation of lift. For an ordinary wing in free air it's the wrong tool: there is no wall-bounded jet — the air follows the surface because of the boundary layer and the pressure field, not Coandă. Coandă genuinely earns its name on blown flaps and circulation-control wings: a real high-speed jet is ducted over a rounded trailing edge, clings to the curve, leaves tangentially, and multiplies the circulation — some short-takeoff and rotorcraft designs exploit exactly this. Same word, different device: a free wing is not a blown jet.",
				},
				{
					kind: "prose",
					text: "So: a wing makes the air follow its curved upper surface (boundary layer staying attached), which curves the streamlines, which sets up suction, which both lowers the pressure (Bernoulli, correctly) and turns the flow downward (momentum). When the boundary layer can no longer stay attached against the adverse pressure gradient, the flow separates — that is stall, and AeroTUI's BL panel and e^N transition model are about predicting exactly that limit.",
				},
				{
					kind: "prose",
					text: "There is one last loose end. Pure inviscid theory, taken literally, predicts a wing with the RIGHT lift but ZERO drag — and, without the Kutta condition bolted on, it would even allow zero lift. The zero-drag absurdity is d'Alembert's paradox, and its resolution is the very same tiny agent that selected the circulation: viscosity. A thin boundary layer makes the flow leave the trailing edge smoothly (fixing the lift) and, by existing at all, produces skin friction and the possibility of separation (producing the drag). Ideal flow gets lift almost for free; the real world charges viscosity's fee.",
				},
				{
					kind: "quote",
					text: "It seems to me that the theory (potential flow), developed in all possible rigor, gives, at least in several cases, a strictly vanishing resistance, a singular paradox which I leave to future Geometers to elucidate.",
					attribution: "Jean le Rond d'Alembert, 1752 (d'Alembert's paradox)",
					url: "https://en.wikipedia.org/wiki/D%27Alembert%27s_paradox",
				},
				{
					kind: "xref",
					items: [
						{ label: "Circulation & Vorticity — the quantitative 'why the top is faster'", moduleId: "circulation", sectionId: "what-is-circulation" },
						{ label: "The Boundary Layer — separation & stall, the limit of all this", moduleId: "boundary-layer", sectionId: "separation" },
						{ label: "Steady Flight — turning lift into the L = W balance", moduleId: "steady-flight", sectionId: "four-forces" },
						{ label: "Governing Equations — the Navier–Stokes equations all of this obeys", moduleId: "governing-equations", sectionId: "conservation" },
						{ label: "Compressibility — when the suction peak pushes you toward the sound barrier", moduleId: "compressibility", sectionId: "transonic" },
					],
				},
				{
					kind: "links",
					items: [
						{ label: "Babinsky — 'How do wings work?' (Cambridge, the classic paper)", url: "https://doi.org/10.1088/0031-9120/38/6/001" },
						{ label: "NASA Glenn — Beginner's Guide to Aeronautics: What is Lift?", url: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/what-is-lift/" },
						{ label: "NASA Glenn — Incorrect Lift Theory (the equal-transit myth, debunked)", url: "https://www.grc.nasa.gov/www/k-12/VirtualAero/BottleRocket/airplane/wrong1.html" },
						{ label: "MIT OCW 16.100 — Aerodynamics", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/" },
					],
				},
				{ kind: "citation", sources: ["babinsky", "nasa_lift", "schlichting", "anderson_fundamentals"], note: "Equivalence of the pressure and momentum accounts; d'Alembert's paradox and the essential role of viscosity; correct scope of the Coandă effect." },
			],
		},
	],
};
