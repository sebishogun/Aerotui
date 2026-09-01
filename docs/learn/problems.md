# Worked Problems

> A graded set across the whole theory track — try, then press a

_core · 26 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="similarity-lift"></a>

## Reynolds number, circulation & lift

_Dynamic similarity and the Kutta–Joukowski theorem in numbers._

These exercise The Governing Equations and How a Wing Makes Lift. Reach for Re = Uc/ν and L′ = ρUΓ, and keep the units honest at every step.

> **✎ Problem.** [Warm-up] A model-glider wing has chord c = 0.20 m and flies at U = 20 m/s in air (ν = 1.5 × 10⁻⁵ m²/s). What is its Reynolds number?
>
> **Given:** c = 0.20 m; U = 20 m/s; ν = 1.5 × 10⁻⁵ m²/s
>
> **Hint:** Re = U·c / ν

<details>
<summary>Show solution</summary>

Re = U·c / ν
   = (20)(0.20) / (1.5 × 10⁻⁵)
   = 4.0 / 1.5 × 10⁻⁵

**Answer:** Re ≈ 2.7 × 10⁵  (a low-Reynolds, XFOIL/NeuralFoil regime)
</details>

> **✎ Problem.** [Warm-up] An airfoil section develops circulation Γ = 12 m²/s at U = 30 m/s, ρ = 1.225 kg/m³. Find the lift per unit span.
>
> **Given:** Γ = 12 m²/s; U = 30 m/s; ρ = 1.225 kg/m³
>
> **Hint:** Kutta–Joukowski: L′ = ρ U Γ

<details>
<summary>Show solution</summary>

L′ = ρ U Γ = (1.225)(30)(12)

**Answer:** L′ ≈ 441 N per meter of span
</details>

> **✎ Problem.** [Engineer] For that same section (L′ = 441 N/m, chord c = 1.0 m), what is the section lift coefficient c_l?
>
> **Given:** L′ = 441 N/m; ρ = 1.225, U = 30 m/s; c = 1.0 m
>
> **Hint:** c_l = L′ / (½ ρ U² c)

<details>
<summary>Show solution</summary>

½ ρ U² c = 0.5 × 1.225 × 30² × 1.0 = 551.25
c_l = 441 / 551.25

**Answer:** c_l ≈ 0.80
</details>

> **✎ Problem.** [Design] You must test a 1:5 scale model of a wing (full-scale chord 1.5 m, flight speed 40 m/s at sea level) at the SAME Reynolds number. Your tunnel can pressurize to 5 atm at unchanged temperature. What tunnel speed do you need — and what elegant thing happens?
>
> **Given:** full scale: c = 1.5 m, U = 40 m/s, ν = 1.5 × 10⁻⁵ m²/s; model: c = 0.3 m, tunnel at 5 atm, same T; at constant T: ρ ∝ p, μ unchanged ⇒ ν = μ/ρ falls to ν/5 = 3 × 10⁻⁶ m²/s
>
> **Hint:** Match Re = Uc/ν. Compute the full-scale Re, then solve for U_model with the model's c and the pressurized ν.

<details>
<summary>Show solution</summary>

Re_full = 40 × 1.5 / (1.5 × 10⁻⁵) = 4.0 × 10⁶
U_model = Re · ν_model / c_model = (4.0 × 10⁶)(3 × 10⁻⁶) / 0.3
        = 12 / 0.3 = 40 m/s

**Answer:** 40 m/s — exactly the flight speed. Pressurizing to 5 atm cuts ν five-fold and exactly cancels the 1:5 scale, so Re matches at the true airspeed — and because the speed (and temperature) are unchanged, the Mach number matches too. That double win is precisely why pressurized and cryogenic wind tunnels exist (compare the mismatch problem in Governing Equations → Reynolds).
</details>

**See also:**

