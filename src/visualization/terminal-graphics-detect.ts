/**
 * Terminal Graphics Protocol Detection
 *
 * Detects support for:
 * - Sixel graphics (Windows Terminal 1.22+, iTerm2, Konsole, WezTerm, VS Code)
 * - Kitty graphics protocol (kitty, Ghostty, WezTerm)
 *
 * Uses multiple detection methods:
 * 1. Environment variables (fast, reliable for known terminals)
 * 2. DA1 query for Sixel (look for ;4; in response)
 * 3. Kitty graphics query (send test, check response)
 */

export type GraphicsProtocol = "sixel" | "kitty" | "iterm" | "none";

interface DetectionResult {
	protocol: GraphicsProtocol;
	terminal: string | null;
	method: "env" | "query" | "fallback";
}

// Cache the detection result
let cachedResult: DetectionResult | null = null;
let detectionPromise: Promise<DetectionResult> | null = null;

// =============================================================================
// Environment-Based Detection (Fast Path)
// =============================================================================

/**
 * Detect graphics protocol from environment variables
 * This is fast and doesn't require terminal queries
 */
function detectFromEnvironment(): DetectionResult | null {
	const term = process.env.TERM || "";
	const termProgram = process.env.TERM_PROGRAM || "";
	const wtSession = process.env.WT_SESSION; // Windows Terminal
	const kittyWindowId = process.env.KITTY_WINDOW_ID;
	const iterm = process.env.ITERM_SESSION_ID;
	const konsole = process.env.KONSOLE_VERSION;
	const vscode = process.env.TERM_PROGRAM === "vscode";
	const wezterm = process.env.TERM_PROGRAM === "WezTerm";
	const ghostty = process.env.TERM_PROGRAM === "ghostty";

	// Kitty terminal - uses Kitty graphics protocol
	if (kittyWindowId || term === "xterm-kitty") {
		return { protocol: "kitty", terminal: "kitty", method: "env" };
	}

	// Ghostty - uses Kitty graphics protocol
	if (ghostty) {
		return { protocol: "kitty", terminal: "ghostty", method: "env" };
	}

	// WezTerm - supports all protocols, prefer Sixel
	if (wezterm) {
		return { protocol: "sixel", terminal: "wezterm", method: "env" };
	}

	// Windows Terminal - Sixel support since 1.22
	if (wtSession) {
		return { protocol: "sixel", terminal: "windows-terminal", method: "env" };
	}

	// iTerm2 - supports Sixel and its own protocol
	if (iterm || termProgram === "iTerm.app") {
		return { protocol: "sixel", terminal: "iterm2", method: "env" };
	}

	// Konsole - Sixel support
	if (konsole) {
		return { protocol: "sixel", terminal: "konsole", method: "env" };
	}

	// VS Code integrated terminal - Sixel support
	if (vscode) {
		return { protocol: "sixel", terminal: "vscode", method: "env" };
	}

	// mlterm - Sixel support
	if (term.includes("mlterm")) {
		return { protocol: "sixel", terminal: "mlterm", method: "env" };
	}

	// foot - Sixel support (Wayland terminal)
	if (term === "foot" || term === "foot-extra") {
		return { protocol: "sixel", terminal: "foot", method: "env" };
	}

	// xterm with Sixel - needs to check DA1 response
	if (term.startsWith("xterm")) {
		// Can't determine from env alone, need query
		return null;
	}

	return null;
}

// =============================================================================
// Query-Based Detection (Slower but More Accurate)
// =============================================================================

/**
 * Query terminal for Sixel support using DA1 (Primary Device Attributes)
 * Terminals that support Sixel include "4" in their DA1 response
 *
 * Query: ESC [ c
 * Response: ESC [ ? Ps ; Ps ; ... c
 * If response includes ";4;" or ";4c" -> Sixel supported
 */
async function querySixelSupport(): Promise<boolean> {
	return new Promise((resolve) => {
		// Set timeout for query
		const timeout = setTimeout(() => {
			cleanup();
			resolve(false);
		}, 2000);

		let response = "";

		const onData = (data: Buffer) => {
			response += data.toString();

			// Check for DA1 response: ESC [ ? ... c
			if (response.includes("\x1b[?") && response.includes("c")) {
				cleanup();
				// Check if response contains ;4; or ;4c (Sixel capability)
				const hasSixel = /[;\?]4[;c]/.test(response);
				resolve(hasSixel);
			}
		};

		const cleanup = () => {
			clearTimeout(timeout);
			process.stdin.removeListener("data", onData);
			process.stdin.setRawMode?.(false);
		};

		try {
			// Set raw mode to capture response
			if (process.stdin.setRawMode) {
				process.stdin.setRawMode(true);
			}
			process.stdin.on("data", onData);
			process.stdin.resume();

			// Send DA1 query
			process.stdout.write("\x1b[c");
		} catch {
			cleanup();
			resolve(false);
		}
	});
}

