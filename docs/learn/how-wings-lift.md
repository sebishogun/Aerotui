# How a Wing Makes Lift

> Three correct stories, one myth, and why they all agree

_intro · 16 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## The myth to unlearn: equal transit time

_Why 'the top is longer so the air goes faster' is wrong._

![Labelled airfoil: chord line, mean camber line, leading and trailing edge, upper and lower surface, max thickness and camber, and the angle of attack between the chord and the relative wind.](../../src/learn/assets/airfoil-nomenclature-cleynen-cc0.png)

_The vocabulary used throughout this module — chord, camber line, leading/trailing edge, and the angle of attack α between the chord and the relative wind. Press d to view full-screen._

<sub>Olivier Cleynen — CC0 / public domain (Wikimedia Commons).</sub>

The popular story says: the upper surface is longer, so air over the top must travel faster to 'meet up' with the air underneath at the trailing edge; faster air → lower pressure (Bernoulli) → lift. Two of those clauses are simply false.

1. There is no rule that the two halves must meet. Particles that split at the leading edge never have to rejoin — and they don't.
2. Measured and computed flows show the top air arrives at the trailing edge MUCH sooner than the bottom air, not at the same time. The speed-up is real and large; the reason given is invented.
3. Flat plates and symmetric airfoils — equal path lengths — make plenty of lift at angle of attack. Length has nothing to do with it.

> [!WARNING]
> Bernoulli is not the myth. Bernoulli is correct and useful. The myth is the made-up REASON for the speed difference (equal transit). Keep Bernoulli; throw out the story.

Both Cambridge (Babinsky) and NASA explicitly debunk equal-transit-time.

- Babinsky, H., *How do wings work?*, Physics Education 38(6), Cambridge, 2003 — <https://doi.org/10.1088/0031-9120/38/6/001>
- NASA Glenn Research Center, *Beginner's Guide to Aeronautics — Lift*, NASA GRC — <https://www.grc.nasa.gov/www/k-12/airplane/lift1.html>

## When you may use Bernoulli — and when you may not

_Bernoulli holds ALONG a streamline; comparing ACROSS streamlines is only legal in irrotational flow._

The myth misuses Bernoulli, so before we rebuild the explanation we have to be precise about what Bernoulli actually licenses. For steady, inviscid, incompressible flow, Bernoulli's equation says a particular sum is constant — but only as you move ALONG a single streamline:

$$
p + \tfrac{1}{2}\rho V^2 + \rho g z = H \quad\text{(constant along one streamline)}
$$

> p + ½ρV² + ρgz = H   (constant ALONG a streamline)

The subtlety that wrecks naïve lift arguments: the constant H can be DIFFERENT on different streamlines. To compare the pressure on a streamline over the top with one underneath — i.e. to use Bernoulli ACROSS streamlines — you need H to be the same everywhere. That is true only when the flow is irrotational, ∇×u = 0.

![Bernoulli is always valid along a streamline; across streamlines only if irrotational.](diagrams/bernoulli.png)

_Bernoulli is always valid along a streamline; across streamlines only if irrotational._

<details>
<summary>ASCII version</summary>

```text
  along a streamline            across streamlines
  ───────────────▶  H₁          ───────────────▶  H₁
     (Bernoulli OK,            ───────────────▶  H₂
      always)                  ───────────────▶  H₃
                               H₁ = H₂ = H₃ ONLY if ∇×u = 0
```
</details>

> [!IMPORTANT]
> This is exactly why circulation theory is allowed to invoke Bernoulli. The OUTER flow that a panel method solves is modelled as irrotational (∇×u = 0), so one Bernoulli constant covers the whole field and surface speed ⇄ surface pressure everywhere. The catch is real but lives elsewhere — see below.

Where does it break? Inside the boundary layer the flow is strongly rotational (viscosity generates vorticity), so you may NOT carry one Bernoulli constant across it. Crocco's theorem makes the link explicit — gradients of total enthalpy and entropy are tied to vorticity:

$$
\nabla H_0 = T\,\nabla s + \mathbf{u}\times\boldsymbol{\omega}
$$

> ∇H₀ = T ∇s + u × ω      (Crocco: vorticity ω drives changes in total enthalpy across streamlines)

> [!WARNING]
> So the honest statement is: Bernoulli is fine for the inviscid outer field (irrotational ⇒ one constant ⇒ surface pressures follow surface speeds), and you treat the thin rotational boundary layer separately — which is precisely Prandtl's split and what XFOIL's viscous coupling does.

