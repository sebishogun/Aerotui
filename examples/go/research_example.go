// AeroTUI — programmatic research example (Go).
//
// Drives the AeroTUI CLI to:
//  1. get single-point data for a model,
//  2. generate a polar and write it to a file,
//  3. explore many configurations concurrently (with a work estimate).
//
// The only interface used is `aerotui <cmd> --json`, so this pattern ports to any
// language: spawn a subprocess, parse one JSON object.
//
// Run:
//
//	go run research_example.go
//	# from a source checkout (no installed binary):
//	AEROTUI="bun run src/cli/index.ts" go run examples/go/research_example.go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// aerotuiCmd is `aerotui` once installed; override with $AEROTUI for a checkout.
func aerotuiCmd() []string {
	if v := strings.TrimSpace(os.Getenv("AEROTUI")); v != "" {
		return strings.Fields(v)
	}
	return []string{"aerotui"}
}

// run spawns `aerotui <args> --json` and returns stdout.
func run(args ...string) ([]byte, error) {
	base := aerotuiCmd()
	full := append(append([]string{}, base[1:]...), args...)
	full = append(full, "--json")
	cmd := exec.Command(base[0], full...)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("%w: %s", err, strings.TrimSpace(errb.String()))
	}
	return out.Bytes(), nil
}

type analyzeResp struct {
	Result struct {
		CL     float64 `json:"CL"`
		CD     float64 `json:"CD"`
		Source string  `json:"source"`
	} `json:"result"`
}

// singleAnalysis: 1. single-point data for a model.
func singleAnalysis() error {
	raw, err := run("analyze", "NACA 2412", "-a", "5", "-r", "1e6")
	if err != nil {
		return err
	}
	var r analyzeResp
	if err := json.Unmarshal(raw, &r); err != nil {
		return err
	}
	fmt.Printf("NACA 2412 @ a=5, Re=1e6 -> CL=%.3f CD=%.4f L/D=%.1f  (source: %s)\n",
		r.Result.CL, r.Result.CD, r.Result.CL/r.Result.CD, r.Result.Source)
	return nil
}

// polarToFile: 2. a polar (alpha sweep), written to a JSON file.
func polarToFile(airfoil, out string) error {
	// Negative option values must use `=` (--alpha-start=-4), otherwise the parser
	// reads the leading "-" as another flag.
	raw, err := run("polar", airfoil, "-r", "1e6",
		"--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1")
	if err != nil {
		return err
	}
	if err := os.WriteFile(out, raw, 0o644); err != nil {
		return err
	}
	var p struct {
		Polar struct {
			Points []json.RawMessage `json:"points"`
		} `json:"polar"`
	}
	_ = json.Unmarshal(raw, &p)
	fmt.Printf("%s: %d points -> %s\n", airfoil, len(p.Polar.Points), out)
	return nil
}

type row struct {
	airfoil string
	re      float64
	lod     float64
}

// concurrentSweep: 3. explore airfoil x Reynolds combinations concurrently.
func concurrentSweep(airfoils []string, reynolds []float64) {
	type config struct {
		airfoil string
		re      float64
	}
	var configs []config
	for _, af := range airfoils {
		for _, re := range reynolds {
			configs = append(configs, config{af, re})
		}
	}
	workers := min(runtime.NumCPU(), len(configs))
	// analytical engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
	est := float64(len(configs)) * 0.005 / float64(workers)
	fmt.Printf("\nExploring %d configs on %d workers (~%.2fs est)...\n",
		len(configs), workers, est)

	sem := make(chan struct{}, workers)
	var wg sync.WaitGroup
	var mu sync.Mutex
	var rows []row
	t0 := time.Now()
	for _, c := range configs {
		wg.Add(1)
		go func(c config) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			raw, err := run("analyze", c.airfoil, "-a", "6", "-r", fmt.Sprintf("%g", c.re))
			if err != nil {
				return // a config the engine can't handle shouldn't sink the sweep
			}
			var r analyzeResp
			if json.Unmarshal(raw, &r) != nil || r.Result.CD == 0 {
				return
			}
			mu.Lock()
			rows = append(rows, row{c.airfoil, c.re, r.Result.CL / r.Result.CD})
			mu.Unlock()
		}(c)
	}
	wg.Wait()
	sort.Slice(rows, func(i, j int) bool { return rows[i].lod > rows[j].lod })
	fmt.Printf("done in %.2fs. Best L/D:\n", time.Since(t0).Seconds())
	for i, r := range rows {
		if i >= 3 {
			break
		}
		fmt.Printf("  %-12s Re=%.0e  L/D=%.1f\n", r.airfoil, r.re, r.lod)
	}
}

func main() {
	if err := singleAnalysis(); err != nil {
		fail(err)
	}
	// NACA airfoils are generated; named airfoils (clark-y, …) resolve from the
	// embedded database — mix them freely.
	if err := polarToFile("NACA 2412", "naca2412_polar.json"); err != nil {
		fail(err)
	}
	concurrentSweep(
		[]string{"NACA 0012", "NACA 2412", "clark-y", "NACA 4412"},
		[]float64{5e5, 1e6, 3e6},
	)
}

func fail(err error) {
	fmt.Fprintf(os.Stderr, "error: %v\n", err)
	fmt.Fprintln(os.Stderr, "is `aerotui` installed? For a source checkout:\n"+
		"  AEROTUI='bun run src/cli/index.ts' go run research_example.go")
	os.Exit(1)
}
