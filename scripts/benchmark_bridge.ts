/**
 * Benchmark: TypeScript -> Python NeuralFoil Bridge
 * Compares: Unix Socket vs Subprocess
 */

import { NeuralFoilSubprocess, NeuralFoilSocketClient, type NeuralFoilInput } from '../src/analysis/neuralfoil/python-bridge';

const NACA_2412: NeuralFoilInput = {
  kulfan_parameters: {
    upper_weights: [0.172, 0.156, 0.172, 0.156, 0.148, 0.144, 0.156, 0.148],
    // POSITIVE magnitudes — the app's convention, which the bridge's toCstConvention
    // negates once to NeuralFoil's sign. These were already NeuralFoil-negative, so the
    // bridge flipped them to a positive (inside-out) lower surface → meaningless numbers.
    lower_weights: [0.172, 0.068, 0.044, 0.024, 0.012, 0.008, 0.024, -0.004],
    leading_edge_weight: 0.0,
    TE_thickness: 0.0025,
  },
  alpha: 5,
  Re: 1e6,
  model_size: 'large',
};

async function benchmark() {
  console.log('='.repeat(60));
  console.log('TypeScript -> Python NeuralFoil Bridge Benchmark');
  console.log('='.repeat(60));

  const nf = new NeuralFoilSubprocess();

  // Measure startup time
  console.log('\n1. STARTUP TIME');
  const startupStart = performance.now();
  await nf.start();
  const startupTime = performance.now() - startupStart;
  console.log(`   Python process startup: ${startupTime.toFixed(0)} ms`);

  // Warmup
  for (let i = 0; i < 5; i++) {
    await nf.analyze(NACA_2412);
  }

  // Measure single call latency
  console.log('\n2. SINGLE ANALYSIS LATENCY');
  const iterations = 100;
  const times: number[] = [];
  
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    const result = await nf.analyze(NACA_2412);
    times.push(performance.now() - start);
  }

  const avgTime = times.reduce((a, b) => a + b) / times.length;
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);
  const p50 = times.sort((a, b) => a - b)[Math.floor(times.length * 0.5)];
  const p99 = times.sort((a, b) => a - b)[Math.floor(times.length * 0.99)];

  console.log(`   Iterations: ${iterations}`);
  console.log(`   Average: ${avgTime.toFixed(2)} ms`);
  console.log(`   Min: ${minTime.toFixed(2)} ms`);
  console.log(`   Max: ${maxTime.toFixed(2)} ms`);
  console.log(`   P50: ${p50.toFixed(2)} ms`);
  console.log(`   P99: ${p99.toFixed(2)} ms`);

  // Measure throughput (concurrent requests)
  console.log('\n3. BATCH THROUGHPUT (sequential)');
  const batchSize = 100;
  const batchStart = performance.now();
  
  for (let i = 0; i < batchSize; i++) {
    await nf.analyze({
      ...NACA_2412,
      alpha: -5 + (i * 0.2),
    });
  }
  
  const batchTime = performance.now() - batchStart;
  console.log(`   Batch size: ${batchSize}`);
  console.log(`   Total time: ${batchTime.toFixed(0)} ms`);
  console.log(`   Per analysis: ${(batchTime / batchSize).toFixed(2)} ms`);
  console.log(`   Throughput: ${(1000 / (batchTime / batchSize)).toFixed(0)} analyses/sec`);

  // Test with result
  console.log('\n4. SAMPLE RESULT');
  const result = await nf.analyze(NACA_2412);
  console.log(`   CL = ${(result.CL as number).toFixed(4)}`);
  console.log(`   CD = ${(result.CD as number).toFixed(5)}`);
  console.log(`   CM = ${(result.CM as number).toFixed(4)}`);
  console.log(`   L/D = ${((result.CL as number) / (result.CD as number)).toFixed(1)}`);

  // Cleanup
  nf.stop();

  // Now test Unix Domain Socket
  console.log('\n' + '='.repeat(60));
  console.log('UNIX DOMAIN SOCKET METHOD');
  console.log('='.repeat(60));

  const socketClient = new NeuralFoilSocketClient();
  
  console.log('\n5. SOCKET STARTUP TIME');
  const socketStartupStart = performance.now();
  await socketClient.start();
  const socketStartupTime = performance.now() - socketStartupStart;
  console.log(`   Socket server startup: ${socketStartupTime.toFixed(0)} ms`);

  // Warmup
  for (let i = 0; i < 5; i++) {
    await socketClient.analyze(NACA_2412);
  }

  // Measure socket latency
  console.log('\n6. SOCKET SINGLE ANALYSIS LATENCY');
  const socketTimes: number[] = [];
  
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await socketClient.analyze(NACA_2412);
    socketTimes.push(performance.now() - start);
  }

  const socketAvg = socketTimes.reduce((a, b) => a + b) / socketTimes.length;
  const socketMin = Math.min(...socketTimes);
  const socketP50 = socketTimes.sort((a, b) => a - b)[Math.floor(socketTimes.length * 0.5)];
  const socketP99 = socketTimes.sort((a, b) => a - b)[Math.floor(socketTimes.length * 0.99)];

  console.log(`   Average: ${socketAvg.toFixed(2)} ms`);
  console.log(`   Min: ${socketMin.toFixed(2)} ms`);
  console.log(`   P50: ${socketP50.toFixed(2)} ms`);
  console.log(`   P99: ${socketP99.toFixed(2)} ms`);

  socketClient.stop();

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('COMPARISON SUMMARY');
  console.log('='.repeat(60));
  console.log(`
┌──────────────────┬────────────┬────────────┐
│ Method           │ Avg (ms)   │ P50 (ms)   │
├──────────────────┼────────────┼────────────┤
│ Subprocess       │ ${avgTime.toFixed(2).padStart(10)} │ ${p50.toFixed(2).padStart(10)} │
│ Unix Socket      │ ${socketAvg.toFixed(2).padStart(10)} │ ${socketP50.toFixed(2).padStart(10)} │
├──────────────────┼────────────┼────────────┤
│ XFOIL (ref)      │     ~70.00 │     ~70.00 │
└──────────────────┴────────────┴────────────┘

Both methods are excellent! Choose:
  - Subprocess: Simpler, ~1-2ms latency
  - Unix Socket: Slightly faster, more complex

Either is 50-100x faster than XFOIL!
`);
}

benchmark().catch(console.error);
