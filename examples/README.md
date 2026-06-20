# Calling AeroTUI programmatically

AeroTUI isn't just a TUI — every analysis is scriptable, from **any language**, so
you can drive batches of models for research, write the numbers to files, generate
plots, and explore design spaces concurrently.

There are three ways in, in order of universality:

| Interface | Who it's for | How |
|-----------|--------------|-----|
| **CLI + `--json`** | **any language** (Go, Python, Java, C, C++, Rust, R, TS…) | spawn `aerotui <cmd> … --json`, read JSON from stdout |
| **MCP server** | AI agents / tools | `aerotui --mcp` (JSON-RPC over stdio) — see [docs/api/mcp-server.md](../docs/api/mcp-server.md) |
| **Library** | TypeScript / Bun | `import { generatePolar } from "aerotui/core/polar"` |

The examples in this folder use the **CLI + `--json`** path, because it works
identically everywhere: you run a subprocess and parse one JSON object.

---

## The JSON contract

`aerotui analyze "NACA 2412" -a 5 -r 1e6 --json`:

```json
{
  "airfoil": "NACA 2412",
  "conditions": { "alpha": 5, "Re": 1000000, "Mach": 0, "Ncrit": 9 },
  "result": {
    "alpha": 5, "CL": 0.6262, "CD": 0.0359, "CM": -0.0166,
    "Top_Xtr": 0.3989, "Bot_Xtr": 0.4989,
    "source": "analytical", "converged": true, "analysis_confidence": 0.8
  }
}
```

> `source` tells you the provenance honestly — `"xfoil"`, `"neuralfoil"` (the ML
> model) or `"analytical"` (the fast thin-airfoil estimator). Never assume XFOIL.

`aerotui polar "NACA 0012" -r 1e6 --alpha-start -2 --alpha-end 12 --json` returns
`{ airfoil, conditions, polar: { airfoil, Re, Mach, Ncrit, points: [{alpha, CL, CD, CM, Top_Xtr, Bot_Xtr}, …] } }`.

---

## The operations you'll want

| Goal | Command |
|------|---------|
| Single-point data for a model | `aerotui analyze "<airfoil>" -a <deg> -r <Re> --json` |
| A polar (α sweep) | `aerotui polar "<airfoil>" -r <Re> --alpha-start <a0> --alpha-end <a1> --json` |
| CL-targeted sweep | `aerotui clpolar "<airfoil>" --cl-start 0 --cl-end 1.2 --json` |
| Pressure distribution | `aerotui cp "<airfoil>" -a <deg> --json` |
| Boundary layer | `aerotui bl "<airfoil>" -a <deg> --json` |
| Compare airfoils | `aerotui compare "NACA 0012" "NACA 2412" -a 5 --json` |
| Stall characteristics | `aerotui stall "<airfoil>" -r <Re> --json` |
| **Add models to the local DB** | `aerotui vault init "My Study"` then `aerotui vault list` |
| **Write data to a file** | add `-o results.json` / `-o polar.json`, or redirect stdout |
| **Make a graph** | `aerotui render "<airfoil>"` (Kitty/Sixel), or plot the JSON yourself |
| Pick the engine | `-e xfoil` \| `-e neuralfoil` \| `-e auto` |

Run `aerotui --help` (or `aerotui <cmd> --help`) for the full flag list.

> **Negative values need `=`:** pass `--alpha-start=-4`, not `--alpha-start -4` —
> the leading `-` is otherwise read as another flag.

---

## Concurrency + work estimates

Each `aerotui` call is an independent process, so exploring a design space is
"just" a parallel map over a list of configurations. Rough per-call cost:

| Engine | ~time / point | Notes |
|--------|---------------|-------|
| analytical | ~1 ms | pure estimate, always converges |
| NeuralFoil (ML) | ~1 ms (warm) | needs the Python package |
| XFOIL | ~50–500 ms | high fidelity; parallelise across cores |

So a 1000-configuration XFOIL sweep ≈ `1000 × 0.2 s / N_cores`. The examples cap
concurrency at the core count and print an up-front estimate before launching.

---

## Examples by language

Each does the same four things — **single analysis · polar to file · concurrent
sweep with a work estimate · (where natural) a quick plot**:

- [`python/`](python/) — reference implementation (the most complete)
- `go/`, `typescript/`, `rust/`, `java/`, `c/`, `cpp/`, `r/` — same pattern,
  one subprocess + JSON parse (being added — see the project todo)

If a language isn't here yet, the Python example is the blueprint: spawn the CLI,
parse the JSON, fan out with your language's concurrency primitive.
