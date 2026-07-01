# Wind-Turbine Aerodynamics

> Rotors are rotating wings — momentum, Betz, blade-element & BEM

_advanced · 22 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## A rotor is just a rotating wing

_Why everything you learned about airfoils carries straight over to turbines._

### From lifting wings to harvesting rotors

![Labelled horizontal-axis wind turbine: rotor blade, gearbox, nacelle, generator, power cables, tower, transformer and switchyard, with the wind arriving from the left.](../../src/learn/assets/wind-turbine-diagram-tva-pd.png)

_A horizontal-axis wind turbine end to end — the rotor blades (our airfoil sections) feed the gearbox/generator in the nacelle atop the tower. Press d to view full-screen._

<sub>Tennessee Valley Authority — public domain (US federal government work, Wikimedia Commons).</sub>

A wind-turbine blade is a wing that goes in a circle. Each radial slice is an airfoil section: it sees an oncoming wind, makes lift and drag, and the lift — tilted forward by the blade's rotation — is what spins the rotor and extracts power. So the whole theory track applies directly: Reynolds number, the boundary layer, stall, L/D. What is new is (1) where the oncoming wind comes from (free-stream PLUS the blade's own motion), and (2) a hard thermodynamic ceiling on how much power any rotor can take from the wind — the Betz limit.

> [!NOTE]
> This is the applied capstone for AeroTUI's analysis tools: a turbine blade is exactly the low-Reynolds, high-L/D airfoil problem that XFOIL and NeuralFoil are built for. Design a blade here, size its structure in the FEA tab, and you have an end-to-end rotor.

1. Momentum theory — treat the rotor as a porous disc; derive the Betz limit (the most any rotor can extract).
2. Blade-element theory — resolve the wind each section sees into a velocity triangle; get local lift & torque.
3. BEM — iterate the two together so they agree (the standard engineering method).
4. Airfoil selection & a design workflow — choose, test, and tune sections in AeroTUI.

Standard graduate texts on wind-turbine aerodynamics.

- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)
- Manwell, J. F., McGowan, J. G. & Rogers, A. L., *Wind Energy Explained: Theory, Design and Application*, Wiley, 2009 (2nd ed.)

## Momentum theory & the Betz limit

_Treat the rotor as a disc; the most it can extract is 16/27 ≈ 59.3% of the wind's power._

### The actuator disc

Forget the blades for a moment and model the rotor as a thin permeable disc of area A that simply slows the air passing through it. By conservation of mass the slowed air must spread out, so the streamtube widens through the disc. Define the axial induction factor a as the fractional slow-down at the disc:

![Actuator-disc streamtube: the air slows and the tube expands across the rotor.](diagrams/actuatorDisc.png)

_Actuator-disc streamtube: the air slows and the tube expands across the rotor._

<details>
<summary>ASCII version</summary>

```text
      streamtube expands as the flow slows
               ┌───────────────┐
   U∞  →       │ · · · ▷ · · ·  │   U∞(1−a)   at the disc
  ─────────────┤    ║ rotor ║   ├───────────────  U∞(1−2a)  far wake
   U∞  →       │ · · · ▷ · · ·  │
               └───────────────┘
        far upstream     disc        far downstream
```
</details>

$$
U_\text{disc}=U_\infty(1-a),\qquad U_\text{wake}=U_\infty(1-2a)
$$

> U_disc = U∞(1 − a)        U_wake = U∞(1 − 2a)

_Half the total slow-down has happened by the disc; the rest completes in the wake._

The thrust on the disc is the momentum lost by the flow, and the power extracted is that thrust times the speed AT the disc (not the wake). Working both through in terms of a:

$$
T=2\rho A\,U_\infty^2\,a(1-a),\qquad P=2\rho A\,U_\infty^3\,a(1-a)^2
$$

> T = 2ρA U∞² a(1−a)        P = 2ρA U∞³ a(1−a)²

Normalise the power by the kinetic energy flux through the disc area, ½ρA U∞³, to get the power coefficient — the efficiency of extraction:

$$
C_P=\dfrac{P}{\tfrac12\rho A U_\infty^3}=4a(1-a)^2
$$

> Cp = P / (½ ρ A U∞³) = 4 a (1 − a)²

#### Maximise it

Cp is now a function of one number, a. Differentiate and set to zero: dCp/da = 4(1 − a)(1 − 3a) = 0, so the interior maximum is at a = 1/3. Slow the air by exactly a third at the disc and you extract the most:

$$
C_{P,\max}=4\cdot\tfrac13\left(1-\tfrac13\right)^2=\dfrac{16}{27}\approx0.593
$$

> Cp,max = 4·(1/3)·(1 − 1/3)² = 16/27 ≈ 0.593