Bernoulli's domain of validity; rotational vs irrotational flow; Crocco's theorem.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Babinsky, H., *How do wings work?*, Physics Education 38(6), Cambridge, 2003 — <https://doi.org/10.1088/0031-9120/38/6/001>

## The Cambridge way: streamline curvature + circulation

_Curved streamlines demand pressure gradients; circulation sets the strength._

Babinsky's framing (Cambridge) starts from a fact you can derive from Newton's law for a fluid: if a streamline is curved, there MUST be a pressure gradient across it, with pressure rising as you move away from the centre of curvature. The fluid needs a net force to turn, and pressure supplies it.

$$
\frac{\partial p}{\partial n} = \rho \frac{V^2}{R}
$$

> ∂p/∂n = ρ V² / R    (pressure rises moving outward across a streamline of radius R)

_Streamline-curvature relation. n points away from the centre of curvature._

Over the top of a wing the streamlines bow upward (convex), curving around the surface. Move from the surface outward toward the far field, where pressure is atmospheric — pressure INCREASES outward, so at the surface it must be BELOW atmospheric: suction. Under the wing the curvature and gradient run the other way: higher pressure. Integrate the pressure difference over the area and you have lift. No path-length argument anywhere.

![Curved streamlines ⇒ pressure gradients ⇒ suction on top, higher pressure below ⇒ lift. Tighter spacing over the top = faster flow = lower pressure (Bernoulli, used correctly because the outer flow is irrotational).](diagrams/streamlines.png)

_Curved streamlines ⇒ pressure gradients ⇒ suction on top, higher pressure below ⇒ lift. Tighter spacing over the top = faster flow = lower pressure (Bernoulli, used correctly because the outer flow is irrotational)._

<details>
<summary>ASCII version</summary>

```text
   TOP: streamlines bunch up  ->  flow SPEEDS UP  ->  pressure DROPS (suction)
   ----------------------------------------------------------------->
   -----------____                                  ____------------>
   U_inf  __--    --__         _______         __--    --__      ^
   ---->  /           --______/       \______--           \     | LIFT
   .....o(           <    a i r f o i l    >           )....     |
   ---->  \           __------\_______/------__           /     v
   -----------____--                       --____------------>
   ----------------------------------------------------------------->
   BOTTOM: streamlines spread out  ->  flow SLOWS  ->  pressure RISES

   o = stagnation point (flow splits)    net push (high below - low above) = LIFT ^
```
</details>

![Potential-flow streamlines around a NACA 0012 airfoil at 11 degrees angle of attack — the flow is turned and the streamlines crowd over the upper surface.](../../src/learn/assets/naca0012-streamlines-belisle-pd.png)

_Potential-flow streamlines around a NACA 0012 at 11° AoA — the flow is turned, streamlines bunch over the top._

<sub>© Michael Belisle — public domain (Wikimedia Commons).</sub>

