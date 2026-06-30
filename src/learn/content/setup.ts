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
	minutes: 12,
	sections: [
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
					text: "Use a modern terminal: on Windows install Windows Terminal (from the Microsoft Store) — recent versions support the kitty/sixel graphics AeroTUI uses for its in-terminal plots and diagrams. The classic conhost console does not.",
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
					text: "On Windows, grab the prebuilt XFOIL from Drela's MIT page and put xfoil.exe on your PATH (or drop it in the AeroTUI folder). In WSL2/Linux it's a package; on macOS use Homebrew.",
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
	],
};
