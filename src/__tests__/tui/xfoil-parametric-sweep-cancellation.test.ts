import { expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { AnalysisService, getAnalysisCache } from "../../analysis";
import { type XfoilRequestOptions, XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { generateNACA4 } from "../../core/airfoil";
import { handleGlobalCtrlCKey } from "../../tui/global-interrupt-keys";
import {
	isAutoSaveEnabled, runPolarAnalysis, selectAirfoil, setActiveTab, setAutoEngine, setAutoSavePolars,
	setCurrentBLData, setCurrentCp, setCurrentPolar, setCurrentResult, setEngine, setError,
	setMach, setMachSweepRange, setReSweepRange, setReynolds, setStatusMessage,
	setSweepAlpha, setSweepMode, state,
} from "../../tui/stores/appStore";

const POINT_OUTPUT =
	"a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
const TRANSPORT_ERROR = new Error("fixture parametric transport failed");

interface DirectoryTransport {
	executeInDirectory(commands: string[], options: XfoilRequestOptions | undefined, directory: string): Promise<string>;
}

async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`Parametric sweep fixture timeout: ${label}`)), 1500);
		})]);
	} finally {
		clearTimeout(timer);
	}
}

function pressCtrlC() {
	let stopped = false, exited = false;
	const handled = handleGlobalCtrlCKey(
		{ name: "c", ctrl: true, stopPropagation: () => { stopped = true; } },
		() => { exited = true; },
	);
	return { handled, stopped, exited };
}

const cases = [
	{ engine: "xfoil", mode: "re", label: "Reynolds", outcome: "cancel-late-success" },
	{ engine: "xfoil", mode: "mach", label: "Mach", outcome: "cancel-late-success" },
	{ engine: "xfoil", mode: "mach", label: "Mach", outcome: "cancel-transport-error" },
	{ engine: "xfoil", mode: "mach", label: "Mach", outcome: "unaborted-success" },
	{ engine: "auto", mode: "re", label: "Reynolds", outcome: "cancel-late-success" },
	{ engine: "auto", mode: "re", label: "Reynolds", outcome: "cancel-transport-error" },
	{ engine: "auto", mode: "re", label: "Reynolds", outcome: "unaborted-success" },
	{ engine: "auto", mode: "mach", label: "Mach", outcome: "cancel-late-success" },
	{ engine: "auto", mode: "mach", label: "Mach", outcome: "cancel-transport-error" },
	{ engine: "auto", mode: "mach", label: "Mach", outcome: "unaborted-success" },
] as const;

