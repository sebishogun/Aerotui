import { expect, mock, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { AnalysisService, getAnalysisCache } from "../../analysis";
import { type XfoilRequestOptions, XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { generateNACA4 } from "../../core/airfoil";
import { SupervisorChannelPreparationError } from "../../integrations/native-supervisor-channels";
import { handleGlobalCtrlCKey } from "../../tui/global-interrupt-keys";
import {
	runQuickAnalysis, selectAirfoil, setActiveTab, setAutoEngine, setCurrentBLData, setCurrentCp, setCurrentPolar,
	setCurrentResult, setEngine, setError, setStatusMessage, setViscousMode, state,
} from "../../tui/stores/appStore";

const POINT_OUTPUT =
	"a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
const TRANSPORT_ERROR = new Error("fixture point transport failed");

interface DirectoryTransport {
	executeInDirectory(commands: string[], options: XfoilRequestOptions | undefined, directory: string): Promise<string>;
}

async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`XFOIL point fixture timeout: ${label}`)), 1500);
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

const routes = ["xfoil", "auto"] as const;
const modes = [
	"cancel-late-success", "cancel-transport-error", "cancel-retained-channel-preparation", "unaborted-success",
] as const;
for (const { engine, mode } of routes.flatMap(engine => modes.map(mode => ({ engine, mode })))) {
	test.serial(`TUI ${engine === "auto" ? "Auto to XFOIL" : "explicit XFOIL"} point: ${mode}`, async () => {
		const previous = {
			engine: state.analysisSettings.engine, autoEngine: state.analysisSettings.autoEngine,
			viscous: state.analysisSettings.viscous, airfoil: state.selectedAirfoil, tab: state.activeTab,
			result: state.currentResult, polar: state.currentPolar, cp: state.currentCp, bl: state.currentBLData,
			error: state.error, status: state.statusMessage,
		};
		const airfoil = { ...generateNACA4("0012"), id: `xfoil-point-fixture-${engine}-${mode}` };
		selectAirfoil(airfoil);
		setActiveTab("airfoils");
		setEngine(engine);
		setViscousMode(true);
		if (engine === "auto") setAutoEngine("xfoil");
		const entered = Promise.withResolvers<{ signal?: AbortSignal; directory: string }>();
		const release = Promise.withResolvers<string | Error>();
		const retired = Promise.withResolvers<void>();
		const retire = mock(async () => {});
		const failure = mode === "cancel-retained-channel-preparation"
			? new SupervisorChannelPreparationError(
				new Error("fixture channel setup failed"),
				new Error("fixture channel retirement timed out"),
				{
					directory: "/fixture-only/retained-supervisor-channels",
					directoryState: "retained",
					retired: retired.promise,
					retire,
				},
			)
			: mode === "cancel-transport-error" ? TRANSPORT_ERROR : undefined;
		const transport = spyOn(XfoilWrapper.prototype as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async (_commands, options, directory) => {
				if (transport.mock.calls.length > 1) return POINT_OUTPUT;
				entered.resolve({ signal: options?.signal, directory });
				const output = await release.promise;
				if (output instanceof Error) throw output;
				return output;
			});
		const service = spyOn(AnalysisService.prototype, "analyze");
		if (engine === "xfoil") {
			service.mockImplementation(async () => {
				throw new Error("explicit XFOIL point unexpectedly used the analysis service");
			});
		}
		const running = runQuickAnalysis(5);
		let settled = false;
		void running.then(() => { settled = true; }, () => { settled = true; });
		try {
			const { signal, directory } = await bounded(entered.promise, "ALFA transport entry");
			expect(transport.mock.calls[0]?.[0]).toContain("ALFA 5");
			if (engine === "auto") {
				expect(service.mock.calls[0]?.[3]).toMatchObject({ engine: "auto", autoEngine: "xfoil", viscous: true });
			}
			const cancelled = mode !== "unaborted-success";
			const key = cancelled ? pressCtrlC() : null;
			// Give an erroneously detached request a turn to publish or release its slot.
			await bounded(new Promise<void>(resolve => setImmediate(resolve)), "held after Ctrl+C");
			const whileHeld = {
				aborted: signal?.aborted === true, loading: state.loading, settled,
				workspace: existsSync(directory), status: state.statusMessage, error: state.error,
				published: state.currentResult !== null,
			};
			if (key) {
				await bounded(runQuickAnalysis(6), "second point rejected while the slot is busy");
				expect(pressCtrlC()).toEqual(key);
			}
			release.resolve(failure ?? POINT_OUTPUT);
			await bounded(running, "point settlement");
			expect({
				key, whileHeld, attempts: transport.mock.calls.length, serviceCalls: service.mock.calls.length,
				workspaceAfter: existsSync(directory), loadingAfter: state.loading, error: state.error,
				status: state.statusMessage, result: state.currentResult,
			}).toEqual({
				key: cancelled ? { handled: true, stopped: true, exited: false } : null,
				whileHeld: {
					aborted: cancelled, loading: true, settled: false, workspace: true, published: false, error: null,
					status: cancelled ? "Cancelling XFOIL point analysis — waiting for transport" : expect.stringContaining("Analyzing"),
				},
				attempts: 1, serviceCalls: engine === "auto" ? 1 : 0, workspaceAfter: false, loadingAfter: false,
				error: failure ? `XFOIL point analysis failed during cancellation: ${failure.message}` : null,
				status: failure ? null : cancelled ? "XFOIL point analysis cancelled" : expect.stringContaining("CL=0.809"),
				result: cancelled ? null : expect.objectContaining({ source: "xfoil", CL: 0.8094 }),
			});
			if (mode === "cancel-retained-channel-preparation") expect(retire).not.toHaveBeenCalled();
			expect(pressCtrlC().exited).toBe(true);
		} finally {
			retired.resolve();
			release.resolve(POINT_OUTPUT);
			try { await bounded(running, "point teardown"); }
			finally {
				service.mockRestore();
				transport.mockRestore();
				if (engine === "auto") getAnalysisCache().invalidateAirfoil(airfoil.id);
				selectAirfoil(previous.airfoil);
				setActiveTab(previous.tab);
				setEngine(previous.engine);
				setAutoEngine(previous.autoEngine);
				setViscousMode(previous.viscous);
				setCurrentResult(previous.result);
				setCurrentPolar(previous.polar);
				setCurrentCp(previous.cp);
				setCurrentBLData(previous.bl);
				setError(previous.error);
				setStatusMessage(previous.status, false);
			}
		}
	}, 6500);
}
