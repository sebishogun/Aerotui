# OpenVSP Integration Guide

AeroTUI integrates with OpenVSP for 3D aircraft geometry modeling and analysis. This guide covers installation, setup, and usage.

## Requirements

- **OpenVSP**: Version 3.30+ recommended
- **Python 3**: With OpenVSP Python API bindings
- **VSPAERO**: For aerodynamic analysis (included with OpenVSP)

## Installation

### Arch Linux (AUR)
```bash
yay -S openvsp
# or
paru -S openvsp
```

### Ubuntu/Debian
```bash
# Download from OpenVSP releases
wget https://github.com/OpenVSP/OpenVSP/releases/download/OpenVSP_3.38.0/OpenVSP-3.38.0-Ubuntu-22.04_amd64.deb
sudo dpkg -i OpenVSP-3.38.0-Ubuntu-22.04_amd64.deb
sudo apt-get install -f  # Install dependencies
```

### Build from Source (Recommended for Python API)

Building from source is required to get the Python API working correctly.

#### System Requirements

**Arch Linux:**
```bash
sudo pacman -S cmake gcc swig python mesa glew libglvnd libxml2 cminpack eigen glm fltk
```

**Ubuntu/Debian:**
```bash
sudo apt install cmake g++ swig python3-dev libfltk1.3-dev libglew-dev \
  libglm-dev libeigen3-dev libcminpack-dev libxml2-dev
```

#### CMake Version Note

OpenVSP requires CMake 3.24+. If your system has CMake 4.x, you may need to add
`-DCMAKE_POLICY_VERSION_MINIMUM=3.5` to work around compatibility issues with bundled libraries.

#### Build Steps

```bash
# Clone OpenVSP
git clone https://github.com/OpenVSP/OpenVSP.git /tmp/OpenVSP
cd /tmp/OpenVSP

# Create build directory using SuperProject (recommended)
mkdir build-libs && cd build-libs

# Configure with Python support
# Note: Replace Python paths with your actual Python installation
cmake ../SuperProject \
  -DCMAKE_C_COMPILER=/usr/bin/gcc \
  -DCMAKE_CXX_COMPILER=/usr/bin/g++ \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX=$HOME/.local \
  -DPYTHON_EXECUTABLE=$(which python3) \
  -DPYTHON_LIBRARY=$(python3-config --prefix)/lib/libpython3.so \
  -DPYTHON_INCLUDE_DIR=$(python3 -c "import sysconfig; print(sysconfig.get_path('include'))")

# Build (takes 10-30 minutes)
make -j$(nproc)

# Install binaries
make install
```

#### Installing Python Packages

The Python packages must be installed in dependency order:

```bash
BUILD_DIR=/tmp/OpenVSP/build-libs/OpenVSP-prefix/src/OpenVSP-build/python_pseudo

# 1. Install utilities (base dependency)
cd $BUILD_DIR/utilities && pip install .

# 2. Install openvsp_config
cd $BUILD_DIR/openvsp_config && pip install .

# 3. Install degen_geom
cd $BUILD_DIR/degen_geom && pip install .

# 4. Install openvsp (main package)
cd $BUILD_DIR/openvsp && pip install .
```

#### Verify Installation

```bash
# Test Python import
python3 -c "import openvsp as vsp; print('OpenVSP version:', vsp.GetVSPVersion())"

# Test binaries
vsp --version
vspaero --version
```

#### Symlink Binaries (if not using make install)

```bash
VSP_PKG=/tmp/OpenVSP/build-libs/OpenVSP-prefix/src/OpenVSP-build/_CPack_Packages/Linux/ZIP/OpenVSP-*/

ln -sf $VSP_PKG/vsp ~/.local/bin/vsp
ln -sf $VSP_PKG/vspaero ~/.local/bin/vspaero
ln -sf $VSP_PKG/vspscript ~/.local/bin/vspscript
```

## Verifying Installation

```bash
# Check OpenVSP CLI availability
aerotui vsp status

# Or manually verify
vsp --version
python3 -c "import openvsp; print(openvsp.GetVSPVersion())"
vspaero --version
```

Expected output:
```
OpenVSP Status:
  Available: Yes
  Version: 3.38.0
  Python API: Yes
  VSPAERO: Yes
```

## Architecture

AeroTUI uses a Python subprocess bridge to communicate with OpenVSP:

```
┌─────────────┐     ┌──────────────────┐     ┌────────────────┐
│  AeroTUI    │────▶│  Python Bridge   │────▶│  OpenVSP API   │
│  (TypeScript)    │  (subprocess)     │     │  (C++/Python)  │
└─────────────┘     └──────────────────┘     └────────────────┘
```

### Key Files
- `src/integrations/openvsp/service.ts` - High-level TypeScript API
- `src/integrations/openvsp/types.ts` - Type definitions
- `src/integrations/openvsp/scripts/` - Python bridge scripts

## CLI Commands

### Status Check
```bash
aerotui vsp status
```

### Load VSP3 Model
```bash
aerotui vsp load aircraft.vsp3
```

