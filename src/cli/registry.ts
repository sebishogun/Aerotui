/**
 * CLI command registry — THE single source of truth for the command list.
 *
 * The --help "Commands:" section is GENERATED from this table (buildCommandsHelp)
 * and a test asserts the dispatch chain in index.ts handles every entry and
 * dispatches nothing undocumented — so help can no longer drift from reality
 * (creating this table immediately surfaced five shipped-but-undocumented
 * commands: stall, foam, foampolar, neuralfoil, wireframe). Full per-command
 * handler files can migrate onto this table incrementally.
 */

export interface CliCommand {
	/** Name as dispatched (first argv positional). */
	name: string;
	/** Display form for help (may include <args>). */
	display: string;
	summary: string;
	/** Usage example lines (shown indented under the entry). */
	usage: string[];
}

export const CLI_COMMANDS: CliCommand[] = [
	{
		name: "setup",
		display: "setup <su2|openfoam>",
		summary: "Review and verify an existing CFD installation before activation",
		usage: [
			"aerotui setup su2 --executable /path/to/SU2_CFD [--gmsh /path/to/gmsh] [--json]",
			"aerotui setup openfoam --bashrc /path/to/OpenFOAM-13/etc/bashrc [--executable /path/to/foamRun] [--gmsh /path/to/gmsh] [--json]",
			"Repeat with --apply <reviewed-digest> to verify and activate that exact plan",
		],
	},
	{
		name: "doctor",
		display: "doctor",
		summary: "Report dependency evidence; optionally verify selected features",
		usage: [
			"aerotui doctor [--all] [--json]",
			"aerotui doctor --feature neuralfoil --verify [--json]",
			"--feature <id>       Repeat to check multiple features; default: core + optional inventory",
			"--all                List unchecked optional providers and tools in text output",
			"--verify             Run bounded functional checks instead of detection only",
			"--check-timeout-ms   Total report deadline in milliseconds (1–120000)",
		],
	},
	{
		name: "learn",
		display: "learn <list|read|search|notes>",
		summary: "The Learn course headlessly: list · read a module · search · export notes",
		usage: [
			"aerotui learn list",
			"aerotui learn read how-wings-lift --section lift-curve",
			"aerotui learn read boundary-layer -o bl.md",
			"aerotui learn search reynolds",
			"aerotui learn notes [-o notes.md]",
		],
	},
	{
		name: "analyze",
		display: "analyze <airfoil>",
		summary: "Single-point analysis",
		usage: ["aerotui analyze \"NACA 2412\" -a 5 -r 1e6"],
	},
	{
		name: "polar",
		display: "polar <airfoil>",
		summary: "Alpha-sweep polar generation",
		usage: ["--alpha-start      Starting alpha (default: -5)", "--alpha-end        Ending alpha (default: 15)", "--alpha-step       Alpha increment (default: 0.5)", "aerotui polar \"NACA 0012\" -r 1e6 --alpha-start -2 --alpha-end 12"],
	},
	{
		name: "clpolar",
		display: "clpolar <airfoil>",
		summary: "CL-sweep polar generation (CSEQ mode)",
		usage: ["--cl-start         Starting CL (default: 0)", "--cl-end           Ending CL (default: 1.5)", "--cl-step          CL increment (default: 0.1)", "aerotui clpolar \"NACA 2412\" -r 1e6 --cl-start 0 --cl-end 1.2"],
	},
	{
		name: "plr",
		display: "plr <file.plr>",
		summary: "Read an XFOIL-native .plr polar file (interop)",
		usage: ["aerotui polar \"NACA 2412\" -e xfoil -o p.plr   # write .plr", "aerotui plr p.plr                             # read it back"],
	},
	{
		name: "resweep",
		display: "resweep <airfoil>",
		summary: "Reynolds sweep (log-spaced) at fixed alpha",
		usage: ["--re-min --re-max --re-points", "aerotui resweep \"NACA 2412\" -a 5 --re-min 2e5 --re-max 3e6 --re-points 6"],
	},
	{
		name: "machsweep",
		display: "machsweep <airfoil>",
		summary: "Mach sweep (linear) at fixed alpha & Re",
		usage: ["--mach-min --mach-max --mach-step", "aerotui machsweep \"NACA 0012\" -a 2 -r 3e6 --mach-min 0 --mach-max 0.6"],
	},
	{
		name: "cp",
		display: "cp <airfoil>",
		summary: "Cp distribution extraction",
		usage: ["aerotui cp \"NACA 2412\" -a 5 -r 1e6"],
	},
	{
		name: "bl",
		display: "bl <airfoil>",
		summary: "Boundary layer data extraction",
		usage: ["aerotui bl \"NACA 0012\" -a 5 -r 1e6"],
	},
	{
		name: "hmom",
		display: "hmom <airfoil> [hinge]",
		summary: "Flap hinge moment (real viscous XFOIL FMOM)",
		usage: ["aerotui hmom \"NACA 0012\" 0.75 -a 5 -r 1e6"],
	},
	{
		name: "design",
		display: "design <airfoil>",
		summary: "Inverse design (MDES/QDES)",
		usage: ["--mode <type>      Design mode: mdes (full) or qdes (mixed)", "aerotui design \"NACA 2412\" --mode mdes"],
	},
	{
		name: "optimize",
		display: "optimize <airfoil>",
		summary: "Genetic optimizer (GA) — evolve geometry for an objective (Design-tab parity)",
		usage: [
			"--preset <id>      cruise-efficiency | low-speed-climb | min-drag | glider",
			"--objective <o>    maximize_ld | minimize_drag | maximize_cl | maximize_ld_range",
			"--target-cl <n>    Target CL   --generations <n>   --population <n>",
			"aerotui optimize \"NACA 2412\" --preset cruise-efficiency -o opt.dat",
			"aerotui optimize \"NACA 0012\" --objective minimize_drag --target-cl 0.3 -r 2e6 --json",
		],
	},
	{
		name: "snapshots",
		display: "snapshots <sub>",
		summary: "Design snapshots (git-backed): list · save · restore · delete · compare",
		usage: [
			"aerotui snapshots list",
			"aerotui snapshots save \"NACA 2412\" \"baseline\" -a 5 -r 1e6",
			"aerotui snapshots restore <id> -o restored.dat",
			"aerotui snapshots compare <idA> <idB>",
			"aerotui snapshots delete <id> --yes",
		],
	},
	{
		name: "inviscid",
		display: "inviscid <airfoil>",
		summary: "Inviscid analysis (no BL)",
		usage: ["aerotui inviscid \"NACA 0012\" -a 5"],
	},
	{
		name: "compare",
		display: "compare <a1> <a2>",
		summary: "Compare airfoils",
		usage: ["aerotui compare \"NACA 0012\" \"NACA 2412\" -a 5 -r 1e6"],
	},
	{
		name: "screen",
		display: "screen [query]",
		summary: "Mission-constrained airfoil screening over the UIUC catalogue",
		usage: [
			"aerotui screen -r 250000 --target-cl 0.6 --min-thickness 11 --objective min-power --top 10",
			"aerotui screen -r 1e6 --min-thickness 12 --min-clmax 1.3 --max-abs-cm 0.08 --json",
			"--objective <obj>     max-ld | min-cd | max-clmax | min-power | balanced (default: max-ld)",
			"--target-cl <val>     Cruise CL target for pre-stall interpolation & ranking",
			"--min-thickness <%>   Minimum max thickness % chord (geometry pre-filter)",
			"--max-thickness <%>   Maximum max thickness % chord (geometry pre-filter)",
			"--min-clmax <val>     Minimum required stall CL_max",
			"--max-abs-cm <val>    Maximum allowed |CM| at design point (or CM_0)",
			"--category <name>     UIUC category filter (glider, high-lift, low-reynolds, ...)",
			"--max-candidates <n>  Max geometry-filtered candidates to evaluate (1–200, default 40)",
			"--top <n>             Number of top-ranked airfoils to display (1–50, default 10)",
		],
	},
	{
		name: "wing",
		display: "wing [airfoil]",
		summary: "3D finite-wing Prandtl Lifting-Line analysis + ISA atmosphere loads",
		usage: [
			"aerotui wing \"NACA 2412\" --span 10 --aspect-ratio 8 --taper 0.5 --twist -3 -a 4 --airspeed 45 --altitude 1500",
			"aerotui wing \"NACA 0012\" --span 2.4 --chord 0.3 --taper 0.6 --sweep --alpha-start -2 --alpha-end 14",
			"--span <m>            Wingspan in meters (required)",
			"--chord <m>           Root chord in meters (or use --aspect-ratio)",
			"--aspect-ratio <AR>   Wing aspect ratio (when --chord is omitted)",
			"--taper <λ>           Taper ratio c_tip/c_root (default 1.0)",
			"--twist <deg>         Linear wingtip twist in degrees (negative = washout, default 0)",
			"--planform <type>     trapezoidal (default) or elliptic",
			"--airspeed <m/s>      True airspeed for ISA Re/Mach, lift/drag (N), power (W), and root bending (N·m)",
			"--altitude <m>        ISA geometric altitude in meters (default 0)",
			"--delta-temp <K>      ISA temperature offset in Kelvin (e.g. +15 hot day)",
			"--sweep               Compute full 3D wing polar (uses --alpha-start/--alpha-end/--alpha-step)",
		],
	},
	{
		name: "mission",
		display: "mission [airfoil]",
		summary: "Mission performance & Breguet range/endurance (electric, propeller, jet) + climb/ceiling",
		usage: [
			"aerotui mission \"NACA 2412\" --propulsion electric --mass 12 --battery-mass 3.5 --span 3.4 --aspect-ratio 11 --max-power 1200 --altitude 500",
			"aerotui mission \"NACA 2412\" --propulsion propeller --mass 1150 --fuel-mass 160 --span 11 --aspect-ratio 7.5 --max-power 135000 --altitude 2500",
			"aerotui mission --propulsion jet --mass 4500 --fuel-mass 1200 --area 23.4 --aspect-ratio 9 --cd0 0.022 --max-thrust 16000 --altitude 10000",
			"--propulsion <type>   electric | propeller | jet (default: electric)",
			"--mass <kg>           Takeoff mass in kg (required)",
			"--battery-mass <kg>   Battery pack mass (electric) or --battery-wh <Wh>",
			"--fuel-mass <kg>      Usable fuel mass (propeller / jet)",
			"--max-power <W>       Max sea-level shaft/electric power in Watts (climb & ceiling)",
			"--max-thrust <N>      Max sea-level thrust in Newtons (jet climb & ceiling)",
			"--area <m2>           Explicit wing area (or use --span + --aspect-ratio/--chord)",
			"--cd0 <val>           Explicit total CD_0 (or --delta-cd0 parasite drag increment over wing)",
			"--cruise-speed <m/s>  Optional cruise true airspeed (defaults to optimal best-range speed)",
		],
	},
	{
		name: "stability",
		display: "stability [airfoil]",
		summary: "Longitudinal static stability & coupled trim (x_np, static margin, V_H, δ_e, CG envelope)",
		usage: [
			"aerotui stability \"NACA 2412\" --span 10.5 --aspect-ratio 7.5 --tail-area 2.8 --tail-arm 4.2 --cg 0.30 --target-cl 0.5",
			"aerotui stability --area 16.2 --mac 1.49 --aspect-ratio 7.4 --tail-area 3.1 --tail-arm 4.5 --cg 0.28 --tail-incidence -2 --json",
			"--tail-area <m2>      Horizontal tail area S_t in m² (required)",
			"--tail-arm <m>        Tail moment arm l_t from wing AC (+ aft tail, - canard; required)",
			"--cg <mac>            CG position as fraction of MAC (e.g. 0.30 = 30% MAC, default 0.30)",
			"--mac <m>             Wing MAC in meters (auto-computed when --span + --aspect-ratio given)",
			"--tail-ar <AR>        Horizontal tail aspect ratio (default 4.5)",
			"--tail-incidence <°>  Horizontal tail incidence angle in deg (default -2)",
			"--elevator-ratio <r>  Elevator chord ratio c_e/c_t (0.05..1.0, default 0.30)",
			"--fuselage-cm-alpha   Destabilizing fuselage pitch slope C_m,α (/rad, default 0)",
			"--target-cl <CL>      Cruise CL trim point (default 0.5)",
		],
	},
	{
		name: "search",
		display: "search <query>",
		summary: "Search the airfoil catalogue by name/keyword",
		usage: ["aerotui search clark", "aerotui search \"laminar\" --limit 20 --json"],
	},
	{
		name: "list",
		display: "list",
		summary: "List catalogue airfoils (use --limit; --json for machine output)",
		usage: ["aerotui list --limit 40"],
	},
	{
		name: "coords",
		display: "coords <airfoil>",
		summary: "Export airfoil coordinates (.dat, or --json)",
		usage: ["aerotui coords \"NACA 2412\" -o naca2412.dat", "aerotui coords clark-y --json"],
	},
	{
		name: "sensitivity",
		display: "sensitivity <airfoil>",
		summary: "Geometry sensitivity — d(CL,CD,L/D)/d(thickness,camber,camber_pos)",
		usage: ["aerotui sensitivity \"NACA 2412\" -a 5 -r 1e6"],
	},
	{
		name: "render",
		display: "render <airfoil>",
		summary: "Render airfoil as Kitty/Sixel graphics",
		usage: ["--width <px>       Image width in pixels (default: 600)", "--height <px>      Image height in pixels (default: 200)", "--protocol <type>  Graphics protocol: auto, kitty, sixel (default: auto)", "--show-chord       Show chord line (default: true)", "aerotui render \"NACA 0012\"", "aerotui render \"NACA 2412\" --width 800 --height 300", "aerotui render clark-y --protocol kitty"],
	},
	{
		name: "figures",
		display: "figures <airfoil> [png|svg]",
		summary: "Export the four headline polar figures (Figure Studio parity)",
		usage: [
			"aerotui figures \"NACA 2412\" png -o ./plots -r 1e6",
			"aerotui figures \"NACA 0012\" svg --alpha-start -2 --alpha-end 14",
		],
	},
	{
		name: "completion",
		display: "completion",
		summary: "Generate shell completion scripts",
		usage: ["--shell <type>     Shell type: bash, zsh, fish, powershell (auto-detected)", "install            Install completions to shell config", "aerotui completion                        # Output for detected shell", "aerotui completion --shell bash           # Output bash completion", "aerotui completion install                # Install to shell config"],
	},
	{
		name: "vault",
		display: "vault",
		summary: "Polar storage management",
		usage: ["init [name]        Initialize the configured default vault (AEROTUI_VAULT, default ~/.aerotui/workspace)", "list               List stored polars", "show <id>          Show polar details", "delete <id>        Delete a polar", "export <id>        Export polar as CSV", "aerotui vault init \"My Project\"", "aerotui vault list", "aerotui vault export abc123 -o polar.csv"],
	},
	{
		name: "tfac",
		display: "tfac <airfoil> <factor>",
		summary: "Scale thickness",
		usage: ["aerotui tfac \"NACA 0012\" 1.2 -o thicker.dat"],
	},
	{
		name: "smooth",
		display: "smooth <airfoil> [strength] [iters]",
		summary: "Smooth surface (GDES SMOO; de-noise)",
		usage: ["aerotui smooth \"e423\" 0.5 3 -o e423-smooth.dat"],
	},
	{
		name: "tset",
		display: "tset <airfoil> <percent>",
		summary: "Set thickness percentage",
		usage: ["aerotui tset \"NACA 0012\" 15 -o naca0015.dat"],
	},
	{
		name: "camber",
		display: "camber <airfoil> <factor>",
		summary: "Scale camber",
		usage: ["aerotui camber \"NACA 2412\" 1.5 -o more_camber.dat"],
	},
	{
		name: "flap",
		display: "flap <airfoil> <deg> [hinge]",
		summary: "Add flap deflection",
		usage: ["aerotui flap \"NACA 0012\" 10 0.75 -o flapped.dat"],
	},
	{
		name: "blend",
		display: "blend <a1> <a2> [--weight=0.5]",
		summary: "Blend two airfoils together",
		usage: ["aerotui blend \"NACA 0012\" \"NACA 4412\" --weight=0.3 -o blended.dat"],
	},
	{
		name: "batch",
		display: "batch analyze <a1> <a2> ...",
		summary: "Analyze multiple airfoils",
		usage: ["aerotui batch analyze \"NACA 0012\" \"NACA 2412\" -r 1e6 -a 5"],
	},
	{
		name: "batch",
		display: "batch polar <a1> <a2> ...",
		summary: "Generate polars for multiple airfoils",
		usage: ["aerotui batch polar \"NACA 0012\" \"e423\" -r 1e6 --json"],
	},
	{
		name: "vsp",
		display: "vsp load <file.vsp3>",
		summary: "Load OpenVSP model",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp export <format> <output>",
		summary: "Export model (stl, obj, step, iges, dxf, svg)",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp analyze",
		summary: "Run VSPAERO analysis",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp mass",
		summary: "Compute mass properties",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp geom list",
		summary: "List geometries",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp geom add wing <name>",
		summary: "Add wing (--span, --chord)",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp geom add fuselage <name>",
		summary: "Add fuselage (--length, --diameter)",
		usage: [],
	},
	{
		name: "vsp",
		display: "vsp demo <type>",
		summary: "Create a demo aircraft (glider/cessna/uav/airliner/flyingwing)",
		usage: ["aerotui vsp demo cessna", "aerotui vsp demo uav -o uav.vsp3"],
	},
	{
		name: "vsp",
		display: "vsp wing <def.json>",
		summary: "Loft a multi-section wing from library airfoils (JSON WingDefinition)",
		usage: ['aerotui vsp wing wing.json', 'aerotui vsp wing \'{"name":"W","stations":[...],"segments":[...]}\''],
	},
	{
		name: "vsp",
		display: "vsp aircraft <preset.json>",
		summary: "Assemble a full aircraft (wing + fuselage + tails) into one model",
		usage: [
			'aerotui vsp aircraft plane.json --name Cessna -o cessna.vsp3',
		],
	},
	{
		name: "vsp",
		display: "vsp extract [--station n]",
		summary: "Extract a wing section airfoil (→ .dat, or --cfd runs a CFD solve on it)",
		usage: [
			"aerotui vsp extract --station 0 -o root.dat",
			"aerotui vsp extract --station 0.5 --cfd -a 5 -r 1e6",
		],
	},
	{
		name: "vsp",
		display: "vsp fea [opts]",
		summary: "Aero-structural sizing (build+brace wing, mesh, solve, PASS/FAIL)",
		usage: [
			"aerotui vsp fea --span 8 --root 1.2 --tip 0.8 --ribs 3 --spar 0.35 --material steel --weight 120 --loadfactor 2.5 --json",
		],
	},
	{
		name: "vsp",
		display: "vsp status",
		summary: "Check OpenVSP availability",
		usage: [],
	},
	{
		name: "stall",
		display: "stall <airfoil>",
		summary: "Stall analysis (CLmax, stall angle, severity) from a generated polar",
		usage: ["aerotui stall \"NACA 2412\" -r 1e6"],
	},
	{
		name: "foam",
		display: "foam <case-dir>",
		summary: "Inspect an OpenFOAM case (fields, times) as the CFD viewer would",
		usage: ["aerotui foam ./motorBikeCase"],
	},
	{
		name: "foampolar",
		display: "foampolar <airfoil>",
		summary: "OpenFOAM RANS alpha-sweep polar (minutes per point; overlays on plots)",
		usage: ["aerotui foampolar \"NACA 0012\" -r 1e6 --alpha-start 0 --alpha-end 10"],
	},
	{
		name: "cfd",
		display: "cfd run <airfoil>",
		summary: "Run qualified CFD with --backend/--preset; omit both for the OpenFOAM tutorial diagnostic",
		usage: ['aerotui cfd run "NACA 0012" -a 5 -r 1e6 --backend auto --preset low-speed-steady'],
	},
	{
		name: "cfd",
		display: "cfd compare <airfoil>",
		summary: "Compare qualified OpenFOAM and SU2 runs sequentially",
		usage: ['aerotui cfd compare "NACA 0012" --preset low-speed-steady --mesh medium'],
	},
	{
		name: "cfd",
		display: "cfd presets",
		summary: "List CFD fidelities, detected support and coefficient diagnostic presets",
		usage: ["aerotui cfd presets"],
	},
	{
		name: "cfd",
		display: "cfd verify <id> <cl> <cd> [cm]",
		summary: "Check broad coefficient ranges; scientific qualification is not assessed",
		usage: ["aerotui cfd verify naca0012-a10-re6e6 1.05 0.015"],
	},
	{
		name: "neuralfoil",
		display: "neuralfoil <install|status>",
		summary: "Install or check the real NeuralFoil ML engine (managed venv)",
		usage: ["aerotui neuralfoil install"],
	},
	{
		name: "wireframe",
		display: "wireframe <file.stl>",
		summary: "Render an STL mesh (e.g. an OpenVSP export) as a terminal wireframe",
		usage: ["aerotui wireframe wing.stl"],
	},
	{
		name: "report",
		display: "report <airfoil>",
		summary: "Generate a self-contained HTML (inline SVG) or Markdown engineering report",
		usage: [
			"--format <html|md|both>  Output format (default: html)",
			"aerotui report \"NACA 2412\" -r 1e6 -o naca2412_report.html",
			"aerotui report \"NACA 0012\" --format md --validate -o report.md",
		],
	},
];

/** Render the Commands: help section from the registry. */
export function buildCommandsHelp(): string {
	const out: string[] = [];
	for (const c of CLI_COMMANDS) {
		out.push(`  ${c.display.padEnd(20)} ${c.summary}`);
		for (const u of c.usage) out.push(`    ${u}`);
		out.push("");
	}
	return out.join("\n").trimEnd();
}
