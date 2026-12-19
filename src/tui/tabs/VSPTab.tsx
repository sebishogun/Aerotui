import { vspLiftToDrag, vspPythonApiLabel } from "../../integrations/openvsp/types";
/**
 * VSP Tab - OpenVSP 3D Aircraft Geometry Integration
 *
 * Features:
 * - View OpenVSP installation status
 * - Install OpenVSP with progress tracking
 * - Launch OpenVSP GUI with display fixes
 * - Create basic geometries (wing, fuselage)
 * - Load demo models via vspscript
 * - Load and view .vsp3 models
 * - Run VSPAERO analysis
 * - Export to various formats (STL, OBJ, STEP)
 */

import { TextAttributes, type BoxRenderable, type ScrollBoxRenderable } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { themedScrollbarOptions } from "../components/ui";
import { useKeyboard, useRenderer } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onMount,
	onCleanup,
} from "solid-js";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "../../core/paths";
import { type FeaRun, feaThumbsDir, saveFeaRun } from "../../core/fea-history";
import {
	captureVspModelRevision,
	feaDistributionIndex as distIdx,
	feaGeomIds as geomIds,
	feaGpuMesh as gpuMesh,
	feaLoadFactor as loadFactor,
	feaMaterialIndex as matIdx,
	feaMesh as mesh,
	feaSelectedPart as selPart,
	feaSelectedStructure as selStruct,
	feaSolve as solve,
	feaStructures as structs,
	feaTargetSafetyFactor as targetSF,
	feaWeightKg as weightKg,
	invalidateFeaMesh,
	createWingViaVspscript,
	loadVspModelIntoStore,
	publishVspResultsIfCurrent,
	replaceFeaStructures,
	setFeaDistributionIndex as setDistIdx,
	setFeaGeomIds as setGeomIds,
	setFeaGpuMesh as setGpuMesh,
	setFeaLoadFactor as setLoadFactor,
	setFeaMaterialIndex as setMatIdx,
	setFeaMesh as setMesh,
	setFeaSelectedPart as setSelPart,
	setFeaSelectedStructure as setSelStruct,
	setFeaSolve as setSolve,
	setFeaTargetSafetyFactor as setTargetSF,
	setFeaWeightKg as setWeightKg,
	setVspGeoms,
	setVspModel,
	setVspModelTris,
	setVspView,
	vspGeoms,
	vspModel,
	vspModelTris,
	vspResults,
	vspView,
	updateFeaStructures,
} from "../stores/vspStore";
import { VSPService, VSP_TEMP_MODEL_PATH, extractAirfoilFromWing, publishModelToSession } from "../../integrations/openvsp/service";
import { coordinatesToAirfoil } from "../../core/airfoil";
import { VSPInstaller, platformFromDetected, getManualInstallInstructions } from "../../integrations/openvsp/installer";
import { detectPlatformAsync } from "../../integrations/deps/package-manager";
import type { InstallProgress, PlatformInfo } from "../../integrations/openvsp/installer";
import { VSPScriptBridge } from "../../integrations/openvsp/script-bridge";
import {
	type AircraftPreset,
	fuselageToTriangles,
	presetToTriangles,
	wingToTriangles,
} from "../../integrations/openvsp/param-geometry";
import { DEMO_MODELS, type DemoModelDef } from "../../integrations/openvsp/demo-presets";
import { launchVSPWithFixes } from "../../integrations/openvsp/display-fix";
import type {
	VSPServiceStatus,
	VSPModel,
	VSPGeomInfo,
	VSPAeroResult,
	ExportFormat,
	WingGeomParams,
	FuselageGeomParams,
} from "../../integrations/openvsp/types";
import {
	getDependencyReportAsync,
	checkContainerRuntime,
	installDependencies,
	pullImage,
	type DependencyReport,
	type DependencyStatus,
	type DockerConfig,
} from "../../integrations/deps";
import { checkDockerAsync } from "../../integrations/deps/docker";
import { invalidateOpenVSPProbe } from "../../integrations/deps/probe-cache";
import {
	bumpVspReloadEpoch,
	consumeFeaRecreate,
	displayState,
	focusAndEngagePanel,
	closeFeaSettings,
	closeVspPrompt,
	closeWingDesigner,
	isAnyOverlayOpen,
	openFeaExplain,
	openFeaHistory,
	openFeaSettings,
	openVspPrompt,
	openWingDesigner,
	openAircraftDesigner,
	publishModelTriangles,
	setChatLastParametric,
	selectAirfoil,
	setActiveTab,
	setFocusedPanel,
	setStatusMessage,
	setTabKeyLocal,
	state,
	vspReloadEpoch,
} from "../stores/appStore";
import { createDragRotate } from "../utils/drag-rotate";
import { isTutorialActive } from "../../tutorials/store";
import {
	type Triangle,
	parseStl,
	renderWireframe,
} from "../../visualization/stl-wireframe";
import { KittyWireframeImage } from "../components/KittyWireframeImage";
import { OperationTimer } from "../components/OperationTimer";
import { WingDesigner } from "../components/WingDesigner";
import { AircraftDesigner } from "../components/AircraftDesigner";
import { AirfoilPickerOverlay } from "../components/AirfoilPickerOverlay";
import { type WingDefinition, loftedWingSectionsToTriangles } from "../../integrations/openvsp/wing-builder";
import { KittySceneImage, type SceneLayer } from "../components/KittySceneImage";
import { KittyPlotImage } from "../components/KittyPlotImage";
import { type PlotSpec, vspPolarSpecs } from "../../visualization/plot-adapters";
import {
	addPart as feaAddPart,
	addStructure as feaAddStructure,
	computeMesh as feaComputeMesh,
	deletePart as feaDeletePart,
	feaPartTypeLabel,
	listGeoms as feaListGeoms,
	listStructures as feaListStructures,
	safePartLocation as feaSafePartLocation,
	setPartLocation as feaSetPartLocation,
	type FeaPartType,
	type FeaStructure,
} from "../../integrations/openvsp/fea";
import type { PythonScriptResult, TempAirfoilDat } from "../../integrations/openvsp/service";
import {
	aeroStructuralSolve as feaAeroStructural,
	buildResultMesh as feaBuildResultMesh,
	FEA_MATERIALS,
	type LoadDistribution,
	type ResultField,
	safetyFactor as feaSafetyFactor,
	solveCalculix as feaSolve,
} from "../../integrations/openvsp/fea-solve";
import { FEA_MESH_COLOR, loadFeaMesh } from "../../visualization/fea-mesh";
import {
	buildStructurePreview,
	orientSpanHorizontal,
} from "../../visualization/fea-preview";
import type { Bounds } from "../../visualization/gpu-renderer";
import { computeBounds } from "../../visualization/gpu-renderer";
import type { GpuMesh } from "../../visualization/gpu-renderer";
import { type LineLayer, rasterizeScene } from "../../visualization/mesh-raster";
import { encodePng } from "../../visualization/png-encoder";
import { buildFeaGrid } from "../../visualization/scene-grid";
import { feaResultsCsv, feaSummary } from "../../integrations/openvsp/fea-export";

// =============================================================================
// Types
// =============================================================================

import { distributeAlphas } from "../../core/alpha-distribution";
import { type VSPView, resolveVspViewKey, sweepFromRange } from "./vsp-nav";
type CreateMode = "wing" | "fuselage" | "demo";
type InstallTarget = "vsp" | "python" | "all";

interface WingParams {
	name: string;
	span: number;
	rootChord: number;
	tipChord: number;
	sweep: number;
	dihedral: number;
}

interface FuselageParams {
	name: string;
	length: number;
	diameter: number;
}

// Demo aircraft (distinct, realistic airframes with tails) live in one shared
// module so the TUI, CLI and MCP all build the SAME geometry. See demo-presets.ts.
type DemoModel = DemoModelDef;

// =============================================================================
// Service Instances
// =============================================================================

const vspService = new VSPService();
const scriptBridge = new VSPScriptBridge();

