# Implementation Plan: Multi-Protocol Terminal Graphics for Airfoil Rendering

## Goal
Implement smooth, antialiased airfoil curve rendering using terminal graphics protocols with automatic detection and graceful fallback.

## Protocol Priority Chain
```
1. Sixel → Windows Terminal 1.22+, iTerm2, Konsole, WezTerm, VS Code
2. Kitty Graphics → kitty, Ghostty, WezTerm
3. Fallback → Enhanced braille/line mode (everywhere else)
```

---

## Phase 1: Terminal Capability Detection

### 1.1 Create Detection Module
**File:** `src/visualization/terminal-graphics-detect.ts`

**Detection Methods:**

| Protocol | Detection Method | Query | Expected Response |
|----------|-----------------|-------|-------------------|
| Sixel | DA1 (Device Attributes) | `\x1b[c` | Response contains `;4;` |
| Kitty | Send test image with query | `\x1b_Gi=1,a=q;\x1b\\` | Response `\x1b_Gi=1;OK\x1b\\` |
| Both | Environment variables | `$TERM`, `$TERM_PROGRAM` | kitty, iTerm.app, WezTerm |

**OpenTUI Integration:**
- OpenTUI already has `terminal-capability-detection.ts` with DA1 parsing
- Extend to detect Sixel (look for `;4;` in DA1 response)
- Add Kitty graphics query

### 1.2 Caching Strategy
- Detect once at startup
- Cache result in module-level variable
- Expose `getGraphicsProtocol(): 'sixel' | 'kitty' | 'none'`

---

## Phase 2: Sixel Encoder Implementation

### 2.1 Install Dependencies
```bash
bun add sixel        # jerch/node-sixel - TypeScript, WASM-accelerated
```

### 2.2 Create Sixel Renderer
**File:** `src/visualization/sixel-airfoil-renderer.ts`

**Pipeline:**
```
AirfoilCoordinates
  → interpolateArcLength() (existing)
  → Canvas2D rendering (offscreen)
  → Sixel encoding
  → Terminal output escape sequence
```

**Key Functions:**
```typescript
// Create offscreen canvas with airfoil curve
function renderAirfoilToCanvas(
  coords: AirfoilCoordinates,
  width: number,
  height: number,
  options: RenderOptions
): ImageData

// Encode ImageData to Sixel escape sequence
function encodeToSixel(imageData: ImageData): string

// Main render function
export async function renderSixel(
  coords: AirfoilCoordinates,
  options: SixelRenderOptions
): Promise<string>
```

### 2.3 Canvas Rendering Details
- Use `@napi-rs/canvas` or OpenTUI's canvas if available
- Antialiased line drawing with configurable stroke width
- Support for:
  - Airfoil contour (primary color)
  - Chord line (dashed, secondary color)
  - Optional: camber line, thickness distribution

---

## Phase 3: Kitty Graphics Protocol Implementation

### 3.1 Create Kitty Renderer
**File:** `src/visualization/kitty-airfoil-renderer.ts`

**Pipeline:**
```
AirfoilCoordinates
  → Canvas2D rendering (same as Sixel)
  → PNG encoding
  → Base64 encoding
  → Kitty graphics escape sequence
```

**Kitty Protocol Format:**
```
ESC_Gf=100,a=T,<more options>;BASE64_DATA ESC\
```

**Key Functions:**
```typescript
// Encode canvas to Kitty graphics protocol
function encodeToKitty(
  imageData: ImageData,
  options: { transmissionMedium?: 'direct' | 'file' }
): string

export async function renderKitty(
  coords: AirfoilCoordinates,
  options: KittyRenderOptions
): Promise<string>
```

---

## Phase 4: Unified Graphics Renderer

### 4.1 Create Unified Interface
**File:** `src/visualization/graphics-airfoil-renderer.ts`