### Export Geometry
```bash
# Export to STL
aerotui vsp export aircraft.vsp3 -o output.stl

# Export to OBJ
aerotui vsp export aircraft.vsp3 -o output.obj

# Export to STEP
aerotui vsp export aircraft.vsp3 -o output.step
```

### Create Wing Geometry
```bash
# Create wing with default parameters
aerotui vsp wing MainWing

# Create wing with custom span and chord
aerotui vsp wing MainWing --span=10 --chord=2
```

### Create Fuselage Geometry
```bash
# Create fuselage with custom length and diameter
aerotui vsp fuselage Body --length=20 --diameter=2.5
```

### Run VSPAERO Analysis
```bash
# Single-point analysis
aerotui vsp analyze aircraft.vsp3 -a 5 -M 0.3

# Get analysis results in JSON
aerotui vsp analyze aircraft.vsp3 -a 5 --json
```

### Compute Mass Properties
```bash
aerotui vsp mass aircraft.vsp3
```

## TUI Integration

The VSP Tab (Tab 5 or press `5`) provides a graphical interface:

### Browser Panel (Left)
- Status indicator (available/unavailable)
- Model info (name, file path)
- View selection (Status/Geometry/Analysis/Export)

### Main Panel (Center)
- Status view: Installation status and version info
- Geometry view: Component tree browser
- Analysis view: VSPAERO setup and results
- Export view: Format selection and export options

### Results Panel (Right)
- Component details
- Analysis results (CL, CD, Cm, etc.)
- Export status

### Keyboard Shortcuts (VSP Tab)
| Key | Action |
|-----|--------|
| `l` | Load VSP3 file |
| `e` | Export geometry |
| `a` | Run VSPAERO analysis |
| `r` | Refresh status |
| `j/k` | Navigate components |

## Python API Bridge

The integration uses Python subprocess calls for OpenVSP operations. Example Python scripts are in `src/integrations/openvsp/scripts/`:

### vsp_status.py
Checks OpenVSP availability and returns JSON status.

### vsp_load.py
Loads a VSP3 model and returns geometry information.

### vsp_export.py
Exports geometry to various formats (STL, OBJ, STEP).

### vsp_analyze.py
Runs VSPAERO analysis and returns results.

## Error Handling

### Common Issues

**OpenVSP not found**
```
Error: OpenVSP not available
Solution: Install OpenVSP or add to PATH
```

**Python API not available**
```
Error: Python API not available
Solution: Install OpenVSP Python bindings
  pip install openvsp
  # or reinstall OpenVSP with Python support
```

**VSPAERO not found**
```
Error: VSPAERO not available for analysis
Solution: Install VSPAERO (included with OpenVSP)
```

**OpenVSP crashes on Wayland (libdecor error)**
```
libdecor-gtk-WARNING: Failed to initialize GTK
Failed to load plugin 'libdecor-gtk.so': failed to init
```

OpenVSP uses FLTK which has issues with native Wayland. AeroTUI automatically sets `FLTK_BACKEND=x11` to use XWayland instead.

If launching VSP manually on Wayland (Hyprland, Sway, GNOME Wayland, etc.):
```bash
FLTK_BACKEND=x11 vsp
# Or with a file
FLTK_BACKEND=x11 vsp model.vsp3
```

### Debug Mode
```bash
# Enable verbose output
DEBUG=1 aerotui vsp status
```

## Supported Export Formats

| Format | Extension | Description |
|--------|-----------|-------------|
| STL | .stl | Stereolithography (mesh) |
| OBJ | .obj | Wavefront OBJ (mesh) |
| STEP | .step/.stp | CAD interchange format |
| IGES | .iges/.igs | CAD interchange format |
| X3D | .x3d | Web 3D format |

## VSPAERO Analysis

VSPAERO performs panel method or VLM (Vortex Lattice Method) analysis:

### Analysis Types
- **Panel Method**: Full 3D panel analysis
- **VLM**: Faster vortex lattice approximation

### Output Data
- Lift coefficient (CL)
- Drag coefficient (CD)
- Pitching moment (Cm)
- Lift distribution
- Pressure distribution

## API Reference

See `src/integrations/openvsp/types.ts` for TypeScript type definitions:

```typescript
interface VSPServiceStatus {
  available: boolean;
  pythonApiAvailable: boolean;
  vspaeroAvailable: boolean;
  version?: string;
  executablePath?: string;
}

interface VSPModel {
  name: string;
  filePath?: string;
  geometries: VSPGeomInfo[];
  modified: boolean;
}

interface VSPAeroResult {
  alpha: number;
  mach: number;
  CL: number;
  CD: number;
  Cm: number;
  CDi: number;
  e: number;
}
```

## Resources

- [OpenVSP Official Website](https://openvsp.org/)
- [OpenVSP GitHub Repository](https://github.com/OpenVSP/OpenVSP)
- [OpenVSP API Documentation](https://openvsp.org/api/)
- [VSPAERO Manual](https://openvsp.org/wiki/doku.php?id=vspaero)
