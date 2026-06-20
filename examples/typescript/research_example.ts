/**
 * AeroTUI — programmatic research example (TypeScript).
 *
 * Drives the AeroTUI CLI to:
 *   1. get single-point data for a model,
 *   2. generate a polar and write it to a file,
 *   3. explore many configurations concurrently (with a work estimate).
 *
 * The only interface used is `aerotui <cmd> --json`, so this pattern ports to any
 * language: spawn a subprocess, parse one JSON object.
 *
 * Run:
 *   bun run research_example.ts
 *   node --experimental-strip-types research_example.ts   # node 22+
 *   # from a source checkout (no installed binary):
 *   AEROTUI="bun run src/cli/index.ts" bun run examples/typescript/research_example.ts
 */
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// `aerotui` once installed; override for a source checkout.
const AEROTUI = (process.env.AEROTUI ?? "aerotui").trim().split(/\s+/);

/** Spawn `aerotui <args> --json` and return the parsed JSON object. */
async function run(...args: string[]): Promise<any> {
  const [cmd, ...base] = AEROTUI;
  const { stdout } = await execFileAsync(cmd, [...base, ...args, "--json"], {
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

/** Run tasks with a bounded number in flight (a tiny concurrency pool). */
async function pool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** 1. Single-point data for a model. */
async function singleAnalysis(): Promise<void> {
  const r = (await run("analyze", "NACA 2412", "-a", "5", "-r", "1e6")).result;
  console.log(
    `NACA 2412 @ a=5, Re=1e6 -> CL=${r.CL.toFixed(3)} CD=${r.CD.toFixed(4)} ` +
      `L/D=${(r.CL / r.CD).toFixed(1)}  (source: ${r.source})`,
  );
}

/** 2. A polar (alpha sweep), written to a JSON file. */
async function polarToFile(airfoil: string, out: string): Promise<void> {
  // Negative option values must use `=` (--alpha-start=-4), otherwise the parser
  // reads the leading "-" as another flag.
  const data = await run(
    "polar", airfoil, "-r", "1e6",
    "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1",
  );
  await writeFile(out, JSON.stringify(data, null, 2));
  console.log(`${airfoil}: ${data.polar.points.length} points -> ${out}`);
}

/** 3. Explore airfoil x Reynolds combinations concurrently, with an estimate. */
async function concurrentSweep(
  airfoils: string[],
  reynolds: number[],
): Promise<void> {
  const configs = airfoils.flatMap((af) => reynolds.map((re) => ({ af, re })));
  const workers = Math.min(configs.length, cpus().length);
  // analytical engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
  const est = (configs.length * 0.005) / workers;
  console.log(
    `\nExploring ${configs.length} configs on ${workers} workers (~${est.toFixed(2)}s est)…`,
  );

  const t0 = Date.now();
  const rows = (
    await pool(configs, workers, async ({ af, re }) => {
      try {
        const d = (await run("analyze", af, "-a", "6", "-r", String(re))).result;
        return { af, re, lod: d.CD ? d.CL / d.CD : 0 };
      } catch {
        return null; // a config the engine can't handle shouldn't sink the sweep
      }
    })
  ).filter((r): r is { af: string; re: number; lod: number } => r !== null);

  rows.sort((a, b) => b.lod - a.lod);
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(2)}s. Best L/D:`);
  for (const r of rows.slice(0, 3)) {
    console.log(`  ${r.af.padEnd(12)} Re=${r.re.toExponential(0)}  L/D=${r.lod.toFixed(1)}`);
  }
}

async function main(): Promise<void> {
  try {
    await singleAnalysis();
    // NACA airfoils are generated; named airfoils (clark-y, …) resolve from the
    // embedded database — mix them freely.
    await polarToFile("NACA 2412", "naca2412_polar.json");
    await concurrentSweep(
      ["NACA 0012", "NACA 2412", "clark-y", "NACA 4412"],
      [5e5, 1e6, 3e6],
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`error: ${msg}`);
    console.error(
      "is `aerotui` installed? For a source checkout:\n" +
        "  AEROTUI='bun run src/cli/index.ts' bun run research_example.ts",
    );
    process.exit(1);
  }
}

main();
