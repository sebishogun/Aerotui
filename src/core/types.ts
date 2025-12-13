/**
 * Core type definitions for AeroTUI
 */

// =============================================================================
// Airfoil Types
// =============================================================================

/**
 * CST/Kulfan parameterization of an airfoil
 * Uses Bernstein polynomial basis functions
 */
export interface KulfanParameters {
  /** Upper surface shape coefficients (typically 8) */
  upper_weights: number[];
  /** Lower surface shape coefficients (typically 8) */
  lower_weights: number[];
  /** Leading edge radius parameter */
  leading_edge_weight: number;
  /** Trailing edge thickness (as fraction of chord) */
  TE_thickness: number;
}

/**
 * Airfoil coordinate representation
 */
export interface AirfoilCoordinates {
  /** X coordinates (0-1, normalized by chord) */
  x: number[];
  /** Y coordinates (normalized by chord) */
  y: number[];
}

/**
 * Complete airfoil definition
 */
export interface Airfoil {
  /** Unique identifier */
  id: string;
  /** Display name (e.g., "NACA 2412", "S1223") */
  name: string;
  /** Source of airfoil (NACA, UIUC, custom, etc.) */
  source: 'naca' | 'uiuc' | 'custom' | 'file';
  /** CST parameterization */
  kulfan?: KulfanParameters;
  /** Raw coordinates (optional, computed from kulfan if not provided) */
  coordinates?: AirfoilCoordinates;
  /** Metadata */
  metadata?: {
    description?: string;
    maxThickness?: number;
    maxThicknessLocation?: number;
    maxCamber?: number;
    maxCamberLocation?: number;
  };
}

// =============================================================================
// Flow Condition Types
// =============================================================================

/**
 * Flow conditions for analysis
 */
export interface FlowConditions {
  /** Angle of attack [degrees] */
  alpha: number | number[];
  /** Reynolds number */
  Re: number | number[];
  /** Mach number (optional, default 0) */
  Mach?: number;
  /** Transition N-factor (default 9) */
  Ncrit?: number;
  /** Forced transition location on upper surface (0-1) */
  xtrTop?: number;
  /** Forced transition location on lower surface (0-1) */
  xtrBot?: number;
}

// =============================================================================
// Analysis Result Types
// =============================================================================

/**
 * Single-point aerodynamic analysis result
 */
export interface AeroResult {
  /** Angle of attack [degrees] */
  alpha: number;
  /** Lift coefficient */
  CL: number;
  /** Drag coefficient */
  CD: number;
  /** Moment coefficient (about quarter-chord) */
  CM: number;
  /** Transition location on upper surface (x/c) */
  Top_Xtr: number;
  /** Transition location on lower surface (x/c) */
  Bot_Xtr: number;
  /** Analysis source */
  source: 'neuralfoil' | 'xfoil' | 'analytical';
  /** Convergence status (for XFOIL) */
  converged?: boolean;
  /** Confidence score (for NeuralFoil, 0-1) */
  analysis_confidence?: number;
  /** Pressure drag component (XFOIL only) */
  CDp?: number;
}

/**
 * Polar (multi-point alpha sweep)
 */
export interface Polar {
  /** Airfoil analyzed */
  airfoil: Airfoil;
  /** Reynolds number */
  Re: number;
  /** Mach number */
  Mach: number;
  /** Transition N-factor */
  Ncrit: number;
  /** Individual analysis points */
  points: AeroResult[];
  /** Analysis source */
  source: 'neuralfoil' | 'xfoil' | 'analytical';
  /** Timestamp */
  timestamp: Date;
}

/**
 * Derived polar characteristics
 */
export interface PolarCharacteristics {
  /** Maximum lift coefficient */
  CL_max: number;
  /** Angle of attack at CL_max */
  alpha_CLmax: number;
  /** Maximum lift-to-drag ratio */
  LD_max: number;
  /** CL at L/D max */
  CL_LDmax: number;
  /** Alpha at L/D max */
  alpha_LDmax: number;
  /** Zero-lift angle of attack */
  alpha_0: number;
  /** Lift curve slope (dCL/dalpha, per degree) */
  CL_alpha: number;
  /** Minimum drag coefficient */
  CD_min: number;
  /** Moment coefficient at zero lift */
  CM_0: number;
}