for (const { engine, mode, label, outcome } of cases) {
	test.serial(`TUI ${engine === "auto" ? "Auto to XFOIL" : "XFOIL"} ${label} sweep: ${outcome}`, async () => {
		const settings = { ...state.analysisSettings };
		const previous = {
			airfoil: state.selectedAirfoil, tab: state.activeTab, autoSave: isAutoSaveEnabled(),
			polar: state.currentPolar, result: state.currentResult, cp: state.currentCp, bl: state.currentBLData,
			error: state.error, status: state.statusMessage,
		};
		// Isolate the singleton service's result cache between scenarios.
		const airfoil = { ...generateNACA4("0012"), id: `xfoil-sweep-fixture-${engine}-${mode}-${outcome}` };
		selectAirfoil(airfoil);
		setActiveTab("airfoils");
		setEngine(engine);
		if (engine === "auto") setAutoEngine("xfoil");
		setSweepMode(mode);
		setSweepAlpha(5);
		setMach(0);
		setReynolds(1_200_000);
		setReSweepRange(1e6, 2e6, 2);
		setMachSweepRange(0, 0.1, 0.1);
		setAutoSavePolars(false);
		const entered = Promise.withResolvers<{ signal?: AbortSignal; directory: string }>();
		const release = Promise.withResolvers<string | Error>();
		const transport = spyOn(XfoilWrapper.prototype as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async (_commands, options, directory) => {
				if (transport.mock.calls.length > 1) return POINT_OUTPUT;
				entered.resolve({ signal: options?.signal, directory });
				const output = await release.promise;
				if (output instanceof Error) throw output;
				return output;
			});
		const routedSweep = engine === "auto"
			? spyOn(AnalysisService.prototype, mode === "re" ? "generateReSweep" : "generateMachSweep")
			: undefined;
		const running = runPolarAnalysis();
		let settled = false;
		void running.then(() => { settled = true; }, () => { settled = true; });
		try {
			const { signal, directory } = await bounded(entered.promise, "first ALFA transport entry");
			expect(transport.mock.calls[0]?.[0]).toContain("ALFA 5");
			if (routedSweep) {
				expect(routedSweep.mock.calls[0]?.[4]).toMatchObject({ engine: "auto", autoEngine: "xfoil" });
				expect(transport.mock.calls[0]?.[0]).toContain(mode === "re" ? "VISC 1000000" : "MACH 0");
			}
			const cancelled = outcome !== "unaborted-success";
			const key = cancelled ? pressCtrlC() : null;
			await bounded(new Promise<void>(resolve => setImmediate(resolve)), "held after Ctrl+C");
			const whileHeld = {
				aborted: signal?.aborted === true, loading: state.loading, settled,
				workspace: existsSync(directory), polar: state.currentPolar !== null, status: state.statusMessage,
				attempts: transport.mock.calls.length,
			};
			release.resolve(outcome === "cancel-transport-error" ? TRANSPORT_ERROR : POINT_OUTPUT);
			await bounded(running, "sweep settlement");
			expect({
				key, whileHeld, attempts: transport.mock.calls.length, workspaceAfter: existsSync(directory),
				loadingAfter: state.loading, status: state.statusMessage, error: state.error,
				polarPoints: state.currentPolar?.points.length ?? null, result: state.currentResult,
				tab: state.activeTab,
			}).toEqual({
				key: cancelled ? { handled: true, stopped: true, exited: false } : null,
				whileHeld: {
					aborted: cancelled, loading: true, settled: false, workspace: true, polar: false, attempts: 1,
					status: cancelled ? `Cancelling XFOIL ${label} sweep — waiting for transport` : expect.stringContaining("Generating"),
				},
				attempts: cancelled ? 1 : 2, workspaceAfter: false, loadingAfter: false,
				status: outcome === "cancel-transport-error" ? null : cancelled ? `XFOIL ${label} sweep cancelled` : expect.stringContaining("Polar complete: 2 points"),
				error: outcome === "cancel-transport-error" ? expect.stringContaining(TRANSPORT_ERROR.message) : null,
				polarPoints: cancelled ? null : 2, result: null, tab: cancelled ? "airfoils" : "analysis",
			});
			if (!cancelled) {
				const points = state.currentPolar?.points;
				if (mode === "re") {
					expect(points?.[0]?.Re).toBe(1e6);
					expect((points?.[1]?.Re ?? 0) / 1e6).toBeCloseTo(2);
				} else {
					expect(points?.map(point => point.Mach)).toEqual([0, 0.1]);
					expect(transport.mock.calls[1]?.[0]).toContain("MACH 0.1");
				}
			}
			expect(pressCtrlC().exited).toBe(true);
		} finally {
			release.resolve(POINT_OUTPUT);
			try { await bounded(running, "sweep teardown"); }
			finally {
				routedSweep?.mockRestore();
				transport.mockRestore();
				getAnalysisCache().invalidateAirfoil(airfoil.id);
				setEngine(settings.engine);
				if (engine === "auto") setAutoEngine(settings.autoEngine);
				setSweepMode(settings.sweepMode);
				setSweepAlpha(settings.sweepAlpha);
				setMach(settings.Mach);
				setReynolds(settings.Re);
				setReSweepRange(settings.reMin, settings.reMax, settings.rePoints);
				setMachSweepRange(settings.machSweepMin, settings.machSweepMax, settings.machSweepStep);
				setAutoSavePolars(previous.autoSave);
				selectAirfoil(previous.airfoil);
				setCurrentPolar(previous.polar);
				setCurrentResult(previous.result);
				setCurrentCp(previous.cp);
				setCurrentBLData(previous.bl);
				setActiveTab(previous.tab);
				setError(previous.error);
				setStatusMessage(previous.status, false);
			}
		}
	}, 6500);
}
