# Real-terminal visual checks

During fixes, open the app on the user's current desktop workspace and drive
only the affected screens. Capture the changed state and the relevant interaction
or resize regression. Do not run visual checks for changes that do not affect
the UI, or repeat unaffected tabs after a focused check passes. Keep the app's
data isolated from the user's work and capture only its own window.

`focused-window.py` provides individual actions for this workflow. It opens a
compiled binary on the current workspace, creates private AeroTUI data/config/
vault/output paths, and prints a `state.json` path. It never changes workspace;
later actions stop if the user has moved elsewhere. The binary hash and actual
terminal grid are retained with screenshots. Keep only one capture active.

```sh
python3 scripts/e2e/focused-window.py start /absolute/path/to/aerotui
python3 scripts/e2e/focused-window.py /tmp/aerotui-focused-EXAMPLE/state.json send ':setup su2'
python3 scripts/e2e/focused-window.py /tmp/aerotui-focused-EXAMPLE/state.json send $'\r'
python3 scripts/e2e/focused-window.py /tmp/aerotui-focused-EXAMPLE/state.json size 80 24
python3 scripts/e2e/focused-window.py /tmp/aerotui-focused-EXAMPLE/state.json shot setup-review
python3 scripts/e2e/focused-window.py /tmp/aerotui-focused-EXAMPLE/state.json close
```

A fresh profile now opens the exercise chooser. Capture it when onboarding is
in scope; otherwise press Escape once before following a base-tab scenario.
`:start` reopens its offline instructions. Do not assume a fresh launch has
already dismissed onboarding.

Use the actual state path printed by `start`. `text` reads the current terminal,
`wait TEXT` waits up to 30 seconds for a state, and `close` closes only that owned
window. Close every owned test window immediately when the test ends, including
failure paths; put this cleanup in `finally` or a shell trap when scripting.
Verify the tested app PID has exited. Do not leave a window open for review or
reopen one the user closed. Background solver studies have separate process
ownership and are not terminal test windows.

`send` takes literal text/control characters; keep Escape separate from
the next key. Images retain the terminal/compositor's actual rendering. Inspect
them before recording acceptance; the helper does not judge their appearance.

The maintained `readme-shots.sh` harness is available for an explicitly scoped
full presentation check. It drives AeroTUI in Kitty on Hyprland, captures the
owned window with Grim, and restores the original workspace afterward. Its
existing full-matrix mode uses workspace 5; it is not the routine command for
each fix. It uses an isolated app home, vault, output folder and temporary
directory. Do not run two captures at the same time.

```sh
bash scripts/e2e/readme-shots.sh --plan-layout
bash scripts/e2e/readme-shots.sh --check-layout
timeout 360s bash scripts/e2e/readme-shots.sh --layout
```

For a release executable, run `bun run build`, then use `--layout-compiled`
instead of `--layout`. It runs outside the source working directory, drives the same matrix and records the executable's
SHA-256 alongside the screenshots. Separately,
`python3 scripts/ci/smoke-compiled-tui.py ./aerotui` checks startup, restored
airfoil, CFD/Help navigation and clean quit in an isolated POSIX PTY without
installed tools or a source working directory. CI runs that check; it does not
replace screenshot inspection, solver acceptance or the native platform matrix.

Layout mode produces 84 screenshots and visits all eight current tabs (`4` VSP, `5` CFD, `6` Vault, `7` Chat,
`8` Git), verifies the active tab in the status bar, changes CFD alpha from 5 to
5.5 degrees and restores it, navigates to the last CFD setting, and opens/closes
help, the CFD guide and commands. It pages the VSP status details and, when components are missing, opens the
installer choices and returns to status without starting installation. When
geometry creation is available, it also opens the geometry choices and returns
to status without creating a model. These navigation checks do not qualify the
installer or geometry screens visually; retain any layout findings separately.
Chat captures include the paged Main view, the end of the agent guide and the
provider section. Setup paging is exercised when no provider is configured; a
local provider may already be running, in which case the log records that the
setup check was unavailable. No chat message, agent launch or installation is
started.
It pages to the bottom of Help using PgDn and
checks that changing section returns its content to the top. It verifies the
actual terminal grid after resizing to 160×50, 120×40, 100×30 and 80×24. Layout mode uses a smaller font so the
160×50 case fits a 1080p desktop. Learn captures open the steady-flight reader,
its bundled NASA force diagram and rendered force-balance equation, then return
to CFD. Inspect the PNGs to confirm the actual image pixels are present; terminal
text alone cannot establish that an image decoded or rendered correctly.

Each run prints a unique `scripts/e2e/out/layout-…` directory containing PNGs,
plain terminal text, capture dimensions, the starting commit and working-tree
summary (including staged changes), Git status, app stderr and a capture status. Failures retain the last screenshot
and diagnostics. These generated files are ignored by Git. Layout mode does not
run CFD solvers or update the README screenshots.

A successful script run only proves the captures and scripted interactions
completed. Open the PNGs and inspect labels, values, borders, focus indicators,
graphics, scrolling and overlays. Record the review and any new tickets in
`docs/roadmap/RELEASE_EXECUTION.md`. For UI changes, retain before/after captures
and repeat the relevant rendered interaction tests. A screenshot of a loading
screen is not evidence that a solver or analysis worked.

The existing publication modes remain available: `--plan`, `--plan-3d`,
`--check`, `--3d`, and the full capture with no arguments. They exercise real
analysis/VSP/CFD workflows and publish validated images into
`docs/assets/screenshots`; read their prerequisites and scenario before running.

Older helpers (`render-capture.sh`, `cfd-render-diag.sh`,
`guide-cfd-verify.sh`, `smoke-test.sh`, `tab-order-verify.sh`) are historical
scenario references. Several have stale tab numbers, obsolete compositor
commands and shared app paths. Port any needed scenarios into the isolated
harness before using them for release evidence; #338 tracks that work.