export async function checkVspscriptForSetup(bridge: Pick<VSPScriptBridge, "resolveVspscript"> = scriptBridge): Promise<boolean> {
	const path = await bridge.resolveVspscript();
	if (!path) return false;
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

// =============================================================================
// Progress Bar Component
// =============================================================================

function ProgressBar(props: { progress: number; width?: number; label?: string }) {
	const width = props.width || 30;
	const filled = Math.floor((props.progress / 100) * width);
	const empty = width - filled;
	const bar = "█".repeat(filled) + "░".repeat(empty);

	return (
		<box flexDirection="column">
			<Show when={props.label}>
				<text fg="#888888">{props.label}</text>
			</Show>
			<box flexDirection="row">
				<text fg="#00aaff">[{bar}]</text>
				<text fg="#ffffff"> {props.progress}%</text>
			</box>
		</box>
	);
}

// =============================================================================
// Installation View
// =============================================================================

function InstallView(props: {
	platform: PlatformInfo;
	installProgress: InstallProgress | null;
	installing: boolean;
	status: VSPServiceStatus | null;
	onInstall: (target: InstallTarget) => void;
	onCancel: () => void;
	selectedOption: number;
	onSelectOption: (idx: number) => void;
}) {
	// Dynamically build install options from what's ACTUALLY present. Note: the
	// Python API and the `vsp` GUI binary are independent — having the API (status
	// .available via the wheel) does NOT mean the GUI is installed. `executablePath`
	// is set only when a real, non-broken `vsp` binary is found, so it's the GUI
	// signal we gate on.
	const installOptions = createMemo(() => {
		const options: { key: InstallTarget; label: string; desc: string }[] = [];
		const s = props.status;

		// GUI binary missing (even if the Python API works) → offer to install it.
		if (!s?.executablePath) {
			options.push({ key: "vsp", label: "Install OpenVSP GUI", desc: "the vsp 3D app (AUR helper on Arch)" });
		}

		// Python API missing → offer to build it.
		if (!s?.pythonApiAvailable) {
			options.push({ key: "python", label: "Install Python API", desc: "Build from source (~20 min)" });
		}

		// Everything present → offer a reinstall.
		if (options.length === 0) {
			options.push({ key: "all", label: "Reinstall OpenVSP", desc: "GUI + Python API" });
		}

		return options;
	});

	useGuardedKeyboard("base", (key) => {

		if (state.focusedPanel !== "main" || state.activeTab !== "vsp") return;

		if (props.installing) {
			if (key.name === "escape") {
				props.onCancel();
			}
			return;
		}

		const opts = installOptions();
		switch (key.name) {
			case "j":
			case "down":
				props.onSelectOption(Math.min(props.selectedOption + 1, opts.length - 1));
				break;
			case "k":
			case "up":
				props.onSelectOption(Math.max(props.selectedOption - 1, 0));
				break;
			case "return":
				props.onInstall(opts[props.selectedOption].key);
				break;
		}
	});

	const methodLabel = () => {
		if (props.platform.distro === "arch" && props.platform.aurHelper !== "none") {
			return `via ${props.platform.aurHelper} (AUR)`;
		}
		return "via direct download";
	};

	return (
		<box padding={1} flexDirection="column">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Install OpenVSP
			</text>
			<box height={1} />

			{/* Platform Info */}
			<text fg="#888888">
				Platform: {props.platform.distro || props.platform.os} ({props.platform.arch})
			</text>
			<text fg="#888888">Method: {methodLabel()}</text>
			<box height={1} />

			{/* Installation Progress */}
			<Show when={props.installing && props.installProgress}>
				<box flexDirection="column" marginBottom={1}>
					<ProgressBar
						progress={props.installProgress!.progress}
						label={props.installProgress!.message}
					/>
					<Show when={props.installProgress!.detail}>
						<text fg="#666666">{props.installProgress!.detail}</text>
					</Show>
					<Show when={props.installProgress!.error}>
						<text fg="#ff4444">Error: {props.installProgress!.error}</text>
					</Show>
					<box height={1} />
					<text fg="#ffaa00">Press Escape to cancel</text>
				</box>
			</Show>

			{/* Installation Options */}
			<Show when={!props.installing}>
				<text fg="#ffffff">Select installation option:</text>
				<box height={1} />
				<For each={installOptions()}>
					{(opt, idx) => (
						<box flexDirection="row">
							<text
								fg={idx() === props.selectedOption ? "#00ff88" : "#ffffff"}
								attributes={idx() === props.selectedOption ? TextAttributes.BOLD : 0}
							>
								{idx() === props.selectedOption ? ">" : " "} {opt.label}
							</text>
							<text fg="#666666"> - {opt.desc}</text>
						</box>
					)}
				</For>
				<box height={1} />
				<text fg="#666666">j/k: navigate, Enter: install</text>

				<box height={2} />
				<text fg="#888888" attributes={TextAttributes.BOLD}>Notes:</text>
				<Show when={!props.status?.available}>
					<text fg="#666666">• OpenVSP install takes ~2-5 minutes</text>
				</Show>
				<Show when={props.status?.available && !props.status?.pythonApiAvailable}>
					<text fg="#666666">• OpenVSP is already installed ✓</text>
				</Show>
				<text fg="#666666">• Python API requires building from source (~20 min)</text>
				<text fg="#ff8800">• Python API requires Python 3.8-3.12</text>
				<text fg="#666666">• Python API enables advanced features</text>
				<text fg="#666666">• Basic features work without Python API</text>
				<box height={1} />
				<text fg="#555555">If install fails, check: python3 --version</text>
				<text fg="#555555">Python 3.13+ is NOT supported by OpenVSP</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Dependencies View
// =============================================================================

function DepsView(props: {
	depsReport: DependencyReport | null;
	dockerConfig: DockerConfig | null;
	loading: boolean;
	installing: boolean;
	selectedIdx: number;
	onRefresh: () => void;
	onInstall: (deps: string[]) => void;
	onPullDocker: () => void;
	onSelectIdx: (idx: number) => void;
}) {
	const missingDeps = createMemo(() => {
		if (!props.depsReport) return [];
		return props.depsReport.missing.filter(d => d.category === "runtime");
	});

	const buildDeps = createMemo(() => {
		if (!props.depsReport) return [];
		return props.depsReport.missing.filter(d => d.category === "build");
	});

	const options = createMemo(() => {
		const opts: { key: string; label: string; action: () => void }[] = [];

		// Install missing runtime deps
		const missing = missingDeps();
		if (missing.length > 0) {
			opts.push({
				key: "install-runtime",
				label: `Install ${missing.length} missing runtime deps`,
				action: () => props.onInstall(missing.map(d => d.name)),
			});
		}

		// Install build deps
		const build = buildDeps();
		if (build.length > 0) {
			opts.push({
				key: "install-build",
				label: `Install ${build.length} build dependencies`,
				action: () => props.onInstall(build.map(d => d.name)),
			});
		}

		// Docker option
		if (props.dockerConfig?.available) {
			opts.push({
				key: "docker-pull",
				label: "Pull Docker image (fallback)",
				action: props.onPullDocker,
			});
		}

		// Refresh option
		opts.push({
			key: "refresh",
			label: "Refresh status",
			action: props.onRefresh,
		});

		return opts;
	});

	useGuardedKeyboard("base", (key) => {

		if (state.focusedPanel !== "main" || state.activeTab !== "vsp") return;

		if (props.installing) return;

		const opts = options();
		switch (key.name) {
			case "j":
			case "down":
				props.onSelectIdx(Math.min(props.selectedIdx + 1, opts.length - 1));
				break;
			case "k":
			case "up":
				props.onSelectIdx(Math.max(props.selectedIdx - 1, 0));
				break;
			case "return":
				opts[props.selectedIdx]?.action();
				break;
			case "r":
				props.onRefresh();
				break;
		}
	});

	// installed → green ✓; missing+required → red ✗; missing+optional → amber ○.
	// An optional dep that isn't installed is NOT an error — don't paint it red.
	const DepItem = (dep: DependencyStatus) => (
		<box flexDirection="row">
			<text fg={dep.installed ? "#00ff88" : dep.required ? "#ff4444" : "#ffaa00"}>
				{dep.installed ? "✓" : dep.required ? "✗" : "○"}
			</text>
			<text fg="#ffffff"> {dep.displayName}</text>
			<Show when={dep.version}>
				<text fg="#666666"> ({dep.version})</text>
			</Show>
			<Show when={!dep.installed}>
				<text fg="#888888"> - {dep.required ? dep.description : `optional · ${dep.description}`}</text>
			</Show>
		</box>
	);

	return (
		<box padding={1} flexDirection="column">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				System Dependencies
			</text>
			<box height={1} />

			<Show when={props.loading}>
				<text fg="#ffaa00">Checking dependencies...</text>
			</Show>

			<Show when={!props.loading && props.depsReport}>
				{/* Platform Info */}
				<text fg="#888888">
					Platform: {props.depsReport!.platform.os} ({props.depsReport!.platform.distro || "unknown"})
				</text>
				<text fg="#888888">
					Package Manager: {props.depsReport!.platform.packageManager.name}
				</text>
				<box height={1} />

				{/* Runtime Dependencies */}
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>Runtime:</text>
				<DepItem {...props.depsReport!.dependencies.xfoil} />
				<DepItem {...props.depsReport!.dependencies.xfonts} />
				<DepItem {...props.depsReport!.dependencies.openvsp} />
				<DepItem {...props.depsReport!.dependencies.openvspPythonApi} />
				<DepItem {...props.depsReport!.dependencies.vspaero} />
				<DepItem {...props.depsReport!.dependencies.python} />
				<box height={1} />

				{/* Build Tools */}
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>Build Tools:</text>
				<DepItem {...props.depsReport!.dependencies.cmake} />
				<DepItem {...props.depsReport!.dependencies.swig} />
				<box height={1} />

				{/* Container Runtime */}
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>Container (Fallback):</text>
				<DepItem {...props.depsReport!.dependencies.docker} />
				<DepItem {...props.depsReport!.dependencies.podman} />
				<box height={1} />

				{/* Summary */}
				<Show when={props.depsReport!.allRequiredInstalled}>
					<text fg="#00ff88">✓ All required dependencies installed!</text>
				</Show>
				<Show when={!props.depsReport!.allRequiredInstalled}>
					<text fg="#ff4444">
						✗ {props.depsReport!.missingRequired.length} required deps missing
					</text>
				</Show>
				<box height={1} />

				{/* Actions */}
				<Show when={!props.installing}>
					<text fg="#888888">Actions:</text>
					<For each={options()}>
						{(opt, idx) => (
							<box>
								<text
									fg={idx() === props.selectedIdx ? "#00ff88" : "#ffffff"}
									attributes={idx() === props.selectedIdx ? TextAttributes.BOLD : 0}
								>
									{idx() === props.selectedIdx ? ">" : " "} {opt.label}
								</text>
							</box>
						)}
					</For>
				</Show>

				<Show when={props.installing}>
					<text fg="#ffaa00">Installing dependencies...</text>
					<text fg="#666666">Enter password if prompted</text>
				</Show>
			</Show>

			<Show when={!props.loading && !props.depsReport}>
				<text fg="#888888">Press 'r' to check dependencies</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Browser Panel (Left) - Now with j/k navigation
// =============================================================================

export function BrowserPanel(props: {
	status: VSPServiceStatus | null;
	loading: boolean;
	model: VSPModel | null;
	view: VSPView;
	selectedIdx: number;
	onViewChange: (view: VSPView) => void;
	onSelectIdx: (idx: number) => void;
	onRefresh: () => void;
	onLaunchVSP: () => void;
}) {
	const views = createMemo(() => {
		const base: { key: VSPView; label: string; shortcut: string }[] = [
			{ key: "status", label: "Status", shortcut: "s" },
		];

		// Show install option if VSP not available OR Python API not available
		if (!props.status?.executablePath || !props.status?.pythonApiAvailable) {
			base.push({ key: "install", label: "Install", shortcut: "i" });
		}

		// Always show deps view for checking/installing dependencies
		base.push({ key: "deps", label: "Dependencies", shortcut: "d" });

		base.push(
			{ key: "model", label: "Model", shortcut: "m" },
			{ key: "create", label: "Create", shortcut: "c" },
			{ key: "analyze", label: "Analyze", shortcut: "a" },
			{ key: "structures", label: "Structures (FEA)", shortcut: "f" },
			{ key: "export", label: "Export", shortcut: "e" },
			{ key: "wireframe", label: "3D Wireframe", shortcut: "w" }
		);

		return base;
	});

	useGuardedKeyboard("base", (key) => {

		if (state.activeTab !== "vsp") return;

		// Esc from any VSP view returns focus to the browser — a predictable
		// browser⇄view flow (composes with the global panel-deselect). Lets you
		// leave the Structures sub-mode and switch views with one letter after.
		if (key.name === "escape" && state.focusedPanel === "main") {
			setFocusedPanel("browser");
			return;
		}

		// View-switch letters jump to a view — but ONLY while you're not LOCKED into
		// one. Once Main is engaged you're using that view (rotating the wireframe,
		// acting in Structures…), so its keys are its own and a stray letter must not
		// yank you out; Esc unlocks (→ browser), then letters jump. Pure + unit-tested.
		const mainEngaged = state.selectedPanel === "main";
		const target = resolveVspViewKey(key.name, mainEngaged);
		if (target) {
			key.stopPropagation();
			props.onViewChange(target);
			return;
		}
		// `i` (install view) is availability-gated, so it's separate from the map —
		// same not-locked rule.
		if (
			!mainEngaged &&
			key.name === "i" &&
			!props.loading && props.status && !props.status.error &&
			(!props.status?.executablePath || !props.status?.pythonApiAvailable)
		) {
			key.stopPropagation();
			props.onViewChange("install");
			return;
		}

		// Browser-only: cursor navigation, engage, refresh, launch.
		if (state.focusedPanel !== "browser") return;
		const viewList = views();
		switch (key.name) {
			case "j":
			case "down":
				props.onSelectIdx(Math.min(props.selectedIdx + 1, viewList.length - 1));
				break;
			case "k":
			case "up":
				props.onSelectIdx(Math.max(props.selectedIdx - 1, 0));
				break;
			case "return":
				key.stopPropagation();
				props.onViewChange(viewList[props.selectedIdx].key);
				break;
			case "r":
				props.onRefresh();
				break;
			case "o":
				if (!props.loading && !props.status?.error && props.status?.executablePath) props.onLaunchVSP();
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column" flexGrow={1} minHeight={0}>
			<text height={1} flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>
				OpenVSP
			</text>

			{/* View Navigation */}
			<For each={views()}>
				{(item, idx) => {
					const rowFg = () =>
						props.view === item.key ? "#00ff88" : idx() === props.selectedIdx ? "#ffaa00" : "#888888";
					const bold = () =>
						props.view === item.key || idx() === props.selectedIdx ? TextAttributes.BOLD : 0;
					return (
						<box height={1} flexShrink={0} flexDirection="row">
							<text fg={rowFg()} attributes={bold()}>
								{idx() === props.selectedIdx ? "> " : "  "}
							</text>
							{/* shortcut key always accented so it stands out */}
							<text fg="#ffcc00" attributes={TextAttributes.BOLD}>
								[{item.shortcut}]
							</text>
							<text fg={rowFg()} attributes={bold()}>
								{" "}
								{item.label}
							</text>
						</box>
					);
				}}
			</For>

			<box height={1} flexShrink={0} />
			<Show when={props.loading}><text height={1} flexShrink={0} fg="#ffaa00">Checking VSP...</text></Show>
			<Show when={!props.loading && props.status && !props.status.error}>
				<text height={1} flexShrink={0} fg={props.status?.pythonApiAvailable ? "#00ff88" : "#ffaa00"}>API: {vspPythonApiLabel(props.status)}</text>
				<text height={1} flexShrink={0} fg={props.status?.executablePath ? "#00ff88" : "#ffaa00"}>GUI: {props.status?.executablePath ? "Found" : "Not found"}</text>
			</Show>
			<Show when={!props.loading && props.status?.error}><text height={1} flexShrink={0} fg="#ffaa00">Status check failed</text></Show>
			<Show when={!props.loading && !props.status}><text height={1} flexShrink={0} fg="#888888">Status unknown</text></Show>
			<box flexGrow={1} />
			<text height={1} flexShrink={0} fg="#888888">Enter: View · Esc: Back</text>
			<text height={1} flexShrink={0} fg="#888888">r: Check{!props.loading && !props.status?.error && props.status?.executablePath ? " · o: GUI" : ""}</text>
		</box>
	);
}

// =============================================================================
// Main Content Panel
// =============================================================================

export function StatusView(props: {
	status: VSPServiceStatus | null;
	loading: boolean;
	scriptAvailable?: boolean;
	onLaunchVSP: () => void;
	onRefresh: () => void;
	onGoToInstall: () => void;
	onGoToCreate: () => void;
}) {
	let details: ScrollBoxRenderable | undefined;
	const checked = () => !props.loading && props.status !== null && !props.status.error;
	const guiAvailable = () => checked() && !!props.status?.executablePath;
	const apiAvailable = () => checked() && !!props.status?.pythonApiAvailable;
	const canCreate = () => checked() && (apiAvailable() || !!props.scriptAvailable);
	const apiCheckNeedsAttention = () => props.status?.pythonApiCheck?.state === "broken"
		|| props.status?.pythonApiCheck?.state === "not-checked";
	const needsInstall = () => checked() && !apiCheckNeedsAttention() && (!guiAvailable() || !apiAvailable());

	useGuardedKeyboard("base", (key) => {
		if (state.activeTab !== "vsp") return;
		if (state.focusedPanel !== "results" && (key.name === "pageup" || key.name === "pagedown")) {
			const page = Math.max(1, (details?.viewport.height ?? 1) - 1);
			details?.scrollBy(key.name === "pagedown" ? page : -page);
			return;
		}
		// The browser owns these keys before Main is engaged. The status view
		// keeps its advertised actions working after Enter locks into Main.
		if (state.focusedPanel !== "main") return;
		if (key.name === "r" && !props.loading) props.onRefresh();
		if (key.name === "o" && guiAvailable()) props.onLaunchVSP();
		if (state.selectedPanel !== "main") return;
		if (key.name === "i" && needsInstall()) props.onGoToInstall();
		if (key.name === "c" && canCreate()) props.onGoToCreate();
	});

	return (
		<box padding={1} flexDirection="column" flexGrow={1} minHeight={0}>
			<text height={1} flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>OpenVSP setup</text>
			<scrollbox ref={(value: ScrollBoxRenderable) => { details = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
				<Show when={props.loading}>
					<text flexShrink={0} fg="#ffaa00">Checking OpenVSP...</text>
				</Show>
				<Show when={!props.loading && !props.status}>
					<text flexShrink={0} fg="#888888">Press r to check status.</text>
				</Show>
				<Show when={!props.loading && props.status?.error}>
					<text flexShrink={0} fg="#ffaa00">Status check failed. Press r to retry.</text>
					<text flexShrink={0} fg="#ff4444">{props.status?.error}</text>
				</Show>
				<Show when={checked()}>
					<text flexShrink={0} fg={apiAvailable() ? "#00ff88" : "#ffaa00"}>Python API: {vspPythonApiLabel(props.status)}</text>
					<Show when={apiCheckNeedsAttention()}>
						<text flexShrink={0} fg="#ffaa00">{props.status?.pythonApiCheck?.reason}</text>
					</Show>
					<text flexShrink={0} fg={guiAvailable() ? "#00ff88" : "#ffaa00"}>Desktop GUI: {guiAvailable() ? "Found" : "Not found"}</text>
					<text flexShrink={0} fg="#888888">VSPAERO: {props.status?.vspaeroAvailable ? "Found" : "Not found"}</text>
					<text flexShrink={0} fg="#888888">vspscript: {props.scriptAvailable ? "Found" : "Not found"}</text>
					<box height={1} flexShrink={0} />
					<text flexShrink={0} fg="#00ff88" attributes={TextAttributes.BOLD}>Actions</text>
					<Show when={guiAvailable()}><text flexShrink={0}>o: Launch GUI</text></Show>
					<Show when={canCreate()}><text flexShrink={0}>c: Create geometry</text></Show>
					<Show when={needsInstall()}><text flexShrink={0}>i: Open installer</text></Show>
					<Show when={canCreate() && !guiAvailable()}>
						<text flexShrink={0} fg="#888888">Geometry works without the desktop GUI.</text>
					</Show>
					<Show when={!canCreate()}>
						<text flexShrink={0} fg="#ffaa00">Geometry needs the Python API or vspscript.</text>
					</Show>
					<box height={1} flexShrink={0} />
					<Show when={props.status?.version}><text flexShrink={0} fg="#888888">Version: {props.status?.version}</text></Show>
					<Show when={props.status?.executablePath}><text flexShrink={0} fg="#666666">GUI path: {props.status?.executablePath}</text></Show>
					<Show when={props.status?.pythonPath}><text flexShrink={0} fg="#666666">Python: {props.status?.pythonPath}</text></Show>
				</Show>
			</scrollbox>
			<text height={1} flexShrink={0} fg="#888888">PgUp/PgDn: Details</text>
			<text height={1} flexShrink={0} fg="#888888">r: Check · Esc: Views</text>
		</box>
	);
}

function vspSetupStatusMessage(status: VSPServiceStatus, scriptAvailable: boolean): string {
	if (status.pythonApiAvailable) return "OpenVSP Python API available";
	const backend = status.executablePath ? "OpenVSP GUI found"
		: scriptAvailable ? "OpenVSP script backend found" : null;
	if (status.pythonApiCheck?.state === "broken" || status.pythonApiCheck?.state === "not-checked") {
		const issue = status.pythonApiCheck.state === "broken" ? "Python API import failed" : "Python API not checked";
		return backend ? `${backend} — ${issue}` : `OpenVSP: ${issue} — r: Check status`;
	}
	return backend ?? "OpenVSP not found — i: Installer choices";
}

function ModelView(props: {
	model: VSPModel | null;
	geoms: VSPGeomInfo[];
	selectedGeom: number;
	onSelectGeom: (idx: number) => void;
	onImport: () => void;
	onRename: () => void;
	onSendToCfd: () => void;
	triangles: () => Triangle[];
}) {
	// Is there a wing to extract a CFD section from? (gates the C shortcut/hint)
	const hasWing = () =>
		props.geoms.some((g) => g.type === "WING" || /wing/i.test(g.name));

	// Live 3D preview of the loaded model, so the Model view isn't a wall of text
	// with a huge empty area — same geometry the Wireframe view shows.
	const [mTick, setMTick] = createSignal(0);
	const mPositions = createMemo(() => {
		const t = props.triangles();
		return t.length ? orientSpanHorizontal(trianglesToPositions(t)) : new Float32Array(0);
	});
	const mBounds = createMemo(() => (mPositions().length ? computeBounds(mPositions()) : null));
	const mLayers = (): SceneLayer[] =>
		mPositions().length ? [{ mesh: { positions: mPositions() }, color: [0.64, 0.68, 0.74], shade: true }] : [];
	const mGrid = createMemo<LineLayer[]>(() => {
		const b = mBounds();
		if (!b) return [];
		const g = buildFeaGrid(b);
		return [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.5 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
		];
	});
	const [mYaw] = createSignal(0.6);
	const [mPitch] = createSignal(0.5);

	useGuardedKeyboard("base", (key) => {

		if (state.focusedPanel !== "main" || state.activeTab !== "vsp") return;

		if (key.name === "i") return void props.onImport();
		if (key.sequence === "R") return void props.onRename();
		if (key.sequence === "C" && hasWing()) return void props.onSendToCfd();
		switch (key.name) {
			case "j":
			case "down":
				if (props.geoms.length > 0) {
					props.onSelectGeom(Math.min(props.selectedGeom + 1, props.geoms.length - 1));
				}
				break;
			case "k":
			case "up":
				props.onSelectGeom(Math.max(props.selectedGeom - 1, 0));
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column" flexGrow={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Model Geometry
			</text>
			<box height={1} />

			<Show
				when={props.model}
				fallback={
					<box flexDirection="column">
						<text fg="#888888">No model loaded.</text>
						<box height={1} />
						<text fg="#666666">Options:</text>
						<text fg="#00ff88">• Press 'i' to import a .vsp3 file</text>
						<text fg="#666666">• Press 'c' to create geometry (or a demo/wing)</text>
						<text fg="#666666">• Press 'o' to open OpenVSP GUI</text>
					</box>
				}
			>
				<box flexDirection="column" flexShrink={0}>
				<box flexDirection="row">
					<text>Name: {props.model!.name}</text>
					<text fg="#556677">  (R: rename · i: import another)</text>
				</box>
				<text fg="#666666">File: {props.model!.filePath || "(unsaved)"}</text>
				<box height={1} />

				<Show when={props.geoms.length > 0} fallback={<text fg="#888888">No geometries in model</text>}>
					<text fg="#888888">Geometries ({props.geoms.length}):</text>
					<For each={props.geoms}>
						{(geom, idx) => (
							<box flexDirection="row">
								<text
									fg={idx() === props.selectedGeom ? "#00ff88" : "#ffffff"}
									attributes={idx() === props.selectedGeom ? TextAttributes.BOLD : 0}
								>
									{idx() === props.selectedGeom ? ">" : " "} {geom.name}
								</text>
								<text fg="#666666"> ({geom.type})</text>
							</box>
						)}
					</For>
					<box height={1} />
					<text fg="#666666">j/k: select geometry</text>
					<Show when={hasWing()}>
						<box height={1} />
						<text fg="#00ff88" attributes={TextAttributes.BOLD}>
							C: send root section → CFD
						</text>
						<text fg="#556677">extracts the wing root airfoil → CFD tab (mesh + solve there)</text>
					</Show>
				</Show>
				</box>
				<box height={1} />
				{/* live 3D preview of the model fills the space below the info */}
				<box
					id="vsp-model-preview"
					flexGrow={1}
					onSizeChange={() => setMTick((v) => v + 1)}
				>
					<Show when={!mPositions().length}>
						<text fg="#556">(press w for the full 3D wireframe)</text>
					</Show>
				</box>
				<KittySceneImage
					layers={mLayers}
					boxId="vsp-model-preview"
					imageId={4732}
					active={() => state.activeTab === "vsp" && !!props.model}
					yaw={mYaw}
					pitch={mPitch}
					lines={mGrid}
					fitBounds={mBounds}
					layoutTick={mTick}
				/>
			</Show>
		</box>
	);
}

function CreateView(props: {
	mode: CreateMode;
	status: VSPServiceStatus | null;
	demoIdx: number;
	paramIdx: number;
	creating: boolean;
	onModeChange: (mode: CreateMode) => void;
	onDemoIdxChange: (idx: number) => void;
	onParamIdxChange: (idx: number) => void;
	onCreateWing: (params: WingParams) => void;
	onCreateFuselage: (params: FuselageParams) => void;
	onCreateDemo: (demo: DemoModel) => void;
}) {
	// Set tabKeyLocal when this component handles Tab key locally
	// This prevents global Tab navigation when cycling create modes
	createEffect(() => {
		const isActive = state.activeTab === "vsp" && state.focusedPanel === "main";
		setTabKeyLocal(isActive);
	});

	// Clean up on unmount
	onCleanup(() => {
		setTabKeyLocal(false);
	});

	const [wingParams, setWingParams] = createSignal<WingParams>({
		name: "MainWing",
		span: 10,
		rootChord: 2,
		tipChord: 1,
		sweep: 0,
		dihedral: 5,
	});

	const [fuselageParams, setFuselageParams] = createSignal<FuselageParams>({
		name: "Fuselage",
		length: 15,
		diameter: 2,
	});

	const wingLabels = ["Name", "Span", "Root Chord", "Tip Chord", "Sweep", "Dihedral"];
	const fuselageLabels = ["Name", "Length", "Diameter"];

	const hasPythonAPI = () => props.status?.pythonApiAvailable ?? false;
	const hasVspscript = () => scriptBridge.isAvailable();

	// Can create if either Python API or vspscript is available
	const canCreate = () => hasPythonAPI() || hasVspscript();

	useGuardedKeyboard("base", (key) => {

		if (state.focusedPanel !== "main" || state.activeTab !== "vsp") return;
		if (props.creating) return;

		// Shift+A → the Aircraft Designer (full airframe). Capital letters arrive as a
		// sequence, not key.name, so check it before the lowercase switch below.
		if (key.sequence === "A") {
			if (canCreate()) openAircraftDesigner();
			return;
		}

		switch (key.name) {
			case "tab":
				// Cycle through modes
				const modes: CreateMode[] = canCreate() ? ["demo", "wing", "fuselage"] : ["demo"];
				const currentIdx = modes.indexOf(props.mode);
				const nextIdx = (currentIdx + 1) % modes.length;
				props.onModeChange(modes[nextIdx]);
				props.onParamIdxChange(0);
				break;
			case "j":
			case "down":
				if (props.mode === "demo") {
					props.onDemoIdxChange(Math.min(props.demoIdx + 1, DEMO_MODELS.length - 1));
				} else if (props.mode === "wing") {
					props.onParamIdxChange(Math.min(props.paramIdx + 1, 5));
				} else {
					props.onParamIdxChange(Math.min(props.paramIdx + 1, 2));
				}
				break;
			case "k":
			case "up":
				if (props.mode === "demo") {
					props.onDemoIdxChange(Math.max(props.demoIdx - 1, 0));
				} else {
					props.onParamIdxChange(Math.max(props.paramIdx - 1, 0));
				}
				break;
			case "return":
				if (props.mode === "demo") {
					props.onCreateDemo(DEMO_MODELS[props.demoIdx]);
				} else if (props.mode === "wing" && canCreate()) {
					props.onCreateWing(wingParams());
				} else if (props.mode === "fuselage" && canCreate()) {
					props.onCreateFuselage(fuselageParams());
				}
				break;
			case "w":
				// Open the multi-section Wing Designer (compose from library airfoils).
				if (canCreate()) openWingDesigner();
				break;
		}
	});

	// --- live preview of whatever's currently selected (demo / wing / fuselage) ---
	// so you SEE what you're about to create before pressing Enter.
	const [previewTick, setPreviewTick] = createSignal(0);
	const previewTris = createMemo<Triangle[]>(() => {
		try {
			if (props.mode === "demo") {
				return presetToTriangles((DEMO_MODELS[props.demoIdx] ?? DEMO_MODELS[0]).preset);
			}
			if (props.mode === "wing") {
				const w = wingParams();
				return wingToTriangles({
					name: w.name, span: w.span, rootChord: w.rootChord,
					tipChord: w.tipChord, sweep: w.sweep, dihedral: w.dihedral,
				});
			}
			const f = fuselageParams();
			return fuselageToTriangles({ name: f.name, length: f.length, diameter: f.diameter });
		} catch {
			return [];
		}
	});
	const previewPositions = createMemo(() => {
		const t = previewTris();
		return t.length ? orientSpanHorizontal(trianglesToPositions(t)) : new Float32Array(0);
	});
	const previewBounds = createMemo(() => (previewPositions().length ? computeBounds(previewPositions()) : null));
	const previewLayers = (): SceneLayer[] =>
		previewPositions().length ? [{ mesh: { positions: previewPositions() }, color: [0.64, 0.68, 0.74], shade: true }] : [];
	const previewGrid = createMemo<LineLayer[]>(() => {
		const b = previewBounds();
		if (!b) return [];
		const g = buildFeaGrid(b);
		return [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.5 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
		];
	});
	const [previewYaw] = createSignal(0.6);
	const [previewPitch] = createSignal(0.5);

	return (
		<box padding={1} flexDirection="column" flexGrow={1}>
			<box flexDirection="row">
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					Create Geometry
				</text>
				<text fg="#556677"> · </text>
				<text fg="#ffcc00" attributes={TextAttributes.BOLD}>w</text>
				<text fg="#556677">: Wing Designer · </text>
				<text fg="#ffcc00" attributes={TextAttributes.BOLD}>A</text>
				<text fg="#556677">: Aircraft Designer (wing+fuselage+tails)</text>
			</box>
			<box height={1} />

			{/* ---- controls: mode + params (compact, hug the top) ---- */}
			<box flexDirection="column" flexShrink={0}>
			{/* Mode Tabs */}
			<box flexDirection="row">
				<text
					fg={props.mode === "demo" ? "#00ff88" : "#666666"}
					attributes={props.mode === "demo" ? TextAttributes.BOLD : 0}
				>
					[Demo]
				</text>
				<Show when={canCreate()}>
					<text> </text>
					<text
						fg={props.mode === "wing" ? "#00ff88" : "#666666"}
						attributes={props.mode === "wing" ? TextAttributes.BOLD : 0}
					>
						[Wing]
					</text>
					<text> </text>
					<text
						fg={props.mode === "fuselage" ? "#00ff88" : "#666666"}
						attributes={props.mode === "fuselage" ? TextAttributes.BOLD : 0}
					>
						[Fuselage]
					</text>
				</Show>
			</box>
			<text fg="#666666">Tab to switch modes</text>
			<box height={1} />

			{/* Creating indicator */}
			<Show when={props.creating}>
				<text fg="#ffaa00">Creating geometry...</text>
				<box height={1} />
			</Show>

			{/* Demo Models */}
			<Show when={props.mode === "demo" && !props.creating}>
				<text fg="#888888">Select a demo model:</text>
				<box height={1} />
				<For each={DEMO_MODELS}>
					{(demo, idx) => (
						<box flexDirection="column">
							<box>
								<text
									fg={idx() === props.demoIdx ? "#00ff88" : "#ffffff"}
									attributes={idx() === props.demoIdx ? TextAttributes.BOLD : 0}
								>
									{idx() === props.demoIdx ? ">" : " "} {demo.name}
								</text>
							</box>
							<Show when={idx() === props.demoIdx}>
								<text fg="#888888">   {demo.description}</text>
							</Show>
						</box>
					)}
				</For>
				<box height={1} />
				<Show when={hasVspscript()}>
					<text fg="#00ff88">Using vspscript to create model</text>
					<text fg="#666666">Tip: Press 'f' in VSP to zoom-to-fit</text>
				</Show>
				<Show when={!hasVspscript() && !hasPythonAPI()}>
					<text fg="#ffaa00">Opens OpenVSP GUI to create manually</text>
				</Show>
			</Show>

			{/* Wing Parameters */}
			<Show when={props.mode === "wing" && !props.creating}>
				<Show when={!canCreate()}>
					<text fg="#ff4444">vspscript or Python API required</text>
					<text fg="#666666">Install OpenVSP fully or use Demo mode</text>
				</Show>
				<Show when={canCreate()}>
					<For each={wingLabels}>
						{(label, idx) => (
							<box flexDirection="row">
								<text
									fg={idx() === props.paramIdx ? "#00ff88" : "#888888"}
									attributes={idx() === props.paramIdx ? TextAttributes.BOLD : 0}
								>
									{idx() === props.paramIdx ? ">" : " "} {label}:
								</text>
								<text fg="#ffffff">
									{" "}
									{idx() === 0
										? wingParams().name
										: idx() === 1
										  ? `${wingParams().span}m`
										  : idx() === 2
										    ? `${wingParams().rootChord}m`
										    : idx() === 3
										      ? `${wingParams().tipChord}m`
										      : idx() === 4
										        ? `${wingParams().sweep}°`
										        : `${wingParams().dihedral}°`}
								</text>
							</box>
						)}
					</For>
				</Show>
			</Show>

			{/* Fuselage Parameters */}
			<Show when={props.mode === "fuselage" && !props.creating}>
				<Show when={!canCreate()}>
					<text fg="#ff4444">vspscript or Python API required</text>
					<text fg="#666666">Install OpenVSP fully or use Demo mode</text>
				</Show>
				<Show when={canCreate()}>
					<For each={fuselageLabels}>
						{(label, idx) => (
							<box flexDirection="row">
								<text
									fg={idx() === props.paramIdx ? "#00ff88" : "#888888"}
									attributes={idx() === props.paramIdx ? TextAttributes.BOLD : 0}
								>
									{idx() === props.paramIdx ? ">" : " "} {label}:
								</text>
								<text fg="#ffffff">
									{" "}
									{idx() === 0
										? fuselageParams().name
										: idx() === 1
										  ? `${fuselageParams().length}m`
										  : `${fuselageParams().diameter}m`}
								</text>
							</box>
						)}
					</For>
				</Show>
			</Show>

			<box height={1} />
			<text fg="#666666">j/k navigate · Enter create · </text>
			<text fg="#667">
				build → the working model (survives tab switches; resets on quit). Save from
				Model view · analyze with a→p.
			</text>
			</box>
			<box height={1} />
			{/* ---- live preview fills the whole area below the controls ---- */}
			<box
				id="vsp-create-preview"
				flexGrow={1}
				onSizeChange={() => setPreviewTick((v) => v + 1)}
			>
				<Show when={!previewPositions().length}>
					<text fg="#556">(preview)</text>
				</Show>
			</box>
			<KittySceneImage
				layers={previewLayers}
				boxId="vsp-create-preview"
				imageId={4730}
				active={() => state.activeTab === "vsp"}
				yaw={previewYaw}
				pitch={previewPitch}
				lines={previewGrid}
				fitBounds={previewBounds}
				layoutTick={previewTick}
			/>
		</box>
	);
}

export function AnalyzeView(props: {
	model: VSPModel | null;
	status: VSPServiceStatus | null;
	results: VSPAeroResult[];
	running: boolean;
	startedAt: () => number;
	onRun: (alphas: number[], mach: number) => void;
}) {
	let panel: BoxRenderable | undefined;
 let controls: ScrollBoxRenderable | undefined;
 const [panelWidth, setPanelWidth] = createSignal(0);
 const showPlot = () => panelWidth() >= 68;
 // Box-reflow half of the graphics responsiveness contract.
	const [plotLayoutTick, setPlotLayoutTick] = createSignal(0);
	const [alpha, setAlpha] = createSignal(5);
	const [mach, setMach] = createSignal(0.3);
	const [sweepMin, setSweepMin] = createSignal(-4);
	const [sweepMax, setSweepMax] = createSignal(12);
	const [sweepStep, setSweepStep] = createSignal(2);
	const [selectedParam, setSelectedParam] = createSignal(0);
	const [plotIdx, setPlotIdx] = createSignal(0);

	// Fields you j/k through and h/l nudge.
	const PARAMS = ["alpha", "mach", "smin", "smax", "sstep"] as const;
	// The α-sweep honors a custom point distribution (Shift+D on Analysis/CFD →
	// analysisSettings.alphaSegments) so ONE distribution drives XFOIL/NeuralFoil/
	// CFD/VSPAERO alike; otherwise the local min/max/step range.
	const usingDist = () => state.analysisSettings.alphaSegments.length > 0;
	const sweepAlphas = (): number[] =>
		usingDist()
			? distributeAlphas(state.analysisSettings.alphaSegments)
			: sweepFromRange(sweepMin(), sweepMax(), sweepStep());
	const adjust = (dir: number): void => {
		switch (PARAMS[selectedParam()]) {
			case "alpha":
				setAlpha((a) => a + dir);
				break;
			case "mach":
				setMach((m) => Math.max(0, Math.min(0.9, Math.round((m + dir * 0.01) * 100) / 100)));
				break;
			case "smin":
				setSweepMin((v) => v + dir);
				break;
			case "smax":
				setSweepMax((v) => v + dir);
				break;
			case "sstep":
				setSweepStep((v) => Math.max(0.5, Math.round((v + dir * 0.5) * 100) / 100));
				break;
		}
	};

	const canAnalyze = () => props.status?.vspaeroAvailable && props.status?.pythonApiAvailable;
	// VSPAERO sweep results → the same CL-α / drag / CM-α / L/D polars as airfoils.
	const specs = createMemo<PlotSpec[]>(() =>
		props.results.length ? vspPolarSpecs(props.results) : [],
	);
	const activeSpec = (): PlotSpec | null =>
		specs()[Math.min(plotIdx(), Math.max(0, specs().length - 1))] ?? null;

	useGuardedKeyboard("base", (key) => {

		if (state.focusedPanel !== "main" || state.activeTab !== "vsp") return;

		if (key.name === "pageup" || key.name === "pagedown") {
   const page = Math.max(1, (controls?.viewport.height ?? 1) - 1);
   controls?.scrollBy(key.name === "pagedown" ? page : -page);
   return;
  }
  if (state.selectedPanel !== "main") return;
  if (["j", "k", "h", "l", "up", "down", "left", "right"].includes(key.name)) controls?.scrollTo(0);

  // Cycle the result polars (CL-α / drag / CM-α / L/D).
		if ((key.sequence === "." || key.sequence === ",") && specs().length > 1) {
			const n = specs().length;
			setPlotIdx((i) => (i + (key.sequence === "." ? 1 : -1) + n) % n);
			return;
		}

		switch (key.name) {
			case "j":
			case "down":
				setSelectedParam((p) => Math.min(p + 1, PARAMS.length - 1));
				break;
			case "k":
			case "up":
				setSelectedParam((p) => Math.max(p - 1, 0));
				break;
			case "h":
			case "left":
				adjust(-1);
				break;
			case "l":
			case "right":
				adjust(1);
				break;
			case "return":
				// Single point at the current alpha.
				if (canAnalyze() && props.model && !props.running) {
					props.onRun([alpha()], mach());
				}
				break;
			case "p":
				// Alpha-sweep polar (fills the CL-α / drag / CM-α / L/D plots) —
				// the editable min/max/step range, or a custom distribution (Shift+D).
				if (canAnalyze() && props.model && !props.running) {
					props.onRun(sweepAlphas(), mach());
				}
				break;
		}
	});

	const reFmt = (re: number): string =>
		re >= 1e6 ? `${(re / 1e6).toFixed(1)}M` : re >= 1e3 ? `${Math.round(re / 1e3)}k` : `${re}`;
	const last = () => props.results[props.results.length - 1];

	return (
		<box ref={(value: BoxRenderable) => { panel = value; }} onSizeChange={() => setPanelWidth(panel?.width ?? 0)} padding={1} flexDirection="column" flexGrow={1} minHeight={0}>
			<text flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>
				VSPAERO Analysis
			</text>
			<box height={1} flexShrink={0} />

			<Show when={!canAnalyze()}>
				<text flexShrink={0} fg="#ff4444">VSPAERO Analysis Unavailable</text>
				<box height={1} flexShrink={0} />
				<text flexShrink={0} fg="#888888">Requirements:</text>
				<text flexShrink={0} fg={props.status?.vspaeroAvailable ? "#00ff88" : "#ff4444"}>
					{props.status?.vspaeroAvailable ? "✓" : "✗"} VSPAERO executable
				</text>
				<text flexShrink={0} fg={props.status?.pythonApiAvailable ? "#00ff88" : "#ff4444"}>
					{props.status?.pythonApiAvailable ? "✓" : "✗"} Python API
				</text>
			</Show>

			<Show when={canAnalyze()}>
				<Show
					when={props.model}
					fallback={
						<box flexGrow={1} justifyContent="center" alignItems="center">
							<text flexShrink={0} fg="#888888">No model — press 'c' to create one (or 'm' to load)</text>
						</box>
					}
				>
					<box flexDirection="row" flexGrow={1} minHeight={0}>
						{/* Left: flow conditions + controls */}
						<scrollbox ref={(value: ScrollBoxRenderable) => { controls = value; }} width={showPlot() ? 32 : "100%"} flexShrink={0} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
       <box flexDirection="column" flexShrink={0}>
       <Show when={!showPlot() && props.results.length > 0}><text flexShrink={0} fg="#888888">Widen for plot</text></Show>
							<text flexShrink={0}
								fg={selectedParam() === 0 ? "#00ff88" : "#c8d0dc"}
								attributes={selectedParam() === 0 ? TextAttributes.BOLD : 0}
							>
								{selectedParam() === 0 ? "> " : "  "}Alpha {alpha()}°
							</text>
							<text flexShrink={0}
								fg={selectedParam() === 1 ? "#00ff88" : "#c8d0dc"}
								attributes={selectedParam() === 1 ? TextAttributes.BOLD : 0}
							>
								{selectedParam() === 1 ? "> " : "  "}Mach {mach().toFixed(2)}
							</text>
							<text flexShrink={0} fg="#888888">{"  "}Re {reFmt(state.analysisSettings.Re)} (settings)</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg="#888888">α-sweep (p):</text>
							<text flexShrink={0}
								fg={selectedParam() === 2 ? "#00ff88" : "#c8d0dc"}
								attributes={selectedParam() === 2 ? TextAttributes.BOLD : 0}
							>
								{selectedParam() === 2 ? "> " : "  "}min {sweepMin()}°
							</text>
							<text flexShrink={0}
								fg={selectedParam() === 3 ? "#00ff88" : "#c8d0dc"}
								attributes={selectedParam() === 3 ? TextAttributes.BOLD : 0}
							>
								{selectedParam() === 3 ? "> " : "  "}max {sweepMax()}°
							</text>
							<text flexShrink={0}
								fg={selectedParam() === 4 ? "#00ff88" : "#c8d0dc"}
								attributes={selectedParam() === 4 ? TextAttributes.BOLD : 0}
							>
								{selectedParam() === 4 ? "> " : "  "}step {sweepStep()}°
							</text>
							<text flexShrink={0} fg="#22dd77">
								{usingDist()
									? `  custom dist: ${sweepAlphas().length} pts`
									: `  = ${sweepAlphas().length} pts`}
							</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg="#666666">j/k field · h/l adjust</text>
							<text flexShrink={0} fg="#666666">Enter: point · p: sweep</text>
							<text flexShrink={0} fg="#555555">ref: auto (first wing)</text>

							<Show when={props.running}>
								<box height={1} flexShrink={0} />
								<OperationTimer
									active={() => props.running}
									label={() => "Running VSPAERO"}
									startedAt={props.startedAt}
									estimateMs={() => Math.max(1, sweepAlphas().length) * 8000}
								/>
							</Show>

							<Show when={props.results.length > 0 && !props.running}>
								<box height={1} flexShrink={0} />
								<text flexShrink={0} fg="#888888">Plots ({props.results.length} pts):</text>
								<For each={specs()}>
									{(s, i) => (
										<text flexShrink={0} fg={i() === plotIdx() ? "#00d0ff" : "#666666"}>
											{(i() === plotIdx() ? "> " : "  ") + s.title}
										</text>
									)}
								</For>
								<text flexShrink={0} fg="#555555">. / , cycle</text>
								<box height={1} flexShrink={0} />
								<Show when={last()}>
									<text flexShrink={0} fg="#888888">latest (α {last()!.alpha.toFixed(1)}°):</text>
									<text flexShrink={0} fg="#c8d0dc">CL {last()!.CL.toFixed(3)}</text>
									<text flexShrink={0} fg="#c8d0dc">
										L/D{" "}
										{vspLiftToDrag(last()!)?.toFixed(1) ?? "unavailable"}
									</text>
								</Show>
							</Show>
						</box>

      </scrollbox>
      <Show when={showPlot()}>
						{/* Right: the plot fills the panel — a placeholder before a run,
						    so the view never looks empty. */}
						<box
							id="vsp-analyze-plot"
							flexGrow={1}
							marginLeft={2}
							onSizeChange={() => setPlotLayoutTick((v) => v + 1)}
						>
							<Show when={specs().length === 0 || displayState.mode !== "graphics"}>
								<box flexGrow={1} justifyContent="center" alignItems="center">
									<text flexShrink={0} fg="#556">
										{specs().length === 0
											? "press p → α-sweep polar (CL-α · drag · CM-α · L/D)"
											: "kitty/sixel graphics needed to draw the plot"}
									</text>
								</box>
							</Show>
						</box>
						<KittyPlotImage
							spec={activeSpec}
							boxId="vsp-analyze-plot"
							imageId={4600}
							layoutTick={plotLayoutTick}
							active={() => state.activeTab === "vsp" && showPlot() && specs().length > 0}
						/>
      </Show>
					</box>
				</Show>
			</Show>
   <text flexShrink={0} fg="#888888">PgUp/PgDn: Scroll</text>
		</box>
	);
}

function ExportView(props: {
	model: VSPModel | null;
	status: VSPServiceStatus | null;
	onExport: (format: ExportFormat) => void;
}) {
	const [selectedFormat, setSelectedFormat] = createSignal(0);
	const formats: ExportFormat[] = ["stl", "obj", "step", "iges", "dxf", "svg"];

	const canExport = () => (props.status?.pythonApiAvailable || scriptBridge.isAvailable()) && props.model;

	useGuardedKeyboard("base", (key) => {

		if (state.focusedPanel !== "main" || state.activeTab !== "vsp") return;

		switch (key.name) {
			case "j":
			case "down":
				setSelectedFormat((f) => Math.min(f + 1, formats.length - 1));
				break;
			case "k":
			case "up":
				setSelectedFormat((f) => Math.max(f - 1, 0));
				break;
			case "return":
				if (canExport()) {
					props.onExport(formats[selectedFormat()]);
				}
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Export Model
			</text>
			<box height={1} />

			<Show when={!props.status?.pythonApiAvailable && !scriptBridge.isAvailable()}>
				<text fg="#ff4444">Python API or vspscript required for export</text>
				<text fg="#666666">Install OpenVSP fully to enable export</text>
			</Show>

			<Show when={props.status?.pythonApiAvailable || scriptBridge.isAvailable()}>
				<Show
					when={props.model}
					fallback={<text fg="#888888">Load a model first</text>}
				>
					<text>Select format:</text>
					<box height={1} />
					<For each={formats}>
						{(fmt, idx) => (
							<box>
								<text
									fg={idx() === selectedFormat() ? "#00ff88" : "#888888"}
									attributes={idx() === selectedFormat() ? TextAttributes.BOLD : 0}
								>
									{idx() === selectedFormat() ? ">" : " "} {fmt.toUpperCase()}
								</text>
							</box>
						)}
					</For>
					<box height={1} />
					<text fg="#666666">j/k: select, Enter: export</text>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Results Panel (Right)
// =============================================================================

export function ResultsPanel(props: {
	status: VSPServiceStatus | null;
	loading: boolean;
	scriptAvailable?: boolean;
	model: VSPModel | null;
	results: VSPAeroResult[];
	installProgress: InstallProgress | null;
}) {
	let details: ScrollBoxRenderable | undefined;
	createEffect(() => { props.results; details?.scrollTo(0); });
	useGuardedKeyboard("base", key => {
		if (state.activeTab !== "vsp" || state.focusedPanel !== "results") return;
		if (key.name !== "pageup" && key.name !== "pagedown") return;
		const page = Math.max(1, (details?.viewport.height ?? 1) - 1);
		details?.scrollBy(key.name === "pagedown" ? page : -page);
	});
	const checked = () => !props.loading && props.status !== null && !props.status.error;
	const canCreate = () => checked() && (props.status?.pythonApiAvailable || props.scriptAvailable);
	const canAnalyze = () => checked() && props.status?.pythonApiAvailable && props.status?.vspaeroAvailable;
	return (
		<box padding={1} flexDirection="column" flexGrow={1} minHeight={0}>
			<text height={1} flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>
				Results / Info
			</text>
			<box height={1} flexShrink={0} />

			<scrollbox ref={(value: ScrollBoxRenderable) => { details = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
			{/* Installation Progress in Results */}
			<Show when={props.installProgress}>
				<text flexShrink={0} fg="#888888">Installation:</text>
				<ProgressBar progress={props.installProgress!.progress} width={12} />
				<text flexShrink={0} fg="#666666">{props.installProgress!.message}</text>
				<box height={1} />
			</Show>

			{/* Analysis Results */}
			<Show when={props.results.length > 0}>
				<For each={props.results}>
					{(r) => (
						<box flexDirection="column" flexShrink={0} marginBottom={1}>
							<text flexShrink={0} fg="#ffffff">α = {r.alpha.toFixed(1)}°</text>
							<text>CL = {r.CL.toFixed(4)}</text>
							<text>CD = {(r.CDtot ?? r.CDi).toFixed(5)}</text>
							<text flexShrink={0} fg="#666666">{`CDi = ${r.CDi.toFixed(5)}`}</text>
							<text>CM = {r.CMy.toFixed(4)}</text>
							{/* L/D from the actual coefficients (VLM = induced drag,
							    so this is the inviscid upper bound); E is separately
							    the span-efficiency factor — the old code showed E
							    labelled as "L/D", which read ~1.1 instead of ~110. */}
							<text flexShrink={0} fg="#00ff88">
								L/D = {vspLiftToDrag(r)?.toFixed(1) ?? "unavailable"}
							</text>
       <text flexShrink={0} fg="#888888">{r.CDtot != null && r.CDtot > r.CDi ? "drag: total" : "drag: induced"}</text>
       <text flexShrink={0} fg="#888888">e (span eff.)</text>
       <text flexShrink={0} fg="#888888">{r.E == null ? "unavailable" : r.E.toFixed(3)}</text>
							<text flexShrink={0} fg={r.converged == null ? "#ffaa00" : r.converged ? "#00ff88" : "#ff4444"}>
								{r.converged == null ? "Convergence unverified" : r.converged ? "Converged" : "Not Converged"}
							</text>
						</box>
					)}
				</For>
			</Show>

			{/* Before a run, keep the panel useful: the loaded model + a next step,
			    instead of a lone "No analysis results yet". */}
			<Show when={props.results.length === 0 && !props.installProgress}>
				<Show
					when={props.model}
					fallback={
						<box flexDirection="column">
							<text flexShrink={0} fg="#888888">No model yet.</text>
							<box height={1} />
							<Show when={canCreate()}><text flexShrink={0} fg="#888888">c: Create geometry</text></Show>
							<Show when={canAnalyze()}><text flexShrink={0} fg="#888888">a: Run VSPAERO</text></Show>
							<Show when={checked() && !canCreate()}><text flexShrink={0} fg="#888888">s: Setup details</text></Show>
						</box>
					}
				>
					<text flexShrink={0} fg="#888888">Model</text>
					<text flexShrink={0} fg="#ffffff">{props.model!.name}</text>
					<box height={1} />
					<text flexShrink={0} fg="#888888">Geometry ({props.model!.geometries.length}):</text>
					<For each={props.model!.geometries}>
						{(g) => (
							<box flexDirection="row">
								<text flexShrink={0} fg="#c8d0dc">• {g.name}</text>
								<text flexShrink={0} fg="#666666"> ({g.type.toLowerCase()})</text>
							</box>
						)}
					</For>
					<box height={1} />
					<Show when={canAnalyze()}>
						<text flexShrink={0} fg="#00ff88">Ready — press 'a', then p for a polar</text>
					</Show>
				</Show>
			</Show>

			</scrollbox>
			{/* Keybindings */}
			<text height={1} flexShrink={0} fg="#888888">PgUp/PgDn</text>
			<text height={1} flexShrink={0} fg="#888888">Esc: View keys</text>
			<text height={1} flexShrink={0} fg="#888888">h/l: Panels</text>
			<text height={1} flexShrink={0} fg="#888888">r: Check</text>
			<Show when={checked() && props.status?.executablePath}><text height={1} flexShrink={0} fg="#888888">o: GUI</text></Show>
		</box>
	);
}

// =============================================================================
// Main VSP Tab Component
// =============================================================================

// Demo swept-tapered wing so the 3D view shows something even before an OpenVSP
// model is loaded/exported. (x chordwise, y spanwise, z thickness.)
const DEMO_WING: Triangle[] = (() => {
	const t = 0.12;
	const v: [number, number, number][] = [
		[0, 0, 0], [1, 0, 0], [1, 0, t], [0, 0, t],
		[0.8, 3, 0], [1.3, 3, 0], [1.3, 3, t], [0.8, 3, t],
	];
	const faces = [
		[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7],
		[0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
		[1, 2, 6], [1, 6, 5], [0, 3, 7], [0, 7, 4],
	];
	return faces.map((f) => [v[f[0]], v[f[1]], v[f[2]]] as Triangle);
})();

/** Flatten triangles to GPU positions (3 floats/vertex, 3 verts/triangle). */
function trianglesToPositions(tris: Triangle[]): Float32Array {
	const out = new Float32Array(tris.length * 9);
	let o = 0;
	for (const t of tris) {
		for (const v of t) {
			out[o++] = v[0];
			out[o++] = v[1];
			out[o++] = v[2];
		}
	}
	return out;
}

/**
 * In-terminal 3D model view — a braille fallback with a crisp kitty image painted
 * over it. `s` toggles wireframe ↔ GPU solid-shaded (the same WebGPU pipeline that
 * renders the CFD fields, so dense models rotate smoothly). Focus the centre panel,
 * then arrows rotate.
 */
// =============================================================================
// Structures (FEA) View — build + mesh internal wing structure, in the terminal
// =============================================================================
function StructuresView(props: { status: VSPServiceStatus | null; triangles?: Triangle[] }) {
	// Box-reflow half of the graphics responsiveness contract.
	const [feaLayoutTick, setFeaLayoutTick] = createSignal(0);
	const [field, setField] = createSignal<ResultField>("vonMises");
	const [deform, setDeform] = createSignal(true);
	const material = () => FEA_MATERIALS[matIdx()];
	// Design load — editable so you size for YOUR aircraft, not a hardcoded 100 kg.
	// The solve + wizard both use these; the design lift is n·W (weightKg·g·n).
	const DISTRIBUTIONS: LoadDistribution[] = ["elliptical", "uniform", "tip"];
	const distribution = (): LoadDistribution => DISTRIBUTIONS[distIdx()];
	const designLoad = (): number => weightKg() * 9.81 * loadFactor();
	const [busy, setBusy] = createSignal(false);
	const [startedAt, setStartedAt] = createSignal(0);
	const [msg, setMsg] = createSignal("");
	// Default camera: a 3/4 view of the (span-horizontal) wing so the planform,
	// ribs/spars and thickness all read — not the old edge-on vertical blade.
	const [yaw, setYaw] = createSignal(0.45);
	const [pitch, setPitch] = createSignal(0.6);
	const drag = createDragRotate(setYaw, setPitch);
	const [zoom, setZoom] = createSignal(1);
	const [showGrid, setShowGrid] = createSignal(true);
	const resetView = (): void => {
		setYaw(0.45);
		setPitch(0.6);
		setZoom(1);
	};

	// The solved result coloured by the chosen field, optionally on the deformed
	// shape (auto-scaled so the bending is visible). Falls back to the raw mesh.
	const resultMesh = createMemo(() => {
		const s = solve();
		if (!s?.success || !s.model || !s.results) return null;
		const radius = computeBounds(
			feaBuildResultMesh(s.model, s.results, field()).mesh.positions,
		).radius;
		const scale =
			deform() && s.maxDisp ? (0.18 * radius) / Math.max(1e-9, s.maxDisp) : 0;
		return feaBuildResultMesh(s.model, s.results, field(), { deformScale: scale });
	});
	const fmtSci = (v: number): string =>
		Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-2)
			? v.toExponential(1)
			: v.toFixed(2);

	const current = () => structs()[selStruct()];
	const parts = () => current()?.parts ?? [];
	const active = () => state.activeTab === "vsp" && !isAnyOverlayOpen();

	// Span-horizontal versions for the renderer (see fea-preview). Memoised so the
	// coordinate permutation runs once per mesh, not on every paint.
	const displayMesh = createMemo((): GpuMesh | null => {
		const m = gpuMesh();
		return m ? { positions: orientSpanHorizontal(m.positions), scalars: m.scalars } : null;
	});
	const displayResult = createMemo((): GpuMesh | null => {
		const r = resultMesh();
		return r
			? { positions: orientSpanHorizontal(r.mesh.positions), scalars: r.mesh.scalars }
			: null;
	});
	// Live structure preview (wing + ribs/spars) shown BEFORE meshing, so a rib
	// shows the instant you add it instead of an empty panel + a stale list.
	const preview = createMemo(() => {
		const tris = props.triangles;
		if (!tris || tris.length === 0) return null;
		return buildStructurePreview(tris, parts());
	});
	// Bounds of whatever's on screen (result → mesh → preview), for the grid + zoom.
	const sceneBounds = createMemo((): Bounds | null => {
		const dr = displayResult();
		if (dr) return computeBounds(dr.positions);
		const dm = displayMesh();
		if (dm) return computeBounds(dm.positions);
		const pv = preview();
		return pv ? computeBounds(pv.wing) : null;
	});
	const gridInfo = createMemo(() => {
		const b = sceneBounds();
		return b ? buildFeaGrid(b) : null;
	});
	// The scene layers currently shown (solved result → raw mesh → pre-mesh preview).
	// Shared by the live view and the PNG export so they match.
	const feaLayers = (): SceneLayer[] => {
		const dr = displayResult();
		if (dr) return [{ mesh: dr }];
		const dm = displayMesh();
		if (dm) return [{ mesh: dm, color: FEA_MESH_COLOR, shade: true }];
		const pv = preview();
		if (pv) {
			const ls: SceneLayer[] = [
				{ mesh: { positions: pv.wing }, color: [0.5, 0.55, 0.62], shade: true },
			];
			if (pv.ribs.length) ls.push({ mesh: { positions: pv.ribs }, color: [0.25, 0.85, 0.5] });
			if (pv.spars.length) ls.push({ mesh: { positions: pv.spars }, color: [1, 0.72, 0.25] });
			return ls;
		}
		return [];
	};
	const gridLines = createMemo((): LineLayer[] => {
		if (!showGrid()) return [];
		const g = gridInfo();
		if (!g) return [];
		return [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.55 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] }, // span (X) red
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] }, // up (Y) green
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] }, // chord (Z) blue
		];
	});
	const apiOk = () => props.status?.pythonApiAvailable ?? false;

	const refresh = async (): Promise<void> => {
		const [sres, gres] = await Promise.all([feaListStructures(), feaListGeoms()]);
		const list = sres.success ? (sres.data ?? []) : [];
		replaceFeaStructures(list);
		setGeomIds(gres.success ? (gres.data ?? []) : []);
		setSelStruct((i) => Math.max(0, Math.min(i, list.length - 1)));
		setSelPart((i) => Math.max(0, Math.min(i, (list[selStruct()]?.parts.length ?? 1) - 1)));
		if (!sres.success && sres.error) setMsg(sres.error);
	};

	onMount(() => {
		if (!apiOk()) {
			setMsg("OpenVSP Python API not available — install it from the Status panel.");
			return;
		}
		setMsg("Loading structures…");
		refresh().then(() => setMsg(structs().length ? "" : "No structures yet — press n to add one."));
	});

	// Re-list when the OpenVSP GUI closes (it may have added structures). Skip the
	// initial run — onMount already loaded.
	let seenReload = false;
	createEffect(() => {
		const epoch = vspReloadEpoch();
		if (!seenReload) {
			seenReload = true;
			return;
		}
		if (epoch >= 0 && apiOk()) {
			setMsg("Reloading structures from OpenVSP…");
			refresh().then(() => setMsg(`Reloaded ${structs().length} structure(s) from OpenVSP`));
		}
	});

	// Re-apply the structure's parts onto the result panel hint as selection moves.
	const applyResult = (r: PythonScriptResult<FeaStructure>): boolean => {
		if (r.success && r.data) {
			updateFeaStructures((prev) => {
				const next = [...prev];
				next[selStruct()] = r.data as FeaStructure;
				return next;
			});
			return true;
		}
		setMsg(r.error ?? "operation failed");
		return false;
	};

	const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
		if (busy() || !apiOk()) return;
		setStartedAt(Date.now());
		setBusy(true);
		setMsg(label);
		try {
			await fn();
		} catch (err) {
			setMsg(String(err));
		} finally {
			setBusy(false);
		}
	};

	// Clear the mesh/solve render state — call when switching to a DIFFERENT
	// structure (add / recreate / tab) so the 3D shows the new structure's part
	// preview instead of the previous structure's stale FEM mesh/result.
	const clearMeshState = (): void => {
		invalidateFeaMesh();
	};

	const addStructure = (): Promise<void> =>
		run("Adding structure…", async () => {
			// Attach to the WING, not geomIds()[0] (often the fuselage) — ribs/spars
			// on a fuselage structure segfault OpenVSP's mesher, which is what made
			// "add rib" silently do nothing. Fall back to the first geom if unnamed.
			const geoms = geomIds();
			const wing = geoms.find((g) => /wing/i.test(g.name)) ?? geoms[0];
			const gid = wing?.id;
			if (!gid) {
				setMsg("Create a wing first (Create panel · c).");
				return;
			}
			const r = await feaAddStructure(gid, { name: `Struct ${structs().length + 1}` });
			if (!r.success || !r.data) {
				setMsg(r.error ?? "add failed");
				return;
			}
			// Auto-brace: a bare skin is under-constrained and CalculiX's SPOOLES
			// solver can't factor it ("singular"), which is why the wizard/solve used
			// to fail out of the box. Add 3 ribs + a forward spar so the new structure
			// meshes AND solves immediately; the user can still add/move/delete.
			setMsg("Adding structure + bracing…");
			for (const loc of [0.25, 0.5, 0.75]) {
				await feaAddPart(r.data.geomId, r.data.index, "rib", { location: loc });
			}
			await feaAddPart(r.data.geomId, r.data.index, "spar", { location: 0.3 });
			await refresh();
			clearMeshState(); // fresh structure → show its preview, not a stale mesh
			setSelStruct(structs().length - 1);
			setMsg(`Added ${r.data.name} + 3 ribs + spar — ready to mesh (m) / wizard (w)`);
		});

	const addRib = (): Promise<void> =>
		run("Adding rib…", async () => {
			const s = current();
			if (!s) {
				setMsg("Add a structure first (press n — needs a wing from Create · c).");
				return;
			}
			const ribN = s.parts.filter((p) => p.type === "rib").length;
			const loc = 0.2 + 0.15 * (ribN % 5); // 0.20…0.80 spanwise
			if (applyResult(await feaAddPart(s.geomId, s.index, "rib", { location: loc }))) {
				setSelPart(parts().length - 1);
				setMsg(`Rib @ ${loc.toFixed(2)} span`);
			}
		});

	const addSpar = (): Promise<void> =>
		run("Adding spar…", async () => {
			const s = current();
			if (!s) {
				setMsg("Add a structure first (press n — needs a wing from Create · c).");
				return;
			}
			const sparN = s.parts.filter((p) => p.type === "spar").length;
			// Keep spars forward of mid-chord — aft spars cross the thin TE and crash
			// the OpenVSP mesher.
			const loc = Math.min(0.42, 0.25 + 0.08 * sparN);
			if (applyResult(await feaAddPart(s.geomId, s.index, "spar", { location: loc }))) {
				setSelPart(parts().length - 1);
				setMsg(`Spar @ ${loc.toFixed(2)} chord`);
			}
		});

	const deleteSelected = (): Promise<void> =>
		run("Deleting part…", async () => {
			const s = current();
			const p = parts()[selPart()];
			if (!s || !p) return;
			if (p.isSkin) {
				setMsg("Can't delete the skin part.");
				return;
			}
			if (applyResult(await feaDeletePart(s.geomId, s.index, p.id))) {
				setSelPart((i) => Math.max(0, Math.min(i, parts().length - 1)));
				setMsg(`Deleted ${p.name}`);
			}
		});

	const nudge = (delta: number): Promise<void> =>
		run("Moving part…", async () => {
			const s = current();
			const p = parts()[selPart()];
			if (!s || !p || p.isSkin || p.relLocation == null) return;
			// Clamp to the part's meshable range (spars are capped short of the TE).
			const loc = feaSafePartLocation(p.type, p.relLocation + delta);
			if (applyResult(await feaSetPartLocation(s.geomId, s.index, p.id, loc, p.type))) {
				setMsg(`${p.name} → ${loc.toFixed(2)}`);
			}
		});

	const meshIt = (): Promise<void> =>
		run("Meshing… (this can take a few seconds)", async () => {
			const s = current();
			if (!s) {
				setMsg("Nothing to mesh — add a structure first (press n).");
				return;
			}
			setGpuMesh(null);
			setSolve(null); // a fresh mesh invalidates any prior solve
			const r = await feaComputeMesh(s.geomId, s.index);
			if (!r.success || !r.data) {
				setMesh(null);
				setMsg(r.error ?? "mesh failed");
				return;
			}
			setMesh(r.data);
			setGpuMesh(loadFeaMesh(r.data.stlPath)?.mesh ?? null);
			setMsg(`Meshed: ${r.data.nodes.toLocaleString()} nodes · ${r.data.elements.toLocaleString()} elements`);
			recordRun("mesh");
		});

	// A structure with only its skin (no ribs/spars) is under-constrained, and
	// CalculiX's SPOOLES solver crashes on it — guard with a clear message so the
	// user adds bracing instead of waiting on a doomed solve.
	const hasBracing = (s: FeaStructure): boolean =>
		s.parts.some((p) => p.type === "rib" || p.type === "spar");

	const solveIt = (): Promise<void> =>
		run("Solving (CalculiX)…", async () => {
			const cur = current();
			if (!cur) {
				setMsg("Nothing to solve — add a structure first (press n).");
				return;
			}
			if (!hasBracing(cur)) {
				setMsg("Add a rib or spar first — a bare skin is under-braced and the solver will crash.");
				return;
			}
			let m = mesh();
			if (!m) {
				// Mesh first if the user jumped straight to solve.
				const s = current();
				if (!s) {
					setMsg("Nothing to solve — add a structure first (press n).");
					return;
				}
				setMsg("Meshing for solve…");
				const mr = await feaComputeMesh(s.geomId, s.index);
				if (!mr.success || !mr.data) {
					setMsg(mr.error ?? "mesh failed");
					return;
				}
				setMesh(mr.data);
				setGpuMesh(loadFeaMesh(mr.data.stlPath)?.mesh ?? null);
				m = mr.data;
			}
			const r = await feaSolve(m.calculixPath, {
				load: designLoad(),
				material: material(),
				loadDistribution: distribution(),
			});
			if (!r.success) {
				setSolve(null);
				setMsg(r.error ?? "solve failed");
				return;
			}
			setSolve(r);
			const sf = feaSafetyFactor(r);
			setMsg(
				`Solved (${material().name}) · σ_vm ${(r.maxVonMises! / 1e6).toFixed(2)} MPa · ` +
					`δ ${(r.maxDisp! * 1000).toFixed(1)} mm` +
					(sf != null ? ` · SF ${sf.toFixed(1)}` : "") +
					` · t/d/c field/deform/material`,
			);
			recordRun("solve");
		});

	const cycleField = (): void => {
		if (!solve()) return;
		setField((f) => (f === "vonMises" ? "displacement" : "vonMises"));
	};
	// Cycle material; re-solve if a result is already up so the change is visible.
	const cycleMaterial = (): void => {
		const hadSolve = solve() !== null;
		setMatIdx((i) => (i + 1) % FEA_MATERIALS.length);
		if (hadSolve) void solveIt(); // re-solve so the SF/verdict updates for the new material
		else
			setMsg(
				`Material → ${material().name} · yield ${(material().yield / 1e6).toFixed(0)} MPa · E ${(material().E / 1e9).toFixed(0)} GPa (solve to see the effect)`,
			);
	};

	// Render the current scene (mesh/preview + grid) to a PNG at W×H — the shared
	// render path for the `e` export and the history thumbnail. Null = nothing drawn.
	const renderScenePng = (W: number, H: number): Uint8Array | null => {
		const layers = feaLayers();
		if (!layers.length) return null;
		const raster = layers.map((l, i) => ({
			positions: l.mesh.positions,
			scalars: l.mesh.scalars,
			color: l.color,
			shade: l.shade,
			overlay: i > 0,
		}));
		const rgba = rasterizeScene(raster, {
			width: W,
			height: H,
			yaw: yaw(),
			pitch: pitch(),
			zoom: zoom(),
			lines: gridLines(),
			fitBounds: sceneBounds() ?? undefined,
			supersample: 2,
		});
		return encodePng(rgba, W, H);
	};

	// Log a run (mesh/solve/wizard) to the history store — a summary + a thumbnail
	// render so it can be revisited, recreated and exported later. Best-effort: a
	// history write must never break the actual solve, so it swallows its errors.
	const recordRun = (kind: FeaRun["kind"], pass?: boolean): void => {
		try {
			const id = String(Date.now());
			const cur = current();
			const sv = solve();
			const m = mesh();
			let thumb: string | undefined;
			const png = renderScenePng(1280, 720);
			if (png) {
				mkdirSync(feaThumbsDir(), { recursive: true });
				thumb = `${id}.png`;
				writeFileSync(join(feaThumbsDir(), thumb), png);
			}
			saveFeaRun({
				id,
				savedAt: Number(id),
				kind,
				geomName: cur?.geomName,
				structName: cur?.name,
				parts: parts().map((p) => ({
					type: p.type,
					isSkin: p.isSkin,
					relLocation: p.relLocation ?? null,
				})),
				material: material().name,
				weightKg: weightKg(),
				loadFactor: loadFactor(),
				distribution: distribution(),
				designLoadN: designLoad(),
				nodes: sv?.nodes ?? m?.nodes,
				elements: sv?.elements ?? m?.elements,
				maxVonMisesMPa: sv?.maxVonMises != null ? sv.maxVonMises / 1e6 : undefined,
				maxDispMm: sv?.maxDisp != null ? sv.maxDisp * 1000 : undefined,
				safetyFactor: kind === "mesh" || !sv ? undefined : (feaSafetyFactor(sv) ?? null),
				pass: kind === "wizard" ? pass : undefined,
				thumb,
			});
		} catch {
			/* history is best-effort */
		}
	};

	// Recreate a run's structure — rebuild its parts onto a fresh structure so you
	// can re-mesh / re-solve. Driven by the history overlay via feaRecreateRequest.
	const recreateFrom = (r: FeaRun): Promise<void> =>
		run(`Recreating ${r.structName ?? "structure"}…`, async () => {
			const gid = geomIds()[0]?.id;
			if (!gid) {
				setMsg("No wing to attach to — create one in Create · c first.");
				return;
			}
			const sr = await feaAddStructure(gid, { name: `${r.structName ?? "Struct"} (recreated)` });
			if (!sr.success || !sr.data) {
				setMsg(sr.error ?? "recreate failed");
				return;
			}
			let added = 0;
			for (const p of r.parts) {
				if (p.isSkin) continue; // the skin exists by default on a new structure
				const res = await feaAddPart(sr.data.geomId, sr.data.index, p.type as FeaPartType, {
					location: p.relLocation ?? undefined,
				});
				if (res.success) added++;
			}
			await refresh();
			clearMeshState(); // show the recreated structure's preview, not the old mesh
			setSelStruct(structs().length - 1);
			setSelPart(0);
			setMsg(`Recreated ${r.structName ?? "structure"} · ${added} part${added === 1 ? "" : "s"} — m to mesh, s to solve`);
		});

	// One-shot channel from the history overlay: rebuild the requested run's structure.
	createEffect(() => {
		if (state.feaRecreateRequest) {
			const req = consumeFeaRecreate();
			if (req) void recreateFrom(req);
		}
	});

	// Export the current render (PNG, exactly what's on screen incl. grid) + the
	// solved per-node results (CSV) + a run summary (JSON) to <data>/fea-exports.
	const exportIt = (): Promise<void> =>
		run("Exporting…", async () => {
			const png = renderScenePng(1600, 900);
			if (!png) {
				setMsg("Nothing to export yet — add/preview a structure or mesh first.");
				return;
			}
			const dir = join(getDataDir(), "fea-exports");
			mkdirSync(dir, { recursive: true });
			const base = join(dir, `fea-${Date.now()}`);
			await Bun.write(`${base}.png`, png);
			let extra = "";
			const sv = solve();
			if (sv?.success && sv.model && sv.results) {
				await Bun.write(`${base}.csv`, feaResultsCsv(sv.model, sv.results));
				await Bun.write(
					`${base}.json`,
					JSON.stringify(
						feaSummary(sv, {
							material: material().name,
							weightKg: weightKg(),
							loadFactor: loadFactor(),
							loadDistribution: distribution(),
							designLoadN: designLoad(),
							parts: parts().map((p) => ({
								type: p.type,
								relLocation: p.relLocation,
								isSkin: p.isSkin,
							})),
						}),
						null,
						2,
					),
				);
				extra = " + csv + json";
			}
			setMsg(`Exported: ${base}.png${extra}`);
		});

	// Aero-structural sizing wizard: size for the editable flight load (weight × n)
	// with the chosen lift distribution + material, and report the margin vs target.
	const wizardIt = (): Promise<void> =>
		run(`Aero-structural sizing (${weightKg()} kg · ${loadFactor()} g)…`, async () => {
			const cur = current();
			if (!cur) {
				setMsg("Add a structure first (press n — needs a wing from Create · c).");
				return;
			}
			if (!hasBracing(cur)) {
				setMsg("Add a rib or spar first — a bare skin is under-braced and the solver will crash.");
				return;
			}
			let m = mesh();
			if (!m) {
				const st = current();
				if (!st) {
					setMsg("Add a structure first (press n — needs a wing from Create · c).");
					return;
				}
				const mr = await feaComputeMesh(st.geomId, st.index);
				if (!mr.success || !mr.data) {
					setMsg(mr.error ?? "mesh failed");
					return;
				}
				setMesh(mr.data);
				setGpuMesh(loadFeaMesh(mr.data.stlPath)?.mesh ?? null);
				m = mr.data;
			}
			const r = await feaAeroStructural(m.calculixPath, {
				weightKg: weightKg(),
				loadFactor: loadFactor(),
				material: material(),
				targetSF: targetSF(),
				loadDistribution: distribution(),
			});
			if (!r.success) {
				setMsg(r.error ?? "wizard failed");
				return;
			}
			setSolve(r);
			const sf = feaSafetyFactor(r);
			setMsg(
				`${r.pass ? "PASS" : "FAIL"} · ${material().name} · load ${(r.designLoad! / 1000).toFixed(1)} kN (n=${r.loadFactor}) · ` +
					`σ ${(r.maxVonMises! / 1e6).toFixed(1)} MPa · SF ${sf?.toFixed(1)} vs ${r.targetSF}`,
			);
			recordRun("wizard", r.pass);
		});

	useKeyboard((key) => {
		if (state.activeTab !== "vsp" || isAnyOverlayOpen()) return;
		if (state.focusedPanel !== "main") return;
		// Symbol keys (don't collide with the letter actions or the global 'g'
		// graphics preview): [ ] weight · , . load factor · - = zoom · 0 reset.
		if (key.sequence === "[") return void setWeightKg((w) => Math.max(1, w - 10));
		if (key.sequence === "]") return void setWeightKg((w) => w + 10);
		if (key.sequence === ",") return void setLoadFactor((n) => Math.max(1, Math.round((n - 0.5) * 10) / 10));
		if (key.sequence === ".") return void setLoadFactor((n) => Math.min(9, Math.round((n + 0.5) * 10) / 10));
		if (key.sequence === "-") return void setZoom((z) => Math.max(0.3, Math.round((z / 1.25) * 100) / 100));
		if (key.sequence === "=") return void setZoom((z) => Math.min(6, Math.round(z * 1.25 * 100) / 100));
		if (key.sequence === "0") return void resetView();
		if (key.sequence === "G") return void setShowGrid((v) => !v);
		if (key.sequence === "H") return void openFeaHistory();
		switch (key.name) {
			case "v":
				setDistIdx((i) => (i + 1) % DISTRIBUTIONS.length);
				break;
			case "j":
			case "down":
				if (key.name === "down" && (gpuMesh() || resultMesh())) setPitch((p) => p + 0.12);
				else setSelPart((i) => Math.min(i + 1, parts().length - 1));
				break;
			case "k":
			case "up":
				if (key.name === "up" && (gpuMesh() || resultMesh())) setPitch((p) => p - 0.12);
				else setSelPart((i) => Math.max(i - 1, 0));
				break;
			case "left":
				setYaw((y) => y - 0.15);
				break;
			case "right":
				setYaw((y) => y + 0.15);
				break;
			case "tab":
				if (structs().length) {
					setSelStruct((i) => (i + 1) % structs().length);
					setSelPart(0);
					clearMeshState(); // different structure → drop the prior mesh/result
				}
				break;
			case "n":
				void addStructure();
				break;
			case "b":
				void addRib();
				break;
			case "p":
				void addSpar();
				break;
			case "h":
				void nudge(-0.05);
				break;
			case "l":
				void nudge(0.05);
				break;
			case "x":
				void deleteSelected();
				break;
			case "m":
				void meshIt();
				break;
			case "s":
				void solveIt();
				break;
			case "w":
				void wizardIt();
				break;
			case "t":
				cycleField();
				break;
			case "d":
				setDeform((v) => !v);
				break;
			case "c":
				cycleMaterial();
				break;
			case "r":
				void refresh();
				break;
			case "e":
				void exportIt();
				break;
			case "i":
				openFeaExplain();
				break;
			case "o":
				openFeaSettings();
				break;
		}
	});

	// Result readouts — derived from the solve so the panel shows a clear, colour-
	// coded verdict (σ vs yield, SF vs target, PASS/FAIL) instead of a transient line.
	const sf = (): number | null => {
		const s = solve();
		return s ? feaSafetyFactor(s) : null;
	};
	const sfColor = (): string => {
		const s = sf();
		if (s == null) return "#888888";
		if (s >= targetSF()) return "#00ff88";
		return s >= 1 ? "#ffaa00" : "#ff6666";
	};
	const stressColor = (): string => {
		const s = solve();
		if (!s?.maxVonMises) return "#888888";
		const ratio = s.maxVonMises / material().yield;
		if (ratio < 0.66) return "#00ff88";
		return ratio < 1 ? "#ffaa00" : "#ff6666";
	};
	const passes = (): boolean | null => {
		const s = sf();
		return s == null ? null : s >= targetSF();
	};
	// A distinct colour per material so cycling (c) is instantly visible.
	const MAT_COLORS = ["#8fbcd4", "#5fa8d3", "#c0d860", "#d0a0e0", "#60d0b0", "#a0c0e0", "#d0b070"];
	const matColor = (): string => MAT_COLORS[matIdx() % MAT_COLORS.length];

	// Consolidated wizard/solve inputs for the settings overlay (o) — one editable
	// field per line, the same knobs the inline keys drive.
	const r1 = (n: number): number => Math.round(n * 10) / 10;
	const feaFields = [
		{
			label: "Weight",
			value: () => `${weightKg()} kg`,
			dec: () => setWeightKg((w) => Math.max(1, w - 10)),
			inc: () => setWeightKg((w) => w + 10),
		},
		{
			label: "Load factor (n)",
			value: () => `${loadFactor()} g`,
			dec: () => setLoadFactor((n) => Math.max(1, r1(n - 0.5))),
			inc: () => setLoadFactor((n) => Math.min(9, r1(n + 0.5))),
		},
		{
			label: "Lift distribution",
			value: () => distribution(),
			dec: () => setDistIdx((i) => (i - 1 + DISTRIBUTIONS.length) % DISTRIBUTIONS.length),
			inc: () => setDistIdx((i) => (i + 1) % DISTRIBUTIONS.length),
		},
		{
			label: "Material",
			value: () => material().name,
			dec: () => setMatIdx((i) => (i - 1 + FEA_MATERIALS.length) % FEA_MATERIALS.length),
			inc: () => setMatIdx((i) => (i + 1) % FEA_MATERIALS.length),
		},
		{
			label: "Target safety factor",
			value: () => targetSF().toFixed(1),
			dec: () => setTargetSF((v) => Math.max(1, r1(v - 0.1))),
			inc: () => setTargetSF((v) => Math.min(5, r1(v + 0.1))),
		},
	];
	const [feaSetSel, setFeaSetSel] = createSignal(0);
	useGuardedKeyboard("fea-settings", (key) => {
		// Close on Esc/q only — NOT `o`: the opening `o` keypress is still in flight
		// when this guarded handler first runs, so an `o`-to-close would slam it shut
		// the instant it opened.
		if (key.name === "escape" || key.name === "q") return closeFeaSettings();
		if (key.name === "j" || key.name === "down")
			return void setFeaSetSel((i) => Math.min(feaFields.length - 1, i + 1));
		if (key.name === "k" || key.name === "up")
			return void setFeaSetSel((i) => Math.max(0, i - 1));
		if (key.name === "h" || key.name === "left") return void feaFields[feaSetSel()].dec();
		if (key.name === "l" || key.name === "right") return void feaFields[feaSetSel()].inc();
		if (key.name === "return" || key.name === "w") {
			closeFeaSettings();
			void wizardIt();
		}
	});

	return (
		<box padding={1} flexDirection="column" flexGrow={1}>
			<box flexDirection="row">
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					FEA Structures
				</text>
				<text fg="#ffaa00"> · in development</text>
			</box>
			<text fg="#666666">
				build: n:struct b:rib p:spar h/l:move x:del · run: m:mesh s:solve w:wizard e:export · i:help
			</text>
			<text fg="#666666">
				load: c:material v:dist [/]:weight ,/.:factor o:settings · view: drag/arrows:rotate -/=:zoom 0:reset G:grid t:field d:deform · H:history
			</text>
			<box height={1} />
			<Show
				when={apiOk()}
				fallback={<text fg="#ff8800">OpenVSP Python API not available — see Status panel.</text>}
			>
				<Show when={structs().length} fallback={<text fg="#888888">No structures. Press n (needs a wing — Create · c). New to this? Press i for a plain-language guide.</text>}>
					<text fg="#aaaaaa">
						Structure {selStruct() + 1}/{structs().length}: {current()?.name} on {current()?.geomName}
					</text>
					<box flexDirection="column" marginTop={1}>
						<For each={parts()}>
							{(p, i) => (
								<text
									fg={i() === selPart() ? "#00ff88" : "#cccccc"}
									attributes={i() === selPart() ? TextAttributes.BOLD : undefined}
								>
									{i() === selPart() ? "▸ " : "  "}
									{feaPartTypeLabel(p.type)}
									{p.isSkin ? " (skin)" : ""}
									{p.relLocation != null ? `  @ ${p.relLocation.toFixed(2)}` : ""}
								</text>
							)}
						</For>
					</box>
					{/* Inputs — load + material, clearly labelled and always visible. */}
					<box height={1} />
					<box flexDirection="row">
						<text fg="#88aaff">Load  </text>
						<text fg="#cccccc">
							{weightKg()} kg × {loadFactor()} g = {(designLoad() / 1000).toFixed(1)} kN · {distribution()}{" "}
							· target SF {targetSF().toFixed(1)}
						</text>
					</box>
					<box flexDirection="row">
						<text fg="#88aaff">Mat.  </text>
						<text fg={matColor()} attributes={TextAttributes.BOLD}>
							{material().name}
						</text>
						<text fg="#888888">
							{" "}
							· yield {(material().yield / 1e6).toFixed(0)} MPa · E {(material().E / 1e9).toFixed(0)} GPa{" "}
						</text>
						<text fg="#556677">(c cycles)</text>
					</box>
					{/* Result — a clear, colour-coded verdict once solved. */}
					<Show when={solve()?.maxVonMises != null}>
						<box height={1} />
						<Show when={solve()?.loadTransfer}>
							<box flexDirection="row">
								<text fg="#88aaff">BCs{"   "}</text>
								<text fg="#aaaaaa">
									{solve()!.loadTransfer!.spanTopology} · root@{solve()!.loadTransfer!.rootY.toFixed(2)}m (
									{solve()!.loadTransfer!.rootNodeCount} fixed, {solve()!.loadTransfer!.loadedFreeNodeCount} loaded) · M{" "}
									{solve()!.loadTransfer!.rootBendingMomentNm.toFixed(0)} N·m ({solve()!.loadTransfer!.unitSystem})
								</text>
							</box>
						</Show>
						<box flexDirection="row">
							<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
								Result{"  "}
							</text>
							<text fg={stressColor()} attributes={TextAttributes.BOLD}>
								σ {(solve()!.maxVonMises! / 1e6).toFixed(1)} MPa
							</text>
							<text fg="#888888"> / yield {(material().yield / 1e6).toFixed(0)} · </text>
							<text fg="#cccccc">δ {(solve()!.maxDisp! * 1000).toFixed(1)} mm</text>
						</box>
						<box flexDirection="row">
							<text fg="#cccccc">{"       "}safety factor </text>
							<text fg={sfColor()} attributes={TextAttributes.BOLD}>
								{sf()?.toFixed(1) ?? "—"}
							</text>
							<text fg="#888888"> vs target {targetSF().toFixed(1)}{"  "}</text>
							<Show when={passes() != null}>
								<text fg={passes() ? "#00ff88" : "#ff6666"} attributes={TextAttributes.BOLD}>
									{passes() ? "✓ PASS" : "✗ FAIL"}
								</text>
							</Show>
						</box>
					</Show>
				</Show>
			</Show>
			<box height={1} />
			{/* Running op → a live spinner + elapsed timer + estimate; idle → the last message. */}
			<Show
				when={busy()}
				fallback={
					<Show when={msg()}>
						<text fg="#888888">{msg()}</text>
					</Show>
				}
			>
				<OperationTimer active={busy} label={msg} startedAt={startedAt} />
			</Show>
			{/* Result legend: which field is shown + its viridis range (low→high). */}
			<Show when={resultMesh()}>
				<box flexDirection="row">
					<text fg="#aaaaaa">
						{field() === "vonMises" ? "von Mises" : "displacement"}
						{deform() ? " · deformed  " : "  "}
					</text>
					<text fg="#440154">▆</text>
					<text fg="#31688e">▆</text>
					<text fg="#35b779">▆</text>
					<text fg="#fde725">▆</text>
					<text fg="#aaaaaa">
						{"  "}
						{field() === "vonMises"
							? `${fmtSci(resultMesh()!.range[0] / 1e6)}–${fmtSci(resultMesh()!.range[1] / 1e6)} MPa`
							: `0–${fmtSci(resultMesh()!.range[1] * 1000)} mm`}
					</text>
				</box>
			</Show>
			{/* FEM mesh 3D view — solved result (viridis) if present, else the raw mesh. */}
			<text fg="#667777">
				View: {Math.round(zoom() * 100)}% ·{" "}
				{showGrid() ? `grid ${gridInfo()?.cellSize.toFixed(2) ?? "?"} m/cell` : "grid off"} ·{" "}
				{field() === "vonMises" ? "von Mises" : "displacement"}
				{deform() ? " (deformed)" : ""}
			</text>
			<box
				id="vsp-fea-mesh-box"
				flexGrow={1}
				flexDirection="column"
				marginTop={1}
				onSizeChange={() => setFeaLayoutTick((v) => v + 1)}
				onMouseDown={drag.onMouseDown}
				onMouseDrag={drag.onMouseDrag}
				onMouseDragEnd={drag.onMouseDragEnd}
			>
				<Show when={!gpuMesh() && !resultMesh() && mesh()}>
					<text fg="#555555">mesh ready — graphics terminal needed to render it</text>
				</Show>
			</box>
			<KittySceneImage
				layers={feaLayers}
				boxId="vsp-fea-mesh-box"
				imageId={4601}
				layoutTick={feaLayoutTick}
				active={() => active() && (displayMesh() != null || displayResult() != null || preview() != null)}
				yaw={yaw}
				pitch={pitch}
				zoom={zoom}
				lines={gridLines}
				fitBounds={sceneBounds}
			/>
			{/* Wizard settings overlay (o) — a consolidated editor for the options-
			    heavy aero-structural flow, like the analysis Settings popup. */}
			<Show when={state.feaSettingsOpen}>
				<box
					position="absolute"
					top={1}
					left={3}
					right={3}
					bottom={1}
					zIndex={200}
					border
					borderColor="#00aaff"
					backgroundColor="#0a0a1a"
					flexDirection="column"
					padding={1}
				>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
							Wizard Settings
						</text>
						<box flexGrow={1} />
						<text fg="#556677">j/k field · h/l adjust · Enter/w run · Esc</text>
					</box>
					<box height={1} />
					<For each={feaFields}>
						{(f, i) => {
							const isSel = () => i() === feaSetSel();
							return (
								<box flexDirection="row">
									<text
										fg={isSel() ? "#00d0ff" : "#8a94a4"}
										attributes={isSel() ? TextAttributes.BOLD : undefined}
									>
										{isSel() ? "▸ " : "  "}
										{f.label.padEnd(24)}
									</text>
									<text
										fg={isSel() ? "#ffffff" : "#cccccc"}
										attributes={isSel() ? TextAttributes.BOLD : undefined}
									>
										{isSel() ? "‹ " : "  "}
										{f.value()}
										{isSel() ? " ›" : ""}
									</text>
								</box>
							);
						}}
					</For>
					<box height={1} />
					<text fg="#88aaff">
						Design load = weight × g × n = {(designLoad() / 1000).toFixed(1)} kN
					</text>
					<text fg="#888888">
						Material yield {(material().yield / 1e6).toFixed(0)} MPa · E{" "}
						{(material().E / 1e9).toFixed(0)} GPa
					</text>
					<box height={1} />
					<text fg="#00d0ff">Enter / w — run the aero-structural wizard with these settings</text>
				</box>
			</Show>
		</box>
	);
}

function WireframeView(props: {
	triangles: Triangle[];
	isReal?: boolean;
	loading?: boolean;
}) {
	const [yaw, setYaw] = createSignal(0.5);
	const [pitch, setPitch] = createSignal(0.55);
	const [zoom, setZoom] = createSignal(1);
	const [showGrid, setShowGrid] = createSignal(true);
	// Default to the SHADED solid on the reference grid (the inspectable look shared
	// with the Structures view); `s` toggles to the braille/wireframe.
	const [wire, setWire] = createSignal(false);
	// Box-reflow half of the graphics responsiveness contract (the painter's
	// layoutEpoch only covers window resizes).
	const [wireLayoutTick, setWireLayoutTick] = createSignal(0);
	// Click-drag to spin the model (mirrors the arrow keys; any mouse-reporting
	// terminal). The painted image floats above the box but doesn't intercept.
	const drag = createDragRotate(setYaw, setPitch);
	const tris = () => props.triangles;
	// Span-horizontal so a wing reads across the frame, matching the Structures 3D.
	const positions = createMemo(() => orientSpanHorizontal(trianglesToPositions(tris())));
	const sceneBounds = createMemo((): Bounds | null =>
		tris().length ? computeBounds(positions()) : null,
	);
	const gridLines = createMemo((): LineLayer[] => {
		if (!showGrid()) return [];
		const b = sceneBounds();
		if (!b) return [];
		const g = buildFeaGrid(b);
		return [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.5 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
		];
	});
	const braille = createMemo(() =>
		renderWireframe(tris(), { cols: 48, rows: 18, yaw: yaw(), pitch: pitch() }),
	);
	const active = () => state.activeTab === "vsp" && !isAnyOverlayOpen();
	const resetView = (): void => {
		setYaw(0.5);
		setPitch(0.55);
		setZoom(1);
	};

	useKeyboard((key) => {
		if (state.activeTab !== "vsp" || isAnyOverlayOpen()) return;
		// Rotate/toggle when the centre panel is FOCUSED (free-nav) — plus mouse-drag
		// works regardless. (Was: engaged-only, so arrows did nothing.)
		if (state.focusedPanel !== "main") return;
		if (key.sequence === "-") return void setZoom((z) => Math.max(0.3, Math.round((z / 1.25) * 100) / 100));
		if (key.sequence === "=") return void setZoom((z) => Math.min(6, Math.round(z * 1.25 * 100) / 100));
		if (key.sequence === "0") return void resetView();
		if (key.sequence === "G") return void setShowGrid((v) => !v);
		switch (key.name) {
			case "left":
				setYaw((y) => y - 0.15);
				break;
			case "right":
				setYaw((y) => y + 0.15);
				break;
			case "up":
				setPitch((p) => p - 0.12);
				break;
			case "down":
				setPitch((p) => p + 0.12);
				break;
			case "s":
				setWire((w) => !w);
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column" flexGrow={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				3D {wire() ? "Wireframe" : "Model"}
			</text>
			<text fg={props.isReal ? "#00ff88" : "#ffaa00"} flexShrink={0}>
				{props.loading
					? "exporting model geometry…"
					: props.isReal
						? `model geometry · ${props.triangles.length} triangles`
						: "no model loaded — showing a demo wing (Create or Load a model first)"}
			</text>
			<text fg="#666666">
				focus centre (l) · drag/arrows rotate · -/=:zoom 0:reset G:grid · s:{" "}
				{wire() ? "solid" : "wireframe"} · {tris().length} triangles
			</text>
			<box height={1} />
			<box
				id="vsp-wireframe-box"
				flexGrow={1}
				flexDirection="column"
				onSizeChange={() => setWireLayoutTick((v) => v + 1)}
				onMouseDown={drag.onMouseDown}
				onMouseDrag={drag.onMouseDrag}
				onMouseDragEnd={drag.onMouseDragEnd}
			>
				{/* Braille is the TEXT-mode fallback only. In graphics mode the kitty
				    image paints over this box, so rendering the braille underneath just
				    gives OpenTUI text to redraw under the image every rotation frame —
				    which tears through as solid cyan bands. Hide it (same rule the
				    airfoil/Cp views use) so only the kitty image shows. */}
				<Show when={displayState.mode !== "graphics"}>
					<For each={braille().split("\n")}>
						{(line) => <text fg="#00d0ff">{line}</text>}
					</For>
				</Show>
			</box>
			{/* Shaded solid on the grid is the default (image-quality parity with the
			    Structures 3D); the CPU wireframe shares the box for the `s` toggle. */}
			<KittyWireframeImage
				triangles={tris}
				boxId="vsp-wireframe-box"
				imageId={4500}
				layoutTick={wireLayoutTick}
				active={() => active() && wire()}
				yaw={yaw}
				pitch={pitch}
			/>
			<KittySceneImage
				layers={() =>
					!wire() && tris().length
						? [{ mesh: { positions: positions() }, color: [0.62, 0.66, 0.72], shade: true }]
						: []
				}
				boxId="vsp-wireframe-box"
				imageId={4501}
				layoutTick={wireLayoutTick}
				active={() => active() && !wire()}
				yaw={yaw}
				pitch={pitch}
				zoom={zoom}
				lines={gridLines}
				fitBounds={sceneBounds}
			/>
		</box>
	);
}

export function VSPTab() {
	const renderer = useRenderer();
	const [status, setStatus] = createSignal<VSPServiceStatus | null>(null);
	const [scriptAvailable, setScriptAvailable] = createSignal(false);
	const [loading, setLoading] = createSignal(true);
	// Persisted at module level (vspStore) so leaving the tab and coming back keeps
	// the created model, its results, the view and the wireframe geometry.
	const model = vspModel;
	const setModel = setVspModel;
	const geoms = vspGeoms;
	const setGeoms = setVspGeoms;
	const results = vspResults;
	const view = vspView;
	const setView = setVspView;
	// Triangles for the 3D wireframe, built PARAMETRICALLY from the geometry the
	// user created (OpenVSP's STL/mesh export segfaults on this build, so it
	// can't feed the wireframe). Empty until a model is created — the view then
	// falls back to the demo wing. Set by the create handlers below.
	const modelTris = vspModelTris;
	// Every setModelTris call site also mirrors the triangles into the store so
	// the CHAT tab can render the model without the VSP tab mounted (artifact
	// capture + the Workspace panel). Binding through one local setter keeps the
	// mirror structurally in sync — a future call site can't forget to publish.
	// The same binding carries parametric PROVENANCE: only the Wing Designer
	// build passes its WingDefinition; every other site (demos, imports, GUI
	// reload, clears) falls through and clears it — so the chat capture knows
	// whether the current model is designer-restorable.
	const setModelTris = (tris: Triangle[], parametric?: unknown): void => {
		setVspModelTris(tris);
		publishModelTriangles(tris);
		setChatLastParametric(parametric ?? null);
	};
	const [wireLoading] = createSignal(false);
	// Picking a view from the browser drops the user straight into the centre
	// panel, engaged — so a command like "create" needs no Esc → arrow → Enter.
	// "status" is just the info/landing screen, so it lands in browser free-nav;
	// every other view engages Main so you can act immediately.
	const changeView = (v: VSPView): void => {
		setView(v);
		if (v === "status") setFocusedPanel("browser");
		else focusAndEngagePanel("main");
	};
	const [createMode, setCreateMode] = createSignal<CreateMode>("demo");
	const [analyzing, setAnalyzing] = createSignal(false);
	const [analyzeStartedAt, setAnalyzeStartedAt] = createSignal(0);
	const [creating, setCreating] = createSignal(false);

	// Navigation indices
	const [browserIdx, setBrowserIdx] = createSignal(0);
	const [selectedGeom, setSelectedGeom] = createSignal(0);
	const [demoIdx, setDemoIdx] = createSignal(0);
	const [paramIdx, setParamIdx] = createSignal(0);
	const [installOptionIdx, setInstallOptionIdx] = createSignal(0);

	// Installation state. Platform detection is resolved ASYNC (a sync
	// detectPlatform() in this createSignal blocked the first render on
	// `which yay` etc.); the neutral placeholder keeps the views typed while
	// the real value lands in mount/refresh.
	const NEUTRAL_PLATFORM: PlatformInfo = {
		os: "linux",
		arch: "x64",
		packageManager: "none",
		aurHelper: "none",
	};
	const [platformState, setPlatformState] = createSignal<PlatformInfo | null>(null);
	const platform = createMemo<PlatformInfo>(() => platformState() ?? NEUTRAL_PLATFORM);
	const [installing, setInstalling] = createSignal(false);
	const [installProgress, setInstallProgress] = createSignal<InstallProgress | null>(null);
	const [installer, setInstaller] = createSignal<VSPInstaller | null>(null);

	// Dependency checker state
	const [depsReport, setDepsReport] = createSignal<DependencyReport | null>(null);
	const [dockerConfig, setDockerConfig] = createSignal<DockerConfig | null>(null);
	const [depsOptionIdx, setDepsOptionIdx] = createSignal(0);
	const [installingDeps, setInstallingDeps] = createSignal(false);
	const [depsLoading, setDepsLoading] = createSignal(false);

	// Load status on mount
	onMount(async () => {
		setLoading(true);
		void refreshPlatform();
		try {
			const [s, hasScript] = await Promise.all([vspService.checkAvailability(), checkVspscriptForSetup()]);
			setScriptAvailable(hasScript);
			setStatus(s);
			setStatusMessage(vspSetupStatusMessage(s, hasScript));
			if (s.available) {
				// Returning to the tab: the persisted store still holds the model,
				// view and results — keep them (don't reload/reset). Only on a FRESH
				// start (no model yet) restore a session model from disk, if any.
				if (!model() && existsSync(VSP_TEMP_MODEL_PATH)) {
					try {
						const m = await loadVspModelIntoStore(VSP_TEMP_MODEL_PATH, {
							loadModel: (path) => vspService.loadModel(path),
							publishModel: publishModelToSession,
						});
						if (m) {
							setStatusMessage("Session model restored — wireframe view");
							if (m.geometries.length > 0) await loadModelTris();
						}
					} catch {
						/* stale/corrupt session model — stay on the browser */
					}
				}
			} else {
				if (!model()) setView("status"); // don't yank a returning user off their view
			}
		} catch (err) {
			setScriptAvailable(false);
			setStatus({
				available: false,
				pythonApiAvailable: false,
				vspaeroAvailable: false,
				error: String(err),
			});
			setStatusMessage(`VSP check failed: ${err}`);
		} finally {
			setLoading(false);
		}
	});

	const refreshStatus = async () => {
		setLoading(true);
		setStatusMessage("Checking OpenVSP...");
		void refreshPlatform();
		try {
			// Clear cache to force re-check
			const { clearStatusCache } = await import("../../integrations/openvsp/service");
			clearStatusCache();

			const [s, hasScript] = await Promise.all([vspService.checkAvailability(), checkVspscriptForSetup()]);
			setScriptAvailable(hasScript);
			setStatus(s);
			setStatusMessage(vspSetupStatusMessage(s, hasScript));
		} catch (err) {
			setScriptAvailable(false);
			setStatus({ available: false, pythonApiAvailable: false, vspaeroAvailable: false, error: String(err) });
			setStatusMessage(`VSP check failed: ${err}`);
		} finally {
			setLoading(false);
		}
	};

	// Platform detection, resolved async with a stale-request/unmount guard: a
	// later refresh (or unmount) must not be overwritten by an earlier probe.
	let platformEpoch = 0;
	let tabUnmounted = false;
	const refreshPlatform = async (): Promise<void> => {
		const epoch = ++platformEpoch;
		const plat = platformFromDetected(await detectPlatformAsync());
		if (epoch === platformEpoch && !tabUnmounted) setPlatformState(plat);
	};
	onCleanup(() => {
		tabUnmounted = true;
		platformEpoch++;
	});

	const launchVSP = async () => {
		const s = status();
		if (!s?.available || !s.executablePath) {
			// The pip wheel ships only the API + solvers (no GUI binary), so the
			// desktop app usually can't launch. Don't dead-end — fall back to the
			// in-app 3D view so `o` always shows the geometry, and point at install.
			setStatusMessage(
				"OpenVSP GUI not installed — showing the in-app 3D view. Press i to install the desktop GUI.",
			);
			setView("wireframe");
			return;
		}

		setStatusMessage("Launching OpenVSP... (press 'f' in VSP to zoom-to-fit)");
		try {
			// Open the SESSION model so the GUI shows what the TUI built; on Save it
			// overwrites the same .vsp3. Launch with that path when it exists.
			const openArgs = existsSync(VSP_TEMP_MODEL_PATH) ? [VSP_TEMP_MODEL_PATH] : [];
			const proc = await launchVSPWithFixes(s.executablePath, openArgs);
			// When the GUI window closes, reload the (GUI-saved) model so geometry +
			// structures built in the GUI appear in the TUI. bumpVspReloadEpoch nudges
			// the Structures view to re-list; we also refresh this tab's geoms.
			proc.on("exit", () => {
				void (async () => {
					try {
						const m = await loadVspModelIntoStore(VSP_TEMP_MODEL_PATH, {
							loadModel: (path) => vspService.loadModel(path),
							publishModel: publishModelToSession,
						});
						if (m) {
							// Clear the OLD triangles so the rebuild effect (which skips a
							// non-empty set) regenerates from the reshaped geometry —
							// otherwise Model/Wireframe/FEA previews stayed stale.
							setModelTris([]);
						}
					} catch {
						/* GUI may have saved elsewhere; the reload epoch still re-lists */
					}
					bumpVspReloadEpoch();
					setStatusMessage("OpenVSP closed — reloaded model from disk");
				})();
			});
			setStatusMessage("OpenVSP launched - press 'f' to zoom-to-fit");
		} catch (err) {
			// Surface the failure AND fall back to the in-app view so the user still
			// sees the model rather than nothing.
			setStatusMessage(
				`OpenVSP GUI failed to launch (${err}) — showing the in-app 3D view instead.`,
			);
			setView("wireframe");
		}
	};

	const handleInstall = async (target: "vsp" | "python" | "all") => {
		// Linux GUI install: download the OFFICIAL openvsp.org binary and place it
		// per-user (no AUR, no sudo). Suspend the TUI like the hunk launcher and run
		// the installer in the real terminal so the user sees the verified download
		// + confirms. The AUR `openvsp-bin` package is broken (out-of-date URL → HTML
		// error page → integrity-check failure), so we don't use it.
		// The platform may still be resolving (neutral placeholder) — resolve
		// on demand, async, so the branch decision is never made on a guess.
		const plat = platformState() ?? (await detectPlatformAsync());
		if (plat.os === "linux" && target !== "python") {
			// "vsp" = GUI only; "all" = official GUI FIRST, then the Python API
			// (source build) + verify — never return after the GUI alone.
			const guiOk = await runOfficialInstall();
			if (!guiOk || tabUnmounted) return; // runOfficialInstall reports its own failure
			if (target === "all") {
				await installPythonTarget();
			}
			return;
		}
		await installPythonTarget();
	};

	// The source/download path for the Python API (and GUI on non-Linux):
	// macOS/Windows/other Linux + the Python-API rebuild.
	const installPythonTarget = async (): Promise<void> => {
		setInstalling(true);
		setInstallProgress({ step: "detecting", progress: 0, message: "Starting installation..." });

		const inst = new VSPInstaller({
			installPythonApi: true,
			onProgress: setInstallProgress,
		});
		setInstaller(inst);

		try {
			const success = await inst.install({ installPythonApi: true });

			if (success) {
				setStatusMessage("Installation complete!");
				// Refresh status — cache invalidation happens only after the
				// install actually succeeded.
				await refreshStatus();
				setView("status");
			} else {
				setStatusMessage("Installation failed - check logs");
			}
		} catch (err) {
			setInstallProgress({ step: "failed", progress: 0, message: "Installation failed", error: String(err) });
			setStatusMessage(`Installation error: ${err}`);
		} finally {
			setInstalling(false);
		}
	};

	/**
	 * Install OpenVSP's GUI from the official openvsp.org binary. Mirrors the hunk
	 * launcher: suspend the renderer, hand the real terminal to the installer script
	 * (stdio inherit) so the user sees each verified download + the [y/N] confirm,
	 * then resume and re-detect. Per-user install to ~/.local — no AUR, no sudo.
	 * Resolves true iff the script exited 0 — the `all` target chains on it.
	 */
	const runOfficialInstall = async (): Promise<boolean> => {
		let script: string;
		try {
			const { materializeRuntimeAsset } = await import("../../core/runtime-assets");
			script = await materializeRuntimeAsset("scripts/install-openvsp-linux.sh");
		} catch (error) {
			setStatusMessage(`Could not prepare OpenVSP installer: ${error instanceof Error ? error.message : String(error)}`);
			return false;
		}
		setStatusMessage("Installing OpenVSP from the official binary…");
		renderer.suspend();
		process.stdout.write("\x1b[2J\x1b[H");
		process.stdout.write(
			"Installing OpenVSP — official openvsp.org binary, per-user, no sudo.\n" +
				"Each download is verified by sha256; you'll be asked to confirm. Ctrl-C to cancel.\n\n",
		);
		const proc = spawn("bash", [script], {
			stdio: "inherit",
			env: { ...process.env, TERM: process.env.TERM || "xterm-256color" },
		});
		let restored = false;
		const restore = () => {
			if (restored) return;
			restored = true;
			renderer.resume();
			setTimeout(() => {
				renderer.emit("resize", renderer.width, renderer.height);
				void refreshStatus();
			}, 50);
		};
		return new Promise((resolve) => {
			proc.on("close", (code) => {
				restore();
				if (code === 0) {
					setView("status");
					setStatusMessage("OpenVSP installed — press o to launch the GUI.");
					resolve(true);
				} else {
					setStatusMessage(`Install exited (code ${code}) — see the messages above.`);
					resolve(false);
				}
			});
			proc.on("error", (err) => {
				restore();
				setStatusMessage(`Could not run the installer: ${err.message}`);
				resolve(false);
			});
		});
	};

	const handleCancelInstall = () => {
		const inst = installer();
		if (inst) {
			inst.abort();
		}
		setInstalling(false);
		setInstallProgress(null);
		setStatusMessage("Installation cancelled");
	};

	// Dependency checker handlers — async, bounded, parallel probes only (the
	// old synchronous getDependencyReport blocked the TUI's event loop on
	// every spawnSync). The OpenVSP probe cache is invalidated first so an
	// explicit refresh re-probes.
	const refreshDeps = async () => {
		setDepsLoading(true);
		setStatusMessage("Checking system dependencies...");
		try {
			invalidateOpenVSPProbe();
			const [report, docker] = await Promise.all([getDependencyReportAsync(), checkDockerAsync()]);
			setDepsReport(report);
			setDockerConfig(docker);

			if (report.allRequiredInstalled) {
				setStatusMessage("All dependencies installed");
			} else {
				setStatusMessage(`${report.missingRequired.length} required dependencies missing`);
			}
		} catch (err) {
			setStatusMessage(`Dependency check failed: ${err}`);
		} finally {
			setDepsLoading(false);
		}
	};

	const handleInstallDeps = async (deps: string[]) => {
		if (deps.length === 0) return;

		setInstallingDeps(true);
		setStatusMessage(`Installing ${deps.length} dependencies...`);

		try {
			const result = await installDependencies(deps, {
				onProgress: (msg) => setStatusMessage(msg),
			});

			if (result.success) {
				setStatusMessage("Dependencies installed successfully!");
				// Refresh to update status
				await refreshDeps();
				// Also refresh VSP status in case OpenVSP was installed
				await refreshStatus();
			} else {
				setStatusMessage(`Install failed: ${result.error}`);
			}
		} catch (err) {
			setStatusMessage(`Install error: ${err}`);
		} finally {
			setInstallingDeps(false);
		}
	};

	const handlePullDocker = async () => {
		const config = dockerConfig();
		if (!config?.available) {
			setStatusMessage("No container runtime available");
			return;
		}

		setInstallingDeps(true);
		setStatusMessage("Pulling AeroTUI Docker image...");

		try {
			const result = await pullImage(config, {
				onProgress: (msg) => setStatusMessage(msg),
			});

			if (result.success) {
				setStatusMessage("Docker image ready - can use containerized tools");
			} else {
				setStatusMessage(`Pull failed: ${result.error}`);
			}
		} catch (err) {
			setStatusMessage(`Docker error: ${err}`);
		} finally {
			setInstallingDeps(false);
		}
	};

	// Auto-load deps when navigating to deps view
	createEffect(() => {
		if (view() === "deps" && depsReport() === null && !depsLoading()) {
			refreshDeps();
		}
	});

	// Copy a freshly-created .vsp3 onto the shared session model path so the FEA
	// Structures view (and the GUI-reload) pick it up. The Python-API create path
	// already writes VSP_TEMP_MODEL_PATH itself; the vspscript path only wrote a
	// timestamped file, so without this the session model stayed empty.
	const publishSessionModel = (modelPath: string): void => {
		if (modelPath === VSP_TEMP_MODEL_PATH) return;
		if (!existsSync(modelPath)) {
			throw new Error(`Created model file is missing: ${modelPath}`);
		}
		// Drop any existing destination entry first so the copy can't FOLLOW a
		// symlink sitting at the path and write through to an arbitrary file.
		rmSync(VSP_TEMP_MODEL_PATH, { force: true });
		copyFileSync(modelPath, VSP_TEMP_MODEL_PATH);
	};

	const handleCreateWing = async (params: WingParams) => {
		setCreating(true);
		setStatusMessage("Creating wing...");
		try {
			let created = false;
			if (status()?.pythonApiAvailable) {
				const wingGeom = {
					name: params.name,
					span: params.span,
					rootChord: params.rootChord,
					tipChord: params.tipChord,
					sweep: params.sweep,
					dihedral: params.dihedral,
				};
				await vspService.createModel("AeroTUI_Model");
				await vspService.addWing(wingGeom);
				const m = vspService.getCurrentModel();
				if (m) {
					setModel(m);
					setGeoms(m.geometries);
				}
				setModelTris(wingToTriangles(wingGeom));
				created = true;
			} else if (scriptBridge.isAvailable()) {
				const outcome = await createWingViaVspscript(params, {
					createWing: (wingParams, outputPath) =>
						scriptBridge.createWingWithModel(wingParams, outputPath),
					publishModel: publishSessionModel,
				});
				if (outcome.ok) {
					created = true;
				} else {
					setStatusMessage(`Error: ${outcome.error}`);
				}
			} else {
				setStatusMessage("No OpenVSP backend available to create the wing.");
			}
			// Only claim success + jump to the model view when the wing actually built —
			// otherwise a failed create silently overwrote its own error and jumped anyway.
			if (created) {
				setStatusMessage(`Created wing: ${params.name}`);
				setView("model");
			}
		} catch (err) {
			setStatusMessage(`Error: ${err}`);
		} finally {
			setCreating(false);
		}
	};

	const handleCreateFuselage = async (params: FuselageParams) => {
		setCreating(true);
		setStatusMessage("Creating fuselage...");
		try {
			if (status()?.pythonApiAvailable) {
				await vspService.createModel("AeroTUI_Model");
				await vspService.addFuselage({
					name: params.name,
					length: params.length,
					diameter: params.diameter,
				});
				const m = vspService.getCurrentModel();
				if (m) {
					setModel(m);
					setGeoms(m.geometries);
				}
			} else if (scriptBridge.isAvailable()) {
				const outputPath = join(getDataDir(), "models", `fuselage_${Date.now()}.vsp3`);
				const result = await scriptBridge.createFuselage(params, outputPath);
				if (!result.success) {
					setStatusMessage(`Error: ${result.error}`);
					return;
				}
				publishSessionModel(outputPath);
			}
			setStatusMessage(`Created fuselage: ${params.name}`);
			setView("model");
		} catch (err) {
			setStatusMessage(`Error: ${err}`);
		} finally {
			setCreating(false);
		}
	};

	const handleCreateDemo = async (demo: DemoModel) => {
		setCreating(true);
		setStatusMessage(`Creating ${demo.name}...`);

		try {
			// Prefer the Python API (it's what's usually installed; vspscript is
			// a separate binary that's often missing — "vspscript: Not Found").
			// The demos are just wing(+fuselage) presets, so build them via the API.
			if (status()?.pythonApiAvailable) {
				// Build the full aircraft (wing + tails + fuselage) via the shared path
				// so the real .vsp3 matches the wireframe. Same call the CLI/MCP use.
				await vspService.createDemo(demo.type);
				const m = vspService.getCurrentModel();
				if (m) {
					setModel(m);
					setGeoms(m.geometries);
				}
				// Wireframe geometry built from the preset params (not VSP's mesher).
				setModelTris(presetToTriangles(demo.preset));
				setStatusMessage(`${demo.name} created. Press 'w' for the 3D wireframe.`);
				setView("wireframe");
			} else if (scriptBridge.isAvailable()) {
				// Use vspscript to create the model
				const outputPath = join(getDataDir(), "models", `${demo.type}_${Date.now()}.vsp3`);
				const result = await scriptBridge.createDemoModel(demo.type as "glider" | "cessna" | "uav", outputPath);

				if (result.success) {
					// Publish it as THE session model so the FEA Structures view and the
					// GUI-reload both see it — vspscript only wrote the timestamped copy,
					// which left /tmp/aerotui-vsp-session.vsp3 empty and made `f` → `n`
					// say "create a wing first" even after a model was created.
					publishSessionModel(outputPath);
					setStatusMessage(`${demo.name} created! Opening in VSP (press 'f' to zoom-to-fit)`);
					// Try to open in VSP
					const s = status();
					if (s?.available && s.executablePath) {
						await launchVSPWithFixes(s.executablePath, [outputPath]);
					}
				} else {
					setStatusMessage(`Error: ${result.error}`);
				}
			} else {
				// Fallback: just launch VSP
				const s = status();
				if (s?.available && s.executablePath) {
					await launchVSPWithFixes(s.executablePath);
					setStatusMessage(`OpenVSP launched - create ${demo.name} manually`);
				} else {
					setStatusMessage("OpenVSP not available");
				}
			}
		} catch (err) {
			setStatusMessage(`Error: ${err}`);
		} finally {
			setCreating(false);
		}
	};

	const handleRunAnalysis = async (alphas: number[], mach: number) => {
		if (!model()) {
			setStatusMessage("No model loaded");
			return;
		}

		setAnalyzeStartedAt(Date.now());
		setAnalyzing(true);
		const modelRevision = captureVspModelRevision();
		setStatusMessage(
			alphas.length > 1
				? `Running VSPAERO sweep (${alphas.length} points)...`
				: "Running VSPAERO...",
		);
		try {
			// Pass Reynolds so VSPAERO adds a skin-friction/parasite estimate to
			// CDtot — otherwise CDtot ≈ CDi (induced only) and L/D is the inviscid
			// upper bound. Re comes from the shared Analysis settings.
			const polar = await vspService.runVSPAero({
				analysisType: "vortex_lattice",
				alpha: alphas,
				mach,
				reynoldsNumber: state.analysisSettings.Re,
			});
			if (publishVspResultsIfCurrent(modelRevision, polar.results)) {
				setStatusMessage(
					`Analysis complete in ${polar.analysisTime.toFixed(1)}s (${polar.results.length} pts)`,
				);
			} else {
				setStatusMessage("Model changed during VSPAERO analysis — discarded stale results");
			}
		} catch (err) {
			setStatusMessage(`Error: ${err}`);
		} finally {
			setAnalyzing(false);
		}
	};

	// Wing Designer → build the composed multi-section wing into the real model,
	// show it in the 3D view, and persist it (survives tab switches via vspStore).
	const handleBuildWing = async (def: WingDefinition): Promise<{ ok: boolean; error?: string }> => {
		try {
			const geom = await vspService.buildWing(def);
			const m = vspService.getCurrentModel();
			if (m) {
				setModel(m);
				setGeoms(m.geometries);
			}
			setModelTris(loftedWingSectionsToTriangles(def), def);
			setView("wireframe");
			setStatusMessage(`Built "${geom.name}" — ${def.stations.length} stations · press a→p to analyze`);
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	};

	// Assemble a full aircraft (wing + fuselage + tails) into ONE session model,
	// give the wing its chosen airfoil (as a .dat OpenVSP reads), render it, and
	// leave it ready for VSPAERO / the C→CFD bridge. Shared build path as demos.
	const handleBuildAircraft = async (
		acName: string,
		preset: AircraftPreset,
		wingAirfoil: string,
	): Promise<{ ok: boolean; error?: string }> => {
		const built: AircraftPreset = { ...preset, wing: { ...preset.wing } };
		// The .dat is only read by the bridge subprocess during buildAircraft —
		// created under the owner-private workspace with collision-safe naming
		// and removed in finally on BOTH success and throw (round-2 finding: the
		// old /tmp/aerotui-wing-<pid>-<ts>.dat leaked after every build).
		let dat: TempAirfoilDat | null = null;
		try {
			try {
				const { createTempAirfoilDat } = await import("../../integrations/openvsp/service");
				dat = createTempAirfoilDat(wingAirfoil);
				built.wing.airfoilFile = dat.path;
			} catch {
				/* airfoil .dat failed — build with OpenVSP's default section */
			}
			await vspService.buildAircraft(acName, built);
			const m = vspService.getCurrentModel();
			if (m) {
				setModel(m);
				setGeoms(m.geometries);
			}
			// Instant preview from the preset params; the session holds the real model.
			setModelTris(presetToTriangles(built));
			setView("wireframe");
			const parts = ["wing", built.fuselage && "fuselage", built.hTail && "H-tail", built.vTail && "V-tail"]
				.filter(Boolean)
				.join(" + ");
			setStatusMessage(`Built ${acName} (${parts}) · press a→p to analyze, or C on Model → CFD`);
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		} finally {
			dat?.cleanup();
		}
	};

	// Import / rename prompt (a small text dialog on the VSP screen).
	const [promptMode, setPromptMode] = createSignal<"import" | "rename">("import");
	const [promptValue, setPromptValue] = createSignal("");
	const openImport = (): void => {
		setPromptMode("import");
		setPromptValue("");
		openVspPrompt();
	};
	const openRename = (): void => {
		setPromptMode("rename");
		setPromptValue(model()?.name ?? "");
		openVspPrompt();
	};
	// VSP → CFD bridge: pull the wing root section out as an airfoil, make it the
	// selected airfoil (which the CFD tab meshes + solves), and jump to CFD. The
	// same section flows to XFOIL/NeuralFoil too, but "ready for CFD" is the ask.
	const handleSendToCfd = async (): Promise<void> => {
		const wing = geoms().find((g) => g.type === "WING" || /wing/i.test(g.name));
		if (!wing) {
			setStatusMessage("No wing in the model to extract a section from.");
			return;
		}
		setStatusMessage(`Extracting ${wing.name} root section…`);
		try {
			const ex = await extractAirfoilFromWing(wing.id, 0, VSP_TEMP_MODEL_PATH);
			if (!ex.success || !ex.data) {
				setStatusMessage(`Section extract failed: ${ex.error ?? "unknown error"}`);
				return;
			}
			const af = coordinatesToAirfoil(ex.data.x, ex.data.y, ex.data.name || `${wing.name}_root`);
			selectAirfoil(af);
			setActiveTab("cfd");
			setStatusMessage(`${af.name} → CFD-ready. Press r to run a steady-RANS solve.`);
		} catch (e) {
			setStatusMessage(`Section extract failed: ${e instanceof Error ? e.message : String(e)}`);
		}
	};
	// Build the 3D preview triangles for the CURRENT session model: export it to a
	// temp STL and parse it. Real imported/loaded geometry then renders instead of
	// the placeholder demo wing. Best-effort — on any failure we leave tris as-is.
	const loadModelTris = async (): Promise<void> => {
		try {
			const { join } = await import("node:path");
			const { readFileSync, existsSync, unlinkSync } = await import("node:fs");
			const { getVSPTempDir } = await import("../../integrations/openvsp/service");
			// Owner-private workspace — the old world-writable /tmp name was
			// predictable enough for a symlink preplant to redirect the export.
			const out = join(getVSPTempDir(), `vsp-preview-${process.pid}-${Date.now()}.stl`);
			await vspService.exportModel({ format: "stl", outputPath: out });
			if (existsSync(out)) {
				const tris = parseStl(new Uint8Array(readFileSync(out)));
				if (tris.length > 0) setModelTris(tris);
				try { unlinkSync(out); } catch { /* ignore */ }
			}
		} catch {
			/* export/parse failed — the demo-wing placeholder shows */
		}
	};

	// A model can arrive without preview triangles (created outside the TUI's build
	// paths). When the Model/Wireframe view is showing such a model, build the tris
	// once from the session STL so the real geometry appears instead of nothing.
	let triedTrisKey = "";
	createEffect(() => {
		const m = model();
		const v = view();
		if (!m || modelTris().length > 0) return;
		if (v !== "model" && v !== "wireframe") return;
		const key = `${m.name}:${m.filePath ?? ""}`;
		if (triedTrisKey === key) return;
		triedTrisKey = key;
		void loadModelTris();
	});

	const submitPrompt = async (): Promise<void> => {
		const v = promptValue().trim();
		closeVspPrompt();
		if (!v) return;
		if (promptMode() === "import") {
			const path = v.startsWith("~") ? `${process.env.HOME ?? ""}${v.slice(1)}` : v;
			const { existsSync } = await import("node:fs");
			const { resolve } = await import("node:path");
			const abs = resolve(path);
			if (!existsSync(abs)) {
				setStatusMessage(`Import failed: file not found — ${abs}`);
				return;
			}
			try {
				const m = await loadVspModelIntoStore(abs, {
					loadModel: (path) => vspService.loadModel(path),
					publishModel: publishModelToSession,
				});
				// Make the imported model THE working model so extract/analyze/FEA/export
				// all operate on it, then render its real geometry.
				if (m.geometries.length === 0) {
					setStatusMessage(`Imported ${m.name}, but it has 0 geometries — is it a valid .vsp3?`);
				} else {
					setStatusMessage(`Imported ${m.name} · ${m.geometries.length} geometr${m.geometries.length === 1 ? "y" : "ies"} · rendering…`);
					await loadModelTris();
					setStatusMessage(`Imported ${m.name} · ${m.geometries.length} geometries`);
				}
			} catch (e) {
				setStatusMessage(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
			}
		} else {
			const m = model();
			if (m) {
				setModel({ ...m, name: v });
				setStatusMessage(`Renamed model to "${v}"`);
			}
		}
	};
	useGuardedKeyboard("vsp-prompt", (key) => {
		if (key.name === "escape") return closeVspPrompt();
		if (key.name === "return") return void submitPrompt();
	});

	const handleExport = async (format: ExportFormat) => {
		if (!model()) {
			setStatusMessage("No model loaded");
			return;
		}

		setStatusMessage(`Exporting as ${format.toUpperCase()}...`);
		try {
			const outputPath = `./export_${Date.now()}.${format}`;
			await vspService.exportModel({ format, outputPath });
			setStatusMessage(`Exported to: ${outputPath}`);
		} catch (err) {
			setStatusMessage(`Error: ${err}`);
		}
	};

	// Create the main content based on current view
	const MainContent = () => (
		<box flexDirection="column" flexGrow={1}>
			<Show when={view() === "status"}>
				<StatusView
					scriptAvailable={scriptAvailable()}
					status={status()}
					loading={loading()}
					onLaunchVSP={launchVSP}
					onRefresh={refreshStatus}
					onGoToInstall={() => changeView("install")}
					onGoToCreate={() => changeView("create")}
				/>
			</Show>
			<Show when={view() === "install"}>
				<InstallView
					platform={platform()}
					installProgress={installProgress()}
					installing={installing()}
					status={status()}
					onInstall={handleInstall}
					onCancel={handleCancelInstall}
					selectedOption={installOptionIdx()}
					onSelectOption={setInstallOptionIdx}
				/>
			</Show>
			<Show when={view() === "deps"}>
				<DepsView
					depsReport={depsReport()}
					dockerConfig={dockerConfig()}
					loading={depsLoading()}
					installing={installingDeps()}
					selectedIdx={depsOptionIdx()}
					onRefresh={refreshDeps}
					onInstall={handleInstallDeps}
					onPullDocker={handlePullDocker}
					onSelectIdx={setDepsOptionIdx}
				/>
			</Show>
			<Show when={view() === "model"}>
				<ModelView
					model={model()}
					geoms={geoms()}
					selectedGeom={selectedGeom()}
					onSelectGeom={setSelectedGeom}
					onImport={openImport}
					onRename={openRename}
					onSendToCfd={handleSendToCfd}
					triangles={modelTris}
				/>
			</Show>
			<Show when={view() === "create"}>
				<CreateView
					mode={createMode()}
					status={status()}
					demoIdx={demoIdx()}
					paramIdx={paramIdx()}
					creating={creating()}
					onModeChange={setCreateMode}
					onDemoIdxChange={setDemoIdx}
					onParamIdxChange={setParamIdx}
					onCreateWing={handleCreateWing}
					onCreateFuselage={handleCreateFuselage}
					onCreateDemo={handleCreateDemo}
				/>
			</Show>
			<Show when={view() === "analyze"}>
				<AnalyzeView
					model={model()}
					status={status()}
					results={results()}
					running={analyzing()}
					startedAt={analyzeStartedAt}
					onRun={handleRunAnalysis}
				/>
			</Show>
			<Show when={view() === "structures"}>
				<StructuresView status={status()} triangles={modelTris().length ? modelTris() : DEMO_WING} />
			</Show>
			<Show when={view() === "export"}>
				<ExportView model={model()} status={status()} onExport={handleExport} />
			</Show>
			<Show when={view() === "wireframe"}>
				{/* Real model geometry when one is loaded (STL export → parseStl);
				    the demo wing is only a placeholder when nothing is loaded. */}
				<WireframeView
					triangles={modelTris().length ? modelTris() : DEMO_WING}
					isReal={modelTris().length > 0}
					loading={wireLoading()}
				/>
			</Show>
			{/* Wing Designer popup — compose a wing from library airfoils, live loft
			    preview, then build the real model (W in the VSP tab). */}
			<WingDesigner onBuild={handleBuildWing} />
			<AircraftDesigner onBuild={handleBuildAircraft} />
			<AirfoilPickerOverlay />
			{/* Import / rename text prompt. */}
			<Show when={state.vspPromptOpen}>
				<box
					position="absolute"
					top={4}
					left={6}
					right={6}
					height={7}
					zIndex={210}
					border
					borderColor="#00aaff"
					backgroundColor="#0a0a1a"
					flexDirection="column"
					padding={1}
				>
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
						{promptMode() === "import" ? "Import model — path to a .vsp3 file" : "Rename model"}
					</text>
					<box height={1} />
					<box border borderColor="#333355" paddingLeft={1} paddingRight={1}>
						<input
							focused={state.vspPromptOpen}
							value={promptValue()}
							onInput={setPromptValue}
							placeholder={promptMode() === "import" ? "~/models/wing.vsp3" : "new name"}
						/>
					</box>
					<box height={1} />
					<text fg="#556677">
						Enter to {promptMode() === "import" ? "load" : "rename"} · Esc to cancel
					</text>
				</box>
			</Show>
		</box>
	);

	// Return the 3-panel structure expected by the app
	return {
		browser: (
			<BrowserPanel
				status={status()}
				loading={loading()}
				model={model()}
				view={view()}
				selectedIdx={browserIdx()}
				onViewChange={changeView}
				onSelectIdx={setBrowserIdx}
				onRefresh={refreshStatus}
				onLaunchVSP={launchVSP}
			/>
		),
		main: <MainContent />,
		results: <ResultsPanel loading={loading()} scriptAvailable={scriptAvailable()} status={status()} model={model()} results={results()} installProgress={installProgress()} />,
	};
}
