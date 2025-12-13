#!/usr/bin/env python3
"""
Benchmark NeuralFoil performance for different calling methods.
"""
import time
import json
import sys
import numpy as np

# Test 1: Direct Python call (baseline)
print("=" * 60)
print("NeuralFoil Performance Benchmark")
print("=" * 60)

import neuralfoil as nf

# Test airfoil: NACA 2412
naca_2412_kulfan = {
    "upper_weights": [0.172, 0.156, 0.172, 0.156, 0.148, 0.144, 0.156, 0.148],
    "lower_weights": [-0.172, -0.068, -0.044, -0.024, -0.012, -0.008, -0.024, 0.004],
    "leading_edge_weight": 0.0,
    "TE_thickness": 0.0025,
}

# Warmup
for _ in range(10):
    nf.get_aero_from_kulfan_parameters(
        kulfan_parameters=naca_2412_kulfan,
        alpha=5,
        Re=1e6,
        model_size="large"
    )

# Benchmark single analysis
n_single = 100
start = time.perf_counter()
for _ in range(n_single):
    result = nf.get_aero_from_kulfan_parameters(
        kulfan_parameters=naca_2412_kulfan,
        alpha=5,
        Re=1e6,
        model_size="large"
    )
elapsed = time.perf_counter() - start
single_time = elapsed / n_single * 1000

print(f"\n1. SINGLE ANALYSIS (large model)")
print(f"   Time per analysis: {single_time:.2f} ms")
print(f"   Result: CL={float(result['CL']):.4f}, CD={float(result['CD']):.5f}")

# Benchmark batch analysis (vectorized)
n_batch = 1000
alphas = np.linspace(-5, 15, n_batch)

start = time.perf_counter()
results = nf.get_aero_from_kulfan_parameters(
    kulfan_parameters=naca_2412_kulfan,
    alpha=alphas,
    Re=1e6,
    model_size="large"
)
batch_time = (time.perf_counter() - start) * 1000

print(f"\n2. BATCH ANALYSIS ({n_batch} points, vectorized)")
print(f"   Total time: {batch_time:.1f} ms")
print(f"   Time per point: {batch_time/n_batch:.3f} ms")

# Test different model sizes
print(f"\n3. MODEL SIZE COMPARISON (single point)")
for size in ["xxsmall", "small", "medium", "large", "xlarge", "xxxlarge"]:
    # Warmup
    nf.get_aero_from_kulfan_parameters(
        kulfan_parameters=naca_2412_kulfan,
        alpha=5, Re=1e6, model_size=size
    )
    
    n = 50
    start = time.perf_counter()
    for _ in range(n):
        nf.get_aero_from_kulfan_parameters(
            kulfan_parameters=naca_2412_kulfan,
            alpha=5, Re=1e6, model_size=size
        )
    t = (time.perf_counter() - start) / n * 1000
    print(f"   {size:10s}: {t:.2f} ms")

# Test JSON output for subprocess integration
print(f"\n4. JSON SERIALIZATION (for subprocess)")
start = time.perf_counter()
for _ in range(100):
    result = nf.get_aero_from_kulfan_parameters(
        kulfan_parameters=naca_2412_kulfan,
        alpha=5, Re=1e6, model_size="large"
    )
    # Convert numpy to native types for JSON
    json_result = {k: float(v) if isinstance(v, (np.floating, np.integer)) else v 
                   for k, v in result.items() if not isinstance(v, np.ndarray)}
    json_str = json.dumps(json_result)
json_time = (time.perf_counter() - start) / 100 * 1000
print(f"   Analysis + JSON serialize: {json_time:.2f} ms")

# Estimate subprocess overhead
print(f"\n5. ESTIMATED SUBPROCESS OVERHEAD")
print(f"   Python startup: ~50-100 ms")
print(f"   Import neuralfoil: ~200-500 ms (first import)")
print(f"   Analysis: ~{single_time:.1f} ms")
print(f"   JSON parse: ~1 ms")
print(f"   ---")
print(f"   Cold start total: ~250-600 ms (first call)")
print(f"   Warm subprocess: ~{single_time + 5:.1f} ms (with persistent process)")

print("\n" + "=" * 60)
print("RECOMMENDATIONS")
print("=" * 60)
print("""
Option A: Subprocess per call (simple but slow)
  - Cold: 250-600ms, Warm: ~10ms
  - Good for: occasional validation

Option B: Persistent Python subprocess (recommended)
  - Keep Python process alive, send JSON commands via stdin
  - Latency: ~5-10ms per call
  - Good for: interactive TUI

Option C: TypeScript port (fastest, most work)
  - Native JS: ~5ms per call
  - Good for: maximum performance, no Python dependency

Option D: Python HTTP microservice
  - Start once, call via HTTP
  - Latency: ~10-20ms per call
  - Good for: MCP server integration
""")
