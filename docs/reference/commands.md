# AeroTUI Command Reference

> Complete reference for all commands available in AeroTUI's command bar and CLI.

## Command Bar Usage

Access the command bar by pressing `:` (colon). Commands follow the format:

```
:command [arguments] [--options]
```

Press `Tab` for autocomplete, `Enter` to execute, `Escape` to cancel.

---

## Analysis Commands

### analyze

Run single-point aerodynamic analysis.

```
:analyze <airfoil> [options]

Arguments:
  airfoil          Airfoil identifier (NACA code, UIUC name, or file path)

Options:
  --alpha, -a      Angle of attack in degrees (default: 0)
  --Re, -r         Reynolds number (default: 1e6)
  --Mach, -m       Mach number (default: 0)
  --Ncrit, -n      Transition N-factor (default: 9)
  --engine, -e     Engine: auto|neuralfoil|xfoil (default: auto)

Examples:
  :analyze naca2412 -a 5 -r 1e6
  :analyze clarky --alpha 10 --Re 500000
  :analyze ./my_airfoil.dat -a 0:15:0.5
```

### polar

Generate aerodynamic polar (alpha sweep).

```
:polar <airfoil> [options]

Arguments:
  airfoil          Airfoil identifier

Options:
  --alpha, -a      Alpha range as start:end:step (default: -5:15:0.5)
  --Re, -r         Reynolds number(s), comma-separated for multi-Re
  --Mach, -m       Mach number (default: 0)
  --output, -o     Output file path (optional)

Examples:
  :polar naca0012 -a -10:20:1 -r 1e6
  :polar e387 --Re 100000,500000,1000000
  :polar custom.dat -o results/polar.csv
```

### compare

Compare multiple airfoils.

```
:compare <airfoil1> <airfoil2> [...] [options]

Arguments:
  airfoils         Two or more airfoil identifiers

Options:
  --alpha, -a      Angle of attack (default: 5)
  --Re, -r         Reynolds number (default: 1e6)
  --metric, -m     Sort by: ld|cl|cd|cm (default: ld)

Examples:
  :compare naca0012 naca2412 naca4412 -a 5
  :compare e387 sd7037 s1223 --metric cl
```

### validate

Cross-validate NeuralFoil against XFOIL.

```
:validate <airfoil> [options]

Options:
  --alpha, -a      Alpha range (default: -5:15:1)
  --Re, -r         Reynolds number (default: 1e6)
  --tolerance, -t  Acceptable difference (default: 0.05)

Examples:
  :validate naca2412 -a 0:10:1 -r 1e6
```

---

## Geometry Commands

### naca

Generate NACA airfoil.

```
:naca <designation> [options]

Arguments:
  designation      4 or 5 digit NACA code

Options:
  --points, -p     Points per surface (default: 100)
  --save, -s       Save to file

Examples:
  :naca 2412
  :naca 23012 --points 200 --save custom/naca23012.dat
```

### load

Load airfoil from file.

```
:load <path>

Arguments:
  path             Path to .dat or coordinate file

Examples:
  :load ./airfoils/my_design.dat
  :load ~/Downloads/airfoil.csv
```

### save

Save current airfoil to file.

```
:save <path> [options]

Options:
  --format, -f     Format: dat|csv|json (default: dat)

Examples:
  :save ./output/modified.dat
  :save design.json --format json
```

### modify

Modify current airfoil geometry.

```
:modify [options]

Options:
  --flap, -f       Flap deflection in degrees
  --hinge, -h      Flap hinge x/c location (default: 0.75)
  --te-gap, -t     Trailing edge gap (fraction of chord)
  --scale, -s      Scale factor

Examples:
  :modify --flap 10 --hinge 0.7
  :modify --te-gap 0.002
  :modify -f -5 -h 0.8
```

### repanel

Repanel airfoil with new point distribution.

```
:repanel [options]

Options:
  --points, -p     Total number of points (default: 200)
  --bunching, -b   LE bunching factor (default: 1.0)

Examples:
  :repanel --points 300
  :repanel -p 150 -b 1.5
```

---

## OpenVSP Commands

### vsp-load

Load OpenVSP model.

```
:vsp-load <path>

Examples:
  :vsp-load aircraft.vsp3
  :vsp-load ~/models/cessna.vsp3
```

### vsp-save

Save current OpenVSP model.

```
:vsp-save [path]

Examples:
  :vsp-save
  :vsp-save modified_aircraft.vsp3
```

### vsp-add

