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
	detectOpenFOAM,
	runAirfoilCFD,
} from "../../integrations/openfoam/service";
import { renderSparkline } from "../../visualization/ascii-charts";
import { isPanelEngaged, setStatusMessage, state } from "../stores/appStore";

export function CfdTab() {
	const renderer = useRenderer();
	const [status, setStatus] = createSignal<OpenFOAMStatus | null>(null);
	const [alpha, setAlpha] = createSignal(5);
	const [iterations, setIterations] = createSignal(2000);
	const [running, setRunning] = createSignal(false);
	const [result, setResult] = createSignal<FoamResult | null>(null);

	onMount(() => setStatus(detectOpenFOAM()));

	const re = () => state.analysisSettings.Re;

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
				setStatusMessage(
					`CFD done — CL=${r.Cl.toFixed(3)} CD=${r.Cd.toFixed(4)} L/D=${(r.Cl / r.Cd).toFixed(1)}`,
				);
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

	useKeyboard((key) => {
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;
		if (state.activeTab !== "cfd") return;

		// `r` runs the solve — a tab-level shortcut (no engage needed), like the
		// OpenVSP-install `i`.
		if (key.name === "r" && !key.ctrl) {
			run();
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
					{running() ? "running…" : "r: run CFD"}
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
						</box>
					)}
				</Show>
			</box>
		),
		results: (
			<box flexDirection="column" padding={1}>
				<text fg="#888888">Controls</text>
				<text fg="#666666">──────────</text>
				<text>r: run solve</text>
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
