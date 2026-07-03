# Getting Set Up

> Install AeroTUI and the tools — Windows-first, macOS/Linux noted

_intro · 12 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## Install AeroTUI (Bun runtime)

_AeroTUI runs on Bun. Install Bun, then the app._

AeroTUI is a Bun (TypeScript) application. First install the Bun runtime, then get AeroTUI. On Windows, PowerShell:

```powershell
# Windows (PowerShell) — install Bun
powershell -c "irm bun.sh/install.ps1 | iex"
# then clone & run AeroTUI
git clone https://github.com/sebishogun/Aerotui.git
cd Aerotui
bun install
bun run dev
```

_Windows install via PowerShell._

```bash
# macOS / Linux
curl -fsSL https://bun.sh/install | bash
git clone https://github.com/sebishogun/Aerotui.git && cd Aerotui
bun install && bun run dev
```

_macOS / Linux install._

> [!TIP]
> Use a modern terminal: on Windows install Windows Terminal (from the Microsoft Store) — recent versions support the kitty/sixel graphics AeroTUI uses for its in-terminal plots and diagrams. The classic conhost console does not.

## WSL2 — a real Linux on your Windows machine

_The single biggest upgrade to a Windows dev environment — and where the heavy solvers feel at home._

Windows Subsystem for Linux 2 (WSL2) runs a genuine Linux kernel alongside Windows. It is the most useful thing a Windows student can install: the exact Unix commands these manuals use just work, package managers (apt) make installing solvers a one-liner, and tools like OpenFOAM and CalculiX — which are painful or unavailable on native Windows — run natively. One command, from an Administrator PowerShell:

```powershell
# Administrator PowerShell — installs WSL2 + Ubuntu
wsl --install
# reboot, set a username/password, then you're in Ubuntu:
#   sudo apt update && sudo apt upgrade
```

_Install WSL2 with Ubuntu in one command._

> [!IMPORTANT]
> Best-of-both-worlds: run the command-line analysis (AeroTUI, XFOIL, NeuralFoil, OpenFOAM, CalculiX) inside WSL2 where the Unix tooling shines, but keep GUI/CAD work (OpenVSP, and most professional CAD which is Windows-only) on native Windows. WSL2 can even open Windows files at /mnt/c, so you can share a project folder between both.

**Learn more:**

- [Microsoft — Install WSL](https://learn.microsoft.com/windows/wsl/install)
- [Microsoft — WSL best practices](https://learn.microsoft.com/windows/wsl/setup/environment)

## The light analysis tools — XFOIL, NeuralFoil, Git

_Fast millisecond-scale tools you'll use constantly._

#### XFOIL

On Windows, grab the prebuilt XFOIL from Drela's MIT page and put xfoil.exe on your path (or drop it in the AeroTUI folder). In WSL2/Linux it's a package; on macOS use Homebrew.

```bash
# WSL2 / Ubuntu / Debian
sudo apt install xfoil
# macOS
brew install xfoil
# Windows: download xfoil.exe from web.mit.edu/drela/Public/web/xfoil/
#   and add its folder to PATH (or place it next to AeroTUI)
```

#### Python + NeuralFoil

```powershell
# Windows: install Python (winget), then NeuralFoil
winget install Python.Python.3.12
pip install neuralfoil
# macOS/Linux/WSL: python3 -m pip install neuralfoil
```

_NeuralFoil is a Python package; AeroTUI bridges to it._

#### Git

```powershell
winget install Git.Git        # Windows
# macOS:  brew install git   |   Linux/WSL: sudo apt install git
```

## The heavy tools — OpenFOAM, OpenVSP, CalculiX

_Bigger installs: CFD/FEA via WSL2 or Docker; OpenVSP native._

These are larger and OS-sensitive. The smoothest Windows path for the solvers is WSL2 (or Docker); OpenVSP ships a native Windows build.

```bash
# OpenFOAM (CFD) — easiest in WSL2/Ubuntu
sudo apt install openfoam   # or follow openfoam.com / .org install docs
# CalculiX (FEA solver) in WSL2/Ubuntu
sudo apt install calculix-ccx
```

OpenVSP (conceptual aircraft geometry + VSPAERO) has a Windows installer at openvsp.org — install it natively on Windows for the GUI. CAD: see the CAD manual — FreeCAD is free and runs on every OS.

**Learn more:**

- [OpenFOAM — downloads](https://www.openfoam.com/download)
- [OpenVSP — downloads (Windows/macOS/Linux)](https://openvsp.org/download.php)
- [CalculiX](http://www.calculix.de/)
- [FreeCAD — free CAD, every OS](https://www.freecad.org/)

> [!WARNING]
> Rule of thumb on Windows: command-line solvers → WSL2; GUI 3-D tools → native Windows. If a step in a manual fails on native Windows, try it inside WSL2 first.
