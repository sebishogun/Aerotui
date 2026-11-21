import { expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { type XfoilRequestOptions, XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { generateNACA4 } from "../../core/airfoil";
import { handleGlobalCtrlCKey } from "../../tui/global-interrupt-keys";
import {
	isAutoSaveEnabled, runPolarAnalysis, selectAirfoil, setActiveTab, setAutoSavePolars,
	setClRange, setCurrentPolar, setEngine, setError, setStatusMessage, setSweepMode, state,
} from "../../tui/stores/appStore";

const TEST_MS = 6500;
const polarOutput = [
	"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr  Top_Itr  Bot_Itr",
	"  ------ -------- --------- -------- -------- -------- -------- -------- --------",
	"   5.000   0.2000   0.00600   0.00090  -0.0500   0.5000   0.9000  30.0000 150.0000",
].join("\n");

interface DirectoryTransport {
	executeInDirectory(commands: string[], options: XfoilRequestOptions | undefined, directory: string): Promise<string>;
}

function holdClSweeps() {
	function sweep() {
		return {
			entered: Promise.withResolvers<{ command: string | undefined; signal?: AbortSignal; directory: string }>(),
			release: Promise.withResolvers<string | Error>(),
		};
	}
	const first = sweep(), second = sweep();
	const workers = [first, second];
	const transport = spyOn(XfoilWrapper.prototype as unknown as DirectoryTransport, "executeInDirectory")
		.mockImplementation(async (commands, options, directory) => {
			const worker = workers[transport.mock.calls.length - 1];
			if (!worker) throw new Error("Unexpected extra CL transport");
			worker.entered.resolve({ command: commands.find(c => c.startsWith("CSEQ ")), signal: options?.signal, directory });
			const result = await worker.release.promise;
			if (result instanceof Error) throw result;
			return result;
		});
	return { transport, first, second };
}

async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`CL sweep fixture timeout: ${label}`)), 1500);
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

function setupClSweep() {
	const settings = { ...state.analysisSettings };
	const previous = {
		airfoil: state.selectedAirfoil, polar: state.currentPolar, activeTab: state.activeTab,
		status: state.statusMessage, error: state.error, autoSave: isAutoSaveEnabled(),
	};
	selectAirfoil(generateNACA4("0012"));
	setEngine("xfoil");
	setSweepMode("cl");
	setClRange(0.2, 0.4, 0.2);
	setAutoSavePolars(false);
	return () => {
		setEngine(settings.engine);
		setSweepMode(settings.sweepMode);
		setClRange(settings.clMin, settings.clMax, settings.clStep);
		setAutoSavePolars(previous.autoSave);
		selectAirfoil(previous.airfoil);
		setCurrentPolar(previous.polar);
		setActiveTab(previous.activeTab);
		setError(previous.error);
		setStatusMessage(previous.status, false);
	};
}

const intercepted = { handled: true, stopped: true, exited: false };

test.serial("Ctrl+C cancels a held CL sweep without publishing its late polar", async () => {
	const restore = setupClSweep();
	const { transport, first } = holdClSweeps();
	const running = runPolarAnalysis();
	try {
		const entry = await bounded(first.entered.promise, "first CSEQ entry");
		const key = pressCtrlC();
		const whileHeld = { loading: state.loading, workspacePresent: existsSync(entry.directory) };
		first.release.resolve(polarOutput);
		await bounded(running, "first sweep settlement");
		expect({
			key, whileHeld, aborted: entry.signal?.aborted === true,
			workspaceAfter: existsSync(entry.directory), published: state.currentPolar !== null,
			loadingAfter: state.loading, status: state.statusMessage,
		}).toEqual({
			key: intercepted, whileHeld: { loading: true, workspacePresent: true }, aborted: true,
			workspaceAfter: false, published: false, loadingAfter: false, status: "XFOIL CL sweep cancelled",
		});
	} finally {
		first.release.resolve(polarOutput);
		try { await bounded(running, "first sweep teardown"); }
		finally { transport.mockRestore(); restore(); }
	}
}, TEST_MS);

