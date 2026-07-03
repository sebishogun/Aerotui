/**
 * Module: Mathematical Foundations.
 *
 * The toolbox the rest of the course leans on, built up from scratch and
 * pointed forward at every step: trigonometry from the unit circle, vectors and
 * the dot/cross product, a 60-second calculus primer, complex numbers (Euler +
 * the Joukowsky map that turns a circle into an airfoil), Einstein's summation
 * notation (which tames Navier–Stokes), curvature (the heart of the streamline
 * lift story), and critical/saddle points (optimisation + stagnation flow).
 * Derivations are shown where they're short; sources link the full treatments.
 */

import type { Module } from "../types";

export const MATH_FOUNDATIONS: Module = {
	id: "math-foundations",
	title: "Mathematical Foundations",
	subtitle: "Trig, vectors, calculus, complex numbers & the tools the rest of the course uses",
	level: "intro",
	minutes: 17,
	sections: [
		{
			id: "why-math-first",
			title: "Why start with the maths",
			summary: "The handful of tools every later chapter quietly assumes — gathered first.",
			blocks: [
				{
					kind: "prose",
					text: "Aerodynamics is written in mathematics, and the later chapters move fast because they assume a small toolbox: angles and triangles (trigonometry), arrows you can add and multiply (vectors), slopes and areas (calculus), the strange-but-useful complex numbers, a compact way to write sums over directions (Einstein notation), and two geometric ideas — curvature and saddle points — that turn out to BE the physics. This chapter builds each from the ground up and points forward to exactly where it's used, so nothing later feels like it appeared from nowhere.",
				},
				{
					kind: "list",
					items: [
						"Trigonometry → resolving lift/drag from the relative wind, the angle of attack, rotating reference frames.",
						"Vectors & dot/cross products → velocity fields, the del operator, circulation and vorticity.",
						"Calculus → rates of change (the governing equations) and areas/integrals (lift from pressure).",
						"Complex numbers → the complex potential and the Joukowsky map (a circle → an airfoil).",
						"Einstein notation → writing Navier–Stokes without drowning in subscripts.",
						"Curvature → the Cambridge streamline-curvature explanation of lift.",
						"Critical & saddle points → optimization (escaping local optima) and stagnation points in a flow.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "You don't need to master all of this before moving on — skim it, then come back when a later chapter cites a section. Every block links forward to where the idea is used.",
				},
				{ kind: "citation", sources: ["mit_1801", "mit_1802", "threeblue1brown"], note: "Full, free treatments — MIT OCW calculus and 3Blue1Brown's visual series." },
			],
		},
		{
			id: "trigonometry",
			title: "Trigonometry from the unit circle",
			summary: "sin, cos and tan are just the coordinates of a point going round a circle.",
			blocks: [
				{
					kind: "prose",
					text: "Start with a right-angled triangle and one of its non-right angles, θ. Name its sides relative to θ: the HYPOTENUSE is the long side opposite the right angle; the OPPOSITE side faces θ; the ADJACENT side is the remaining one, next to θ. The three trigonometric functions are defined directly as ratios of these sides:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\underbrace{\\sin\\theta=\\tfrac{\\text{opp}}{\\text{hyp}}}_{\\text{SOH}},\\quad \\underbrace{\\cos\\theta=\\tfrac{\\text{adj}}{\\text{hyp}}}_{\\text{CAH}},\\quad \\underbrace{\\tan\\theta=\\tfrac{\\text{opp}}{\\text{adj}}}_{\\text{TOA}}=\\tfrac{\\sin\\theta}{\\cos\\theta}",
					unicode: "sin θ = opp/hyp     cos θ = adj/hyp     tan θ = opp/adj = sin θ / cos θ",
					caption: "These three ratios are the definitions. (A common shorthand for remembering the pairings is the initials SOH-CAH-TOA.) They only make sense for 0°–90° in a triangle, so next we generalise them to any angle with the unit circle.",
				},
				{
					kind: "prose",
					text: "Put a point P on a circle of radius 1, at angle θ measured counterclockwise from the positive x-axis. Then cos θ and sin θ are simply the x- and y-coordinates of P. Because the radius (the hypotenuse) is exactly 1, the ratios above lose their denominators: sin and cos are the vertical and horizontal sides directly. This picture also defines them for any angle — past 90°, negative, or going round and round — which the triangle cannot. Everything else follows.",
				},
				{
					kind: "ascii",
					diagramId: "unitCircle",
					caption: "On the unit circle, cos θ is the horizontal coordinate of the point and sin θ the vertical one; tan θ = sin θ / cos θ is the slope of the radius.",
					art: [
						"            y",
						"            |        P = (cos θ, sin θ)",
						"            |       /|",
						"      r = 1 |    /   | sin θ",
						"            | /  θ   |",
						"   ---------+--------+--------- x",
						"            |  cos θ",
						"   cos θ = x-coord,   sin θ = y-coord,   tan θ = sin θ / cos θ",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "\\cos^2\\theta+\\sin^2\\theta=1,\\qquad \\tan\\theta=\\frac{\\sin\\theta}{\\cos\\theta}",
					unicode: "cos²θ + sin²θ = 1     tan θ = sin θ / cos θ",
					caption: "The Pythagorean identity is just |P| = 1 (the circle's radius) written with coordinates.",
				},
				{
					kind: "prose",
					text: "Angles are measured in RADIANS (the arc length on the unit circle): a full turn is 2π, so 180° = π. Radians make calculus clean — in particular the small-angle limits that show up whenever an angle of attack is small:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\theta\\ll1:\\quad \\sin\\theta\\approx\\theta,\\quad \\tan\\theta\\approx\\theta,\\quad \\cos\\theta\\approx1-\\tfrac{\\theta^2}{2}",
					unicode: "small θ:   sin θ ≈ θ,   tan θ ≈ θ,   cos θ ≈ 1 − θ²/2   (θ in radians)",
					caption: "Why thin-airfoil theory can write lift slope as 2π per radian and treat sin α ≈ α.",
				},
				{
					kind: "prose",
					text: "Two more facts earn their keep. The ANGLE-ADDITION formulas are the algebra of rotating a frame by an angle — exactly what the rotation matrix (next section) does, and what resolves a section's forces between the wind frame and the rotor frame. And in calculus, sine and cosine are each other's derivatives (up to a sign), which is why they're the natural language of anything that oscillates or rotates.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\sin(A\\pm B)=\\sin A\\cos B\\pm\\cos A\\sin B,\\quad \\frac{d}{d\\theta}\\sin\\theta=\\cos\\theta,\\;\\frac{d}{d\\theta}\\cos\\theta=-\\sin\\theta",
					unicode: "sin(A±B) = sinA cosB ± cosA sinB ;   d/dθ sinθ = cosθ,   d/dθ cosθ = −sinθ",
					caption: "Angle addition (the maths of rotating a reference frame) and the derivatives of sin/cos.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Used later: resolving a section's lift (⟂ to the wind) and drag (∥ to the wind) into rotor thrust/torque (Wind-Turbine module) is pure trigonometry — Cn = Cl cos φ + Cd sin φ. The small-angle rules underpin thin-airfoil theory's 2π lift slope.",
				},
				{ kind: "citation", sources: ["wiki_trig", "mit_1801"] },
			],
		},
		{
			id: "vectors",
			title: "Vectors, the dot product & the cross product",
			summary: "Arrows you can add; two ways to multiply them — projection and area.",
			blocks: [
				{
					kind: "prose",
					text: "A vector is an arrow with magnitude and direction — velocity, force, a pressure gradient. Add them tip-to-tail; scale them by numbers. In coordinates a vector is just its COMPONENTS along the axes, a = (aₓ, a_y, a_z) = aₓî + a_yĵ + a_zk̂ (the basis arrows). Its length is Pythagoras in 3-D, and dividing by that length gives a UNIT vector â — a pure direction, which is how surface normals and flow directions are stored.",
				},
				{
					kind: "math",
					display: true,
					latex: "|\\mathbf{a}|=\\sqrt{a_x^2+a_y^2+a_z^2},\\qquad \\hat{\\mathbf{a}}=\\frac{\\mathbf{a}}{|\\mathbf{a}|}\\;(|\\hat{\\mathbf{a}}|=1)",
					unicode: "|a| = √(aₓ² + a_y² + a_z²)        â = a / |a|   (a unit vector: pure direction)",
				},
				{
					kind: "prose",
					text: "There are two ways to 'multiply' two vectors, and aerodynamics uses both constantly.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\mathbf{a}\\cdot\\mathbf{b}=|\\mathbf{a}||\\mathbf{b}|\\cos\\theta=a_xb_x+a_yb_y+a_zb_z",
					unicode: "a · b = |a||b| cos θ = aₓbₓ + a_y b_y + a_z b_z   (a scalar)",
					caption: "Dot product: how much of a points along b (projection). Zero ⇒ perpendicular.",
				},
				{
					kind: "math",
					display: true,
					latex: "|\\mathbf{a}\\times\\mathbf{b}|=|\\mathbf{a}||\\mathbf{b}|\\sin\\theta",
					unicode: "|a × b| = |a||b| sin θ   (a vector ⟂ to both; length = area of the parallelogram)",
					caption: "Cross product: area, torque, and the 'spin' that becomes vorticity (∇×u).",
				},
				{
					kind: "ascii",
					diagramId: "vectors",
					caption: "The dot product projects one vector onto another; the cross product's magnitude is the area they span.",
					art: [
						"   dot: a · b = |a||b| cos θ      cross: |a × b| = |b|·h",
						"        b                             ^ a×b (out of page)",
						"        ^                                      |",
						"        |   a                            b ___ |",
						"        |  /                                \\  |   h = |a| sin θ",
						"        | / θ                                \\ | /",
						"        +----------> projection of a on b      +----> a",
						"   = 0 when a ⟂ b            area of the parallelogram",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "note",
					text: "Used later: the dot product builds the del operator's divergence ∇·u (Governing Equations); the cross product builds curl ∇×u = vorticity (the heart of the Circulation chapter). Work = force · displacement; torque = r × force (rotor power).",
				},
				{ kind: "citation", sources: ["wiki_dot_cross", "mit_1802", "threeblue1brown"] },
			],
		},
		{
			id: "matrices",
			title: "Matrices & linear algebra",
			summary: "A matrix is a linear map; Ax = b is the workhorse of every numerical method here.",
			blocks: [
				{
					kind: "prose",
					text: "Plain idea first: a matrix is a MACHINE that TRANSFORMS SPACE in a straight-line (linear) way — it stretches, rotates, shears and flips the whole plane at once, keeping the origin fixed and grid lines straight and evenly spaced. The clearest way to read a 2×2 matrix: its two columns tell you exactly where the basis arrows î = (1,0) and ĵ = (0,1) land. Once you know where î and ĵ go, you know where every vector goes, because a linear map sends x·î + y·ĵ to x·(Aî) + y·(Aĵ).",
				},
				{
					kind: "ascii",
					diagramId: "matrices",
					caption: "A matrix maps the unit square (basis î, ĵ) to a parallelogram — its two columns are where î and ĵ land, and the area of that parallelogram is the determinant.",
					art: [
						"   ĵ                         Aĵ",
						"   ^                          \\_",
						"   |    unit        A           \\  ‾-_",
						"   |    square    ------->        \\     ‾-_ Aî",
						"   +-----> î                       +--------->",
						"   columns of A = (Aî, Aĵ);   area of the image = det A",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "Feed a matrix a vector and each output component is a ROW dotted with the vector (the dot product again, in bulk). Multiply two matrices and you COMPOSE their maps — 'do B, then A' is the matrix AB. The identity I leaves everything unchanged; the inverse A⁻¹ undoes A (when it exists).",
				},
				{
					kind: "math",
					display: true,
					latex: "(\\mathbf{A}\\mathbf{x})_i=\\sum_j A_{ij}x_j,\\qquad \\mathbf{A}\\mathbf{A}^{-1}=\\mathbf{I}",
					unicode: "(A x)ᵢ = Σⱼ Aᵢⱼ xⱼ        A A⁻¹ = I   (the inverse undoes the map)",
					caption: "Row · vector for each component — the dot product again, in bulk.",
				},
				{
					kind: "prose",
					text: "The DETERMINANT det(A) is the factor by which the map scales area (2-D) or volume (3-D). det = 0 means the map collapses a dimension — the matrix is SINGULAR, has no inverse, and the system has no unique solution. That single number decides whether a structure is solvable or a mechanism, whether a flow problem is well-posed.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\det\\!\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}=ad-bc,\\qquad R(\\theta)=\\begin{pmatrix}\\cos\\theta&-\\sin\\theta\\\\\\sin\\theta&\\cos\\theta\\end{pmatrix}",
					unicode: "det[[a,b],[c,d]] = ad − bc        R(θ) = [[cos θ, −sin θ],[sin θ, cos θ]]  (2-D rotation)",
					caption: "A 2×2 determinant; the rotation matrix that turns a vector by θ (resolving lift/drag frames).",
				},
				{
					kind: "prose",
					text: "Almost every numerical method in AeroTUI ends in 'solve A x = b'. EIGENVALUES λ and eigenvectors v (Av = λv) are the directions the map only stretches, not rotates — they tell you stability, resonance, and whether a critical point is a min, max or saddle (the Hessian's eigenvalues, from the last section).",
				},
				{
					kind: "math",
					display: true,
					latex: "\\mathbf{A}\\mathbf{x}=\\mathbf{b}\\;\\;(\\text{Gaussian elimination}),\\qquad \\mathbf{A}\\mathbf{v}=\\lambda\\mathbf{v}\\;\\;(\\text{eigenproblem})",
					unicode: "A x = b   (solve by Gaussian elimination)        A v = λ v   (eigenvalues/vectors)",
				},
				{
					kind: "prose",
					text: "An eigenvector is special because the map only STRETCHES it (by λ), never knocks it off its own line. Eigenvalues are how you read a matrix's 'personality': all λ > 0 means the map is a pure stretch (a bowl — a minimum); mixed-sign λ means it stretches one way and flips another (a saddle) — which is exactly the Hessian test from the previous section. In vibration they're natural frequencies; in stability they decide whether a disturbance grows or decays.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}\\begin{pmatrix}1\\\\1\\end{pmatrix}=\\begin{pmatrix}3\\\\3\\end{pmatrix}=3\\begin{pmatrix}1\\\\1\\end{pmatrix},\\qquad \\det=2\\cdot2-1\\cdot1=3",
					unicode: "[[2,1],[1,2]]·(1,1) = (3,3) = 3·(1,1)   → (1,1) is an eigenvector, λ = 3;   det = 2·2 − 1·1 = 3",
					caption: "A worked example: (1,1) comes back tripled (eigenvalue 3); the determinant 3 is the area-scale factor.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Where this shows up — everywhere a solver runs: FEA assembles a stiffness matrix and solves K u = F for the deflections (Structures/CalculiX tab); panel & vortex-lattice methods solve an influence matrix for the vortex strengths (XFOIL/VSPAERO); the Hessian's eigenvalues classify saddle points (optimization); rotation matrices resolve forces between frames. Learn Ax = b and you understand what every one of those tools is doing under the hood.",
				},
				{
					kind: "links",
					items: [
						{ label: "MIT OCW 18.06 — Gilbert Strang's Linear Algebra (the classic)", url: "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/" },
						{ label: "3Blue1Brown — Essence of Linear Algebra (visual intuition)", url: "https://www.3blue1brown.com/topics/linear-algebra" },
						{ label: "Matrix (mathematics) — Wikipedia", url: "https://en.wikipedia.org/wiki/Matrix_(mathematics)" },
					],
				},
				{ kind: "citation", sources: ["mit_1806", "wiki_matrix", "threeblue1brown"], note: "Strang's 18.06 is the canonical free course; ties directly to FEA's K u = F." },
			],
		},
		{
			id: "calculus-primer",
			title: "Calculus in sixty seconds",
			summary: "Derivative = slope (rate of change); integral = area; they're inverse.",
			blocks: [
				{
					kind: "prose",
					text: "Two ideas. The DERIVATIVE is an instantaneous rate of change — the slope of a curve, the limit of rise-over-run as the run shrinks to zero. The INTEGRAL is an accumulated total — the area under a curve, the limit of a sum of thin strips. The Fundamental Theorem ties them: integration undoes differentiation.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{df}{dx}=\\lim_{h\\to0}\\frac{f(x+h)-f(x)}{h},\\qquad \\int_a^b f'(x)\\,dx=f(b)-f(a)",
					unicode: "df/dx = limₕ→₀ [f(x+h) − f(x)] / h        ∫ₐᵇ f′(x) dx = f(b) − f(a)",
				},
				{
					kind: "ascii",
					diagramId: "calculus",
					caption: "Derivative = the slope of the tangent line at a point (rise/run in the limit). Integral = the area under the curve (sum of thin strips). The Fundamental Theorem says these two operations undo each other.",
					art: [
						"   DERIVATIVE (slope)              INTEGRAL (area)",
						"        /tangent                     |‾|‾|‾|‾|‾|",
						"      _-* slope = df/dx             |█|█|█|█|█| area = ∫ f dx",
						"    _-  /                           |█|█|█|█|█|",
						"   curve f(x)                       curve f(x) over [a,b]",
						"   how fast f changes          how much f accumulates",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "In practice you rarely take limits by hand — you use a few rules. The POWER rule differentiates polynomials (d/dx of xⁿ is n·xⁿ⁻¹); the CHAIN rule differentiates a function of a function (peel the layers, multiply the rates). Those two cover most of what the boundary-layer and numerical chapters need.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{d}{dx}x^n=n\\,x^{n-1},\\qquad \\frac{d}{dx}f(g(x))=f'(g(x))\\,g'(x)\\;\\;(\\text{chain rule})",
					unicode: "d/dx xⁿ = n·xⁿ⁻¹        d/dx f(g(x)) = f′(g(x))·g′(x)   (chain rule)",
					caption: "The SECOND derivative d²f/dx² is the rate of change of the slope — the concavity, which links straight to curvature.",
				},
				{
					kind: "prose",
					text: "Fields depend on several variables (x, y, z, t), so we use PARTIAL derivatives ∂f/∂x (vary one, hold the rest). Pack the partials of a scalar into a vector and you have the gradient ∇f — the steepest-uphill direction. That single object, applied three ways (grad, div, curl), generates the whole language of the governing equations.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\nabla f=\\left(\\frac{\\partial f}{\\partial x},\\frac{\\partial f}{\\partial y},\\frac{\\partial f}{\\partial z}\\right)",
					unicode: "∇f = (∂f/∂x, ∂f/∂y, ∂f/∂z)   — the gradient (steepest ascent)",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Used everywhere next: the Navier–Stokes equations are statements about derivatives (rates) of the velocity field; lift is the INTEGRAL of pressure over the surface. See Governing Equations for grad/div/curl in full.",
				},
				{ kind: "citation", sources: ["mit_1801", "mit_1802", "threeblue1brown"] },
			],
		},
		{
			id: "complex-numbers",
			title: "Complex numbers, Euler & the Joukowsky map",
			summary: "i, the complex plane, e^{iθ} = cos θ + i sin θ — and how a circle becomes an airfoil.",
			blocks: [
				{
					kind: "prose",
					text: "Define i with i² = −1 and a complex number z = x + iy becomes a POINT in a plane (x across, y up). Multiplying by i rotates by 90°; multiplying by e^{iθ} rotates by θ. That rotation fact is captured by the most beautiful identity in mathematics, Euler's formula — which is literally the unit circle in disguise:",
				},
				{
					kind: "math",
					display: true,
					latex: "e^{i\\theta}=\\cos\\theta+i\\sin\\theta\\quad\\Rightarrow\\quad e^{i\\pi}+1=0",
					unicode: "e^{iθ} = cos θ + i sin θ        (so e^{iπ} + 1 = 0)",
					caption: "A point on the unit circle at angle θ. The same cos/sin from the trig section — now one exponential.",
				},
				{
					kind: "ascii",
					diagramId: "unitCircle",
					caption: "Euler's formula is the unit circle: e^{iθ} traces a point at angle θ, with real part cos θ and imaginary part sin θ. Multiplying a complex number by e^{iθ} just rotates it by θ.",
					art: [
						"          imaginary",
						"            |       e^{iθ} = (cos θ, sin θ)",
						"            |      /|",
						"            |    /  | i·sin θ",
						"            |  / θ  |",
						"   ---------+-------+------- real",
						"            |  cos θ        |z| = 1 on the unit circle",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "Why does aerodynamics care? Because 2-D incompressible, irrotational flow can be written as a single COMPLEX POTENTIAL, and a clever change of variable — the Joukowsky transform — maps the simple flow around a CIRCLE onto the flow around an AIRFOIL. The flow around a cylinder is elementary; the map carries it, exactly, to a wing shape, giving closed-form lift before computers existed.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\zeta=z+\\frac{c^2}{z}\\quad(\\text{circle in }z\\;\\longrightarrow\\;\\text{airfoil in }\\zeta)",
					unicode: "ζ = z + c²/z     maps a circle (z-plane) to an airfoil (ζ-plane) — the Joukowsky transform",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is the historical root of the whole subject: conformal mapping gave the first real airfoil theory (and the Kutta–Joukowski lift law, L′ = ρUΓ, you'll meet in Circulation). Panel methods like XFOIL are the numerical descendants of this idea.",
				},
				{ kind: "citation", sources: ["wiki_complex", "wiki_joukowsky", "anderson_fundamentals"], note: "Euler's formula; the Joukowsky map; Anderson ch. 3–4 for the complex-potential theory." },
			],
		},
		{
			id: "einstein-notation",
			title: "Einstein's summation notation",
			summary: "Repeated index ⇒ sum over it. The compact language of Navier–Stokes.",
			blocks: [
				{
					kind: "prose",
					text: "Vector calculus in 3-D drowns in subscripts. Einstein's convention cuts through it with one rule: a repeated index in a term is automatically summed over its range (1,2,3). Write u_i for the velocity components and the bookkeeping disappears.",
				},
				{
					kind: "math",
					display: true,
					latex: "a_ib_i\\equiv\\sum_{i=1}^{3}a_ib_i=\\mathbf{a}\\cdot\\mathbf{b},\\qquad \\frac{\\partial u_i}{\\partial x_i}=0\\;\\Leftrightarrow\\;\\nabla\\cdot\\mathbf{u}=0",
					unicode: "aᵢbᵢ ≡ Σᵢ aᵢbᵢ = a·b        ∂uᵢ/∂xᵢ = 0  ⇔  ∇·u = 0  (incompressible)",
					caption: "The repeated i is summed. Continuity (mass conservation) in three characters.",
				},
				{
					kind: "prose",
					text: "With the Kronecker delta δ_ij (1 if i=j, else 0) the momentum equation — the Navier–Stokes equation you'll meet next — fits on one line instead of three. It's not new physics, just a notation that makes the physics readable.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\rho\\left(\\frac{\\partial u_i}{\\partial t}+u_j\\frac{\\partial u_i}{\\partial x_j}\\right)=-\\frac{\\partial p}{\\partial x_i}+\\mu\\frac{\\partial^2 u_i}{\\partial x_j\\partial x_j}",
					unicode: "ρ(∂uᵢ/∂t + u_j ∂uᵢ/∂x_j) = −∂p/∂xᵢ + μ ∂²uᵢ/∂x_j∂x_j   (Navier–Stokes, index form)",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Used next: the Governing Equations chapter writes Navier–Stokes both ways. Seeing the index form here means the vector form there reads as a translation, not a new beast.",
				},
				{ kind: "citation", sources: ["wiki_einstein_notation", "batchelor"] },
			],
		},
		{
			id: "curvature",
			title: "Curvature — how sharply a curve bends",
			summary: "κ = 1/R of the osculating circle. This is the streamline-curvature lift story.",
			blocks: [
				{
					kind: "prose",
					text: "Curvature κ measures how fast a curve changes direction. At any point, fit the circle that best hugs the curve there — the OSCULATING circle, radius R. Then κ = 1/R: a gentle bend has a big radius and small curvature; a tight bend has a small radius and large curvature. For a path r(t):",
				},
				{
					kind: "ascii",
					diagramId: "curvature",
					caption: "The osculating circle (radius R = 1/κ) kissing the curve at a point. Tighter bend ⇒ smaller R ⇒ larger curvature.",
					art: [
						"          ___----‾‾‾‾----___        the curve",
						"      __--                  --__",
						"    -'         . P (here)        '-",
						"              /|\\",
						"             / | \\   R = 1/κ  (radius of the",
						"            /  |  \\           osculating circle)",
						"           (   •   )  ← centre of curvature",
						"            \\__   __/",
						"   κ large  =  small R  =  sharp bend  (tangent turns fast)",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "\\kappa=\\frac{|\\mathbf{r}'\\times\\mathbf{r}''|}{|\\mathbf{r}'|^3}=\\frac1R",
					unicode: "κ = |r′ × r″| / |r′|³ = 1/R   (R = radius of the osculating circle)",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is not abstract: the Cambridge explanation of lift (How a Wing Makes Lift) is all curvature. Curved streamlines need a pressure gradient pointing toward their center of curvature — ρV²/R per unit volume. Bend the air over the top of a wing and you must have low pressure above: that's the lift. Curvature is the bridge from this chapter to that one.",
				},
				{
					kind: "xref",
					items: [
						{ label: "How a Wing Makes Lift — streamline curvature creates lift", moduleId: "how-wings-lift", sectionId: "cambridge" },
						{ label: "Circulation & Vorticity — the quantitative version", moduleId: "circulation", sectionId: "what-is-circulation" },
					],
				},
				{ kind: "citation", sources: ["wiki_curvature", "babinsky", "mit_1802"] },
			],
		},
		{
			id: "critical-saddle",
			title: "Critical points & saddle points",
			summary: "Where the gradient vanishes — minima, maxima, and the saddle in between.",
			blocks: [
				{
					kind: "prose",
					text: "A CRITICAL point of a function is where the gradient is zero (∇f = 0) — the surface is locally flat. There are three flavours, told apart by the second derivatives (the Hessian / second-derivative test): a minimum (a bowl, curving up every way), a maximum (a dome, curving down every way), and a SADDLE — up in one direction, down in another, like a mountain pass or a Pringle.",
				},
				{
					kind: "ascii",
					diagramId: "saddle",
					caption: "The saddle z = x² − y²: a minimum along x (the valley rises away) and a maximum along y (the ridge falls away). The gradient is zero at the center, yet it's neither a peak nor a pit.",
					art: [
						"   z = x² − y²   (contours)        a saddle / mountain pass",
						"        |  max along y (ridge)",
						"     \\  |  /                 min ← • → min  (valley, x)",
						"   ----+----  min along x (valley)        |",
						"     /  |  \\                              v",
						"        |                            max (ridge, along y)",
						"   ∇f = 0 at the centre — flat, but neither a peak nor a pit",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "\\nabla f=\\mathbf{0};\\quad \\text{Hessian }H:\\;\\text{eigenvalues } >0\\;(\\min),\\;<0\\;(\\max),\\;\\text{mixed signs}\\;(\\text{saddle})",
					unicode: "∇f = 0 ;   Hessian eigenvalues: all + → min,  all − → max,  mixed → saddle",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Used later, twice: in optimization (Genetic Optimization), saddles and local minima are exactly what a gradient method gets stuck on and a population method escapes. In flow fields, a STAGNATION point (where the flow splits at a leading edge) is a saddle point of the streamfunction — the dot in the streamlines diagram.",
				},
				{
					kind: "links",
					items: [
						{ label: "MIT OCW 18.02 — multivariable calculus (gradients, Hessian, critical points)", url: "https://ocw.mit.edu/courses/18-02-multivariable-calculus-fall-2007/" },
						{ label: "Saddle point (Wikipedia)", url: "https://en.wikipedia.org/wiki/Saddle_point" },
						{ label: "3Blue1Brown — Essence of Calculus", url: "https://www.3blue1brown.com/topics/calculus" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "Genetic Optimization — escaping local optima & saddles", moduleId: "genetic-optimization", sectionId: "how-ga-works" },
						{ label: "How a Wing Makes Lift — the stagnation (saddle) point", moduleId: "how-wings-lift", sectionId: "cambridge" },
						{ label: "Next module: Steady Flight — the force balance this math serves", moduleId: "steady-flight", sectionId: "four-forces" },
					],
				},
				{ kind: "citation", sources: ["wiki_saddle", "mit_1802"] },
			],
		},
	],
};
