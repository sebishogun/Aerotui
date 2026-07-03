# Testing & Development Gaps — July 2026 Audit

Snapshot after the improvement-goals round (PRs #221–#229, suite at 955 tests).
Numbers from `bun test --coverage`. Zero `TODO`/`FIXME` markers exist in the
codebase, so this document is the debt tracker — keep it honest: strike items
when closed, date new ones.

## What CI currently proves — and what it never touches

The full gate runs typecheck, biome, `bun test`, and a standalone-binary build.
It **never** exercises:

- the real `xfoil` binary (parsers are golden-tested against captured output,
  but session driving, retries, and temp-file lifecycle are not),
- the NeuralFoil Python bridge, OpenVSP python API, OpenFOAM, ParaView, CalculiX,
- any actual terminal rendering (kitty/sixel bytes, PTY interaction),
- the 20 ad-hoc `scripts/e2e/*.sh` verifications (manual, hijack a Hyprland
  workspace — see `scripts/e2e/`).

Everything binary-adjacent is therefore verified only by hand at PR time.
That is the single biggest structural gap.

## Tier 1 — high-value unit gaps (pure logic, cheap to test now)

| Area | Coverage | Why it matters | Suggested approach |
|------|----------|----------------|--------------------|
| `src/analysis/index.ts` (AnalysisService) | 23% lines | THE engine-selection/auto-fallback logic (NeuralFoil → analytical degradation, XFOIL availability). A regression silently changes which engine answers every query. | Inject fake engines; table-drive `auto` selection, fallback on bridge-down, `source` tagging. |
| `src/tui/stores/appStore.ts` | 17% lines, 127 exported actions | The app's entire state spine. The new `BLOCKING_OVERLAYS` / `topOverlayScope()` predicates (PR #225) landed **without their own unit tests** — priority-order bugs would ship silently. | Plain function tests: each action's state transition; overlay-stack priority matrix. |
| `src/cli/index.ts` dispatch (~2,000 lines) | thin (only `standalone.test.ts` exists) | Arg-parsing regressions reach users directly — the `vsp export` doc mismatch proved this class of bug happens. | Table-driven `argv → dispatched command + parsed options` tests with mocked services; assert help text names every real command. |
| XFOIL wrapper session layer (`wrapper.ts` 4.6%, `pool.ts` 5.7%, `persistent-wrapper.ts` 5.4%) | | Parser extraction (PR #229) covered output *reading*; command-sequence *building* (INIT/retry/PACC recovery), pool scheduling, and the persistent session state machine remain dark. The golden-fixture pattern is proven — extend it. | Extract command builders as pure functions (vpar.test.ts already does this for VPAR); fake-subprocess the pool. |
| `src/analysis/neuralfoil/python-bridge.ts` | 14% | Protocol framing/handshake parsing is extractable pure logic; a bridge-protocol drift currently fails only at runtime. | Same extract-and-golden pattern as the XFOIL parsers. |

## Tier 2 — integration layer (needs binaries; decide a home for it)

`integrations/openvsp/service.ts` (5%), `installer.ts` (5%), `fea.ts` (18%),
`openfoam/service.ts` (44%), `ai-cli/context.ts` (11%).

**Decision (2026-07-03): strategy 1 implemented** — `.github/workflows/
nightly-integration.yml` runs the live suite (`src/__tests__/integration/`)
nightly + on demand in the same self-hosted docker container pattern as ci.yml,
with xfoil installed via apt and REQUIRE_XFOIL=1 so a missing binary fails
loudly instead of skipping. The suite self-skips in the ordinary PR gate.
Writing it immediately paid off: the live run exposed (and we fixed) the
`aerotui inviscid` CL = NaN bug — xfoil 6.99 under piped stdin never prints the
inviscid result block, so the point is now accumulated via PACC and read from
the PLIS table. Extension path (NeuralFoil pip, CalculiX, OpenVSP wheel) is
documented in the workflow header.

The original options, for the record:

1. **Nightly integration workflow** on the self-hosted runner with `xfoil`,
   `python-openvsp`, OpenFOAM and `ccx` baked into the docker image; runs a
   tagged `*.integration.test.ts` suite (real binaries, no display). Keeps the
   PR gate fast; catches binary drift within a day.
2. **Pre-release checklist**: run `scripts/e2e/parity-full.sh` + `fea-verify.sh`
   + a new `analysis-verify.sh` manually before tagging. Cheaper, human-gated,
   already close to current practice — formalize it in the release workflow doc.

Either way: the vspscript/`.inp` deck generation inside `fea.ts` is pure string
building and can be golden-tested in the normal suite today, without binaries.

## Tier 3 — rendering layer (mostly extract-and-test)

| Area | Coverage | Note |
|------|----------|------|
| `visualization/gpu-renderer.ts` | **0.56%** | WebGPU needs a device, but the matrix/projection/viridis helpers inside are pure — extract and unit-test them; keep the device shell thin (same recipe as the XFOIL parsers). |
| `airfoil-renderer.ts` 6.6% · `graphics-airfoil-renderer.ts` 11% · `sixel-airfoil-renderer.ts` 11% · `xfoil-graphics.ts` 12% | | Kitty/sixel encoders are deterministic byte generators — golden-hash a small fixed-size render per protocol. Would have caught past dual-protocol regressions mechanically instead of via PNG-sweep eyeballs. |
| `terminal-graphics-detect.ts` | 17% | Pure env-var/DA1-response matrix — table-driven test is an afternoon. |
| Diagram pixel regressions | n/a | `learn-diagrams.test.ts` asserts renders are non-empty with ink; it does not pin *appearance*. Consider hashing each diagram at a fixed size so arrowhead/geometry regressions (the 2.7-rad barb bug) fail a test instead of a human review. |

## Tier 4 — data & small utilities

- **SQLite layer**: `schema.ts` 11%, `repository.ts` 20%, `connection.ts` 39%,
  `chat-history-db.ts` 16%. `bun:sqlite` in-memory tests are nearly free; there
  are **no migration tests**, so a schema bump has no safety net.
- `data/airfoil-database.ts` 32% — search/normalization logic is pure.
- `learn/clipboard.ts` 8.6% — the OSC-52 encoder is a pure string transform.
- `learn/image-asset.ts` 24% — `scaleImage` edge cases (1-px, extreme aspect).
- `config/theme.ts` 32% — theme resolution/fallback paths.
- MCP: `tools-registry.test.ts` covers registration in both lazy/legacy modes
  (the dual-mode gotcha) but no tool *handler* behavior; handlers delegate to
  services, so cover them alongside Tier 1's AnalysisService work.

## Development gaps (not test coverage)

1. **Keyboard-scope migration unfinished** (intentional, PR #225): CommandMode,
   TutorialOverlay, VimInput, StatusBar, ChatTab, InverseDesignMode,
   OptimizationPanel and the MCP views still hand-roll partial guard sets.
   Migrate opportunistically when touched; until then they can drift.
2. **No coverage ratchet**: CI computes nothing coverage-related; a PR can
   zero-out tests unnoticed. Add a floor (even a crude lines-% threshold on the
   worst offenders) or a ratchet script.
3. **No headless TUI harness**: every reader/tab interaction is verified by a
   human at a real terminal (or the workspace-hijacking e2e scripts). Worth a
   spike: OpenTUI against a PTY (`node-pty` / `script(1)`) in docker, sending
   keys and asserting on the frame buffer — would make tab-order, overlay-guard
   and focus-model regressions CI-visible for the first time.
4. **Setup module's `git clone` URL 404s anonymously** while the repo is
   private — students cannot follow the install instructions. Either make the
   repo public, or reword Setup to hand out a release-binary path.
5. **Untracked debt convention**: the codebase carries zero TODO markers, which
   reads clean but hides intent. Convention going forward: durable gaps land in
   this file; transient ones as `// TODO(name):` with an issue reference.

## Progress (2026-07-03, PRs #231–#235)

Closed: appStore actions + overlay-stack predicates (#231) · AnalysisService
engine selection pinned + default engine documented in CLI help/CLAUDE.md/Learn
(#232) · CLI argv dispatch (#233) · terminal-detection matrix, kitty/sixel
positioned-encoder contracts, OSC-52, scaleImage (#234) · SQLite repository
against a temp-dir store (new AEROTUI_DB_DIR override) + XFOIL command-builder
scripts incl. the outward anchor sweep (#235). Suite: 955 → 1014.

Still open: the Tier-2 integration-strategy decision, gpu-renderer helper
extraction, diagram pixel hashes, migration tests, coverage ratchet, headless
TUI harness, remaining keyboard-scope migrations, the Setup clone URL.

## Architecture round (2026-07-03, single revertable PR)

Closed: core/polar layering inversion (engine routing → `analysis/router.ts`,
core is pure again; chat-history → `data/`) · CLI registry
(`src/cli/registry.ts` generates --help's Commands section; two-way sync test
vs the dispatch chain — creating it immediately surfaced FIVE shipped-but-
undocumented commands: stall, foam, foampolar, neuralfoil, wireframe) ·
session persistence (`~/.aerotui/session.json`: last tab + airfoil + analysis
settings restored; first run preselects NACA 2412; auto single-point on
selection so results are never empty) · status-bar engine chip (configured
engine → honest source of the last result) · VSP lands on the wireframe when a
session model exists · persistent XFOIL session got the same headless PLOP G
guard as the batch wrapper · DesignTab split step 1 (1,100 pure lines →
design-helpers.ts; 3,392 → 2,306).

Assessed-and-already-fine (review items that turned out stale): CFD defaults
to surface+p after a run and volume on `:foam` load; Vault lists newest-first;
Design draws the dim original overlay by default with the cursor on TFAC;
Chat shows full provider-setup instructions when unconfigured.

New follow-ups: PersistentXfoilSession.loadAirfoil throws "Airfoil has no
coordinate data" for generated airfoils (pre-existing — reproduced on
unmodified main; exportAirfoilDat works directly, so the session corrupts the
object en route) · VSPTab/ChatTab splits (recipe proven twice now) · full
per-command CLI handler migration onto the registry.

## Suggested order of attack

1. appStore actions + overlay-stack predicates (protects everything interactive).
2. AnalysisService engine selection (protects every number shown).
3. CLI dispatch table tests (protects the headless interface).
4. XFOIL command-builder extraction + pool fake-subprocess tests.
5. Pick and implement the Tier-2 integration strategy.
6. Rendering extract-and-test + diagram pixel hashes.
7. SQLite in-memory + migration tests; then the small utilities.