test.serial("an old CL sweep cannot clear a newer request waiting on its transport", async () => {
	const restore = setupClSweep();
	const { transport, first, second } = holdClSweeps();
	const running = runPolarAnalysis();
	let replacement: Promise<void> | undefined;
	try {
		const a = await bounded(first.entered.promise, "first CSEQ entry");
		const firstKey = pressCtrlC();
		setClRange(0.6, 0.8, 0.2);
		replacement = runPolarAnalysis();
		const whileHeld = { attempts: transport.mock.calls.length, status: state.statusMessage };
		first.release.resolve(polarOutput);
		await bounded(running, "first sweep settlement");
		expect({
			firstKey, whileHeld, aborted: a.signal?.aborted === true,
			workspaceAfter: existsSync(a.directory), loading: state.loading,
			published: state.currentPolar !== null,
		}).toEqual({
			firstKey: intercepted,
			whileHeld: { attempts: 1, status: "XFOIL CL sweep queued — waiting for previous transport" },
			aborted: true, workspaceAfter: false, loading: true, published: false,
		});

		const b = await bounded(second.entered.promise, "replacement CSEQ entry");
		expect(b.command).toBe("CSEQ 0.6 0.8 0.2");
		expect(b.signal).toBeDefined();
		expect(b.signal).not.toBe(a.signal);
		expect(b.signal?.aborted).toBe(false);
		expect(state.statusMessage).toContain("CL 0.6→0.8");
		expect(pressCtrlC()).toEqual(intercepted);
		expect(b.signal?.aborted).toBe(true);
		second.release.resolve(polarOutput);
		await bounded(replacement, "replacement sweep settlement");
		expect(state.currentPolar).toBeNull();
		expect(state.loading).toBe(false);
		expect(transport).toHaveBeenCalledTimes(2);
	} finally {
		first.release.resolve(polarOutput);
		second.release.resolve(polarOutput);
		try { await bounded(Promise.all([running, replacement]), "CL sweep teardown"); }
		finally { transport.mockRestore(); restore(); }
	}
}, TEST_MS);

for (const failure of [null, new Error("fixture CL transport failure")]) {
	test.serial(`a queued CL sweep does not start after ${failure ? "a transport failure" : "a second Ctrl+C"}`, async () => {
		const restore = setupClSweep();
		const { transport, first, second } = holdClSweeps();
		const running = runPolarAnalysis();
		let replacement: Promise<void> | undefined;
		try {
			const entry = await bounded(first.entered.promise, "first CSEQ entry");
			const firstKey = pressCtrlC();
			replacement = runPolarAnalysis();
			const queued = state.statusMessage;
			const secondKey = failure ? null : pressCtrlC();
			if (!failure) {
				await bounded(replacement, "queued cancellation before transport release");
				expect(state.loading).toBe(true);
				expect(existsSync(entry.directory)).toBe(true);
			}
			first.release.resolve(failure ?? polarOutput);
			second.release.resolve(polarOutput); // Never leaves an erroneous second dispatch held.
			await bounded(Promise.all([running, replacement]), "rejected handoff");
			expect({
				firstKey, queued, secondKey, aborted: entry.signal?.aborted === true,
				attempts: transport.mock.calls.length, loading: state.loading,
				published: state.currentPolar !== null, error: state.error,
			}).toEqual({
				firstKey: intercepted, queued: "XFOIL CL sweep queued — waiting for previous transport",
				secondKey: failure ? null : intercepted, aborted: true, attempts: 1, loading: false,
				published: false, error: failure ? expect.stringContaining(failure.message) : null,
			});
		} finally {
			first.release.resolve(polarOutput);
			second.release.resolve(polarOutput);
			try { await bounded(Promise.all([running, replacement]), "CL sweep teardown"); }
			finally { transport.mockRestore(); restore(); }
		}
	}, TEST_MS);
}