- [Governing Equations — Re and dynamic similarity](governing-equations.md#reynolds)
- [How a Wing Makes Lift — Kutta–Joukowski](how-wings-lift.md#cambridge)

<a id="performance-envelope"></a>

## Performance & the flight envelope

_Induced drag, gliding range, the banked turn, and the corner speed._

These exercise Steady Flight: the drag polar, the glide, and the load-factor envelope. Wing-level quantities, so uppercase C_L throughout.

> **✎ Problem.** [Warm-up] A wing flies at C_L = 0.80 with aspect ratio AR = 8 and span efficiency e = 0.90. Estimate the induced drag coefficient.
>
> **Given:** C_L = 0.80; AR = 8; e = 0.90
>
> **Hint:** C_Di = C_L² / (π e AR)  — a 3-D effect (see the OpenVSP manual)

<details>
<summary>Show solution</summary>

C_Di = 0.80² / (π × 0.90 × 8)
    = 0.64 / 22.62

**Answer:** C_Di ≈ 0.028
</details>

> **✎ Problem.** [Warm-up] A sailplane at best glide has L/D = 12 and loses altitude power-off from 1500 m above a flat plain. How far can it glide?
>
> **Given:** height h = 1500 m; best L/D = 12
>
> **Hint:** Glide ratio = range / height = L/D.

<details>
<summary>Show solution</summary>

range = (L/D) × h = 12 × 1500 m

**Answer:** 18 km of still-air range — the glide-ratio identity from Steady Flight → Gliding, used the way pilots actually use it.
</details>

> **✎ Problem.** [Engineer] An aircraft with a 1-g stall speed of 20 m/s enters a steady level 45° bank at V = 30 m/s. Find (a) the load factor, (b) the stall speed in the turn, (c) the turn radius.
>
> **Given:** V_s,1g = 20 m/s; φ = 45°; V = 30 m/s; level turn: n = 1/cos φ; R = V²/(g tan φ)
>
> **Hint:** cos 45° = 0.7071, tan 45° = 1.

<details>
<summary>Show solution</summary>

(a) n = 1/cos 45° = 1.41
(b) V_s,turn = V_s,1g · √n = 20 × √1.41 = 20 × 1.19 = 23.8 m/s
(c) R = V²/(g tan φ) = 900 / (9.81 × 1) = 91.7 m

**Answer:** n ≈ 1.41 g, the stall speed rises to ≈ 24 m/s (a 10 m/s margin has shrunk to 6), and the turn radius is ≈ 92 m. The same three formulas scale to any bank — at 60° the numbers get dangerous fast (see the worked example in Steady Flight → Load factor).
</details>

> **✎ Problem.** [Engineer] For a 900 kg aircraft with S = 15 m², C_L,max = 1.5 and a structural limit n_max = 3.8, find the 1-g stall speed and the corner (maneuver) speed V_A at sea level.
>
> **Given:** m = 900 kg → W = 8829 N; S = 15 m²; C_L,max = 1.5; n_max = 3.8; ρ = 1.225 kg/m³
>
> **Hint:** Stall: W = ½ρV²S·C_L,max. Corner speed: the stall curve meets n_max — use V_A = V_s·√n_max.

<details>
<summary>Show solution</summary>

V_s = √(2W / (ρ S C_L,max)) = √(2×8829 / (1.225×15×1.5)) = √640.7 = 25.3 m/s
V_A = V_s × √n_max = 25.3 × √3.8 = 25.3 × 1.949 = 49.3 m/s

**Answer:** V_s ≈ 25 m/s and V_A ≈ 49 m/s. Below V_A the wing stalls before the structure over-loads (aerodynamics protects you); above it, a full pull can exceed n_max. That single point — where the stall parabola crosses the structural ceiling — is the corner of the V–n envelope.
</details>

**See also:**

- [Steady Flight — the drag polar](steady-flight.md#drag-polar)
- [Steady Flight — load factor & the V–n envelope](steady-flight.md#maneuvering)
- [Steady Flight — gliding flight](steady-flight.md#gliding)

<a id="boundary-layer-problems"></a>

## The boundary layer in numbers

_Transition location, a full Blasius station, and a flat-plate drag estimate._

These exercise The Boundary Layer. Keep the flat-plate transition rule Reₓ ≈ 5 × 10⁵ and the Blasius set close at hand.

> **✎ Problem.** [Warm-up] Air flows at U = 40 m/s along a smooth surface (ν = 1.5 × 10⁻⁵ m²/s). Using the flat-plate rule of thumb Reₓ,tr ≈ 5 × 10⁵, how far from the leading edge do you expect transition?
>
> **Given:** U = 40 m/s; ν = 1.5 × 10⁻⁵ m²/s; Reₓ,tr ≈ 5 × 10⁵
>
> **Hint:** x_tr = Reₓ,tr · ν / U.

<details>
<summary>Show solution</summary>

x_tr = (5 × 10⁵)(1.5 × 10⁻⁵) / 40 = 7.5 / 40

**Answer:** x_tr ≈ 0.19 m — on a 1 m chord at this speed, roughly the front fifth is laminar and the rest turbulent. (Real transition also depends on pressure gradient and surface finish — that is what the e^N method captures.)
</details>

> **✎ Problem.** [Engineer] At x = 0.05 m from the leading edge with U = 25 m/s, evaluate the laminar layer: Reₓ, δ, θ and C_f.
>
> **Given:** x = 0.05 m; U = 25 m/s; ν = 1.5 × 10⁻⁵ m²/s; Blasius: δ = 5.0x/√Reₓ, θ = 0.664x/√Reₓ, C_f = 0.664/√Reₓ
>
> **Hint:** Reₓ first; everything else divides by √Reₓ.

<details>
<summary>Show solution</summary>

Reₓ = 25 × 0.05 / 1.5×10⁻⁵ = 8.3 × 10⁴  →  √Reₓ = 289
δ = 5.0 × 0.05 / 289 = 0.87 mm
θ = 0.664 × 0.05 / 289 = 0.11 mm
C_f = 0.664 / 289 = 2.3 × 10⁻³

**Answer:** Reₓ ≈ 8.3 × 10⁴ (safely laminar), δ ≈ 0.9 mm, θ ≈ 0.11 mm, C_f ≈ 0.0023. Compare with `aerotui bl` on a real airfoil near the leading edge — same magnitudes.
</details>

> **✎ Problem.** [Design] Estimate the skin-friction drag of a thin flat plate 1 m × 1 m aligned with a 20 m/s flow (both sides wetted), assuming the layer stays laminar — then say why the real number is higher.
>
> **Given:** L = 1 m, width 1 m; U = 20 m/s; ρ = 1.225 kg/m³, ν = 1.5 × 10⁻⁵ m²/s; laminar total: C_D = 1.328/√Re_L per side
>
> **Hint:** Re_L → C_D → D = q·S·C_D, then double for two sides. Then check Re_L against the transition rule.

<details>
<summary>Show solution</summary>

Re_L = 20 × 1 / 1.5×10⁻⁵ = 1.33 × 10⁶  →  √Re_L = 1155
C_D = 1.328 / 1155 = 1.15 × 10⁻³ (one side)
q = ½ρU² = 0.5 × 1.225 × 400 = 245 Pa
D = 2 × q·S·C_D = 2 × 245 × 1 × 1.15×10⁻³ = 0.56 N

**Answer:** ≈ 0.56 N if fully laminar — but Re_L = 1.3 × 10⁶ is past the ≈ 5 × 10⁵ transition rule, so most of the plate is actually turbulent, where C_f is several times higher. The honest estimate needs the mixed laminar–turbulent treatment — exactly the bookkeeping XFOIL's e^N + integral method automates for a real airfoil.
</details>

**See also:**

- [The Boundary Layer — the Blasius solution](boundary-layer.md#blasius)
- [The Boundary Layer — transition & e^N](boundary-layer.md#laminar-turbulent)

<a id="compressibility-problems"></a>

## Compressibility in numbers

_Speed of sound, isentropic ratios, and a Prandtl–Glauert correction._

These exercise Compressibility & Critical Mach — and the ISA section that supplies the temperatures.

> **✎ Problem.** [Warm-up] What is the speed of sound in ISA sea-level air (T = 288.15 K), and what Mach number is a 100 m/s aircraft flying at?
>
> **Given:** T = 288.15 K; γ = 1.4, R = 287 J/kg·K
>
> **Hint:** a = √(γRT); M = V/a.

<details>
<summary>Show solution</summary>

a = √(1.4 × 287 × 288.15) = √(115 778) ≈ 340 m/s
M = 100 / 340 = 0.294

**Answer:** a ≈ 340 m/s and M ≈ 0.29 — right at the edge of the incompressible regime: faster than this and the corrections start to matter.
</details>

> **✎ Problem.** [Engineer] Flow at M = 0.6 stagnates on a probe. By what factors do temperature and pressure rise above the freestream (isentropic, γ = 1.4)?
>
> **Given:** M = 0.6; T₀/T = 1 + 0.2M²; p₀/p = (T₀/T)^3.5
>
> **Hint:** 0.2 × 0.36 = 0.072.

<details>
<summary>Show solution</summary>

T₀/T = 1 + 0.2(0.36) = 1.072
p₀/p = 1.072^3.5 ≈ 1.276

**Answer:** Temperature rises 7.2% (in kelvin) and pressure ≈ 28%. An airspeed system at this Mach must use exactly these relations — the incompressible ½ρV² would misread the speed.
</details>

> **✎ Problem.** [Engineer] An airfoil has an incompressible suction-peak Cp,0 = −0.60. Using the Prandtl–Glauert rule, what is the peak Cp at M∞ = 0.50?
>
> **Given:** Cp,0 = −0.60; M∞ = 0.50
>
> **Hint:** Cp = Cp,0 / √(1 − M∞²)

<details>
<summary>Show solution</summary>

√(1 − 0.5²) = √0.75 = 0.866
Cp = −0.60 / 0.866

**Answer:** Cp ≈ −0.69  (suction deepens with Mach — see Compressibility)
</details>

**See also:**

- [Compressibility — isentropic relations](compressibility.md#isentropic)
- [Compressibility — the corrections](compressibility.md#corrections)
- [Steady Flight — the ISA that supplies T](steady-flight.md#standard-atmosphere)

<a id="numerics-problems"></a>

## Numerical steps

_One Euler step, by hand — feel the O(h) error RK4 crushes._

> **✎ Problem.** [Warm-up] Integrate dy/dx = y with y(0) = 1 using ONE forward-Euler step of size h = 0.1. What is the estimate at x = 0.1, and how does it compare to the exact value?
>
> **Given:** dy/dx = y; y(0) = 1; h = 0.1
>
> **Hint:** Euler: y₁ = y₀ + h·f(x₀,y₀);  exact is eˣ

<details>
<summary>Show solution</summary>

y₁ = y₀ + h·y₀ = 1 + 0.1×1 = 1.10
exact: e^0.1 = 1.105…

**Answer:** Euler gives 1.10; exact ≈ 1.105 — the small gap is the O(h) error RK4 would shrink to O(h⁴)
</details>

**See also:**

- [Numerical Methods — Euler and its error](numerical-methods.md#euler)
- [Numerical Methods — Runge–Kutta](numerical-methods.md#rk4)

<a id="turbine-problems"></a>

## Wind-turbine numbers

_The Betz ceiling, and one full blade-element station by hand._

> **✎ Problem.** [Warm-up] A wind turbine sees 100 kW of power in the wind passing through its disc. What is the absolute most it could extract, per Betz's law?
>
> **Given:** P_wind = 100 kW; Betz limit Cp,max = 16/27
>
> **Hint:** P_max = Cp,max × P_wind, with Cp,max = 16/27 ≈ 0.593

<details>
<summary>Show solution</summary>

P_max = (16/27) × 100 kW ≈ 0.593 × 100 kW

**Answer:** P_max ≈ 59 kW — no turbine can beat the Betz limit (see the Wind-Turbine module)
</details>

> **✎ Problem.** [Design] Work one blade-element station by hand, the way the BEM loop does. Rotor: R = 5 m, tip-speed ratio λ = 6 in a U = 9 m/s wind. At the station r = 4 m with chord c = 0.20 m, take a = 1/3 (Betz-optimal) and a′ = 0. Find Ω, the velocity-triangle components, the inflow angle φ, the relative wind W, the twist θ needed to run the section at α = 5°, and the station Reynolds number.
>
> **Given:** R = 5 m, λ = 6, U = 9 m/s, r = 4 m, c = 0.20 m; a = 1/3, a′ = 0; ν = 1.5 × 10⁻⁵ m²/s; tan φ = U(1−a) / (Ωr);  W = √([U(1−a)]² + (Ωr)²);  θ = φ − α
>
> **Hint:** Ω = λU/R first. The axial component is U(1−a) = 6 m/s.

<details>
<summary>Show solution</summary>

Ω = λU/R = 6 × 9 / 5 = 10.8 rad/s   (≈ 103 rpm)
axial: U(1−a) = 9 × 2/3 = 6.0 m/s;   tangential: Ωr = 10.8 × 4 = 43.2 m/s
tan φ = 6 / 43.2 = 0.1389  →  φ = 7.9°
W = √(6² + 43.2²) = √1902 = 43.6 m/s
θ = φ − α = 7.9° − 5° = 2.9° of twist at this station
Re = W·c/ν = 43.6 × 0.20 / 1.5×10⁻⁵ ≈ 5.8 × 10⁵

**Answer:** Ω ≈ 10.8 rad/s; the section sees 6 m/s axially and 43.2 m/s tangentially, so φ ≈ 7.9°, W ≈ 44 m/s, and it needs ≈ 2.9° of local twist to fly at α = 5°. Its polar must be generated at Re ≈ 5.8 × 10⁵ — run `aerotui polar "NACA 4415" -r 5.8e5` and you are doing exactly what the BEM inner loop does, once, by hand.
</details>

**See also:**

- [Wind-Turbine — momentum theory & Betz](wind-turbine.md#momentum-betz)
- [Wind-Turbine — the blade element & velocity triangle](wind-turbine.md#blade-element)

<a id="structures-problems"></a>

## Structures: from load to safety factor

_Limit load, ultimate load, and the von Mises margin — the FEA tab's arithmetic._

> **✎ Problem.** [Engineer] A 600 kg aircraft is designed to n = 3.8. (a) What limit load must the wing carry? (b) With the standard 1.5 ultimate factor, what ultimate load? (c) The FEA solve reports a peak von Mises stress of 210 MPa in 7075-T6 aluminum (yield ≈ 503 MPa) at limit load — what is the factor of safety against yield?
>
> **Given:** m = 600 kg; n = 3.8; ultimate factor 1.5; σ_vM,max = 210 MPa; 7075-T6 yield ≈ 503 MPa
>
> **Hint:** Limit = n·m·g; ultimate = 1.5 × limit; FoS = σ_yield / σ_vM.

<details>
<summary>Show solution</summary>

(a) L_limit = 3.8 × 600 × 9.81 = 22.4 kN
(b) L_ult = 1.5 × 22.4 = 33.5 kN
(c) FoS = 503 / 210 = 2.40

**Answer:** Limit ≈ 22.4 kN, ultimate ≈ 33.5 kN, FoS ≈ 2.4 against yield — comfortable. This is byte-for-byte the arithmetic AeroTUI's aero-structural wizard runs: integrated load n·W, CalculiX solve, σ_yield/σ_vM verdict.
</details>

**See also:**

- [Manual: FEA / Structures — the pipeline behind these numbers](fea-manual.md#why-structures)
- [Steady Flight — where the load factor n comes from](steady-flight.md#maneuvering)
