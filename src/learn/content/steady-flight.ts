/**
 * Module: Steady Flight & the Force Balance.
 *
 * The bridge from the maths to the physics: the four forces, why every
 * aerodynamic force scales with the dynamic pressure ½ρV², the lift and drag
 * equations and where their coefficients come from, the lift curve and the drag
 * polar, and gliding flight (glide ratio = L/D). Plain-language first, then the
 * derivation, and a forward link at every step to where it's used in AeroTUI.
 */

import type { Module } from "../types";

export const STEADY_FLIGHT: Module = {
	id: "steady-flight",
	title: "Steady Flight & the Force Balance",
	subtitle: "The four forces, the lift & drag equations, and the glide — derived from scratch",
	level: "intro",
	minutes: 19,
	sections: [
		{
			id: "four-forces",
			title: "The four forces",
			summary: "In steady flight, lift balances weight and thrust balances drag. That's it.",
			blocks: [
				{
					kind: "prose",
					text: "In plain terms: an aeroplane in steady, level flight is in a tug-of-war that nobody is winning. Four forces act on it — LIFT (up), WEIGHT (down), THRUST (forward), DRAG (back) — and 'steady' means they exactly cancel in pairs. Nothing accelerates, so by Newton's first law the forces must balance.",
				},
				{
					kind: "image",
					asset: "four-forces-nasa-pd.png",
					alt: "NASA diagram 'Four Forces on an Airplane': an airliner with lift up, weight down, thrust forward along the flight path, and drag backward along it.",
					caption: "The four forces, as NASA draws them: lift ⟂ to the flight path, weight toward the earth’s center, thrust and drag along the path. In steady flight lift = weight and thrust = drag. Press d for full-screen.",
					credit: "NASA Glenn Research Center — public domain (US federal government work).",
				},
				{
					kind: "ascii",
					diagramId: "flightForces",
					caption: "Unbalance either pair and the aircraft accelerates that way: climb or descend, speed up or slow down.",
					art: [
						"                  LIFT",
						"                   ^",
						"                   |",
						"     DRAG  <------[ * ]------>  THRUST",
						"                   |          (* = centre of gravity)",
						"                   v",
						"                 WEIGHT",
						"",
						"   steady level flight:   LIFT = WEIGHT    and    THRUST = DRAG",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "L=W\\quad(\\text{vertical}),\\qquad T=D\\quad(\\text{horizontal})",
					unicode: "L = W   (vertical balance)        T = D   (horizontal balance)",
				},
				{
					kind: "prose",
					text: "But 'L = W, T = D' is the level-flight special case. In general the balance is taken along and perpendicular to the FLIGHT path, tilted by the climb (or descent) angle γ. Resolving weight into those two directions gives the steady-climb equations — the real force balance every performance calculation starts from:",
				},
				{
					kind: "math",
					display: true,
					latex: "L = W\\cos\\gamma, \\qquad T = D + W\\sin\\gamma",
					unicode: "L = W cos γ ,   T = D + W sin γ    (steady climb/descent at flight-path angle γ)",
					caption: "γ > 0 climbing, γ < 0 gliding. In level flight γ = 0 and these collapse to L = W, T = D.",
				},
				{
					kind: "prose",
					text: "Read the physics off the equations. In a climb the thrust does double duty — it overcomes drag and hauls part of the weight uphill (the W sin γ term), which is why climbing demands EXCESS thrust beyond what cruise needs. And because cos γ < 1, the lift required is slightly LESS than the weight in a climb: the wing is partly relieved because thrust now shares the vertical load. Cut the thrust (γ < 0) and W sin γ reverses into the 'engine' — gravity drives you down the glide slope, the subject of the gliding section below.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "A stubborn misconception: 'lift always equals weight.' It does not. Lift equals weight only in steady level flight. In a climb L = W cos γ; in a banked turn lift must EXCEED weight (next section); while accelerating, the along-path forces are deliberately unbalanced. 'Lift = weight' is a special case, not a law.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Why it matters: this is the whole reason we compute lift and drag. The wing must make L = W to stay up, and the engine must make T = D to hold speed. Everything else in this course — airfoils, polars, the boundary layer — exists to make lift cheaply (low drag) so these two equations can be satisfied efficiently.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "nasa_lift"] },
			],
		},
		{
			id: "maneuvering",
			title: "Load factor & the flight envelope",
			summary: "Turning or pulling up needs more lift than weight; the ratio is the load factor n, and it defines the V–n envelope.",
			blocks: [
				{
					kind: "prose",
					text: "Level, unaccelerated flight is the easy case. The moment the aircraft MANOEUVRES — turns, pulls up, rides a gust — it accelerates, and Newton's second law says the forces no longer balance: there must be a net force to bend the flight path. That net force is supplied by extra lift. The ratio of the lift the wing is making to the aircraft's weight is the LOAD FACTOR n, measured in g's:",
				},
				{
					kind: "math",
					display: true,
					latex: "n = \\frac{L}{W} \\quad(\\text{load factor, in }g); \\qquad \\text{level flight: } n = 1",
					unicode: "n = L / W   (load factor, in g)     level flight → n = 1",
				},
				{
					kind: "prose",
					text: "Take the classic case: a steady level turn at bank angle φ. The lift vector tilts by φ, so its VERTICAL component must still carry the weight (L cos φ = W) while its HORIZONTAL component (L sin φ) supplies the centripetal force that curves the path. Dividing, the load factor in a level turn depends only on bank angle:",
				},
				{
					kind: "math",
					display: true,
					latex: "L\\cos\\phi = W \\;\\Rightarrow\\; n = \\frac{1}{\\cos\\phi}, \\qquad V_{stall}(n) = V_{stall,1g}\\sqrt{n}",
					unicode: "level turn:  n = 1 / cos φ      and      V_stall(n) = V_stall(1g) · √n",
					caption: "A 60° bank → n = 1/cos60° = 2 (pulling 2 g), and the stall speed rises by √2 ≈ 1.41. Steeper turns bite fast.",
				},
				{
					kind: "prose",
					text: "Two consequences fall straight out. First, because C_L,max is fixed, needing more lift (higher n) means a higher STALL SPEED — the wing stalls at √n times its 1-g stall speed, the 'accelerated stall' that makes over-banked, low-slow turns lethal. Second, the wing and spar feel n times the weight, so there is a MAXIMUM load factor the airframe survives. Plot the allowable region on axes of load factor n versus speed V and you get the V–n DIAGRAM (the flight envelope): the curved left edge is the aerodynamic stall limit (n = ½ρV²S·C_L,max / W, rising as V²), the flat top is the structural limit n_max, and the right edge is the never-exceed speed V_NE. The aircraft must stay inside this box.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This closes the loop to structures. The wing is not sized for cruise lift W — it is sized for the MANOEUVRE lift n·W at the corner of the envelope (a light aircraft is typically stressed for n = +3.8/−1.5, an airliner +2.5, a fighter +9). AeroTUI's aero-structural wizard (VSP → Structures) sizes the spar for exactly this: a 2.5-g limit-load case, n·W spread over the span. Aerodynamics sets the lift; the load factor sets how much structure must carry it.",
				},
				{
					kind: "problem",
					prompt: "An aircraft has a 1-g stall speed of 25 m/s. (a) What load factor does a steady 60° level bank pull? (b) What is its stall speed in that turn? (c) Why does this make steep, slow turns dangerous?",
					given: ["1-g stall speed V_s = 25 m/s", "Bank angle φ = 60°"],
					hint: "n = 1/cos φ; V_stall(n) = V_s·√n.",
					working: ["n = 1/cos60° = 1/0.5 = 2.0 (2 g)", "V_stall(2g) = 25 × √2 = 25 × 1.414 = 35.4 m/s"],
					answer: "(a) n = 2.0. (b) The stall speed jumps from 25 to ~35 m/s in the turn. (c) Enter a 60° bank at, say, 30 m/s — comfortably above the 25 m/s level stall — and you are now below the 35 m/s turning stall speed, so the wing stalls mid-turn with a wing already dropping. This accelerated stall is a classic base-to-final accident.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — the c_l,max/C_L,max that set the stall limit", moduleId: "steady-flight", sectionId: "lift-curve" },
						{ label: "FEA / Structures — sizing the spar for the n·W manoeuvre load", moduleId: "fea-manual", sectionId: "why-structures" },
					],
				},
				{
					kind: "citation",
					sources: ["anderson_fundamentals", "drela_flight"],
					note: "Load factor, the level-turn relation and the V–n manoeuvre envelope.",
				},
			],
		},
		{
			id: "dynamic-pressure",
			title: "Dynamic pressure — why ½ρV² is everywhere",
			summary: "The kinetic energy per unit volume of the oncoming air sets the scale of every aero force.",
			blocks: [
				{
					kind: "prose",
					text: "Plain idea: a force from moving air should grow with how DENSE the air is and how fast it hits — and faster matters a lot. Stopping a parcel of air converts its kinetic energy ½mV² into pressure; per unit volume (m → ρ) that's the DYNAMIC PRESSURE q. It is the natural 'unit' of aerodynamic pressure, and Bernoulli says it's exactly the pressure rise at a stagnation point.",
				},
				{
					kind: "math",
					display: true,
					latex: "q=\\tfrac12\\rho V^2\\quad[\\text{Pa}],\\qquad p_0=p_\\infty+\\tfrac12\\rho V^2\\;(\\text{Bernoulli})",
					unicode: "q = ½ ρ V²   (dynamic pressure, Pa)        p₀ = p∞ + ½ρV²   (stagnation pressure)",
				},
				{
					kind: "ascii",
					diagramId: "stagnation",
					caption: "At the stagnation point the flow is brought to rest (U → 0); its kinetic energy ½ρV² becomes pressure, so the pressure peaks there at p₀ = p∞ + ½ρV². That ½ρV² is the dynamic pressure every aero force scales with.",
					art: [
						"   U∞ --->   ___________",
						"   ---->    /           ‾‾--   streamlines split",
						"   ---->   ●===( blunt nose )    around the body",
						"   ---->    \\___________ __--",
						"   ↑ stagnation point: U = 0, pressure = p0 = p∞ + ½ρV²",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "Because the force is the pressure difference acting over the wing area S, every aerodynamic force is q × S × (a dimensionless shape/attitude number). That dimensionless number is the COEFFICIENT — the airfoil's job, isolated from how big or how fast the wing is.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Note the V² (quadratic): double the speed → four times the dynamic pressure → four times the lift at the same attitude. It's also why drag (and the power to overcome it, ∝ V³) punishes high speed so hard — the theme of the Compressibility chapter.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "nasa_lift_eq"] },
			],
		},
		{
			id: "standard-atmosphere",
			title: "The standard atmosphere (ISA)",
			summary: "Where ρ, T and p at altitude come from — the reference atmosphere every performance number assumes.",
			blocks: [
				{
					kind: "prose",
					text: "Every aerodynamic quantity so far leans on the state of the air: density ρ sets the dynamic pressure, temperature T sets the speed of sound (and so the Mach number), and together with viscosity they set the Reynolds number. But the atmosphere changes with altitude, day and weather — so engineering needs an agreed reference. That is the INTERNATIONAL STANDARD ATMOSPHERE (ISA): a defined average atmosphere that every performance chart, airspeed instrument and analysis tool assumes unless told otherwise.",
				},
				{
					kind: "math",
					display: true,
					latex: "T_0 = 288.15\\ \\mathrm{K},\\quad p_0 = 101\\,325\\ \\mathrm{Pa},\\quad \\rho_0 = 1.225\\ \\mathrm{kg/m^3}\\qquad(\\text{sea level})",
					unicode: "sea level:  T₀ = 288.15 K (15 °C)   p₀ = 101 325 Pa   ρ₀ = 1.225 kg/m³",
					caption: "The ISA sea-level state — the ρ = 1.225 kg/m³ used throughout this course is exactly this.",
				},
				{
					kind: "prose",
					text: "In the troposphere (up to 11 km, where airliners cruise) the standard temperature falls linearly at the LAPSE RATE of 6.5 K per kilometer, reaching 216.65 K (−56.5 °C) at the tropopause and holding constant above it. Pressure and density follow from hydrostatic balance (each layer of air must carry the weight of everything above it) combined with the ideal-gas law — stated here, derived in any performance text:",
				},
				{
					kind: "math",
					display: true,
					latex: "T(h) = T_0 - 6.5\\,\\tfrac{\\mathrm{K}}{\\mathrm{km}}\\cdot h,\\qquad \\frac{dp}{dh} = -\\rho g,\\qquad p = \\rho R T",
					unicode: "T(h) = T₀ − 6.5 K/km · h   (h ≤ 11 km)      dp/dh = −ρg  +  p = ρRT  →  p(h), ρ(h)",
					caption: "Linear temperature + hydrostatics + ideal gas give the whole profile. At 11 km: T = 216.65 K, p ≈ 22.6 kPa, ρ ≈ 0.364 kg/m³ — the air holds barely 30% of sea-level density.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Why it matters everywhere: at cruise altitude the low ρ slashes dynamic pressure (so wings fly at higher C_L or higher speed), the low T lowers the speed of sound (so the same true airspeed is a higher Mach number), and Reynolds number drops with ρ. When a problem in this course hands you ρ, T at altitude — like the compressibility module's airliner at 223 K — those numbers are the ISA talking.",
				},
				{
					kind: "problem",
					prompt: "Using the ISA, find the standard temperature at h = 10 km, the local speed of sound there, and the Mach number of an airliner doing a true airspeed of 250 m/s. (γ = 1.4, R = 287 J/kg·K.)",
					given: ["T₀ = 288.15 K", "lapse rate 6.5 K/km (h ≤ 11 km)", "V = 250 m/s", "a = √(γRT)"],
					hint: "T(10 km) = 288.15 − 6.5×10. Then a = √(γRT) and M = V/a.",
					working: [
						"T(10 km) = 288.15 − 65 = 223.15 K   (≈ −50 °C)",
						"a = √(1.4 × 287 × 223.15) = √(89 665) ≈ 299 m/s",
						"M = 250 / 299 ≈ 0.84",
					],
					answer: "T ≈ 223 K, a ≈ 299 m/s, M ≈ 0.84 — precisely the numbers the Compressibility module's cruise problem used. The ISA is where they came from.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Compressibility — the Mach number this T feeds", moduleId: "compressibility", sectionId: "mach" },
						{ label: "Governing Equations — the Reynolds number ρ and ν feed", moduleId: "governing-equations", sectionId: "reynolds" },
					],
				},
				{ kind: "citation", sources: ["isa", "anderson_fundamentals"], note: "ISO 2533 standard atmosphere; tropospheric lapse rate and sea-level state." },
			],
		},
		{
			id: "lift-drag-equations",
			title: "The lift & drag equations",
			summary: "L = ½ρV²S·CL and D = ½ρV²S·CD — and what the coefficients mean.",
			blocks: [
				{
					kind: "prose",
					text: "Put the last two sections together. The force is dynamic pressure × area × a dimensionless coefficient. That gives the two equations the whole field revolves around — and, read backwards, the DEFINITION of the lift and drag coefficients as the force made non-dimensional:",
				},
				{
					kind: "math",
					display: true,
					latex: "L=\\tfrac12\\rho V^2 S\\,C_L,\\qquad D=\\tfrac12\\rho V^2 S\\,C_D",
					unicode: "L = ½ ρ V² S · C_L          D = ½ ρ V² S · C_D",
				},
				{
					kind: "math",
					display: true,
					latex: "C_L=\\frac{L}{\\tfrac12\\rho V^2 S},\\qquad C_D=\\frac{D}{\\tfrac12\\rho V^2 S}",
					unicode: "C_L = L / (½ρV²S)          C_D = D / (½ρV²S)   (dimensionless)",
					caption: "Coefficients strip out size, speed and air density, leaving the pure aerodynamics of the SHAPE at a given angle and Reynolds number.",
				},
				{
					kind: "prose",
					text: "This is why a wind-tunnel test of a small model at low speed predicts a full-size wing at high speed: matched coefficients (at the same angle of attack, Reynolds and Mach number) mean matched aerodynamics. It is the entire reason airfoil databases and analysis tools report coefficients, not raw forces. (Mind the case: XFOIL and NeuralFoil analyze a 2-D section, so what they report are the section's c_l and c_d — the wing-level C_L and C_D follow from them with the finite-wing corrections two sections below.)",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Where it shows up in AeroTUI: `aerotui analyze` and every polar return the section c_l and c_d for exactly this reason. To get an actual force, you supply ½ρV²S yourself. The 2-D section coefficients here become the 3-D wing's via finite-wing corrections (OpenVSP manual).",
				},
				{ kind: "citation", sources: ["nasa_lift_eq", "nasa_drag", "anderson_fundamentals"] },
			],
		},
		{
			id: "lift-curve",
			title: "The lift curve: c_l vs angle of attack — and the finite wing",
			summary: "Section lift rises ~linearly with α (slope 2π/rad); a real 3-D wing's curve is flatter and peaks lower.",
			blocks: [
				{
					kind: "prose",
					text: "Tilt an airfoil up (increase the angle of attack α) and its section lift coefficient c_l rises, very nearly in a straight line. Thin-airfoil theory derives the slope exactly: 2π per radian (about 0.11 per degree). It keeps rising until the boundary layer can no longer stay attached — the flow separates, c_l peaks at c_l,max, and the section STALLS.",
				},
				{
					kind: "math",
					display: true,
					latex: "c_l\\approx a_0\\,(\\alpha-\\alpha_{L=0}),\\qquad a_0=2\\pi\\,/\\text{rad (thin airfoil)}",
					unicode: "c_l ≈ a₀ (α − α_L=0),     a₀ = 2π per rad ≈ 0.11 per degree (thin-airfoil section slope)",
					caption: "α_L=0 is the zero-lift angle (negative for a cambered airfoil — it lifts at α = 0).",
				},
				{
					kind: "ascii",
					diagramId: "liftCurve",
					caption: "The section lift curve: linear with α (slope 2π/rad), then it rolls over at c_l,max and stalls.",
					art: [
						"  C_L",
						"   |                    CLmax",
						"   |                 __----___   <- stall (flow separates)",
						"   |              _-'         '",
						"   |           _-'   slope a0 = 2*pi / rad",
						"   |        _-'",
						"   |     _-'",
						"   |  _-'",
						"   +-'-------+-------------------- alpha (angle of attack)",
						"   α_L=0 (zero-lift angle; < 0 if cambered)",
					].join("\n"),
				},
				{ kind: "heading", text: "From the section to the wing: the finite-wing correction", level: 3 },
				{
					kind: "prose",
					text: "Everything above describes a 2-D SECTION — an airfoil of infinite span. A real wing is finite, and its tip vortices induce a downwash that tilts the oncoming flow slightly downward along the whole span. The wing therefore meets the air at a reduced effective angle of attack, and its lift-curve slope drops below the section's 2π. Lifting-line theory gives the standard correction in terms of the aspect ratio AR = b²/S and the span-efficiency factor e:",
				},
				{
					kind: "math",
					display: true,
					latex: "a=\\frac{a_0}{1+\\dfrac{a_0}{\\pi e\\,AR}},\\qquad C_L=a\\,(\\alpha-\\alpha_{L=0})",
					unicode: "a = a₀ / (1 + a₀/(π·e·AR))        C_L = a (α − α_L=0)   (the 3-D wing)",
					caption: "For AR = 8, e = 0.95: a = 6.283/(1 + 0.263) ≈ 4.97 per rad ≈ 0.087 per degree — about 21% below the section's 0.110. Lower AR flattens the curve further.",
				},
				{
					kind: "prose",
					text: "The maximum drops too: C_L,max of a wing is always below the section's c_l,max, because the downwash unloads the tips and the whole span never reaches its local stall angle at once. This is the working reason the course keeps two notations — lowercase c for the airfoil you analyze in XFOIL, uppercase C for the wing you actually fly — and converting between them is exactly what a 3-D method like VSPAERO is for.",
				},
				{
					kind: "xref",
					items: [
						{ label: "How a Wing Makes Lift — the downwash doing the tilting", moduleId: "how-wings-lift", sectionId: "nasa" },
						{ label: "Manual: OpenVSP & VSPAERO — computing the 3-D wing", moduleId: "openvsp-manual", sectionId: "what" },
					],
				},
				{
					kind: "callout",
					tone: "note",
					text: "Where it shows up: the Analysis tab's lift-curve plot is the section's c_l–α from `aerotui polar`; slope, zero-lift angle and c_l,max come straight off it. Apply the correction above (or run VSPAERO) for the wing-level C_L. Why the curve bends over at all is the Boundary-Layer module's story.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "mit_16100", "drela_flight"] },
			],
		},
		{
			id: "drag-polar",
			title: "Drag & the drag polar: chasing max L/D",
			summary: "Drag = parasite + induced; the best lift-to-drag ratio is the efficiency sweet spot.",
			blocks: [
				{
					kind: "prose",
					text: "Drag comes in two families. PARASITE drag (skin friction + pressure/form drag) is there even at zero lift and grows with q. INDUCED drag is the price of making lift on a finite wing (the tip vortices) and falls as speed rises. Their sum has a minimum — and the ratio L/D, which you want as large as possible, peaks near there.",
				},
				{
					kind: "math",
					display: true,
					latex: "C_D=C_{D,0}+\\frac{C_L^2}{\\pi e\\,AR},\\qquad \\left(\\frac{L}{D}\\right)_{\\max}\\ \\text{at}\\ C_L=\\sqrt{\\pi e\\,AR\\,C_{D,0}}",
					unicode: "C_D = C_D0 + C_L² / (π e AR)        max L/D where C_L = √(π e AR · C_D0)",
					caption: "C_D0 = parasite drag; the C_L² term is induced drag (AR = aspect ratio, e = span efficiency).",
				},
				{
					kind: "prose",
					text: "Plot C_L against C_D and you get the DRAG POLAR — the single most useful performance curve for a wing. The point on it furthest from the origin (the tangent line from 0) is max L/D: minimum drag per unit lift, the best cruise and best glide.",
				},
				{
					kind: "ascii",
					diagramId: "dragPolar",
					caption: "The drag polar: C_L vs C_D. Draw a line from the origin; the point it touches tangentially is max L/D — the most lift per unit drag. The C_L = 0 intercept is the parasite drag C_D0.",
					art: [
						"  CL",
						"   |                _____------ (more lift, more drag)",
						"   |          __--``",
						"   |     _.-*'  <- MAX L/D (tangent from origin touches here)",
						"   |   ,'  the line from 0 of steepest CL/CD",
						"   | ,'",
						"   |( CD0   parasite-drag intercept",
						"   +---------------------------------- CD",
						"   CD = CD0 + k*CL^2  (parasite + induced)",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Where it shows up: the Analysis tab's drag polar and L/D plots come from exactly these. Maximising L/D is the objective the Genetic-Optimization module evolves airfoils for, and the design point the Wind-Turbine blade sections are chosen at. This one ratio drives most aerodynamic design.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Genetic Optimization — evolving airfoils for max L/D", moduleId: "genetic-optimization", sectionId: "why-search" },
						{ label: "Wind-Turbine Aerodynamics — choosing blade sections", moduleId: "wind-turbine", sectionId: "airfoil-selection" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "drela_flight"] },
			],
		},
		{
			id: "gliding",
			title: "Gliding flight & the glide ratio",
			summary: "Engine off, the glide ratio is L/D: how far you go per meter of height lost.",
			blocks: [
				{
					kind: "prose",
					text: "Cut the thrust and the aircraft trades height for distance. In a steady glide, lift is (almost) perpendicular to the flight path, weight is straight down, and the geometry gives a beautifully simple result: the glide ratio — horizontal distance per unit height lost — equals L/D exactly.",
				},
				{
					kind: "ascii",
					diagramId: "glide",
					caption: "Steady glide: the glide ratio = horizontal range / height lost = L/D = 1/tan γ. A high-L/D sailplane (L/D ≈ 50) glides 50 m forward for every 1 m down.",
					art: [
						"   ____  flight path (descending at glide angle γ)",
						"   |   '''----____",
						"   |  γ            '''----____   L (⟂ path)",
						"   |                          '''-+. ",
						"  H|  height                      |'''----____",
						"   |  lost                        v           '''---->",
						"   |_____________________________ W ___________________",
						"            range  (horizontal distance)",
						"",
						"   glide ratio = range / H = L / D = 1 / tan γ",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\text{range}}{\\text{height}}=\\frac{L}{D}=\\frac{1}{\\tan\\gamma}",
					unicode: "range / height = L / D = 1 / tan γ      (γ = glide angle)",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "This makes L/D tangible: it's literally how many meters forward you travel per meter of descent. It's why sailplanes obsess over L/D, and why every airfoil/blade design in AeroTUI is judged on it.",
				},
				{
					kind: "problem",
					prompt:
						"A 1200 kg light aircraft has a wing area S = 16 m² and cruises at V = 55 m/s at sea level (ρ = 1.225 kg/m³). (a) What lift coefficient C_L must it hold for level flight? (b) If its airfoils run best near c_l ≈ 0.5, is it cruising efficiently?",
					given: ["m = 1200 kg → W = mg ≈ 11 770 N", "S = 16 m²", "V = 55 m/s", "ρ = 1.225 kg/m³"],
					hint: "Level flight: L = W. Then C_L = L / (½ρV²S).",
					working: [
						"W = m g = 1200 × 9.81 = 11 772 N   (and L = W in level flight)",
						"½ρV²S = 0.5 × 1.225 × 55² × 16 = 0.5 × 1.225 × 3025 × 16 = 29 645 N",
						"C_L = 11 772 / 29 645 = 0.397",
					],
					answer:
						"C_L ≈ 0.40 — close to the airfoil's best-L/D c_l ≈ 0.5, so yes, it's cruising in a sensible, efficient part of the polar. (Run `aerotui analyze` at the matching α/Re to read the actual L/D.)",
				},
				{
					kind: "xref",
					items: [
						{ label: "Next module: Stability & Control — balancing the moments too", moduleId: "stability-control", sectionId: "trim-and-stability" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "drela_flight", "nasa_drag"] },
			],
		},
	],
};
