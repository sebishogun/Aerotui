import { expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { type XfoilRequestOptions, XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { generateNACA4 } from "../../core/airfoil";
import { handleGlobalCtrlCKey } from "../../tui/global-interrupt-keys";
import {
	isAutoSaveEnabled, runPolarAnalysis, selectAirfoil, setActiveTab, setAlphaRange, setAlphaSegments,
	setAutoEngine, setAutoSavePolars, setCurrentBLData, setCurrentCp, setCurrentPolar, setCurrentResult,
	setEngine, setError, setStatusMessage, setSweepMode, state,
} from "../../tui/stores/appStore";

const STORED_POINT = "Point added to stored polar\n";
const POLAR_OUTPUT = [
	"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr  Top_Itr  Bot_Itr",
	"  ------ -------- --------- -------- -------- -------- -------- -------- --------",
	"   5.000   0.2000   0.00600   0.00090  -0.0500   0.5000   0.9000  30.0000 150.0000",
].join("\n");
const POINT_OUTPUT =
	"a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
const TIMEOUT = new Error("XFOIL timed out at the fixture deadline");

type SweepOptions = XfoilRequestOptions & { onChunk?: (accumulated: string) => void };
interface DirectoryTransport {
	executeInDirectory(commands: string[], options: SweepOptions | undefined, directory: string): Promise<string>;
}

async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`Alpha sweep fixture timeout: ${label}`)), 1500);
		})]);
	} finally {
		clearTimeout(timer);
	}
}

for (const mode of ["cancel-late-success", "cancel-timeout", "unaborted-timeout"] as const) {
	test.serial(`TUI XFOIL ASEQ: ${mode}`, async () => {
		const settings = { ...state.analysisSettings };
		const previous = {
			airfoil: state.selectedAirfoil, polar: state.currentPolar, tab: state.activeTab,
			status: state.statusMessage, error: state.error, autoSave: isAutoSaveEnabled(),
		};
		selectAirfoil(generateNACA4("0012"));
		setActiveTab("airfoils");
		setEngine("xfoil");
		setSweepMode("alpha");
		setAlphaRange(5, 6, 1);
		setAlphaSegments([]);
		setAutoSavePolars(false);
		const entered = Promise.withResolvers<{ options: SweepOptions | undefined; directory: string }>();
		const release = Promise.withResolvers<string | Error>();
		const transport = spyOn(XfoilWrapper.prototype as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async (_commands, options, directory) => {
				if (transport.mock.calls.length > 1) return POINT_OUTPUT;
				entered.resolve({ options, directory });
				const output = await release.promise;
				if (output instanceof Error) throw output;
				return output;
			});
		const running = runPolarAnalysis();
		let settled = false;
		void running.then(() => { settled = true; });
		try {
			const { directory, options } = await bounded(entered.promise, "ASEQ transport entry");
			expect(transport.mock.calls[0]?.[0]).toContain("ASEQ 5 6 1");
			options?.onChunk?.(STORED_POINT);
			expect(state.statusMessage).toContain("1/2 pts converged");
			if (mode === "unaborted-timeout") {
				release.resolve(TIMEOUT);
				await bounded(running, "unaborted timeout recovery");
				expect(transport.mock.calls.slice(1).flatMap(([commands]) => commands.filter(c => c.startsWith("ALFA ")))).toEqual([
					"ALFA 5", "ALFA 6",
				]);
				expect(state.currentPolar?.points).toHaveLength(2);
				return;
			}

			let stopped = false, exited = false;
			const handled = handleGlobalCtrlCKey(
				{ name: "c", ctrl: true, stopPropagation: () => { stopped = true; } },
				() => { exited = true; },
			);
			await bounded(new Promise<void>(resolve => setImmediate(resolve)), "cancel before transport release");
			options?.onChunk?.(STORED_POINT.repeat(2));
			const whileHeld = {
				aborted: options?.signal?.aborted === true, loading: state.loading, settled,
				workspacePresent: existsSync(directory), status: state.statusMessage,
			};
			release.resolve(mode === "cancel-timeout" ? TIMEOUT : POLAR_OUTPUT);
			await bounded(running, "canceled sweep settlement");
			expect({
				handled, stopped, exited, whileHeld, attempts: transport.mock.calls.length,
				workspaceAfter: existsSync(directory), published: state.currentPolar !== null,
				loadingAfter: state.loading, status: state.statusMessage, error: state.error,
			}).toEqual({
				handled: true, stopped: true, exited: false,
				whileHeld: {
					aborted: true, loading: true, settled: false, workspacePresent: true,
					status: "Cancelling XFOIL alpha sweep — waiting for transport",
				},
				attempts: 1, workspaceAfter: false, published: false, loadingAfter: false,
				status: mode === "cancel-timeout" ? null : "XFOIL alpha sweep cancelled",
				error: mode === "cancel-timeout" ? expect.stringContaining(TIMEOUT.message) : null,
			});
		} finally {
			release.resolve(POLAR_OUTPUT);
			try { await bounded(running, "alpha sweep teardown"); }
			finally {
				transport.mockRestore();
				setEngine(settings.engine);
				setSweepMode(settings.sweepMode);
				setAlphaRange(settings.alphaMin, settings.alphaMax, settings.alphaStep);
				setAlphaSegments(settings.alphaSegments);
				setAutoSavePolars(previous.autoSave);
				selectAirfoil(previous.airfoil);
				setCurrentPolar(previous.polar);
				setActiveTab(previous.tab);
				setError(previous.error);
				setStatusMessage(previous.status, false);
			}
		}
}, 6500);
}

