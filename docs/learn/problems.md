# Worked Problems

> Try them, then press a to reveal the solution

_core · 9 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## Reynolds number, circulation & lift

_Dynamic similarity and the Kutta–Joukowski theorem in numbers._

These build on 'The Governing Equations' and 'How a Wing Makes Lift'. Reach for Re = Uc/ν and L′ = ρ U Γ. Try each before revealing (press a).

> **✎ Problem.** A model-glider wing has chord c = 0.20 m and flies at U = 20 m/s in air (ν = 1.5 × 10⁻⁵ m²/s). What is its Reynolds number?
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

> **✎ Problem.** An airfoil section develops circulation Γ = 12 m²/s at U = 30 m/s, ρ = 1.225 kg/m³. Find the lift per unit span.
>
> **Given:** Γ = 12 m²/s; U = 30 m/s; ρ = 1.225 kg/m³
>
> **Hint:** Kutta–Joukowski: L′ = ρ U Γ

<details>
<summary>Show solution</summary>

L′ = ρ U Γ = (1.225)(30)(12)

**Answer:** L′ ≈ 441 N per meter of span
</details>

> **✎ Problem.** For that same section (L′ = 441 N/m, chord c = 1.0 m), what is the section lift coefficient c_l?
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

## Induced drag & compressibility

_Finite-wing drag and a Prandtl–Glauert correction._

> **✎ Problem.** A wing flies at C_L = 0.80 with aspect ratio AR = 8 and span efficiency e = 0.90. Estimate the induced drag coefficient.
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

> **✎ Problem.** An airfoil has an incompressible suction-peak Cp,0 = −0.60. Using the Prandtl–Glauert rule, what is the peak Cp at M∞ = 0.50?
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

## Numerical steps & the Betz limit

_One Euler step, and the most power a wind turbine can extract._

> **✎ Problem.** Integrate dy/dx = y with y(0) = 1 using one forward-Euler step of size h = 0.1. What is the estimate at x = 0.1, and how does it compare to the exact value?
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

> **✎ Problem.** A wind turbine sees 100 kW of power in the wind passing through its disc. What is the absolute most it could extract, per Betz's law?
>
> **Given:** P_wind = 100 kW; Betz limit Cp,max = 16/27
>
> **Hint:** P_max = Cp,max × P_wind, with Cp,max = 16/27 ≈ 0.593

<details>
<summary>Show solution</summary>

P_max = (16/27) × 100 kW ≈ 0.593 × 100 kW

**Answer:** P_max ≈ 59 kW — no turbine can beat the Betz limit (see the Wind-Turbine module)
</details>
