/**
 * CFD tab — high-fidelity OpenFOAM steady RANS (kOmegaSST) for NACA 0012.
 *
 * The "terminal as viewer": pressing `r` suspends the TUI and runs the solve in
 * the real terminal so you watch the residuals + iteration count stream live
 * (the hunk/OpenVSP-install pattern), then resumes and shows the converged
 * Cl/Cd/Cm + a CL-convergence sparkline. Phase 1 is NACA 0012; arbitrary airfoils
 * are next.
 */
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/solid";
import { Show, createMemo, createSignal, onMount } from "solid-js";
import {
	type FoamResult,
	type OpenFOAMStatus,
	type SurfaceField,
	detectOpenFOAM,
	extractSurfaceField,
	extractVolumeField,
	openInParaView,
	runAirfoilCFD,
	runAirfoilPolarCFD,
} from "../../integrations/openfoam/service";
import { createAirfoil } from "../../core/airfoil";
import { renderSparkline } from "../../visualization/ascii-charts";
import { KittyCfdField } from "../components/KittyCfdField";
import {
	addPolarToComparison,
	isAnyOverlayOpen,
	isPanelEngaged,
	setStatusMessage,
	state,
} from "../stores/appStore";

export function CfdTab() {
	const renderer = useRenderer();
	const [status, setStatus] = createSignal<OpenFOAMStatus | null>(null);
	const [alpha, setAlpha] = createSignal(5);
	const [iterations, setIterations] = createSignal(2000);
	const [running, setRunning] = createSignal(false);
	const [result, setResult] = createSignal<FoamResult | null>(null);

	// In-terminal GPU pressure-field views — ParaView parity in the terminal. `f`
	// cycles none → surface (pressure ON the airfoil) → volume (the flow-plane
	// contour AROUND it) → none. Each mesh is extracted lazily + cached.
	const [fieldMode, setFieldMode] = createSignal<"none" | "surface" | "volume">("none");
	const [surfaceField, setSurfaceField] = createSignal<SurfaceField | null>(null);
	const [volumeField, setVolumeField] = createSignal<SurfaceField | null>(null);
	const [fieldYaw, setFieldYaw] = createSignal(0.15);
	const [fieldPitch, setFieldPitch] = createSignal(-1.35);

	const activeField = (): SurfaceField | null =>
		fieldMode() === "surface"
			? surfaceField()
			: fieldMode() === "volume"
				? volumeField()
				: null;

	onMount(() => setStatus(detectOpenFOAM()));

	const re = () => state.analysisSettings.Re;

	// Show a field view, lazily extracting + caching its mesh. Surface defaults to
	// the airfoil-profile angle (look along span, slight tilt); volume to the
	// flow-plane (straight down the span), matching ParaView's contour view.
	const showMode = (mode: "surface" | "volume") => {
		const r = result();
		if (!r) {
			setStatusMessage("Run a solve first — f then shows the pressure field");
			return;
		}
		setFieldMode(mode);
		if (mode === "surface") {
			setFieldYaw(0.15);
			setFieldPitch(-1.35);
			if (!surfaceField()) {
				extractSurfaceField(r.caseDir, "p")
					.then(setSurfaceField)
					.catch(() => setSurfaceField(null));
			}
			setStatusMessage("Surface pressure — engage main + arrows rotate · f: flow field");
		} else {
			setFieldYaw(0);
			setFieldPitch(-1.5708);
			if (!volumeField()) {
				extractVolumeField(r.caseDir, "p")
					.then(setVolumeField)
					.catch(() => setVolumeField(null));
			}
			setStatusMessage("Flow-plane pressure field — engage main + arrows rotate · f: hide");
		}
	};

	// `f` cycles none → surface → volume → none.
	const cycleField = () => {
		const m = fieldMode();
		if (m === "none") showMode("surface");
		else if (m === "surface") showMode("volume");
		else {
			setFieldMode("none");
			setStatusMessage("Field view hidden");
		}
	};

	// The airfoil to mesh: the selected one (its coords), or NACA 0012 (bundled mesh).
	const airfoilName = () => state.selectedAirfoil?.name ?? "NACA 0012";

	const run = () => {
		const s = status();
		if (!s?.available) {
			setStatusMessage("OpenFOAM not detected — install it (see openfoam.org)");
			return;
		}
		if (running()) return;
		const af = state.selectedAirfoil;
		const isNaca0012 = !af || af.id === "naca-0012";
		setRunning(true);
		setStatusMessage("Running OpenFOAM RANS — watch the terminal…");
		renderer.suspend();
		process.stdout.write("\x1b[2J\x1b[H");
		process.stdout.write(
			`OpenFOAM ${s.version} — ${airfoilName()} steady RANS (kOmegaSST)\n` +
				`alpha = ${alpha()}deg, Re = ${re().toExponential(2)}, ${iterations()} iterations\n` +
				`Watch it converge — Ctrl-C to cancel.\n\n`,
		);
		runAirfoilCFD({
			alpha: alpha(),
			reynolds: re(),
			iterations: iterations(),
			airfoil:
				isNaca0012 || !af?.coordinates
					? undefined
					: { name: af.name, coordinates: af.coordinates },
			onLog: (line) => {
				if (/^\[|Time = \d|ExecutionTime/.test(line)) process.stdout.write(`${line}\n`);
			},
		})
			.then((r) => {
				setResult(r);
				// New case → drop any cached fields, then auto-show the surface pressure.
				setSurfaceField(null);
				setVolumeField(null);
				setStatusMessage(
					`CFD done — CL=${r.Cl.toFixed(3)} CD=${r.Cd.toFixed(4)} L/D=${(r.Cl / r.Cd).toFixed(1)}`,
				);
				showMode("surface"); // extract + show the pressure field in the terminal
			})
			.catch((e) => {
				setStatusMessage(`CFD failed: ${e instanceof Error ? e.message : e}`);
			})
			.finally(() => {
				setRunning(false);
				renderer.resume();
				setTimeout(() => renderer.emit("resize", renderer.width, renderer.height), 50);
			});
	};

	// Alpha-sweep → a Polar that overlays on the XFOIL/NeuralFoil plots. Uses the
	// Analysis-settings alpha range + Re, so it lines up with the other engines.
	const runSweep = () => {
		const s = status();
		if (!s?.available) {
			setStatusMessage("OpenFOAM not detected — install it (see openfoam.org)");
			return;
		}
		if (running()) return;
		const cfg = state.analysisSettings;
		// CFD is minutes per point, so cap the sweep (coarsen the step) at ~9 points
		// even if the XFOIL alpha range is finer.
		const MAX_POINTS = 9;
		const span = cfg.alphaMax - cfg.alphaMin;
		let step = cfg.alphaStep;
		if (span > 0 && span / step + 1 > MAX_POINTS) step = span / (MAX_POINTS - 1);
		const alphas: number[] = [];
		for (let a = cfg.alphaMin; a <= cfg.alphaMax + 1e-9; a += step) {
			alphas.push(Math.round(a * 100) / 100);
		}
		const af = state.selectedAirfoil;
		const airfoil = af ?? createAirfoil("NACA 0012");
		setRunning(true);
		renderer.suspend();
		process.stdout.write("\x1b[2J\x1b[H");
		process.stdout.write(
			`OpenFOAM ${s.version} — ${airfoil.name} polar sweep\n` +
				`alpha ${cfg.alphaMin}..${cfg.alphaMax} step ${cfg.alphaStep} (${alphas.length} points), ` +
				`Re ${cfg.Re.toExponential(2)}, ${iterations()} iters/pt\n` +
				`Each point is a full RANS solve — Ctrl-C to cancel.\n\n`,
		);
		runAirfoilPolarCFD({
			alphas,
			reynolds: cfg.Re,
			iterations: iterations(),
			airfoil,
			onPoint: (done, total, alpha, r) =>
				process.stdout.write(
					`[${done}/${total}] alpha=${alpha}deg  CL=${r.Cl.toFixed(3)}  CD=${r.Cd.toFixed(4)}\n`,
				),
		})
			.then((polar) => {
				if (polar.points.length > 0) {
					addPolarToComparison(polar);
					setStatusMessage(
						`OpenFOAM polar (${polar.points.length} pts) added — see the Analysis tab plots`,
					);
				} else {
					setStatusMessage("Sweep produced no points");
				}
			})
			.catch((e) => setStatusMessage(`Sweep failed: ${e instanceof Error ? e.message : e}`))
			.finally(() => {
				setRunning(false);
				renderer.resume();
				setTimeout(() => renderer.emit("resize", renderer.width, renderer.height), 50);
			});
	};

	useKeyboard((key) => {
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;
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
		// `v` opens the last case in ParaView — OpenFOAM's built-in viewer.
		if (key.name === "v" && !key.ctrl) {
			const r = result();
			if (!r) {
				setStatusMessage("Run a solve first, then v opens it in ParaView");
				return;
			}
			const res = openInParaView(r.caseDir);
			setStatusMessage(res.ok ? "Opening the case in ParaView…" : `ParaView: ${res.error}`);
			return;
		}
		// `f` cycles the in-terminal pressure-field views (surface → flow field).
		if (key.name === "f" && !key.ctrl) {
			cycleField();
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

		// Condition tweaks need the panel engaged (the lazygit lock model).
		if (!isPanelEngaged("browser")) return;
		switch (key.name) {
			case "k":
			case "up":
				setAlpha((a) => Math.round((a + 0.5) * 10) / 10);
				break;
			case "j":
			case "down":
				setAlpha((a) => Math.round((a - 0.5) * 10) / 10);
				break;
			case "l":
			case "right":
				setIterations((n) => Math.min(10000, n + 500));
				break;
			case "h":
			case "left":
				setIterations((n) => Math.max(200, n - 500));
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

	return {
		browser: (
			<box flexDirection="column" padding={1}>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					OpenFOAM CFD
				</text>
				<box height={1} />
				<Show
					when={status()?.available}
					fallback={<text fg="#ff4444">✗ not detected</text>}
				>
					<text fg="#00ff88">✓ OpenFOAM {status()!.version}</text>
				</Show>
				<box height={1} />
				<text fg="#888888">Conditions</text>
				<text>
					{"  "}alpha = {alpha()} deg
				</text>
				<text>
					{"  "}Re = {re().toExponential(1)}
				</text>
				<text>
					{"  "}iters = {iterations()}
				</text>
				<box height={1} />
				<text fg="#666666">Enter: engage · j/k: alpha · h/l: iters</text>
				<text fg={running() ? "#ffaa00" : "#00ff88"}>
					{running() ? "running…" : "r: run point · p: polar sweep"}
				</text>
			</box>
		),
		main: (
			<box flexDirection="column" padding={1}>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					{airfoilName()} — steady RANS (kOmegaSST)
				</text>
				<box height={1} />
				<Show
					when={fieldMode() !== "none" && activeField()}
					fallback={
						<Show
							when={result()}
							fallback={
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
							}
						>
							{(r: () => FoamResult) => (
								<box flexDirection="column">
									<text fg="#00ff88">CL = {r().Cl.toFixed(4)}</text>
									<text>CD = {r().Cd.toFixed(4)}</text>
									<text>CM = {r().Cm.toFixed(4)}</text>
									<text>L/D = {(r().Cl / r().Cd).toFixed(1)}</text>
									<box height={1} />
									<text fg="#666666">
										{r().iterations} iterations
										{r().completed ? "" : " (incomplete)"}
									</text>
									<box height={1} />
									<text fg="#888888">CL convergence</text>
									<text fg="#00d0ff">{clSpark()}</text>
									<box height={1} />
									<text fg="#666666">f: pressure field (in-terminal)</text>
								</box>
							)}
						</Show>
					}
				>
					<box flexDirection="column" flexGrow={1}>
						<text fg="#888888">
							{fieldMode() === "surface" ? "Surface pressure" : "Flow-plane pressure"} ·
							p ∈ [{activeField()?.range[0].toFixed(0)},{" "}
							{activeField()?.range[1].toFixed(0)}] Pa · viridis low→high
						</text>
						<text fg="#666666">
							engage main (l) · arrows rotate · f:{" "}
							{fieldMode() === "surface" ? "flow field" : "hide"}
						</text>
						<box height={1} />
						<box id="cfd-field-box" flexGrow={1} flexDirection="column">
							<text fg="#444444">[GPU pressure field — kitty graphics required]</text>
						</box>
					</box>
				</Show>
				<KittyCfdField
					mesh={activeField}
					boxId="cfd-field-box"
					imageId={4700}
					active={() =>
						state.activeTab === "cfd" &&
						fieldMode() !== "none" &&
						!!activeField() &&
						!isAnyOverlayOpen()
					}
					yaw={fieldYaw}
					pitch={fieldPitch}
				/>
			</box>
		),
		results: (
			<box flexDirection="column" padding={1}>
				<text fg="#888888">Controls</text>
				<text fg="#666666">──────────</text>
				<text>r: run point</text>
				<text>p: polar sweep</text>
				<Show when={result()}>
					<text fg="#00d0ff">f: field (surf/flow)</text>
				</Show>
				<Show when={status()?.paraviewAvailable}>
					<text fg="#00d0ff">v: open in ParaView</text>
				</Show>
				<text>Enter: engage panel</text>
				<text>j/k: alpha</text>
				<text>h/l: iterations</text>
				<box height={1} />
				<text fg="#666666">Re comes from the</text>
				<text fg="#666666">Analysis settings.</text>
			</box>
		),
	};
}
