/**
 * OpenVSP dependency-probe cache.
 *
 * Lives in its own module (imports nothing) so BOTH the dependency checker and
 * the OpenVSP installer can touch it without a circular import:
 *
 * - deps/checker probes and memoises results here;
 * - openvsp/installer invalidates after a successful Python-API install;
 * - an explicit deps refresh invalidates first.
 *
 * A generation counter guards in-flight async probes: a probe started before
 * an invalidation must not overwrite the cache with its stale result.
 */

export interface OpenVSPProbe {
	apiInstalled: boolean;
	version?: string;
	/** vspaero bundled inside the openvsp wheel, if present. */
	vspaeroPath?: string;
}

let cached: OpenVSPProbe | undefined;
let generation = 0;

/** The memoised probe, if any. */
export function getCachedOpenVSPProbe(): OpenVSPProbe | undefined {
	return cached;
}

/** The current cache generation — a probe result only lands if it matches. */
export function currentProbeGeneration(): number {
	return generation;
}

/** Store a probe result (only call when the generation still matches). */
export function setOpenVSPProbe(probe: OpenVSPProbe): void {
	cached = probe;
}

/** Drop the cache and bump the generation (drops any in-flight stale results). */
export function invalidateOpenVSPProbe(): void {
	generation++;
	cached = undefined;
}

export default { getCachedOpenVSPProbe, currentProbeGeneration, setOpenVSPProbe, invalidateOpenVSPProbe };