/**
 * Module: Getting set up (Windows-first).
 *
 * Most students run Windows, so installation is written Windows-first (winget /
 * PowerShell), with macOS/Linux equivalents noted. Covers AeroTUI itself, the
 * light analysis tools (XFOIL, Python+NeuralFoil, Git), WSL2 as a "real Linux"
 * upgrade, and the heavy tools (OpenFOAM, OpenVSP, CalculiX) that are easiest
 * inside WSL2 or Docker.
 */

import type { Module } from "../types";

export const SETUP: Module = {
	id: "setup",
	title: "Getting Set Up",
	subtitle: "Install AeroTUI and the tools — Windows-first, macOS/Linux noted",
	level: "intro",
	minutes: 8,
	sections: [
		{
			id: "orientation",
			title: "How to use this course",
			summary: "Who it's for, the route it takes, the reader keys, and the conventions everything else relies on.",
			blocks: [
				{
					kind: "prose",
					text: "This course is written for a student or early-career engineer who wants to understand aerodynamics well enough to use professional tools with judgment — not just drive them. It assumes high-school mathematics and nothing else; every further tool (vectors, calculus, the governing equations) is built inside the course before it is used. The destination is concrete: by the end you can take an airfoil from theory to a computed polar, a 3-D wing, a structural check, and a manufacturable part — and explain every number along the way.",
				},
				{
					kind: "ascii",
					art: [
						"  FOUNDATIONS   Setup -> Mathematical Foundations",
						"       |",
						"  CORE THEORY  Steady Flight -> Stability & Control",
						"       |        -> Governing Equations",
						"       |        -> How Wings Lift -> Circulation",
						"       |        -> The Boundary Layer",
						"       |",
						"  METHODS      Numerical Methods -> Compressibility",
						"       |        -> CFD & Turbulence",
						"       |",
						"  PRACTICE     Worked Problems",
						"       |",
						"  APPLIED      Wind Turbine -> Optimization -> CAD",
						"       |",
						"  MANUALS      XFOIL - NeuralFoil - OpenVSP - CFD - FEA - Git",
					].join("\n"),
					caption: "The route. Modules build on earlier ones in this order; cross-references (numbered 'see also' links) let you jump when a later chapter cites an earlier idea.",
				},
				{
					kind: "list",
					items: [
						"Navigate: j/k move between sections, [ and ] jump whole modules, / searches everything, g/G go to the ends.",
						"Read: Enter locks the keyboard into the reading pane (j/k then scroll the material, space pages); Esc backs out.",
						"Figures: d opens the full-screen diagram/image viewer; arrows cycle between a section's figures.",
						"Code: Tab cycles the copyable blocks, y (or clicking the copy button) copies one to your clipboard.",
						"Problems: a reveals a worked solution — genuinely try the problem first; that is where the learning happens.",
						"Notes: n pins a personal note to the section, the block your cursor is on, or the figure in the viewer — and `aerotui learn notes -o notes.md` exports them all as a Markdown study sheet.",
						"Cross-references: press the number shown next to a 'see also' entry to jump straight to it.",
						"Progress: visited sections get a ✓ in the nav and each module shows how much you have read; reopen the reader and it resumes exactly where you left off.",
					],
				},
				{
					kind: "callout",
					tone: "note",
					text: "NOTATION, used consistently from here on. Lowercase c_l, c_d, c_m are 2-D SECTION coefficients — properties of an airfoil shape, per unit span; they are what thin-airfoil theory derives and what XFOIL computes. Uppercase C_L, C_D, C_M are 3-D WING or whole-aircraft coefficients — what the drag polar, the V–n envelope and VSPAERO report. The distinction is real physics, not pedantry: a wing's C_L slope and maximum are always below its section's c_l values because of tip effects. Other recurring symbols: α angle of attack, Γ circulation, q = ½ρV² dynamic pressure, Re Reynolds number, M Mach number, ν = μ/ρ kinematic viscosity.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Units discipline — the cheapest error-catcher in engineering. Work in SI everywhere (m, s, kg, N, Pa, W), write the units at every step of a calculation, and sanity-check magnitudes against anchors you know: sea-level air ρ ≈ 1.225 kg/m³, ν ≈ 1.5×10⁻⁵ m²/s, dynamic pressure at 50 m/s ≈ 1.5 kPa, wing loading of a light aircraft ≈ 500–1000 N/m². If an answer's units do not come out right, the answer is wrong — no exceptions.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "How to study this: (1) attempt every problem on paper before pressing a; (2) re-derive one equation per module by hand — deriving once beats reading twice; (3) whenever a tool gives you a number, verify it against a second source (another engine, a published polar, a hand estimate) before you trust it. That last habit is the professional core of the whole course.",
				},
			],
		},
		{
			id: "aerotui",
			title: "Install AeroTUI (Bun runtime)",
			summary: "AeroTUI runs on Bun. Install Bun, then the app.",
			blocks: [
				{
					kind: "prose",
					text: "AeroTUI is a Bun (TypeScript) application. First install the Bun runtime, then get AeroTUI. On Windows, PowerShell:",
				},
				{
					kind: "code",
					lang: "powershell",
					code: [
						"# Windows (PowerShell) — install Bun",
						"powershell -c \"irm bun.sh/install.ps1 | iex\"",
						"# then clone & run AeroTUI",
						"git clone https://github.com/sebishogun/Aerotui.git",
						"cd Aerotui",
						"bun install",
						"bun run dev",
					].join("\n"),
					caption: "Windows install via PowerShell.",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						"# macOS / Linux",
						"curl -fsSL https://bun.sh/install | bash",
						"git clone https://github.com/sebishogun/Aerotui.git && cd Aerotui",
						"bun install && bun run dev",
					].join("\n"),
					caption: "macOS / Linux install.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Use a modern terminal. On Windows install Windows Terminal (Microsoft Store) version 1.22 or newer — that release added sixel graphics, which AeroTUI's in-terminal plots and diagrams fall back to automatically. The kitty terminal (Linux/macOS) gives the fastest kitty graphics protocol. The classic conhost console shows text only.",
				},
			],
		},
		{
			id: "wsl",
			title: "WSL2 — a real Linux on your Windows machine",
			summary: "The single biggest upgrade to a Windows dev environment — and where the heavy solvers feel at home.",
			blocks: [
				{
					kind: "prose",
					text: "Windows Subsystem for Linux 2 (WSL2) runs a genuine Linux kernel alongside Windows. It is the most useful thing a Windows student can install: the exact Unix commands these manuals use just work, package managers (apt) make installing solvers a one-liner, and tools like OpenFOAM and CalculiX — which are painful or unavailable on native Windows — run natively. One command, from an Administrator PowerShell:",
				},
				{
					kind: "code",
					lang: "powershell",
					code: [
						"# Administrator PowerShell — installs WSL2 + Ubuntu",
						"wsl --install",
						"# reboot, set a username/password, then you're in Ubuntu:",
						"#   sudo apt update && sudo apt upgrade",
					].join("\n"),
					caption: "Install WSL2 with Ubuntu in one command.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Best-of-both-worlds: run the command-line analysis (AeroTUI, XFOIL, NeuralFoil, OpenFOAM, CalculiX) inside WSL2 where the Unix tooling shines, but keep GUI/CAD work (OpenVSP, and most professional CAD which is Windows-only) on native Windows. WSL2 can even open Windows files at /mnt/c, so you can share a project folder between both.",
				},
				{
					kind: "links",
					items: [
						{ label: "Microsoft — Install WSL", url: "https://learn.microsoft.com/windows/wsl/install" },
						{ label: "Microsoft — WSL best practices", url: "https://learn.microsoft.com/windows/wsl/setup/environment" },
					],
				},
			],
		},
		{
			id: "light-tools",
			title: "The light analysis tools — XFOIL, NeuralFoil, Git",
			summary: "Fast millisecond-scale tools you'll use constantly.",
			blocks: [
				{ kind: "heading", text: "XFOIL", level: 3 },
				{
					kind: "prose",
					text: "On Windows, grab the prebuilt XFOIL from Drela's MIT page and put xfoil.exe on your path (or drop it in the AeroTUI folder). In WSL2/Linux it's a package; on macOS use Homebrew.",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						"# WSL2 / Ubuntu / Debian",
						"sudo apt install xfoil",
						"# macOS",
						"brew install xfoil",
						"# Windows: download xfoil.exe from web.mit.edu/drela/Public/web/xfoil/",
						"#   and add its folder to PATH (or place it next to AeroTUI)",
					].join("\n"),
				},
				{ kind: "heading", text: "Python + NeuralFoil", level: 3 },
				{
					kind: "code",
					lang: "powershell",
					code: [
						"# Windows: install Python (winget), then NeuralFoil",
						"winget install Python.Python.3.12",
						"pip install neuralfoil",
						"# macOS/Linux/WSL: python3 -m pip install neuralfoil",
					].join("\n"),
					caption: "NeuralFoil is a Python package; AeroTUI bridges to it.",
				},
				{ kind: "heading", text: "Git", level: 3 },
				{
					kind: "code",
					lang: "powershell",
					code: [
						"winget install Git.Git        # Windows",
						"# macOS:  brew install git   |   Linux/WSL: sudo apt install git",
					].join("\n"),
				},
			],
		},
		{
			id: "heavy-tools",
			title: "The heavy tools — OpenFOAM, OpenVSP, CalculiX",
			summary: "Bigger installs: CFD/FEA via WSL2 or Docker; OpenVSP native.",
			blocks: [
				{
					kind: "prose",
					text: "These are larger and OS-sensitive. The smoothest Windows path for the solvers is WSL2 (or Docker); OpenVSP ships a native Windows build.",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						"# OpenFOAM (CFD) — easiest in WSL2/Ubuntu",
						"sudo apt install openfoam   # or follow openfoam.com / .org install docs",
						"# CalculiX (FEA solver) in WSL2/Ubuntu",
						"sudo apt install calculix-ccx",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "OpenVSP (conceptual aircraft geometry + VSPAERO) has a Windows installer at openvsp.org — install it natively on Windows for the GUI. CAD: see the CAD manual — FreeCAD is free and runs on every OS.",
				},
				{
					kind: "links",
					items: [
						{ label: "OpenFOAM — downloads", url: "https://www.openfoam.com/download" },
						{ label: "OpenVSP — downloads (Windows/macOS/Linux)", url: "https://openvsp.org/download.php" },
						{ label: "CalculiX", url: "http://www.calculix.de/" },
						{ label: "FreeCAD — free CAD, every OS", url: "https://www.freecad.org/" },
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Rule of thumb on Windows: command-line solvers → WSL2; GUI 3-D tools → native Windows. If a step in a manual fails on native Windows, try it inside WSL2 first.",
				},
			],
		},
		{
			id: "verify-setup",
			title: "Verify your setup",
			summary: "One doctor command and one smoke test — confirm everything works before the course leans on it.",
			blocks: [
				{
					kind: "prose",
					text: "Start with the dependency inventory, then explicitly verify the engine your exercise uses. Detection shows presence; verification runs a bounded functional check. A single analysis also checks the airfoil-to-result workflow:",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						"aerotui doctor              # core readiness + optional tool detection",
						"aerotui doctor --json       # same evidence, including NeuralFoil",
						"aerotui doctor --feature neuralfoil --verify  # functional engine check",
						"",
						"# End-to-end smoke test — should print CL/CD/CM for a NACA 2412:",
						'aerotui analyze "NACA 2412" -a 5 -r 1e6',
					].join("\n"),
					caption: "If the analyze line prints coefficients, the whole chain (airfoil generation → engine → results) works.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Core browsing, design and analytical estimates work without optional solvers. A named feature must pass its functional checks before doctor reports it ready. Not checked does not mean missing; some integration checks are still being adopted. Operational CFD is separate from scientific qualification. Install and verify the engine your exercise needs, and check the reported analysis source when interpreting results.",
				},
			],
		},
	],
};
