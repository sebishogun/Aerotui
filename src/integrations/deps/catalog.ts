/** Static identities and feature requirements. Importing this module performs no I/O. */
export type DependencyKind = "executable" | "python-package" | "library" | "fonts" | "service" | "cloud";
export type DependencyScope = "feature" | "route";

export interface DependencyDescriptor {
	readonly displayName: string;
	readonly kind: DependencyKind;
	readonly scope: DependencyScope;
	/** Names to inspect; specialist probes establish aliases and required combinations. */
	readonly executables: readonly string[];
}

function dependency(
	displayName: string,
	kind: DependencyKind,
	executables: readonly string[] = [],
	scope: DependencyScope = "feature",
): DependencyDescriptor {
	return Object.freeze({ displayName, kind, scope, executables: Object.freeze([...executables]) });
}

export const DEPENDENCY_CATALOG = Object.freeze({
	python: dependency("Python 3", "executable", ["python3", "python"]),
	neuralfoil: dependency("NeuralFoil managed environment", "python-package"),
	xfoil: dependency("XFOIL", "executable", ["xfoil"]),
	xfonts: dependency("X11 fonts", "fonts"),
	openvsp: dependency("OpenVSP application", "executable", ["vsp"]),
	openvspPythonApi: dependency("OpenVSP Python API", "python-package"),
	vspaero: dependency("VSPAERO", "executable", ["vspaero"]),
	vspscript: dependency("OpenVSP script runner", "executable", ["vspscript"]),
	openfoam: dependency("OpenFOAM", "executable", ["foamRun", "simpleFoam"]),
	gmshToFoam: dependency("OpenFOAM mesh conversion", "executable", ["gmshToFoam"]),
	checkMesh: dependency("OpenFOAM mesh validation", "executable", ["checkMesh"]),
	foamToVTK: dependency("OpenFOAM field export", "executable", ["foamToVTK"]),
	su2: dependency("SU2", "executable", ["SU2_CFD"]),
	gmsh: dependency("Gmsh", "executable", ["gmsh"]),
	paraview: dependency("ParaView", "executable", ["paraview"]),
	calculix: dependency("CalculiX", "executable", ["ccx"]),
	docker: dependency("Docker", "service", ["docker"]),
	podman: dependency("Podman", "service", ["podman"]),
	git: dependency("Git", "executable", ["git"]),
	hunk: dependency("Hunk diff reviewer", "executable", ["hunk"]),
	"ai-cli:opencode": dependency("OpenCode", "executable", ["opencode"]),
	"ai-cli:claude-code": dependency("Claude Code", "executable", ["claude"]),
	"ai-cli:crush": dependency("Crush", "executable", ["crush"]),
	"ai-cli:pi": dependency("Pi", "executable", ["pi"]),
	"ai-provider:ollama": dependency("Ollama", "service", ["ollama"]),
	"ai-provider:llamacpp": dependency("llama.cpp", "service", ["llama-server"]),
	"ai-provider:lmstudio": dependency("LM Studio", "service", ["lms"]),
	"ai-provider:vllm": dependency("vLLM", "service", ["vllm"]),
	"ai-provider:anthropic": dependency("Anthropic", "cloud"),
	"ai-provider:openai": dependency("OpenAI", "cloud"),
	"ai-provider:gemini": dependency("Google Gemini", "cloud"),
	"ai-provider:aerotui-cloud": dependency("AeroTUI Cloud", "cloud"),
	cmake: dependency("CMake", "executable", ["cmake"], "route"),
	gcc: dependency("GNU C/C++ toolchain", "executable", ["gcc", "g++"], "route"),
	swig: dependency("SWIG", "executable", ["swig"], "route"),
	fltk: dependency("FLTK", "library", [], "route"),
	glew: dependency("GLEW", "library", [], "route"),
	glm: dependency("GLM", "library", [], "route"),
	eigen: dependency("Eigen", "library", [], "route"),
	cminpack: dependency("CMINPACK", "library", [], "route"),
	libxml2: dependency("libxml2", "library", [], "route"),
	mesa: dependency("Mesa", "library", [], "route"),
	libglvnd: dependency("libglvnd", "library", [], "route"),
	make: dependency("Make", "executable", ["make"], "route"),
	node: dependency("Node.js", "executable", ["node"], "route"),
	npm: dependency("npm", "executable", ["npm"], "route"),
	bun: dependency("Bun", "executable", ["bun"], "route"),
	"python-pip": dependency("Python package installer", "python-package", [], "route"),
});

