/**
 * Module: Compressibility & Critical Mach.
 *
 * Why low-speed aerodynamics quietly assumes constant density, when that breaks
 * (Mach), the isentropic relations that quantify it, how we correct for it
 * (Prandtl–Glauert / Karman–Tsien — exactly what AeroTUI uses for CPmin → Mcrit),
 * the full critical-Mach construction, and what goes wrong transonically (the
 * supersonic pocket, the shock, drag divergence) and how designers fight back
 * (supercritical airfoils, sweep, the area rule).
 */

import type { Module } from "../types";

export const COMPRESSIBILITY: Module = {
	id: "compressibility",
	title: "Compressibility & Critical Mach",
	subtitle: "When air stops behaving like an incompressible fluid",
	level: "advanced",
	minutes: 23,
	sections: [
		{
			id: "mach",
			title: "The Mach number — when density changes matter",
			summary: "Below ~M 0.3 air is effectively incompressible; above it, density variation bites.",
			blocks: [
				{
					kind: "prose",
					text: "One idealization is still standing from everything before this point: constant density. This module removes it. Everything in the earlier modules quietly assumed the density ρ is constant. That is an excellent approximation at low speed — but air is a gas, and gases are springy: squeeze them and they get denser. As an airfoil moves faster, the pressure changes it creates around itself grow (remember dynamic pressure scales as V²), and once those pressure changes are a noticeable fraction of the ambient pressure, they squeeze the air enough to change its density too. When that happens the flow is COMPRESSIBLE, and several things you took for granted stop being true.",
				},
				{
					kind: "prose",
					text: "The single number that decides whether compressibility matters is the Mach number: the flow speed divided by the local speed of sound. The speed of sound is not an arbitrary constant — it is the speed at which a small pressure disturbance (a sound wave) propagates through the gas, and for an ideal gas it depends only on temperature:",
				},
				{
					kind: "math",
					display: true,
					latex: "M = \\frac{V}{a}, \\qquad a = \\sqrt{\\gamma R T}",
					unicode: "M = V / a ,   a = √(γRT)   (a = speed of sound; γ = 1.4, R = 287 J/kg·K for air)",
					caption: "γ is the ratio of specific heats (1.4 for diatomic air); R is the specific gas constant; T is the ABSOLUTE temperature in kelvin.",
				},
				{
					kind: "prose",
					text: "Why the speed of sound depends on temperature: sound is passed molecule-to-molecule by collisions, and temperature is molecular speed. Hotter air → faster molecules → disturbances relayed faster. This is why a is lower high up where it is cold (≈295 m/s at cruise altitude vs ≈340 m/s at sea level), so the same true airspeed is a higher Mach number up high — one reason airliners are Mach-limited in the cruise, not speed-limited.",
				},
				{
					kind: "prose",
					text: "Mach number is really a ratio of two energies: the ordered kinetic energy of the flow (½ρV²) to the random thermal energy of the molecules (∝ ρa²). When M is small the flow's motion is a tiny perturbation on the thermal jostling and the gas has no trouble rearranging its density to almost-constant; when M approaches 1 the flow's kinetic energy rivals the thermal energy and density must change a lot.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\Delta\\rho}{\\rho} \\sim \\tfrac12 M^2 \\quad\\Rightarrow\\quad M=0.3 \\Rightarrow \\frac{\\Delta\\rho}{\\rho}\\approx 4.5\\%",
					unicode: "Δρ/ρ ≈ ½ M²   →   at M = 0.3, density varies ~4.5%  (the usual 'incompressible' cutoff)",
					caption: "This is why M = 0.3 is the conventional threshold: below it, ignoring density change costs < 5% and we treat the flow as incompressible.",
				},
				{
					kind: "list",
					ordered: false,
					items: [
						"M < 0.3 — incompressible: density change negligible; all the earlier modules apply as-is.",
						"0.3 < M < 0.8 — subsonic compressible: still subsonic everywhere, but you must correct for density (Prandtl–Glauert / Karman–Tsien).",
						"0.8 < M < 1.2 — transonic: pockets of supersonic flow appear even though the aircraft is subsonic; shocks form; drag rises sharply. The hardest regime.",
						"1.2 < M < 5 — supersonic: shock waves everywhere, a fundamentally different (hyperbolic) flow.",
						"M > 5 — hypersonic: shocks sit on the surface, the air heats and chemically reacts; a world of its own.",
					],
				},
				{
					kind: "ascii",
					diagramId: "machCone",
					caption: "Why M = 1 is special. Subsonic: pressure waves outrun the body and spread ahead, 'warning' the air so it can move aside gently. Supersonic: the body outruns its own waves, which pile into a Mach cone (a shock). sin μ = 1/M.",
					art: [
						"  SUBSONIC  M<1                 SUPERSONIC  M>1",
						"     (((  •  )))                       \\\\  ___",
						"   waves spread out,            •========  >   Mach cone (shock)",
						"   reach the air ahead                //  ‾‾‾",
						"                                  waves pile up; sin μ = 1/M",
						"   air gets 'warned'           the body outruns its own sound",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Why it matters here: the incompressible tools you have learned (thin-airfoil theory, XFOIL, NeuralFoil) live in the M < 0.3 world by default and lean on a correction up to ~M 0.7. Knowing the Mach number tells you which physics — and which tool — you are allowed to trust. AeroTUI carries Mach through every analysis so the correction is applied consistently.",
				},
				{
					kind: "problem",
					prompt:
						"An airliner cruises at V = 250 m/s at an altitude where the air temperature is T = 223 K (about −50 °C). (a) What is the local speed of sound? (b) What is the cruise Mach number? (c) Is a compressibility correction needed?",
					given: ["V = 250 m/s", "T = 223 K", "γ = 1.4", "R = 287 J/kg·K"],
					hint: "a = √(γRT); M = V/a; compare M against the 0.3 threshold.",
					working: [
						"a = √(1.4 × 287 × 223) = √(89 605) ≈ 299 m/s",
						"M = V/a = 250 / 299 = 0.836",
						"0.836 ≫ 0.3, and it is above the ~0.8 transonic onset",
					],
					answer:
						"a ≈ 299 m/s, M ≈ 0.84 — firmly compressible and in fact transonic: local supersonic pockets are likely, so neither the incompressible assumption NOR a simple linear correction is enough here; this is drag-divergence territory (the reason real airliners cruise near M 0.78–0.85 with swept, supercritical wings).",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — dynamic pressure ½ρV² and the V² scaling", moduleId: "steady-flight", sectionId: "dynamic-pressure" },
						{ label: "Governing Equations — where Mach emerges from non-dimensionalising", moduleId: "governing-equations", sectionId: "reynolds" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "nasa_ns"], note: "Mach number, the speed of sound, and the incompressibility threshold." },
			],
		},
		{
			id: "isentropic",
			title: "Isentropic relations — the bookkeeping of compressible flow",
			summary: "Total (stagnation) temperature, pressure and density as functions of Mach — the toolkit for everything that follows.",
			blocks: [
				{
					kind: "prose",
					text: "Before correcting airfoils we need the exact bookkeeping for how a gas's properties change as it speeds up or slows down. For flow that is smooth (no shocks) and effectively frictionless and adiabatic away from the thin boundary layer — ISENTROPIC flow, meaning constant entropy — the relations are two short derivations, not decrees. First, energy: steady adiabatic flow conserves the TOTAL ENTHALPY h + V²/2 along a streamline (the compressible sibling of Bernoulli). For a perfect gas h = c_p T with c_p = γR/(γ−1), and a = √(γRT); substitute and divide by c_p T:",
				},
				{
					kind: "math",
					display: true,
					latex: "c_p T + \\tfrac12 V^2 = c_p T_0\\;\\Longrightarrow\\;\\frac{T_0}{T} = 1 + \\frac{V^2}{2c_pT} = 1 + \\frac{\\gamma-1}{2}\\,\\frac{V^2}{a^2}",
					unicode: "c_p T + ½V² = c_p T₀     ⇒     T₀/T = 1 + V²/(2 c_p T) = 1 + ((γ−1)/2)·(V/a)²",
					caption: "Energy conservation alone gives the temperature ratio — the (γ−1)/2 appears because c_p = γR/(γ−1) and a² = γRT. Bringing the flow to rest at a stagnation point realizes T₀ physically:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{T_0}{T} = 1 + \\frac{\\gamma-1}{2}\\,M^2",
					unicode: "T₀ / T = 1 + ½(γ−1) M²      (total-to-static temperature ratio)",
					caption: "T₀ is what a thermometer moving with the flow, then stopped, would read. Because energy is conserved, T₀ is CONSTANT along the flow even as T and V change.",
				},
				{
					kind: "prose",
					text: "Because the process is isentropic, pressure and density follow from temperature through the isentropic power laws p ∝ T^(γ/(γ−1)) and ρ ∝ T^(1/(γ−1)). Substituting the temperature ratio gives the two relations you will use constantly:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{p_0}{p} = \\left(1 + \\tfrac{\\gamma-1}{2}M^2\\right)^{\\frac{\\gamma}{\\gamma-1}}, \\qquad \\frac{\\rho_0}{\\rho} = \\left(1 + \\tfrac{\\gamma-1}{2}M^2\\right)^{\\frac{1}{\\gamma-1}}",
					unicode: "p₀/p = (1 + ½(γ−1)M²)^(γ/(γ−1))        ρ₀/ρ = (1 + ½(γ−1)M²)^(1/(γ−1))",
				},
				{
					kind: "prose",
					text: "Two payoffs. First, these say precisely how much the density changes: expand p₀/p for small M and you recover the incompressible Bernoulli result p₀ = p + ½ρV², plus compressible corrections of order M². Second, they underpin how a real airspeed indicator works: it senses the total-minus-static pressure and, at speed, must use the compressible relation (not ½ρV²) to report the right Mach number.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Total temperature is not academic: at M 0.85 the stagnation temperature is ~14% above ambient in kelvin — tens of degrees of aerodynamic heating on the leading edge and Pitot probes. At M 3 it is several hundred degrees; at hypersonic speeds it is what melts things. The same 1 + ½(γ−1)M² factor governs it all.",
				},
				{
					kind: "problem",
					prompt:
						"Flow at M = 0.8 approaches an airfoil's leading edge and stagnates. Using the isentropic relations (γ = 1.4), by what factor does (a) the temperature and (b) the pressure rise from freestream to the stagnation point?",
					given: ["M∞ = 0.8", "γ = 1.4"],
					hint: "Use T₀/T = 1 + 0.2 M² and p₀/p = (T₀/T)^3.5.",
					working: [
						"T₀/T = 1 + 0.2 × 0.8² = 1 + 0.2 × 0.64 = 1.128",
						"p₀/p = 1.128^(1.4/0.4) = 1.128^3.5 = 1.524",
					],
					answer:
						"Temperature rises ~12.8% (in kelvin) and pressure ~52% at the stagnation point. Compare the incompressible estimate p₀/p = 1 + ½γM² = 1 + 0.7×0.64 = 1.448 (a 45% rise): the compressible answer is noticeably higher — exactly the correction the next section formalises for the whole Cp field.",
				},
				{
					kind: "xref",
					items: [
						{ label: "How a Wing Makes Lift — Bernoulli, its incompressible ancestor", moduleId: "how-wings-lift", sectionId: "bernoulli-validity" },
						{ label: "Steady Flight — the stagnation point and dynamic pressure", moduleId: "steady-flight", sectionId: "dynamic-pressure" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals"], note: "Isentropic flow relations (Anderson, Fundamentals of Aerodynamics, ch. 8)." },
			],
		},
		{
			id: "corrections",
			title: "Compressibility corrections (what AeroTUI uses)",
			summary: "Prandtl–Glauert and Karman–Tsien scale an incompressible Cp up to a compressible one.",
			blocks: [
				{
					kind: "prose",
					text: "Solving the full compressible flow is expensive. The beautiful shortcut of subsonic compressible aerodynamics is that, as long as the flow stays subsonic everywhere, you can take the CHEAP incompressible answer and simply SCALE it for Mach. This works because, after linearising the small-disturbance potential equation, a compressible subsonic flow maps onto an equivalent incompressible one by a stretch of the coordinates — the Prandtl–Glauert transformation. The upshot is a scaling factor on the pressure coefficient:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_p = \\frac{C_{p,0}}{\\sqrt{1 - M_\\infty^2}} \\quad\\text{(Prandtl–Glauert)}",
					unicode: "Cp = Cp,0 / √(1 − M∞²)     (Prandtl–Glauert: every pressure coefficient deepens by 1/√(1−M²))",
					caption: "Cp,0 is the incompressible pressure coefficient at a point; the compressible one is larger in magnitude. The lift-curve slope scales the same way: a₀,comp = 2π/√(1−M²).",
				},
				{
					kind: "prose",
					text: "Prandtl–Glauert is the crudest correction (it treats the disturbance as vanishingly small). Two refinements keep the same 1/√(1−M²) skeleton but add a term that accounts for the local pressure being already perturbed — they are more accurate near the suction peak, which is exactly where it matters:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_p = \\frac{C_{p,0}}{\\sqrt{1-M_\\infty^2} + \\left[\\frac{M_\\infty^2\\,(1+\\frac{\\gamma-1}{2}M_\\infty^2)}{2\\sqrt{1-M_\\infty^2}}\\right] C_{p,0}} \\quad\\text{(Karman–Tsien / Laitone)}",
					unicode: "Cp = Cp,0 / [ √(1−M²) + (M²(1+½(γ−1)M²) / 2√(1−M²)) · Cp,0 ]   (Karman–Tsien, Laitone)",
					caption: "The extra Cp,0 term in the denominator makes the correction non-linear — deep suction gets corrected more, which is what governs the critical Mach.",
				},
				{
					kind: "prose",
					text: "The physical message is the same in all three: as freestream Mach rises, the suction peak gets DEEPER (more negative Cp). Push M∞ high enough and the local flow over the suction peak reaches the speed of sound — the whole point of the next section. XFOIL, and AeroTUI's CPmin/critical-Mach mathematics, use a Karman–Tsien-type correction rather than bare Prandtl–Glauert precisely because the accuracy near the peak sets Mcrit.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Every one of these corrections DIVIDES by √(1−M²), which → 0 as M → 1: the correction blows up (the 'Prandtl–Glauert singularity'). That is not a real infinity — it is the linear theory screaming that it has left its domain. Trust the correction to ~M 0.7, treat 0.7–0.8 as rough, and past that you need transonic methods, not a scaling.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "See it in AeroTUI: press c to fetch the Cp distribution, or run :crit — it reports CPmin and the critical Mach computed with this correction. Run a Mach sweep (:set sweep mach then :polar) with the XFOIL engine and watch the coefficients climb as compressibility deepens the suction.",
				},
				{
					kind: "problem",
					prompt:
						"An airfoil at low speed has a minimum (most negative) pressure coefficient Cp,0 = −0.60. Using Prandtl–Glauert, what is its suction-peak Cp at M∞ = 0.7?",
					given: ["Cp,0 = −0.60", "M∞ = 0.7"],
					hint: "Cp = Cp,0 / √(1 − M²).",
					working: [
						"√(1 − 0.7²) = √(1 − 0.49) = √0.51 = 0.714",
						"Cp = −0.60 / 0.714 = −0.84",
					],
					answer:
						"The suction peak deepens from −0.60 to about −0.84 — a 40% increase in peak suction just from compressibility, with no change in angle of attack. Keep raising M and this peak will reach the sonic value Cp* (next section): that M∞ is the critical Mach.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "drela_xfoil"], note: "Prandtl–Glauert / Karman–Tsien / Laitone compressibility corrections." },
			],
		},
		{
			id: "critical-mach",
			title: "The critical Mach number — derived",
			summary: "Mcrit is where the deepening suction peak first hits the local speed of sound. AeroTUI computes it for you.",
			blocks: [
				{
					kind: "prose",
					text: "The critical Mach number Mcrit is the freestream Mach at which the flow first goes sonic somewhere on the airfoil — always at the suction peak, where the flow is fastest. It is the frontier between honest subsonic flow and the transonic trouble that follows, and it is a property of the airfoil shape and its angle of attack. Here is the exact construction AeroTUI carries out.",
				},
				{
					kind: "prose",
					text: "Step 1 — the sonic pressure coefficient Cp*. Ask: at a point where the LOCAL Mach is exactly 1, what is the pressure coefficient (measured against the freestream at M∞)? Both the local and freestream states share the same total pressure (isentropic flow), so the isentropic relations give a closed formula depending only on M∞:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_p^{*} = \\frac{2}{\\gamma M_\\infty^2}\\left[\\left(\\frac{1 + \\frac{\\gamma-1}{2}M_\\infty^2}{1 + \\frac{\\gamma-1}{2}}\\right)^{\\frac{\\gamma}{\\gamma-1}} - 1\\right]",
					unicode: "Cp* = (2/γM∞²) · [ ((1 + ½(γ−1)M∞²) / (1 + ½(γ−1)))^(γ/(γ−1)) − 1 ]",
					caption: "Cp* is the pressure coefficient a point must reach for the flow there to be sonic. It rises (gets less negative) as M∞ increases.",
				},
				{
					kind: "prose",
					text: "Step 2 — the airfoil's own suction peak vs Mach. From a single incompressible analysis you know the peak Cp,0 (the most negative pressure coefficient). The compressibility correction tells you how that peak deepens with M∞: Cp,peak(M∞) = Cp,0 / √(1−M∞²) (or the Karman–Tsien form). Step 3 — find where they meet. Cp* is a rising curve; Cp,peak(M∞) is a falling (deepening) curve. The M∞ where they cross is Mcrit: the freestream Mach at which the peak first equals the sonic value.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\text{Mcrit}:\\quad \\frac{C_{p,0}}{\\sqrt{1-M_\\infty^2}} \\;=\\; C_p^{*}(M_\\infty)",
					unicode: "Solve for M∞:   Cp,0 / √(1−M∞²)  =  Cp*(M∞)     ⟹   that M∞ is Mcrit",
					caption: "One nonlinear equation in one unknown — solved numerically (a root-find, exactly the numerical-methods module's territory).",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is precisely what :crit / the CPmin view does: it reads the suction peak from the Cp distribution, then intersects the correction curve with Cp*(M) to report Mcrit. A deeper suction peak (thicker airfoil, or higher angle of attack) → more-negative Cp,0 → the curves cross sooner → lower Mcrit. That is why fast aircraft use thin airfoils and cruise at low C_L: both keep the suction peak shallow and push Mcrit up.",
				},
				{
					kind: "problem",
					prompt:
						"Two airfoils at their cruise c_l have peak incompressible pressure coefficients Cp,0 = −0.43 (thin) and Cp,0 = −0.95 (thick). Qualitatively, which has the higher critical Mach, and why does that matter for a jet?",
					given: ["Thin: Cp,0 = −0.43", "Thick: Cp,0 = −0.95"],
					hint: "A shallower (less negative) suction peak needs a higher M∞ before the deepened peak reaches Cp*.",
					working: [
						"Cp,peak(M) = Cp,0/√(1−M²) deepens with M for both.",
						"The thin airfoil starts shallower (−0.43), so it must be pushed to a higher M∞ before its peak meets the (rising) Cp* curve.",
						"The thick airfoil's peak (−0.95) is already deep and meets Cp* at a lower M∞.",
					],
					answer:
						"The thin airfoil has the higher Mcrit. For a jet that means it can cruise faster before shocks and drag divergence appear — the core reason transonic wings are thin (≈10–12% t/c) and lightly loaded. AeroTUI's :crit quantifies this trade for any airfoil you load.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Numerical Methods — the root-find that solves the Mcrit equation", moduleId: "numerical-methods", sectionId: "root-finding" },
						{ label: "How a Wing Makes Lift — the suction peak that goes sonic first", moduleId: "how-wings-lift", sectionId: "cambridge" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals"], note: "Critical Mach construction via Cp* and the compressibility correction." },
			],
		},
		{
			id: "transonic",
			title: "Past Mcrit: the shock, drag divergence & how designers fight back",
			summary: "Beyond Mcrit a supersonic pocket forms, ends in a shock, drag rises sharply — and sweep, supercritical airfoils and the area rule push the pain higher.",
			blocks: [
				{
					kind: "prose",
					text: "Above Mcrit the airfoil is still flying subsonically overall, but a POCKET of locally supersonic flow forms over the suction peak. Supersonic flow cannot decelerate smoothly back to subsonic against the rising pressure toward the trailing edge — it does so almost discontinuously, through a SHOCK WAVE: a near-instant jump in pressure, density and temperature, across which entropy rises (the flow is no longer isentropic there). Two bad things follow. The pressure jump feeds forward into the boundary layer and tends to separate it (shock-induced separation). And the entropy rise shows up as a brand-new kind of drag — WAVE DRAG — that did not exist below Mcrit.",
				},
				{
					kind: "image",
					asset: "transonic-airfoils-cleynen-ccbysa3.png",
					alt: "Two airfoils at the same transonic Mach number. Top (1): a conventional airfoil with a large supersonic region (A), a strong near-normal shock (B), and a thick separated boundary layer / wake (C). Bottom (2): a supercritical airfoil with a flatter upper surface, a weaker and more rearward shock, and much less separation.",
					caption: "Conventional (1) vs supercritical (2) airfoil at the same transonic Mach. A = supersonic pocket, B = shock wave, C = separated boundary layer. The supercritical shape flattens the top to weaken and delay the shock — less wave drag, later divergence. Press d for full-screen.",
					credit: "Olivier Cleynen — CC BY-SA 3.0 (Wikimedia Commons).",
				},
				{
					kind: "ascii",
					diagramId: "transonic",
					art: [
						"  M<1  →→→        ___ sonic line ___        SHOCK",
						"                _-‾   M > 1 pocket   ‾-_     |",
						"        ______-‾                        ‾---|__",
						"   ____-‾‾                                   ‾‾‾----___",
						"  ( airfoil )                                          ",
						"   ‾‾‾----_______________________________________----‾‾‾",
						"  free stream subsonic; a supersonic pocket forms on top",
					].join("\n"),
					caption: "Schematic: above Mcrit a supersonic (M>1) pocket sits over the airfoil, bounded by the sonic line and closed by a shock — the onset of wave drag.",
				},
				{
					kind: "prose",
					text: "As M∞ climbs past Mcrit the supersonic pocket grows, the shock strengthens and marches aft, and the drag — flat until now — suddenly rockets upward. The Mach where the drag coefficient starts its steep climb (conventionally, where dCd/dM = 0.1 or Cd has risen ~20 counts above its low-speed value) is the DRAG-DIVERGENCE Mach number, Mdd, a little above Mcrit. This is the wall airliners cruise just beneath: a few hundredths of a Mach faster and fuel burn jumps for almost no extra ground speed.",
				},
				{
					kind: "math",
					display: true,
					latex: "M_\\text{crit} < M_\\text{dd} < 1, \\qquad c_{d,\\text{wave}} \\;\\text{rises steeply for } M_\\infty > M_\\text{dd}",
					unicode: "Mcrit < Mdd < 1 ;   wave drag climbs steeply once M∞ > Mdd  (the 'sound barrier' of drag)",
				},
				{
					kind: "heading", text: "Three ways designers push the pain higher", level: 3,
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"SWEEP the wing. Only the velocity component NORMAL to the leading edge drives the airfoil physics, and that component is V·cos Λ. Sweeping the wing back by Λ means the wing 'feels' a lower effective Mach (M·cos Λ), so shocks and drag divergence are delayed to a higher flight Mach. (Cost: less lift per unit area, structural/aeroelastic complications, spanwise flow.)",
						"SUPERCRITICAL airfoils (Whitcomb). Flatten the upper surface so the supersonic pocket is weak and spread out, ending in a gentle shock far aft; recover the lost lift with aft camber underneath. Same thickness, much higher Mdd — the reason modern jets can be both thick (roomy, light spars) and fast. The image above contrasts this shape (2) with a conventional one (1).",
						"The AREA rule (Whitcomb again). Transonic wave drag depends on how the whole aircraft's cross-sectional area varies along its length; a smooth distribution minimises it. Pinching the fuselage where the wing adds area (the 'coke-bottle' or 'wasp waist') can cut transonic drag dramatically — the fix that made early supersonic fighters actually go supersonic.",
					],
				},
				{
					kind: "callout",
					tone: "history",
					text: "Richard Whitcomb at NASA Langley gave transonic flight two of its biggest gifts — the area rule (1952) and the supercritical airfoil (1960s) — both discovered largely in the wind tunnel. Nearly every jet airliner flying today wears a supercritical wing on an area-ruled body.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Where AeroTUI's tools end: XFOIL and NeuralFoil model WEAK compressibility through the correction, so they are trustworthy up to about Mcrit. Strong shocks and shock-induced separation break their assumptions — that regime needs a compressible CFD solver (the CFD/turbulence module). Knowing Mcrit from :crit tells you exactly when you have flown off the edge of the fast tools and must reach for CFD.",
				},
				{
					kind: "problem",
					prompt:
						"A wing has a drag-divergence Mach number Mdd = 0.72 when unswept. Roughly what sweep angle Λ would let it cruise at M∞ = 0.80 with the same normal-Mach (i.e. the same shock behavior it had at 0.72)?",
					given: ["Unswept Mdd = 0.72", "Desired cruise M∞ = 0.80", "Simple-sweep rule: effective Mach = M∞ cos Λ"],
					hint: "Set M∞ cos Λ = 0.72 and solve for Λ.",
					working: [
						"cos Λ = 0.72 / 0.80 = 0.90",
						"Λ = arccos(0.90) = 25.8°",
					],
					answer:
						"About 26° of sweep. That is exactly the ballpark of real airliner wings (25–35°): simple-sweep theory over-predicts the benefit, so designers add a margin, but the mechanism — trading planform sweep for a higher usable cruise Mach — is why fast jets have swept wings.",
				},
				{
					kind: "links",
					items: [
						{ label: "NASA — the role of the Mach number", url: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/role-of-the-mach-number/" },
						{ label: "Wikipedia — Critical Mach number", url: "https://en.wikipedia.org/wiki/Critical_Mach_number" },
						{ label: "Wikipedia — Prandtl–Glauert transformation", url: "https://en.wikipedia.org/wiki/Prandtl%E2%80%93Glauert_transformation" },
						{ label: "Wikipedia — Supercritical airfoil", url: "https://en.wikipedia.org/wiki/Supercritical_airfoil" },
						{ label: "Wikipedia — Area rule", url: "https://en.wikipedia.org/wiki/Area_rule" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — why the V³ power penalty bites at speed", moduleId: "steady-flight", sectionId: "dynamic-pressure" },
						{ label: "CFD & Turbulence — the compressible solver you need past Mcrit", moduleId: "cfd-theory", sectionId: "running-a-solve" },
						{ label: "Boundary Layer — shock-induced separation", moduleId: "boundary-layer", sectionId: "separation" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "nasa_drag"], note: "Critical Mach, transonic shocks, drag divergence, sweep, supercritical airfoils and the area rule." },
			],
		},
	],
};
