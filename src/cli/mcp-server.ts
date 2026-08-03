#!/usr/bin/env bun
/**
 * AeroTUI MCP Server - Standalone Entry Point
 *
 * This can be compiled to a binary for distribution.
 * Usage: aerotui-mcp
 *
 * server.ts only auto-starts under `import.meta.main` (a direct `bun run`), which
 * is FALSE when imported here (or from a compiled binary) — so call startMcpServer()
 * explicitly, else this entry point is a silent no-op (prints the banner, exits 0).
 */

import { startMcpServer } from "../mcp/server";

startMcpServer().catch((error) => {
	console.error("Failed to start MCP server:", error);
	process.exit(1);
});
