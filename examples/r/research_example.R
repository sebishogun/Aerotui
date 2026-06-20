#!/usr/bin/env Rscript
# AeroTUI — programmatic research example (R).
#
# Drives the AeroTUI CLI to:
#   1. get single-point data for a model,
#   2. generate a polar and write it to a file,
#   3. explore many configurations concurrently (with a work estimate).
#
# The only interface used is `aerotui <cmd> --json`, so this pattern ports to any
# language: spawn a subprocess, parse one JSON object. Needs the `jsonlite`
# package: install.packages("jsonlite").
#
# Run:
#   Rscript research_example.R
#   # from a source checkout (no installed binary):
#   AEROTUI="bun run src/cli/index.ts" Rscript examples/r/research_example.R

suppressMessages(library(jsonlite))
library(parallel)

# `aerotui` once installed; override with $AEROTUI for a checkout.
aerotui <- strsplit(trimws(Sys.getenv("AEROTUI", "aerotui")), "\\s+")[[1]]

# Spawn `aerotui <args> --json` and return stdout lines (system2 quotes args, so
# values with spaces like "NACA 2412" are passed as a single argument).
run_raw <- function(...) {
  args <- c(aerotui[-1], c(...), "--json")
  out <- system2(aerotui[1], args = args, stdout = TRUE, stderr = FALSE)
  status <- attr(out, "status")
  if (!is.null(status) && status != 0) stop(sprintf("aerotui exited with status %d", status))
  out
}

# Parse the JSON object from a command.
run <- function(...) fromJSON(paste(run_raw(...), collapse = "\n"))

# 1. Single-point data for a model.
single_analysis <- function() {
  r <- run("analyze", "NACA 2412", "-a", "5", "-r", "1e6")$result
  cat(sprintf(
    "NACA 2412 @ a=5, Re=1e6 -> CL=%.3f CD=%.4f L/D=%.1f  (source: %s)\n",
    r$CL, r$CD, r$CL / r$CD, r$source
  ))
}

# 2. A polar (alpha sweep), written to a JSON file.
polar_to_file <- function(airfoil, out) {
  # Negative option values must use `=` (--alpha-start=-4), otherwise the parser
  # reads the leading "-" as another flag.
  raw <- run_raw(
    "polar", airfoil, "-r", "1e6",
    "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1"
  )
  writeLines(raw, out) # persist the CLI's JSON verbatim
  data <- fromJSON(paste(raw, collapse = "\n"))
  cat(sprintf("%s: %d points -> %s\n", airfoil, nrow(data$polar$points), out))
}

# 3. Explore airfoil x Reynolds combinations concurrently, with an estimate.
concurrent_sweep <- function(airfoils, reynolds) {
  configs <- expand.grid(airfoil = airfoils, re = reynolds, stringsAsFactors = FALSE)
  # mclapply forks (POSIX only); on Windows mc.cores > 1 silently runs serially.
  workers <- min(nrow(configs), detectCores())
  # analytical engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
  est <- nrow(configs) * 0.005 / workers
  cat(sprintf("\nExploring %d configs on %d workers (~%.2fs est)...\n",
              nrow(configs), workers, est))

  t0 <- Sys.time()
  rows <- mclapply(seq_len(nrow(configs)), function(i) {
    af <- configs$airfoil[i]
    re <- configs$re[i]
    r <- tryCatch( # a config the engine can't handle shouldn't sink the sweep
      run("analyze", af, "-a", "6", "-r", format(re, scientific = FALSE))$result,
      error = function(e) NULL
    )
    if (is.null(r) || r$CD == 0) return(NULL)
    data.frame(airfoil = af, re = re, lod = r$CL / r$CD, stringsAsFactors = FALSE)
  }, mc.cores = workers)

  rows <- do.call(rbind, rows)
  rows <- rows[order(-rows$lod), ]
  cat(sprintf("done in %.2fs. Best L/D:\n", as.numeric(Sys.time() - t0, units = "secs")))
  for (i in seq_len(min(3, nrow(rows)))) {
    cat(sprintf("  %-12s Re=%.0e  L/D=%.1f\n", rows$airfoil[i], rows$re[i], rows$lod[i]))
  }
}

main <- function() {
  ok <- tryCatch({
    single_analysis()
    # NACA airfoils are generated; named airfoils (clark-y, …) resolve from the
    # embedded database — mix them freely.
    polar_to_file("NACA 2412", "naca2412_polar.json")
    concurrent_sweep(c("NACA 0012", "NACA 2412", "clark-y", "NACA 4412"), c(5e5, 1e6, 3e6))
    TRUE
  }, error = function(e) {
    message("error: ", conditionMessage(e))
    FALSE
  })
  if (!ok) {
    message("is `aerotui` installed? For a source checkout:\n",
            "  AEROTUI='bun run src/cli/index.ts' Rscript research_example.R")
    quit(status = 1)
  }
}

main()