Add geometry to OpenVSP model.

```
:vsp-add <type> [options]

Types:
  wing             Add wing component
  fuselage         Add fuselage component
  pod              Add pod/nacelle
  prop             Add propeller

Examples:
  :vsp-add wing --span 10 --chord 2 --sweep 25
  :vsp-add fuselage --length 15 --diameter 2
```

### vsp-analyze

Run VSPAero analysis.

```
:vsp-analyze [options]

Options:
  --alpha, -a      Angle of attack (default: 0)
  --beta, -b       Sideslip angle (default: 0)
  --Mach, -m       Mach number (required)
  --type, -t       Analysis type: panel|vlm (default: panel)
  --sweep          Run alpha sweep: start:end:step

Examples:
  :vsp-analyze -a 5 -m 0.3
  :vsp-analyze --sweep -5:15:1 -m 0.25 -t vlm
```

### vsp-export

Export OpenVSP geometry.

```
:vsp-export <path> [options]

Options:
  --format, -f     Format: stl|obj|iges|step (default: stl)

Examples:
  :vsp-export aircraft.stl
  :vsp-export design.step --format step
```

### vsp-mass

Compute mass properties.

```
:vsp-mass [options]

Options:
  --slices, -s     Number of slices (default: 10)

Examples:
  :vsp-mass
  :vsp-mass --slices 50
```

---

## View Commands

### view

Open 3D viewer for current model.

```
:view [options]

Options:
  --mode, -m       Mode: browser|native|ascii (default: auto)

Examples:
  :view
  :view --mode browser
```

### plot

Generate plot of analysis results.

```
:plot <type> [options]

Types:
  polar            CL-CD polar
  cl-alpha         CL vs alpha
  cd-alpha         CD vs alpha
  cm-alpha         CM vs alpha
  ld-alpha         L/D vs alpha
  cp               Pressure distribution
  bl               Boundary layer data

Options:
  --output, -o     Save plot to file

Examples:
  :plot polar
  :plot cl-alpha --output cl_plot.png
  :plot cp --alpha 5
```

### preview

Show ASCII preview of airfoil.

```
:preview [options]

Options:
  --width, -w      Width in characters (default: 60)
  --height, -h     Height in lines (default: 20)

Examples:
  :preview
  :preview -w 80 -h 30
```

---

## AI/Chat Commands

### ask

Ask AI assistant a question.

```
:ask <question>

Examples:
  :ask What airfoil is best for a low Reynolds number glider?
  :ask Explain the boundary layer transition results
  :ask How can I improve L/D for this design?
```

### explain

Get AI explanation of current results.

```
:explain [topic]

Topics:
  results          Explain latest analysis results
  polar            Explain polar characteristics
  bl               Explain boundary layer data
  <any>            Free-form topic

Examples:
  :explain results
  :explain Why is drag high at low alpha?
```

---

## System Commands

### set

Change settings.

```
:set <setting> <value>

Settings:
  engine           Default engine: auto|neuralfoil|xfoil
  Re               Default Reynolds number
  theme            Color theme: dark|light
  sidebar          Sidebar visibility: on|off

Examples:
  :set engine xfoil
  :set Re 500000
  :set theme dark
```

### export

Export data to file.

```
:export <what> <path> [options]

What:
  polar            Export polar data
  results          Export all results
  airfoil          Export airfoil coordinates
  session          Export full session

Options:
  --format, -f     Format: csv|json|xlsx

Examples:
  :export polar results/polar.csv
  :export results session.json --format json
```

### help

Show help for command.

```
:help [command]

Examples:
  :help
  :help analyze
  :help vsp-analyze
```

### quit

Exit AeroTUI.

```
:quit
:q
```

---

## Command Aliases

| Alias | Full Command |
|-------|--------------|
| `:a` | `:analyze` |
| `:p` | `:polar` |
| `:c` | `:compare` |
| `:n` | `:naca` |
| `:l` | `:load` |
| `:s` | `:save` |
| `:v` | `:view` |
| `:q` | `:quit` |
| `:h` | `:help` |
| `:?` | `:help` |

---

## Range Syntax

Many commands accept ranges in `start:end:step` format:

```
-5:15:0.5     # From -5 to 15 in steps of 0.5
0:10:1        # From 0 to 10 in steps of 1
-10:10        # From -10 to 10 (default step 1)
```

## Multiple Values

Comma-separated values for multi-point analysis:

```
--Re 100000,500000,1000000
--alpha 0,5,10
```
