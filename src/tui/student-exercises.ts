import type { TabId } from "../core/types";
import type { FeatureId } from "../integrations/deps/catalog";

export interface StudentExercise {
	readonly id: "section" | "cfd" | "aircraft" | "ai";
	readonly title: string;
	readonly summary: string;
	readonly tab: TabId;
	readonly module: string;
	readonly steps: readonly string[];
	readonly setup: readonly FeatureId[];
}

/** Offline orientation. Readiness comes from Setup, never from these descriptions. */
export const STUDENT_EXERCISES: readonly StudentExercise[] = [
	{
		id: "section", title: "Basic section analysis", tab: "analysis", module: "how-wings-lift",
		summary: "Start here: explore lift with the built-in analytical model. No downloads.",
		steps: [
			"Open the example: NACA 2412, Reynolds number 1,000,000, Mach 0, analytical engine. The first point uses 5 degrees; the polar spans -5 to 10 degrees.",
			"Press a for a point or p for a polar in Analysis. Compare lift at different angles, then press e to export your results.",
			"These are simplified model estimates. They do not establish viscous drag, stall or CFD accuracy. Read the lift lesson to understand the assumptions.",
		],
		setup: [],
	},
	{
		id: "cfd", title: "CFD flow around a section", tab: "cfd", module: "cfd-manual",
		summary: "Read the mesh-to-results workflow, then choose OpenFOAM or SU2.",
		steps: [
			"Read the CFD guide before installing a solver. Start with the example airfoil and learn how the mesh, flow conditions and model affect the answer.",
			"Choose one backend in Set up tools. Inspect its requirements and review the available setup route. Opening this exercise does not install or run a solver.",
			"In CFD, inspect convergence, wall resolution and the quality verdict before interpreting lift or drag. Accuracy qualification is incomplete; completed runs remain diagnostic.",
		],
		setup: ["openfoam-fields", "su2"],
	},
	{
		id: "aircraft", title: "Aircraft and structures", tab: "vsp", module: "openvsp-manual",
		summary: "Learn the wing workflow; add geometry, aerodynamic or structural tools as needed.",
		steps: [
			"Read the OpenVSP guide and sketch a simple wing: span, chord and sections. Keep geometry units and reference dimensions consistent.",
			"Choose only the next operation's setup: OpenVSP geometry, VSPAERO aerodynamic loads, or CalculiX structures. Each operation has its own requirements.",
			"Open the VSP workspace to build and save the wing. Check loads, units, material assumptions and boundary conditions before interpreting structural results.",
		],
		setup: ["openvsp", "vspaero", "calculix"],
	},
	{
		id: "ai", title: "Optional AI assistance", tab: "chat", module: "setup",
		summary: "Choose an agent or provider only if you want help in Chat.",
		steps: [
			"AI is optional for every exercise. Choose one agent or provider in Set up tools, or open Chat to inspect the available options.",
			"Configure that provider in Chat. Some providers require an account or a local model; inspect their requirements before starting a conversation.",
			"Ask for an explanation of a result and check the answer against the model assumptions and references. Review proposed tool actions before applying them.",
		],
		setup: ["ai-cli:opencode", "ai-cli:claude-code", "ai-cli:crush", "ai-cli:pi", "ai-provider:ollama", "ai-provider:llamacpp", "ai-provider:lmstudio", "ai-provider:vllm", "ai-provider:anthropic", "ai-provider:aerotui-cloud"],
	},
];