export type DependencyId = keyof typeof DEPENDENCY_CATALOG;

export interface FeatureDescriptor {
	readonly displayName: string;
	/** Every group is required; any one dependency within a group satisfies it. */
	readonly requirements: readonly (readonly DependencyId[])[];
}

function feature(displayName: string, requirements: readonly (readonly DependencyId[])[]): FeatureDescriptor {
	return Object.freeze({ displayName, requirements: Object.freeze(requirements.map((group) => Object.freeze([...group]))) });
}

export const FEATURE_CATALOG = Object.freeze({
	core: feature("Browse, design and analytical analysis", []),
	neuralfoil: feature("NeuralFoil analysis", [["neuralfoil"]]),
	xfoil: feature("XFOIL analysis", [["xfoil"]]),
	"xfoil-graphics": feature("XFOIL graphics", [["xfoil"], ["xfonts"]]),
	openvsp: feature("VSP geometry through the Python bridge", [["openvspPythonApi"]]),
	"openvsp-gui": feature("OpenVSP application", [["openvsp"]]),
	vspaero: feature("VSPAERO analysis", [["openvspPythonApi"], ["vspaero"]]),
	vspscript: feature("OpenVSP scripts", [["vspscript"]]),
	openfoam: feature("OpenFOAM CFD", [["openfoam"], ["gmsh"], ["gmshToFoam"], ["checkMesh"]]),
	"openfoam-fields": feature("OpenFOAM CFD with field export", [["openfoam"], ["gmsh"], ["gmshToFoam"], ["checkMesh"], ["foamToVTK"]]),
	su2: feature("SU2 CFD", [["su2"], ["gmsh"]]),
	paraview: feature("View fields in ParaView", [["paraview"]]),
	calculix: feature("Structural analysis", [["calculix"]]),
	containers: feature("Container installation routes", [["docker", "podman"]]),
	git: feature("Git workflows", [["git"]]),
	hunk: feature("Hunk diff review", [["git"], ["hunk"]]),
	"ai-cli:opencode": feature("Chat with OpenCode", [["ai-cli:opencode"]]),
	"ai-cli:claude-code": feature("Chat with Claude Code", [["ai-cli:claude-code"]]),
	"ai-cli:crush": feature("Chat with Crush", [["ai-cli:crush"]]),
	"ai-cli:pi": feature("Chat with Pi", [["ai-cli:pi"]]),
	"ai-provider:ollama": feature("Chat with Ollama", [["ai-provider:ollama"]]),
	"ai-provider:llamacpp": feature("Chat with llama.cpp", [["ai-provider:llamacpp"]]),
	"ai-provider:lmstudio": feature("Chat with LM Studio", [["ai-provider:lmstudio"]]),
	"ai-provider:vllm": feature("Chat with vLLM", [["ai-provider:vllm"]]),
	"ai-provider:anthropic": feature("Chat with Anthropic", [["ai-provider:anthropic"]]),
	"ai-provider:openai": feature("Chat with OpenAI", [["ai-provider:openai"]]),
	"ai-provider:gemini": feature("Chat with Google Gemini", [["ai-provider:gemini"]]),
	"ai-provider:aerotui-cloud": feature("Chat with AeroTUI Cloud", [["ai-provider:aerotui-cloud"]]),
	"openvsp-build": feature("Build OpenVSP from source", [
		["cmake"], ["gcc"], ["swig"], ["python"], ["fltk"], ["glew"], ["glm"],
		["eigen"], ["cminpack"], ["libxml2"], ["mesa"], ["libglvnd"], ["git"], ["make"],
	]),
});

export type FeatureId = keyof typeof FEATURE_CATALOG;

export function isDependencyId(value: string): value is DependencyId {
	return Object.hasOwn(DEPENDENCY_CATALOG, value);
}

export function isFeatureId(value: string): value is FeatureId {
	return Object.hasOwn(FEATURE_CATALOG, value);
}