```typescript
export type GraphicsProtocol = 'sixel' | 'kitty' | 'none';

export interface GraphicsRenderOptions {
  width?: number;
  height?: number;
  showChord?: boolean;
  lineColor?: string;
  backgroundColor?: string;
  antialiased?: boolean;
}

// Auto-detect and render with best available protocol
export async function renderGraphics(
  coords: AirfoilCoordinates,
  options?: GraphicsRenderOptions
): Promise<{ protocol: GraphicsProtocol; output: string } | null>

// Check what's available
export function getAvailableProtocol(): GraphicsProtocol

// Force specific protocol
export async function renderWithProtocol(
  coords: AirfoilCoordinates,
  protocol: GraphicsProtocol,
  options?: GraphicsRenderOptions
): Promise<string | null>
```

---

## Phase 5: Integration with Existing Code

### 5.1 Update Display Modes
**File:** `src/tui/stores/appStore.ts`

```typescript
// Updated mode cycle
const DISPLAY_MODES: DisplayMode[] = [
  "graphics",  // NEW: Auto-detect Sixel/Kitty
  "braille",   // Fallback: 2×4 dots per char
  "line",      // Box-drawing characters
  "halfblock", // Half-block characters
  "points"     // Raw coordinates
];
```

### 5.2 Update AirfoilsTab
**File:** `src/tui/tabs/AirfoilsTab.tsx`

- Add async rendering support for graphics mode
- Show loading indicator during first render
- Cache rendered graphics for same airfoil
- Fall back gracefully if graphics fails

### 5.3 Update DesignTab
**File:** `src/tui/tabs/DesignTab.tsx`

- Real-time graphics update on slider changes
- Debounce rendering (graphics is more expensive)
- Side-by-side comparison with graphics

---

## Phase 6: Polish & Testing

### 6.1 Terminal Testing Matrix
| Terminal | Platform | Expected Protocol |
|----------|----------|-------------------|
| Windows Terminal 1.22+ | Windows | Sixel |
| iTerm2 | macOS | Sixel |
| kitty | Linux/macOS | Kitty |
| Ghostty | Linux/macOS | Kitty |
| WezTerm | All | Sixel (or Kitty) |
| Konsole | KDE | Sixel |
| VS Code | All | Sixel |
| GNOME Terminal | Linux | Fallback (braille) |

### 6.2 Error Handling
- Timeout on protocol detection (2 seconds max)
- Graceful fallback if encoding fails
- Clear error messages in status bar

### 6.3 Performance Considerations
- Cache rendered images per airfoil hash
- Lazy-load sixel/canvas dependencies
- Use Web Workers for encoding if needed

---

## File Summary

| File | Purpose | New/Modified |
|------|---------|--------------|
| `src/visualization/terminal-graphics-detect.ts` | Protocol detection | NEW |
| `src/visualization/sixel-airfoil-renderer.ts` | Sixel rendering | NEW |
| `src/visualization/kitty-airfoil-renderer.ts` | Kitty rendering | NEW |
| `src/visualization/graphics-airfoil-renderer.ts` | Unified interface | NEW |
| `src/tui/stores/appStore.ts` | Add "graphics" mode | MODIFIED |
| `src/tui/tabs/AirfoilsTab.tsx` | Graphics rendering | MODIFIED |
| `src/tui/tabs/DesignTab.tsx` | Graphics rendering | MODIFIED |

---

## Dependencies to Add

```bash
bun add sixel                    # Sixel encoding (WASM-accelerated)
bun add @napi-rs/canvas          # Canvas for Node.js (or use existing)
```

---

## Estimated Complexity

| Phase | Complexity | Description |
|-------|------------|-------------|
| 1 | Medium | Detection requires async terminal queries |
| 2 | Medium | Sixel encoding is well-documented |
| 3 | Low | Kitty is simpler than Sixel |
| 4 | Low | Just glue code |
| 5 | Medium | UI integration and state management |
| 6 | Low | Testing and polish |

---

## Success Criteria

1. ✅ Smooth, antialiased airfoil curves in supported terminals
2. ✅ Automatic protocol detection at startup
3. ✅ Graceful fallback to braille in unsupported terminals
4. ✅ Works in Windows Terminal, iTerm2, kitty, WezTerm
5. ✅ No breaking changes to existing functionality