> No wind turbine can convert more than 16/27 (≈59.3%) of the kinetic energy of the wind into mechanical energy.
>
> — Betz's law (Albert Betz, 1920)  
> <https://en.wikipedia.org/wiki/Betz%27s_law>

> [!IMPORTANT]
> Why a ceiling at all? You cannot extract ALL the energy — that would mean stopping the air dead (a = ½, U_wake = 0), and then no new air could get through the disc. The sweet spot trades 'slow it more' against 'keep it flowing'. Real utility rotors reach Cp ≈ 0.45–0.50, most of the 0.593 ideal.

Betz 1920 original; the Wikipedia derivation mirrors the one above.

- Betz, A., *Das Maximum der theoretisch möglichen Ausnützung des Windes durch Windmotoren*, Zeitschrift für das gesamte Turbinenwesen 26, 1920
- Wikipedia contributors, *Betz's law*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Betz%27s_law>
- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)

## Blade-element theory & the velocity triangle

_What wind a spinning section actually feels — free-stream plus its own motion._

### The wind a section feels

Momentum theory says how much the disc slows the air but nothing about blade shape. For that, zoom into a section at radius r and add up the wind it sees. Two pieces combine: the axial free-stream (already slowed to U∞(1−a)) and the in-plane wind from the blade's own rotation, Ωr — boosted slightly by swirl in the wake, (1+a′). Their vector sum is the relative wind W that the airfoil actually meets.

![Blade-element velocity triangle: axial U(1−a) and tangential Ωr(1+a′) combine into the relative wind W. The chord sits at pitch θ; α = φ − θ. Lift ⟂ W, drag ∥ W.](diagrams/bem.png)

_Blade-element velocity triangle: axial U(1−a) and tangential Ωr(1+a′) combine into the relative wind W. The chord sits at pitch θ; α = φ − θ. Lift ⟂ W, drag ∥ W._

<details>
<summary>ASCII version</summary>

```text
            chord (pitch θ)
   U∞(1−a) →   ╲   ___----  
        ┌──────╲-┴─────────  ← rotor plane
        │ α ╲    ╲   φ
  Ωr →  │    ╲    ╲          
  (1+a')│     ╲    ╲  W = relative wind
        ▼      ╲    ╲        
   φ = inflow angle,  α = φ − θ = angle of attack
```
</details>