/**
 * Query terminal for Kitty graphics support
 *
 * Send a query transmission and check for OK response
 * Query: ESC _Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA ESC \
 * Response: ESC _Gi=31;OK ESC \ (if supported)
 */
async function queryKittySupport(): Promise<boolean> {
	return new Promise((resolve) => {
		const timeout = setTimeout(() => {
			cleanup();
			resolve(false);
		}, 2000);

		let response = "";

		const onData = (data: Buffer) => {
			response += data.toString();

			// Check for Kitty graphics response
			if (response.includes("\x1b_G") && response.includes("\x1b\\")) {
				cleanup();
				// Check if response contains OK
				const hasSupport = response.includes("OK");
				resolve(hasSupport);
			}
		};

		const cleanup = () => {
			clearTimeout(timeout);
			process.stdin.removeListener("data", onData);
			process.stdin.setRawMode?.(false);
		};

		try {
			if (process.stdin.setRawMode) {
				process.stdin.setRawMode(true);
			}
			process.stdin.on("data", onData);
			process.stdin.resume();

			// Send Kitty graphics query (minimal 1x1 image query)
			// i=31 is a unique ID, a=q means query, t=d means direct transmission
			// s=1,v=1 is 1x1 size, f=24 is RGB format
			// AAAA is base64 for a single black pixel (3 bytes)
			process.stdout.write("\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\");
		} catch {
			cleanup();
			resolve(false);
		}
	});
}

// =============================================================================
// Main Detection API
// =============================================================================

/**
 * Detect the best available graphics protocol
 * Uses environment detection first (fast), then falls back to queries
 */
export async function detectGraphicsProtocol(): Promise<DetectionResult> {
	// Return cached result if available
	if (cachedResult) {
		return cachedResult;
	}

	// Return existing promise if detection is in progress
	if (detectionPromise) {
		return detectionPromise;
	}

	detectionPromise = (async () => {
		// Try environment detection first (fast)
		const envResult = detectFromEnvironment();
		if (envResult) {
			cachedResult = envResult;
			return envResult;
		}

		// Skip queries in non-TTY environments
		if (!process.stdout.isTTY || !process.stdin.isTTY) {
			cachedResult = { protocol: "none", terminal: null, method: "fallback" };
			return cachedResult;
		}

		// Try Kitty query first (it's faster and more specific)
		try {
			const hasKitty = await queryKittySupport();
			if (hasKitty) {
				cachedResult = { protocol: "kitty", terminal: "unknown", method: "query" };
				return cachedResult;
			}
		} catch {
			// Continue to Sixel check
		}

		// Try Sixel query
		try {
			const hasSixel = await querySixelSupport();
			if (hasSixel) {
				cachedResult = { protocol: "sixel", terminal: "unknown", method: "query" };
				return cachedResult;
			}
		} catch {
			// Fall through to no support
		}

		// No graphics protocol detected
		cachedResult = { protocol: "none", terminal: null, method: "fallback" };
		return cachedResult;
	})();

	return detectionPromise;
}

/**
 * Get the cached graphics protocol (sync)
 * Returns "none" if detection hasn't run yet
 */
export function getGraphicsProtocol(): GraphicsProtocol {
	return cachedResult?.protocol ?? "none";
}

/**
 * Get full detection result (sync)
 */
export function getDetectionResult(): DetectionResult | null {
	return cachedResult;
}

/**
 * Check if any graphics protocol is available (sync)
 */
export function hasGraphicsSupport(): boolean {
	return cachedResult?.protocol !== "none" && cachedResult?.protocol !== undefined;
}

/**
 * Force re-detection (clears cache)
 */
export async function redetectGraphicsProtocol(): Promise<DetectionResult> {
	cachedResult = null;
	detectionPromise = null;
	return detectGraphicsProtocol();
}

/**
 * Quick sync check using only environment variables
 * Use this when you can't await
 */
export function detectFromEnvSync(): GraphicsProtocol {
	const result = detectFromEnvironment();
	return result?.protocol ?? "none";
}

// =============================================================================
// Export
// =============================================================================

export default {
	detectGraphicsProtocol,
	getGraphicsProtocol,
	getDetectionResult,
	hasGraphicsSupport,
	redetectGraphicsProtocol,
	detectFromEnvSync,
};