// =============================================================================
// Analysis Engine Types
// =============================================================================

export type EngineType = 'neuralfoil' | 'xfoil' | 'analytical' | 'auto';

export type NeuralFoilModelSize = 
  | 'xxsmall' 
  | 'xsmall' 
  | 'small' 
  | 'medium' 
  | 'large' 
  | 'xlarge' 
  | 'xxlarge' 
  | 'xxxlarge';

/**
 * Analysis request configuration
 */
export interface AnalysisConfig {
  /** Preferred analysis engine */
  engine?: EngineType;
  /** NeuralFoil model size (if using NeuralFoil) */
  modelSize?: NeuralFoilModelSize;
  /** Maximum iterations (XFOIL) */
  maxIterations?: number;
  /** Timeout in milliseconds */
  timeout?: number;
  /** Whether to validate with XFOIL */
  validateWithXfoil?: boolean;
}

// =============================================================================
// OpenVSP Types
// =============================================================================

/**
 * 3D vector
 */
export interface Vec3d {
  x: number;
  y: number;
  z: number;
}

/**
 * Wing geometry parameters
 */
export interface WingParams {
  /** Half-span (full span = 2 * span) */
  span: number;
  /** Root chord */
  rootChord: number;
  /** Tip chord */
  tipChord: number;
  /** Sweep angle [degrees] */
  sweep: number;
  /** Dihedral angle [degrees] */
  dihedral: number;
  /** Twist angle at tip [degrees] */
  twist?: number;
  /** Root airfoil (NACA designation or Kulfan params) */
  rootAirfoil?: string | KulfanParameters;
  /** Tip airfoil (if different from root) */
  tipAirfoil?: string | KulfanParameters;
}

/**
 * Fuselage geometry parameters
 */
export interface FuselageParams {
  /** Total length */
  length: number;
  /** Maximum diameter */
  diameter: number;
  /** Nose shape (0=blunt, 1=pointed) */
  noseFineness?: number;
  /** Tail shape (0=blunt, 1=pointed) */
  tailFineness?: number;
}

/**
 * OpenVSP component
 */
export interface VSPComponent {
  /** OpenVSP geometry ID */
  id: string;
  /** Display name */
  name: string;
  /** Component type */
  type: 'wing' | 'fuselage' | 'pod' | 'prop' | 'other';
  /** Parent component ID (if any) */
  parentId?: string;
}

/**
 * OpenVSP model
 */
export interface VSPModel {
  /** File path */
  path?: string;
  /** Model name */
  name: string;
  /** Components in the model */
  components: VSPComponent[];
  /** Whether model has unsaved changes */
  modified: boolean;
}

/**
 * Mass properties result
 */
export interface MassProperties {
  /** Total mass */
  mass: number;
  /** Center of gravity */
  cg: Vec3d;
  /** Moments of inertia */
  inertia: {
    Ixx: number;
    Iyy: number;
    Izz: number;
    Ixy: number;
    Ixz: number;
    Iyz: number;
  };
}

/**
 * VSPAero analysis result
 */
export interface VSPAeroResult {
  /** Lift coefficient */
  CL: number;
  /** Total drag coefficient */
  CD: number;
  /** Induced drag coefficient */
  CDi: number;
  /** Parasite drag coefficient */
  CDo: number;
  /** Moment coefficients */
  CM: Vec3d;
  /** Side force coefficient */
  CY: number;
  /** Oswald efficiency factor */
  e: number;
}

// =============================================================================
// UI State Types
// =============================================================================

export type TabId = 'airfoils' | 'analysis' | 'design' | 'vsp' | 'chat';

export type PanelId = 'browser' | 'main' | 'results';

/**
 * Application state
 */
export interface AppState {
  /** Currently active tab */
  activeTab: TabId;
  /** Currently focused panel */
  focusedPanel: PanelId;
  /** Currently selected airfoil */
  selectedAirfoil: Airfoil | null;
  /** Current analysis results */
  currentPolar: Polar | null;
  /** VSP model (if loaded) */
  vspModel: VSPModel | null;
  /** Search/filter text */
  searchQuery: string;
  /** Command palette open */
  commandPaletteOpen: boolean;
  /** Help overlay open */
  helpOpen: boolean;
  /** Loading state */
  loading: boolean;
  /** Error message */
  error: string | null;
}