for (const mode of ["cancel-late-success", "cancel-transport-error", "unaborted-success"] as const) {
	test.serial(`TUI Auto to XFOIL alpha sweep: ${mode}`, async () => {
		const settings = { ...state.analysisSettings };
		const previous = {
			airfoil: state.selectedAirfoil, polar: state.currentPolar, tab: state.activeTab,
			result: state.currentResult, cp: state.currentCp, bl: state.currentBLData,
			status: state.statusMessage, error: state.error, autoSave: isAutoSaveEnabled(),
		};
		selectAirfoil(generateNACA4("0012"));
		setActiveTab("airfoils");
		setEngine("auto");
		setAutoEngine("xfoil");
		setSweepMode("alpha");
		setAlphaRange(5, 6, 1);
		setAlphaSegments([]);
		setAutoSavePolars(false);
		const entered = Promise.withResolvers<{ signal?: AbortSignal; directory: string }>();
		const release = Promise.withResolvers<Error | null>();
		const transport = spyOn(XfoilWrapper.prototype as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async (_commands, options, directory) => {
				if (transport.mock.calls.length === 1) {
					entered.resolve({ signal: options?.signal, directory });
					const error = await release.promise;
					if (error) throw error;
				}
				return POINT_OUTPUT;
			});
		const running = runPolarAnalysis();
		let settled = false;
		void running.then(() => { settled = true; }, () => { settled = true; });
		try {
			const { signal, directory } = await bounded(entered.promise, "first ALFA transport entry");
			expect(transport.mock.calls[0]?.[0]).toContain("ALFA 5");
			const cancelled = mode !== "unaborted-success";
			let stopped = false, exited = false;
			const handled = cancelled && handleGlobalCtrlCKey(
				{ name: "c", ctrl: true, stopPropagation: () => { stopped = true; } },
				() => { exited = true; },
			);
			await bounded(new Promise<void>(resolve => setImmediate(resolve)), "held after Ctrl+C");
			const whileHeld = {
				aborted: signal?.aborted === true, loading: state.loading, settled,
				workspace: existsSync(directory), published: state.currentPolar !== null,
				attempts: transport.mock.calls.length, status: state.statusMessage,
			};
			release.resolve(mode === "cancel-transport-error" ? TIMEOUT : null);
			await bounded(running, "routed alpha sweep settlement");
			expect({
				handled, stopped, exited, whileHeld,
				attempts: transport.mock.calls.flatMap(([commands]) => commands.filter(c => c.startsWith("ALFA "))),
				workspaceAfter: existsSync(directory), loadingAfter: state.loading,
				status: state.statusMessage, error: state.error, tab: state.activeTab,
				alphas: state.currentPolar?.points.map(point => point.alpha) ?? null,
			}).toEqual({
				handled: cancelled, stopped: cancelled, exited: false,
				whileHeld: {
					aborted: cancelled, loading: true, settled: false, workspace: true, published: false, attempts: 1,
					status: cancelled ? "Cancelling XFOIL alpha sweep — waiting for transport" : expect.stringContaining("Generating"),
				},
				attempts: cancelled ? ["ALFA 5"] : ["ALFA 5", "ALFA 6"],
				workspaceAfter: false, loadingAfter: false,
				status: mode === "cancel-transport-error" ? null : cancelled ? "XFOIL alpha sweep cancelled" : expect.stringContaining("Polar complete: 2 points"),
				error: mode === "cancel-transport-error" ? expect.stringContaining(TIMEOUT.message) : null,
				tab: cancelled ? "airfoils" : "analysis", alphas: cancelled ? null : [5, 6],
			});
		} finally {
			release.resolve(null);
			try { await bounded(running, "routed alpha sweep teardown"); }
			finally {
				transport.mockRestore();
				setEngine(settings.engine);
				setAutoEngine(settings.autoEngine);
				setSweepMode(settings.sweepMode);
				setAlphaRange(settings.alphaMin, settings.alphaMax, settings.alphaStep);
				setAlphaSegments(settings.alphaSegments);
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
