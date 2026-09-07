/** External OpenFOAM view selection; solver ownership lives in cfdControls. */
import { createSignal } from "solid-js";
import { cfdControls } from "./cfdControlsStore";
export interface LoadedFoamCase { dir: string; fields: string[]; label: string; }
export const [loadedFoamCase, setLoadedFoamCase] = createSignal<LoadedFoamCase | null>(null);
/** Uniform polar budget; piecewise angles remain in the shared Analysis editor. */
export const [cfdPolarPoints, setCfdPolarPoints] = createSignal(9);
export const cfdRunning = cfdControls.running;
export const cancelCfdRun = (): boolean => cfdControls.cancel();
export const invalidateCfdResult = (): void => cfdControls.invalidate();
