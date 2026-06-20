//! AeroTUI — programmatic research example (Rust, std only).
//!
//! Drives the AeroTUI CLI to:
//!   1. get single-point data for a model,
//!   2. generate a polar and write it to a file,
//!   3. explore many configurations concurrently (with a work estimate).
//!
//! Uses only the standard library — JSON fields are pulled out with a tiny scanner
//! (the response shape is fixed and small). For real work, add `serde_json`.
//!
//! Run:
//!   rustc -O research_example.rs && ./research_example
//!   # from a source checkout (no installed binary):
//!   AEROTUI="bun run src/cli/index.ts" rustc -O examples/rust/research_example.rs -o /tmp/re && /tmp/re

use std::env;
use std::fs;
use std::process::Command;
use std::sync::mpsc;
use std::thread;
use std::time::Instant;

/// `aerotui` once installed; override with $AEROTUI for a checkout.
fn aerotui() -> Vec<String> {
    match env::var("AEROTUI") {
        Ok(v) if !v.trim().is_empty() => v.split_whitespace().map(String::from).collect(),
        _ => vec!["aerotui".to_string()],
    }
}

/// Spawn `aerotui <args> --json` and return stdout.
fn run(args: &[&str]) -> Result<String, String> {
    let base = aerotui();
    let out = Command::new(&base[0])
        .args(&base[1..])
        .args(args)
        .arg("--json")
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

// --- Minimal JSON scalar scanners (the response shape is fixed; not a real parser) ---
fn number(json: &str, key: &str) -> f64 {
    let pat = format!("\"{key}\":");
    json.find(&pat)
        .map(|i| {
            let rest = json[i + pat.len()..].trim_start();
            let end = rest
                .find(|c: char| !(c.is_ascii_digit() || "+-.eE".contains(c)))
                .unwrap_or(rest.len());
            rest[..end].parse().unwrap_or(0.0)
        })
        .unwrap_or(0.0)
}
fn string(json: &str, key: &str) -> String {
    let pat = format!("\"{key}\":");
    json.find(&pat)
        .and_then(|i| {
            // skip whitespace after the colon, then read the quoted value.
            let rest = json[i + pat.len()..].trim_start();
            let rest = rest.strip_prefix('"')?;
            rest.find('"').map(|e| rest[..e].to_string())
        })
        .unwrap_or_default()
}
fn count(json: &str, needle: &str) -> usize {
    json.matches(needle).count()
}

/// 1. Single-point data for a model.
fn single_analysis() -> Result<(), String> {
    let j = run(&["analyze", "NACA 2412", "-a", "5", "-r", "1e6"])?;
    let (cl, cd) = (number(&j, "CL"), number(&j, "CD"));
    println!(
        "NACA 2412 @ a=5, Re=1e6 -> CL={cl:.3} CD={cd:.4} L/D={:.1}  (source: {})",
        cl / cd,
        string(&j, "source"),
    );
    Ok(())
}

/// 2. A polar (alpha sweep), written to a JSON file.
fn polar_to_file(airfoil: &str, out: &str) -> Result<(), String> {
    // Negative option values must use `=` (--alpha-start=-4).
    let j = run(&[
        "polar", airfoil, "-r", "1e6",
        "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1",
    ])?;
    fs::write(out, &j).map_err(|e| e.to_string())?;
    // each polar point carries exactly one "CL" — count them.
    println!("{airfoil}: {} points -> {out}", count(&j, "\"CL\":"));
    Ok(())
}

/// 3. Explore airfoil x Reynolds combinations concurrently, with an estimate.
fn concurrent_sweep(airfoils: &[&str], reynolds: &[f64]) {
    let configs: Vec<(String, f64)> = airfoils
        .iter()
        .flat_map(|af| reynolds.iter().map(move |re| (af.to_string(), *re)))
        .collect();
    let workers = thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(configs.len());
    // analytical engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
    let est = configs.len() as f64 * 0.005 / workers as f64;
    println!("\nExploring {} configs on {workers} workers (~{est:.2}s est)…", configs.len());

    // round-robin the configs into `workers` chunks, one thread each.
    let mut chunks: Vec<Vec<(String, f64)>> = (0..workers).map(|_| Vec::new()).collect();
    for (i, c) in configs.into_iter().enumerate() {
        chunks[i % workers].push(c);
    }

    let t0 = Instant::now();
    let (tx, rx) = mpsc::channel();
    let handles: Vec<_> = chunks
        .into_iter()
        .map(|chunk| {
            let tx = tx.clone();
            thread::spawn(move || {
                for (af, re) in chunk {
                    if let Ok(j) = run(&["analyze", &af, "-a", "6", "-r", &format!("{re:e}")]) {
                        let cd = number(&j, "CD");
                        if cd != 0.0 {
                            let _ = tx.send((af, re, number(&j, "CL") / cd));
                        }
                    }
                }
            })
        })
        .collect();
    drop(tx);
    for h in handles {
        let _ = h.join();
    }
    let mut rows: Vec<(String, f64, f64)> = rx.iter().collect();
    rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
    println!("done in {:.2}s. Best L/D:", t0.elapsed().as_secs_f64());
    for (af, re, lod) in rows.iter().take(3) {
        println!("  {af:<12} Re={re:.0e}  L/D={lod:.1}");
    }
}

fn main() {
    let result = (|| -> Result<(), String> {
        single_analysis()?;
        // NACA airfoils are generated; named airfoils (clark-y, …) resolve from
        // the embedded database — mix them freely.
        polar_to_file("NACA 2412", "naca2412_polar.json")?;
        Ok(())
    })();
    if let Err(e) = result {
        eprintln!("error: {e}");
        eprintln!(
            "is `aerotui` installed? For a source checkout:\n  \
             AEROTUI='bun run src/cli/index.ts' ./research_example"
        );
        std::process::exit(1);
    }
    concurrent_sweep(&["NACA 0012", "NACA 2412", "clark-y", "NACA 4412"], &[5e5, 1e6, 3e6]);
}