Where does the speed-up (and hence Bernoulli's low pressure) come from quantitatively? Circulation. Define the circulation Γ as the line integral of velocity around the airfoil; the Kutta–Joukowski theorem ties lift per span directly to it:

$$
\Gamma = \oint_C \mathbf{u}\cdot d\mathbf{l}, \qquad L' = \rho_\infty U_\infty \Gamma
$$

> Γ = ∮ u·dl ,    L′ = ρ∞ U∞ Γ   (Kutta–Joukowski: lift per unit span)

The sharp trailing edge fixes how much circulation develops (the Kutta condition: the flow leaves the trailing edge smoothly, not whipping around it). That is precisely what a panel method like XFOIL imposes to compute lift.

> [!TIP]
> See it in AeroTUI: fetch the Cp distribution (press c) and look at the upper-surface suction peak — that negative Cp IS the streamline-curvature suction. CPmin and the critical Mach (:crit) come straight from it.

Streamline curvature; circulation and the Kutta–Joukowski theorem.

- Babinsky, H., *How do wings work?*, Physics Education 38(6), Cambridge, 2003 — <https://doi.org/10.1088/0031-9120/38/6/001>
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

## The NASA way: flow turning + Newton's third law

_A wing pushes air down; the air pushes the wing up by equal reaction._

NASA's preferred framing is momentum bookkeeping. A lifting wing deflects a large mass of air downward (downwash). By Newton's third law, imparting downward momentum to the air produces an equal and opposite upward force on the wing. Lift equals the rate at which downward momentum is added to the flow:

![Flow turning: the wing deflects the oncoming air downward (downwash). By Newton's third law, pushing air down pushes the wing up — that reaction is lift.](diagrams/downwash.png)

_Flow turning: the wing deflects the oncoming air downward (downwash). By Newton's third law, pushing air down pushes the wing up — that reaction is lift._

<details>
<summary>ASCII version</summary>

```text
   flow in            ^ LIFT (reaction)
   ----->   _____     |
   ----->  /     ----<##airfoil##>___
   ----->                            ----____
   ----->                                    ----->  (air leaves
                                                      angled DOWN)
   push the air DOWN  ->  the air pushes the wing UP   (Newton's 3rd law)
```
</details>

$$
L = \frac{d}{dt}\big(m\, v_{\text{down}}\big) = \dot{m}\, \Delta v_{\text{down}}
$$

> L = d/dt (m · v_down) = ṁ · Δv_down   (lift = rate of downward momentum added)

This view is exact and is the natural one for finite wings, propellers and rotors (it leads straight into momentum / actuator-disk theory). It also makes induced drag obvious: the energy you put into the downwash is a cost you pay for lift.

Flow-turning / momentum view of lift and downwash.

- NASA Glenn Research Center, *Beginner's Guide to Aeronautics — Lift*, NASA GRC — <https://www.grc.nasa.gov/www/k-12/airplane/lift1.html>
- Drela, M., *Flight Vehicle Aerodynamics*, MIT Press, 2014

## They're the same physics (and where Coandă fits)

_Pressure and momentum are two ledgers for one event; Coandă is a side actor._

Pressure-difference (Cambridge) and momentum-flux (NASA) are not competing theories — they are two consistent ways to total up the same force. The wing turns the flow; turning requires curved streamlines; curved streamlines require pressure gradients; the integrated pressure is the force; that force is exactly the reaction to the downward momentum imparted. Choose whichever ledger answers your question: surface pressures (Cp, panel methods) or far-field momentum (downwash, induced drag).

$$
\underbrace{\oint p\,\hat{n}\,dS}_{\text{pressure ledger}} \;=\; L \;=\; \underbrace{\dot{m}\,\Delta v_{\text{down}}}_{\text{momentum ledger}}
$$

> ∮ p n̂ dS   =   L   =   ṁ Δv_down      (same L, two ledgers)

#### The Coandă effect — what it actually is

The Coandă effect is the tendency of a jet to stay attached to and follow a nearby curved surface (a fluid jet bending around the back of a spoon). It is real and viscous in origin: the jet entrains surrounding fluid, a low-pressure region forms between jet and surface, and the jet is held to the wall as it curves.

> [!WARNING]
> Coandă is often over-claimed as THE explanation of lift. For an ordinary wing in free air it's the wrong tool: there is no wall-bounded jet — the air follows the surface because of the boundary layer and the pressure field, not Coandă. Coandă genuinely matters for blown flaps and circulation-control wings, where a real jet is blown over a curved surface.

So: a wing makes the air follow its curved upper surface (boundary layer staying attached), which curves the streamlines, which sets up suction, which both lowers the pressure (Bernoulli, correctly) and turns the flow downward (momentum). When the boundary layer can no longer stay attached against the adverse pressure gradient, the flow separates — that is stall, and AeroTUI's BL panel and e^N transition model are about predicting exactly that limit.

**See also:**

- [Circulation & Vorticity — the quantitative 'why the top is faster'](circulation.md#what-is-circulation)
- [The Boundary Layer — separation & stall, the limit of all this](boundary-layer.md#separation)
- [Steady Flight — turning lift into the L = W balance](steady-flight.md#four-forces)

**Learn more:**

- [Babinsky — 'How do wings work?' (Cambridge, the classic paper)](https://doi.org/10.1088/0031-9120/38/6/001)
- [NASA Glenn — Beginner's Guide to Aeronautics (Lift)](https://www.grc.nasa.gov/www/k-12/airplane/lift1.html)
- [MIT OCW 16.100 — Aerodynamics](https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/)

Equivalence of the pressure and momentum accounts; correct scope of the Coandă effect.

- Babinsky, H., *How do wings work?*, Physics Education 38(6), Cambridge, 2003 — <https://doi.org/10.1088/0031-9120/38/6/001>
- NASA Glenn Research Center, *Beginner's Guide to Aeronautics — Lift*, NASA GRC — <https://www.grc.nasa.gov/www/k-12/airplane/lift1.html>
- Schlichting, H. & Gersten, K., *Boundary-Layer Theory*, Springer, 2017 (9th ed.)
