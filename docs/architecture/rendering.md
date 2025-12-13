# AeroTUI Rendering & Visualization

> Documentation for the multi-tier visualization system supporting terminal, browser, and native OpenGL rendering.

## Table of Contents

1. [Rendering Architecture](#rendering-architecture)
2. [Terminal Rendering](#terminal-rendering)
3. [Browser/WebGL Rendering](#browserwebgl-rendering)
4. [Native OpenGL Rendering](#native-opengl-rendering)
5. [OpenVSP Integration](#openvsp-integration)
6. [Implementation Guide](#implementation-guide)

---

## Rendering Architecture

AeroTUI uses a tiered visualization approach, automatically selecting the best method based on terminal capabilities and user preferences:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Visualization Request                           │
│                    (Airfoil shape, polar plot, 3D model)               │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                      Capability Detection                               │
│  • Check TERM, COLORTERM environment                                    │
│  • Detect Kitty/iTerm2/Sixel support                                   │
│  • Check if X11/Wayland display available                              │
│  • Check browser availability                                           │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                    ┌───────────────┼───────────────┐
                    ▼               ▼               ▼
            ┌─────────────┐ ┌─────────────┐ ┌─────────────┐
            │   ASCII     │ │  Terminal   │ │   Native    │
            │  Fallback   │ │  Graphics   │ │   Window    │
            │             │ │             │ │             │
            │ • Unicode   │ │ • Kitty     │ │ • OpenGL    │
            │ • Braille   │ │ • Sixel     │ │ • Browser   │
            │ • Block     │ │ • iTerm2    │ │ • WebGL     │
            └─────────────┘ └─────────────┘ └─────────────┘
```

### Tier Priority

| Tier | Method | When Used | Quality |
|------|--------|-----------|---------|
| 1 | Native OpenGL | `--native-gl` flag or config | Highest |
| 2 | Browser WebGL | 3D models, complex viz | High |
| 3 | Kitty Graphics | Kitty/WezTerm/Ghostty detected | High |
| 4 | Sixel | Sixel-capable terminal | Medium |
| 5 | iTerm2 | iTerm2 detected | Medium |
| 6 | ASCII/Unicode | Universal fallback | Basic |

---

## Terminal Rendering

### ASCII Airfoil Rendering

```typescript
// src/visualization/ascii.ts

export function renderAirfoilASCII(
  coords: number[][],
  width: number = 60,
  height: number = 20
): string {
  // Find bounds
  const xs = coords.map(c => c[0]);
  const ys = coords.map(c => c[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  
  // Create canvas
  const canvas: string[][] = Array(height).fill(null)
    .map(() => Array(width).fill(' '));
  
  // Scale and plot points
  for (const [x, y] of coords) {
    const px = Math.floor((x - minX) / (maxX - minX) * (width - 1));
    const py = Math.floor((1 - (y - minY) / (maxY - minY)) * (height - 1));
    if (py >= 0 && py < height && px >= 0 && px < width) {
      canvas[py][px] = '●';
    }
  }
  
  // Add chord line
  const chordY = Math.floor(height / 2);
  for (let x = 0; x < width; x++) {
    if (canvas[chordY][x] === ' ') canvas[chordY][x] = '─';
  }
  
  return canvas.map(row => row.join('')).join('\n');
}

// Example output:
//                     ●●●●●●●●●●●●●
//                 ●●●●              ●●●●
//              ●●●                      ●●●
//           ●●●                            ●●
// ─────────●●──────────────────────────────────●●─────
//           ●●                              ●●
//              ●●●                      ●●●
//                  ●●●●●●●●●●●●●●●●●●●●●
```

### ASCII Polar Plot

```typescript
export function renderPolarASCII(
  alphas: number[],
  CLs: number[],
  width: number = 50,
  height: number = 20
): string {
  const minA = Math.min(...alphas), maxA = Math.max(...alphas);
  const minCL = Math.min(...CLs), maxCL = Math.max(...CLs);
  
  const canvas: string[][] = Array(height).fill(null)
    .map(() => Array(width).fill(' '));
  
  // Draw axes
  const zeroY = Math.floor((maxCL / (maxCL - minCL)) * (height - 1));
  const zeroX = Math.floor((-minA / (maxA - minA)) * (width - 1));
  
  // Horizontal axis
  for (let x = 0; x < width; x++) {
    canvas[zeroY][x] = '─';
  }
  // Vertical axis
  for (let y = 0; y < height; y++) {
    canvas[y][zeroX] = '│';
  }
  canvas[zeroY][zeroX] = '┼';
  
  // Plot data
  for (let i = 0; i < alphas.length; i++) {
    const px = Math.floor((alphas[i] - minA) / (maxA - minA) * (width - 1));
    const py = Math.floor((1 - (CLs[i] - minCL) / (maxCL - minCL)) * (height - 1));
    if (py >= 0 && py < height && px >= 0 && px < width) {
      canvas[py][px] = '●';
    }
  }
  
  // Add labels
  const result = canvas.map(row => row.join('')).join('\n');
  return `CL\n${result}\n${''.padStart(width/2)}α [deg]`;
}
```

### Terminal Graphics Protocol (Kitty)

```typescript
// src/visualization/terminal.ts
import { execSync } from 'child_process';

export function detectTerminalCapabilities(): {
  kitty: boolean;
  sixel: boolean;
  iterm2: boolean;
} {
  const term = process.env.TERM || '';
  const termProgram = process.env.TERM_PROGRAM || '';
  const kittyId = process.env.KITTY_WINDOW_ID;
  
  return {
    kitty: !!kittyId || term.includes('kitty'),
    sixel: checkSixelSupport(),
    iterm2: termProgram === 'iTerm.app',
  };
}

function checkSixelSupport(): boolean {
  // Query terminal for sixel support via DA1
  // This is simplified - real implementation needs async terminal query
  const validTerms = ['mlterm', 'yaft', 'foot', 'contour'];
  return validTerms.some(t => (process.env.TERM || '').includes(t));
}

export async function renderImageKitty(pngBuffer: Buffer): Promise<void> {
  const base64 = pngBuffer.toString('base64');
  const chunkSize = 4096;
  
  for (let i = 0; i < base64.length; i += chunkSize) {
    const chunk = base64.slice(i, i + chunkSize);
    const isLast = i + chunkSize >= base64.length;
    
    if (i === 0) {
      // First chunk: include format info
      process.stdout.write(`\x1b_Ga=T,f=100,m=${isLast ? 0 : 1};${chunk}\x1b\\`);
    } else {
      // Continuation chunk
      process.stdout.write(`\x1b_Gm=${isLast ? 0 : 1};${chunk}\x1b\\`);
    }
  }
  process.stdout.write('\n');
}

export async function renderImageSixel(pngBuffer: Buffer): Promise<void> {
  // Convert PNG to Sixel using ImageMagick
  const sixel = execSync('convert - sixel:-', {
    input: pngBuffer,
    maxBuffer: 10 * 1024 * 1024,
  });
  process.stdout.write(sixel);
}

export async function renderImageiTerm2(pngBuffer: Buffer): Promise<void> {
  const base64 = pngBuffer.toString('base64');
  const filename = 'image.png';
  
  process.stdout.write(`\x1b]1337;File=name=${Buffer.from(filename).toString('base64')};inline=1:${base64}\x07`);
  process.stdout.write('\n');
}
```

### Using terminal-image Package

```typescript
// Simplified approach using terminal-image
import terminalImage from 'terminal-image';

export async function displayImage(imagePath: string): Promise<void> {
  // Auto-detects best protocol (Kitty > iTerm2 > ANSI blocks)
  const output = await terminalImage.file(imagePath, {
    width: '50%',
    height: '50%',
    preserveAspectRatio: true,
  });
  console.log(output);
}

export async function displayImageBuffer(buffer: Buffer): Promise<void> {
  const output = await terminalImage.buffer(buffer, {
    width: 60,
  });
  console.log(output);
}
```

---

## Browser/WebGL Rendering

### Architecture

```
┌──────────────────┐         ┌──────────────────┐
│    AeroTUI       │   HTTP  │     Browser      │
│    (Bun)         │◄───────►│    (Three.js)    │
│                  │   WS    │                  │
│  • Export STL    │         │  • Load model    │
│  • Serve files   │         │  • Render WebGL  │
│  • Handle events │         │  • User interact │
└──────────────────┘         └──────────────────┘
```

### Server-Side Implementation

```typescript
// src/visualization/browser.ts
import { serve } from 'bun';
import { exec } from 'child_process';

let viewerServer: ReturnType<typeof serve> | null = null;

export async function openBrowserViewer(modelPath: string): Promise<void> {
  // Start local server if not running
  if (!viewerServer) {
    viewerServer = serve({
      port: 0, // Auto-assign port
      fetch(req) {
        const url = new URL(req.url);
        
        if (url.pathname === '/') {
          return new Response(VIEWER_HTML, {
            headers: { 'Content-Type': 'text/html' },
          });
        }
        
        if (url.pathname === '/model.stl') {
          return new Response(Bun.file(modelPath));
        }
        
        if (url.pathname === '/three.module.js') {
          return fetch('https://unpkg.com/three@0.160.0/build/three.module.js');
        }
        
        return new Response('Not found', { status: 404 });
      },
    });
  }
  
  const port = viewerServer.port;
  const viewerUrl = `http://localhost:${port}`;
  
  // Open browser
  const openCmd = process.platform === 'darwin' ? 'open' :
                  process.platform === 'win32' ? 'start' : 'xdg-open';
  exec(`${openCmd} ${viewerUrl}`);
  
  console.log(`3D Viewer opened at ${viewerUrl}`);
}

const VIEWER_HTML = `<!DOCTYPE html>
<html>
<head>
  <title>AeroTUI 3D Viewer</title>
  <style>
    body { margin: 0; overflow: hidden; background: #1a1a2e; }
    #info { position: absolute; top: 10px; left: 10px; color: #fff; font-family: monospace; }
  </style>
</head>
<body>
  <div id="info">AeroTUI Viewer | Scroll: Zoom | Drag: Rotate</div>
  <script type="module">
    import * as THREE from '/three.module.js';
    import { OrbitControls } from 'https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js';
    import { STLLoader } from 'https://unpkg.com/three@0.160.0/examples/jsm/loaders/STLLoader.js';
    
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a2e);
    
    const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(5, 5, 5);
    
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    document.body.appendChild(renderer.domElement);
    
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    
    // Lighting
    const ambientLight = new THREE.AmbientLight(0x404040, 0.5);
    scene.add(ambientLight);
    
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
    directionalLight.position.set(5, 10, 7.5);
    scene.add(directionalLight);
    
    // Load STL
    const loader = new STLLoader();
    loader.load('/model.stl', (geometry) => {
      geometry.computeVertexNormals();
      geometry.center();
      
      const material = new THREE.MeshPhongMaterial({
        color: 0x3498db,
        specular: 0x111111,
        shininess: 50,
      });
      
      const mesh = new THREE.Mesh(geometry, material);
      
      // Scale to fit view
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      mesh.scale.multiplyScalar(5 / maxDim);
      
      scene.add(mesh);
    });
    
    // Grid helper
    const gridHelper = new THREE.GridHelper(10, 10, 0x444444, 0x222222);
    scene.add(gridHelper);
    
    // Axes helper
    const axesHelper = new THREE.AxesHelper(2);
    scene.add(axesHelper);
    
    function animate() {
      requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    }
    animate();
    
    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  </script>
</body>
</html>`;
```

---

## Native OpenGL Rendering

### Using node-3d (glfw-raub + webgl-raub)

```typescript
// src/visualization/native.ts
import glfw from 'glfw-raub';
import webgl from 'webgl-raub';
import Image from 'image-raub';
import * as three from 'three';
import { init, addThreeHelpers } from '3d-core-raub';

export async function openNativeViewer(stlPath: string): Promise<void> {
  // Initialize native OpenGL context
  const { doc, gl, requestAnimationFrame } = init({
    isGles3: true,
    isWebGL2: true,
    width: 1280,
    height: 720,
    title: 'AeroTUI 3D Viewer',
  });
  
  // Add Three.js helpers for native context
  addThreeHelpers(three, gl);
  
  // Setup Three.js scene
  const renderer = new three.WebGLRenderer();
  renderer.setSize(doc.w, doc.h);
  
  const scene = new three.Scene();
  scene.background = new three.Color(0x1a1a2e);
  
  const camera = new three.PerspectiveCamera(75, doc.w / doc.h, 0.1, 1000);
  camera.position.set(5, 5, 5);
  camera.lookAt(0, 0, 0);
  
  // Lighting
  scene.add(new three.AmbientLight(0x404040, 0.5));
  const light = new three.DirectionalLight(0xffffff, 1);
  light.position.set(5, 10, 7.5);
  scene.add(light);
  
  // Load STL model
  const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
  const loader = new STLLoader();
  const geometry = loader.parse(await Bun.file(stlPath).arrayBuffer());
  
  geometry.computeVertexNormals();
  geometry.center();
  
  const material = new three.MeshPhongMaterial({
    color: 0x3498db,
    specular: 0x111111,
    shininess: 50,
  });
  
  const mesh = new three.Mesh(geometry, material);
  scene.add(mesh);
  
  // Grid
  scene.add(new three.GridHelper(10, 10));
  
  // Animation loop
  let angle = 0;
  const animate = () => {
    if (doc.shouldClose) {
      process.exit(0);
      return;
    }
    
    // Simple rotation
    angle += 0.01;
    mesh.rotation.y = angle;
    
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  };
  
  animate();
}
```

### Headless Rendering (for CI/servers)

```typescript
// src/visualization/headless.ts
import createGL from 'gl';
import * as three from 'three';
import { PNG } from 'pngjs';

export async function renderToImage(
  stlPath: string,
  width: number = 800,
  height: number = 600
): Promise<Buffer> {
  // Create headless WebGL context
  const gl = createGL(width, height, { preserveDrawingBuffer: true });
  
  // Create custom canvas-like object for Three.js
  const canvas = {
    width,
    height,
    getContext: () => gl,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  
  // Setup Three.js with headless context
  const renderer = new three.WebGLRenderer({
    canvas: canvas as any,
    context: gl as any,
  });
  renderer.setSize(width, height);
  
  const scene = new three.Scene();
  scene.background = new three.Color(0x1a1a2e);
  
  const camera = new three.PerspectiveCamera(75, width / height, 0.1, 1000);
  camera.position.set(5, 5, 5);
  camera.lookAt(0, 0, 0);
  
  // Add lighting
  scene.add(new three.AmbientLight(0x404040));
  const light = new three.DirectionalLight(0xffffff, 1);
  light.position.set(5, 10, 7.5);
  scene.add(light);
  
  // Load and add model...
  // (similar to above)
  
  // Render
  renderer.render(scene, camera);
  
  // Read pixels
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  
  // Flip vertically (OpenGL vs image coordinates)
  const flipped = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = ((height - 1 - y) * width + x) * 4;
      flipped[dstIdx] = pixels[srcIdx];
      flipped[dstIdx + 1] = pixels[srcIdx + 1];
      flipped[dstIdx + 2] = pixels[srcIdx + 2];
      flipped[dstIdx + 3] = pixels[srcIdx + 3];
    }
  }
  
  // Encode to PNG
  const png = new PNG({ width, height });
  png.data = Buffer.from(flipped);
  return PNG.sync.write(png);
}
```

---

## OpenVSP Integration

### Exporting Geometry for Visualization

```typescript
// src/visualization/vsp-export.ts
import { vsp } from '../integrations/openvsp/ffi';

export async function exportVSPForVisualization(
  outputDir: string
): Promise<{ stl: string; obj: string }> {
  const baseName = `model_${Date.now()}`;
  
  // Export STL (for Three.js)
  const stlPath = `${outputDir}/${baseName}.stl`;
  vsp.symbols.ExportFile(stlPath, 4, 0); // EXPORT_STL = 4
  
  // Export OBJ (with materials)
  const objPath = `${outputDir}/${baseName}.obj`;
  vsp.symbols.ExportFile(objPath, 6, 0); // EXPORT_OBJ = 6
  
  return { stl: stlPath, obj: objPath };
}
```

### Real-time OpenVSP Updates

```typescript
// Pattern for live updates during parameter changes
export class VSPViewer {
  private modelPath: string | null = null;
  private debounceTimer: Timer | null = null;
  
  async updateParameter(geomId: string, param: string, value: number): Promise<void> {
    // Update in OpenVSP
    const parmId = vsp.symbols.GetParm(geomId, param, '');
    vsp.symbols.SetParmVal(parmId, value);
    
    // Debounce export to avoid excessive updates
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    
    this.debounceTimer = setTimeout(async () => {
      // Re-export and notify viewer
      const { stl } = await exportVSPForVisualization('/tmp/aerotui');
      this.modelPath = stl;
      this.notifyViewer();
    }, 100);
  }
  
  private notifyViewer(): void {
    // Send WebSocket message to browser viewer, or
    // trigger re-render in native viewer
  }
}
```

---

## Implementation Guide

### Selecting Renderer at Runtime

```typescript
// src/visualization/index.ts

export type RenderMethod = 'ascii' | 'terminal' | 'browser' | 'native';

export function selectBestRenderer(): RenderMethod {
  // Check user preference
  const preferred = process.env.AEROTUI_RENDERER as RenderMethod | undefined;
  if (preferred) return preferred;
  
  // Check capabilities
  const caps = detectTerminalCapabilities();
  
  // For 3D models, prefer browser/native
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
    return 'browser';
  }
  
  // For 2D, use terminal graphics if available
  if (caps.kitty || caps.sixel || caps.iterm2) {
    return 'terminal';
  }
  
  // Fallback
  return 'ascii';
}

export async function visualize(
  type: 'airfoil' | 'polar' | '3d-model',
  data: any,
  method?: RenderMethod
): Promise<void> {
  const renderer = method || selectBestRenderer();
  
  switch (type) {
    case 'airfoil':
      if (renderer === 'ascii') {
        console.log(renderAirfoilASCII(data.coordinates));
      } else {
        const img = await renderAirfoilToImage(data);
        await displayImage(img, renderer);
      }
      break;
      
    case 'polar':
      if (renderer === 'ascii') {
        console.log(renderPolarASCII(data.alphas, data.CLs));
      } else {
        const img = await renderPolarToImage(data);
        await displayImage(img, renderer);
      }
      break;
      
    case '3d-model':
      if (renderer === 'native') {
        await openNativeViewer(data.stlPath);
      } else if (renderer === 'browser') {
        await openBrowserViewer(data.stlPath);
      } else {
        console.log('3D visualization requires browser or native renderer');
        console.log('Set AEROTUI_RENDERER=browser or run with --browser flag');
      }
      break;
  }
}
```

### Integration with TUI

```typescript
// In TUI component
import { visualize } from '../visualization';

function AirfoilPreview({ airfoil }: { airfoil: Airfoil }) {
  const [preview, setPreview] = createSignal('');
  
  createEffect(async () => {
    // For TUI, always use ASCII
    const ascii = renderAirfoilASCII(airfoil.coordinates, 40, 15);
    setPreview(ascii);
  });
  
  return (
    <box border flexDirection="column">
      <text>{preview()}</text>
      <box height={1}>
        <text fg="#666">[v] Open in viewer</text>
      </box>
    </box>
  );
}
```

---

## Dependencies Summary

| Package | Purpose | Required |
|---------|---------|----------|
| `terminal-image` | Auto-detect terminal graphics | Yes |
| `three` | 3D rendering engine | Yes |
| `gl` | Headless WebGL (for CI) | Optional |
| `glfw-raub` | Native OpenGL windows | Optional |
| `webgl-raub` | Native WebGL context | Optional |
| `3d-core-raub` | Three.js native integration | Optional |
| `pngjs` | PNG encoding for headless | Optional |

### Installation

```bash
# Core (required)
bun add terminal-image three

# Headless rendering (optional)
bun add gl pngjs

# Native OpenGL (optional)
bun add glfw-raub webgl-raub 3d-core-raub image-raub
```
