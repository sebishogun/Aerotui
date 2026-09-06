/**
 * CFD tab — high-fidelity OpenFOAM steady RANS (kOmegaSST) for NACA 0012.
 *
 * The "terminal as viewer": pressing `r` suspends the TUI and runs the solve in
 * the real terminal so you watch the residuals + iteration count stream live
 * (the hunk/OpenVSP-install pattern), then resumes and shows the converged
 * Cl/Cd/Cm + a CL-convergence sparkline. Phase 1 is NACA 0012; arbitrary airfoils
 * are next.
 */
import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	useRenderer,
	useTerminalDimensions,
} from "@opentui/solid";
import { For, Show, batch, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { unwrap } from "solid-js/store";
import {
	type FoamResult,
	type OpenFOAMStatus,
	type SurfaceField,
	type TurbulenceModel,
	TURBULENCE_MODELS,
	detectOpenFOAMAsync,
	resetOpenFOAMCache,
	extractSurfaceField,
	extractStreamlines,
	extractVelocityGlyphs,
	extractVolumeField,
	openInParaView,
	runAirfoilCFD,
	runAirfoilPolarCFD,
} from "../../integrations/openfoam/service";
import { detectOpenFoamInstallGuide } from "../../integrations/openfoam/install-guide";
import type { VizMesh } from "../../integrations/openfoam/field-viz";
import { createAirfoil } from "../../core/airfoil";
import { distributeAlphas } from "../../core/alpha-distribution";
import { renderSparkline } from "../../visualization/ascii-charts";
import { computeBounds } from "../../visualization/gpu-renderer";
import { type SceneLayer, KittySceneImage } from "../components/KittySceneImage";
import {
	type LoadedFoamCase,
	beginCfdRun,
	cfdRunning as running,
	loadedFoamCase,
	// Persisted across tab switches (the tab is recreated on switch).
	cfdResult as result,
	cfdResultProvenance as resultProvenance,
	setCfdSolvedResult,
	cfdAlpha as alpha,
	setCfdAlpha as setAlpha,
	cfdIterations as iterations,
	setCfdIterations as setIterations,
	cfdSpeed as speed,
	setCfdSpeed as setSpeed,
	cfdTurbModel as turbModel,
	setCfdTurbModel as setTurbModel,
	cfdTurbIntensity as turbIntensity,
	setCfdTurbIntensity as setTurbIntensity,
	cfdPolarPoints as polarPoints,
	setCfdPolarPoints as setPolarPoints,
	cfdSchemeOrder as schemeOrder,
	setCfdSchemeOrder as setSchemeOrder,
	cfdRelaxU as relaxU,
	setCfdRelaxU as setRelaxU,
	cfdRelaxP as relaxP,
	setCfdRelaxP as setRelaxP,
	cfdResidualTarget as residual,
	setCfdResidualTarget as setResidual,
	finishCfdRun,
} from "../stores/cfdViewerStore";
import {
	addPolarToComparison,
	isAnyOverlayOpen,
	isPanelEngaged,
	openAlphaDist,
	saveOpenfoamPolarToVault,
	selectAirfoil,
	setReynolds,
	setStatusMessage,
	state,
} from "../stores/appStore";
import type { AeroResult, Airfoil, Polar } from "../../core/types";
import {
	CFD_PRESETS,
	type CfdPreset,
	verifyAgainstPreset,
} from "../../integrations/openfoam/cfd-presets";
import { createDragRotate } from "../utils/drag-rotate";

/** viridis-ish colormap matching the GPU shader's 3-stop ramp, for the legend bar. */
function viridisHex(t: number): string {
	const x = Math.max(0, Math.min(1, t));
	const c0 = [0.27, 0.0, 0.33];
	const c1 = [0.13, 0.57, 0.55];
	const c2 = [0.99, 0.91, 0.14];
	const mix = (a: number[], b: number[], u: number) => a.map((v, i) => v + (b[i] - v) * u);
	const c = x < 0.5 ? mix(c0, c1, x * 2) : mix(c1, c2, (x - 0.5) * 2);
	return `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
}
const COLORBAR_N = 22;
/** Which scalar colours the field view, and its display units. */
const FIELDS = ["p", "U", "Ma"] as const;
const FIELD_UNITS: Record<string, string> = { p: "Pa", U: "m/s", Ma: "" };

export function CfdTab() {
	const renderer = useRenderer();
	const dims = useTerminalDimensions();
	const [status, setStatus] = createSignal<OpenFOAMStatus | null>(null);
	// Detecting OpenFOAM cold-spawns two bash shells (~2.5 s); do it async so the
	// tab paints a loading screen instead of freezing, then clears when done.
	const [detecting, setDetecting] = createSignal(true);
	// Platform-specific install steps, shown when no OpenFOAM is detected.
	const installGuide = detectOpenFoamInstallGuide();
	// CFD case setup the user can drive (the "what's happening" knobs): freestream
	// speed (→ Mach), turbulence model, inlet turbulence intensity. j/k selects a
	// condition in the browser panel, h/l adjusts it.
	const [selectedControl, setSelectedControl] = createSignal(0);
	const round1 = (n: number) => Math.round(n * 10) / 10;
	// Adaptive step for the polar-point count: fine (±1) at the low end where it
	// matters (3→4→5), then coarser so 120+ is a few keypresses, not a hundred.
	const polarPointStep = (n: number) => (n < 20 ? 1 : n < 100 ? 10 : 25);
	const TURB_MODELS: TurbulenceModel[] = TURBULENCE_MODELS;
	// Each condition: label, current value, and how h/l adjusts it.
	const RESIDUAL_STEPS = [0, 1e-3, 1e-4, 1e-5, 1e-6];

	// Validation presets — canonical cases students can load and verify against
	// published reference data. Cycling applies it (airfoil + Re + α); after a run
	// the results panel shows expected-vs-actual + PASS/FAIL.
	const [presetIdx, setPresetIdx] = createSignal(0);
	// Bumped when the field box reflows so KittySceneImage re-measures + repaints
	// (the responsive-graphics rule — this view was the only one missing it).
	const [layoutTick, setLayoutTick] = createSignal(0);
	const [appliedPreset, setAppliedPreset] = createSignal<CfdPreset | null>(null);
	const applyPreset = (p: CfdPreset): void => {
		selectAirfoil(createAirfoil(p.airfoil));
		setReynolds(p.re);
		setAlpha(p.alpha);
		setAppliedPreset(p);
		setStatusMessage(`Loaded "${p.name}" — press r to run and verify vs ${p.source}`);
	};
	const cyclePreset = (d: number): void => {
		// The first h/l LOADS the currently-shown preset (so the conditions below
		// match it); subsequent presses cycle through the catalogue and load each.
		if (appliedPreset() === null) {
			applyPreset(CFD_PRESETS[presetIdx()]);
			return;
		}
		const n = CFD_PRESETS.length;
		const next = (presetIdx() + d + n) % n;
		setPresetIdx(next);
		applyPreset(CFD_PRESETS[next]);
	};

	const controls = [
		{
			label: "preset",
			value: () => `${presetIdx() + 1}/${CFD_PRESETS.length}: ${CFD_PRESETS[presetIdx()].name}`,
			dec: () => cyclePreset(-1),
			inc: () => cyclePreset(1),
		},
		{
			label: "alpha",
			value: () => `${alpha()}°`,
			dec: () => setAlpha((a) => round1(a - 0.5)),
			inc: () => setAlpha((a) => round1(a + 0.5)),
		},
		{
			// This tutorial UI sends the Mach 0 request sentinel; speed
			// sets both Re and the tutorial's actual low Mach number.
			label: "freestream",
			value: () => `${speed()} m/s · request M 0`,
			dec: () => setSpeed((s) => Math.max(10, s - 5)),
			inc: () => setSpeed((s) => Math.min(280, s + 5)),
		},
		{
			label: "turbulence",
			value: () => turbModel(),
			dec: () =>
				setTurbModel(
					(m) => TURB_MODELS[(TURB_MODELS.indexOf(m) + TURB_MODELS.length - 1) % TURB_MODELS.length],
				),
			inc: () =>
				setTurbModel((m) => TURB_MODELS[(TURB_MODELS.indexOf(m) + 1) % TURB_MODELS.length]),
		},
		{
			label: "turb intensity",
			value: () => (turbModel() === "laminar" ? "— (laminar)" : `${turbIntensity()}%`),
			dec: () => setTurbIntensity((t) => round1(Math.max(0.1, t - 0.5))),
			inc: () => setTurbIntensity((t) => round1(Math.min(20, t + 0.5))),
		},
		{
			label: "iterations",
			value: () => `${iterations()}`,
			dec: () => setIterations((n) => Math.max(200, n - 500)),
			inc: () => setIterations((n) => Math.min(10000, n + 500)),
		},
		{
			// The time↔coverage knob for the `p` alpha-sweep polar. Each point is
			// a full RANS solve (minutes), so more points = a smoother curve for
			// proportionally more wall-clock. No small cap — you can go to 120+ to
			// resolve a weirdly-shaped region (a stall bucket, a laminar bubble);
			// the step accelerates so getting there isn't 100 keypresses, while
			// keeping ±1 fine control at the low end. Floor 2, ceiling 999 (a
			// 999-point RANS sweep is ~days — the label warns; the choice is yours).
			label: "polar points",
			value: () => `${polarPoints()} (~${polarPoints()}× solve time)`,
			dec: () => setPolarPoints((n) => Math.max(2, n - polarPointStep(n))),
			inc: () => setPolarPoints((n) => Math.min(999, n + polarPointStep(n))),
		},
		{
			label: "turb scheme",
			value: () => (schemeOrder() === "second" ? "2nd (linearUpwind)" : "1st (upwind)"),
			dec: () => setSchemeOrder((o) => (o === "second" ? "first" : "second")),
			inc: () => setSchemeOrder((o) => (o === "second" ? "first" : "second")),
		},
		{
			label: "relax U/turb",
			value: () => relaxU().toFixed(2),
			dec: () => setRelaxU((v) => Math.max(0.1, Math.round((v - 0.05) * 100) / 100)),
			inc: () => setRelaxU((v) => Math.min(0.95, Math.round((v + 0.05) * 100) / 100)),
		},
		{
			label: "relax p",
			value: () => relaxP().toFixed(2),
			dec: () => setRelaxP((v) => Math.max(0.05, Math.round((v - 0.05) * 100) / 100)),
			inc: () => setRelaxP((v) => Math.min(0.9, Math.round((v + 0.05) * 100) / 100)),
		},
		{
			label: "stop residual",
			value: () => (residual() === 0 ? "case default" : residual().toExponential(0)),
			dec: () =>
				setResidual((v) => {
					const i = RESIDUAL_STEPS.indexOf(v);
					return RESIDUAL_STEPS[Math.max(0, i - 1)];
				}),
			inc: () =>
				setResidual((v) => {
					const i = RESIDUAL_STEPS.indexOf(v);
					return RESIDUAL_STEPS[Math.min(RESIDUAL_STEPS.length - 1, i + 1)];
				}),
		},
	];

	let conditionsScroll: ScrollBoxRenderable | undefined;
	let conditionsScrollTimer: ReturnType<typeof setTimeout> | undefined;
	const keepSelectedControlVisible = (): void => {
		if (conditionsScrollTimer) clearTimeout(conditionsScrollTimer);
		conditionsScrollTimer = setTimeout(() => {
			conditionsScroll?.scrollChildIntoView(`cfd-condition-${selectedControl()}`);
		}, 0);
	};
	createEffect(() => {
		selectedControl();
		dims();
		keepSelectedControlVisible();
	});
	onCleanup(() => {
		if (conditionsScrollTimer) clearTimeout(conditionsScrollTimer);
	});

	// In-terminal GPU field views — ParaView parity in the terminal. `f` cycles
	// none → surface (field ON the airfoil) → volume (the flow-plane contour AROUND
	// it) → none; Shift+F cycles which scalar colours it (p → U → Ma). The mesh is
	// (re)extracted whenever the mode/field/case changes — never on rotation.
	const [fieldMode, setFieldMode] = createSignal<"none" | "surface" | "volume">("none");
	const [fieldName, setFieldName] = createSignal<string>("p");
	const [activeField, setActiveField] = createSignal<SurfaceField | null>(null);
	const [fieldYaw, setFieldYaw] = createSignal(0.15);
	const [fieldPitch, setFieldPitch] = createSignal(-1.35);
	// Click-drag the field to spin it (mirrors the arrow keys; works on any
	// mouse-reporting terminal). The host box owns the cells; the painted image
	// floats above but doesn't intercept, so the drag still lands.
	const fieldDrag = createDragRotate(setFieldYaw, setFieldPitch);

	// Async detection (cached after the first run, so repeat visits are instant).
	const runDetect = () => {
		setDetecting(true);
		detectOpenFOAMAsync().then((s) => {
			batch(() => {
				setStatus(s);
				setDetecting(false);
			});
		});
	};
	// Re-detect after the user follows the install steps — drop the cache + re-probe.
	const recheck = () => {
		resetOpenFOAMCache();
		setStatusMessage("Re-checking for OpenFOAM…");
		runDetect();
	};

	onMount(runDetect);

	const re = () => state.analysisSettings.Re;
	const currentAirfoil = (): Airfoil => state.selectedAirfoil ?? createAirfoil("NACA 0012");
	const snapshotCurrentAirfoil = (): Airfoil => structuredClone(unwrap(currentAirfoil()));

	// The case being viewed: an externally-loaded one (`:foam <path>`) takes
	// precedence over AeroTUI's own last run, so the viewer works on ANY result.
	const viewerCaseDir = (): string | null =>
		loadedFoamCase()?.dir ?? result()?.caseDir ?? null;
	// Fields to cycle (Shift+F): the loaded case's discovered fields, else p/U/Ma.
	const availableFields = (): string[] => loadedFoamCase()?.fields ?? [...FIELDS];

	// (Re)extract the active mesh on mode/field/case change — async + race-guarded
	// so a slow extract can't clobber a newer one. Rotation doesn't read these.
	let extractToken = 0;
	createEffect(() => {
		const mode = fieldMode();
		const fn = fieldName();
		const cd = viewerCaseDir();
		const token = ++extractToken;
		if (mode === "none" || !cd) {
			setActiveField(null);
			return;
		}
		setActiveField(null); // loading fallback while it extracts
		const job =
			mode === "surface" ? extractSurfaceField(cd, fn) : extractVolumeField(cd, fn);
		job
			.then((f) => {
				if (token === extractToken) setActiveField(f);
			})
			.catch(() => {
				if (token === extractToken) setActiveField(null);
			});
	});

	// Vector-glyph overlay (the flow field, ParaView's Glyph filter): an in-plane
	// arrow at each grid sample. Only meaningful over the volume/flow view; lazily
	// extracted + cached, drawn solid-white over the field with a shared camera.
	const [glyphMesh, setGlyphMesh] = createSignal<VizMesh | null>(null);
	const [showGlyphs, setShowGlyphs] = createSignal(false);
	// Shared camera framing so overlays line up exactly with the field below.
	const fieldBounds = createMemo(() => {
		const f = activeField();
		return f ? computeBounds(f.positions) : null;
	});

	// The composited scene: the field (base), then streamlines, then glyphs on top.
	// Overlays only apply to the volume/flow view. One image → kitty OR sixel.
	const sceneLayers = (): SceneLayer[] => {
		const f = activeField();
		if (!f) return [];
		const layers: SceneLayer[] = [{ mesh: f }];
		if (fieldMode() === "volume") {
			const s = streamMesh();
			if (showStreams() && s) layers.push({ mesh: { positions: s.positions, scalars: s.scalars } });
			const g = glyphMesh();
			if (showGlyphs() && g) layers.push({ mesh: { positions: g.positions }, color: [0.95, 0.97, 1] });
		}
		return layers;
	};
	createEffect(() => {
		if (!showGlyphs() || glyphMesh()) return;
		const cd = viewerCaseDir();
		if (!cd) return;
		extractVelocityGlyphs(cd)
			.then(setGlyphMesh)
			.catch(() => setGlyphMesh(null));
	});

	// Streamline overlay (ParaView's StreamTracer): inlet-rake traces coloured by
	// speed. Same lazy-extract + shared-camera overlay pattern as the glyphs.
	const [streamMesh, setStreamMesh] = createSignal<VizMesh | null>(null);
	const [showStreams, setShowStreams] = createSignal(false);
	createEffect(() => {
		if (!showStreams() || streamMesh()) return;
		const cd = viewerCaseDir();
		if (!cd) return;
		extractStreamlines(cd)
			.then(setStreamMesh)
			.catch(() => setStreamMesh(null));
	});

	// Loading an external case (`:foam`) → jump straight to its flow-field view,
	// dropping any cached overlays from the previous case.
	createEffect(() => {
		const c = loadedFoamCase();
		if (!c) return;
		batch(() => {
			setFieldName(c.fields.includes("p") ? "p" : c.fields[0]);
			setFieldMode("volume");
			setFieldYaw(0);
			setFieldPitch(-1.5708);
			setGlyphMesh(null);
			setStreamMesh(null);
		});
	});

	// `f` cycles the view (none → surface → volume), setting the camera per mode.
	const cycleField = () => {
		if (!viewerCaseDir()) {
			setStatusMessage("Run a solve (r) or load a case (:foam <path>) first");
			return;
		}
		const next =
			fieldMode() === "none" ? "surface" : fieldMode() === "surface" ? "volume" : "none";
		setFieldMode(next);
		if (next === "surface") {
			setFieldYaw(0.15);
			setFieldPitch(-1.35);
			setStatusMessage("Surface field — engage main + arrows rotate · Shift+F: field · f: flow");
		} else if (next === "volume") {
			setFieldYaw(0);
			setFieldPitch(-1.5708);
			setStatusMessage("Flow-plane field — engage main + arrows rotate · Shift+F: field · f: hide");
		} else {
			setStatusMessage("Field view hidden");
		}
	};

	// Shift+F cycles which scalar colours the view through the case's fields.
	const cycleColorField = () => {
		if (fieldMode() === "none") return;
		const fields = availableFields();
		const i = fields.indexOf(fieldName());
		const next = fields[(i + 1) % fields.length] ?? fields[0];
		setFieldName(next);
		setStatusMessage(`Colouring by ${next}${FIELD_UNITS[next] ? ` (${FIELD_UNITS[next]})` : ""}`);
	};

	// Decimal places scaled to the field's magnitude (p ~1e5 → 0, U ~75 → 1, Ma → 3).
	const fieldDp = (): number => {
		const r = activeField()?.range;
		if (!r) return 2;
		const m = Math.max(Math.abs(r[0]), Math.abs(r[1]));
		return m < 2 ? 3 : m < 20 ? 2 : m < 2000 ? 1 : 0;
	};

	// The airfoil to mesh: the selected one (its coords), or NACA 0012 (bundled mesh).
	const airfoilName = () => state.selectedAirfoil?.name ?? "NACA 0012";

	const run = async () => {
		if (running()) return;
		const controller = beginCfdRun();
		let suspended = false;
		// Claim the guard BEFORE the async detect — otherwise a second `r` during the
		// ~2.5s cold probe also passed this check, and both spawned a solve on the same
		// caseDir (the second setup's rm -rf then deleted the first solve mid-run).
		try {
			// Detection is async (~2.5s cold). Await a pending probe so the first `r`
			// runs once OpenFOAM is known instead of silently requiring a second press.
			let s = status();
			if (s == null) {
				setStatusMessage("Checking for OpenFOAM…");
				s = await detectOpenFOAMAsync();
				setStatus(s);
			}
			if (controller.signal.aborted) return;
			if (!s?.available) {
				recheck();
				return;
			}

			const provenance = {
				airfoil: snapshotCurrentAirfoil(),
				alpha: alpha(),
				Re: re(),
				speed: speed(),
				iterations: iterations(),
				turbulenceModel: turbModel(),
				turbulenceIntensity: turbIntensity(),
				turbSchemeOrder: schemeOrder(),
				relaxU: relaxU(),
				relaxP: relaxP(),
				residualTarget: residual(),
			};
			const isNaca0012 = provenance.airfoil.id === "naca-0012";
			setStatusMessage("Running OpenFOAM RANS — watch the terminal…");
			renderer.suspend();
			suspended = true;
			process.stdout.write("\x1b[2J\x1b[H");
			process.stdout.write(
				`OpenFOAM ${s.version} — ${provenance.airfoil.name} steady RANS (${provenance.turbulenceModel})\n` +
					`alpha = ${provenance.alpha}deg, Re = ${provenance.Re.toExponential(2)}, ${provenance.iterations} iterations\n` +
					`Watch it converge — Ctrl-C to cancel.\n\n`,
			);
			const solved = await runAirfoilCFD({
				alpha: provenance.alpha,
				reynolds: provenance.Re,
				iterations: provenance.iterations,
				freestreamSpeed: provenance.speed,
				turbulenceModel: provenance.turbulenceModel,
				turbulenceIntensity: provenance.turbulenceIntensity,
				turbSchemeOrder: provenance.turbSchemeOrder,
				relaxU: provenance.relaxU,
				relaxP: provenance.relaxP,
				residualTarget: provenance.residualTarget || undefined,
				airfoil:
					isNaca0012 || !provenance.airfoil.coordinates
						? undefined
						: {
								name: provenance.airfoil.name,
								coordinates: provenance.airfoil.coordinates,
							},
				onLog: (line) => {
					if (/^\[|Time = \d|ExecutionTime/.test(line)) process.stdout.write(`${line}\n`);
				},
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;

			// New case → auto-show the surface pressure at the profile angle. One
			// batch so the re-extract effect fires once for the final state.
			batch(() => {
				setCfdSolvedResult(solved, provenance);
				setFieldName("p");
				setFieldMode("surface");
				setFieldYaw(0.15);
				setFieldPitch(-1.35);
				setGlyphMesh(null);
				setStreamMesh(null);
			});
			setStatusMessage(
				`CFD done — CL=${solved.Cl.toFixed(3)} CD=${solved.Cd.toFixed(4)} L/D=${(solved.Cl / solved.Cd).toFixed(1)}`,
			);
		} catch (error) {
			setStatusMessage(
				controller.signal.aborted
					? "CFD run cancelled"
					: `CFD failed: ${error instanceof Error ? error.message : error}`,
			);
		} finally {
			if (finishCfdRun(controller) && suspended) {
				renderer.resume();
				setTimeout(() => renderer.emit("resize", renderer.width, renderer.height), 50);
			}
		}
	};

	// Alpha-sweep → a Polar that overlays on the XFOIL/NeuralFoil plots. Uses the
	// Analysis-settings alpha range + Re, so it lines up with the other engines.
	const runSweep = async () => {
		if (running()) return;
		const controller = beginCfdRun();
		let suspended = false;
		try {
			let s = status();
			if (s == null) {
				setStatusMessage("Checking for OpenFOAM…");
				s = await detectOpenFOAMAsync();
				setStatus(s);
			}
			if (controller.signal.aborted) return;
			if (!s?.available) {
				setStatusMessage("OpenFOAM not detected — install it (see openfoam.org)");
				return;
			}

			const cfg = state.analysisSettings;
			let alphas: number[];
			if (cfg.alphaSegments.length > 0) {
				// Piecewise point distribution (Shift+D editor) — density per region.
				alphas = distributeAlphas(cfg.alphaSegments);
			} else {
				// Uniform sweep, capped at the "polar points" budget (each point is a
				// full RANS solve — the time↔coverage knob).
				const maxPoints = Math.max(2, polarPoints());
				const span = cfg.alphaMax - cfg.alphaMin;
				let step = cfg.alphaStep;
				if (span > 0 && span / step + 1 > maxPoints) step = span / (maxPoints - 1);
				alphas = [];
				for (let value = cfg.alphaMin; value <= cfg.alphaMax + 1e-9; value += step) {
					alphas.push(Math.round(value * 100) / 100);
				}
			}
			const airfoil = snapshotCurrentAirfoil();
			const sweep = {
				Re: cfg.Re,
				alphaMin: cfg.alphaMin,
				alphaMax: cfg.alphaMax,
				alphaStep: cfg.alphaStep,
				iterations: iterations(),
				speed: speed(),
				turbulenceModel: turbModel(),
				turbulenceIntensity: turbIntensity(),
				turbSchemeOrder: schemeOrder(),
				relaxU: relaxU(),
				relaxP: relaxP(),
				residualTarget: residual(),
			};
			renderer.suspend();
			suspended = true;
			process.stdout.write("\x1b[2J\x1b[H");
			process.stdout.write(
				`OpenFOAM ${s.version} — ${airfoil.name} polar sweep\n` +
					`alpha ${sweep.alphaMin}..${sweep.alphaMax} step ${sweep.alphaStep} (${alphas.length} points), ` +
					`Re ${sweep.Re.toExponential(2)}, ${sweep.iterations} iters/pt\n` +
					`Each point is a full RANS solve — Ctrl-C to cancel.\n\n`,
			);
			const polar = await runAirfoilPolarCFD({
				alphas,
				reynolds: sweep.Re,
				iterations: sweep.iterations,
				freestreamSpeed: sweep.speed,
				turbulenceModel: sweep.turbulenceModel,
				turbulenceIntensity: sweep.turbulenceIntensity,
				turbSchemeOrder: sweep.turbSchemeOrder,
				relaxU: sweep.relaxU,
				relaxP: sweep.relaxP,
				residualTarget: sweep.residualTarget || undefined,
				airfoil,
				onPoint: (done, total, alpha, solved) =>
					process.stdout.write(
						`[${done}/${total}] alpha=${alpha}deg  CL=${solved.Cl.toFixed(3)}  CD=${solved.Cd.toFixed(4)}${solved.completed ? "" : "  (diverged — omitted)"}\n`,
					),
				signal: controller.signal,
			});
			// A cancelled sweep KEEPS the already-completed points (flagged
			// cancelled) — the in-flight point is omitted, nothing is discarded.
			const stats = polar.convergenceStats;
			const failed =
				stats && stats.failedAlphas.length > 0
					? `, ${stats.failedAlphas.length} diverged/failed`
					: "";
			if (polar.points.length > 0) {
				addPolarToComparison(polar);
				setStatusMessage(
					polar.cancelled
						? `OpenFOAM polar cancelled — kept ${polar.points.length} of ${stats?.totalPoints ?? alphas.length} completed points${failed}`
						: `OpenFOAM polar: ${polar.points.length} of ${stats?.totalPoints ?? alphas.length} points completed${failed} — see the Analysis tab plots`,
				);
			} else {
				setStatusMessage(
					polar.cancelled
						? "OpenFOAM polar cancelled before any point completed"
						: "Sweep produced no completed points",
				);
			}
		} catch (error) {
			setStatusMessage(
				controller.signal.aborted
					? "CFD sweep cancelled"
					: `Sweep failed: ${error instanceof Error ? error.message : error}`,
			);
		} finally {
			if (finishCfdRun(controller) && suspended) {
				renderer.resume();
				setTimeout(() => renderer.emit("resize", renderer.width, renderer.height), 50);
			}
		}
	};

	// Save the current CFD run to the vault as a one-point openfoam polar, so a
	// minutes-long solve can be kept + compared alongside XFOIL/NeuralFoil polars.
	const saveResult = () => {
		const r = result();
		const provenance = resultProvenance();
		if (!r || !provenance) {
			setStatusMessage("No CFD result to save — run one first (r).");
			return;
		}
		const point: AeroResult = {
			alpha: provenance.alpha,
			CL: r.Cl,
			CD: r.Cd,
			CM: r.Cm,
			Top_Xtr: 0,
			Bot_Xtr: 0,
			source: "openfoam",
			converged: r.convergence.state === "converged",
		};
		const polar: Polar = {
			airfoil: provenance.airfoil,
			Re: provenance.Re,
			// Preserve the request sentinel; actual tutorial Mach is metadata.
			Mach: 0,
			Ncrit: 9,
			points: [point],
			source: "openfoam",
			timestamp: new Date(),
		};
		void saveOpenfoamPolarToVault(
			polar,
			`CFD α=${provenance.alpha}° Re=${provenance.Re.toExponential(1)} CL=${r.Cl.toFixed(3)} CD=${r.Cd.toFixed(4)}`,
		);
	};

	useGuardedKeyboard("base", (key) => {
		if (state.activeTab !== "cfd") return;

		// `r` runs one point, `p` runs the alpha-sweep polar — tab-level shortcuts.
		if (key.name === "r" && !key.ctrl) {
			run();
			return;
		}
		if (key.name === "p" && !key.ctrl) {
			runSweep();
			return;
		}
		// Shift+D — the shared alpha point-distribution editor (place polar points
		// per region: fine near stall, coarse elsewhere).
		if ((key.name === "d" && key.shift) || key.name === "D") {
			openAlphaDist();
			return;
		}
		// `v` opens the viewed case in ParaView — OpenFOAM's built-in viewer.
		if (key.name === "v" && !key.ctrl) {
			const cd = viewerCaseDir();
			if (!cd) {
				setStatusMessage("Run a solve or load a case first, then v opens it in ParaView");
				return;
			}
			setStatusMessage("Checking ParaView…");
			void openInParaView(cd).then((res) => {
				setStatusMessage(res.ok ? "Opening the case in ParaView…" : `ParaView: ${res.error}`);
			}).catch((error: unknown) => {
				setStatusMessage(`ParaView: ${error instanceof Error ? error.message : String(error)}`);
			});
			return;
		}
		// `f` cycles the view (surface → flow field); Shift+F cycles the coloured field.
		if (key.name === "f" && !key.ctrl) {
			if (key.shift) cycleColorField();
			else cycleField();
			return;
		}
		// `g` glyphs, `s` streamlines — both overlay the flow view.
		if (key.name === "g" && !key.ctrl) {
			if (fieldMode() !== "volume") {
				setStatusMessage("Glyphs overlay the flow field — press f to the flow view first");
			} else {
				setShowGlyphs((v) => !v);
			}
			return;
		}
		// Shift+S saves the current run to the vault; lowercase s toggles streamlines.
		if (key.name === "s" && key.shift && !key.ctrl) {
			saveResult();
			return;
		}
		if (key.name === "s" && !key.ctrl) {
			if (fieldMode() !== "volume") {
				setStatusMessage("Streamlines overlay the flow field — press f to the flow view first");
			} else {
				setShowStreams((v) => !v);
			}
			return;
		}

		// With a field shown, engage the MAIN panel and arrows rotate it (the
		// model); otherwise engage the browser to tweak the conditions.
		if (fieldMode() !== "none" && activeField() && isPanelEngaged("main")) {
			switch (key.name) {
				case "h":
				case "left":
					setFieldYaw((y) => y - 0.15);
					break;
				case "l":
				case "right":
					setFieldYaw((y) => y + 0.15);
					break;
				case "k":
				case "up":
					setFieldPitch((p) => p - 0.12);
					break;
				case "j":
				case "down":
					setFieldPitch((p) => p + 0.12);
					break;
			}
			return;
		}

		// Condition tweaks need the panel engaged (the lazygit lock model). j/k pick
		// a condition, h/l adjust it.
		if (!isPanelEngaged("browser")) return;
		switch (key.name) {
			case "k":
			case "up":
				setSelectedControl((i) => (i + controls.length - 1) % controls.length);
				break;
			case "j":
			case "down":
				setSelectedControl((i) => (i + 1) % controls.length);
				break;
			case "l":
			case "right":
				controls[selectedControl()].inc();
				break;
			case "h":
			case "left":
				controls[selectedControl()].dec();
				break;
		}
	});

	const clSpark = createMemo(() => {
		const r = result();
		return r && r.history.length > 1
			? renderSparkline(
					r.history.map((h) => h.Cl),
					42,
				)
			: "";
	});
	const cdSpark = createMemo(() => {
		const r = result();
		return r && r.history.length > 1
			? renderSparkline(
					r.history.map((h) => h.Cd),
					42,
				)
			: "";
	});
	// Convergence quality: peak-to-peak spread of Cl/Cd over the last fifth of the
	// run, relative to the mean — small means the coefficients have settled.
	const convergence = createMemo(() => {
		const r = result();
		if (!r || r.history.length < 5) return null;
		const tail = r.history.slice(-Math.max(3, Math.floor(r.history.length / 5)));
		const spread = (vals: number[]) => {
			const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
			const pp = Math.max(...vals) - Math.min(...vals);
			return Math.abs(mean) > 1e-9 ? pp / Math.abs(mean) : pp;
		};
		return { cl: spread(tail.map((h) => h.Cl)), cd: spread(tail.map((h) => h.Cd)) };
	});

	return {
		browser: (
			<box flexDirection="column" padding={1} height="100%">
				<box flexDirection="column" flexShrink={0} paddingBottom={1}>
					<text fg="#00aaff" attributes={TextAttributes.BOLD}>OpenFOAM CFD</text>
					<text fg="#ffaa00">(in development)</text>
					<Show when={!detecting()} fallback={<text fg="#ffaa00">⏳ detecting…</text>}>
						<Show when={status()?.available} fallback={<text fg="#ff4444">✗ not detected</text>}>
							<text fg="#00ff88">✓ OpenFOAM {status()!.version}</text>
						</Show>
					</Show>
				</box>
				<scrollbox
					id="cfd-conditions-scroll"
					ref={(node: ScrollBoxRenderable) => { conditionsScroll = node; }}
					flexGrow={1}
					minHeight={0}
					scrollX={false}
					contentOptions={{ paddingRight: 1 }}
					onSizeChange={keepSelectedControlVisible}
				>
					<For each={controls}>
						{(control, index) => (
							<box id={`cfd-condition-${index()}`} flexDirection="column" flexShrink={0} paddingBottom={1}>
								<text height={1} fg={index() === selectedControl() ? "#00ff88" : "#888888"}>
									{index() === selectedControl() ? "› " : "  "}{control.label}
								</text>
								<box paddingLeft={2} flexShrink={0}>
									<text fg={index() === selectedControl() ? "#ffffff" : "#aaaaaa"}>{control.value()}</text>
								</box>
							</box>
						)}
					</For>
					<box flexDirection="column" flexShrink={0} paddingBottom={1}>
						<text fg="#888888">Re (from Analysis)</text>
						<text fg="#aaaaaa">{re().toExponential(1)}</text>
					</box>
					<Show when={loadedFoamCase()}>
						{(loaded: () => LoadedFoamCase) => (
							<box flexDirection="column" flexShrink={0} paddingBottom={1}>
								<text fg="#ffaa00">loaded case</text>
								<text fg="#888888">{loaded().label}</text>
								<text fg="#888888">{loaded().fields.length} fields · Shift+F cycles</text>
							</box>
						)}
					</Show>
					<text fg="#888888" flexShrink={0}>:foam &lt;path&gt; loads a case</text>
				</scrollbox>
				<box flexDirection="column" flexShrink={0} paddingTop={1}>
					<text fg="#888888">Enter edit · Esc back</text>
					<text fg="#888888">j/k choose · h/l adjust</text>
					<text fg={running() ? "#ffaa00" : "#00ff88"}>
						{running() ? "running…" : "r run · p polar"}
					</text>
				</box>
			</box>
		),
		main: (
			<box flexDirection="column" padding={1} height="100%">
				<Show
					when={!detecting()}
					fallback={
						<box
							flexGrow={1}
							flexDirection="column"
							justifyContent="center"
							alignItems="center"
						>
							<text fg="#00aaff" attributes={TextAttributes.BOLD}>
								⏳ Loading CFD…
							</text>
							<box height={1} />
							<text fg="#888888">Detecting your OpenFOAM install</text>
							<text fg="#666666">(first load only — this is cached afterwards)</text>
						</box>
					}
				>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					{loadedFoamCase()
						? `${loadedFoamCase()!.label} (loaded)`
						: `${airfoilName()} — steady RANS (kOmegaSST)`}
				</text>
				<box height={1} />
				<Show
					when={fieldMode() !== "none" && activeField()}
					fallback={
						<Show
							when={result()}
							fallback={
								<Show
									when={status()?.available}
									fallback={
										<box flexDirection="column">
											<text fg="#ff8800" attributes={TextAttributes.BOLD}>
												OpenFOAM not installed
											</text>
											<text fg="#888888">
												CFD needs OpenFOAM. Install for {installGuide.platform}:
											</text>
											<box height={1} />
											<For each={installGuide.steps}>
												{(s) => (
													<box flexDirection="column">
														<text fg="#aaaaaa">{s.label}</text>
														<Show when={s.cmd}>
															<text fg="#00d0ff">{"  "}{s.cmd}</text>
														</Show>
													</box>
												)}
											</For>
											<box height={1} />
											<Show when={installGuide.note}>
												<text fg="#666666">{installGuide.note}</text>
											</Show>
											<text fg="#4488ff">{installGuide.url}</text>
											<box height={1} />
											<text fg="#555555">Press r to re-check after installing.</text>
										</box>
									}
								>
									<box flexDirection="column">
										<text fg="#888888">
											Press r to run a CFD solve (~1–2 min for 2000 iterations).
										</text>
										<text fg="#888888">
											The live solver log streams in the terminal while it converges.
										</text>
										<box height={1} />
										<text fg="#666666">
											Higher fidelity than XFOIL/NeuralFoil — resolves separation and
											stall, at minutes per point instead of milliseconds.
										</text>
									</box>
								</Show>
							}
						>
							{(r: () => FoamResult) => (
								<box flexDirection="column">
									<text fg="#00ff88">CL = {r().Cl.toFixed(4)}</text>
								<Show when={r().yPlus}>
									<text
										fg={
											(r().yPlus?.average ?? 0) > 300 || (r().yPlus?.average ?? 1) < 0.2
												? "#ffaa00"
												: "#888888"
										}
									>
										y+ avg {r().yPlus?.average.toFixed(1)} (min {r().yPlus?.min.toFixed(2)}, max{" "}
										{r().yPlus?.max.toFixed(1)})
									</text>
								</Show>
									<text>CD = {r().Cd.toFixed(4)}</text>
									<text>CM = {r().Cm.toFixed(4)}</text>
									<text>L/D = {(r().Cl / r().Cd).toFixed(1)}</text>
									<Show when={appliedPreset()}>
										{(p: () => CfdPreset) => {
											const v = () =>
												verifyAgainstPreset(p(), { cl: r().Cl, cd: r().Cd, cm: r().Cm });
											return (
												<box flexDirection="column">
													<box height={1} />
													<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
														Verify vs reference
													</text>
													<text fg={v().cl.ok ? "#00ff88" : "#ff6666"}>
														CL {v().cl.ok ? "✓" : "✗"} in [{p().expect.cl[0]}, {p().expect.cl[1]}]
													</text>
													<text fg={v().cd.ok ? "#00ff88" : "#ff6666"}>
														CD {v().cd.ok ? "✓" : "✗"} in [{p().expect.cd[0]}, {p().expect.cd[1]}]
													</text>
													<text fg={v().pass ? "#00ff88" : "#ffaa00"} attributes={TextAttributes.BOLD}>
														{v().pass ? "✓ matches reference data" : "✗ outside reference range"}
													</text>
													<text fg="#666666" truncate>
														{p().source}
													</text>
												</box>
											);
										}}
									</Show>
									<box height={1} />
									<text fg="#666666">
										{r().iterations} iterations
										{r().completed ? "" : " (incomplete)"}
									</text>
									<box height={1} />
									<text fg="#888888">CL convergence</text>
									<text fg="#00d0ff">{clSpark()}</text>
									<text fg="#888888">CD convergence</text>
									<text fg="#ff9966">{cdSpark()}</text>
									<Show when={convergence()}>
										<text
											fg={
												(convergence()?.cl ?? 1) < 0.01 && (convergence()?.cd ?? 1) < 0.01
													? "#00ff88"
													: "#ffaa00"
											}
										>
											settled (last ⅕): CL ±{((convergence()?.cl ?? 0) * 100).toFixed(2)}% · CD ±
											{((convergence()?.cd ?? 0) * 100).toFixed(2)}%
										</text>
									</Show>
									<box height={1} />
									<text fg="#666666">f: pressure field (in-terminal)</text>
									<text fg="#666666">Shift+S: save run to vault</text>
								</box>
							)}
						</Show>
					}
				>
					<box flexDirection="column" flexGrow={1}>
						<text fg="#888888">
							{fieldMode() === "surface" ? "Surface" : "Flow-plane"} {fieldName()}
							{FIELD_UNITS[fieldName()] ? ` (${FIELD_UNITS[fieldName()]})` : ""}
						</text>
						{/* viridis colourbar: low → high, with the value range. */}
						<box flexDirection="row">
							<text fg="#666666">{activeField()?.range[0].toFixed(fieldDp())} </text>
							<For each={Array.from({ length: COLORBAR_N })}>
								{(_, i) => <text fg={viridisHex(i() / (COLORBAR_N - 1))}>█</text>}
							</For>
							<text fg="#666666"> {activeField()?.range[1].toFixed(fieldDp())}</text>
						</box>
						<text fg="#666666">
							engage main (l) · arrows rotate · Shift+F: field · f:{" "}
							{fieldMode() === "surface" ? "flow field" : "hide"}
							<Show when={fieldMode() === "volume"}>
								{" "}
								· g: glyphs {showGlyphs() ? "✓" : ""} · s: streams{" "}
								{showStreams() ? "✓" : ""}
							</Show>
						</text>
						<box height={1} />
						<box
							id="cfd-field-box"
							flexGrow={1}
							flexDirection="column"
							onSizeChange={() => setLayoutTick((v) => v + 1)}
							onMouseDown={fieldDrag.onMouseDown}
							onMouseDrag={fieldDrag.onMouseDrag}
							onMouseDragEnd={fieldDrag.onMouseDragEnd}
						>
							<text fg="#333333">[{fieldName()} field — needs a kitty/sixel graphics terminal]</text>
						</box>
					</box>
				</Show>
				{/* Field + overlays composited into one image → kitty or sixel. */}
				<KittySceneImage
					layers={sceneLayers}
					boxId="cfd-field-box"
					imageId={4700}
					layoutTick={layoutTick}
					active={() =>
						state.activeTab === "cfd" &&
						fieldMode() !== "none" &&
						!!activeField() &&
						!isAnyOverlayOpen()
					}
					fitBounds={fieldBounds}
					yaw={fieldYaw}
					pitch={fieldPitch}
				/>
				</Show>
			</box>
		),
		results: (
			<box flexDirection="column" padding={1}>
				<text fg="#888888">Controls</text>
				<text fg="#666666">──────────</text>
				<text>r: run point</text>
				<text>p: polar sweep</text>
				<Show when={result()}>
					<text fg="#00ff88">Shift+S: save to vault</text>
					<text fg="#00d0ff">f: field (surf/flow)</text>
					<text fg="#00d0ff">Shift+F: p/U/Ma</text>
					<text fg="#00d0ff">g: glyphs (flow)</text>
					<text fg="#00d0ff">s: streamlines</text>
				</Show>
				<Show when={status()?.paraviewAvailable}>
					<text fg="#00d0ff">v: open in ParaView</text>
				</Show>
				<text>Enter: engage panel</text>
				<text>j/k: condition · h/l: adjust</text>
				<box height={1} />
				<text fg="#666666">Re comes from the</text>
				<text fg="#666666">Analysis settings.</text>
			</box>
		),
	};
}
