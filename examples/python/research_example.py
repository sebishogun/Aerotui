#!/usr/bin/env python3
"""
AeroTUI — programmatic research example (Python).

Drives the AeroTUI CLI to:
  1. get single-point data for a model,
  2. generate a polar and write it to a file,
  3. explore many configurations concurrently (with a work estimate),
  4. (optional) plot a polar with matplotlib.

The only interface used is `aerotui <cmd> --json`, so this pattern ports to any
language: spawn a subprocess, parse one JSON object.

Run:
    python3 research_example.py
    # from a source checkout (no installed binary):
    AEROTUI="bun run src/cli/index.ts" python3 examples/python/research_example.py
"""
from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

# `aerotui` once installed; override for a source checkout.
AEROTUI = shlex.split(os.environ.get("AEROTUI", "aerotui"))


def run(*args: str) -> dict:
    """Spawn `aerotui <args> --json` and return the parsed JSON object."""
    proc = subprocess.run(
        [*AEROTUI, *args, "--json"], capture_output=True, text=True, check=True
    )
    return json.loads(proc.stdout)


def single_analysis() -> None:
    """1. Single-point data for a model."""
    r = run("analyze", "NACA 2412", "-a", "5", "-r", "1e6")["result"]
    print(
        f"NACA 2412 @ a=5, Re=1e6 -> CL={r['CL']:.3f} CD={r['CD']:.4f} "
        f"L/D={r['CL'] / r['CD']:.1f}  (source: {r['source']})"
    )


def polar_to_file(airfoil: str, out: Path) -> dict:
    """2. A polar (alpha sweep), written to a JSON file."""
    # Negative option values must use `=` (--alpha-start=-4), otherwise the parser
    # reads the leading "-" as another flag.
    data = run(
        "polar", airfoil, "-r", "1e6",
        "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1",
    )
    out.write_text(json.dumps(data, indent=2))
    print(f"{airfoil}: {len(data['polar']['points'])} points -> {out}")
    return data


def concurrent_sweep(airfoils: list[str], reynolds: list[float]) -> list[dict]:
    """3. Explore airfoil x Reynolds combinations concurrently, with an estimate."""
    configs = [(af, re) for af in airfoils for re in reynolds]
    workers = min(len(configs), os.cpu_count() or 4)
    # default engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
    est = len(configs) * 0.005 / workers
    print(f"\nExploring {len(configs)} configs on {workers} workers (~{est:.2f}s est)…")

    def one(af: str, re: float) -> dict | None:
        try:  # a config the engine can't handle shouldn't sink the whole sweep
            d = run("analyze", af, "-a", "6", "-r", f"{re:g}")["result"]
        except subprocess.CalledProcessError:
            return None
        return {
            "airfoil": af, "Re": re, "CL": d["CL"], "CD": d["CD"],
            "LoD": d["CL"] / d["CD"] if d["CD"] else 0.0,
        }

    t0 = time.time()
    rows: list[dict] = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(one, af, re) for af, re in configs]
        rows = [r for r in (f.result() for f in as_completed(futures)) if r]
    rows.sort(key=lambda r: r["LoD"], reverse=True)
    print(f"done in {time.time() - t0:.2f}s. Best L/D:")
    for r in rows[:3]:
        print(f"  {r['airfoil']:12s} Re={r['Re']:.0e}  L/D={r['LoD']:.1f}")
    return rows


def maybe_plot(polar: dict) -> None:
    """4. A quick CL-alpha plot (optional — needs matplotlib)."""
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("(matplotlib not installed — skipping the plot)")
        return
    pts = polar["polar"]["points"]
    fig, ax = plt.subplots()
    ax.plot([p["alpha"] for p in pts], [p["CL"] for p in pts], marker="o")
    ax.set(xlabel="alpha [deg]", ylabel="CL", title=f"{polar['airfoil']} — CL vs alpha")
    ax.grid(True)
    out = Path("cl_alpha.png")
    fig.savefig(out, dpi=120)
    print(f"saved plot -> {out}")


def main() -> int:
    try:
        single_analysis()
        polar = polar_to_file("NACA 2412", Path("naca2412_polar.json"))
        # NACA airfoils are generated; named airfoils (clark-y, e423, …) resolve
        # from the embedded UIUC database — mix them freely.
        concurrent_sweep(
            ["NACA 0012", "NACA 2412", "clark-y", "NACA 4412"], [5e5, 1e6, 3e6]
        )
        maybe_plot(polar)
    except FileNotFoundError:
        print(
            "error: `aerotui` not found. Install it, or set AEROTUI, e.g.\n"
            "  AEROTUI='bun run src/cli/index.ts' python3 research_example.py",
            file=sys.stderr,
        )
        return 1
    except subprocess.CalledProcessError as e:
        print(f"aerotui failed: {e.stderr}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