$$
\tan\phi=\dfrac{U_\infty(1-a)}{\Omega r\,(1+a')},\qquad \alpha=\phi-\theta,\qquad W=\dfrac{U_\infty(1-a)}{\sin\phi}
$$

> tan φ = U∞(1−a) / [Ω r (1+a′)]     α = φ − θ     W = U∞(1−a)/sin φ

_φ = inflow angle, θ = local pitch+twist, α = angle of attack feeding the airfoil polar._

Now apply the airfoil polar (Cl, Cd at this α and Re) to that relative wind. The section's lift is ⟂ W and drag is ∥ W, but the rotor cares about the components ALONG the axis (thrust, which it must survive) and AROUND the axis (torque, which makes power). Rotating L and D into the disc frame, per blade element of span dr, for B blades:

$$
C_n=C_l\cos\phi+C_d\sin\phi,\qquad C_t=C_l\sin\phi-C_d\cos\phi
$$

> Cn = Cl cos φ + Cd sin φ   (axial)        Ct = Cl sin φ − Cd cos φ   (tangential)

$$
dT=\tfrac12\rho W^2\,B\,c\,C_n\,dr,\qquad dQ=\tfrac12\rho W^2\,B\,c\,C_t\,r\,dr
$$

> dT = ½ ρ W² B c Cn dr        dQ = ½ ρ W² B c Ct r dr

_dT = thrust on the element; dQ = torque (× r). Power = Ω × ∫dQ._

> [!TIP]
> Notice the sign of drag in Ct: drag SUBTRACTS from torque. Every bit of Cd is power you don't capture — which is exactly why turbine sections are chosen for the highest L/D you can get at the design Reynolds number.

$$
\lambda=\dfrac{\Omega R}{U_\infty}\quad(\text{tip-speed ratio}),\qquad \sigma'=\dfrac{B\,c}{2\pi r}\quad(\text{local solidity})
$$

> λ = ΩR / U∞   (tip-speed ratio)        σ′ = B c / (2π r)   (local solidity)

_Modern 3-blade turbines run λ ≈ 6–8: the tips move many times faster than the wind._

- Wikipedia contributors, *Blade element momentum theory*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Blade_element_momentum_theory>
- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)
- Manwell, J. F., McGowan, J. G. & Rogers, A. L., *Wind Energy Explained: Theory, Design and Application*, Wiley, 2009 (2nd ed.)

## Closing the loop: the BEM iteration

_Momentum and blade-element give two formulas for the same a, a′ — iterate until they agree._

There is a chicken-and-egg here: the induction factors a, a′ set the relative wind, which sets Cl/Cd, which (via momentum balance on the annular ring) sets a, a′. Blade-Element Momentum theory closes it by equating the blade-element loads to the annular momentum change, giving update formulas, then iterating to a fixed point — the same fixed-point idea as the numerical-methods module.

$$
a=\dfrac{1}{\dfrac{4\sin^2\phi}{\sigma' C_n}+1},\qquad a'=\dfrac{1}{\dfrac{4\sin\phi\cos\phi}{\sigma' C_t}-1}
$$

> a = 1 / ( 4 sin²φ /(σ′ Cn) + 1 )        a′ = 1 / ( 4 sinφ cosφ /(σ′ Ct) − 1 )

```python
def bem_element(r, c, theta, B, R, U, Omega, rho, Re, polar):
    a, ap = 0.0, 0.0                 # axial, tangential induction
    for _ in range(200):
        phi = atan2(U*(1 - a), Omega*r*(1 + ap))
        alpha = phi - theta             # angle of attack
        Cl, Cd = polar(alpha, Re)       # ← XFOIL / NeuralFoil
        Cn = Cl*cos(phi) + Cd*sin(phi)
        Ct = Cl*sin(phi) - Cd*cos(phi)
        sigma = B*c / (2*pi*r)          # local solidity
        a_new  = 1.0 / (4*sin(phi)**2 / (sigma*Cn) + 1.0)
        ap_new = 1.0 / (4*sin(phi)*cos(phi) / (sigma*Ct) - 1.0)
        if abs(a_new - a) < 1e-5 and abs(ap_new - ap) < 1e-5:
            break
        a  = 0.5*a  + 0.5*a_new         # under-relax for stability
        ap = 0.5*ap + 0.5*ap_new
    W = U*(1 - a) / sin(phi)
    dT = 0.5*rho*W*W * B*c*Cn
    dQ = 0.5*rho*W*W * B*c*Ct * r
    return dT, dQ, alpha, phi
```

_The BEM inner loop for one blade element — Cl/Cd come straight from an AeroTUI polar._

> [!WARNING]
> Real solvers add two corrections: Prandtl's tip/root loss factor F (finite blades leak flow round the tips) and Glauert's high-a empirical fix (the simple momentum balance breaks down for a ≳ 0.4, the turbulent-wake state). Leave those out and a bare BEM over-predicts power near the tips.

Sum dQ over the elements, multiply by Ω, and you have the rotor power — then Cp = P / (½ρ·πR²·U∞³), which you compare against the 0.593 Betz ceiling. The loop is run for a range of wind speeds (or tip-speed ratios) to trace the turbine's Cp–λ curve, the headline performance plot.

Prandtl tip loss & Glauert correction are covered in both.

- Wikipedia contributors, *Blade element momentum theory*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Blade_element_momentum_theory>
- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)

## Choosing blade airfoils

_High L/D, soft stall, roughness-tolerant outboard; thick & structural inboard._

### What a turbine section has to do

Because drag directly eats torque (the −Cd cosφ term), turbine sections live or die on lift-to-drag ratio at their operating Reynolds number. But the blade is not one airfoil — requirements change along the span:

![Each section makes lift ⟂ to its relative wind and drag ∥ to it; the rotor harvests the in-plane projection of lift, fights the in-plane projection of drag.](diagrams/forces.png)

_Each section makes lift ⟂ to its relative wind and drag ∥ to it; the rotor harvests the in-plane projection of lift, fights the in-plane projection of drag._

<details>
<summary>ASCII version</summary>

```text
        L (⟂ W)
        ↑
        │   ___---¯¯¯
   =====│==·___________   → W (relative wind)
        │        ¯¯¯---___  → D (∥ W)
  lift drives torque · drag steals it
```
</details>

- Outboard (tip, ~70–100% span): does most of the work (torque ∝ r). Wants thin (≈15–18% t/c), high max-L/D, low sensitivity to leading-edge roughness (bugs, rain, erosion). Families: NREL S-series (S816/S817/S818, S825/S826), Delft DU 91-W2-250 / DU 93-W-210, FFA-W3, RisøB1, and the classic NACA 63(4)-xxx.
- Mid-span: a blend — still high L/D but thicker (≈21–25%) for stiffness.
- Inboard (root, ~0–40%): structure dominates aerodynamics. Wants thick (25–40%, even a cylinder at the very hub) to carry the root bending moment, accepting a poor L/D where the torque arm r is short anyway. Families: DU 00-W-401, DU 97-W-300, cylinder.
- Soft, gentle stall everywhere: a sharp stall makes the rotor's power and loads spike and chatter in gusts.
- Reynolds-insensitive: small turbines run Re ≈ 0.3–1 M, utility blades Re ≈ 3–9 M — test at YOUR Re, not a textbook 3 M.

> [!TIP]
> The NACA 4415 (a 15%-thick, 4%-camber 4-digit) is a real, well-documented small-turbine section and parses directly in AeroTUI — a perfect first blade airfoil to characterise before reaching for the dedicated S-/DU-series .dat files.

The NREL 5-MW reference blade uses DU + NACA 64-series sections, root to tip.

- Jonkman, J., Butterfield, S., Musial, W. & Scott, G., *Definition of a 5-MW Reference Wind Turbine for Offshore System Development*, NREL/TP-500-38060 (public domain), 2009 — <https://www.nrel.gov/docs/fy09osti/38060.pdf>
- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)
- Manwell, J. F., McGowan, J. G. & Rogers, A. L., *Wind Energy Explained: Theory, Design and Application*, Wiley, 2009 (2nd ed.)

## Designing a blade in AeroTUI

_Pick the design Re, find each section's max-L/D α, set the twist — all from the polar._

The aerodynamic blade-design loop is concrete in AeroTUI. For a section at radius r you know the relative wind speed (≈ √(U∞² + (Ωr)²)) and chord c, so the section Reynolds number is Re = W·c/ν. Generate the polar at that Re, read off the angle of attack that maximises L/D, and twist the blade so that station runs there at the design wind. Repeat along the span.

```bash
# Sweep the polar (CL, CD, CL/CD vs alpha) at the section's design Re
aerotui polar "NACA 4415" -r 1e6 --alpha-start -4 --alpha-end 16 --json -o s4415.json

# Confirm the design point — read L/D and the stall margin
aerotui analyze "NACA 4415" -a 6 -r 1e6

# Compare two candidates head-to-head at the same Re
aerotui compare "NACA 4415" "NACA 63-415" -r 1e6
```

_Characterise a candidate section at its design Reynolds number._

> [!TIP]
> In the TUI: load (or drag in) the section, press `p` for the polar, and watch CL/CD. The α at peak CL/CD is your design angle; subtract it from the local inflow angle φ to get the twist θ at that station. The Vault tab stores each section's polar so you can build the whole blade's twist schedule.

> **✎ Problem.** A 3-blade turbine has radius R = 40 m and spins at Ω = 1.27 rad/s in a steady wind U∞ = 10 m/s. (a) What is the tip-speed ratio λ? (b) Ignoring induction (a = a′ = 0), what in-plane speed Ωr and inflow angle φ does the section at r = 30 m see?
>
> **Given:** B = 3; R = 40 m; Ω = 1.27 rad/s; U∞ = 10 m/s; r = 30 m
>
> **Hint:** λ = ΩR/U∞;  with no induction tan φ = U∞ / (Ω r).

<details>
<summary>Show solution</summary>

(a) λ = Ω R / U∞ = 1.27 × 40 / 10 = 5.08
(b) Ω r = 1.27 × 30 = 38.1 m/s
    tan φ = U∞ / (Ω r) = 10 / 38.1 = 0.262
    φ = atan(0.262) = 14.7°

**Answer:** λ ≈ 5.1; at r = 30 m the blade meets ≈ 38 m/s of in-plane wind at an inflow angle φ ≈ 14.7°. The chord must be pitched ≈ (14.7° − α_design) to run the section at its best-L/D angle.
</details>

> [!NOTE]
> Aerodynamics is half the blade. Once the planform and twist are set, size the internal spar/skin so it survives the thrust and gravity loads in the FEA tab (VSP → Structures), and take the shape to CAD — see the Genetic-Optimization module (automate the section/twist search) and the CAD module (turn the blade into a solid for manufacture).

**Learn more:**

- [Betz's law — derivation & history (Wikipedia)](https://en.wikipedia.org/wiki/Betz%27s_law)
- [Blade element momentum theory (Wikipedia)](https://en.wikipedia.org/wiki/Blade_element_momentum_theory)
- [NREL 5-MW reference turbine (public-domain report)](https://www.nrel.gov/docs/fy09osti/38060.pdf)
- [NREL airfoil families (S-series) — overview](https://www.nrel.gov/wind/airfoils.html)

- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)
- Manwell, J. F., McGowan, J. G. & Rogers, A. L., *Wind Energy Explained: Theory, Design and Application*, Wiley, 2009 (2nd ed.)
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
