# OpenVSP C++ API Integration

> Comprehensive documentation for integrating OpenVSP's C++ API via Bun FFI for native performance.

## Table of Contents

1. [Overview](#overview)
2. [Building OpenVSP Shared Library](#building-openvsp-shared-library)
3. [FFI Binding Setup](#ffi-binding-setup)
4. [API Function Reference](#api-function-reference)
5. [Data Types](#data-types)
6. [Usage Examples](#usage-examples)
7. [Memory Management](#memory-management)
8. [Error Handling](#error-handling)

---

## Overview

OpenVSP (Open Vehicle Sketch Pad) is a parametric aircraft geometry tool developed by NASA. It provides:

- **Parametric Geometry**: Wings, fuselages, pods, propellers, etc.
- **Analysis Tools**: Mass properties, parasite drag, VSPAero (panel/VLM)
- **Mesh Generation**: CFD mesh, FEA mesh
- **File I/O**: VSP3, STL, OBJ, IGES, STEP export

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        AeroTUI                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                   TypeScript Layer                        │  │
│  │  ┌────────────────────────────────────────────────────┐  │  │
│  │  │              OpenVSP Service                        │  │  │
│  │  │  • loadModel()    • createWing()                    │  │  │
│  │  │  • saveModel()    • runVSPAero()                    │  │  │
│  │  └────────────────────────────────────────────────────┘  │  │
│  │                          │                                │  │
│  │                          ▼                                │  │
│  │  ┌────────────────────────────────────────────────────┐  │  │
│  │  │              FFI Bindings (Bun)                     │  │  │
│  │  │  dlopen("libvsp_api.so")                            │  │  │
│  │  └────────────────────────────────────────────────────┘  │  │
│  └──────────────────────────────────────────────────────────┘  │
│                              │                                  │
│                              ▼                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │              OpenVSP C++ Library                          │  │
│  │  libvsp_api.so / libvsp_api.dylib / vsp_api.dll          │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

---

## Building OpenVSP Shared Library

### Prerequisites

```bash
# Ubuntu/Debian
sudo apt-get install -y \
  build-essential cmake git \
  libfltk1.3-dev libglew-dev libglm-dev \
  libxml2-dev libcminpack-dev libeigen3-dev \
  swig python3-dev

# macOS
brew install cmake fltk glew glm libxml2 eigen swig
```

### Build Steps

```bash
# Clone OpenVSP
git clone https://github.com/OpenVSP/OpenVSP.git
cd OpenVSP

# Create build directories
mkdir -p build/Libraries build/vsp

# Build Libraries
cd build/Libraries
cmake ../../Libraries
make -j$(nproc)
cd ../..

# Build OpenVSP with API library
cd build/vsp
cmake ../../src \
  -DVSP_LIBRARY_PATH=../Libraries \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=ON \
  -DVSP_COPY_API=ON

make -j$(nproc)
```

### Output Files

After building, you'll have:

```
build/vsp/
├── vsp                    # GUI executable
├── vspscript              # Headless script runner
├── vspaero                # Panel/VLM solver
├── api/
│   ├── libvsp.so          # Main shared library (Linux)
│   ├── libvsp.dylib       # Main shared library (macOS)
│   ├── vsp.dll            # Main shared library (Windows)
│   ├── vsp_g.h            # C header for API
│   └── python/
│       └── openvsp.py     # Python bindings (SWIG)
```

### Installation

```bash
# Linux
sudo cp build/vsp/api/libvsp.so /usr/local/lib/
sudo ldconfig

# macOS  
sudo cp build/vsp/api/libvsp.dylib /usr/local/lib/

# Verify
ls -la /usr/local/lib/libvsp*
```

---

## FFI Binding Setup

### Bun FFI Configuration

```typescript
// src/integrations/openvsp/ffi.ts
import { dlopen, FFIType, suffix, ptr, CString } from 'bun:ffi';

// Detect platform-specific library path
function getLibraryPath(): string {
  const paths = [
    `/usr/local/lib/libvsp.${suffix}`,
    `/usr/lib/libvsp.${suffix}`,
    `${process.env.HOME}/.local/lib/libvsp.${suffix}`,
    `./libvsp.${suffix}`,
  ];
  
  for (const path of paths) {
    if (Bun.file(path).exists()) return path;
  }
  
  throw new Error('OpenVSP library not found. See docs/api/openvsp-api.md for installation.');
}

// Define FFI symbols
const symbols = {
  // === Vehicle Operations ===
  VSPRenew: {
    args: [],
    returns: FFIType.void,
  },
  ClearVSPModel: {
    args: [],
    returns: FFIType.void,
  },
  
  // === File I/O ===
  ReadVSPFile: {
    args: [FFIType.cstring],
    returns: FFIType.void,
  },
  WriteVSPFile: {
    args: [FFIType.cstring, FFIType.int],
    returns: FFIType.void,
  },
  GetVSPFileName: {
    args: [],
    returns: FFIType.cstring,
  },
  
  // === Geometry Creation ===
  AddGeom: {
    args: [FFIType.cstring, FFIType.cstring],
    returns: FFIType.cstring,
  },
  DeleteGeom: {
    args: [FFIType.cstring],
    returns: FFIType.void,
  },
  CopyGeomToClipboard: {
    args: [FFIType.cstring],
    returns: FFIType.void,
  },
  PasteGeomClipboard: {
    args: [FFIType.cstring],
    returns: FFIType.ptr, // Returns array of IDs
  },
  
  // === Geometry Queries ===
  GetGeomTypes: {
    args: [],
    returns: FFIType.ptr, // StringArray
  },
  FindGeoms: {
    args: [],
    returns: FFIType.ptr, // StringArray
  },
  FindGeomsWithName: {
    args: [FFIType.cstring],
    returns: FFIType.ptr, // StringArray
  },
  GetGeomName: {
    args: [FFIType.cstring],
    returns: FFIType.cstring,
  },
  SetGeomName: {
    args: [FFIType.cstring, FFIType.cstring],
    returns: FFIType.void,
  },
  GetGeomTypeName: {
    args: [FFIType.cstring],
    returns: FFIType.cstring,
  },
  
  // === Parameter Operations ===
  GetParm: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.cstring],
    returns: FFIType.cstring, // Parm ID
  },
  GetParmVal: {
    args: [FFIType.cstring],
    returns: FFIType.double,
  },
  SetParmVal: {
    args: [FFIType.cstring, FFIType.double],
    returns: FFIType.double, // Returns clamped value
  },
  SetParmValLimits: {
    args: [FFIType.cstring, FFIType.double, FFIType.double, FFIType.double],
    returns: FFIType.double,
  },
  GetParmUpperLimit: {
    args: [FFIType.cstring],
    returns: FFIType.double,
  },
  GetParmLowerLimit: {
    args: [FFIType.cstring],
    returns: FFIType.double,
  },
  
  // === Analysis Operations ===
  ListAnalysis: {
    args: [],
    returns: FFIType.ptr, // StringArray
  },
  GetAnalysisInputNames: {
    args: [FFIType.cstring],
    returns: FFIType.ptr, // StringArray
  },
  GetIntAnalysisInput: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.int],
    returns: FFIType.ptr, // IntArray
  },
  GetDoubleAnalysisInput: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.int],
    returns: FFIType.ptr, // DoubleArray
  },
  SetIntAnalysisInput: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.ptr, FFIType.int],
    returns: FFIType.void,
  },
  SetDoubleAnalysisInput: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.ptr, FFIType.int],
    returns: FFIType.void,
  },
  ExecAnalysis: {
    args: [FFIType.cstring],
    returns: FFIType.cstring, // Results ID
  },
  
  // === Mass Properties ===
  ComputeMassProps: {
    args: [FFIType.int, FFIType.int],
    returns: FFIType.cstring, // Results ID
  },
  
  // === Mesh Generation ===
  ComputeCFDMesh: {
    args: [FFIType.int, FFIType.int],
    returns: FFIType.void,
  },
  ComputeFEAMesh: {
    args: [FFIType.int, FFIType.int],
    returns: FFIType.void,
  },
  
  // === Export ===
  ExportFile: {
    args: [FFIType.cstring, FFIType.int, FFIType.int],
    returns: FFIType.void,
  },
  
  // === Results ===
  GetNumResults: {
    args: [FFIType.cstring],
    returns: FFIType.int,
  },
  GetResultsName: {
    args: [FFIType.cstring, FFIType.int],
    returns: FFIType.cstring,
  },
  GetNumData: {
    args: [FFIType.cstring, FFIType.cstring],
    returns: FFIType.int,
  },
  GetDoubleResults: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.int],
    returns: FFIType.ptr, // DoubleArray
  },
  GetIntResults: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.int],
    returns: FFIType.ptr, // IntArray
  },
  GetStringResults: {
    args: [FFIType.cstring, FFIType.cstring, FFIType.int],
    returns: FFIType.ptr, // StringArray
  },
  DeleteAllResults: {
    args: [],
    returns: FFIType.void,
  },
  
  // === Error Handling ===
  GetErrorString: {
    args: [],
    returns: FFIType.cstring,
  },
  GetErrorStringTotalCount: {
    args: [],
    returns: FFIType.int,
  },
  PopErrorString: {
    args: [],
    returns: FFIType.cstring,
  },
} as const;

// Open library
export const vsp = dlopen(getLibraryPath(), symbols);
```

---

## API Function Reference

### Vehicle Operations

| Function | Description | Parameters | Returns |
|----------|-------------|------------|---------|
| `VSPRenew()` | Clear model and reset | None | void |
| `ClearVSPModel()` | Clear current model | None | void |

### File I/O

| Function | Description | Parameters | Returns |
|----------|-------------|------------|---------|
| `ReadVSPFile(filename)` | Load .vsp3 file | `string` path | void |
| `WriteVSPFile(filename, set)` | Save .vsp3 file | path, set_index | void |
| `GetVSPFileName()` | Get current filename | None | string |

### Geometry Creation

| Function | Description | Parameters | Returns |
|----------|-------------|------------|---------|
| `AddGeom(type, parent)` | Create new geometry | type_name, parent_id | geom_id |
| `DeleteGeom(id)` | Remove geometry | geom_id | void |

**Geometry Types:**

```typescript
const GeomTypes = {
  WING: 'WING',
  FUSELAGE: 'FUSELAGE',
  POD: 'POD',
  STACK: 'STACK',
  BLANK: 'BLANK',
  DUCT: 'DUCT',
  PROP: 'PROP',
  HINGE: 'HINGE',
  CONFORMAL: 'CONFORMAL',
  BODY_OF_REVOLUTION: 'BODYOFREVOLUTION',
  HUMAN: 'HUMAN',
  WIRE_FRAME: 'WIREFRAME',
} as const;
```

### Parameter Operations

| Function | Description | Parameters | Returns |
|----------|-------------|------------|---------|
| `GetParm(geom_id, name, group)` | Get parameter ID | geom, name, group | parm_id |
| `GetParmVal(parm_id)` | Get parameter value | parm_id | double |
| `SetParmVal(parm_id, val)` | Set parameter value | parm_id, value | clamped_value |
| `SetParmValLimits(id, val, min, max)` | Set with limits | id, val, min, max | clamped_value |

**Common Wing Parameters:**

```typescript
const WingParams = {
  // Planform
  Span: { name: 'Span', group: 'XSec_1' },
  RootChord: { name: 'Root_Chord', group: 'XSec_1' },
  TipChord: { name: 'Tip_Chord', group: 'XSec_1' },
  Sweep: { name: 'Sweep', group: 'XSec_1' },
  Dihedral: { name: 'Dihedral', group: 'XSec_1' },
  
  // Airfoil
  ThickChord: { name: 'ThickChord', group: 'XSecCurve_0' },
  Camber: { name: 'Camber', group: 'XSecCurve_0' },
  CamberLoc: { name: 'CamberLoc', group: 'XSecCurve_0' },
  
  // Position
  X_Loc: { name: 'X_Location', group: 'XForm' },
  Y_Loc: { name: 'Y_Location', group: 'XForm' },
  Z_Loc: { name: 'Z_Location', group: 'XForm' },
};
```

### Analysis Operations

| Function | Description | Parameters | Returns |
|----------|-------------|------------|---------|
| `ListAnalysis()` | Get available analyses | None | string[] |
| `ExecAnalysis(name)` | Run analysis | analysis_name | results_id |
| `ComputeMassProps(set, numSlice)` | Mass properties | set_index, slices | results_id |
| `ComputeCFDMesh(set, file)` | Generate CFD mesh | set_index, file_type | void |

**Available Analyses:**

- `VSPAEROComputeGeometry` - Prepare geometry for VSPAero
- `VSPAEROSinglePoint` - Single flight condition
- `VSPAEROSweep` - Parameter sweep
- `ParasiteDrag` - Component buildup drag
- `CompGeom` - Mesh statistics
- `MassProp` - Mass properties
- `PlanarSlice` - Cross-section cuts
- `WaveEval` - Wave drag (Sears-Haack)

### Export Functions

| Function | Description | Parameters | Returns |
|----------|-------------|------------|---------|
| `ExportFile(filename, type, set)` | Export geometry | path, type, set | void |

**Export Types:**

```typescript
const ExportType = {
  EXPORT_STL: 4,
  EXPORT_OBJ: 6,
  EXPORT_IGES: 10,
  EXPORT_STEP: 11,
  EXPORT_SELIG_AIRFOIL: 14,
  EXPORT_BEZIER_AIRFOIL: 15,
  EXPORT_PLOT3D: 16,
  EXPORT_CART3D: 17,
  EXPORT_POVRAY: 18,
  EXPORT_DXF: 19,
  EXPORT_SVG: 20,
};
```

---

## Data Types

### vec3d

3D vector used throughout OpenVSP:

```typescript
interface Vec3d {
  x: number;
  y: number;
  z: number;
}

// FFI representation
const vec3dSize = 24; // 3 * sizeof(double)
```

### Matrix4d

4x4 transformation matrix:

```typescript
interface Matrix4d {
  data: number[]; // 16 elements, row-major
}
```

### StringArray

Array of strings returned by many functions:

```typescript
// Reading StringArray from FFI
function readStringArray(ptr: number): string[] {
  const results: string[] = [];
  // Implementation depends on OpenVSP's array format
  // Usually: count followed by pointers
  return results;
}
```

---

## Usage Examples

### Creating a Simple Wing

```typescript
import { vsp } from './ffi';

// Clear any existing model
vsp.symbols.VSPRenew();

// Add a wing
const wingId = vsp.symbols.AddGeom('WING', '');
console.log('Created wing:', wingId);

// Set wing parameters
const spanParm = vsp.symbols.GetParm(wingId, 'Span', 'XSec_1');
vsp.symbols.SetParmVal(spanParm, 10.0); // 10 meter span

const chordParm = vsp.symbols.GetParm(wingId, 'Root_Chord', 'XSec_1');
vsp.symbols.SetParmVal(chordParm, 2.0); // 2 meter chord

const sweepParm = vsp.symbols.GetParm(wingId, 'Sweep', 'XSec_1');
vsp.symbols.SetParmVal(sweepParm, 25.0); // 25 degree sweep

// Save the model
vsp.symbols.WriteVSPFile('simple_wing.vsp3', 0);

console.log('Saved model to simple_wing.vsp3');
```

### Loading and Analyzing a Model

```typescript
import { vsp } from './ffi';

// Load existing model
vsp.symbols.ReadVSPFile('aircraft.vsp3');

// List all geometries
const geoms = vsp.symbols.FindGeoms();
console.log('Geometries in model:', geoms);

// Compute mass properties
const massResultsId = vsp.symbols.ComputeMassProps(0, 10);

// Get results
const mass = vsp.symbols.GetDoubleResults(massResultsId, 'Total_Mass', 0);
const cgX = vsp.symbols.GetDoubleResults(massResultsId, 'Total_CG_X', 0);
const cgY = vsp.symbols.GetDoubleResults(massResultsId, 'Total_CG_Y', 0);
const cgZ = vsp.symbols.GetDoubleResults(massResultsId, 'Total_CG_Z', 0);

console.log(`Mass: ${mass} kg`);
console.log(`CG: (${cgX}, ${cgY}, ${cgZ})`);
```

### Running VSPAero Analysis

```typescript
import { vsp } from './ffi';

// Load model
vsp.symbols.ReadVSPFile('aircraft.vsp3');

// Setup VSPAero
const analysisName = 'VSPAEROSinglePoint';

// Set analysis inputs
vsp.symbols.SetDoubleAnalysisInput(analysisName, 'Alpha', [5.0], 1);
vsp.symbols.SetDoubleAnalysisInput(analysisName, 'Mach', [0.3], 1);
vsp.symbols.SetDoubleAnalysisInput(analysisName, 'ReCref', [6e6], 1);

// Geometry computation first
vsp.symbols.ExecAnalysis('VSPAEROComputeGeometry');

// Run analysis
const resultsId = vsp.symbols.ExecAnalysis(analysisName);

// Get aerodynamic coefficients
const CL = vsp.symbols.GetDoubleResults(resultsId, 'CL', 0);
const CD = vsp.symbols.GetDoubleResults(resultsId, 'CDtot', 0);
const CM = vsp.symbols.GetDoubleResults(resultsId, 'CMy', 0);

console.log(`CL = ${CL}, CD = ${CD}, CM = ${CM}`);
```

### Exporting for Visualization

```typescript
import { vsp } from './ffi';

// Load model
vsp.symbols.ReadVSPFile('aircraft.vsp3');

// Export to STL for Three.js visualization
vsp.symbols.ExportFile('aircraft.stl', 4, 0); // EXPORT_STL = 4

// Export to OBJ with materials
vsp.symbols.ExportFile('aircraft.obj', 6, 0); // EXPORT_OBJ = 6

console.log('Exported for visualization');
```

---

## Memory Management

### String Handling

```typescript
// OpenVSP returns C strings that may need to be copied
function safeString(cstr: CString): string {
  if (!cstr) return '';
  const str = cstr.toString();
  // OpenVSP manages its own string memory
  return str;
}
```

### Array Handling

```typescript
// Double arrays from results
function readDoubleArray(ptr: number, count: number): number[] {
  const view = new Float64Array(
    Bun.FFI.toArrayBuffer(ptr, 0, count * 8)
  );
  return Array.from(view);
}
```

### Cleanup

```typescript
// Always clean up results when done
function cleanup() {
  vsp.symbols.DeleteAllResults();
  vsp.symbols.ClearVSPModel();
}

// Use try/finally pattern
async function safeAnalysis<T>(fn: () => T): Promise<T> {
  try {
    return await fn();
  } finally {
    cleanup();
  }
}
```

---

## Error Handling

### Checking for Errors

```typescript
function checkVSPError(): void {
  const errorCount = vsp.symbols.GetErrorStringTotalCount();
  
  if (errorCount > 0) {
    const errors: string[] = [];
    for (let i = 0; i < errorCount; i++) {
      errors.push(vsp.symbols.PopErrorString());
    }
    throw new VSPError(errors.join('\n'));
  }
}

class VSPError extends Error {
  constructor(message: string) {
    super(`OpenVSP Error: ${message}`);
    this.name = 'VSPError';
  }
}
```

### Wrapping API Calls

```typescript
function vspCall<T>(fn: () => T, operation: string): T {
  const result = fn();
  checkVSPError();
  return result;
}

// Usage
const wingId = vspCall(
  () => vsp.symbols.AddGeom('WING', ''),
  'AddGeom'
);
```

---

## VSPAero Deep Dive

### Analysis Modes

| Mode | Description | Speed | Accuracy |
|------|-------------|-------|----------|
| VLM | Vortex Lattice Method | Fast | Linear |
| Panel | Panel Method | Medium | Better |
| Unsteady | Time-accurate | Slow | Dynamic |

### VSPAero Input Parameters

```typescript
interface VSPAeroInputs {
  // Flight condition
  Alpha: number;           // Angle of attack [deg]
  Beta: number;            // Sideslip [deg]
  Mach: number;            // Mach number
  ReCref: number;          // Reynolds number based on ref chord
  
  // Reference quantities
  Sref: number;            // Reference area
  bref: number;            // Reference span
  cref: number;            // Reference chord
  
  // Analysis settings
  NCPU: number;            // Number of CPUs
  WakeNumIter: number;     // Wake relaxation iterations
  
  // Stability derivatives
  StabilityCalcFlag: boolean;
  StabilityType: number;   // 0=steady, 1=unsteady
}
```

### VSPAero Output Results

```typescript
interface VSPAeroResults {
  // Force coefficients
  CL: number;              // Lift coefficient
  CDtot: number;           // Total drag coefficient
  CDi: number;             // Induced drag
  CDo: number;             // Parasite drag
  
  // Moment coefficients
  CMx: number;             // Roll moment
  CMy: number;             // Pitch moment
  CMz: number;             // Yaw moment
  
  // Side force
  CY: number;              // Side force coefficient
  
  // Efficiency
  E: number;               // Oswald efficiency
  
  // Per-component breakdown available
}
```

---

## References

- [OpenVSP API Documentation](https://openvsp.org/api_docs/latest/index.html)
- [OpenVSP GitHub Repository](https://github.com/OpenVSP/OpenVSP)
- [OpenVSP Workshop Materials](http://openvsp.org/wiki/doku.php?id=workshop2020)
- [Bun FFI Documentation](https://bun.sh/docs/api/ffi)
