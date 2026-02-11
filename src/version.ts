import packageJson from "../package.json";

declare const __AEROTUI_VERSION__: string | undefined;

/**
 * Application version used in TUI, CLI, and MCP server metadata.
 *
 * Resolution order:
 * 1) Compile-time injected define (`__AEROTUI_VERSION__`)
 * 2) Environment override (`AEROTUI_VERSION`)
 * 3) package.json version
 */
export const AEROTUI_VERSION: string =
	(typeof __AEROTUI_VERSION__ !== "undefined" && __AEROTUI_VERSION__)
	|| process.env.AEROTUI_VERSION
	|| packageJson.version;

/**
 * Human-readable version label for UI/CLI.
 */
export const AEROTUI_VERSION_LABEL = `v${AEROTUI_VERSION}`;
