/**
 * Module: Wind-Turbine Aerodynamics (applied).
 *
 * The bridge from "how a wing makes lift" to "how a rotor harvests wind":
 * actuator-disc momentum theory → the Betz limit, blade-element theory and the
 * velocity triangle, the BEM iteration that closes the two, how to pick (and
 * test) blade airfoils in AeroTUI, and a practical design workflow. The CAD /
 * structural side is picked up by the FEA tab and the CAD module.
 */

import type { Module } from "../types";

export const WIND_TURBINE: Module = {
	id: "wind-turbine",
	title: "Wind-Turbine Aerodynamics",
	subtitle: "Rotors are rotating wings — momentum, Betz, blade-element & BEM",
	level: "advanced",
	minutes: 23,
	sections: [
		{
			id: "rotor-is-a-wing",
			title: "A rotor is just a rotating wing",
			summary: "Why everything you learned about airfoils carries straight over to turbines.",
			blocks: [
				{ kind: "heading", text: "From lifting wings to harvesting rotors", level: 2 },
				{
					kind: "image",
					asset: "wind-turbine-diagram-tva-pd.png",
					alt: "Labelled horizontal-axis wind turbine: rotor blade, gearbox, nacelle, generator, power cables, tower, transformer and switchyard, with the wind arriving from the left.",
					caption: "A horizontal-axis wind turbine end to end — the rotor blades (our airfoil sections) feed the gearbox/generator in the nacelle atop the tower. Press d to view full-screen.",
					credit: "Tennessee Valley Authority — public domain (US federal government work, Wikimedia Commons).",
				},
				{
					kind: "image",
					asset: "wind-turbines-thornton-hillewaert-ccbysa4.png",
					alt: "A row of large offshore wind turbines (Thornton Bank, North Sea) standing in the water at dusk, three-bladed rotors facing the wind.",
					caption: "Real machines: an offshore wind farm. Each of those slender blades is a spanwise STACK of the airfoil sections this module designs — twisted and tapered from a thick structural root to a thin, high-L/D tip. Press d for full-screen.",
					credit: "Hans Hillewaert — CC BY-SA 4.0 (Wikimedia Commons).",
				},
				{
					kind: "prose",
					text: "A wind-turbine blade is a wing that goes in a circle. Each radial slice is an airfoil section: it sees an oncoming wind, makes lift and drag, and the lift — tilted forward by the blade's rotation — is what spins the rotor and extracts power. So the whole theory track applies directly: Reynolds number, the boundary layer, stall, L/D. What is new is (1) where the oncoming wind comes from (free-stream plus the blade's own motion), and (2) a hard thermodynamic ceiling on how much power any rotor can take from the wind — the Betz limit.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "This is the applied capstone for AeroTUI's analysis tools: a turbine blade is exactly the low-Reynolds, high-L/D airfoil problem that XFOIL and NeuralFoil are built for. Design a blade here, size its structure in the FEA tab, and you have an end-to-end rotor.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Momentum theory — treat the rotor as a porous disc; derive the Betz limit (the most any rotor can extract).",
						"Blade-element theory — resolve the wind each section sees into a velocity triangle; get local lift & torque.",
						"BEM — iterate the two together so they agree (the standard engineering method).",
						"Airfoil selection & a design workflow — choose, test, and tune sections in AeroTUI.",
					],
				},
				{ kind: "citation", sources: ["hansen_wt", "manwell_wind"], note: "Standard graduate texts on wind-turbine aerodynamics." },
			],
		},
		{
			id: "momentum-betz",
			title: "Momentum theory & the Betz limit",
			summary: "Treat the rotor as a disc; the most it can extract is 16/27 ≈ 59.3% of the wind's power.",
			blocks: [
				{ kind: "heading", text: "The actuator disc", level: 2 },
				{
					kind: "prose",
					text: "Forget the blades for a moment and model the rotor as a thin permeable disc of area A that simply slows the air passing through it. By conservation of mass the slowed air must spread out, so the streamtube widens through the disc. Define the axial induction factor a as the fractional slow-down at the disc:",
				},
				{
					kind: "ascii",
					diagramId: "actuatorDisc",
					caption: "Actuator-disc streamtube: the air slows and the tube expands across the rotor.",
					art: [
						"      streamtube expands as the flow slows",
						"               ┌───────────────┐",
						"   U∞  →       │ · · · ▷ · · ·  │   U∞(1−a)   at the disc",
						"  ──────────┤   ║ rotor ║  ├──────────  U∞(1−2a) far wake",
						"   U∞  →       │ · · · ▷ · · ·  │",
						"               └───────────────┘",
						"        far upstream     disc        far downstream",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "U_\\text{disc}=U_\\infty(1-a),\\qquad U_\\text{wake}=U_\\infty(1-2a)",
					unicode: "U_disc = U∞(1 − a)        U_wake = U∞(1 − 2a)",
					caption: "Half the total slow-down has happened by the disc; the rest completes in the wake.",
				},
				{
					kind: "prose",
					text: "The thrust on the disc is the momentum lost by the flow, and the power extracted is that thrust times the speed AT the disc (not the wake). Working both through in terms of a:",
				},
				{
					kind: "math",
					display: true,
					latex: "T=2\\rho A\\,U_\\infty^2\\,a(1-a),\\qquad P=2\\rho A\\,U_\\infty^3\\,a(1-a)^2",
					unicode: "T = 2ρA U∞² a(1−a)        P = 2ρA U∞³ a(1−a)²",
				},
				{
					kind: "prose",
					text: "Normalize the power by the kinetic energy flux through the disc area, ½ρA U∞³, to get the power coefficient — the efficiency of extraction:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_P=\\dfrac{P}{\\tfrac12\\rho A U_\\infty^3}=4a(1-a)^2",
					unicode: "Cp = P / (½ ρ A U∞³) = 4 a (1 − a)²",
				},
				{ kind: "heading", text: "Maximise it", level: 3 },
				{
					kind: "prose",
					text: "Cp is now a function of one number, a. Differentiate and set to zero: dCp/da = 4(1 − a)(1 − 3a) = 0, so the interior maximum is at a = 1/3. Slow the air by exactly a third at the disc and you extract the most:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_{P,\\max}=4\\cdot\\tfrac13\\left(1-\\tfrac13\\right)^2=\\dfrac{16}{27}\\approx0.593",
					unicode: "Cp,max = 4·(1/3)·(1 − 1/3)² = 16/27 ≈ 0.593",
				},
				{
					kind: "quote",
					text: "No wind turbine can convert more than 16/27 (≈59.3%) of the kinetic energy of the wind into mechanical energy.",
					attribution: "Betz's law (Albert Betz, 1920)",
					url: "https://en.wikipedia.org/wiki/Betz%27s_law",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Why a ceiling at all? You cannot extract all the energy — that would mean stopping the air dead (a = ½, U_wake = 0), and then no new air could get through the disc. The sweet spot trades 'slow it more' against 'keep it flowing'. Real utility rotors reach Cp ≈ 0.45–0.50, most of the 0.593 ideal.",
				},
				{ kind: "citation", sources: ["betz_1920", "wiki_betz", "hansen_wt"], note: "Betz 1920 original; the Wikipedia derivation mirrors the one above." },
			],
		},
		{
			id: "blade-element",
			title: "Blade-element theory & the velocity triangle",
			summary: "What wind a spinning section actually feels — free-stream plus its own motion.",
			blocks: [
				{ kind: "heading", text: "The wind a section feels", level: 2 },
				{
					kind: "prose",
					text: "Momentum theory says how much the disc slows the air but nothing about blade shape. For that, zoom into a section at radius r and add up the wind it sees. Two pieces combine: the axial free-stream (already slowed to U∞(1−a)) and the in-plane wind from the blade's own rotation, Ωr — boosted slightly by swirl in the wake, (1+a′). Their vector sum is the relative wind W that the airfoil actually meets.",
				},
				{
					kind: "ascii",
					diagramId: "bem",
					caption: "Blade-element velocity triangle: axial U(1−a) and tangential Ωr(1+a′) combine into the relative wind W. The chord sits at pitch θ; α = φ − θ. Lift ⟂ W, drag ∥ W.",
					art: [
						"            chord (pitch θ)",
						"   U∞(1−a) →   ╲   ___----  ",
						"        ┌──────╲-┴─────────  ← rotor plane",
						"        │ α ╲    ╲   φ",
						"  Ωr →  │    ╲    ╲          ",
						"  (1+a')│     ╲    ╲  W = relative wind",
						"        ▼      ╲    ╲        ",
						"   φ = inflow angle,  α = φ − θ = angle of attack",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "\\tan\\phi=\\dfrac{U_\\infty(1-a)}{\\Omega r\\,(1+a')},\\qquad \\alpha=\\phi-\\theta,\\qquad W=\\dfrac{U_\\infty(1-a)}{\\sin\\phi}",
					unicode: "tan φ = U∞(1−a) / [Ω r (1+a′)]     α = φ − θ     W = U∞(1−a)/sin φ",
					caption: "φ = inflow angle, θ = local pitch+twist, α = angle of attack feeding the airfoil polar.",
				},
				{
					kind: "prose",
					text: "Now apply the airfoil polar (c_l, c_d at this α and Re) to that relative wind. The section's lift is ⟂ W and drag is ∥ W, but the rotor cares about the components along the axis (thrust, which it must survive) and AROUND the axis (torque, which makes power). Rotating L and D into the disc frame, per blade element of span dr, for B blades:",
				},
				{
					kind: "math",
					display: true,
					latex: "c_n=c_l\\cos\\phi+c_d\\sin\\phi,\\qquad c_t=c_l\\sin\\phi-c_d\\cos\\phi",
					unicode: "c_n = c_l cos φ + c_d sin φ  (axial)     c_t = c_l sin φ − c_d cos φ  (tangential)",
				},
				{
					kind: "math",
					display: true,
					latex: "dT=\\tfrac12\\rho W^2\\,B\\,c\\,c_n\\,dr,\\qquad dQ=\\tfrac12\\rho W^2\\,B\\,c\\,c_t\\,r\\,dr",
					unicode: "dT = ½ ρ W² B c c_n dr        dQ = ½ ρ W² B c c_t r dr",
					caption: "dT = thrust on the element; dQ = torque (× r). Power = Ω × ∫dQ.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Notice the sign of drag in c_t: drag SUBTRACTS from torque. Every bit of c_d is power you don't capture — which is exactly why turbine sections are chosen for the highest L/D you can get at the design Reynolds number.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\lambda=\\dfrac{\\Omega R}{U_\\infty}\\quad(\\text{tip-speed ratio}),\\qquad \\sigma'=\\dfrac{B\\,c}{2\\pi r}\\quad(\\text{local solidity})",
					unicode: "λ = ΩR / U∞   (tip-speed ratio)        σ′ = B c / (2π r)   (local solidity)",
					caption: "Modern 3-blade turbines run λ ≈ 6–8: the tips move many times faster than the wind.",
				},
				{ kind: "citation", sources: ["wiki_bem", "hansen_wt", "manwell_wind"] },
			],
		},
		{
			id: "bem-loop",
			title: "Closing the loop: the BEM iteration",
			summary: "Momentum and blade-element give two formulas for the same a, a′ — iterate until they agree.",
			blocks: [
				{
					kind: "prose",
					text: "There is a chicken-and-egg here: the induction factors a, a′ set the relative wind, which sets c_l/c_d, which (via momentum balance on the annular ring) sets a, a′. Blade-Element Momentum theory closes it by equating the blade-element loads to the annular momentum change, giving update formulas, then iterating to a fixed point — the same fixed-point idea as the numerical-methods module.",
				},
				{
					kind: "math",
					display: true,
					latex: "a=\\dfrac{1}{\\dfrac{4\\sin^2\\phi}{\\sigma' c_n}+1},\\qquad a'=\\dfrac{1}{\\dfrac{4\\sin\\phi\\cos\\phi}{\\sigma' c_t}-1}",
					unicode: "a = 1 / ( 4 sin²φ /(σ′ c_n) + 1 )        a′ = 1 / ( 4 sinφ cosφ /(σ′ c_t) − 1 )",
				},
				{
					kind: "code",
					lang: "python",
					caption: "The BEM inner loop for one blade element — c_l/c_d come straight from an AeroTUI polar (the code's Cl/Cd variables).",
					code: [
						"def bem_element(r, c, theta, B, R, U, Omega, rho, Re, polar):",
						"    a, ap = 0.0, 0.0                 # axial, tangential induction",
						"    for _ in range(200):",
						"        phi = atan2(U*(1 - a), Omega*r*(1 + ap))",
						"        alpha = phi - theta             # angle of attack",
						"        Cl, Cd = polar(alpha, Re)       # ← XFOIL / NeuralFoil",
						"        Cn = Cl*cos(phi) + Cd*sin(phi)",
						"        Ct = Cl*sin(phi) - Cd*cos(phi)",
						"        sigma = B*c / (2*pi*r)          # local solidity",
						"        a_new  = 1.0 / (4*sin(phi)**2 / (sigma*Cn) + 1.0)",
						"        ap_new = 1.0 / (4*sin(phi)*cos(phi) / (sigma*Ct) - 1.0)",
						"        if abs(a_new - a) < 1e-5 and abs(ap_new - ap) < 1e-5:",
						"            break",
						"        a  = 0.5*a  + 0.5*a_new         # under-relax for stability",
						"        ap = 0.5*ap + 0.5*ap_new",
						"    W = U*(1 - a) / sin(phi)",
						"    dT = 0.5*rho*W*W * B*c*Cn",
						"    dQ = 0.5*rho*W*W * B*c*Ct * r",
						"    return dT, dQ, alpha, phi",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Real solvers add two corrections: Prandtl's tip/root loss factor F (finite blades leak flow round the tips) and Glauert's high-a empirical fix (the simple momentum balance breaks down for a ≳ 0.4, the turbulent-wake state). Leave those out and a bare BEM over-predicts power near the tips.",
				},
				{
					kind: "prose",
					text: "Sum dQ over the elements, multiply by Ω, and you have the rotor power — then Cp = P / (½ρ·πR²·U∞³), which you compare against the 0.593 Betz ceiling. The loop is run for a range of wind speeds (or tip-speed ratios) to trace the turbine's Cp–λ curve, the headline performance plot.",
				},
				{ kind: "citation", sources: ["wiki_bem", "hansen_wt"], note: "Prandtl tip loss & Glauert correction are covered in both." },
			],
		},
		{
			id: "airfoil-selection",
			title: "Choosing blade airfoils",
			summary: "High L/D, soft stall, roughness-tolerant outboard; thick & structural inboard.",
			blocks: [
				{ kind: "heading", text: "What a turbine section has to do", level: 2 },
				{
					kind: "prose",
					text: "Because drag directly eats torque (the −c_d cos φ term), turbine sections live or die on lift-to-drag ratio at their operating Reynolds number. But the blade is not one airfoil — requirements change along the span:",
				},
				{
					kind: "ascii",
					diagramId: "forces",
					caption: "Each section makes lift ⟂ to its relative wind and drag ∥ to it; the rotor harvests the in-plane projection of lift, fights the in-plane projection of drag.",
					art: [
						"        L (⟂ W)",
						"        ↑",
						"        │   ___---¯¯¯",
						"   =====│==·___________   → W (relative wind)",
						"        │        ¯¯¯---___  → D (∥ W)",
						"  lift drives torque · drag steals it",
					].join("\n"),
				},
				{
					kind: "list",
					items: [
						"Outboard (tip, ~70–100% span): does most of the work (torque ∝ r). Wants thin (≈15–18% t/c), high max-L/D, low sensitivity to leading-edge roughness (bugs, rain, erosion). Families: NREL S-series (S816/S817/S818, S825/S826), Delft DU 91-W2-250 / DU 93-W-210, FFA-W3, RisøB1, and the classic NACA 63(4)-xxx.",
						"Mid-span: a blend — still high L/D but thicker (≈21–25%) for stiffness.",
						"Inboard (root, ~0–40%): structure dominates aerodynamics. Wants thick (25–40%, even a cylinder at the very hub) to carry the root bending moment, accepting a poor L/D where the torque arm r is short anyway. Families: DU 00-W-401, DU 97-W-300, cylinder.",
						"Soft, gentle stall everywhere: a sharp stall makes the rotor's power and loads spike and chatter in gusts.",
						"Reynolds-insensitive: small turbines run Re ≈ 0.3–1 M, utility blades Re ≈ 3–9 M — test at your Re, not a textbook 3 M.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "The NACA 4415 (a 15%-thick, 4%-camber 4-digit) is a real, well-documented small-turbine section and parses directly in AeroTUI — a perfect first blade airfoil to characterise before reaching for the dedicated S-/DU-series .dat files.",
				},
				{ kind: "citation", sources: ["nrel_5mw", "hansen_wt", "manwell_wind"], note: "The NREL 5-MW reference blade uses DU + NACA 64-series sections, root to tip." },
			],
		},
		{
			id: "design-in-aerotui",
			title: "Designing a blade in AeroTUI",
			summary: "Pick the design Re, find each section's max-L/D α, set the twist — all from the polar.",
			blocks: [
				{
					kind: "prose",
					text: "The aerodynamic blade-design loop is concrete in AeroTUI. For a section at radius r you know the relative wind speed (≈ √(U∞² + (Ωr)²)) and chord c, so the section Reynolds number is Re = W·c/ν. Generate the polar at that Re, read off the angle of attack that maximises L/D, and twist the blade so that station runs there at the design wind. Repeat along the span.",
				},
				{
					kind: "code",
					lang: "bash",
					caption: "Characterise a candidate section at its design Reynolds number.",
					code: [
						"# Sweep the polar (CL, CD, CL/CD vs alpha) at the section's design Re",
						"aerotui polar \"NACA 4415\" -r 1e6 --alpha-start -4 --alpha-end 16 --json -o s4415.json",
						"",
						"# Confirm the design point — read L/D and the stall margin",
						"aerotui analyze \"NACA 4415\" -a 6 -r 1e6",
						"",
						"# Compare two candidates head-to-head at the same Re",
						"aerotui compare \"NACA 4415\" \"NACA 63-415\" -r 1e6",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "tip",
					text: "In the TUI: load (or drag in) the section, press `p` for the polar, and watch the L/D trace. The α at peak L/D is your design angle; subtract it from the local inflow angle φ to get the twist θ at that station. The Vault tab stores each section's polar so you can build the whole blade's twist schedule.",
				},
				{
					kind: "problem",
					prompt:
						"A 3-blade turbine has radius R = 40 m and spins at Ω = 1.27 rad/s in a steady wind U∞ = 10 m/s. (a) What is the tip-speed ratio λ? (b) Ignoring induction (a = a′ = 0), what in-plane speed Ωr and inflow angle φ does the section at r = 30 m see?",
					given: ["B = 3", "R = 40 m", "Ω = 1.27 rad/s", "U∞ = 10 m/s", "r = 30 m"],
					hint: "λ = ΩR/U∞;  with no induction tan φ = U∞ / (Ω r).",
					working: [
						"(a) λ = Ω R / U∞ = 1.27 × 40 / 10 = 5.08",
						"(b) Ω r = 1.27 × 30 = 38.1 m/s",
						"    tan φ = U∞ / (Ω r) = 10 / 38.1 = 0.262",
						"    φ = atan(0.262) = 14.7°",
					],
					answer: "λ ≈ 5.1; at r = 30 m the blade meets ≈ 38 m/s of in-plane wind at an inflow angle φ ≈ 14.7°. The chord must be pitched ≈ (14.7° − α_design) to run the section at its best-L/D angle.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Aerodynamics is half the blade. Once the planform and twist are set, size the internal spar/skin so it survives the thrust and gravity loads in the FEA tab (VSP → Structures), and take the shape to CAD — see the Genetic-Optimization module (automate the section/twist search) and the CAD module (turn the blade into a solid for manufacture).",
				},
				{
					kind: "links",
					items: [
						{ label: "Betz's law — derivation & history (Wikipedia)", url: "https://en.wikipedia.org/wiki/Betz%27s_law" },
						{ label: "Blade element momentum theory (Wikipedia)", url: "https://en.wikipedia.org/wiki/Blade_element_momentum_theory" },
						{ label: "NREL 5-MW reference turbine (public-domain report, OSTI archive)", url: "https://www.osti.gov/biblio/947422" },
					],
				},
				{ kind: "citation", sources: ["hansen_wt", "manwell_wind", "drela_xfoil"] },
			],
		},
		{
			id: "case-study",
			title: "Worked case study: choosing an airfoil for a turbine",
			summary: "Pick a machine, find the section Reynolds number, sweep candidate airfoils in AeroTUI/XFOIL, read L/D, decide.",
			blocks: [
				{
					kind: "heading",
					text: "Why the airfoil choice is the whole game",
					level: 2,
				},
				{
					kind: "prose",
					text: "A wind turbine is the purest example of 'airfoil study pays the bills'. Recall the tangential (torque-producing) force coefficient from the blade-element section, c_t = c_l sin φ − c_d cos φ: DRAG enters with a minus sign, so every drag count is torque — and therefore annual energy — thrown away. Because the inflow angle φ is small on the fast-moving outboard blade, sinφ is small and cosφ ≈ 1, which means drag is subtracted almost at full strength while lift only contributes its small sinφ projection. The consequence is stark: outboard sections live or die on their LIFT-TO-DRAG RATIO at the operating Reynolds number. Picking the right airfoil is not a detail; it sets the power curve.",
				},
				{
					kind: "prose",
					text: "Let us actually design one. Take a small horizontal-axis machine: rotor radius R = 4 m, three blades, rated near a wind of U ≈ 8 m/s, run at a tip-speed ratio λ = 7 (typical for a modern 3-blade rotor). We will design the OUTBOARD section at 80% span (r = 3.2 m), where most of the torque is made (torque ∝ r) and where L/D matters most.",
				},
				{
					kind: "heading",
					text: "Step 1 — pin down the design point (speed, Reynolds number)",
					level: 3,
				},
				{
					kind: "prose",
					text: "The section does not feel the wind speed U — it feels the RELATIVE wind W, dominated on the outboard blade by its own rotational speed Ωr. From λ we get the rotor speed Ω = λU/R, then the in-plane speed Ωr, then the relative wind W (ignoring induction for a first estimate), and finally the section Reynolds number that every polar must be run at:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\Omega=\\frac{\\lambda U}{R},\\quad W\\approx\\sqrt{U^2+(\\Omega r)^2},\\quad Re=\\frac{W\\,c}{\\nu},\\quad \\tan\\phi=\\frac{U}{\\Omega r}",
					unicode: "Ω = λU/R ,   W ≈ √(U² + (Ωr)²) ,   Re = W·c/ν ,   tan φ = U/(Ωr)",
				},
				{
					kind: "problem",
					prompt: "For the machine above (R = 4 m, λ = 7, U = 8 m/s) with a chord c = 0.15 m at r = 3.2 m and air ν = 1.5×10⁻⁵ m²/s, find Ω, the relative wind W, the inflow angle φ, and the section Reynolds number.",
					given: ["R = 4 m", "λ = 7", "U = 8 m/s", "r = 3.2 m (0.8R)", "c = 0.15 m", "ν = 1.5e-5 m²/s"],
					hint: "Ω = λU/R; Ωr; W = √(U² + (Ωr)²); φ = atan(U/Ωr); Re = Wc/ν.",
					working: ["Ω = 7 × 8 / 4 = 14 rad/s  (≈ 134 rpm)", "Ωr = 14 × 3.2 = 44.8 m/s", "W = √(8² + 44.8²) = √(64 + 2007) ≈ 45.5 m/s", "φ = atan(8 / 44.8) = 10.1°", "Re = 45.5 × 0.15 / 1.5e-5 ≈ 4.5×10⁵"],
					answer: "Ω ≈ 14 rad/s, W ≈ 45.5 m/s, φ ≈ 10.1°, Re ≈ 4.5×10⁵. So this section must be characterised at Re ≈ 0.45 M — not a textbook 3 M — and the blade must be twisted so its α sits near φ ≈ 10° minus the best-L/D angle. Everything downstream is decided at this Reynolds number.",
				},
				{
					kind: "heading",
					text: "Step 2 — the airfoil brief for this machine",
					level: 3,
				},
				{
					kind: "prose",
					text: "At Re ≈ 0.45 M the boundary layer is easily tripped and laminar separation bubbles are a real risk, so the brief is: high max-L/D at low Re, a gentle (not abrupt) stall, and tolerance to leading-edge roughness (bugs, rain, erosion degrade a peaky airfoil fast). Different turbine CLASSES shift this brief — worth knowing before you shortlist:",
				},
				{
					kind: "list",
					ordered: false,
					items: ["Small turbines (<100 kW, Re 0.3–1 M): thin (12–16% t/c), high-L/D, roughness-tolerant. Families: SG604x, SD70xx, NREL S822/S823, and the well-documented NACA 4415 as a first cut.", "Utility turbines (MW, Re 3–9 M): dedicated families — NREL S-series (S816/S817/S818), Delft DU (DU 91-W2-250, DU 93-W-210, DU 97-W-300), FFA-W3, Risø. Thick (25–40%) structural sections inboard, thin high-L/D outboard.", "Stall-regulated rotors (fixed pitch): you WANT a well-defined, gentle stall at the rated wind, because the airfoil itself caps the power — the classic NREL S809 was designed for exactly this.", "Pitch-regulated rotors: you want the highest clean L/D you can get; the blade pitches to shed excess power, so stall behavior matters less than peak efficiency.", "High-λ / low-solidity rotors: thin outboard sections for high L/D at the high local Reynolds number the fast tip sees."],
				},
				{
					kind: "heading",
					text: "Step 3 — measure the candidates in AeroTUI / XFOIL",
					level: 3,
				},
				{
					kind: "prose",
					text: "Now stop guessing and MEASURE. Sweep each shortlisted airfoil's polar at the station Reynolds number, read the maximum L/D and the angle of attack where it occurs, and compare candidates head-to-head at the same Re. This is the initial-metrics loop the whole app is built for:",
				},
				{
					kind: "code",
					lang: "bash",
					caption: "Get the initial metrics: sweep + compare candidate sections at the design Re ≈ 4.5×10⁵.",
					code: "# Full polar (CL, CD, CL/CD vs alpha) at THIS station's Reynolds number\naerotui polar \"NACA 4415\" -r 4.5e5 --alpha-start -4 --alpha-end 16 --json -o n4415.json\n\n# Compare candidate small-turbine sections head-to-head at the same Re\naerotui compare \"NACA 4415\" \"sg6043\" \"s822\" -r 4.5e5\n\n# Read the design point: L/D and stall margin at a trial angle\naerotui analyze \"sg6043\" -a 6 -r 4.5e5",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "What to read off the polars: (1) the PEAK L/D value — bigger is more energy; (2) the α at that peak — it sets the blade TWIST at this station (θ = φ − α_bestLD); (3) CLmax and how ABRUPT the stall is — a soft stall is safer for gust loads and essential for a stall-regulated rotor; (4) how much L/D drops with roughness or a Re change — a robust airfoil beats a peaky one that only shines in the tunnel. Always compare candidates at the same Re, because L/D at 0.45 M and at 3 M can rank airfoils differently.",
				},
				{
					kind: "heading",
					text: "Step 4 — decide and set the twist",
					level: 3,
				},
				{
					kind: "prose",
					text: "Pick the airfoil with the best robust L/D at the station Re and an acceptable stall, then twist the blade so this station runs at its best-L/D angle at the design wind: θ(r) = φ(r) − α_bestLD. Repeat Steps 1–4 at each spanwise station (thicker, more structural sections inboard where φ is large and the torque arm is short; thin high-L/D sections outboard) and you have the blade's full chord-and-twist schedule — the aerodynamic design of the rotor. Hand that to the FEA tab to size the spar, and to the Genetic-Optimization module to automate the section/twist search.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is the answer to 'why do I need airfoil analysis to build a turbine?' — because the airfoil's L/D at the real, per-station Reynolds number, chosen against the turbine's class and control strategy, is what sets the power curve. AeroTUI (or XFOIL directly) turns that from folklore into numbers you can compare before you ever cut a mould.",
				},
				{
					kind: "xref",
					items: [{ label: "Steady Flight — the drag polar & max-L/D you are reading off", moduleId: "steady-flight", sectionId: "drag-polar" }, { label: "The Boundary Layer — the stall behavior you are judging", moduleId: "boundary-layer", sectionId: "separation" }, { label: "Genetic Optimization — automate the section/twist search", moduleId: "genetic-optimization", sectionId: "why-search" }],
				},
				{
					kind: "citation",
					sources: ["nrel_5mw", "hansen_wt", "manwell_wind", "drela_xfoil"],
					note: "Turbine airfoil families, per-station Reynolds design and the selection workflow.",
				},
			],
		},
		{
			id: "propellers",
			title: "Propellers: the same theory, run backward",
			summary: "Flip the energy flow and every equation in this module becomes propeller theory.",
			blocks: [
				{
					kind: "prose",
					text: "Everything this module built transfers to propellers with one sign change: a turbine REMOVES energy from the stream (the wake is slower than the wind), a propeller ADDS it (the slipstream is faster than flight speed). The actuator disc, the blade element, the velocity triangle and the BEM iteration all carry over — the induced velocity just points the other way, and the useful output is thrust instead of shaft power.",
				},
				{
					kind: "prose",
					text: "Momentum theory, rerun for a propeller: the disc accelerates the flow from the flight speed V to V + 2w far downstream, taking half the increment (w) at the disc itself — the mirror image of the turbine's U(1−a) and U(1−2a). Thrust is the momentum added, and because the disc pushes the air it works at the disc speed (V + w) while the aircraft only moves at V, the ratio is an efficiency ceiling exactly analogous to the Betz limit:",
				},
				{
					kind: "math",
					display: true,
					latex: "T = 2\\rho A (V+w)\\,w,\\qquad \\eta_{ideal} = \\frac{TV}{T(V+w)} = \\frac{1}{1+w/V} = \\frac{2}{1+\\sqrt{1+C_T}}",
					unicode: "T = 2ρA(V+w)·w        η_ideal = V/(V+w) = 2 / (1 + √(1+C_T)),   C_T = T/(½ρV²A)",
					caption: "Froude's ideal propeller efficiency. Big, lightly-loaded discs (small w for the same T) are efficient; small, heavily-loaded ones are not — the same disc-loading logic that gives helicopters huge rotors.",
				},
				{
					kind: "prose",
					text: "At the blade element the velocity triangle flips too: the section still sees the rotational speed Ωr crossed with an axial flow, but now the axial component is the flight speed plus induced flow, and the lift is tilted to give a FORWARD (thrust) component while drag again subtracts. The operating point is set by the advance ratio J = V/(nD) — the propeller's tip-speed-ratio equivalent — and a fixed-pitch propeller is only 'twisted right' at one J, which is why cruise props and climb props are different props.",
				},
				{
					kind: "problem",
					prompt: "A propeller of diameter D = 1.8 m produces T = 2000 N of thrust at V = 50 m/s (ρ = 1.225 kg/m³). What is its ideal (Froude) efficiency — the ceiling no blade design can beat?",
					given: ["D = 1.8 m → A = π(0.9)² = 2.545 m²", "T = 2000 N", "V = 50 m/s", "η = 2/(1+√(1+C_T)), C_T = T/(½ρV²A)"],
					hint: "Compute the thrust loading C_T first.",
					working: [
						"½ρV²A = 0.5 × 1.225 × 2500 × 2.545 = 3898 N",
						"C_T = 2000 / 3898 = 0.513",
						"η = 2 / (1 + √1.513) = 2 / (1 + 1.230) = 0.897",
					],
					answer: "η_ideal ≈ 0.90 — the momentum-theory ceiling. A real propeller at this loading might deliver 0.80–0.85 after blade drag and swirl; if someone quotes you more than 0.90, momentum theory says they are mistaken. This is the turbine module's Betz argument, mirrored.",
				},
				{
					kind: "xref",
					items: [
						{ label: "This module — the actuator disc the propeller mirrors", moduleId: "wind-turbine", sectionId: "momentum-betz" },
						{ label: "This module — the blade element & velocity triangle", moduleId: "wind-turbine", sectionId: "blade-element" },
						{ label: "Stability & Control — where the thrust line meets the moment balance", moduleId: "stability-control", sectionId: "trim-and-stability" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "hansen_wt", "wiki_bem"], note: "Actuator-disc (Froude) propeller theory and blade-element duality." },
			],
		},
	],
};
